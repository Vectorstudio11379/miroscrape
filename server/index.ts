import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes, broadcast } from "./routes";
import { serveStatic } from "./static";
import { createServer } from "http";
import { storage } from "./storage";
import { processJob } from "./workers/scrape-worker";
import { hashPassword } from "./auth";
import zipCodeData from "./data/us-zip-codes.json";
import helmet from "helmet";
import hpp from "hpp";
import rateLimit from "express-rate-limit";

const app = express();
const httpServer = createServer(app);

const isDev = process.env.NODE_ENV !== "production";

app.set("trust proxy", 1);

app.use(
  helmet({
    contentSecurityPolicy: isDev ? false : undefined,
    crossOriginEmbedderPolicy: isDev ? false : undefined,
  })
);

app.use(hpp());

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests, please try again later" },
});
app.use("/api", apiLimiter);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many login attempts, please try again later" },
});
app.use("/api/auth/login", authLimiter);
app.use("/api/auth/register", authLimiter);

const accountRequestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many account requests, please try again later" },
});
app.use("/api/account-requests", accountRequestLimiter);

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false }));

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      log(logLine);
    }
  });

  next();
});

async function seedAdminUser() {
  try {
    const existing = await storage.getUserByUsername("mirola");
    const hashed = await hashPassword("424242");
    if (existing) {
      await storage.updateUser(existing.id, { password: hashed, role: "admin" });
      log("Admin user 'mirola' credentials verified", "seed");
    } else {
      await storage.createUser({ username: "mirola", password: hashed, role: "admin" });
      log("Admin user 'mirola' created", "seed");
    }
  } catch (err) {
    console.error("Failed to seed admin user:", err);
  }
}

async function seedKeywordTemplates() {
  try {
    const rules = await storage.getKeywordRules();
    const hasMedSpa = rules.some(r => r.name === "Medical Spa" && r.isDefault);
    if (!hasMedSpa) {
      await storage.createKeywordRule({
        name: "Medical Spa",
        requiredKeywords: "medical spa,med spa,medspa,aesthetics,aesthetic,botox,filler,fillers,injectables,dysport,xeomin,microneedling,laser,hydrafacial,coolsculpting,morpheus8,nurse injector,injector,dermatology,plastic surgery",
        blockedKeywords: "beauty spa,beauty salon,hair salon,nail salon,barber,lashes,brows,waxing,braids,weave,wig,hair stylist,stylist",
        strongRequireKeywords: null,
        matchMode: "contains",
        isDefault: true,
      });
      log("Medical Spa keyword template seeded", "seed");
    }
  } catch (err) {
    console.error("Failed to seed keyword templates:", err);
  }
}

const US_STATES_SET = new Set(["AL","AK","AZ","AR","CA","CO","CT","DE","DC","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT","VT","VA","WA","WV","WI","WY"]);

const ZIP_DATA_VERSION = 2;

function normalizeZipRecords(rawRecords: [string, string, string, string][]): { valid: { zip: string; state: string; city: string | null; county: string | null }[]; skipped: number } {
  let skipped = 0;
  const seen = new Set<string>();
  const valid: { zip: string; state: string; city: string | null; county: string | null }[] = [];
  for (const [rawZip, state, city, county] of rawRecords) {
    let zip = (rawZip || "").trim();
    if (zip.length > 5) zip = zip.slice(0, 5);
    if (!/^\d{5}$/.test(zip)) { skipped++; continue; }
    if (!US_STATES_SET.has(state)) { skipped++; continue; }
    const key = state + zip;
    if (seen.has(key)) { skipped++; continue; }
    seen.add(key);
    valid.push({ zip, state, city: city?.trim() || null, county: county?.trim() || null });
  }
  return { valid, skipped };
}

async function seedZipCodes() {
  try {
    const count = await storage.getZipCodesCount();
    const needsReseed = count === 0 || count > 41000;
    if (!needsReseed) {
      log(`ZIP codes already clean (${count} records, v${ZIP_DATA_VERSION})`, "seed");
      return;
    }
    if (count > 0) {
      log(`ZIP data needs cleanup (${count} records found, expected ~40K). Re-seeding...`, "seed");
    } else {
      log("Seeding US ZIP codes...", "seed");
    }
    const rawRecords = zipCodeData as [string, string, string, string][];
    log(`Loaded ${rawRecords.length} ZIP codes from bundled data`, "seed");
    const { valid, skipped } = normalizeZipRecords(rawRecords);
    if (skipped > 0) {
      log(`Skipped ${skipped} invalid ZIP entries during normalization`, "seed");
    }
    if (count > 0) {
      await storage.replaceAllZipCodes(valid);
      log(`Re-seeded: replaced ${count} → ${valid.length} ZIP codes (removed ${count - valid.length} inflated/inactive entries)`, "seed");
    } else {
      await storage.createZipCodes(valid);
      log(`Seeded ${valid.length} ZIP codes`, "seed");
    }
  } catch (err) {
    console.error("Failed to seed ZIP codes:", err);
  }
}

(async () => {
  await seedAdminUser();
  await seedKeywordTemplates();
  await seedZipCodes();
  await registerRoutes(httpServer, app);

  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    console.error("Internal Server Error:", err);

    if (res.headersSent) {
      return next(err);
    }

    return res.status(status).json({ message });
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || "5000", 10);
  httpServer.listen(
    {
      port,
      host: "0.0.0.0",
      reusePort: true,
    },
    async () => {
      log(`serving on port ${port}`);

      try {
        const interruptedJobs = await storage.getJobsByStatus("processing");
        for (const job of interruptedJobs) {
          log(`Recovering interrupted job ${job.id}`, "recovery");
          processJob(job.id, (jobId, data) => {
            broadcast({ jobId, ...data });
          }).catch(err => {
            console.error(`Recovery of job ${job.id} failed:`, err);
          });
        }
        if (interruptedJobs.length > 0) {
          log(`Recovered ${interruptedJobs.length} interrupted job(s)`, "recovery");
        }
      } catch (err) {
        console.error("Startup recovery failed:", err);
      }
    },
  );
})();
