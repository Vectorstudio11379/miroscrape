import { storage } from "../storage";
import type { EnrichmentRow } from "@shared/schema";
import { extractFromWebsite } from "../services/email-extractor";
import { verifyWithGooglePlaces, geocodeForZip } from "../services/google-places";
import { crawlWebsiteContentApify } from "../services/apify";

class Semaphore {
  private queue: (() => void)[] = [];
  private current = 0;
  constructor(private max: number) {}
  async acquire(): Promise<void> {
    if (this.current < this.max) { this.current++; return; }
    return new Promise<void>(resolve => this.queue.push(resolve));
  }
  release(): void {
    this.current--;
    const next = this.queue.shift();
    if (next) { this.current++; next(); }
  }
}

function parseAddressForZip(formattedAddress: string, targetState: string): string | null {
  if (!formattedAddress) return null;
  const parts = formattedAddress.split(",").map(p => p.trim());
  for (const part of parts) {
    const match = part.match(/\b([A-Z]{2})\s+(\d{5})(?:-\d{4})?\b/);
    if (match) {
      const zip = match[2];
      if (match[1] === targetState && /^\d{5}$/.test(zip)) {
        return zip;
      }
    }
  }
  return null;
}

function townApproximateMatch(returned: string, expected: string): boolean {
  if (!returned || !expected) return true;
  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
  const r = normalize(returned);
  const e = normalize(expected);
  if (r === e) return true;
  if (r.includes(e) || e.includes(r)) return true;
  return false;
}

const DM_MISSING_VALUES = new Set(["na", "n/a", "none", "-", "", "null", "undefined"]);

function isDmMissing(val: string | null | undefined): boolean {
  if (!val) return true;
  return DM_MISSING_VALUES.has(val.trim().toLowerCase());
}

const TITLE_KEYWORDS = /\b(owner|founder|ceo|co-founder|director|manager|administrator|practice\s*manager|managing\s*partner|president|principal|proprietor)\b/i;
const DOCTOR_INDICATORS = /\b(dr\.?|m\.?d\.?|d\.?o\.?|physician|medical\s*director|dentist|d\.?d\.?s\.?|d\.?m\.?d\.?)\b/i;
const PERSON_NAME_PATTERN = /\b([A-Z][a-z]{1,20})\s+(?:[A-Z]\.?\s+)?([A-Z][a-z]{1,20})\b/;
const DR_NAME_PATTERN = /\bDr\.?\s+([A-Z][a-z]{1,20})\s+(?:[A-Z]\.?\s+)?([A-Z][a-z]{1,20})\b/;

const NON_PERSON_WORDS = /\b(group|associates|clinic|center|centre|office|practice|services|solutions|company|corp|inc|llc|ltd|dental|medical|health|wellness|spa|salon|studio|shop|store|restaurant|cafe|bar|grill|pizza|auto|repair|law|legal|consulting|management|properties|real\s*estate|insurance|financial|accounting|construction|plumbing|electric|roofing|cleaning|landscaping|hvac|academy|school|institute|university|church|ministry|foundation|association|society|club|team|network)\b/i;

function isLikelyPersonName(name: string): boolean {
  if (!name || name.length < 3) return false;
  const cleaned = name.replace(/^(dr\.?\s*)/i, "").trim();
  if (NON_PERSON_WORDS.test(cleaned)) return false;
  if (/^\d/.test(cleaned)) return false;
  if (cleaned.split(/\s+/).length > 4) return false;
  const tokens = cleaned.split(/\s+/);
  if (tokens.length < 2) return false;
  for (const token of tokens) {
    if (!/^[A-Z]/i.test(token)) return false;
  }
  return true;
}

