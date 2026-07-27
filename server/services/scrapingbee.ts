import type { GooglePlacesResult, GooglePlacesReview } from "./google-places";
import type { ApifyContactResult } from "./apify";

const SCRAPINGBEE_BASE = "https://app.scrapingbee.com/api/v1/";

function getApiKey(): string {
  const key = process.env.SCRAPINGBEE_API_KEY;
  if (!key) throw new Error("SCRAPINGBEE_API_KEY is not set");
  return key;
}

class Semaphore {
  private queue: (() => void)[] = [];
  private active = 0;
  constructor(private max: number) {}
  async acquire(): Promise<void> {
    if (this.active < this.max) { this.active++; return; }
    return new Promise<void>((resolve) => {
      this.queue.push(() => { this.active++; resolve(); });
    });
  }
  release(): void {
    this.active--;
    if (this.queue.length > 0) this.queue.shift()!();
  }
}

function parseAddressComponents(address: string): { city: string; state: string; zip: string } {
  const result = { city: "", state: "", zip: "" };
  if (!address) return result;

  const zipMatch = address.match(/\b(\d{5})(?:-\d{4})?\b/);
  if (zipMatch) result.zip = zipMatch[1];

  const stateMatch = address.match(/,\s*([A-Z]{2})\s+\d{5}/);
  if (stateMatch) result.state = stateMatch[1];
  if (!result.state) {
    const stateComma = address.match(/,\s*([A-Z]{2})\s*(?:,|$)/);
    if (stateComma) result.state = stateComma[1];
  }
  if (!result.state) {
    const stateAlone = address.match(/\b([A-Z]{2})\b/);
    if (stateAlone) result.state = stateAlone[1];
  }

  const parts = address.split(",").map(p => p.trim());
  if (parts.length >= 2) {
    result.city = parts[parts.length - 2]
      .replace(/\s+[A-Z]{2}\s+\d{5}.*$/, "")
      .trim();
  }

  return result;
}

function parseBusinessesFromText(bodyText: string, zipCode: string, targetState?: string | null): GooglePlacesResult[] {
  const results: GooglePlacesResult[] = [];
  if (!bodyText || bodyText.length < 50) return results;

  const phoneRegex = /\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g;
  const ratingRegex = /(\d\.\d)\s*\((\d[\d,]*)\)/g;

  const lines = bodyText.split("\n").map(l => l.trim()).filter(l => l.length > 0);

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (line.length >= 3 && line.length <= 120 && !line.match(/^[\d.]+$/) && !line.match(/^\(/) && !line.startsWith("http")) {
      const nextLines = lines.slice(i + 1, i + 6).join(" ");
      const hasAddress = /\d+\s+\w+\s+(st|street|ave|avenue|blvd|boulevard|dr|drive|rd|road|ln|lane|ct|court|way|pl|place|pkwy|hwy)\b/i.test(nextLines);
      const hasPhone = phoneRegex.test(nextLines);
      phoneRegex.lastIndex = 0;
      const hasRating = /\d\.\d/.test(nextLines);

      if (hasAddress || hasPhone || (hasRating && line.length > 3)) {
        const name = line.replace(/<[^>]+>/g, "").trim();
        if (name.length >= 3 && !results.some(r => r.business_name.toLowerCase() === name.toLowerCase())) {
          let address = "";
          let phone = "";
          let rating: number | null = null;
          let reviewCount: number | null = null;
          let category = "";

          for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
            const nextLine = lines[j];
            if (!address && /\d+\s+\w+/.test(nextLine) && /\b(st|street|ave|avenue|blvd|boulevard|dr|drive|rd|road|ln|lane|ct|court|way|pl|place|pkwy|hwy)\b/i.test(nextLine)) {
              address = nextLine;
            }
            const pm = nextLine.match(/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/);
            if (pm && !phone) phone = pm[0];
            const rm = nextLine.match(/(\d\.\d)\s*\((\d[\d,]*)\)/);
            if (rm) {
              rating = parseFloat(rm[1]);
              reviewCount = parseInt(rm[2].replace(/,/g, ""));
            }
            if (!category && nextLine.length > 3 && nextLine.length < 40 && !nextLine.match(/\d/) && j === i + 1) {
              category = nextLine;
            }
          }

          const parsed = parseAddressComponents(address);
          results.push({
            place_id: "",
            business_name: name,
            address,
            city: parsed.city || "",
            state: parsed.state || (targetState?.toUpperCase().trim() || ""),
            zip_code: parsed.zip || zipCode,
            phone,
            website: "",
            category,
            rating,
            review_count: reviewCount,
            business_status: "OPERATIONAL",
            verified: false,
            reviews: [],
            hasFullDetails: false,
          });
        }
      }
    }
    i++;
  }

  return results;
}

