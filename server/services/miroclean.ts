import type { Business, KeywordRule } from "@shared/schema";
import { storage } from "../storage";
import { evaluateLead } from "./keyword-filter";

const FACILITY_EXCLUSIONS: Record<string, string[]> = {
  "LAB": ["Labcorp", "Quest"],
  "WAREHOUSE": ["Home Depot", "Columbia Self Storage", "CubeSmart Self Storage", "Extra Space Storage", "GMI Distribution Center", "Hermann Warehouse", "Natori Distribution Center", "Omega Warehouse", "Prime Automotive", "Public Storage", "Quality Warehouse & Distribution", "Williams-Sonoma Distribution Center"],
  "DAYCARE": ["Kinder Care", "Cadence Academy Preschool", "Growing Seeds Learning Academy", "JEI Learning Center", "Kinder Kastle Child Care Learning Center", "Lightbridge Academy", "Mathnasium", "All About Me: Early Learning Center & Preschool"],
  "STAFFING AGENCY": ["CVS", "FedEx", "Walgreens", "Michaels"],
  "CAR DEALERSHIP": ["webuyanycar.com", "Truck Sales at U-Haul", "Enterprise Car Sales"],
  "DENTIST OFFICE": ["Affordable Dentures & Implants", "Brighter Dental", "Center for Oral & Maxillofacial Surgery", "Dental Health Associates P.A.", "Eastern Dental"],
  "DOCTORS OFFICE": ["Alliance Orthopedics", "Atlantic Health Urgent Care", "Family Health Center", "Foot & Ankle Centers", "Interventional Pain Management & Ortho-Spine Center", "Pascack Valley Medical Group - Primary Care", "Penn Medicine Becker ENT & Allergy", "PM Pediatric Urgent Care", "Princeton Dermatology Associates", "Princeton Nassau Pediatrics", "Retina Center of New Jersey", "Vanguard Medical Group"],
  "FUNERAL HOME": ["Simple Cremation of NJ", "CVS", "FedEx", "Walgreens", "Michaels"],
  "LAW OFFICE": ["CVS", "FedEx", "Walgreens", "Michaels"],
  "PHYSICAL THERAPY OFFICE": ["Atlantic Rehabilitation", "BSR Physical Therapy", "Excel Physical Therapy", "Ivy Rehab for Kids", "Ivy Rehab HSS Physical Therapy Center of Excellence", "Ivy Rehab Physical Therapy", "JAG Physical Therapy", "ProFysio Physical Therapy", "Spear Physical Therapy", "Strive Physical Therapy", "The Training Room", "Trinity Rehab"],
  "CHURCH": ["CVS", "FedEx", "Walgreens", "Michaels"],
  "HOTEL/MOTEL": ["CVS", "FedEx", "Walgreens", "Michaels"],
  "VETERINARY OFFICE": ["CVS", "FedEx", "Walgreens", "Michaels"],
  "DISPENSARY": ["CVS", "FedEx", "Walgreens", "Michaels"],
  "GYM": ["24 Hour Fitness", "Alpha Fit Club", "Anytime Fitness", "barre3", "Burn Boot Camp", "Club Pilates", "Fitness Factory Health Club", "Gold's Gym", "Jersey Strong Gym", "LA Fitness", "Life Time", "Orangetheory Fitness", "Pure Barre", "Rumble Boxing", "Snap Fitness", "StretchLab", "The Edge Fitness Clubs"],
  "ADULT DAYCARE": ["Michaels", "CVS", "FedEx", "Walgreens"],
  "RESTAURANT": ["CVS", "FedEx", "Walgreens", "Michaels"],
  "NURSING HOME": ["CVS", "FedEx", "Walgreens", "Michaels"],
};

function normalizeSeparators(s: string): string {
  return s.replace(/[_\-\/.,;:]+/g, " ").replace(/\s+/g, " ").trim();
}

