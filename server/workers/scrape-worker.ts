import { storage } from "../storage";
import { crawlContactsScrapingBee } from "../services/scrapingbee";
import { searchBusinessesByZipBatchGooglePlaces, fetchPlaceDetails } from "../services/google-places";
import { searchBusinessesByZipBatchApify } from "../services/apify";
import { extractContactName } from "../services/contact-extractor";
import { extractFromWebsite } from "../services/email-extractor";
import { evaluateLead } from "../services/keyword-filter";
import { organizeBusinessData } from "../services/ai-organizer";
import type { InsertBusiness, KeywordRule } from "@shared/schema";
import type { GooglePlacesResult } from "../services/google-places";

type ProgressCallback = (jobId: string, data: any) => void;

interface Rejection {
  placeId: string;
  businessName: string;
  returnedState: string;
  returnedZip: string;
  expectedState: string;
  expectedZip: string;
  reason: "state_mismatch" | "zip_not_requested" | "unknown_state" | "blocked_keyword" | "missing_required_keyword" | "missing_strong_required_keyword" | "excluded_type";
  matchedKeyword?: string;
}

const activeJobs = new Map<string, "running" | "pausing" | "cancelled">();

export function cancelJob(jobId: string) {
  activeJobs.set(jobId, "cancelled");
}

export function pauseJob(jobId: string) {
  if (activeJobs.get(jobId) === "running") {
    activeJobs.set(jobId, "pausing");
  }
}

export function isJobActive(jobId: string): boolean {
  return activeJobs.get(jobId) === "running";
}

function normalizeZip(zip: string): string | null {
  const trimmed = zip.toString().trim();
  const padded = trimmed.length === 4 ? "0" + trimmed : trimmed;
  return /^\d{5}$/.test(padded) ? padded : null;
}

function shouldStop(jobId: string): boolean {
  const state = activeJobs.get(jobId);
  return state === "cancelled" || state === "pausing";
}

class Semaphore {
  private queue: (() => void)[] = [];
  private active = 0;

  constructor(private max: number) {}

  async acquire(): Promise<void> {
    if (this.active < this.max) {
      this.active++;
      return;
    }
    return new Promise<void>((resolve) => {
      this.queue.push(() => {
        this.active++;
        resolve();
      });
    });
  }

  release(): void {
    this.active--;
    if (this.queue.length > 0) {
      const next = this.queue.shift()!;
      next();
    }
  }
}

const EXCLUDED_EMAIL_DOMAINS = [
  "sentry.io", "wixpress.com", "googleapis.com", "googleusercontent.com",
  "w3.org", "schema.org", "facebook.com", "twitter.com", "instagram.com",
  "example.com", "placeholder.com", "email.com", "test.com",
];

const INVALID_EMAIL_EXTENSIONS = [
  ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".ico", ".bmp",
  ".css", ".js", ".map", ".woff", ".woff2", ".ttf", ".eot",
  ".pdf", ".doc", ".zip", ".mp4", ".mp3",
];

function isValidEmail(email: string): boolean {
  if (!email || email.length < 5) return false;
  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  if (!emailRegex.test(email)) return false;
  const domain = email.split("@")[1];
  if (!domain) return false;
  if (EXCLUDED_EMAIL_DOMAINS.some(d => domain.includes(d))) return false;
  if (email.includes("..") || email.startsWith(".")) return false;
  const lower = email.toLowerCase();
  if (INVALID_EMAIL_EXTENSIONS.some(ext => lower.endsWith(ext))) return false;
  if (lower.includes("noreply") || lower.includes("no-reply") || lower.includes("mailer-daemon")) return false;
  const tld = domain.split(".").pop() || "";
  if (tld.length < 2 || tld.length > 24) return false;
  return true;
}

