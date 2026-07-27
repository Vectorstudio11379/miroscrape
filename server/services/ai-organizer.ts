import OpenAI from "openai";

const openai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
  timeout: 30_000,
  maxRetries: 1,
});

export interface AIOrganizedBusiness {
  index: number;
  aiCategory: string;
  confidenceScore: number;
  suggestedContactName: string | null;
}

interface BusinessInput {
  businessName: string;
  category?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  phone?: string | null;
  website?: string | null;
  email?: string | null;
  contactName?: string | null;
  rating?: number | null;
  reviewCount?: number | null;
  googleVerified?: boolean;
}

export async function organizeBusinessData(businesses: BusinessInput[]): Promise<AIOrganizedBusiness[]> {
  if (!businesses || businesses.length === 0) return [];
  if (!process.env.AI_INTEGRATIONS_OPENAI_BASE_URL || !process.env.AI_INTEGRATIONS_OPENAI_API_KEY) {
    return businesses.map((_, i) => ({
      index: i,
      aiCategory: "",
      confidenceScore: 0,
      suggestedContactName: null,
    }));
  }

  const results: AIOrganizedBusiness[] = [];
  const batchSize = 15;

  for (let i = 0; i < businesses.length; i += batchSize) {
    const batch = businesses.slice(i, i + batchSize);
    const batchResults = await processBatch(batch, i);
    results.push(...batchResults);
  }

  return results;
}

async function processBatch(batch: BusinessInput[], startIndex: number): Promise<AIOrganizedBusiness[]> {
  const listing = batch.map((b, i) => {
    const parts = [`${i}: "${b.businessName}"`];
    if (b.category) parts.push(`cat="${b.category}"`);
    if (b.city && b.state) parts.push(`loc="${b.city}, ${b.state}"`);
    if (b.website) parts.push(`web="${b.website}"`);
    if (b.phone) parts.push(`phone="${b.phone}"`);
    if (b.email) parts.push(`email="${b.email}"`);
    if (b.contactName) parts.push(`contact="${b.contactName}"`);
    if (b.rating) parts.push(`rating=${b.rating}`);
    if (b.reviewCount) parts.push(`reviews=${b.reviewCount}`);
    parts.push(`verified=${b.googleVerified ? "yes" : "no"}`);
    return parts.join(" | ");
  }).join("\n");

  try {
    const response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        {
          role: "system",
          content: `You are a business data analyst. For each business, output a JSON array with objects containing:
- "i": the business index number
- "cat": a standardized industry category using "Parent > Sub" format (e.g., "Healthcare > Pediatrics", "Home Services > Plumbing", "Food & Beverage > Restaurant", "Professional Services > Accounting", "Retail > Clothing"). Use concise, consistent categories.
- "conf": confidence score 0-100 based on data completeness (has phone, email, website, verified, reviews, contact name) and how well the category fits
- "dm": if the business name contains a person's name (e.g., "Dr. John Smith Family Practice", "Smith & Associates Law", "Maria's Daycare"), extract just the person's full name. If no person name detected or a contact is already provided, return null.

Return ONLY a valid JSON array, no markdown or explanation.`,
        },
        {
          role: "user",
          content: listing,
        },
      ],
      max_tokens: batch.length * 80,
      temperature: 0,
    });

    const raw = response.choices[0]?.message?.content?.trim() || "[]";
    const cleaned = raw.replace(/^```json?\s*/i, "").replace(/```\s*$/i, "").trim();

    let parsed: any[];
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      console.log(`[ai-organizer] Failed to parse AI response, returning defaults`);
      return batch.map((_, i) => ({
        index: startIndex + i,
        aiCategory: "",
        confidenceScore: 0,
        suggestedContactName: null,
      }));
    }

    if (!Array.isArray(parsed)) {
      return batch.map((_, i) => ({
        index: startIndex + i,
        aiCategory: "",
        confidenceScore: 0,
        suggestedContactName: null,
      }));
    }

    const resultMap = new Map<number, any>();
    for (const item of parsed) {
      if (typeof item.i === "number") {
        resultMap.set(item.i, item);
      }
    }

    return batch.map((_, i) => {
      const item = resultMap.get(i);
      if (!item) {
        return { index: startIndex + i, aiCategory: "", confidenceScore: 0, suggestedContactName: null };
      }
      return {
        index: startIndex + i,
        aiCategory: typeof item.cat === "string" ? item.cat.slice(0, 100) : "",
        confidenceScore: typeof item.conf === "number" ? Math.max(0, Math.min(100, Math.round(item.conf))) : 0,
        suggestedContactName: typeof item.dm === "string" && item.dm.length > 1 && item.dm.length < 80 ? item.dm : null,
      };
    });
  } catch (error: any) {
    console.error(`[ai-organizer] Batch processing failed: ${error.message}`);
    return batch.map((_, i) => ({
      index: startIndex + i,
      aiCategory: "",
      confidenceScore: 0,
      suggestedContactName: null,
    }));
  }
}