function getFacilityExclusionsForQuery(searchQuery: string): string[] {
  if (!searchQuery) return [];
  const queryNorm = normalizeSeparators(searchQuery.toLowerCase());

  const entries = Object.entries(FACILITY_EXCLUSIONS);

  interface Match { priority: number; specificity: number; exclusions: string[] }
  let best: Match | null = null;

  const isBetter = (m: Match) => {
    if (!best) return true;
    if (m.priority < best.priority) return true;
    if (m.priority === best.priority && m.specificity > best.specificity) return true;
    return false;
  };

  for (const [facilityType, exclusions] of entries) {
    const typeNorm = normalizeSeparators(facilityType.toLowerCase());

    if (typeNorm === queryNorm) {
      const m: Match = { priority: 0, specificity: typeNorm.length, exclusions };
      if (isBetter(m)) best = m;
      continue;
    }

    const typeAliases = facilityType.toLowerCase().split("/").map(a => normalizeSeparators(a));
    let aliasExactMatch = false;
    for (const alias of typeAliases) {
      if (alias === queryNorm) {
        const m: Match = { priority: 0, specificity: alias.length, exclusions };
        if (isBetter(m)) best = m;
        aliasExactMatch = true;
        break;
      }
    }
    if (aliasExactMatch) continue;

    if (queryNorm.includes(typeNorm)) {
      const m: Match = { priority: 1, specificity: typeNorm.length, exclusions };
      if (isBetter(m)) best = m;
    } else {
      for (const alias of typeAliases) {
        if (queryNorm.includes(alias)) {
          const m: Match = { priority: 1, specificity: alias.length, exclusions };
          if (isBetter(m)) best = m;
          break;
        }
      }
    }

    if (typeNorm.includes(queryNorm)) {
      const m: Match = { priority: 2, specificity: queryNorm.length, exclusions };
      if (isBetter(m)) best = m;
    } else {
      for (const alias of typeAliases) {
        if (alias.includes(queryNorm)) {
          const m: Match = { priority: 2, specificity: queryNorm.length, exclusions };
          if (isBetter(m)) best = m;
          break;
        }
      }
    }

    const typeWords = typeNorm.split(/\s+/).filter(w => w.length > 2);
    const queryWords = queryNorm.split(/\s+/).filter(w => w.length > 2);
    if (typeWords.length === 0 || queryWords.length === 0) continue;

    const matchedWords = typeWords.filter(tw =>
      queryWords.some(qw => qw === tw || qw.startsWith(tw) || tw.startsWith(qw))
    );

    if (matchedWords.length >= Math.min(typeWords.length, queryWords.length) && matchedWords.length > 0) {
      const score = matchedWords.length / Math.max(typeWords.length, queryWords.length);
      const m: Match = { priority: 3, specificity: score * 1000 + matchedWords.length, exclusions };
      if (isBetter(m)) best = m;
    }
  }

  return best?.exclusions || [];
}

function tokenize(s: string): string[] {
  return normalizeSeparators(s.toLowerCase()).split(/\s+/).filter(w => w.length > 0);
}

function findFacilityExclusion(businessName: string, exclusionList: string[]): string | null {
  if (exclusionList.length === 0) return null;
  const nameLower = normalizeSeparators((businessName || "").toLowerCase());
  if (!nameLower) return null;
  for (const excluded of exclusionList) {
    const excludedLower = normalizeSeparators(excluded.toLowerCase());
    if (!excludedLower) continue;
    if (nameLower === excludedLower) return excluded;
    if (nameLower.includes(excludedLower)) return excluded;
    const exTokens = tokenize(excluded);
    if (exTokens.length > 0 && exTokens.every(t => nameLower.includes(t))) return excluded;
  }
  return null;
}

const EXCLUDED_KEYWORDS = [
  "government", "school", "elementary", "middle school", "high school",
  "university", "college", "church", "cathedral", "mosque", "synagogue", "temple",
  "library", "post office", "fire department", "fire station",
  "police", "sheriff", "courthouse", "court house", "dmv",
  "prison", "jail", "correctional", "military", "army", "navy",
  "cemetery", "funeral home", "mortuary",
  "city hall", "town hall", "municipal", "county clerk",
  "social services", "welfare office", "public works",
  "national guard", "air force", "coast guard",
  "veterans affairs", "va hospital",
  "public school", "school district", "board of education",
  "parks and recreation", "recreation center",
  "animal control", "animal shelter",
  "water department", "sewer", "sanitation",
  "tax collector", "tax assessor",
  "department of", "bureau of",
];

