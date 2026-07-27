import OpenAI from "openai";
import type { GooglePlacesReview } from "./google-places";

const openai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
  timeout: 30_000,
  maxRetries: 1,
});

export async function extractContactName(
  businessName: string,
  reviews: GooglePlacesReview[]
): Promise<string | null> {
  if (!reviews || reviews.length === 0) return null;
  if (!process.env.AI_INTEGRATIONS_OPENAI_BASE_URL || !process.env.AI_INTEGRATIONS_OPENAI_API_KEY) return null;

  const reviewTexts = reviews
    .filter((r) => r.owner_response || r.text)
    .slice(0, 10)
    .map((r, i) => {
      let entry = `Review ${i + 1} by "${r.author_name}": "${r.text}"`;
      if (r.owner_response) {
        entry += `\nOwner Response: "${r.owner_response}"`;
      }
      return entry;
    })
    .join("\n\n");

  if (!reviewTexts.trim()) return null;

  try {
    const response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        {
          role: "system",
          content:
            "You extract business owner or manager contact names from Google reviews. Focus on owner responses signed with a name, or reviews that mention an owner/manager by name. Return ONLY the full name (first and last if available), or the word NULL if no name can be identified. Do not explain or add any other text.",
        },
        {
          role: "user",
          content: `Business: "${businessName}"\n\nGoogle Reviews:\n${reviewTexts}\n\nExtract the owner or manager's name from these reviews. Look for names in owner responses (often signed), or names mentioned as the owner/manager in review text.`,
        },
      ],
      max_tokens: 50,
      temperature: 0,
    });

    const result = response.choices[0]?.message?.content?.trim() || "";

    if (
      !result ||
      result.toUpperCase() === "NULL" ||
      result.toLowerCase().includes("no name") ||
      result.toLowerCase().includes("cannot") ||
      result.length > 80 ||
      result.includes("\n") ||
      (result.match(/[.!?;:]/g) || []).length > 1
    ) {
      return null;
    }

    return result.replace(/["""'']/g, "").trim();
  } catch (error: any) {
    console.error(
      `Contact extraction failed for ${businessName}:`,
      error.message
    );
    return null;
  }
}
