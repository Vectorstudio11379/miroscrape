---
title: Google Places Contact Data Fix
---
# Google Places Contact Data Fix

## What & Why
When scraping with the `googleplaces` provider, all contact fields (phone, email, website, DM name, instagram, facebook, linkedin) come back empty. The root cause is that `searchBusinessesByZipBatchGooglePlaces` only calls the Text Search API (which returns names/addresses/ratings but NOT phone/website), and never follows up with Place Details API calls to get phone and website. Without a website URL, the downstream enrichment pipeline (email extraction, social media extraction, contact name extraction via AI) also has nothing to work with, so everything stays empty.

The non-batch function `searchBusinessesByZip` already does this correctly — it loops through results and calls `fetchPlaceDetails` for each one. The batch function needs the same treatment.

## Done looks like
- Google Places scrape jobs return phone numbers and websites from the Place Details API
- The enrichment pipeline then extracts emails, social media links, and contact names from those websites
- A test scrape with `googleplaces` provider populates phone, website, and (where available) email, instagram, facebook, and contact name fields
- The `detailLimit` parameter controls how many Place Details calls are made per ZIP to manage API costs

## Out of scope
- Changing the Apify provider pipeline (already works)
- Adding new data sources or enrichment methods
- Modifying the MiroClean cleaning pipeline

## Tasks
1. **Add Place Details calls to batch function** — Update `searchBusinessesByZipBatchGooglePlaces` in the Google Places service to call `fetchPlaceDetails` for each result from Text Search, using the existing `detailLimit` to cap the number of detail calls per ZIP. Use the same error-handling pattern as the non-batch `searchBusinessesByZip` (fall back to basic text-search data if a detail call fails, re-throw on quota exceeded).

2. **Verify enrichment pipeline compatibility** — Confirm that the enrichBusiness function in the scrape worker correctly processes Google Places results that now include `website`, `phone`, `reviews`, and `hasFullDetails=true`. Ensure contact name extraction (AI-based, from reviews) and website-based email/social extraction both activate when these fields are present.

## Relevant files
- `server/services/google-places.ts:156-176,178-232,234-323,478-512`
- `server/workers/scrape-worker.ts:254-344`