export interface GooglePlacesReview {
  author_name: string;
  text: string;
  rating: number;
  owner_response?: string;
}

export interface GooglePlacesResult {
  place_id: string;
  business_name: string;
  address: string;
  city: string;
  state: string;
  zip_code: string;
  phone: string;
  website: string;
  category: string;
  rating: number | null;
  review_count: number | null;
  business_status: string;
  verified: boolean;
  reviews: GooglePlacesReview[];
  hasFullDetails: boolean;
  inlineEmails?: string[];
  inlineInstagram?: string;
  inlineFacebook?: string;
  inlineLinkedin?: string;
}

const RATE_LIMIT_DELAY = 250;
const GOOGLE_TIMEOUT_MS = 15000;
const PAGE_TOKEN_DELAY = 2100;

const quotaStats = {
  textSearchCalls: 0,
  detailCalls: 0,
  totalCalls: 0,
  resetTime: Date.now(),
};

export function getQuotaStats() {
  return { ...quotaStats, uptimeMinutes: Math.round((Date.now() - quotaStats.resetTime) / 60000) };
}

export function resetQuotaStats() {
  quotaStats.textSearchCalls = 0;
  quotaStats.detailCalls = 0;
  quotaStats.totalCalls = 0;
  quotaStats.resetTime = Date.now();
}

let fetchQueue: Promise<void> = Promise.resolve();

async function rateLimitedFetch(url: string): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    fetchQueue = fetchQueue.then(async () => {
      await new Promise(r => setTimeout(r, RATE_LIMIT_DELAY));
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), GOOGLE_TIMEOUT_MS);
      try {
        const response = await fetch(url, { signal: controller.signal });
        clearTimeout(timeout);
        quotaStats.totalCalls++;
        resolve(response);
      } catch (error: any) {
        clearTimeout(timeout);
        if (error.name === "AbortError") {
          reject(new Error(`Google Places API timed out after ${GOOGLE_TIMEOUT_MS / 1000}s`));
        } else {
          reject(error);
        }
      }
    }).catch(reject);
  });
}

const STATE_NAME_TO_ABBR: Record<string, string> = {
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
  "district of columbia": "DC",
};

function normalizeStateAbbr(raw: string): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (/^[A-Z]{2}$/.test(trimmed)) return trimmed;
  if (/^[a-zA-Z]{2}$/.test(trimmed)) return trimmed.toUpperCase();
  const lower = trimmed.toLowerCase();
  return STATE_NAME_TO_ABBR[lower] || "";
}

function parseAddressComponents(formattedAddress: string): { street: string; city: string; state: string; zip: string } {
  if (!formattedAddress) return { street: "", city: "", state: "", zip: "" };
  const parts = formattedAddress.split(",").map(p => p.trim());
  const filtered = parts.filter(p => p !== "USA" && p !== "United States" && p !== "US");

  if (filtered.length >= 3) {
    const street = filtered[0] || "";
    const city = filtered[1] || "";
    const stateZipRaw = filtered[2] || "";
    const stateZipMatch = stateZipRaw.match(/^([A-Za-z]{2,}(?:\s+[A-Za-z]+)*)\s+(\d{5}(?:-\d{4})?)$/);
    if (stateZipMatch) {
      const stateAbbr = normalizeStateAbbr(stateZipMatch[1]);
      return { street, city, state: stateAbbr || stateZipMatch[1], zip: stateZipMatch[2].slice(0, 5) };
    }
    const stateOnly = normalizeStateAbbr(stateZipRaw);
    if (stateOnly) {
      return { street, city, state: stateOnly, zip: "" };
    }
    return { street, city, state: stateZipRaw, zip: "" };
  }
  if (filtered.length === 2) {
    return { street: filtered[0], city: filtered[1], state: "", zip: "" };
  }
  return { street: formattedAddress, city: "", state: "", zip: "" };
}

function extractFromAddressComponents(components: any[]): { state: string; zip: string; city: string } {
  let state = "";
  let zip = "";
  let city = "";
  for (const comp of components) {
    const types: string[] = comp.types || [];
    if (types.includes("administrative_area_level_1")) {
      state = comp.short_name || "";
    }
    if (types.includes("postal_code")) {
      zip = (comp.long_name || "").slice(0, 5);
    }
    if (types.includes("locality")) {
      city = comp.long_name || "";
    }
  }
  return { state, zip, city };
}