function getDomain(url: string): string {
  try {
    const u = url.startsWith("http") ? url : "https://" + url;
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function normalizeBusinessKey(name: string, address: string): string {
  const n = (name || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 40);
  const a = (address || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 40);
  return `${n}|${a}`;
}

function sanitizeBusiness(biz: InsertBusiness): InsertBusiness | null {
  const name = (biz.businessName || "").trim();
  if (!name) return null;

  const phone = (biz.phone || "").replace(/[^\d+\-() ]/g, "").trim();
  let website = (biz.website || "").trim();
  if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
  website = website.replace(/\/+$/, "");
  if (website && website.length < 10) website = "";

  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  const email = (biz.email || "").trim();
  const cleanEmail = emailRegex.test(email) ? email : "";

  return {
    ...biz,
    businessName: name,
    address: (biz.address || "").trim(),
    city: (biz.city || "").trim(),
    state: (biz.state || "").trim(),
    phone,
    website,
    email: cleanEmail,
    contactName: (biz.contactName || "").trim() || null,
    instagram: (biz.instagram || "").trim() || null,
    facebook: (biz.facebook || "").trim() || null,
    linkedin: (biz.linkedin || "").trim() || null,
    category: (biz.category || "").trim() || null,
  };
}

const BATCH_SIZE = 10;
const MAX_PARALLEL_BATCHES = 5;

interface AcceptedPlace {
  zip: string;
  place: any;
  zipToCheck: string;
}

function filterResults(
  results: any[],
  zip: string,
  targetState: string | null,
  inputZipSet: Set<string>,
  keywordRule: KeywordRule | null,
  excludeTypes: string[] | null,
): { accepted: AcceptedPlace[]; rejections: Rejection[] } {
  const rejections: Rejection[] = [];
  const accepted: AcceptedPlace[] = [];
  const normalizedTargetState = targetState?.toUpperCase().trim() || null;

  const normalizedExcludes = (excludeTypes || []).map(t => t.toLowerCase().trim()).filter(Boolean);

  for (const place of results) {
    if (!place.business_name) continue;

    const resultState = (place.state || "").toUpperCase().trim();
    const resultZip = (place.zip_code || "").slice(0, 5);

    if (normalizedTargetState) {
      if (!resultState || resultState.length !== 2) {
        rejections.push({
          placeId: place.place_id, businessName: place.business_name,
          returnedState: place.state || "", returnedZip: resultZip || zip,
          expectedState: normalizedTargetState, expectedZip: zip, reason: "unknown_state",
        });
        continue;
      }
      if (resultState !== normalizedTargetState) {
        rejections.push({
          placeId: place.place_id, businessName: place.business_name,
          returnedState: place.state, returnedZip: resultZip || zip,
          expectedState: normalizedTargetState, expectedZip: zip, reason: "state_mismatch",
        });
        continue;
      }
    }

    const zipToCheck = resultZip || zip;
    if (!inputZipSet.has(zipToCheck)) {
      if (normalizedTargetState && resultState === normalizedTargetState) {
      } else {
        rejections.push({
          placeId: place.place_id, businessName: place.business_name,
          returnedState: place.state, returnedZip: resultZip,
          expectedState: normalizedTargetState || "", expectedZip: zip, reason: "zip_not_requested",
        });
        continue;
      }
    }

    if (normalizedExcludes.length > 0) {
      const nameLower = place.business_name.toLowerCase();
      const categoryLower = (place.category || "").toLowerCase();
      const matchedExclude = normalizedExcludes.find(term =>
        nameLower.includes(term) || categoryLower.includes(term)
      );
      if (matchedExclude) {
        rejections.push({
          placeId: place.place_id, businessName: place.business_name,
          returnedState: place.state || "", returnedZip: resultZip || zip,
          expectedState: normalizedTargetState || "", expectedZip: zip,
          reason: "excluded_type", matchedKeyword: matchedExclude,
        });
        continue;
      }
    }

    if (keywordRule) {
      const filterResult = evaluateLead(
        { businessName: place.business_name, category: place.category, website: place.website },
        keywordRule
      );
      if (!filterResult.accepted) {
        rejections.push({
          placeId: place.place_id, businessName: place.business_name,
          returnedState: place.state || "", returnedZip: resultZip || zip,
          expectedState: normalizedTargetState || "", expectedZip: zip,
          reason: filterResult.reason as any, matchedKeyword: filterResult.matchedKeyword,
        });
        continue;
      }
    }

    accepted.push({ zip, place, zipToCheck: inputZipSet.has(zipToCheck) ? zipToCheck : zip });
  }

  return { accepted, rejections };
}

function raceTimeout<T>(promise: Promise<T>, ms: number, fallback: T, label: string): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => {
      console.warn(`[scrape-worker] WATCHDOG: ${label} timed out after ${Math.round(ms / 1000)}s — continuing with partial data`);
      resolve(fallback);
    }, ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err: any) => {
        clearTimeout(timer);
        console.warn(`[scrape-worker] ${label} failed: ${err?.message || err}`);
        resolve(fallback);
      },
    );
  });
}

function enrichBusiness(
  jobId: string,
  place: any,
  zipToCheck: string,
  batchContactMap: Map<string, any>,
): { buildBiz: () => Promise<InsertBusiness> } {
  let contactName: string | null = null;
  let email: string | null = null;
  let instagram: string | null = null;
  let facebook: string | null = null;
  let linkedin: string | null = null;

  if (place.inlineEmails && place.inlineEmails.length > 0) {
    const valid = place.inlineEmails.map((e: string) => e.toLowerCase()).filter(isValidEmail);
    email = valid[0] || null;
  }
  if (place.inlineInstagram) instagram = place.inlineInstagram;
  if (place.inlineFacebook) facebook = place.inlineFacebook;
  if (place.inlineLinkedin) linkedin = place.inlineLinkedin;

  if (place.website && !email) {
    const domain = getDomain(place.website);
    const batchResult = domain ? batchContactMap.get(domain) : null;
    if (batchResult) {
      if (batchResult.emails?.length > 0 && !email) {
        const valid = batchResult.emails.map((e: string) => e.toLowerCase()).filter(isValidEmail);
        email = valid[0] || null;
      }
      if (batchResult.socials?.instagram && !instagram) instagram = batchResult.socials.instagram;
      if (batchResult.socials?.facebook && !facebook) facebook = batchResult.socials.facebook;
      if (batchResult.socials?.linkedin && !linkedin) linkedin = batchResult.socials.linkedin;
    }
  }

  const enrichTasks: Promise<void>[] = [];

  if (place.hasFullDetails && place.reviews && place.reviews.length > 0) {
    enrichTasks.push(
      extractContactName(place.business_name, place.reviews)
        .then(name => { contactName = name; })
        .catch(async (err: any) => {
          await storage.createErrorLog({
            jobId, zipCode: zipToCheck,
            message: `Contact extraction failed for ${place.business_name}: ${err.message}`,
            type: "warning",
          });
        })
    );
  }

  if (place.website && !email && !instagram && !facebook && !linkedin) {
    enrichTasks.push(
      extractFromWebsite(place.website, false)
        .then(extraction => {
          if (!email && extraction.email) email = extraction.email;
          if (!instagram && extraction.instagram) instagram = extraction.instagram;
          if (!facebook && extraction.facebook) facebook = extraction.facebook;
          if (!linkedin && extraction.linkedin) linkedin = extraction.linkedin;
        })
        .catch(() => {})
    );
  }

  const buildBiz = async (): Promise<InsertBusiness> => {
    if (enrichTasks.length > 0) {
      await raceTimeout(
        Promise.all(enrichTasks).then(() => undefined),
        75_000,
        undefined,
        `Enrichment for "${place.business_name}"`,
      );
    }
    return {
      jobId,
      businessName: place.business_name,
      address: place.address,
      city: place.city,
      state: place.state,
      zipCode: zipToCheck,
      phone: place.phone,
      website: place.website,
      category: place.category,
      googleVerified: place.verified,
      rating: place.rating,
      reviewCount: place.review_count,
      contactName,
      email,
      instagram,
      facebook,
      linkedin,
      placeId: place.place_id,
      businessStatus: place.business_status,
      rawData: place,
    } as InsertBusiness;
  };

  return { buildBiz };
}

