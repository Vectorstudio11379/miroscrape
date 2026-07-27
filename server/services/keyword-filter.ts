import type { KeywordRule } from "@shared/schema";

export interface FilterResult {
  accepted: boolean;
  reason: string;
  matchedKeyword?: string;
}

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[-_\.\/\\]/g, " ")
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseKeywordList(csv: string | null | undefined): string[] {
  if (!csv) return [];
  return csv
    .split(/[,\n]/)
    .map(k => k.trim())
    .filter(Boolean);
}

function matchKeyword(text: string, keyword: string, mode: string): boolean {
  const normalizedText = normalizeText(text);
  const normalizedKeyword = normalizeText(keyword);
  if (!normalizedKeyword) return false;

  if (mode === "whole_word") {
    const regex = new RegExp(`\\b${normalizedKeyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
    return regex.test(normalizedText);
  }

  return normalizedText.includes(normalizedKeyword);
}

function checkAgainstKeywords(
  fields: string[],
  keywords: string[],
  mode: string
): string | null {
  for (const keyword of keywords) {
    for (const field of fields) {
      if (matchKeyword(field, keyword, mode)) {
        return keyword;
      }
    }
  }
  return null;
}

export function evaluateLead(
  lead: { businessName: string; category?: string | null; website?: string | null },
  rule: KeywordRule
): FilterResult {
  const fields = [
    lead.businessName || "",
    lead.category || "",
    lead.website || "",
  ].filter(Boolean);

  const mode = rule.matchMode || "contains";

  const blockedKeywords = parseKeywordList(rule.blockedKeywords);
  if (blockedKeywords.length > 0) {
    const matched = checkAgainstKeywords(fields, blockedKeywords, mode);
    if (matched) {
      return {
        accepted: false,
        reason: `blocked_keyword`,
        matchedKeyword: matched,
      };
    }
  }

  const strongRequire = parseKeywordList(rule.strongRequireKeywords);
  if (strongRequire.length > 0) {
    for (const keyword of strongRequire) {
      const found = fields.some(f => matchKeyword(f, keyword, mode));
      if (!found) {
        return {
          accepted: false,
          reason: `missing_strong_required_keyword`,
          matchedKeyword: keyword,
        };
      }
    }
  }

  const requiredKeywords = parseKeywordList(rule.requiredKeywords);
  if (requiredKeywords.length > 0) {
    const matched = checkAgainstKeywords(fields, requiredKeywords, mode);
    if (!matched) {
      return {
        accepted: false,
        reason: `missing_required_keyword`,
        matchedKeyword: requiredKeywords.join(", "),
      };
    }
  }

  return { accepted: true, reason: "passed" };
}

export { parseKeywordList, normalizeText };