export function normalizeBusinessName(name: string): string {
  if (!name) return "";
  return name
    .replace(/[^\w\s&',.\-\/()]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map(word => {
      const lower = word.toLowerCase();
      const skipWords = ["and", "the", "of", "in", "at", "to", "for", "llc", "inc", "co", "ltd"];
      if (skipWords.includes(lower) && word !== name.split(" ")[0]) return lower;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}

export function normalizePhone(phone: string): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) {
    return `+${digits}`;
  }
  if (digits.length === 10) {
    return `+1${digits}`;
  }
  if (digits.length === 7) {
    return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  }
  return phone.trim();
}

export function normalizeAddress(address: string): string {
  if (!address) return "";
  return address
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\bst\b\.?/gi, "Street")
    .replace(/\bave\b\.?/gi, "Avenue")
    .replace(/\bblvd\b\.?/gi, "Boulevard")
    .replace(/\bdr\b\.?/gi, "Drive")
    .replace(/\bln\b\.?/gi, "Lane")
    .replace(/\brd\b\.?/gi, "Road")
    .replace(/\bct\b\.?/gi, "Court")
    .replace(/\bpl\b\.?/gi, "Place")
    .replace(/\bste\b\.?/gi, "Suite")
    .replace(/\bapt\b\.?/gi, "Apartment")
    .replace(/\bfl\b\.?/gi, "Floor");
}

export function normalizeZipCode(zip: string): string {
  if (!zip) return "";
  const digits = zip.replace(/\D/g, "");
  if (digits.length >= 5) return digits.slice(0, 5);
  return digits.padStart(5, "0");
}

export function calculateDataQualityScore(business: Partial<Business>): number {
  let score = 0;
  const weights: Record<string, number> = {
    businessName: 20,
    address: 10,
    city: 5,
    state: 5,
    zipCode: 5,
    phone: 15,
    website: 10,
    category: 5,
    googleVerified: 15,
    rating: 5,
    reviewCount: 5,
  };

  if (business.businessName && business.businessName.length > 1) score += weights.businessName;
  if (business.address && business.address.length > 3) score += weights.address;
  if (business.city && business.city.length > 1) score += weights.city;
  if (business.state && business.state.length >= 2) score += weights.state;
  if (business.zipCode && /^\d{5}/.test(business.zipCode)) score += weights.zipCode;
  if (business.phone && business.phone.replace(/\D/g, "").length >= 7) score += weights.phone;
  if (business.website && business.website.startsWith("http")) score += weights.website;
  if (business.category) score += weights.category;
  if (business.googleVerified) score += weights.googleVerified;
  if (business.rating && business.rating > 0) score += weights.rating;
  if (business.reviewCount && business.reviewCount > 0) score += weights.reviewCount;

  return Math.min(100, score);
}

