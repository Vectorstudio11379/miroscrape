import { ApifyClient } from "apify-client";
import type { GooglePlacesResult, GooglePlacesReview } from "./google-places";

export interface ApifyBusinessResult {
  business_name: string;
  address: string;
  city: string;
  state: string;
  zip_code: string;
  phone: string;
  website: string;
  category: string;
  rating?: number;
  review_count?: number;
}

export interface InlineContact {
  emails: string[];
  phones: string[];
  instagram?: string;
  facebook?: string;
  linkedin?: string;
}

export interface ApifyContactResult {
  emails: string[];
  phones: string[];
  socials: {
    instagram?: string;
    facebook?: string;
    linkedin?: string;
    twitter?: string;
    youtube?: string;
    tiktok?: string;
  };
}

export interface ApifyWebsiteContent {
  text: string;
  pages: { url: string; text: string }[];
}

export interface ApifyYelpReview {
  author: string;
  text: string;
  rating: number;
}

export interface ApifyInstagramProfile {
  username: string;
  fullName: string;
  bio: string;
  followers: number;
  url: string;
}

const ACTORS = {
  GOOGLE_MAPS: "JCNAAL89Fcl0Qk2gq",
  GOOGLE_MAPS_LEGACY: "nwua9Gu5YrADL7ZDj",
  GOOGLE_MAPS_ALT: "WnMxbsRLNbPeYL6ge",
  CONTACT_SCRAPER: "9Sk4JJhEma9vBKqrg",
  WEBSITE_CRAWLER: "aYG0l9s7dbB7j3gbS",
  YELP_REVIEWS: "qDT2tDKmBATJZGHmX",
  INSTAGRAM: "2ROTHRYbnplnLOE7O",
};

function getClient(): ApifyClient {
  const token = process.env.APIFY_API_KEY;
  if (!token) throw new Error("APIFY_API_KEY is not set");
  return new ApifyClient({ token });
}

const STATE_ABBR: Record<string, string> = {
  "alabama": "AL", "alaska": "AK", "arizona": "AZ", "arkansas": "AR", "california": "CA",
  "colorado": "CO", "connecticut": "CT", "delaware": "DE", "florida": "FL", "georgia": "GA",
  "hawaii": "HI", "idaho": "ID", "illinois": "IL", "indiana": "IN", "iowa": "IA",
  "kansas": "KS", "kentucky": "KY", "louisiana": "LA", "maine": "ME", "maryland": "MD",
  "massachusetts": "MA", "michigan": "MI", "minnesota": "MN", "mississippi": "MS", "missouri": "MO",
  "montana": "MT", "nebraska": "NE", "nevada": "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", "ohio": "OH",
  "oklahoma": "OK", "oregon": "OR", "pennsylvania": "PA", "rhode island": "RI", "south carolina": "SC",
  "south dakota": "SD", "tennessee": "TN", "texas": "TX", "utah": "UT", "vermont": "VT",
  "virginia": "VA", "washington": "WA", "west virginia": "WV", "wisconsin": "WI", "wyoming": "WY",
  "district of columbia": "DC", "puerto rico": "PR", "guam": "GU", "virgin islands": "VI",
};

function normalizeState(raw: string): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (/^[A-Z]{2}$/.test(trimmed)) return trimmed;
  const upper = trimmed.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper)) return upper;
  const lookup = STATE_ABBR[trimmed.toLowerCase()];
  if (lookup) return lookup;
  return "";
}

function parseAddressComponents(address: string): { city: string; state: string; zip: string } {
  const result = { city: "", state: "", zip: "" };
  if (!address) return result;

  const zipMatch = address.match(/\b(\d{5})(?:-\d{4})?\b/);
  if (zipMatch) result.zip = zipMatch[1];

  const stateAbbrMatch = address.match(/,\s*([A-Z]{2})\s+\d{5}/);
  if (stateAbbrMatch) {
    result.state = stateAbbrMatch[1];
  } else {
    const fullStateMatch = address.match(/,\s*([A-Za-z\s]+?)\s+\d{5}/);
    if (fullStateMatch) {
      const abbr = normalizeState(fullStateMatch[1].trim());
      if (abbr) result.state = abbr;
    }
  }

  const cleaned = address.replace(/,\s*(United States|USA|US)\s*$/i, "").trim();
  const parts = cleaned.split(",").map(p => p.trim());
  if (parts.length >= 3) {
    result.city = parts[parts.length - 2].replace(/\s+[A-Z]{2}\s+\d{5}.*$/, "").replace(/\s+[A-Za-z]+\s+\d{5}.*$/, "").trim() || "";
    if (!result.city) {
      result.city = parts[parts.length - 3] || "";
    }
  } else if (parts.length === 2) {
    result.city = parts[0].replace(/\s+[A-Z]{2}\s+\d{5}.*$/, "").trim();
  }

  return result;
}