interface TextSearchPlace {
  place_id: string;
  name: string;
  formatted_address: string;
  rating?: number;
  user_ratings_total?: number;
  types?: string[];
  business_status?: string;
  opening_hours?: { open_now?: boolean };
}

function textSearchToResult(place: TextSearchPlace, fallbackZip: string, targetState?: string | null): GooglePlacesResult {
  const addr = parseAddressComponents(place.formatted_address || "");
  const state = addr.state || (targetState?.toUpperCase().trim() || "");
  return {
    place_id: place.place_id,
    business_name: place.name || "",
    address: place.formatted_address || "",
    city: addr.city,
    state,
    zip_code: addr.zip || fallbackZip,
    phone: "",
    website: "",
    category: place.types?.[0]?.replace(/_/g, " ") || "",
    rating: place.rating ?? null,
    review_count: place.user_ratings_total ?? null,
    business_status: place.business_status || "OPERATIONAL",
    verified: false,
    reviews: [],
    hasFullDetails: false,
  };
}

export async function fetchPlaceDetails(placeId: string, apiKey: string): Promise<GooglePlacesResult | null> {
  const fields = "place_id,name,formatted_address,address_components,formatted_phone_number,website,types,rating,user_ratings_total,business_status,reviews";
  const url = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(placeId)}&fields=${fields}&key=${apiKey}`;

  const response = await rateLimitedFetch(url);
  quotaStats.detailCalls++;

  if (!response.ok) {
    throw new Error(`Place Details API HTTP error: ${response.status}`);
  }

  const data = await response.json() as any;
  if (data.status === "NOT_FOUND" || data.status === "INVALID_REQUEST") {
    return null;
  }
  if (data.status === "OVER_QUERY_LIMIT") {
    throw new Error("QUOTA_EXCEEDED: Google Places API quota exceeded");
  }
  if (data.status === "REQUEST_DENIED") {
    throw new Error(`Google Places API request denied: ${data.error_message || "check API key"}`);
  }
  if (!data.result) return null;

  const d = data.result;
  const addrParsed = parseAddressComponents(d.formatted_address || "");
  const structured = d.address_components ? extractFromAddressComponents(d.address_components) : null;
  const state = structured?.state || addrParsed.state;
  const zip = structured?.zip || addrParsed.zip;
  const city = structured?.city || addrParsed.city;

  const reviews: GooglePlacesReview[] = (d.reviews || []).slice(0, 10).map((r: any) => ({
    author_name: r.author_name || "",
    text: r.text || "",
    rating: r.rating || 0,
    owner_response: r.owner_response?.text || undefined,
  }));

  return {
    place_id: d.place_id || placeId,
    business_name: d.name || "",
    address: d.formatted_address || "",
    city,
    state,
    zip_code: zip,
    phone: d.formatted_phone_number || "",
    website: d.website || "",
    category: d.types?.[0]?.replace(/_/g, " ") || "",
    rating: d.rating ?? null,
    review_count: d.user_ratings_total ?? null,
    business_status: d.business_status || "OPERATIONAL",
    verified: true,
    reviews,
    hasFullDetails: true,
  };
}

export async function searchBusinessesByZip(
  zipCode: string,
  searchQuery: string = "businesses",
  targetState?: string | null,
): Promise<GooglePlacesResult[]> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) {
    throw new Error("GOOGLE_PLACES_API_KEY is not set");
  }

  const queryText = `${searchQuery} in ${zipCode}${targetState ? `, ${targetState}` : ""}`;
  const allPlaces: TextSearchPlace[] = [];
  let pageToken: string | null = null;
  let pageCount = 0;

  do {
    let url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(queryText)}&key=${apiKey}`;
    if (pageToken) {
      url = `https://maps.googleapis.com/maps/api/place/textsearch/json?pagetoken=${encodeURIComponent(pageToken)}&key=${apiKey}`;
    }

    const response = await rateLimitedFetch(url);
    quotaStats.textSearchCalls++;

    if (!response.ok) {
      throw new Error(`Text Search API HTTP error: ${response.status}`);
    }

    const data = await response.json() as any;

    if (data.status === "OVER_QUERY_LIMIT") {
      throw new Error("QUOTA_EXCEEDED: Google Places API quota exceeded");
    }
    if (data.status === "REQUEST_DENIED") {
      throw new Error(`Google Places API request denied: ${data.error_message || "check API key"}`);
    }
    if (data.status === "ZERO_RESULTS") {
      break;
    }
    if (data.status !== "OK") {
      console.warn(`[google-places] Text Search returned status: ${data.status} for query "${queryText}"`);
      break;
    }

    const results = data.results || [];
    for (const r of results) {
      if (r.place_id && r.business_status !== "CLOSED_PERMANENTLY") {
        allPlaces.push(r as TextSearchPlace);
      }
    }

    pageToken = data.next_page_token || null;
    pageCount++;

    if (pageToken && pageCount < 3) {
      await new Promise(resolve => setTimeout(resolve, PAGE_TOKEN_DELAY));
    } else {
      pageToken = null;
    }
  } while (pageToken);

  console.log(`[google-places] ZIP ${zipCode}: Found ${allPlaces.length} places across ${pageCount} page(s)`);

  const seenIds = new Set<string>();
  const businesses: GooglePlacesResult[] = [];
  let detailAttempts = 0;

  for (const place of allPlaces) {
    if (seenIds.has(place.place_id)) continue;
    seenIds.add(place.place_id);

    detailAttempts++;
    try {
      const details = await fetchPlaceDetails(place.place_id, apiKey);
      if (details && details.business_name && details.business_status !== "CLOSED_PERMANENTLY") {
        businesses.push(details);
      }
    } catch (error: any) {
      if (error.message.includes("QUOTA_EXCEEDED") || error.message.includes("quota exceeded")) {
        throw error;
      }
      console.warn(`[google-places] Failed to fetch details for ${place.place_id}: ${error.message}`);
      const basic = textSearchToResult(place, zipCode);
      if (basic.business_name) businesses.push(basic);
    }
  }

  console.log(`[google-places] ZIP ${zipCode}: Returning ${businesses.length} businesses (${detailAttempts} detail calls)`);
  return businesses;
}

