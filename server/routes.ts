import type { Express, Request, Response, NextFunction } from "express";
import { createServer, type Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { randomBytes } from "crypto";
import { storage } from "./storage";
import { setupAuth, requireAuth, requireAdmin, requirePermission, hashPassword } from "./auth";
import { DEFAULT_TEAM_PERMISSIONS, PERMISSIONS } from "@shared/schema";
import { processJob, cancelJob, pauseJob, isJobActive } from "./workers/scrape-worker";
import { processEnrichmentJob } from "./workers/enrichment-worker";
import { runMiroClean } from "./services/miroclean";
import { getQuotaStats, resetQuotaStats, searchBusinessesByZipBatchGooglePlaces } from "./services/google-places";
import { searchBusinessesByZipBatchApify } from "./services/apify";
import { z } from "zod";
import multer from "multer";
import { parse } from "csv-parse/sync";
import { body, validationResult } from "express-validator";

function validate(req: Request, res: Response, next: NextFunction) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ message: errors.array()[0].msg, errors: errors.array() });
  }
  next();
}

const wsClients = new Set<WebSocket>();

export function broadcast(data: any) {
  const message = JSON.stringify(data);
  wsClients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  });
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  setupAuth(app);

  const wss = new WebSocketServer({ noServer: true });
  wss.on("connection", (ws) => {
    wsClients.add(ws);
    ws.on("close", () => wsClients.delete(ws));
  });

  httpServer.on("upgrade", (request, socket, head) => {
    if (request.url === "/ws") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    }
  });

  app.get("/api/dashboard/stats", requireAuth, requirePermission("dashboard"), async (_req, res) => {
    try {
      const stats = await storage.getDashboardStats();
      const recentJobs = (await storage.getJobs()).slice(0, 5).map(j => ({
        ...j,
        zipCodes: [],
        completedZips: [],
        failedZips: [],
        noResultZips: [],
        zipCodesCount: j.zipCodes?.length || 0,
        completedZipsCount: j.completedZips?.length || 0,
        failedZipsCount: j.failedZips?.length || 0,
        noResultZipsCount: j.noResultZips?.length || 0,
      }));
      res.json({ ...stats, recentJobs });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/quota", requireAuth, async (_req, res) => {
    res.json(getQuotaStats());
  });

  app.post("/api/quota/reset", requireAdmin, async (_req, res) => {
    resetQuotaStats();
    res.json({ message: "Quota stats reset" });
  });

  app.post("/api/scrape-test", requireAdmin, async (req: Request, res: Response) => {
    try {
      const { zipCode, searchQuery, targetState } = req.body;
      if (!zipCode || !searchQuery) {
        return res.status(400).json({ message: "zipCode and searchQuery are required" });
      }

      const zip = zipCode.toString().trim().padStart(5, "0");
      const state = targetState?.toUpperCase().trim() || null;

      console.log(`[scrape-test] Testing engines: "${searchQuery}" in ZIP ${zip}${state ? `, ${state}` : ""}`);

      const results: any = { apify: { results: [], error: null, count: 0 }, googlePlaces: { results: [], error: null, count: 0 } };

      const [apifyResult, gpResult] = await Promise.allSettled([
        searchBusinessesByZipBatchApify([zip], searchQuery, state, 20),
        searchBusinessesByZipBatchGooglePlaces([zip], searchQuery, state, 20),
      ]);

      if (apifyResult.status === "fulfilled") {
        const apifyList = apifyResult.value.get(zip) || [];
        results.apify.results = apifyList.map((b: any) => ({
          name: b.business_name, address: b.address, city: b.city, state: b.state,
          zip: b.zip_code, phone: b.phone, category: b.category, rating: b.rating,
          reviewCount: b.review_count, website: b.website,
        }));
        results.apify.count = apifyList.length;
      } else {
        results.apify.error = apifyResult.reason?.message || String(apifyResult.reason);
      }

      if (gpResult.status === "fulfilled") {
        const gpList = gpResult.value.get(zip) || [];
        results.googlePlaces.results = gpList.map((b: any) => ({
          name: b.business_name, address: b.address, city: b.city, state: b.state,
          zip: b.zip_code, phone: b.phone, category: b.category, rating: b.rating,
          reviewCount: b.review_count, website: b.website, placeId: b.place_id,
        }));
        results.googlePlaces.count = gpList.length;
      } else {
        results.googlePlaces.error = gpResult.reason?.message || String(gpResult.reason);
      }

      results.totalUnique = results.apify.count + results.googlePlaces.count;
      console.log(`[scrape-test] Results — Apify: ${results.apify.count}, Google Places: ${results.googlePlaces.count}`);

      res.json(results);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/account-requests", [
    body("firstName").trim().notEmpty().withMessage("First name is required").escape(),
    body("lastName").trim().notEmpty().withMessage("Last name is required").escape(),
    body("email").trim().notEmpty().withMessage("Email is required").isEmail().withMessage("Invalid email address").normalizeEmail(),
    body("phone").trim().notEmpty().withMessage("Phone is required").escape(),
    body("username").trim().notEmpty().withMessage("Username is required").isAlphanumeric().withMessage("Username must be alphanumeric").isLength({ min: 3 }).withMessage("Username must be at least 3 characters"),
    body("password").notEmpty().withMessage("Password is required").isLength({ min: 6 }).withMessage("Password must be at least 6 characters"),
    validate,
  ], async (req: Request, res: Response) => {
    try {
      const { firstName, lastName, email, phone, username, password } = req.body;
      if (!firstName || !lastName || !email || !phone || !username || !password) {
        return res.status(400).json({ message: "First name, last name, email, phone, username, and password are required" });
      }
      if (password.length < 6) {
        return res.status(400).json({ message: "Password must be at least 6 characters" });
      }
      const normalizedUsername = username.toLowerCase().trim();
      const existing = await storage.getUserByUsername(normalizedUsername);
      if (existing) {
        return res.status(409).json({ message: "Username already taken" });
      }
      const hashedPassword = await hashPassword(password);
      const request = await storage.createAccountRequest({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        company: null,
        username: normalizedUsername,
        password: hashedPassword,
      });
      res.json({ message: "Account request submitted successfully", id: request.id });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/admin/account-requests", requireAdmin, async (_req, res) => {
    try {
      const requests = await storage.getAccountRequests();
      res.json(requests);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/admin/account-requests/:id/approve", requireAdmin, async (req, res) => {
    try {
      const request = await storage.getAccountRequest(req.params.id);
      if (!request) return res.status(404).json({ message: "Request not found" });
      if (request.status !== "pending") return res.status(400).json({ message: "Request already processed" });

      const existing = await storage.getUserByUsername(request.username);
      if (existing) {
        return res.status(409).json({ message: "Username already taken" });
      }

      const user = await storage.createUser({
        username: request.username,
        password: request.password,
        role: "team_member",
      });
      await storage.updateUser(user.id, {
        firstName: request.firstName,
        lastName: request.lastName,
        email: request.email,
        phone: request.phone,
        company: request.company,
        permissions: DEFAULT_TEAM_PERMISSIONS,
      });

      await storage.updateAccountRequest(req.params.id, {
        status: "approved",
        reviewedAt: new Date(),
        reviewedBy: (req.user as any).id,
      });

      res.json({ message: "Account approved", userId: user.id });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/admin/account-requests/:id/deny", requireAdmin, async (req, res) => {
    try {
      const request = await storage.getAccountRequest(req.params.id);
      if (!request) return res.status(404).json({ message: "Request not found" });
      if (request.status !== "pending") return res.status(400).json({ message: "Request already processed" });

      await storage.updateAccountRequest(req.params.id, {
        status: "denied",
        reviewedAt: new Date(),
        reviewedBy: (req.user as any).id,
      });

      res.json({ message: "Account request denied" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/admin/users", requireAdmin, async (_req, res) => {
    try {
      const allUsers = await storage.getUsers();
      res.json(allUsers.map(u => ({
        id: u.id,
        username: u.username,
        role: u.role,
        firstName: u.firstName,
        lastName: u.lastName,
        email: u.email,
        phone: u.phone,
        company: u.company,
        permissions: u.permissions || [],
      })));
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.patch("/api/admin/users/:id/permissions", requireAdmin, async (req, res) => {
    try {
      const { permissions } = req.body;
      if (!Array.isArray(permissions)) {
        return res.status(400).json({ message: "Permissions must be an array" });
      }
      const valid = permissions.every((p: string) => PERMISSIONS.includes(p as any));
      if (!valid) {
        return res.status(400).json({ message: "Invalid permission value" });
      }
      const updated = await storage.updateUser(req.params.id, { permissions });
      if (!updated) return res.status(404).json({ message: "User not found" });
      res.json({ message: "Permissions updated", permissions: updated.permissions });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/admin/users/:id", requireAdmin, async (req, res) => {
    try {
      const user = await storage.getUser(req.params.id);
      if (!user) return res.status(404).json({ message: "User not found" });
      if (user.role === "admin") return res.status(400).json({ message: "Cannot delete admin user" });
      await storage.deleteUser(req.params.id);
      res.json({ message: "User deleted" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/jobs", requireAuth, requirePermission("scrape_jobs"), [
    body("zipCodes").isArray({ min: 1 }).withMessage("ZIP codes array is required"),
    body("searchQuery").optional().trim().escape(),
    body("targetState").optional().trim().isLength({ max: 2 }).withMessage("State must be a 2-letter code"),
    validate,
  ], async (req: Request, res: Response) => {
    try {
      const { zipCodes } = req.body;

      const validZips: string[] = [];
      const invalidZips: string[] = [];
      for (const zip of zipCodes) {
        const trimmed = zip.toString().trim();
        const padded = trimmed.length === 4 ? "0" + trimmed : trimmed;
        if (/^\d{5}$/.test(padded)) {
          validZips.push(padded);
        } else {
          invalidZips.push(trimmed);
        }
      }

      if (validZips.length === 0) {
        return res.status(400).json({ message: "No valid 5-digit ZIP codes provided", invalidZips });
      }

      const unique = [...new Set(validZips)];
      const searchQuery = (req.body.searchQuery || "businesses").toString().trim() || "businesses";
      const targetState = req.body.targetState ? req.body.targetState.toString().trim() : null;
      const excludeTypes = req.body.excludeTypes ? req.body.excludeTypes.toString().trim() : null;
      const keywordRuleId = req.body.keywordRuleId ? req.body.keywordRuleId.toString().trim() : null;
      if (keywordRuleId) {
        const rule = await storage.getKeywordRule(keywordRuleId);
        if (!rule) {
          return res.status(400).json({ message: "Invalid keyword rule ID" });
        }
      }
      const concurrency = Math.min(Math.max(parseInt(req.body.concurrency) || 3, 1), 25);
      const provider = ["googleplaces", "apify", "apify_gp"].includes(req.body.provider) ? req.body.provider : "apify_gp";
      const job = await storage.createJob({
        userId: req.user!.id,
        zipCodes: unique,
        totalZips: unique.length,
        searchQuery,
        targetState,
        excludeTypes,
        keywordRuleId,
        concurrency,
        provider,
      });

      processJob(job.id, (jobId, data) => {
        broadcast({ jobId, ...data });
      }).catch(err => {
        console.error(`Job ${job.id} failed:`, err);
      });

      res.json({ ...job, invalidZips: invalidZips.length > 0 ? invalidZips : undefined });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  const importUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

  app.post("/api/jobs/import-csv", requireAuth, requirePermission("scrape_jobs"), importUpload.single("file"), async (req: any, res) => {
    try {
      if (!req.file) return res.status(400).json({ message: "No file uploaded" });

      const csvText = req.file.buffer.toString("utf-8");
      const records = parse(csvText, { columns: true, skip_empty_lines: true, trim: true, bom: true });

      if (!records.length) return res.status(400).json({ message: "CSV file is empty" });

      const normalize = (headers: Record<string, string>, ...candidates: string[]) => {
        for (const key of Object.keys(headers)) {
          const lower = key.toLowerCase().replace(/[_\s]+/g, "");
          for (const c of candidates) {
            if (lower === c.toLowerCase().replace(/[_\s]+/g, "")) return key;
          }
        }
        return null;
      };

      const sample = records[0];
      const colMap = {
        businessName: normalize(sample, "businessname", "business name", "name", "company", "companyname", "title"),
        phone: normalize(sample, "phonenumber", "phone number", "phone", "tel", "telephone"),
        city: normalize(sample, "town", "city", "locality"),
        zipCode: normalize(sample, "zipcode", "zip code", "zip", "postalcode", "postal code"),
        email: normalize(sample, "email", "emailaddress", "email address"),
        contactName: normalize(sample, "dmname", "dm name", "contact", "contactname", "contact name", "owner"),
        website: normalize(sample, "website", "url", "web", "site"),
        instagram: normalize(sample, "instagram", "ig"),
        facebook: normalize(sample, "facebook", "fb"),
        linkedin: normalize(sample, "linkedin", "li"),
        address: normalize(sample, "address", "street", "streetaddress", "fulladdress", "full address"),
        state: normalize(sample, "state", "region", "province"),
        category: normalize(sample, "category", "type", "businesstype", "business type", "industry"),
        rating: normalize(sample, "rating", "stars", "score"),
        reviewCount: normalize(sample, "reviewcount", "review count", "reviews", "numreviews"),
        placeId: normalize(sample, "placeid", "place id", "place_id", "googleplaceid"),
        businessStatus: normalize(sample, "status", "businessstatus", "business status"),
      };

      if (!colMap.businessName) {
        return res.status(400).json({ message: "CSV must have a 'Business Name', 'Name', or 'Title' column" });
      }

      const searchQuery = (req.body.searchQuery || req.file.originalname || "CSV Import").replace(/\.csv$/i, "");
      const targetState = req.body.targetState || null;

      const sanitizePhone = (p: string) => (p || "").replace(/[^\d+\-() ]/g, "").trim();
      const sanitizeWebsite = (w: string) => {
        let site = (w || "").trim();
        if (site && !/^https?:\/\//i.test(site)) site = `https://${site}`;
        site = site.replace(/\/+$/, "");
        return site.length >= 10 ? site : "";
      };
      const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

      const mapped: any[] = [];
      let rejected = 0;
      for (const row of records) {
        const name = (row[colMap.businessName!] || "").trim();
        if (!name) { rejected++; continue; }

        const email = (colMap.email ? row[colMap.email] || "" : "").trim();

        mapped.push({
          businessName: name,
          address: colMap.address ? (row[colMap.address] || "").trim() : "",
          city: colMap.city ? (row[colMap.city] || "").trim() : "",
          state: colMap.state ? (row[colMap.state] || "").trim() : (targetState || ""),
          zipCode: colMap.zipCode ? (row[colMap.zipCode] || "").trim() : "",
          phone: sanitizePhone(colMap.phone ? row[colMap.phone] || "" : ""),
          website: sanitizeWebsite(colMap.website ? row[colMap.website] || "" : ""),
          email: emailRegex.test(email) ? email : "",
          contactName: colMap.contactName ? (row[colMap.contactName] || "").trim() || null : null,
          instagram: colMap.instagram ? (row[colMap.instagram] || "").trim() || null : null,
          facebook: colMap.facebook ? (row[colMap.facebook] || "").trim() || null : null,
          linkedin: colMap.linkedin ? (row[colMap.linkedin] || "").trim() || null : null,
          category: colMap.category ? (row[colMap.category] || "").trim() || null : null,
          rating: colMap.rating ? parseFloat(row[colMap.rating]) || null : null,
          reviewCount: colMap.reviewCount ? parseInt(row[colMap.reviewCount]) || null : null,
          placeId: colMap.placeId ? (row[colMap.placeId] || "").trim() || null : null,
          businessStatus: colMap.businessStatus ? (row[colMap.businessStatus] || "").trim() || null : null,
        });
      }

      const withinFileKeys = new Set<string>();
      const deduped: any[] = [];
      let withinFileDups = 0;
      const norm = (s: string) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
      const normPhone = (s: string) => (s || "").replace(/\D/g, "");
      for (const biz of mapped) {
        const key = `${norm(biz.businessName)}|${normPhone(biz.phone)}|${norm(biz.address).slice(0, 20)}`;
        if (withinFileKeys.has(key)) { withinFileDups++; continue; }
        withinFileKeys.add(key);
        deduped.push(biz);
      }

      const globalDupIndices = await storage.findGlobalDuplicates(deduped);
      const clean: any[] = [];
      for (let i = 0; i < deduped.length; i++) {
        if (!globalDupIndices.has(i)) clean.push(deduped[i]);
      }

      const totalDuplicates = withinFileDups + globalDupIndices.size;

      const job = await storage.createJob({
        userId: req.user.id,
        zipCodes: [],
        totalZips: 0,
        searchQuery,
        targetState,
        provider: "csv_import",
      });

      await storage.updateJob(job.id, {
        status: "completed",
        progress: 100,
        totalBusinessesScraped: clean.length,
      });

      let totalInserted = 0;
      const batchSize = 100;
      for (let i = 0; i < clean.length; i += batchSize) {
        const batch = clean.slice(i, i + batchSize).map((biz: any) => ({
          ...biz,
          jobId: job.id,
        }));
        const inserted = await storage.createBusinesses(batch);
        totalInserted += inserted.length;
      }

      const detectedColumns = Object.entries(colMap)
        .filter(([_, v]) => v !== null)
        .map(([field, csvHeader]) => ({ field, csvHeader }));

      res.json({
        jobId: job.id,
        total: records.length,
        imported: totalInserted,
        duplicates: totalDuplicates,
        rejected,
        detectedColumns,
      });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/jobs", requireAuth, requirePermission("scrape_jobs", "miroclean"), async (_req, res) => {
    try {
      const jobs = await storage.getJobs();
      const lite = jobs.map(j => ({
        ...j,
        zipCodes: [],
        completedZips: [],
        failedZips: [],
        noResultZips: [],
        zipCodesCount: j.zipCodes?.length || 0,
        completedZipsCount: j.completedZips?.length || 0,
        failedZipsCount: j.failedZips?.length || 0,
        noResultZipsCount: j.noResultZips?.length || 0,
      }));
      res.json(lite);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/jobs/:id", requireAuth, requirePermission("scrape_jobs"), async (req, res) => {
    try {
      const job = await storage.getJob(req.params.id);
      if (!job) return res.status(404).json({ message: "Job not found" });
      const rejectionCount = await storage.getRejectionCountByJob(req.params.id);
      res.json({ ...job, rejectionCount });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/jobs/:id", requireAuth, requirePermission("scrape_jobs"), async (req, res) => {
    try {
      cancelJob(req.params.id);
      await storage.deleteJob(req.params.id);
      res.json({ message: "Job deleted" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/jobs/:id/pause", requireAuth, requirePermission("scrape_jobs"), async (req, res) => {
    try {
      const job = await storage.getJob(req.params.id);
      if (!job) return res.status(404).json({ message: "Job not found" });
      if (job.status !== "processing") {
        return res.status(400).json({ message: "Only processing jobs can be paused" });
      }
      pauseJob(req.params.id);
      res.json({ message: "Pause signal sent" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/jobs/:id/resume", requireAuth, requirePermission("scrape_jobs"), async (req, res) => {
    try {
      const job = await storage.getJob(req.params.id);
      if (!job) return res.status(404).json({ message: "Job not found" });
      if (job.status !== "paused") {
        return res.status(400).json({ message: "Only paused jobs can be resumed" });
      }
      processJob(req.params.id, (jobId, data) => {
        broadcast({ jobId, ...data });
      }).catch(err => {
        console.error(`Job ${req.params.id} resume failed:`, err);
      });
      res.json({ message: "Job resumed" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/jobs/:id/retry-failed", requireAuth, requirePermission("scrape_jobs"), async (req, res) => {
    try {
      const job = await storage.getJob(req.params.id);
      if (!job) return res.status(404).json({ message: "Job not found" });
      if (job.provider === "csv_import") {
        return res.status(400).json({ message: "CSV import jobs cannot be retried" });
      }
      if (job.status === "processing" || isJobActive(job.id)) {
        return res.status(400).json({ message: "Job is currently running — pause it first or wait for it to finish" });
      }
      const failedZips = job.failedZips || [];
      if (failedZips.length === 0) {
        return res.status(400).json({ message: "No failed ZIPs to retry" });
      }

      const totalZips = job.zipCodes?.length || job.totalZips || 0;
      const processed = job.completedZips?.length || 0;
      await storage.updateJob(job.id, {
        failedZips: [],
        status: "pending",
        processedZips: processed,
        progress: totalZips > 0 ? Math.round((processed / totalZips) * 100) : 0,
        completedAt: null,
      });

      processJob(job.id, (jobId, data) => {
        broadcast({ jobId, ...data });
      }).catch(err => {
        console.error(`Job ${job.id} retry-failed run failed:`, err);
      });

      res.json({ message: `Retrying ${failedZips.length} failed ZIP${failedZips.length !== 1 ? "s" : ""}`, retriedCount: failedZips.length });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/jobs/:id/cancel", requireAuth, requirePermission("scrape_jobs"), async (req, res) => {
    try {
      const job = await storage.getJob(req.params.id);
      if (!job) return res.status(404).json({ message: "Job not found" });
      if (job.status !== "processing" && job.status !== "paused") {
        return res.status(400).json({ message: "Only processing or paused jobs can be cancelled" });
      }
      cancelJob(req.params.id);
      if (job.status === "paused") {
        await storage.updateJob(req.params.id, { status: "failed" });
        broadcast({ jobId: req.params.id, type: "status", status: "cancelled" });
      }
      res.json({ message: "Cancel signal sent" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

  app.post("/api/miroclean/upload-csv", requireAuth, requirePermission("miroclean"), upload.single("file"), async (req: any, res) => {
    try {
      if (!req.file) return res.status(400).json({ message: "No file uploaded" });

      const csvText = req.file.buffer.toString("utf-8");
      const records = parse(csvText, { columns: true, skip_empty_lines: true, trim: true, bom: true });

      if (!records.length) return res.status(400).json({ message: "CSV file is empty" });

      const normalize = (headers: Record<string, string>, ...candidates: string[]) => {
        for (const key of Object.keys(headers)) {
          const lower = key.toLowerCase().replace(/[_\s]+/g, "");
          for (const c of candidates) {
            if (lower === c.toLowerCase().replace(/[_\s]+/g, "")) return key;
          }
        }
        return null;
      };

      const sample = records[0];
      const colMap = {
        businessName: normalize(sample, "businessname", "business name", "name", "company", "companyname"),
        phone: normalize(sample, "phonenumber", "phone number", "phone", "tel", "telephone"),
        city: normalize(sample, "town", "city", "locality"),
        zipCode: normalize(sample, "zipcode", "zip code", "zip", "postalcode", "postal code", "zipcodetracking", "zip code tracking"),
        email: normalize(sample, "email", "emailaddress", "email address"),
        contactName: normalize(sample, "dmname", "dm name", "contact", "contactname", "contact name"),
        website: normalize(sample, "website", "url", "web"),
        instagram: normalize(sample, "instagram", "ig"),
        facebook: normalize(sample, "facebook", "fb"),
        linkedin: normalize(sample, "linkedin", "li"),
        address: normalize(sample, "address", "street", "streetaddress"),
        state: normalize(sample, "state", "region", "province"),
        category: normalize(sample, "category", "type", "businesstype", "business type"),
        dateOfLastAudit: normalize(sample, "dateoflastaudit", "date of last audit", "lastaudit", "auditdate", "audit date"),
        nameOfCurator: normalize(sample, "nameofcurator", "name of curator", "curator", "curatorname", "curator name"),
      };

      if (!colMap.businessName) {
        return res.status(400).json({ message: "CSV must have a 'Business Name' or 'Name' column" });
      }

      const label = (req.body.label || req.file.originalname || "CSV Upload").replace(/\.csv$/i, "");
      const targetState = req.body.targetState || null;
      const searchQuery = req.body.searchQuery || label;

      const job = await storage.createJob({
        userId: (req.user as any).id,
        zipCodes: [],
        totalZips: 0,
        searchQuery,
        targetState,
      });

      await storage.updateJob(job.id, {
        status: "completed",
        totalBusinessesScraped: records.length,
        processedZips: 0,
      });

      const businessRows = records.map((row: any) => {
        const customCols: Record<string, string | null> = {};
        if (colMap.dateOfLastAudit) {
          customCols.dateOfLastAudit = (row[colMap.dateOfLastAudit] || "").trim() || null;
        }
        if (colMap.nameOfCurator) {
          customCols.nameOfCurator = (row[colMap.nameOfCurator] || "").trim() || null;
        }

        return {
          jobId: job.id,
          businessName: row[colMap.businessName!] || "Unknown",
          phone: colMap.phone ? row[colMap.phone] || null : null,
          city: colMap.city ? row[colMap.city] || null : null,
          zipCode: colMap.zipCode ? row[colMap.zipCode] || null : null,
          email: colMap.email ? row[colMap.email] || null : null,
          contactName: colMap.contactName ? row[colMap.contactName] || null : null,
          website: colMap.website ? row[colMap.website] || null : null,
          instagram: colMap.instagram ? row[colMap.instagram] || null : null,
          facebook: colMap.facebook ? row[colMap.facebook] || null : null,
          linkedin: colMap.linkedin ? row[colMap.linkedin] || null : null,
          address: colMap.address ? row[colMap.address] || null : null,
          state: colMap.state ? row[colMap.state] || null : null,
          category: colMap.category ? row[colMap.category] || null : null,
          customColumns: Object.keys(customCols).length > 0 ? customCols : {},
        };
      });

      const batchSize = 100;
      let totalInserted = 0;
      for (let i = 0; i < businessRows.length; i += batchSize) {
        const inserted = await storage.createBusinesses(businessRows.slice(i, i + batchSize));
        totalInserted += inserted.length;
      }

      await storage.updateJob(job.id, { totalBusinessesScraped: totalInserted });

      res.json({ jobId: job.id, imported: totalInserted });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/miroclean/run/:jobId", requireAuth, requirePermission("miroclean"), async (req, res) => {
    try {
      const job = await storage.getJob(req.params.jobId);
      if (!job) return res.status(404).json({ message: "Job not found" });
      if (job.userId !== (req.user as any).id && (req.user as any).role !== "admin") {
        return res.status(403).json({ message: "Forbidden" });
      }

      const cleanOptions = req.body.cleanOptions || undefined;

      const result = await runMiroClean(req.params.jobId, (progress) => {
        broadcast({
          jobId: req.params.jobId,
          type: "miroclean_progress",
          progress,
        });
      }, cleanOptions);

      const cleanedCount = result.totalProcessed - result.totalRemoved;
      await storage.updateJob(req.params.jobId, {
        totalBusinessesCleaned: cleanedCount,
      });

      broadcast({
        jobId: req.params.jobId,
        type: "miroclean_complete",
        result,
      });

      res.json(result);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/miroclean/status/:jobId", requireAuth, requirePermission("miroclean"), async (req, res) => {
    try {
      const job = await storage.getJob(req.params.jobId);
      if (!job) return res.status(404).json({ message: "Job not found" });
      if (job.userId !== (req.user as any).id && (req.user as any).role !== "admin") {
        return res.status(403).json({ message: "Forbidden" });
      }
      const { data: allBiz } = await storage.getBusinessesByJob(req.params.jobId, 1, 1);
      const total = await storage.countBusinessesByJob(req.params.jobId);
      const cleaned = (await storage.getCleanedBusinessesByJob(req.params.jobId)).length;
      const uncleaned = (await storage.getUncleanedBusinessesByJob(req.params.jobId)).length;
      res.json({ total, cleaned, uncleaned, job });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/miroclean/export/:jobId", requireAuth, requirePermission("miroclean"), async (req, res) => {
    try {
      const job = await storage.getJob(req.params.jobId);
      if (!job) return res.status(404).json({ message: "Job not found" });
      if (job.userId !== (req.user as any).id && (req.user as any).role !== "admin") {
        return res.status(403).json({ message: "Forbidden" });
      }
      const allBiz = await storage.getAllBusinessesByJob(req.params.jobId);
      const clean = allBiz.filter(b => !b.flagReason);
      clean.sort((a, b) => (a.zipCode || "").localeCompare(b.zipCode || ""));
      res.json({ data: clean });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/businesses/flagged/:jobId", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const job = await storage.getJob(req.params.jobId);
      if (!job) return res.status(404).json({ message: "Job not found" });
      if (job.userId !== (req.user as any).id && (req.user as any).role !== "admin") {
        return res.status(403).json({ message: "Forbidden" });
      }
      const groups = await storage.getFlaggedBusinessesByJob(req.params.jobId);
      res.json(groups);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/businesses/flagged/:jobId/:reason", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const job = await storage.getJob(req.params.jobId);
      if (!job) return res.status(404).json({ message: "Job not found" });
      if (job.userId !== (req.user as any).id && (req.user as any).role !== "admin") {
        return res.status(403).json({ message: "Forbidden" });
      }
      const validReasons = ["wrong_state", "wrong_type", "duplicate", "excluded_keyword", "facility_excluded", "keyword_rule"];
      if (!validReasons.includes(req.params.reason)) {
        return res.status(400).json({ message: "Invalid flag reason" });
      }
      const count = await storage.deleteFlaggedByReason(req.params.jobId, req.params.reason);
      res.json({ deleted: count });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/businesses/:id", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const biz = await storage.getBusinessById(req.params.id);
      if (!biz) return res.status(404).json({ message: "Business not found" });
      const job = await storage.getJob(biz.jobId);
      if (job && job.userId !== (req.user as any).id && (req.user as any).role !== "admin") {
        return res.status(403).json({ message: "Forbidden" });
      }
      await storage.deleteBusiness(req.params.id);
      res.json({ message: "Deleted" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.patch("/api/businesses/:id/unflag", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const biz = await storage.getBusinessById(req.params.id);
      if (!biz) return res.status(404).json({ message: "Business not found" });
      const job = await storage.getJob(biz.jobId);
      if (job && job.userId !== (req.user as any).id && (req.user as any).role !== "admin") {
        return res.status(403).json({ message: "Forbidden" });
      }
      const updated = await storage.unflagBusiness(req.params.id);
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/businesses", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const jobId = req.query.jobId as string | undefined;
      if (jobId) {
        const job = await storage.getJob(jobId);
        if (!job) return res.status(404).json({ message: "Job not found" });
        if (job.userId !== (req.user as any).id && (req.user as any).role !== "admin") {
          return res.status(403).json({ message: "Forbidden" });
        }
      }
      const sortBy = req.query.sortBy as string | undefined;
      const filters = {
        jobId,
        zipCode: req.query.zipCode as string | undefined,
        verified: req.query.verified === "true" ? true : req.query.verified === "false" ? false : undefined,
        isDuplicate: req.query.isDuplicate === "true" ? true : req.query.isDuplicate === "false" ? false : undefined,
        isCleaned: req.query.isCleaned === "true" ? true : req.query.isCleaned === "false" ? false : undefined,
        flagReason: req.query.flagReason as string | undefined,
        search: req.query.search as string | undefined,
        page: req.query.page ? parseInt(req.query.page as string) : 1,
        limit: Math.min(req.query.limit ? parseInt(req.query.limit as string) : 250, 250),
        sortBy: sortBy === "zipCode" ? "zipCode" : undefined,
      };
      const result = await storage.getBusinesses(filters);
      res.json(result);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.patch("/api/businesses/:id", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const { customColumnPatch, ...rest } = req.body;
      let updates = { ...rest };
      if (customColumnPatch && typeof customColumnPatch === "object") {
        const existing = await storage.getBusinessById(req.params.id);
        if (!existing) return res.status(404).json({ message: "Business not found" });
        const cc = (existing.customColumns as Record<string, string | null>) || {};
        updates.customColumns = { ...cc, ...customColumnPatch };
      }
      const updated = await storage.updateBusiness(req.params.id, updates);
      if (!updated) return res.status(404).json({ message: "Business not found" });
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/businesses/batch-delete", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ message: "ids array required" });
      let deleted = 0;
      for (const id of ids) {
        await storage.deleteBusiness(id);
        deleted++;
      }
      res.json({ deleted });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/businesses/create", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const { jobId, ...data } = req.body;
      if (!jobId) return res.status(400).json({ message: "jobId required" });
      const biz = await storage.createBusiness({ jobId, businessName: data.businessName || "New Business", ...data });
      res.json(biz);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/jobs/:jobId/custom-columns", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const { columnName } = req.body;
      if (!columnName || typeof columnName !== "string") return res.status(400).json({ message: "columnName required" });
      const safeName = columnName.trim().slice(0, 50);
      if (!safeName) return res.status(400).json({ message: "Invalid column name" });

      const allBiz = await storage.getAllBusinessesByJob(req.params.jobId);
      let updated = 0;
      for (const biz of allBiz) {
        const existing = (biz.customColumns as Record<string, string | null>) || {};
        if (!(safeName in existing)) {
          await storage.updateBusiness(biz.id, { customColumns: { ...existing, [safeName]: null } } as any);
          updated++;
        }
      }
      res.json({ columnName: safeName, updated });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/jobs/:jobId/custom-columns/:columnName", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const colName = decodeURIComponent(req.params.columnName);
      const allBiz = await storage.getAllBusinessesByJob(req.params.jobId);
      let updated = 0;
      for (const biz of allBiz) {
        const existing = (biz.customColumns as Record<string, string | null>) || {};
        if (colName in existing) {
          const { [colName]: _, ...rest } = existing;
          await storage.updateBusiness(biz.id, { customColumns: rest } as any);
          updated++;
        }
      }
      res.json({ columnName: colName, removed: updated });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/jobs/:jobId/detect-duplicates", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const allBiz = await storage.getAllBusinessesByJob(req.params.jobId);
      const Fuse = (await import("fuse.js")).default;

      const norm = (s: string) => (s || "").toLowerCase().replace(/[^a-z0-9\s]/g, "").trim();
      const normPhone = (s: string) => (s || "").replace(/\D/g, "");

      const groups: { groupId: number; businesses: typeof allBiz }[] = [];
      const assigned = new Set<string>();
      let groupId = 0;

      const fuse = new Fuse(allBiz, {
        keys: ["businessName"],
        threshold: 0.3,
        includeScore: true,
      });

      for (const biz of allBiz) {
        if (assigned.has(biz.id)) continue;

        const matches = fuse.search(biz.businessName).filter(m =>
          m.item.id !== biz.id &&
          !assigned.has(m.item.id) &&
          (m.score || 1) < 0.35
        );

        const phoneMatches = normPhone(biz.phone || "").length >= 7
          ? allBiz.filter(b => b.id !== biz.id && !assigned.has(b.id) && normPhone(b.phone || "") === normPhone(biz.phone || "") && normPhone(b.phone || "").length >= 7)
          : [];

        const combined = new Map<string, (typeof allBiz)[0]>();
        for (const m of matches) combined.set(m.item.id, m.item);
        for (const m of phoneMatches) combined.set(m.id, m);

        if (combined.size > 0) {
          const group = [biz, ...combined.values()];
          groups.push({ groupId: groupId++, businesses: group });
          for (const g of group) assigned.add(g.id);
        }
      }

      res.json({ groups, totalGroups: groups.length, totalDuplicates: groups.reduce((s, g) => s + g.businesses.length - 1, 0) });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/jobs/:jobId/merge-duplicates", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const { keepId, deleteIds } = req.body;
      const jobId = req.params.jobId;
      if (!keepId || !Array.isArray(deleteIds)) return res.status(400).json({ message: "keepId and deleteIds required" });

      const keeper = await storage.getBusinessById(keepId);
      if (!keeper) return res.status(404).json({ message: "Keeper business not found" });
      if (keeper.jobId !== jobId) return res.status(403).json({ message: "Business does not belong to this job" });

      for (const delId of deleteIds) {
        const donor = await storage.getBusinessById(delId);
        if (!donor || donor.jobId !== jobId) continue;
        const updates: any = {};
        if (!keeper.phone && donor.phone) updates.phone = donor.phone;
        if (!keeper.email && donor.email) updates.email = donor.email;
        if (!keeper.website && donor.website) updates.website = donor.website;
        if (!keeper.instagram && donor.instagram) updates.instagram = donor.instagram;
        if (!keeper.facebook && donor.facebook) updates.facebook = donor.facebook;
        if (!keeper.linkedin && donor.linkedin) updates.linkedin = donor.linkedin;
        if (!keeper.contactName && donor.contactName) updates.contactName = donor.contactName;
        if (!keeper.category && donor.category) updates.category = donor.category;
        if (Object.keys(updates).length > 0) {
          await storage.updateBusiness(keepId, updates);
          Object.assign(keeper, updates);
        }
        await storage.deleteBusiness(delId);
      }

      const updated = await storage.getBusinessById(keepId);
      res.json({ merged: updated, deleted: deleteIds.length });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/jobs/:jobId/validate-emails", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const allBiz = await storage.getAllBusinessesByJob(req.params.jobId);
      const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
      const disposableDomains = new Set(["mailinator.com", "guerrillamail.com", "tempmail.com", "throwaway.email", "yopmail.com", "10minutemail.com", "trashmail.com", "fakeinbox.com", "sharklasers.com", "guerrillamailblock.com"]);

      let valid = 0, invalid = 0, disposable = 0, empty = 0;
      for (const biz of allBiz) {
        const email = (biz.email || "").trim();
        if (!email) { empty++; continue; }

        let status = "valid";
        if (!emailRegex.test(email)) {
          status = "invalid";
          invalid++;
        } else {
          const domain = email.split("@")[1]?.toLowerCase();
          if (disposableDomains.has(domain)) {
            status = "disposable";
            disposable++;
          } else {
            valid++;
          }
        }

        const existing = (biz.customColumns as Record<string, string | null>) || {};
        await storage.updateBusiness(biz.id, { customColumns: { ...existing, "Email Status": status } } as any);
      }

      res.json({ valid, invalid, disposable, empty, total: allBiz.length });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/jobs/:jobId/calculate-scores", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const allBiz = await storage.getAllBusinessesByJob(req.params.jobId);
      let updated = 0;
      for (const biz of allBiz) {
        let score = 0;
        if (biz.website) score += 20;
        if (biz.email) score += 20;
        if (biz.phone) score += 15;
        if (biz.instagram) score += 10;
        if (biz.facebook) score += 10;
        if (biz.linkedin) score += 10;
        if (biz.category) score += 10;
        if (biz.googleVerified) score += 5;
        await storage.updateBusiness(biz.id, { dataQualityScore: score });
        updated++;
      }
      res.json({ updated, total: allBiz.length });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/errors", requireAuth, requirePermission("error_logs"), async (req, res) => {
    try {
      const jobId = req.query.jobId as string;
      if (!jobId) return res.status(400).json({ message: "jobId is required" });
      const page = req.query.page ? parseInt(req.query.page as string) : 1;
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;
      const result = await storage.getErrorLogsByJob(jobId, page, limit);
      res.json(result);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  function buildCsvRows(bizList: any[]): string[] {
    const headers = ["BUSINESS NAME","PHONE NUMBER","TOWN","ZIP CODE","EMAIL","DM NAME","WEBSITE","INSTAGRAM","FACEBOOK","LINKEDIN","AI CATEGORY","CONFIDENCE"];
    const csvRows = [headers.join(",")];
    for (const biz of bizList) {
      const row = [
        `"${(biz.businessName || "").replace(/"/g, '""')}"`,
        `"${(biz.phone || "").replace(/"/g, '""')}"`,
        `"${(biz.city || "").replace(/"/g, '""')}"`,
        `"${(biz.zipCode || "-").replace(/"/g, '""')}"`,
        `"${(biz.email || "").replace(/"/g, '""')}"`,
        `"${(biz.contactName || "").replace(/"/g, '""')}"`,
        `"${(biz.website || "").replace(/"/g, '""')}"`,
        `"${(biz.instagram || "").replace(/"/g, '""')}"`,
        `"${(biz.facebook || "").replace(/"/g, '""')}"`,
        `"${(biz.linkedin || "").replace(/"/g, '""')}"`,
        `"${(biz.aiCategory || "").replace(/"/g, '""')}"`,
        `"${biz.confidenceScore != null ? biz.confidenceScore : ""}"`,
      ];
      csvRows.push(row.join(","));
    }
    return csvRows;
  }

  app.get("/api/export/all/csv", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const bizList = await storage.getAllBusinesses();
      const csvRows = buildCsvRows(bizList);
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", `attachment; filename=miroscrape-export-all.csv`);
      res.send(csvRows.join("\n"));
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/export/:jobId/csv", requireAuth, requirePermission("businesses"), async (req, res) => {
    try {
      const job = await storage.getJob(req.params.jobId);
      const bizList = req.query.cleaned === "true"
        ? await storage.getCleanedBusinessesByJob(req.params.jobId)
        : await storage.getAllBusinessesByJob(req.params.jobId);
      const csvRows = buildCsvRows(bizList);
      const rawLabel = job
        ? `${job.searchQuery}${job.targetState ? `-in-${job.targetState}` : ""}`.replace(/[^a-zA-Z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "")
        : "";
      const label = rawLabel || req.params.jobId;
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", `attachment; filename=${label}.csv`);
      res.send(csvRows.join("\n"));
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // --- ZIP Codes ---

  app.get("/api/zip-codes/states", requireAuth, requirePermission("zip_codes", "scrape_jobs"), async (_req, res) => {
    try {
      const states = await storage.getZipCodeStates();
      res.json(states);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/zip-codes", requireAuth, requirePermission("zip_codes", "scrape_jobs"), async (req, res) => {
    try {
      const state = req.query.state as string;
      if (!state) return res.status(400).json({ message: "state query parameter is required" });
      const zips = await storage.getZipCodesByState(state);
      res.json(zips);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/zip-codes", requireAuth, requireAdmin, async (req, res) => {
    try {
      let { zip, state, city, county } = req.body;
      if (!zip || !state) return res.status(400).json({ message: "zip and state are required" });
      zip = String(zip).trim();
      if (zip.length > 5) zip = zip.slice(0, 5);
      if (!/^\d{5}$/.test(zip)) return res.status(400).json({ message: "ZIP must be exactly 5 numeric digits (ZIP+4 not accepted)" });
      state = String(state).trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(state)) return res.status(400).json({ message: "State must be a 2-letter code" });
      const created = await storage.createZipCode({ zip, state, city: city?.trim() || null, county: county?.trim() || null });
      res.json(created);
    } catch (error: any) {
      if (error.message?.includes("duplicate")) {
        return res.status(409).json({ message: "This ZIP code already exists for this state" });
      }
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/zip-codes/:id", requireAuth, requireAdmin, async (req, res) => {
    try {
      await storage.deleteZipCode(req.params.id);
      res.json({ message: "ZIP code deleted" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // --- Keyword Rules CRUD ---

  app.get("/api/keyword-rules", requireAuth, requirePermission("keyword_rules", "miroclean", "scrape_jobs"), async (_req, res) => {
    try {
      const rules = await storage.getKeywordRules();
      res.json(rules);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/keyword-rules", requireAuth, requirePermission("keyword_rules"), async (req, res) => {
    try {
      const { name, requiredKeywords, blockedKeywords, strongRequireKeywords, matchMode } = req.body;
      if (!name || typeof name !== "string" || name.trim().length === 0) {
        return res.status(400).json({ message: "Name is required" });
      }
      const rule = await storage.createKeywordRule({
        name: name.trim(),
        requiredKeywords: requiredKeywords || null,
        blockedKeywords: blockedKeywords || null,
        strongRequireKeywords: strongRequireKeywords || null,
        matchMode: matchMode || "contains",
        isDefault: false,
      });
      res.json(rule);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.patch("/api/keyword-rules/:id", requireAuth, requirePermission("keyword_rules"), async (req, res) => {
    try {
      const existing = await storage.getKeywordRule(req.params.id);
      if (!existing) return res.status(404).json({ message: "Rule not found" });
      const { name, requiredKeywords, blockedKeywords, strongRequireKeywords, matchMode } = req.body;
      const updated = await storage.updateKeywordRule(req.params.id, {
        ...(name !== undefined && { name }),
        ...(requiredKeywords !== undefined && { requiredKeywords }),
        ...(blockedKeywords !== undefined && { blockedKeywords }),
        ...(strongRequireKeywords !== undefined && { strongRequireKeywords }),
        ...(matchMode !== undefined && { matchMode }),
      });
      res.json(updated);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/keyword-rules/:id", requireAuth, requirePermission("keyword_rules"), async (req, res) => {
    try {
      const existing = await storage.getKeywordRule(req.params.id);
      if (!existing) return res.status(404).json({ message: "Rule not found" });
      if (existing.isDefault) return res.status(400).json({ message: "Cannot delete default templates" });
      const jobsUsingRule = await storage.getJobsByKeywordRule(req.params.id);
      if (jobsUsingRule > 0) return res.status(400).json({ message: `Cannot delete: ${jobsUsingRule} job(s) reference this rule` });
      await storage.deleteKeywordRule(req.params.id);
      res.json({ message: "Deleted" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // --- API Key Management (admin only) ---

  app.post("/api/api-keys", requireAuth, requirePermission("api_keys"), async (req, res) => {
    try {
      const { name } = req.body;
      if (!name || typeof name !== "string" || name.trim().length === 0) {
        return res.status(400).json({ message: "API key name is required" });
      }
      const key = `msk_${randomBytes(32).toString("hex")}`;
      const apiKey = await storage.createApiKey({
        name: name.trim(),
        key,
        userId: req.user!.id,
      });
      res.json({ ...apiKey, key });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/api-keys", requireAuth, requirePermission("api_keys"), async (req, res) => {
    try {
      const keys = await storage.getApiKeys();
      const masked = keys.map(k => ({
        ...k,
        key: k.key.slice(0, 8) + "..." + k.key.slice(-4),
      }));
      res.json(masked);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.patch("/api/api-keys/:id", requireAuth, requirePermission("api_keys"), async (req, res) => {
    try {
      const { isActive } = req.body;
      const updated = await storage.updateApiKey(req.params.id, { isActive });
      if (!updated) return res.status(404).json({ message: "API key not found" });
      res.json({ ...updated, key: updated.key.slice(0, 8) + "..." + updated.key.slice(-4) });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/api-keys/:id", requireAuth, requirePermission("api_keys"), async (req, res) => {
    try {
      await storage.deleteApiKey(req.params.id);
      res.json({ message: "API key deleted" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // --- CSV Enrichment ---

  const enrichmentUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

  const CSV_COLUMN_MAP: Record<string, string> = {
    "business name": "businessName",
    "business_name": "businessName",
    "name": "businessName",
    "phone number": "phone",
    "phone_number": "phone",
    "phone": "phone",
    "town": "town",
    "city": "town",
    "zip code": "zipCode",
    "zip_code": "zipCode",
    "zipcode": "zipCode",
    "zip": "zipCode",
    "email": "email",
    "dm name": "dmName",
    "dm_name": "dmName",
    "contact name": "dmName",
    "contact_name": "dmName",
    "website": "website",
    "instagram": "instagram",
    "facebook": "facebook",
    "linkedin": "linkedin",
  };

  function parseCSVToRows(csvText: string): import("@shared/schema").EnrichmentRow[] {
    const records = parse(csvText, { columns: true, skip_empty_lines: true, trim: true, bom: true }) as Record<string, string>[];
    return records.map(record => {
      const row: any = {
        businessName: "", phone: "", town: "", zipCode: "",
        email: "", dmName: "", website: "", instagram: "", facebook: "", linkedin: "",
      };
      for (const [csvCol, value] of Object.entries(record)) {
        const normalized = csvCol.toLowerCase().trim();
        const mapped = CSV_COLUMN_MAP[normalized];
        if (mapped) {
          row[mapped] = (value || "").trim();
        }
      }
      return row as import("@shared/schema").EnrichmentRow;
    });
  }

  app.post("/api/enrichment/upload", requireAuth, requirePermission("csv_enrichment"), enrichmentUpload.single("file"), async (req: any, res) => {
    try {
      if (!req.file) return res.status(400).json({ message: "No file uploaded" });
      const { state, fillZipCodes, findInstagram, findFacebook, findLinkedin, findDmName } = req.body;
      if (!state || !/^[A-Z]{2}$/.test(state.toUpperCase())) {
        return res.status(400).json({ message: "Valid 2-letter state code required" });
      }
      const csvText = req.file.buffer.toString("utf-8");
      const rows = parseCSVToRows(csvText);
      if (rows.length === 0) return res.status(400).json({ message: "CSV has no data rows" });

      const job = await storage.createEnrichmentJob({
        userId: req.user!.id,
        state: state.toUpperCase(),
        fileName: req.file.originalname || "upload.csv",
        totalRows: rows.length,
        options: {
          fillZipCodes: fillZipCodes === "true" || fillZipCodes === true,
          findInstagram: findInstagram === "true" || findInstagram === true,
          findFacebook: findFacebook === "true" || findFacebook === true,
          findLinkedin: findLinkedin === "true" || findLinkedin === true,
          findDmName: findDmName === "true" || findDmName === true,
        },
      });

      await storage.updateEnrichmentJob(job.id, { rows });

      processEnrichmentJob(job.id, (progress) => {
        broadcast({ type: "enrichment_progress", ...progress });
      });

      res.json(job);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/enrichment/jobs", requireAuth, requirePermission("csv_enrichment"), async (req, res) => {
    try {
      const user = req.user as any;
      const jobs = user.role === "admin"
        ? await storage.getEnrichmentJobs()
        : await storage.getEnrichmentJobs(user.id);
      res.json(jobs);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/enrichment/jobs/:id", requireAuth, requirePermission("csv_enrichment"), async (req, res) => {
    try {
      const job = await storage.getEnrichmentJob(req.params.id);
      if (!job) return res.status(404).json({ message: "Job not found" });
      const isAdmin = (req.user as any).role === "admin";
      if (job.userId !== req.user!.id && !isAdmin) return res.status(403).json({ message: "Access denied" });
      res.json(job);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.get("/api/enrichment/jobs/:id/download", requireAuth, requirePermission("csv_enrichment"), async (req, res) => {
    try {
      const job = await storage.getEnrichmentJob(req.params.id);
      if (!job) return res.status(404).json({ message: "Job not found" });
      const isAdmin = (req.user as any).role === "admin";
      if (job.userId !== req.user!.id && !isAdmin) return res.status(403).json({ message: "Access denied" });

      const rows = (job.rows as import("@shared/schema").EnrichmentRow[]) || [];
      const headers = ["Business Name", "Phone Number", "Town", "Zip Code", "Email", "DM Name", "Website", "Instagram", "Facebook", "LinkedIn"];

      const escapeCSV = (val: string) => {
        if (!val) return "";
        if (val.includes(",") || val.includes('"') || val.includes("\n")) {
          return `"${val.replace(/"/g, '""')}"`;
        }
        return val;
      };

      const csvLines = [headers.join(",")];
      for (const row of rows) {
        csvLines.push([
          escapeCSV(row.businessName || ""),
          escapeCSV(row.phone || ""),
          escapeCSV(row.town || ""),
          escapeCSV(row.zipCode || ""),
          escapeCSV(row.email || ""),
          escapeCSV(row.dmName || ""),
          escapeCSV(row.website || ""),
          escapeCSV(row.instagram || ""),
          escapeCSV(row.facebook || ""),
          escapeCSV(row.linkedin || ""),
        ].join(","));
      }

      const csvContent = csvLines.join("\n");
      const fileName = `enriched_${job.fileName || "data"}.csv`;
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      res.send(csvContent);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/enrichment/jobs/:id", requireAuth, requirePermission("csv_enrichment"), async (req, res) => {
    try {
      const job = await storage.getEnrichmentJob(req.params.id);
      if (!job) return res.status(404).json({ message: "Job not found" });
      const isAdmin = (req.user as any).role === "admin";
      if (job.userId !== req.user!.id && !isAdmin) return res.status(403).json({ message: "Access denied" });
      await storage.deleteEnrichmentJob(req.params.id);
      res.json({ message: "Enrichment job deleted" });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // --- Public API (API key auth) ---

  async function requireApiKey(req: Request, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ error: "Missing or invalid API key. Use: Authorization: Bearer <your_api_key>" });
    }
    const key = authHeader.slice(7);
    const apiKey = await storage.getApiKeyByKey(key);
    if (!apiKey || !apiKey.isActive) {
      return res.status(401).json({ error: "Invalid or inactive API key" });
    }
    await storage.updateApiKey(apiKey.id, { lastUsedAt: new Date() });
    next();
  }

  app.get("/api/v1/businesses", requireApiKey, async (req, res) => {
    try {
      const filters = {
        jobId: req.query.jobId as string | undefined,
        zipCode: req.query.zipCode as string | undefined,
        verified: req.query.verified === "true" ? true : req.query.verified === "false" ? false : undefined,
        isDuplicate: req.query.isDuplicate === "true" ? true : req.query.isDuplicate === "false" ? false : undefined,
        isCleaned: req.query.isCleaned === "true" ? true : req.query.isCleaned === "false" ? false : undefined,
        search: req.query.search as string | undefined,
        page: req.query.page ? parseInt(req.query.page as string) : 1,
        limit: Math.min(req.query.limit ? parseInt(req.query.limit as string) : 250, 250),
      };
      const result = await storage.getBusinesses(filters);
      res.json(result);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/v1/businesses/:id", requireApiKey, async (req, res) => {
    try {
      const biz = await storage.getBusinessById(req.params.id);
      if (!biz) return res.status(404).json({ error: "Business not found" });
      res.json(biz);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/v1/jobs", requireApiKey, async (req, res) => {
    try {
      const jobs = await storage.getJobs();
      res.json(jobs.map(j => ({
        id: j.id,
        status: j.status,
        progress: j.progress,
        totalZips: j.totalZips,
        processedZips: j.processedZips,
        totalBusinessesScraped: j.totalBusinessesScraped,
        totalBusinessesCleaned: j.totalBusinessesCleaned,
        createdAt: j.createdAt,
        completedAt: j.completedAt,
      })));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/v1/stats", requireApiKey, async (_req, res) => {
    try {
      const stats = await storage.getDashboardStats();
      res.json(stats);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  return httpServer;
}