function mapApifyReviews(reviews: any[]): GooglePlacesReview[] {
  if (!reviews || !Array.isArray(reviews)) return [];
  return reviews.slice(0, 10).map((r: any) => ({
    author_name: r.name || r.author || r.reviewerName || "",
    text: r.text || r.reviewText || "",
    rating: r.stars || r.rating || 0,
    owner_response: r.responseFromOwnerText || r.ownerResponse || undefined,
  }));
}

function mapItemToResult(item: any, zipCode: string, fallbackState?: string): GooglePlacesResult {
  const parsed = parseAddressComponents(item.address || "");

  const city = item.city || parsed.city || "";
  let state = normalizeState(item.state || "") || parsed.state || "";
  if (!state) state = normalizeState(item.location?.state || "");
  if (!state && item.neighborhood) state = normalizeState(item.neighborhood);
  if (!state && fallbackState) state = normalizeState(fallbackState) || "";
  const zipFromItem = item.postalCode || item.zip || parsed.zip || zipCode;
  const zip5 = (zipFromItem || "").toString().slice(0, 5);

  const isClosed = item.permanentlyClosed === true || item.temporarilyClosed === true;

  const rawEmails: string[] = [];
  if (item.email) rawEmails.push(item.email);
  if (item.emails && Array.isArray(item.emails)) rawEmails.push(...item.emails);
  if (item.contactInfo?.emails && Array.isArray(item.contactInfo.emails)) rawEmails.push(...item.contactInfo.emails);

  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  const badExtensions = [".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".ico", ".css", ".js", ".map", ".woff", ".woff2", ".ttf", ".eot", ".pdf", ".zip", ".mp4"];
  const inlineEmails = [...new Set(rawEmails)].filter(e => {
    if (!e || !emailRegex.test(e)) return false;
    const lower = e.toLowerCase();
    if (badExtensions.some(ext => lower.endsWith(ext))) return false;
    if (lower.includes("noreply") || lower.includes("no-reply") || lower.includes("mailer-daemon")) return false;
    const domain = lower.split("@")[1] || "";
    if (["sentry.io", "wixpress.com", "googleapis.com", "googleusercontent.com", "w3.org", "schema.org", "example.com"].some(d => domain.includes(d))) return false;
    return true;
  });

  const inlineInstagram = item.instagram || item.socialProfiles?.instagram || item.contactInfo?.instagram || undefined;
  const inlineFacebook = item.facebook || item.socialProfiles?.facebook || item.contactInfo?.facebook || undefined;
  const inlineLinkedin = item.linkedin || item.socialProfiles?.linkedin || item.contactInfo?.linkedin || undefined;

  return {
    place_id: item.placeId || item.cid || "",
    business_name: item.title || item.name || "",
    address: item.address || item.street || "",
    city,
    state,
    zip_code: /^\d{5}$/.test(zip5) ? zip5 : zipCode,
    phone: item.phone || item.phoneUnformatted || "",
    website: (item.website && !/google\.com\/maps|maps\.google\.|goo\.gl\/maps/i.test(item.website)) ? item.website : "",
    category: item.categoryName || item.category || "",
    rating: item.totalScore ?? item.rating ?? null,
    review_count: typeof item.reviewsCount === "number" ? item.reviewsCount : (Array.isArray(item.reviews) ? item.reviews.length : (typeof item.reviews === "number" ? item.reviews : null)),
    business_status: isClosed ? "CLOSED_PERMANENTLY" : "OPERATIONAL",
    verified: true,
    reviews: mapApifyReviews(item.reviewsData || item.reviews),
    hasFullDetails: true,
    inlineEmails,
    inlineInstagram,
    inlineFacebook,
    inlineLinkedin,
  };
}

function wrapApifyError(error: any, context: string): Error {
  const msg = error?.message || String(error);
  const lowerMsg = msg.toLowerCase();
  if (lowerMsg.includes("402") || lowerMsg.includes("not-enough-usage") || lowerMsg.includes("exceeded") || lowerMsg.includes("exceed") || lowerMsg.includes("usage") || lowerMsg.includes("billing") || lowerMsg.includes("subscription") || lowerMsg.includes("upgrading")) {
    return new Error(`Apify billing/usage limit — ${msg.slice(0, 200)}`);
  }
  return new Error(`${context}: ${msg}`);
}

export async function searchBusinessesByZipApify(
  zipCode: string,
  searchQuery: string = "businesses",
  targetState?: string | null,
  detailLimit: number = 50
): Promise<GooglePlacesResult[]> {
  const resultMap = await searchBusinessesByZipBatchApify([zipCode], searchQuery, targetState, detailLimit);
  return resultMap.get(zipCode) || [];
}

export async function searchBusinessesByZipBatchApify(
  zipCodes: string[],
  searchQuery: string = "businesses",
  targetState?: string | null,
  detailLimit: number = 10
): Promise<Map<string, GooglePlacesResult[]>> {
  const client = getClient();
  const zipSet = new Set(zipCodes);
  const resultMap = new Map<string, GooglePlacesResult[]>();
  for (const zip of zipCodes) resultMap.set(zip, []);

  const queries = zipCodes.map(zip => {
    const loc = targetState ? `${zip}, ${targetState}` : zip;
    return `${searchQuery} in ${loc}`;
  });

  const input = {
    queries,
    maxItems: detailLimit * zipCodes.length,
    checkSecurity: true,
  };

  const timeoutSec = Math.min(900, 120 + zipCodes.length * 30);

  try {
    console.log(`[apify] Starting batch search: ${zipCodes.length} ZIPs, maxItems=${input.maxItems}, actor=${ACTORS.GOOGLE_MAPS}`);
    const run = await client.actor(ACTORS.GOOGLE_MAPS).call(input, { timeout: timeoutSec });

    if (run.status === "FAILED" || run.status === "ABORTED" || run.status === "TIMED-OUT") {
      let statusMsg = run.statusMessage || run.status;
      try {
        const logText = await client.run(run.id).log().get();
        if (logText) {
          const billingMatch = logText.match(/(exceed[^.]+usage[^.]+|not.enough.usage[^.]+|billing[^.]+|upgrading to a paid plan[^.]+)/i);
          if (billingMatch) statusMsg = billingMatch[1].trim();
        }
      } catch {}
      console.log(`[apify] Actor run failed with status: ${run.status} — ${statusMsg}`);
      throw new Error(`Apify actor failed (${run.status}): ${statusMsg}`);
    }

    const { items } = await client.dataset(run.defaultDatasetId).listItems();

    if (!items || items.length === 0) {
      console.log(`[apify] Batch search returned 0 items`);
      return resultMap;
    }

    for (const item of items as any[]) {
      if (!item || (!item.title && !item.name)) continue;

      let sourceZip = "";
      const searchStr = (item.searchString || item.query || "").toString();
      const searchZipMatch = searchStr.match(/\b(\d{5})\b/);
      if (searchZipMatch && zipSet.has(searchZipMatch[1])) {
        sourceZip = searchZipMatch[1];
      }

      if (!sourceZip) {
        const itemZip = (item.postalCode || item.zipCode || "").toString().slice(0, 5);
        if (zipSet.has(itemZip)) sourceZip = itemZip;
      }

      if (!sourceZip && item.address) {
        const addrZip = (item.address || "").match(/\b(\d{5})\b/);
        if (addrZip && zipSet.has(addrZip[1])) sourceZip = addrZip[1];
      }

      if (!sourceZip) {
        sourceZip = searchZipMatch?.[1] || zipCodes[0];
      }

      const result = mapItemToResult(item, sourceZip, targetState || undefined);
      if (result.business_status === "CLOSED_PERMANENTLY") continue;
      if (resultMap.has(sourceZip)) {
        resultMap.get(sourceZip)!.push(result);
      }
    }

    const totalResults = Array.from(resultMap.values()).reduce((sum, arr) => sum + arr.length, 0);
    console.log(`[apify] Batch search: ${zipCodes.length} ZIPs → ${totalResults} results from ${items.length} items (${timeoutSec}s timeout)`);
    return resultMap;
  } catch (error: any) {
    const wrapped = wrapApifyError(error, `Apify batch scrape failed (${zipCodes.length} ZIPs)`);
    throw wrapped;
  }
}

export async function crawlContactInfoApify(websiteUrl: string): Promise<ApifyContactResult> {
  const client = getClient();
  const result: ApifyContactResult = { emails: [], phones: [], socials: {} };

  try {
    let url = websiteUrl.trim();
    if (!url.startsWith("http")) url = "https://" + url;

    const input = {
      startUrls: [{ url }],
      maxRequestsPerStartUrl: 20,
      mergeContacts: true,
      maxDepth: 2,
      maxRequests: 100,
      sameDomain: true,
      considerChildFrames: true,
      maximumLeadsEnrichmentRecords: 0,
      scrapeSocialMediaProfiles: {
        facebooks: false,
        instagrams: false,
        youtubes: false,
        tiktoks: false,
        twitters: false,
      },
      useBrowser: false,
      waitUntil: "domcontentloaded",
      proxyConfig: { useApifyProxy: true },
    };

    const run = await client.actor(ACTORS.CONTACT_SCRAPER).call(input, { timeout: 60 });
    const { items } = await client.dataset(run.defaultDatasetId).listItems();

    if (!items || items.length === 0) return result;

    for (const item of items as any[]) {
      if (item.emails && Array.isArray(item.emails)) {
        result.emails.push(...item.emails);
      }
      if (item.email) result.emails.push(item.email);

      if (item.phones && Array.isArray(item.phones)) {
        result.phones.push(...item.phones);
      }
      if (item.phone) result.phones.push(item.phone);

      if (item.instagram || item.socials?.instagram) {
        result.socials.instagram = item.instagram || item.socials?.instagram;
      }
      if (item.facebook || item.socials?.facebook) {
        result.socials.facebook = item.facebook || item.socials?.facebook;
      }
      if (item.linkedin || item.socials?.linkedin) {
        result.socials.linkedin = item.linkedin || item.socials?.linkedin;
      }
      if (item.twitter || item.socials?.twitter) {
        result.socials.twitter = item.twitter || item.socials?.twitter;
      }
      if (item.youtube || item.socials?.youtube) {
        result.socials.youtube = item.youtube || item.socials?.youtube;
      }
      if (item.tiktok || item.socials?.tiktok) {
        result.socials.tiktok = item.tiktok || item.socials?.tiktok;
      }
    }

    result.emails = [...new Set(result.emails)];
    result.phones = [...new Set(result.phones)];

    return result;
  } catch (error: any) {
    console.log(`[apify] Contact scraper failed for ${websiteUrl}: ${error.message}`);
    return result;
  }
}

export async function batchCrawlContacts(websiteUrls: string[]): Promise<Map<string, ApifyContactResult>> {
  const client = getClient();
  const resultMap = new Map<string, ApifyContactResult>();
  if (!websiteUrls || websiteUrls.length === 0) return resultMap;

  const startUrls = websiteUrls.map(u => {
    let url = u.trim();
    if (!url.startsWith("http")) url = "https://" + url;
    return { url };
  });

  try {
    const input = {
      startUrls,
      maxRequestsPerStartUrl: 10,
      mergeContacts: true,
      maxDepth: 1,
      maxRequests: startUrls.length * 10,
      sameDomain: true,
      considerChildFrames: true,
      maximumLeadsEnrichmentRecords: 0,
      scrapeSocialMediaProfiles: {
        facebooks: true,
        instagrams: true,
        youtubes: false,
        tiktoks: false,
        twitters: false,
      },
      useBrowser: false,
      waitUntil: "domcontentloaded",
      proxyConfig: { useApifyProxy: true },
    };

    const timeoutSec = Math.min(300, 60 + websiteUrls.length * 10);
    const run = await client.actor(ACTORS.CONTACT_SCRAPER).call(input, { timeout: timeoutSec });
    const { items } = await client.dataset(run.defaultDatasetId).listItems();

    if (!items || items.length === 0) return resultMap;

    for (const item of items as any[]) {
      const itemUrl = (item.url || item.startUrl || "").replace(/\/$/, "");
      let domain = "";
      try { domain = new URL(itemUrl.startsWith("http") ? itemUrl : "https://" + itemUrl).hostname.replace(/^www\./, ""); } catch {}
      if (!domain) continue;

      const existing = resultMap.get(domain) || { emails: [], phones: [], socials: {} };

      if (item.emails && Array.isArray(item.emails)) existing.emails.push(...item.emails);
      if (item.email) existing.emails.push(item.email);
      if (item.phones && Array.isArray(item.phones)) existing.phones.push(...item.phones);
      if (item.phone) existing.phones.push(item.phone);
      if (item.instagram || item.socials?.instagram) existing.socials.instagram = item.instagram || item.socials?.instagram;
      if (item.facebook || item.socials?.facebook) existing.socials.facebook = item.facebook || item.socials?.facebook;
      if (item.linkedin || item.socials?.linkedin) existing.socials.linkedin = item.linkedin || item.socials?.linkedin;

      existing.emails = [...new Set(existing.emails)];
      existing.phones = [...new Set(existing.phones)];
      resultMap.set(domain, existing);
    }

    console.log(`[apify] Batch contact scraper: ${websiteUrls.length} URLs → ${resultMap.size} domains with data`);
    return resultMap;
  } catch (error: any) {
    console.log(`[apify] Batch contact scraper failed: ${error.message}`);
    return resultMap;
  }
}

export async function crawlWebsiteContentApify(websiteUrl: string): Promise<ApifyWebsiteContent> {
  const client = getClient();
  const result: ApifyWebsiteContent = { text: "", pages: [] };

  try {
    let url = websiteUrl.trim();
    if (!url.startsWith("http")) url = "https://" + url;

    const input = {
      startUrls: [{ url }],
      crawlerType: "playwright:adaptive",
      includeUrlGlobs: [],
      excludeUrlGlobs: [],
      maxCrawlDepth: 2,
      maxCrawlPages: 10,
      useSitemaps: false,
      respectRobotsTxtFile: true,
      keepUrlFragments: false,
      removeCookieWarnings: true,
      blockMedia: true,
      expandIframes: true,
      dynamicContentWaitSecs: 10,
      requestTimeoutSecs: 30,
      maxConcurrency: 10,
      maxRequestRetries: 2,
      htmlTransformer: "readableText",
      readableTextCharThreshold: 100,
      saveMarkdown: true,
      saveHtml: false,
      saveFiles: false,
      saveScreenshots: false,
      removeElementsCssSelector: `nav, footer, script, style, noscript, svg, img[src^='data:'], [role="alert"], [role="banner"], [role="dialog"], [role="alertdialog"], [role="region"][aria-label*="skip" i], [aria-modal="true"]`,
      proxyConfiguration: { useApifyProxy: true },
    };

    const run = await client.actor(ACTORS.WEBSITE_CRAWLER).call(input, { timeout: 90 });
    const { items } = await client.dataset(run.defaultDatasetId).listItems();

    if (!items || items.length === 0) return result;

    const texts: string[] = [];
    for (const item of items as any[]) {
      const pageText = item.text || item.markdown || item.content || "";
      const pageUrl = item.url || "";
      if (pageText) {
        texts.push(pageText);
        result.pages.push({ url: pageUrl, text: pageText });
      }
    }

    result.text = texts.join("\n\n");
    return result;
  } catch (error: any) {
    console.log(`[apify] Website crawler failed for ${websiteUrl}: ${error.message}`);
    return result;
  }
}

export async function scrapeYelpReviews(yelpUrl: string): Promise<ApifyYelpReview[]> {
  const client = getClient();

  try {
    const input = {
      Urls: [yelpUrl],
      Sort: "Yelp Sort",
      Rating: "All ratings",
      End_date: "1990-01-01",
    };

    const run = await client.actor(ACTORS.YELP_REVIEWS).call(input, { timeout: 60 });
    const { items } = await client.dataset(run.defaultDatasetId).listItems();

    if (!items || items.length === 0) return [];

    return (items as any[]).map((item: any) => ({
      author: item.reviewer || item.author || item.name || "",
      text: item.review || item.text || item.comment || "",
      rating: item.rating || item.stars || 0,
    }));
  } catch (error: any) {
    console.log(`[apify] Yelp scraper failed for ${yelpUrl}: ${error.message}`);
    return [];
  }
}

export async function scrapeInstagramProfile(
  query: string,
  location?: string
): Promise<ApifyInstagramProfile[]> {
  const client = getClient();

  try {
    const input = {
      queries: query,
      location: location || "",
      resultsLimit: 10,
      searchLanguage: "",
      scoreLeads: true,
      llmPrompt: "Score by engagement rate.",
    };

    const run = await client.actor(ACTORS.INSTAGRAM).call(input, { timeout: 60 });
    const { items } = await client.dataset(run.defaultDatasetId).listItems();

    if (!items || items.length === 0) return [];

    return (items as any[]).map((item: any) => ({
      username: item.username || item.handle || "",
      fullName: item.fullName || item.name || "",
      bio: item.biography || item.bio || "",
      followers: item.followersCount || item.followers || 0,
      url: item.url || item.profileUrl || (item.username ? `https://instagram.com/${item.username}` : ""),
    }));
  } catch (error: any) {
    console.log(`[apify] Instagram scraper failed for ${query}: ${error.message}`);
    return [];
  }
}