function createDeduplicationKey(business: Pick<Business, "businessName" | "phone" | "address">): string {
  const name = (business.businessName || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const phone = (business.phone || "").replace(/\D/g, "");
  const addr = (business.address || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20);
  return `${name}|${phone}|${addr}`;
}

function isWrongBusinessType(business: Business, searchQuery: string): boolean {
  if (!searchQuery || searchQuery.toLowerCase() === "businesses") return false;
  const category = (business.category || "").toLowerCase();
  const name = (business.businessName || "").toLowerCase();
  const query = searchQuery.toLowerCase();

  const queryWords = query.split(/\s+/).filter(w => w.length > 2);

  const hasCategoryMatch = queryWords.some(word => category.includes(word));
  const hasNameMatch = queryWords.some(word => name.includes(word));

  if (!category) return false;

  return !hasCategoryMatch && !hasNameMatch;
}

function isWrongState(business: Business, targetState: string): boolean {
  if (!targetState) return false;
  const bizState = (business.state || "").trim().toUpperCase().slice(0, 2);
  const target = targetState.trim().toUpperCase().slice(0, 2);
  if (!bizState) return false;
  return bizState !== target;
}

function findExcludedKeyword(business: Business, customExclusions: string[] = []): string | null {
  const name = (business.businessName || "").toLowerCase();
  const category = (business.category || "").toLowerCase();
  const combined = `${name} ${category}`;

  const allKeywords = [...EXCLUDED_KEYWORDS, ...customExclusions];
  for (const keyword of allKeywords) {
    if (keyword && combined.includes(keyword.toLowerCase())) {
      return keyword;
    }
  }
  return null;
}

export interface CleanOptions {
  wrongState: boolean;
  wrongType: boolean;
  duplicates: boolean;
  excludedKeywords: boolean;
  keywordRules: boolean;
  customExcludedKeywords?: string;
  keywordRuleId?: string;
}

export interface MiroCleanResult {
  totalProcessed: number;
  totalRemoved: number;
  duplicatesFound: number;
  wrongTypeRemoved: number;
  wrongStateRemoved: number;
  excludedByKeyword: number;
  facilityExcluded: number;
  keywordRuleFiltered: number;
  normalized: number;
  averageQualityScore: number;
}

const DEFAULT_OPTIONS: CleanOptions = {
  wrongState: true,
  wrongType: true,
  duplicates: true,
  excludedKeywords: true,
  keywordRules: true,
};

export async function runMiroClean(
  jobId: string,
  onProgress?: (progress: number) => void,
  options?: Partial<CleanOptions>
): Promise<MiroCleanResult> {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  const uncleaned = await storage.getUncleanedBusinessesByJob(jobId);
  if (uncleaned.length === 0) {
    return { totalProcessed: 0, totalRemoved: 0, duplicatesFound: 0, wrongTypeRemoved: 0, wrongStateRemoved: 0, excludedByKeyword: 0, facilityExcluded: 0, keywordRuleFiltered: 0, normalized: 0, averageQualityScore: 0 };
  }

  const job = await storage.getJob(jobId);
  const searchQuery = job?.searchQuery || "";
  const targetState = job?.targetState || "";
  const jobExclusions = job?.excludeTypes
    ? job.excludeTypes.split(",").map(s => s.trim()).filter(Boolean)
    : [];
  const inlineExclusions = opts.customExcludedKeywords
    ? opts.customExcludedKeywords.split(",").map(s => s.trim()).filter(Boolean)
    : [];
  const customExclusions = [...jobExclusions, ...inlineExclusions];

  let keywordRule: KeywordRule | null = null;
  const ruleId = opts.keywordRuleId || job?.keywordRuleId;
  if (opts.keywordRules && ruleId) {
    keywordRule = (await storage.getKeywordRule(ruleId)) || null;
  }

  const allBusinesses = await storage.getCleanedBusinessesByJob(jobId);
  const existingKeys = new Set<string>();
  for (const b of allBusinesses) {
    existingKeys.add(createDeduplicationKey(b));
  }

  const facilityExclusionList = getFacilityExclusionsForQuery(searchQuery);

  let duplicatesFound = 0;
  let wrongTypeRemoved = 0;
  let wrongStateRemoved = 0;
  let excludedByKeyword = 0;
  let facilityExcludedCount = 0;
  let keywordRuleFiltered = 0;
  let totalRemoved = 0;
  let normalized = 0;
  let totalScore = 0;

  for (let i = 0; i < uncleaned.length; i++) {
    const business = uncleaned[i];
    const cleanedName = normalizeBusinessName(business.businessName);
    const cleanedPhone = normalizePhone(business.phone || "");
    const cleanedAddress = normalizeAddress(business.address || "");
    const cleanedZip = normalizeZipCode(business.zipCode || "");
    const cleanedCity = business.city ? business.city.trim().split(" ").map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ") : "";
    const cleanedState = business.state ? business.state.trim().toUpperCase().slice(0, 2) : "";

    const notes: string[] = [];
    let shouldRemove = false;
    let flagReason: string | null = null;

    if (facilityExclusionList.length > 0) {
      const facilityMatch = findFacilityExclusion(business.businessName, facilityExclusionList);
      if (facilityMatch) {
        facilityExcludedCount++;
        notes.push(`Facility excluded: '${facilityMatch}'`);
        shouldRemove = true;
        flagReason = "facility_excluded";
      }
    }

    if (opts.wrongState && isWrongState(business, targetState)) {
      wrongStateRemoved++;
      notes.push(`Wrong state: expected ${targetState}, got ${business.state}`);
      shouldRemove = true;
      if (!flagReason) flagReason = "wrong_state";
    }

    if (opts.wrongType && !flagReason && isWrongBusinessType(business, searchQuery)) {
      wrongTypeRemoved++;
      notes.push(`Wrong business type: expected '${searchQuery}', got '${business.category || "unknown"}'`);
      shouldRemove = true;
      if (!flagReason) flagReason = "wrong_type";
    }

    if (opts.excludedKeywords && !flagReason) {
      const excludedKw = findExcludedKeyword(business, customExclusions);
      if (excludedKw) {
        excludedByKeyword++;
        notes.push(`Excluded keyword: '${excludedKw}'`);
        shouldRemove = true;
        if (!flagReason) flagReason = "excluded_keyword";
      }
    }

    if (opts.keywordRules && keywordRule && !shouldRemove) {
      const filterResult = evaluateLead(
        { businessName: business.businessName, category: business.category, website: business.website },
        keywordRule
      );
      if (!filterResult.accepted) {
        keywordRuleFiltered++;
        notes.push(`Keyword rule "${keywordRule.name}": ${filterResult.reason}${filterResult.matchedKeyword ? ` (${filterResult.matchedKeyword})` : ""}`);
        shouldRemove = true;
        if (!flagReason) flagReason = "keyword_rule";
      }
    }

    if (opts.duplicates) {
      const dedupKey = createDeduplicationKey({
        businessName: cleanedName,
        phone: cleanedPhone,
        address: cleanedAddress,
      } as Business);

      const isDup = existingKeys.has(dedupKey);
      if (!isDup) {
        existingKeys.add(dedupKey);
      } else {
        duplicatesFound++;
        notes.push("Duplicate record");
        shouldRemove = true;
        if (!flagReason) flagReason = "duplicate";
      }
    } else {
      const dedupKey = createDeduplicationKey({
        businessName: cleanedName,
        phone: cleanedPhone,
        address: cleanedAddress,
      } as Business);
      existingKeys.add(dedupKey);
    }

    if (shouldRemove) totalRemoved++;

    if (!cleanedPhone || cleanedPhone.replace(/\D/g, "").length < 7) notes.push("Missing/invalid phone");
    if (!business.website) notes.push("No website");

    const updatedData: Partial<Business> = {
      businessName: cleanedName,
      phone: cleanedPhone,
      address: cleanedAddress,
      zipCode: cleanedZip,
      city: cleanedCity,
      state: cleanedState,
      isCleaned: true,
      isDuplicate: shouldRemove,
      flagReason: flagReason,
      notes: notes.length > 0 ? notes.join("; ") : null,
    };

    const qualityScore = calculateDataQualityScore({ ...business, ...updatedData });
    updatedData.dataQualityScore = qualityScore;
    totalScore += qualityScore;
    normalized++;

    await storage.updateBusiness(business.id, updatedData);

    if (onProgress) {
      onProgress(Math.round(((i + 1) / uncleaned.length) * 100));
    }
  }

  return {
    totalProcessed: uncleaned.length,
    totalRemoved,
    duplicatesFound,
    wrongTypeRemoved,
    wrongStateRemoved,
    excludedByKeyword,
    facilityExcluded: facilityExcludedCount,
    keywordRuleFiltered,
    normalized,
    averageQualityScore: normalized > 0 ? Math.round(totalScore / normalized) : 0,
  };
}