function formatDmName(fullName: string, isDoctor: boolean): string | null {
  if (!fullName) return null;
  let cleaned = fullName.replace(/^(dr\.?\s*)/i, "").trim();
  cleaned = cleaned.replace(/,.*$/, "").trim();
  const tokens = cleaned.split(/\s+/).filter(t => t.length > 0);
  if (tokens.length === 0) return null;

  let firstName = tokens[0];
  firstName = firstName.replace(/[^a-zA-Z'-]/g, "");
  if (firstName.length < 2) return null;
  firstName = firstName.charAt(0).toUpperCase() + firstName.slice(1).toLowerCase();

  if (isDoctor) {
    return `Dr.${firstName}`;
  }
  return firstName;
}

interface DmResult {
  name: string;
  isDoctor: boolean;
  confidence: number;
  source: string;
}

function isSafeUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (!["http:", "https:"].includes(parsed.protocol)) return false;
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "0.0.0.0") return false;
    if (hostname.startsWith("10.") || hostname.startsWith("192.168.")) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(hostname)) return false;
    if (hostname === "[::1]" || hostname.startsWith("169.254.")) return false;
    if (hostname.endsWith(".local") || hostname.endsWith(".internal")) return false;
    return true;
  } catch { return false; }
}

async function fetchPageHtml(url: string): Promise<string | null> {
  try {
    if (!isSafeUrl(url)) return null;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; MiroScrape/1.0)" },
      redirect: "follow",
    });
    clearTimeout(timeout);
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  }
}

function extractDmFromHtml(html: string): DmResult | null {
  const textContent = html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ");

  let bestCandidate: { name: string; confidence: number; isDoctor: boolean } | null = null;

  const lines = textContent.split(/[.\n|]/);
  for (const line of lines) {
    if (!TITLE_KEYWORDS.test(line)) continue;

    const lineIsDoctor = DOCTOR_INDICATORS.test(line);

    const drMatch = line.match(DR_NAME_PATTERN);
    if (drMatch) {
      const fullName = `${drMatch[1]} ${drMatch[2]}`;
      if (isLikelyPersonName(fullName)) {
        const conf = 85;
        if (!bestCandidate || conf > bestCandidate.confidence) {
          bestCandidate = { name: fullName, confidence: conf, isDoctor: true };
        }
      }
    }

    const personMatch = line.match(PERSON_NAME_PATTERN);
    if (personMatch) {
      const fullName = `${personMatch[1]} ${personMatch[2]}`;
      if (isLikelyPersonName(fullName)) {
        let conf = 75;
        const titleMatch = line.match(TITLE_KEYWORDS);
        if (titleMatch) {
          const titleLower = titleMatch[1].toLowerCase();
          if (["owner", "founder", "ceo", "president"].includes(titleLower)) {
            conf = 85;
          } else if (["director", "managing partner", "principal"].includes(titleLower)) {
            conf = 80;
          }
        }
        if (!bestCandidate || conf > bestCandidate.confidence) {
          bestCandidate = { name: fullName, confidence: conf, isDoctor: lineIsDoctor };
        }
      }
    }
  }

  if (!bestCandidate || bestCandidate.confidence < 70) return null;
  return {
    name: bestCandidate.name,
    isDoctor: bestCandidate.isDoctor,
    confidence: bestCandidate.confidence,
    source: "website",
  };
}

async function findDmFromWebsite(websiteUrl: string): Promise<DmResult | null> {
  if (!websiteUrl) return null;

  let baseUrl = websiteUrl.trim();
  if (!baseUrl.startsWith("http")) baseUrl = "https://" + baseUrl;
  try { new URL(baseUrl); } catch { return null; }

  try {
    const crawled = await crawlWebsiteContentApify(baseUrl);
    if (crawled.text && crawled.text.length > 50) {
      const result = extractDmFromHtml(crawled.text);
      if (result && result.confidence >= 70) {
        result.source = "website";
        return result;
      }
      for (const page of crawled.pages) {
        const pageResult = extractDmFromHtml(page.text);
        if (pageResult && pageResult.confidence >= 70) {
          pageResult.source = "website";
          return pageResult;
        }
      }
    }
  } catch {
  }

  const homepage = await fetchPageHtml(baseUrl);
  if (homepage) {
    const result = extractDmFromHtml(homepage);
    if (result && result.confidence >= 70) return result;
  }

  const subpages = ["/about", "/about-us", "/team", "/our-team", "/contact", "/staff"];
  let checked = 0;
  for (const path of subpages) {
    if (checked >= 3) break;
    try {
      const url = new URL(path, baseUrl).href;
      const html = await fetchPageHtml(url);
      if (html) {
        checked++;
        const result = extractDmFromHtml(html);
        if (result && result.confidence >= 70) return result;
      }
    } catch {}
  }

  return null;
}

