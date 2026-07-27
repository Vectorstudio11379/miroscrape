import { crawlContactInfoApify } from "./apify";

const EMAIL_REGEX = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;

const EXCLUDED_DOMAINS = [
  "sentry.io", "wixpress.com", "googleapis.com", "googleusercontent.com",
  "w3.org", "schema.org", "facebook.com", "twitter.com", "instagram.com",
  "example.com", "placeholder.com", "email.com", "test.com",
];

const INVALID_EMAIL_EXTENSIONS = [
  ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".ico", ".bmp",
  ".css", ".js", ".map", ".woff", ".woff2", ".ttf", ".eot",
  ".pdf", ".doc", ".zip", ".mp4", ".mp3",
];

const SOCIAL_LINK_PATTERNS = {
  instagram: /https?:\/\/(?:www\.)?instagram\.com\/[a-zA-Z0-9_.]+\/?/gi,
  facebook: /https?:\/\/(?:www\.)?facebook\.com\/[a-zA-Z0-9_.]+\/?/gi,
  linkedin: /https?:\/\/(?:www\.)?linkedin\.com\/(?:company|in)\/[a-zA-Z0-9_.\-]+\/?/gi,
};

export interface WebsiteExtractionResult {
  email: string | null;
  instagram: string | null;
  facebook: string | null;
  linkedin: string | null;
}

function filterValidEmail(email: string): boolean {
  if (!email || email.length < 5) return false;
  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  if (!emailRegex.test(email)) return false;
  const domain = email.split("@")[1];
  if (!domain) return false;
  if (EXCLUDED_DOMAINS.some(d => domain.includes(d))) return false;
  if (email.includes("..") || email.startsWith(".")) return false;
  const lower = email.toLowerCase();
  if (INVALID_EMAIL_EXTENSIONS.some(ext => lower.endsWith(ext))) return false;
  if (lower.includes("noreply") || lower.includes("no-reply") || lower.includes("mailer-daemon")) return false;
  const tld = domain.split(".").pop() || "";
  if (tld.length < 2 || tld.length > 24) return false;
  return true;
}

async function extractViaFetch(url: string): Promise<WebsiteExtractionResult> {
  const result: WebsiteExtractionResult = { email: null, instagram: null, facebook: null, linkedin: null };
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; MiroScrape/1.0)" },
      redirect: "follow",
    });

    clearTimeout(timeout);
    if (!response.ok) return result;

    const html = await response.text();
    return extractFromHtml(html, result);
  } catch {
    return result;
  }
}

function extractFromHtml(html: string, result: WebsiteExtractionResult): WebsiteExtractionResult {
  const emailMatches = html.match(EMAIL_REGEX);
  if (emailMatches) {
    const validEmails = [...new Set(emailMatches)]
      .map(e => e.toLowerCase())
      .filter(filterValidEmail);
    result.email = validEmails[0] || null;
  }

  for (const [platform, regex] of Object.entries(SOCIAL_LINK_PATTERNS)) {
    const matches = html.match(regex);
    if (matches && matches.length > 0) {
      let link = matches[0].replace(/\/$/, "");
      const path = link.replace(/https?:\/\/(?:www\.)?[^/]+/, "");
      if (path && path !== "/" && path.length > 1) {
        (result as any)[platform] = link;
      }
    }
  }

  return result;
}

export async function extractFromWebsite(websiteUrl: string, useApify: boolean = true): Promise<WebsiteExtractionResult> {
  const result: WebsiteExtractionResult = { email: null, instagram: null, facebook: null, linkedin: null };
  try {
    let url = websiteUrl.trim();
    if (!url.startsWith("http")) url = "https://" + url;

    if (useApify) {
      try {
        const apifyResult = await crawlContactInfoApify(url);

        if (apifyResult.emails.length > 0) {
          const valid = apifyResult.emails.map(e => e.toLowerCase()).filter(filterValidEmail);
          result.email = valid[0] || null;
        }

        if (apifyResult.socials.instagram) {
          result.instagram = apifyResult.socials.instagram;
        }
        if (apifyResult.socials.facebook) {
          result.facebook = apifyResult.socials.facebook;
        }
        if (apifyResult.socials.linkedin) {
          result.linkedin = apifyResult.socials.linkedin;
        }

        if (result.email || result.instagram || result.facebook || result.linkedin) {
          return result;
        }
      } catch {
      }
    }

    return await extractViaFetch(url);
  } catch {
    return result;
  }
}

export async function extractEmailFromWebsite(websiteUrl: string): Promise<string | null> {
  const result = await extractFromWebsite(websiteUrl);
  return result.email;
}
