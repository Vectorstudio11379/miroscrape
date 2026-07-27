---
name: Scrape worker hang safeguards
description: Why every external call in the scrape wave enrichment path must be time-bounded
---

# Scrape worker hang safeguards

**Rule:** Any external call awaited inside a scrape wave (OpenAI, website fetches, scraping APIs) must have an explicit timeout, and shared result collections must be merged once after the wait resolves — never mutated by in-flight promises that could outlive a watchdog.

**Why:** A production job froze silently at 74% for over an hour because one OpenAI contact-name extraction call had no timeout — the awaited `Promise.all` never settled, no error was logged, and the job appeared alive but did nothing. Diagnosing required deployment-log archaeology (last log line before silence pinpointed the hung step).

**How to apply:**
- OpenAI clients get `timeout` + `maxRetries` in the constructor.
- Per-business enrichment and wave-level waits are wrapped in a resolve-with-fallback race (never reject) with warning logs.
- Because a race timeout does not cancel underlying work, stragglers may still complete later — collect results into a local array and build the map used for saving in a single synchronous pass after the wait, so late completions can't mutate saved data.
- Debugging pattern: in deployment logs, find the last per-wave log line before silence; the hang is in the step between that line and the next expected log line.