function findDmFromGooglePlaces(displayName: string | undefined): DmResult | null {
  if (!displayName) return null;

  const drMatch = displayName.match(DR_NAME_PATTERN);
  if (drMatch) {
    const fullName = `${drMatch[1]} ${drMatch[2]}`;
    if (isLikelyPersonName(fullName)) {
      return { name: fullName, isDoctor: true, confidence: 75, source: "google" };
    }
  }

  if (PERSON_NAME_PATTERN.test(displayName) && !NON_PERSON_WORDS.test(displayName)) {
    const match = displayName.match(PERSON_NAME_PATTERN);
    if (match && isLikelyPersonName(`${match[1]} ${match[2]}`)) {
      return { name: `${match[1]} ${match[2]}`, isDoctor: DOCTOR_INDICATORS.test(displayName), confidence: 70, source: "google" };
    }
  }

  return null;
}

interface EnrichmentProgress {
  jobId: string;
  processedRows: number;
  totalRows: number;
  status: string;
  results?: any;
}

export async function processEnrichmentJob(
  jobId: string,
  onProgress?: (progress: EnrichmentProgress) => void
) {
  try {
    const job = await storage.getEnrichmentJob(jobId);
    if (!job) throw new Error(`Enrichment job ${jobId} not found`);

    await storage.updateEnrichmentJob(jobId, { status: "processing" });
    onProgress?.({ jobId, processedRows: 0, totalRows: job.totalRows, status: "processing" });

    const rows: EnrichmentRow[] = (job.rows as EnrichmentRow[]) || [];
    const options = job.options;
    const targetState = job.state.toUpperCase();
    const semaphore = new Semaphore(5);

    let zipsFilled = 0;
    let zipNotFound = 0;
    let instagramFound = 0;
    let facebookFound = 0;
    let linkedinFound = 0;
    let dmNamesFound = 0;
    let needsReview = 0;
    let processedCount = 0;

    const SAVE_INTERVAL = 10;

    const processRow = async (row: EnrichmentRow, index: number) => {
      await semaphore.acquire();
      try {
        if (!row._meta) row._meta = {};

        let placesResult: any = null;

        // ============ STEP 1: ZIP FILL ============
        if (options.fillZipCodes) {
          const currentZip = (row.zipCode || "").trim();
          if (currentZip && /^\d{5}$/.test(currentZip)) {
            row._meta.zipStatus = "existing";
          } else {
            let foundZip: string | null = null;

            if (row.businessName && (row.town || row.website || row.phone)) {
              try {
                const searchParts = [row.businessName, row.town, targetState].filter(Boolean);
                if (row.phone) searchParts.push(row.phone);
                const searchQuery = searchParts.join(" ");
                placesResult = await verifyWithGooglePlaces(row.businessName, searchQuery, "");

                if (placesResult?.address) {
                  const returnedState = (placesResult.state || "").toUpperCase();
                  const returnedCity = placesResult.city || "";
                  if (returnedState === targetState && townApproximateMatch(returnedCity, row.town)) {
                    const extractedZip = placesResult.zip_code || parseAddressForZip(placesResult.address, targetState);
                    if (extractedZip && /^\d{5}$/.test(extractedZip)) {
                      foundZip = extractedZip;
                      row._meta.zipSource = "google_places";
                      row._meta.zipConfidence = 85;
                    }
                  }
                }

                if (!foundZip) {
                  const geocodeQuery = [row.businessName, row.town, targetState].filter(Boolean).join(", ");
                  const geoZip = await geocodeForZip(geocodeQuery, targetState);
                  if (geoZip) {
                    foundZip = geoZip;
                    row._meta.zipSource = "geocoding";
                    row._meta.zipConfidence = 70;
                  }
                }
              } catch {}
            }

            if (foundZip) {
              row.zipCode = foundZip;
              row._meta.zipStatus = "filled";
              zipsFilled++;
            } else {
              row._meta.zipStatus = "not_found";
              row._meta.zipReason = !row.businessName ? "no_identifiers" : (!row.town ? "no_town" : "no_places_match");
              zipNotFound++;
            }
          }
        } else {
          row._meta.zipStatus = "not_requested";
        }

        // ============ STEP 2: DM NAME ============
        if (options.findDmName) {
          if (!isDmMissing(row.dmName)) {
            row._meta.dmStatus = "existing";
          } else {
            let dmResult: DmResult | null = null;

            if (row.website) {
              try {
                dmResult = await findDmFromWebsite(row.website);
              } catch {}
            }

            if (!dmResult && placesResult?.business_name) {
              dmResult = findDmFromGooglePlaces(placesResult.business_name);
            }

            if (!dmResult && !placesResult && row.businessName) {
              try {
                const searchQuery = [row.businessName, row.town, targetState].filter(Boolean).join(" ");
                placesResult = await verifyWithGooglePlaces(row.businessName, searchQuery, "");
                if (placesResult?.business_name) {
                  dmResult = findDmFromGooglePlaces(placesResult.business_name);
                }
                if (!dmResult && placesResult?.website && !row.website) {
                  row.website = placesResult.website;
                  try {
                    dmResult = await findDmFromWebsite(placesResult.website);
                  } catch {}
                }
              } catch {}
            }

            if (dmResult && dmResult.confidence >= 70) {
              const formatted = formatDmName(dmResult.name, dmResult.isDoctor);
              if (formatted) {
                row.dmName = formatted;
                row._meta.dmSource = dmResult.source;
                row._meta.dmConfidence = dmResult.confidence;
                row._meta.dmStatus = "found";
                dmNamesFound++;
              } else {
                row._meta.dmStatus = "not_found";
                row._meta.dmReason = "format_failed";
              }
            } else {
              row._meta.dmStatus = "not_found";
              row._meta.dmReason = !row.website && !placesResult ? "no_website" : "low_confidence";
            }
          }
        } else {
          row._meta.dmStatus = "not_requested";
        }

        // ============ STEP 3: SOCIAL MEDIA ============
        const needsSocial = (options.findInstagram && !row.instagram) ||
          (options.findFacebook && !row.facebook) ||
          (options.findLinkedin && !row.linkedin);

        let websiteUrl = row.website || "";

        if (!websiteUrl && placesResult?.website) {
          websiteUrl = placesResult.website;
          row.website = websiteUrl;
        }

        if (!websiteUrl && !placesResult && row.businessName && needsSocial) {
          try {
            const searchQuery = [row.businessName, row.town, targetState].filter(Boolean).join(" ");
            placesResult = await verifyWithGooglePlaces(row.businessName, searchQuery, "");
            if (placesResult?.website) {
              websiteUrl = placesResult.website;
              row.website = websiteUrl;
            }
          } catch {}
        }

        if (needsSocial) {
          let socialResults: { instagram: string | null; facebook: string | null; linkedin: string | null } = {
            instagram: null, facebook: null, linkedin: null,
          };

          if (websiteUrl) {
            try {
              const extracted = await extractFromWebsite(websiteUrl);
              socialResults.instagram = extracted.instagram;
              socialResults.facebook = extracted.facebook;
              socialResults.linkedin = extracted.linkedin;
            } catch {}
          }

          if (options.findInstagram) {
            if (row.instagram) {
              row._meta.igStatus = "existing";
            } else if (socialResults.instagram && !socialResults.instagram.includes("/p/") && !socialResults.instagram.includes("/reel/")) {
              row.instagram = socialResults.instagram;
              row._meta.igSource = "website";
              row._meta.igConfidence = 90;
              row._meta.igStatus = "found";
              instagramFound++;
            } else {
              row._meta.igStatus = "not_found";
              row._meta.igReason = !websiteUrl ? "no_website" : "not_on_site";
            }
          } else {
            row._meta.igStatus = "not_requested";
          }

          if (options.findFacebook) {
            if (row.facebook) {
              row._meta.fbStatus = "existing";
            } else if (socialResults.facebook && !socialResults.facebook.includes("sharer.php") && !socialResults.facebook.includes("/share")) {
              row.facebook = socialResults.facebook;
              row._meta.fbSource = "website";
              row._meta.fbConfidence = 90;
              row._meta.fbStatus = "found";
              facebookFound++;
            } else {
              row._meta.fbStatus = "not_found";
              row._meta.fbReason = !websiteUrl ? "no_website" : "not_on_site";
            }
          } else {
            row._meta.fbStatus = "not_requested";
          }

          if (options.findLinkedin) {
            if (row.linkedin) {
              row._meta.liStatus = "existing";
            } else if (socialResults.linkedin) {
              row.linkedin = socialResults.linkedin;
              row._meta.liSource = "website";
              row._meta.liConfidence = 85;
              row._meta.liStatus = "found";
              linkedinFound++;
            } else {
              row._meta.liStatus = "not_found";
              row._meta.liReason = !websiteUrl ? "no_website" : "not_on_site";
            }
          } else {
            row._meta.liStatus = "not_requested";
          }
        } else {
          if (options.findInstagram && row.instagram) row._meta.igStatus = "existing";
          else if (!options.findInstagram) row._meta.igStatus = "not_requested";
          if (options.findFacebook && row.facebook) row._meta.fbStatus = "existing";
          else if (!options.findFacebook) row._meta.fbStatus = "not_requested";
          if (options.findLinkedin && row.linkedin) row._meta.liStatus = "existing";
          else if (!options.findLinkedin) row._meta.liStatus = "not_requested";
        }

        const hasAnyIssue = row._meta.zipStatus === "not_found" ||
          row._meta.dmStatus === "not_found" ||
          row._meta.igStatus === "not_found" ||
          row._meta.fbStatus === "not_found" ||
          row._meta.liStatus === "not_found";

        if (hasAnyIssue) {
          row._meta.needsReview = true;
          const reasons: string[] = [];
          if (row._meta.zipStatus === "not_found") reasons.push(`ZIP: ${row._meta.zipReason || "not_found"}`);
          if (row._meta.dmStatus === "not_found") reasons.push(`DM: ${row._meta.dmReason || "not_found"}`);
          if (row._meta.igStatus === "not_found") reasons.push(`IG: ${row._meta.igReason || "not_found"}`);
          if (row._meta.fbStatus === "not_found") reasons.push(`FB: ${row._meta.fbReason || "not_found"}`);
          if (row._meta.liStatus === "not_found") reasons.push(`LI: ${row._meta.liReason || "not_found"}`);
          row._meta.reviewReason = reasons.join("; ");
          needsReview++;
        }

      } catch (err: any) {
        if (!row._meta) row._meta = {};
        row._meta.needsReview = true;
        row._meta.reviewReason = (row._meta.reviewReason ? row._meta.reviewReason + "; " : "") + `Error: ${err.message}`;
        needsReview++;
      } finally {
        semaphore.release();
        processedCount++;

        if (processedCount % SAVE_INTERVAL === 0 || processedCount === rows.length) {
          const results = { zipsFilled, zipNotFound, instagramFound, facebookFound, linkedinFound, dmNamesFound, needsReview };
          await storage.updateEnrichmentJob(jobId, {
            processedRows: processedCount,
            results,
            rows,
          });
          onProgress?.({
            jobId,
            processedRows: processedCount,
            totalRows: rows.length,
            status: "processing",
            results,
          });
        }
      }
    };

    const BATCH_SIZE = 5;
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = rows.slice(i, i + BATCH_SIZE);
      await Promise.all(batch.map((row, batchIndex) => processRow(row, i + batchIndex)));
    }

    const finalResults = { zipsFilled, zipNotFound, instagramFound, facebookFound, linkedinFound, dmNamesFound, needsReview };
    await storage.updateEnrichmentJob(jobId, {
      status: "completed",
      processedRows: rows.length,
      results: finalResults,
      rows,
      completedAt: new Date(),
    });

    onProgress?.({
      jobId,
      processedRows: rows.length,
      totalRows: rows.length,
      status: "completed",
      results: finalResults,
    });

    console.log(`[enrichment] Job ${jobId} completed: ${rows.length} rows, ${zipsFilled} zips filled, ${zipNotFound} zips not found, ${dmNamesFound} DMs, ${instagramFound} IG, ${facebookFound} FB, ${linkedinFound} LI, ${needsReview} review`);
  } catch (err: any) {
    console.error(`[enrichment] Job ${jobId} failed:`, err.message);
    await storage.updateEnrichmentJob(jobId, {
      status: "failed",
      completedAt: new Date(),
    });
    onProgress?.({ jobId, processedRows: 0, totalRows: 0, status: "failed" });
  }
}