async function searchGoogleForZip(
  zipCode: string,
  searchQuery: string,
  targetState?: string | null,
  detailLimit: number = 50,
): Promise<GooglePlacesResult[]> {
  const apiKey = getApiKey();
  const loc = targetState ? `${zipCode}, ${targetState}` : `${zipCode}`;
  const query = `${searchQuery} near ${loc}`;
  const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}&tbm=lcl&num=20`;

  const extractRules = JSON.stringify({
    all_text: {
      selector: "body",
      output: "text",
    },
    business_cards: {
      selector: "[data-cid], .VkpGBb, [jscontroller] .rllt__link, div[class*='THODVb']",
      type: "list",
      output: "text",
    },
    business_names: {
      selector: ".dbg0pd, .OSrXXb, [role='heading'] span, .fontHeadlineSmall",
      type: "list",
      output: "text",
    },
    business_details: {
      selector: ".rllt__details, .lrzXr, .W4Efsd",
      type: "list",
      output: "text",
    },
    business_links: {
      selector: "a[href*='/maps/place'], a.yYlJEf, a[ping]",
      type: "list",
      output: "@href",
    },
  });

  const params = new URLSearchParams({
    api_key: apiKey,
    url: googleUrl,
    custom_google: "True",
    render_js: "false",
    premium_proxy: "true",
    country_code: "us",
    extract_rules: extractRules,
  });

  try {
    console.log(`[scrapingbee] ZIP ${zipCode}: Scraping Google local search for "${query}"`);
    const response = await fetch(`${SCRAPINGBEE_BASE}?${params.toString()}`, {
      method: "GET",
      signal: AbortSignal.timeout(60000),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(`ScrapingBee API error ${response.status}: ${errorText.slice(0, 300)}`);
    }

    const contentType = response.headers.get("content-type") || "";
    const responseText = await response.text();

    let results: GooglePlacesResult[] = [];

    if (contentType.includes("application/json") || responseText.startsWith("{")) {
      try {
        const data = JSON.parse(responseText);
        console.log(`[scrapingbee] ZIP ${zipCode}: Got JSON response — names: ${(data.business_names || []).length}, details: ${(data.business_details || []).length}, cards: ${(data.business_cards || []).length}`);

        const names: string[] = (data.business_names || []).filter((n: string) => n && n.length >= 2 && n.length <= 120);
        const details: string[] = data.business_details || [];
        const links: string[] = data.business_links || [];
        const cards: string[] = data.business_cards || [];

        if (names.length > 0) {
          for (let idx = 0; idx < names.length; idx++) {
            const name = names[idx].trim().replace(/&amp;/g, "&");
            if (!name || results.some(r => r.business_name.toLowerCase() === name.toLowerCase())) continue;
            if (name.startsWith('"') || name.startsWith('\u201c') || name.startsWith("'")) continue;
            if (name.length > 100) continue;

            let address = "";
            let phone = "";
            let rating: number | null = null;
            let reviewCount: number | null = null;
            let category = "";

            const detailBlock = details[idx] || "";
            const cardBlock = cards[idx] || "";
            const combinedText = `${detailBlock} ${cardBlock}`;

            const addrMatch = combinedText.match(/\d+\s+[\w\s]+(?:st|street|ave|avenue|blvd|dr|drive|rd|road|ln|lane|ct|way|pl|pkwy|hwy)\b[^·]*/i);
            if (addrMatch) address = addrMatch[0].trim();

            const phoneMatch = combinedText.match(/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/);
            if (phoneMatch) phone = phoneMatch[0];

            const ratingMatch = combinedText.match(/(\d\.\d)\s*\((\d[\d,]*)\)/);
            if (ratingMatch) {
              rating = parseFloat(ratingMatch[1]);
              reviewCount = parseInt(ratingMatch[2].replace(/,/g, ""));
            } else {
              const simpleRating = combinedText.match(/(\d\.\d)/);
              if (simpleRating) rating = parseFloat(simpleRating[1]);
            }

            const catMatch = combinedText.match(/^([^·\d(]{3,30})·/);
            if (catMatch) category = catMatch[1].trim();

            const parsed = parseAddressComponents(address);
            results.push({
              place_id: "",
              business_name: name,
              address,
              city: parsed.city || "",
              state: parsed.state || (targetState?.toUpperCase().trim() || ""),
              zip_code: parsed.zip || zipCode,
              phone,
              website: "",
              category,
              rating,
              review_count: reviewCount,
              business_status: "OPERATIONAL",
              verified: false,
              reviews: [],
              hasFullDetails: false,
            });
          }
        }

        if (results.length === 0 && data.all_text) {
          console.log(`[scrapingbee] ZIP ${zipCode}: No structured results, trying text parsing (${data.all_text.length} chars)`);
          results = parseBusinessesFromText(data.all_text, zipCode, targetState);
        }

        if (results.length === 0 && cards.length > 0) {
          console.log(`[scrapingbee] ZIP ${zipCode}: Trying card text parsing (${cards.length} cards)`);
          for (const card of cards) {
            const cardLines = card.split("\n").map((l: string) => l.trim()).filter((l: string) => l.length > 0);
            if (cardLines.length >= 1) {
              const name = cardLines[0];
              if (name.length >= 3 && name.length <= 120 && !results.some(r => r.business_name.toLowerCase() === name.toLowerCase())) {
                const restText = cardLines.slice(1).join(" ");
                const phoneMatch = restText.match(/\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/);
                const ratingMatch = restText.match(/(\d\.\d)/);
                const parsed = parseAddressComponents(restText);

                results.push({
                  place_id: "",
                  business_name: name,
                  address: parsed.city ? restText.split("·")[0]?.trim() || "" : "",
                  city: parsed.city || "",
                  state: parsed.state || (targetState?.toUpperCase().trim() || ""),
                  zip_code: parsed.zip || zipCode,
                  phone: phoneMatch?.[0] || "",
                  website: "",
                  category: "",
                  rating: ratingMatch ? parseFloat(ratingMatch[1]) : null,
                  review_count: null,
                  business_status: "OPERATIONAL",
                  verified: false,
                  reviews: [],
                  hasFullDetails: false,
                });
              }
            }
          }
        }
      } catch (parseErr: any) {
        console.log(`[scrapingbee] ZIP ${zipCode}: JSON parse failed (${parseErr.message}), trying as HTML`);
        results = parseHtmlFallback(responseText, zipCode, targetState, detailLimit);
      }
    } else {
      console.log(`[scrapingbee] ZIP ${zipCode}: Got HTML response (${responseText.length} chars)`);
      results = parseHtmlFallback(responseText, zipCode, targetState, detailLimit);
    }

    console.log(`[scrapingbee] ZIP ${zipCode}: ${results.length} businesses found`);
    return results.slice(0, detailLimit);
  } catch (error: any) {
    console.log(`[scrapingbee] Search failed for ZIP ${zipCode}: ${error.message}`);
    throw error;
  }
}

function parseHtmlFallback(html: string, zipCode: string, targetState?: string | null, detailLimit: number = 50): GooglePlacesResult[] {
  const results: GooglePlacesResult[] = [];

  const jsonLdMatches = html.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi);
  if (jsonLdMatches) {
    for (const match of jsonLdMatches) {
      try {
        const jsonStr = match.replace(/<\/?script[^>]*>/gi, "");
        const ld = JSON.parse(jsonStr);
        const items = Array.isArray(ld) ? ld : ld.itemListElement ? ld.itemListElement.map((e: any) => e.item || e) : [ld];
        for (const item of items) {
          const itemType = item["@type"];
          if (!item.name) continue;
          const isLocal = typeof itemType === "string" && (itemType.includes("Business") || itemType.includes("Store") || itemType.includes("Restaurant"));
          const isArrayLocal = Array.isArray(itemType) && itemType.some((t: string) => t.includes("Business") || t.includes("Store") || t.includes("Restaurant"));
          if (isLocal || isArrayLocal || itemType === "LocalBusiness") {
            const addrObj = item.address || {};
            const addrStr = typeof addrObj === "string" ? addrObj :
              [addrObj.streetAddress, addrObj.addressLocality, addrObj.addressRegion, addrObj.postalCode].filter(Boolean).join(", ");
            results.push({
              place_id: "",
              business_name: item.name || "",
              address: addrStr,
              city: addrObj.addressLocality || "",
              state: addrObj.addressRegion || targetState?.toUpperCase() || "",
              zip_code: (addrObj.postalCode || "").slice(0, 5) || zipCode,
              phone: item.telephone || "",
              website: item.url || "",
              category: (Array.isArray(itemType) ? itemType[0] : itemType) || "",
              rating: item.aggregateRating?.ratingValue ?? null,
              review_count: item.aggregateRating?.reviewCount ?? null,
              business_status: "OPERATIONAL",
              verified: true,
              reviews: [],
              hasFullDetails: false,
            });
          }
        }
      } catch {}
    }
  }

  const cardPattern = /<div[^>]*class="[^"]*(?:VkpGBb|rllt__link|g1ZkR|THODVb)[^"]*"[^>]*>([\s\S]*?)<\/div>\s*(?:<\/div>)?/gi;
  let cardMatch;
  while ((cardMatch = cardPattern.exec(html)) !== null) {
    const cardHtml = cardMatch[0];

    const titleMatch = cardHtml.match(/<span[^>]*class="[^"]*(?:OSrXXb|fontHeadlineSmall|dbg0pd)[^"]*"[^>]*>(.*?)<\/span>/i)
      || cardHtml.match(/<div[^>]*role="heading"[^>]*[^>]*>(.*?)<\/div>/i)
      || cardHtml.match(/aria-label="([^"]+)"/i);
    if (!titleMatch) continue;

    const name = titleMatch[1]?.replace(/<[^>]+>/g, "").trim();
    if (!name || name.length < 2 || name.length > 200) continue;
    if (results.some(r => r.business_name === name)) continue;

    const addrMatch = cardHtml.match(/<span[^>]*class="[^"]*(?:rllt__details|LrzXr)[^"]*"[^>]*>(.*?)<\/span>/i);
    const phoneMatch = cardHtml.match(/(\(\d{3}\)\s*\d{3}[-.\s]?\d{4}|\d{3}[-.\s]\d{3}[-.\s]\d{4})/);
    const ratingMatch = cardHtml.match(/(\d\.\d)\s*<\/span>/);
    const reviewMatch = cardHtml.match(/\((\d[\d,]*)\)/);
    const typeMatch = cardHtml.match(/<span[^>]*>([^<]{3,30})<\/span>\s*·/);

    const address = addrMatch?.[1]?.replace(/<[^>]+>/g, "").trim() || "";
    const parsed = parseAddressComponents(address);

    results.push({
      place_id: "",
      business_name: name,
      address,
      city: parsed.city || "",
      state: parsed.state || targetState?.toUpperCase() || "",
      zip_code: parsed.zip || zipCode,
      phone: phoneMatch?.[1] || "",
      website: "",
      category: typeMatch?.[1]?.trim() || "",
      rating: ratingMatch ? parseFloat(ratingMatch[1]) : null,
      review_count: reviewMatch ? parseInt(reviewMatch[1].replace(/,/g, "")) : null,
      business_status: "OPERATIONAL",
      verified: false,
      reviews: [],
      hasFullDetails: false,
    });
  }

  if (results.length === 0) {
    const ariaMatches = [...html.matchAll(/aria-label="([^"]{3,80})"\s+[^>]*href/gi)];
    for (const m of ariaMatches) {
      const name = m[1].replace(/<[^>]+>/g, "").trim();
      if (name && name.length > 2 && !results.some(r => r.business_name === name)) {
        results.push({
          place_id: "",
          business_name: name,
          address: "",
          city: "",
          state: targetState?.toUpperCase() || "",
          zip_code: zipCode,
          phone: "",
          website: "",
          category: "",
          rating: null,
          review_count: null,
          business_status: "OPERATIONAL",
          verified: false,
          reviews: [],
          hasFullDetails: false,
        });
      }
    }
  }

  if (results.length === 0) {
    const bodyText = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const textResults = parseBusinessesFromText(bodyText, zipCode, targetState);
    results.push(...textResults);
  }

  console.log(`[scrapingbee] ZIP ${zipCode}: HTML fallback found ${results.length} businesses`);
  return results.slice(0, detailLimit);
}

export async function searchBusinessesByZipBatchScrapingBee(
  zipCodes: string[],
  searchQuery: string = "businesses",
  targetState?: string | null,
  detailLimit: number = 50,
): Promise<Map<string, GooglePlacesResult[]>> {
  const resultMap = new Map<string, GooglePlacesResult[]>();
  for (const zip of zipCodes) resultMap.set(zip, []);

  const sem = new Semaphore(3);
  const promises = zipCodes.map(async (zip) => {
    await sem.acquire();
    try {
      const results = await searchGoogleForZip(zip, searchQuery, targetState, detailLimit);
      resultMap.set(zip, results);
    } catch (error: any) {
      console.log(`[scrapingbee] ZIP ${zip} failed: ${error.message}`);
    } finally {
      sem.release();
    }
  });

  await Promise.all(promises);

  const total = Array.from(resultMap.values()).reduce((s, a) => s + a.length, 0);
  console.log(`[scrapingbee] Batch search: ${zipCodes.length} ZIPs → ${total} results`);
  return resultMap;
}

export async function crawlContactsScrapingBee(
  websiteUrls: string[],
): Promise<Map<string, ApifyContactResult>> {
  const apiKey = getApiKey();
  const resultMap = new Map<string, ApifyContactResult>();
  if (!websiteUrls || websiteUrls.length === 0) return resultMap;

  const sem = new Semaphore(5);

  const promises = websiteUrls.map(async (rawUrl) => {
    await sem.acquire();
    try {
      let url = rawUrl.trim();
      if (!url.startsWith("http")) url = "https://" + url;

      let domain = "";
      try { domain = new URL(url).hostname.replace(/^www\./, ""); } catch { return; }
      if (!domain) return;

      const params = new URLSearchParams({
        api_key: apiKey,
        url,
        render_js: "false",
        extract_rules: JSON.stringify({
          all_text: { selector: "body", output: "text" },
          instagram_links: {
            selector: "a[href*='instagram.com']",
            type: "list",
            output: "@href",
          },
          facebook_links: {
            selector: "a[href*='facebook.com']",
            type: "list",
            output: "@href",
          },
          linkedin_links: {
            selector: "a[href*='linkedin.com']",
            type: "list",
            output: "@href",
          },
        }),
      });

      const response = await fetch(`${SCRAPINGBEE_BASE}?${params.toString()}`, {
        method: "GET",
        signal: AbortSignal.timeout(30000),
      });

      if (!response.ok) return;

      const data = await response.json().catch(() => null);
      if (!data) return;

      const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
      const validEmailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
      const badDomains = ["sentry.io", "wixpress.com", "googleapis.com", "googleusercontent.com", "w3.org", "schema.org", "example.com", "facebook.com", "twitter.com", "instagram.com"];
      const badExt = [".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".ico", ".css", ".js"];

      const bodyText: string = data.all_text || "";
      const rawEmails = bodyText.match(emailRegex) || [];
      const validEmails = [...new Set(rawEmails)].filter(e => {
        if (!validEmailRegex.test(e)) return false;
        const lower = e.toLowerCase();
        if (badExt.some(ext => lower.endsWith(ext))) return false;
        if (lower.includes("noreply") || lower.includes("no-reply")) return false;
        const emailDomain = lower.split("@")[1] || "";
        return !badDomains.some(d => emailDomain.includes(d));
      });

      const igLinks: string[] = data.instagram_links || [];
      const fbLinks: string[] = data.facebook_links || [];
      const liLinks: string[] = data.linkedin_links || [];

      const result: ApifyContactResult = {
        emails: validEmails,
        phones: [],
        socials: {
          instagram: igLinks[0] || undefined,
          facebook: fbLinks[0] || undefined,
          linkedin: liLinks[0] || undefined,
        },
      };

      resultMap.set(domain, result);
    } catch (error: any) {
      console.log(`[scrapingbee] Contact scrape failed for ${rawUrl}: ${error.message}`);
    } finally {
      sem.release();
    }
  });

  await Promise.all(promises);
  console.log(`[scrapingbee] Contact scrape: ${websiteUrls.length} URLs → ${resultMap.size} domains with data`);
  return resultMap;
}