export async function processJob(jobId: string, onProgress?: ProgressCallback) {
  if (activeJobs.get(jobId) === "running") {
    console.log(`[scrape-worker] Job ${jobId} already running, skipping duplicate start`);
    return;
  }

  const job = await storage.getJob(jobId);
  if (!job) throw new Error(`Job ${jobId} not found`);

  if (job.status !== "pending" && job.status !== "processing" && job.status !== "paused") {
    console.log(`[scrape-worker] Job ${jobId} has status "${job.status}", not starting`);
    return;
  }

  activeJobs.set(jobId, "running");

  let keywordRule: KeywordRule | null = null;
  if (job.keywordRuleId) {
    keywordRule = (await storage.getKeywordRule(job.keywordRuleId)) || null;
    if (keywordRule) {
      console.log(`[scrape-worker] Job ${jobId}: Using keyword rule "${keywordRule.name}"`);
    }
  }

  const parsedExcludeTypes: string[] | null = job.excludeTypes
    ? job.excludeTypes.split(",").map((s: string) => s.trim()).filter(Boolean)
    : null;
  if (parsedExcludeTypes && parsedExcludeTypes.length > 0) {
    console.log(`[scrape-worker] Job ${jobId}: Excluding types during scraping: ${parsedExcludeTypes.join(", ")}`);
  }

  const concurrency = Math.min(Math.max(job.concurrency || 5, 1), 50);
  const completedSet = new Set<string>(job.completedZips || []);
  const failedSet = new Set<string>(job.failedZips || []);
  const noResultSet = new Set<string>(job.noResultZips || []);

  const allZips = job.zipCodes
    .map(z => normalizeZip(z))
    .filter((z): z is string => z !== null);

  const inputZipSet = new Set<string>(allZips);

  const remainingZips = allZips.filter(z => !completedSet.has(z) && !failedSet.has(z) && !noResultSet.has(z));

  if (remainingZips.length === 0) {
    await storage.updateJob(jobId, {
      status: "completed",
      progress: 100,
      processedZips: allZips.length,
      completedAt: new Date(),
    });
    if (onProgress) onProgress(jobId, { type: "status", status: "completed" });
    activeJobs.delete(jobId);
    return;
  }

  const startTime = Date.now();
  await storage.updateJob(jobId, { status: "processing", startedAt: new Date() });
  if (onProgress) onProgress(jobId, { type: "status", status: "processing" });

  let totalScraped = job.totalBusinessesScraped || 0;
  let zipsProcessedThisRun = 0;
  const enrichRetryCounts = new Map<string, number>();
  const MAX_ENRICH_RETRIES = 1;

  const parallelBatches = Math.min(MAX_PARALLEL_BATCHES, Math.ceil(concurrency / BATCH_SIZE));
  const waveSize = parallelBatches * BATCH_SIZE;

  const normalizedProvider = ["apify_gp", "apify", "googleplaces"].includes(job.provider) ? job.provider : "apify_gp";
  if (normalizedProvider !== job.provider) {
    console.log(`[scrape-worker] Job ${jobId}: Legacy provider "${job.provider}" normalized to "${normalizedProvider}"`);
  }
  const useGooglePlaces = normalizedProvider === "googleplaces";
  const useApify = normalizedProvider === "apify" || normalizedProvider === "apify_gp";
  const useGpEnrichment = normalizedProvider === "apify_gp";
  let gpDisabled = !useGooglePlaces;
  let apifyDisabled = !useApify;
  let gpEnrichDisabled = !useGpEnrichment;
  console.log(`[scrape-worker] Job ${jobId}: Provider "${job.provider}" — Apify: ${useApify ? "enabled" : "disabled"}, GP-Search: ${useGooglePlaces ? "enabled" : "disabled"}, GP-Enrich: ${useGpEnrichment ? "enabled" : "disabled"}`);

  for (let waveStart = 0; waveStart < remainingZips.length; waveStart += waveSize) {
    if (shouldStop(jobId)) break;

    const primarySearchDown = (useApify && apifyDisabled) || (!useApify && useGooglePlaces && gpDisabled);
    if (primarySearchDown) {
      const reasons: string[] = [];
      if (gpDisabled && useGooglePlaces) reasons.push("Google Places disabled (billing or quota)");
      if (apifyDisabled && useApify) reasons.push("Apify disabled (billing or error)");
      const reasonStr = reasons.length > 0 ? reasons.join("; ") : "All engines unavailable";
      console.log(`[scrape-worker] Job ${jobId}: All scrape engines disabled — auto-pausing job. ${reasonStr}`);
      await storage.createErrorLog({
        jobId, zipCode: "ALL", type: "error",
        message: `Job auto-paused: ${reasonStr}. No working scrape engines available.`,
      });
      const totalProcessed = completedSet.size + failedSet.size;
      await storage.updateJob(jobId, {
        status: "paused",
        processedZips: totalProcessed,
        progress: Math.round((totalProcessed / allZips.length) * 100),
        totalBusinessesScraped: totalScraped,
        completedZips: Array.from(completedSet),
        failedZips: Array.from(failedSet),
        noResultZips: Array.from(noResultSet),
        checkpointZip: remainingZips[waveStart - 1] || remainingZips[0],
      });
      if (onProgress) {
        onProgress(jobId, {
          type: "error",
          message: `Job auto-paused: ${reasonStr}. No working scrape engines available.`,
          processedZips: totalProcessed,
          totalZips: allZips.length,
        });
      }
      activeJobs.delete(jobId);
      return;
    }

    const waveZips = remainingZips.slice(waveStart, waveStart + waveSize);
    const waveStartTime = Date.now();

    console.log(`[scrape-worker] Job ${jobId}: WAVE ${Math.floor(waveStart / waveSize) + 1} — ${waveZips.length} ZIPs (batches of ${BATCH_SIZE}, ${parallelBatches} parallel)`);

    if (onProgress) {
      onProgress(jobId, {
        type: "progress",
        message: `Searching ${waveZips.length} ZIPs (${job.provider === "apify_gp" ? "Apify + Google Places" : job.provider === "apify" ? "Apify" : "Google Places"})...`,
        processedZips: completedSet.size + failedSet.size,
        totalZips: allZips.length,
      });
    }

    const searchBatches: string[][] = [];
    for (let i = 0; i < waveZips.length; i += BATCH_SIZE) {
      searchBatches.push(waveZips.slice(i, i + BATCH_SIZE));
    }

    const allSearchResults = new Map<string, any[]>();
    const searchErrors = new Map<string, string>();
    let quotaExceeded = false;

    const batchSemaphore = new Semaphore(parallelBatches);

    const gpBatchResults = new Map<string, any[]>();
    const apifyBatchResults = new Map<string, any[]>();
    let waveGpFailed = false;
    let waveApifyFailed = false;
    let waveGpErrorMsg = "";
    let waveApifyErrorMsg = "";

    const searchPromises = searchBatches.map(async (batchZips, batchIdx) => {
      await batchSemaphore.acquire();
      let gpFailed = false, apifyFailed = false;
      let gpErrorMsg = "", apifyErrorMsg = "";
      try {
        if (shouldStop(jobId) || quotaExceeded) return;
        const engineLabel = useApify ? "Apify-searching" : "GP-searching";
        console.log(`[scrape-worker] Job ${jobId}: Batch ${batchIdx + 1}/${searchBatches.length} ${engineLabel} ${batchZips.length} ZIPs: ${batchZips.join(", ")}`);

        const promises: Promise<void>[] = [];

        if (useGooglePlaces && !gpDisabled) {
          promises.push(
            searchBusinessesByZipBatchGooglePlaces(batchZips, job.searchQuery, job.targetState, job.detailLimit)
              .then(results => {
                for (const [zip, places] of results) {
                  const existing = gpBatchResults.get(zip) || [];
                  gpBatchResults.set(zip, existing.concat(places));
                }
              })
              .catch(err => {
                const msg = err.message || String(err);
                console.log(`[scrape-worker] Job ${jobId}: Google Places batch ${batchIdx + 1} failed: ${msg}`);
                if (msg.includes("QUOTA_EXCEEDED")) {
                  quotaExceeded = true;
                }
                if (msg.includes("REQUEST_DENIED") || msg.includes("billing") || msg.includes("request denied")) {
                  gpDisabled = true;
                }
                gpFailed = true;
                gpErrorMsg = msg;
              })
          );
        }

        if (!apifyDisabled) {
          promises.push(
            searchBusinessesByZipBatchApify(batchZips, job.searchQuery, job.targetState, job.detailLimit)
              .then(results => {
                for (const [zip, places] of results) {
                  const existing = apifyBatchResults.get(zip) || [];
                  apifyBatchResults.set(zip, existing.concat(places));
                }
              })
              .catch(err => {
                const msg = err.message || String(err);
                console.log(`[scrape-worker] Job ${jobId}: Apify batch ${batchIdx + 1} failed: ${msg}`);
                const msgLower = msg.toLowerCase();
                if (msgLower.includes("402") || msgLower.includes("not-enough-usage") || msgLower.includes("billing") || msgLower.includes("401") || msgLower.includes("not set") || msgLower.includes("unauthorized") || msgLower.includes("exceed") || msgLower.includes("usage") || msgLower.includes("upgrading") || msgLower.includes("subscription")) {
                  apifyDisabled = true;
                }
                apifyFailed = true;
                apifyErrorMsg = msg;
              })
          );
        }

        await Promise.all(promises);

        const gpActive = !gpDisabled && useGooglePlaces;
        const apifyActive = !apifyDisabled && useApify;
        const activeEngines = [
          gpActive && { failed: gpFailed, name: "Google Places", msg: gpErrorMsg },
          apifyActive && { failed: apifyFailed, name: "Apify", msg: apifyErrorMsg },
        ].filter(Boolean) as { failed: boolean; name: string; msg: string }[];
        const allActiveEnginesFailed = activeEngines.length > 0 && activeEngines.every(e => e.failed);
        if (allActiveEnginesFailed) {
          const parts = activeEngines.filter(e => e.msg).map(e => `${e.name}: ${e.msg.slice(0, 100)}`);
          for (const z of batchZips) searchErrors.set(z, `Engine(s) failed — ${parts.join("; ")}`);
        }
        if (gpFailed) { waveGpFailed = true; waveGpErrorMsg = gpErrorMsg; }
        if (apifyFailed) { waveApifyFailed = true; waveApifyErrorMsg = apifyErrorMsg; }
      } catch (error: any) {
        const msg = error.message || String(error);
        for (const z of batchZips) searchErrors.set(z, msg);
        console.log(`[scrape-worker] Job ${jobId}: Batch ${batchIdx + 1} FAILED: ${msg}`);
      } finally {
        batchSemaphore.release();
      }
    });

    await Promise.all(searchPromises);

    const midWaveSearchDown = (useApify && apifyDisabled) && (!useGooglePlaces || gpDisabled);
    if (midWaveSearchDown) {
      console.log(`[scrape-worker] Job ${jobId}: All search engines disabled mid-wave — skipping to auto-pause.`);
      continue;
    }

    if (waveGpFailed && waveGpErrorMsg) {
      const isApiKeyIssue = waveGpErrorMsg.includes("REQUEST_DENIED") || waveGpErrorMsg.includes("billing") || waveGpErrorMsg.includes("request denied");
      const errorType = isApiKeyIssue ? "error" : "warning";
      const gpSkipNote = gpDisabled ? " Google Places disabled for remaining ZIPs." : "";
      const errorMessage = isApiKeyIssue
        ? `Google Places API key issue: ${waveGpErrorMsg.slice(0, 200)}.${gpSkipNote}`
        : `Google Places failed: ${waveGpErrorMsg.slice(0, 200)}.`;
      await storage.createErrorLog({ jobId, zipCode: waveZips[0], message: errorMessage, type: errorType });
      console.log(`[scrape-worker] Job ${jobId}: ${errorMessage}`);
    }
    if (waveApifyFailed && waveApifyErrorMsg) {
      const apifySkipNote = apifyDisabled ? " Apify disabled for remaining ZIPs." : "";
      await storage.createErrorLog({ jobId, zipCode: waveZips[0], message: `Apify failed: ${waveApifyErrorMsg.slice(0, 200)}.${apifySkipNote}`, type: "warning" });
    }

    const mergedAll = new Map<string, any[]>();
    for (const [zip, places] of apifyBatchResults) {
      const existing = mergedAll.get(zip) || [];
      const seen = new Set(existing.map(e => normalizeBusinessKey(e.business_name, e.address)));
      const deduped = places.filter(p => {
        const key = normalizeBusinessKey(p.business_name, p.address);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      mergedAll.set(zip, existing.concat(deduped));
    }
    for (const [zip, places] of gpBatchResults) {
      const existing = mergedAll.get(zip) || [];
      const seen = new Set(existing.map(e => normalizeBusinessKey(e.business_name, e.address)));
      const deduped = places.filter(p => {
        const key = normalizeBusinessKey(p.business_name, p.address);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      mergedAll.set(zip, existing.concat(deduped));
    }

    const apifyCount = Array.from(apifyBatchResults.values()).reduce((s, a) => s + a.length, 0);

    if (useGpEnrichment && !gpEnrichDisabled && apifyCount > 0) {
      const gpApiKey = process.env.GOOGLE_PLACES_API_KEY;
      if (gpApiKey) {
        let enriched = 0, enrichFailed = 0;
        const GP_ENRICH_CONCURRENCY = 5;
        for (const [zip, places] of mergedAll) {
          const needsEnrich = places.filter(p => p.place_id && (!p.phone || !p.website));
          if (needsEnrich.length === 0) continue;

          for (let i = 0; i < needsEnrich.length; i += GP_ENRICH_CONCURRENCY) {
            if (gpEnrichDisabled) break;
            const batch = needsEnrich.slice(i, i + GP_ENRICH_CONCURRENCY);
            const results = await Promise.allSettled(
              batch.map(p => fetchPlaceDetails(p.place_id, gpApiKey))
            );
            for (let j = 0; j < results.length; j++) {
              const r = results[j];
              const original = batch[j];
              if (r.status === "fulfilled" && r.value) {
                const detail = r.value;
                if (!original.phone && detail.phone) original.phone = detail.phone;
                if (!original.website && detail.website) original.website = detail.website;
                if ((!original.reviews || original.reviews.length === 0) && detail.reviews?.length > 0) {
                  original.reviews = detail.reviews;
                }
                if (detail.rating != null && original.rating == null) original.rating = detail.rating;
                if (detail.review_count != null && original.review_count == null) original.review_count = detail.review_count;
                original.verified = true;
                original.hasFullDetails = true;
                enriched++;
              } else if (r.status === "rejected") {
                const msg = r.reason?.message || String(r.reason);
                const msgLower = msg.toLowerCase();
                if (msgLower.includes("request_denied") || msgLower.includes("request denied") || msgLower.includes("billing") || msgLower.includes("quota") || msgLower.includes("api key")) {
                  gpEnrichDisabled = true;
                  console.log(`[scrape-worker] Job ${jobId}: GP enrichment disabled — ${msg.slice(0, 120)}`);
                  await storage.createErrorLog({ jobId, zipCode: zip, message: `Google Places enrichment disabled: ${msg.slice(0, 200)}. Apify data will be used as-is.`, type: "warning" });
                }
                enrichFailed++;
              }
            }
          }
        }
        if (enriched > 0 || enrichFailed > 0) {
          console.log(`[scrape-worker] Job ${jobId}: GP enrichment — ${enriched} verified, ${enrichFailed} failed`);
        }
      }
    }

    for (const [zip, places] of mergedAll) {
      allSearchResults.set(zip, places);
    }

    const gpCount = Array.from(gpBatchResults.values()).reduce((s, a) => s + a.length, 0);
    const mergedCount = Array.from(allSearchResults.values()).reduce((s, a) => s + a.length, 0);
    console.log(`[scrape-worker] Job ${jobId}: WAVE search done — Apify: ${apifyCount}, Google Places: ${gpCount}, Merged: ${mergedCount} (deduped)`);

    if (shouldStop(jobId) && allSearchResults.size === 0) break;

    const allAccepted: AcceptedPlace[] = [];
    const allRejections: { zip: string; rejections: Rejection[] }[] = [];

    for (const zip of waveZips) {
      if (searchErrors.has(zip)) {
        failedSet.add(zip);
        await storage.createErrorLog({ jobId, zipCode: zip, message: searchErrors.get(zip)!, type: "error" });
        if (onProgress) onProgress(jobId, { type: "error", zip, message: searchErrors.get(zip)! });
        zipsProcessedThisRun++;
        continue;
      }

      const results = allSearchResults.get(zip) || [];
      const { accepted, rejections } = filterResults(results, zip, job.targetState || null, inputZipSet, keywordRule, parsedExcludeTypes);

      if (rejections.length > 0) {
        allRejections.push({ zip, rejections });
      }

      if (accepted.length === 0) {
        noResultSet.add(zip);
        completedSet.add(zip);
        if (rejections.length > 0) {
          const reasons = rejections.reduce((acc, r) => { acc[r.reason] = (acc[r.reason] || 0) + 1; return acc; }, {} as Record<string, number>);
          const reasonStr = Object.entries(reasons).map(([k, v]) => `${v} ${k}`).join(", ");
          console.log(`[scrape-worker] ZIP ${zip}: ${results.length} results, 0 accepted, ${rejections.length} rejected (${reasonStr})`);
        }
      } else {
        allAccepted.push(...accepted);
      }
    }

    for (const { zip, rejections } of allRejections) {
      for (const rej of rejections) {
        let msg = `REJECTED: "${rej.businessName}" (${rej.placeId}) — ${rej.reason}`;
        if (rej.reason === "excluded_type" && rej.matchedKeyword) {
          msg += `: matched excluded type "${rej.matchedKeyword}"`;
        } else if (rej.reason === "blocked_keyword" && rej.matchedKeyword) {
          msg += `: matched "${rej.matchedKeyword}"`;
        } else if (rej.reason === "missing_required_keyword" && rej.matchedKeyword) {
          msg += `: none of [${rej.matchedKeyword}] found`;
        } else if (rej.reason === "missing_strong_required_keyword" && rej.matchedKeyword) {
          msg += `: missing required "${rej.matchedKeyword}"`;
        } else {
          msg += ` (returned state=${rej.returnedState}, zip=${rej.returnedZip}; expected state=${rej.expectedState}, zip=${rej.expectedZip})`;
        }
        await storage.createErrorLog({ jobId, zipCode: zip, message: msg, type: "rejection" });
      }
    }

    if (allAccepted.length === 0) {
      zipsProcessedThisRun += waveZips.length - searchErrors.size;
      const elapsedMin = (Date.now() - startTime) / 60000;
      const rate = elapsedMin > 0 ? zipsProcessedThisRun / elapsedMin : 0;
      const totalProcessed = completedSet.size + failedSet.size;
      const progress = Math.round((totalProcessed / allZips.length) * 100);
      await storage.updateJob(jobId, {
        processedZips: totalProcessed, progress, totalBusinessesScraped: totalScraped,
        completedZips: Array.from(completedSet), failedZips: Array.from(failedSet),
        noResultZips: Array.from(noResultSet), zipsPerMinute: Math.round(rate * 100) / 100,
        checkpointZip: waveZips[waveZips.length - 1],
      });
      if (onProgress) {
        onProgress(jobId, {
          type: "zip_complete", zip: waveZips[waveZips.length - 1],
          processedZips: totalProcessed, totalZips: allZips.length, progress,
          totalScraped, zipsPerMinute: Math.round(rate * 100) / 100,
          completedZips: completedSet.size, failedZips: failedSet.size,
        });
      }
      if (quotaExceeded) {
        console.log(`[scrape-worker] Job ${jobId}: Google Places quota exceeded, auto-pausing job`);
        activeJobs.set(jobId, "pausing");
        break;
      }
      continue;
    }

    if (onProgress) {
      onProgress(jobId, {
        type: "progress",
        message: `Enriching ${allAccepted.length} businesses (contacts + socials)...`,
        processedZips: completedSet.size + failedSet.size,
        totalZips: allZips.length,
      });
    }

    const websitesNeedingContacts: string[] = [];
    for (const { place } of allAccepted) {
      if (place.website) {
        const hasInline = (place.inlineEmails?.length > 0) || place.inlineInstagram || place.inlineFacebook || place.inlineLinkedin;
        if (!hasInline) websitesNeedingContacts.push(place.website);
      }
    }

    let batchContactMap = new Map<string, any>();
    if (websitesNeedingContacts.length > 0) {
      try {
        console.log(`[scrape-worker] Job ${jobId}: ScrapingBee contact scraping ${websitesNeedingContacts.length} websites...`);
        batchContactMap = await crawlContactsScrapingBee(websitesNeedingContacts).catch(err => {
          console.log(`[scrape-worker] ScrapingBee contact scrape failed: ${err.message}`);
          return new Map<string, any>();
        });
        console.log(`[scrape-worker] Job ${jobId}: Contact scrape — ${batchContactMap.size} domains with data`);
      } catch (err: any) {
        console.log(`[scrape-worker] Batch contact scrape failed: ${err.message}`);
      }
    }

    const enrichSemaphore = new Semaphore(10);
    const enrichCollected: { zip: string; biz: InsertBusiness }[] = [];

    const enrichPromises = allAccepted.map(async ({ zip, place, zipToCheck }) => {
      await enrichSemaphore.acquire();
      try {
        const { buildBiz } = enrichBusiness(jobId, place, zipToCheck, batchContactMap);
        const biz = await buildBiz();
        enrichCollected.push({ zip, biz });
      } finally {
        enrichSemaphore.release();
      }
    });

    await raceTimeout(
      Promise.allSettled(enrichPromises).then(() => undefined),
      20 * 60_000,
      undefined,
      `Wave enrichment (${allAccepted.length} businesses)`,
    );

    const enrichedByZip = new Map<string, InsertBusiness[]>();
    for (const { zip, biz } of [...enrichCollected]) {
      if (!enrichedByZip.has(zip)) enrichedByZip.set(zip, []);
      enrichedByZip.get(zip)!.push(biz);
    }
    const droppedZips = new Set<string>();
    if (enrichCollected.length < allAccepted.length) {
      const acceptedCountByZip = new Map<string, number>();
      for (const { zip } of allAccepted) {
        acceptedCountByZip.set(zip, (acceptedCountByZip.get(zip) || 0) + 1);
      }
      for (const [zip, acceptedCount] of Array.from(acceptedCountByZip.entries())) {
        const enrichedCount = enrichedByZip.get(zip)?.length || 0;
        if (enrichedCount < acceptedCount) droppedZips.add(zip);
      }
      const droppedCount = allAccepted.length - enrichCollected.length;
      const droppedZipList = Array.from(droppedZips).sort().join(", ");
      console.warn(`[scrape-worker] Job ${jobId}: ${droppedCount} of ${allAccepted.length} businesses missed the enrichment window and were dropped this wave — affected ZIPs: ${droppedZipList}`);
      await storage.createErrorLog({
        jobId, zipCode: droppedZipList || "UNKNOWN", type: "error",
        message: `Enrichment watchdog timeout: ${droppedCount} of ${allAccepted.length} businesses dropped this wave. Affected ZIPs (${droppedZips.size}) queued for retry: ${droppedZipList}`,
      }).catch(() => {});
    }

    const allBusinesses = Array.from(enrichedByZip.values()).flat();

    if (allBusinesses.length > 0) {
      try {
        console.log(`[scrape-worker] Job ${jobId}: AI organizing ${allBusinesses.length} businesses...`);
        const aiResults = await raceTimeout(
          organizeBusinessData(allBusinesses),
          5 * 60_000,
          [] as Awaited<ReturnType<typeof organizeBusinessData>>,
          `AI organizing (${allBusinesses.length} businesses)`,
        );
        let globalIdx = 0;
        for (const bizList of enrichedByZip.values()) {
          for (let j = 0; j < bizList.length; j++) {
            const ai = aiResults[globalIdx];
            if (ai) {
              bizList[j] = {
                ...bizList[j],
                aiCategory: ai.aiCategory || null,
                confidenceScore: ai.confidenceScore || null,
                contactName: bizList[j].contactName || ai.suggestedContactName || null,
              };
            }
            globalIdx++;
          }
        }
      } catch (err: any) {
        console.log(`[scrape-worker] AI organization failed: ${err.message}`);
      }
    }

    for (const zip of waveZips) {
      if (searchErrors.has(zip)) continue;
      const bizList = enrichedByZip.get(zip) || [];
      if (bizList.length > 0) {
        const dedupedBusinesses: InsertBusiness[] = [];
        for (const biz of bizList) {
          const clean = sanitizeBusiness(biz);
          if (!clean) continue;
          const exists = await storage.businessExists(jobId, clean.businessName, clean.address, clean.placeId);
          if (!exists) dedupedBusinesses.push(clean);
        }
        if (dedupedBusinesses.length > 0) {
          await storage.createBusinesses(dedupedBusinesses);
          totalScraped += dedupedBusinesses.length;
        }
      }
      if (droppedZips.has(zip)) {
        const retries = enrichRetryCounts.get(zip) || 0;
        if (retries < MAX_ENRICH_RETRIES) {
          enrichRetryCounts.set(zip, retries + 1);
          remainingZips.push(zip);
          console.log(`[scrape-worker] Job ${jobId}: ZIP ${zip} had businesses dropped by enrichment watchdog — re-queued for retry (attempt ${retries + 1}/${MAX_ENRICH_RETRIES})`);
        } else {
          failedSet.add(zip);
          console.warn(`[scrape-worker] Job ${jobId}: ZIP ${zip} still dropping businesses after ${MAX_ENRICH_RETRIES} enrichment retry(ies) — marked failed`);
          await storage.createErrorLog({
            jobId, zipCode: zip, type: "error",
            message: `ZIP marked failed: businesses were still dropped by the enrichment watchdog after ${MAX_ENRICH_RETRIES} retry(ies). Partial data may have been saved.`,
          }).catch(() => {});
          zipsProcessedThisRun++;
        }
        continue;
      }
      if (bizList.length > 0) {
        completedSet.add(zip);
      } else if (!noResultSet.has(zip)) {
        noResultSet.add(zip);
        completedSet.add(zip);
      }
      zipsProcessedThisRun++;
    }

    const waveElapsed = ((Date.now() - waveStartTime) / 1000).toFixed(1);
    const waveAccepted = allAccepted.length;
    const waveRejected = allRejections.reduce((sum, r) => sum + r.rejections.length, 0);
    console.log(`[scrape-worker] Job ${jobId}: WAVE done in ${waveElapsed}s — ${waveZips.length} ZIPs, ${waveAccepted} accepted, ${waveRejected} rejected, ${allBusinesses.length} saved`);

    const elapsedMin = (Date.now() - startTime) / 60000;
    const rate = elapsedMin > 0 ? zipsProcessedThisRun / elapsedMin : 0;
    const totalProcessed = completedSet.size + failedSet.size;
    const progress = Math.round((totalProcessed / allZips.length) * 100);

    await storage.updateJob(jobId, {
      processedZips: totalProcessed, progress, totalBusinessesScraped: totalScraped,
      completedZips: Array.from(completedSet), failedZips: Array.from(failedSet),
      noResultZips: Array.from(noResultSet), zipsPerMinute: Math.round(rate * 100) / 100,
      checkpointZip: waveZips[waveZips.length - 1],
    });

    if (onProgress) {
      onProgress(jobId, {
        type: "zip_complete", zip: waveZips[waveZips.length - 1],
        processedZips: totalProcessed, totalZips: allZips.length, progress, totalScraped,
        zipsPerMinute: Math.round(rate * 100) / 100,
        completedZips: completedSet.size, failedZips: failedSet.size,
        rejectedCount: waveRejected,
      });
    }

    if (quotaExceeded) {
      console.log(`[scrape-worker] Job ${jobId}: Google Places quota exceeded, auto-pausing job`);
      activeJobs.set(jobId, "pausing");
      break;
    }
  }

  const finalState = activeJobs.get(jobId);
  if (finalState === "pausing") {
    await storage.updateJob(jobId, {
      status: "paused",
      completedZips: Array.from(completedSet), failedZips: Array.from(failedSet),
      noResultZips: Array.from(noResultSet), totalBusinessesScraped: totalScraped,
    });
    if (onProgress) onProgress(jobId, { type: "status", status: "paused" });
  } else if (finalState === "cancelled") {
    await storage.updateJob(jobId, {
      status: "failed",
      completedZips: Array.from(completedSet), failedZips: Array.from(failedSet),
      noResultZips: Array.from(noResultSet), totalBusinessesScraped: totalScraped,
    });
    if (onProgress) onProgress(jobId, { type: "status", status: "cancelled" });
  } else {
    await storage.updateJob(jobId, {
      status: "completed", progress: 100, processedZips: allZips.length,
      totalBusinessesScraped: totalScraped,
      completedZips: Array.from(completedSet), failedZips: Array.from(failedSet),
      noResultZips: Array.from(noResultSet), completedAt: new Date(),
    });
    if (onProgress) {
      onProgress(jobId, {
        type: "status", status: "completed", totalScraped,
        completedZips: completedSet.size, failedZips: failedSet.size,
      });
    }
  }

  activeJobs.delete(jobId);
  const totalElapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`[scrape-worker] Job ${jobId} finished in ${totalElapsed}s: status=${finalState}, ${completedSet.size} succeeded, ${failedSet.size} failed, ${totalScraped} businesses`);
}
