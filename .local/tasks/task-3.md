---
title: Fix Scrape Job Hang in AI Enrichment
---
# Fix Scrape Job Hang in AI Enrichment

## What & Why
Production scrape job 6528d0c8 (commercial cleaning companies, FL) froze at 74% for over an hour. Deployment logs show the last worker activity was "Contact scrape — 0 domains with data" in WAVE 109; the "AI organizing..." log line never appeared and no error was logged. The wave stalled inside the per-business enrichment step: `extractContactName` calls OpenAI with no timeout or retry cap, so a single hung OpenAI request blocks `Promise.all(enrichPromises)` forever and the entire job silently stops. Google Places itself was working fine (results were returned for every ZIP right up to the stall).

## Done looks like
- No single hung enrichment call can freeze a scrape job: every external call in the enrichment path (OpenAI contact-name extraction, OpenAI AI organizer, website email/social extraction) has an explicit timeout and fails gracefully to null data.
- A wave-level watchdog ensures a wave cannot run indefinitely — if enrichment exceeds a generous cap, the wave completes with whatever data it has, logs a warning, and the job proceeds to the next wave.
- The stuck production job can be recovered: after re-publish, startup recovery resumes it from checkpoint ZIP 33823 and it runs to completion.

## Out of scope
- Changing scraping providers or the Google Places integration (working correctly).
- MiroClean or export changes.
- Do not modify `server/services/apify.ts` (reference only, per user preference).

## Steps
1. **Add timeouts to OpenAI calls** — Give the contact-name extraction and AI organizer OpenAI calls an explicit request timeout (~30-60s) and a retry cap, catching failures so they return null/empty results instead of hanging or throwing.
2. **Wave-level enrichment watchdog** — Wrap the per-business enrichment phase in a time cap so a wave can never block indefinitely; on timeout, save the businesses already enriched, log a warning, and continue to the next wave.
3. **Verify recovery** — Run a small test scrape in dev to confirm normal operation, and confirm startup recovery still resumes interrupted jobs from their checkpoint so the stuck production job continues after the next publish.

## Relevant files
- `server/services/contact-extractor.ts`
- `server/services/ai-organizer.ts`
- `server/workers/scrape-worker.ts:769-833`
- `server/services/email-extractor.ts`