export async function verifyWithGooglePlaces(
  businessName: string,
  address: string,
  zipCode: string
): Promise<GooglePlacesResult | null> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) {
    return null;
  }

  try {
    const query = encodeURIComponent(`${businessName} ${address} ${zipCode}`);
    const searchUrl = `https://maps.googleapis.com/maps/api/place/findplacefromtext/json?input=${query}&inputtype=textquery&fields=name,formatted_address,formatted_phone_number,website,types,rating,user_ratings_total,place_id&key=${apiKey}`;

    const searchResponse = await rateLimitedFetch(searchUrl);
    if (!searchResponse.ok) {
      throw new Error(`Google Places API error: ${searchResponse.status}`);
    }

    const searchData = await searchResponse.json() as any;
    if (!searchData.candidates || searchData.candidates.length === 0) {
      return null;
    }

    const place = searchData.candidates[0];
    if (place.place_id) {
      return await fetchPlaceDetails(place.place_id, apiKey);
    }

    return null;
  } catch (error: any) {
    console.error(`Google Places verification failed for ${businessName}:`, error.message);
    return null;
  }
}

export async function geocodeForZip(query: string, targetState: string): Promise<string | null> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) return null;

  try {
    const encoded = encodeURIComponent(query);
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encoded}&key=${apiKey}`;
    const response = await rateLimitedFetch(url);
    if (!response.ok) return null;

    const data = await response.json() as any;
    if (!data.results || data.results.length === 0) return null;

    const result = data.results[0];
    const components = result.address_components || [];

    let stateMatch = false;
    let postalCode: string | null = null;

    for (const comp of components) {
      if (comp.types?.includes("administrative_area_level_1")) {
        if (comp.short_name?.toUpperCase() === targetState.toUpperCase()) {
          stateMatch = true;
        }
      }
      if (comp.types?.includes("postal_code")) {
        postalCode = comp.long_name;
      }
    }

    if (!stateMatch) return null;
    if (postalCode && /^\d{5}$/.test(postalCode)) return postalCode;
    return null;
  } catch {
    return null;
  }
}

export async function verifyWithGooglePlacesRetry(
  businessName: string,
  address: string,
  zipCode: string,
  maxRetries = 3
): Promise<GooglePlacesResult | null> {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await verifyWithGooglePlaces(businessName, address, zipCode);
    } catch (error) {
      if (attempt < maxRetries - 1) {
        const delay = Math.pow(2, attempt) * 1000;
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }
  return null;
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

async function searchBusinessesByZipLite(
  zipCode: string,
  searchQuery: string = "businesses",
  targetState?: string | null,
): Promise<GooglePlacesResult[]> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) {
    console.log(`[google-places] GOOGLE_PLACES_API_KEY not set, skipping ZIP ${zipCode}`);
    return [];
  }

  const queryText = `${searchQuery} in ${zipCode}${targetState ? `, ${targetState}` : ""}`;
  const url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(queryText)}&key=${apiKey}`;

  const response = await rateLimitedFetch(url);
  quotaStats.textSearchCalls++;

  if (!response.ok) {
    throw new Error(`Text Search API HTTP error: ${response.status}`);
  }

  const data = await response.json() as any;

  if (data.status === "OVER_QUERY_LIMIT") {
    throw new Error("QUOTA_EXCEEDED: Google Places API quota exceeded");
  }
  if (data.status === "REQUEST_DENIED") {
    throw new Error(`Google Places API request denied: ${data.error_message || "check API key"}`);
  }
  if (data.status === "ZERO_RESULTS" || data.status !== "OK") {
    return [];
  }

  const results: GooglePlacesResult[] = [];
  for (const r of (data.results || [])) {
    if (r.place_id && r.business_status !== "CLOSED_PERMANENTLY") {
      results.push(textSearchToResult(r as TextSearchPlace, zipCode, targetState));
    }
  }

  console.log(`[google-places] ZIP ${zipCode}: ${results.length} results (lite, 1 API call)`);
  return results;
}

export async function searchBusinessesByZipBatchGooglePlaces(
  zipCodes: string[],
  searchQuery: string = "businesses",
  targetState?: string | null,
  detailLimit: number = 20,
): Promise<Map<string, GooglePlacesResult[]>> {
  const resultMap = new Map<string, GooglePlacesResult[]>();
  for (const zip of zipCodes) resultMap.set(zip, []);

  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) {
    console.log(`[google-places] GOOGLE_PLACES_API_KEY not set, skipping batch`);
    return resultMap;
  }

  const sem = new Semaphore(3);
  const promises = zipCodes.map(async (zip) => {
    await sem.acquire();
    try {
      const liteResults = await searchBusinessesByZipLite(zip, searchQuery, targetState);

      const seenIds = new Set<string>();
      const unique: GooglePlacesResult[] = [];
      for (const r of liteResults) {
        if (!seenIds.has(r.place_id)) {
          seenIds.add(r.place_id);
          unique.push(r);
        }
      }
      const capped = unique.slice(0, detailLimit);

      const enriched: GooglePlacesResult[] = [];

      for (const lite of capped) {

        try {
          const details = await fetchPlaceDetails(lite.place_id, apiKey);
          if (details && details.business_name && details.business_status !== "CLOSED_PERMANENTLY") {
            enriched.push(details);
          }
        } catch (error: any) {
          if (error.message.includes("QUOTA_EXCEEDED") || error.message.includes("quota exceeded")) {
            throw error;
          }
          console.warn(`[google-places] Failed to fetch details for ${lite.place_id}: ${error.message}`);
          if (lite.business_name) enriched.push(lite);
        }
      }

      console.log(`[google-places] ZIP ${zip}: ${enriched.length} businesses (${capped.length} detail calls)`);
      resultMap.set(zip, enriched);
    } catch (error: any) {
      console.log(`[google-places] ZIP ${zip} batch search failed: ${error.message}`);
      if (error.message.includes("QUOTA_EXCEEDED") || error.message.includes("quota exceeded")) throw error;
    } finally {
      sem.release();
    }
  });

  await Promise.all(promises);

  const total = Array.from(resultMap.values()).reduce((s, a) => s + a.length, 0);
  console.log(`[google-places] Batch search: ${zipCodes.length} ZIPs → ${total} results with details`);
  return resultMap;
}
