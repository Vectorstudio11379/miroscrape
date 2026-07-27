---
title: MiroClean Facility Exclusion & ZIP Sort
---
# MiroClean Facility Exclusion & ZIP Sort

## What & Why
Add two capabilities to the MiroClean cleaning pipeline:

1. **Hardcoded Facility-Type-Specific Exclusion List** — A master exclusion map is hardcoded into the MiroClean service, organized by facility type. Each facility type has its own list of business names that should be excluded. When MiroClean runs, it matches the job's business type (from the search query / label) to the corresponding facility type in the map, then flags any businesses whose name matches the exclusion list for that type. The full map from the Facility Notes CSV:

   - **LAB**: Labcorp, Quest
   - **WAREHOUSE**: Home Depot, Columbia Self Storage, CubeSmart Self Storage, Extra Space Storage, GMI Distribution Center, Hermann Warehouse, Natori Distribution Center, Omega Warehouse, Prime Automotive, Public Storage, Quality Warehouse & Distribution, Williams-Sonoma Distribution Center
   - **DAYCARE**: Kinder Care, Cadence Academy Preschool, Growing Seeds Learning Academy, JEI Learning Center, Kinder Kastle Child Care Learning Center, Lightbridge Academy, Mathnasium, All About Me: Early Learning Center & Preschool
   - **STAFFING AGENCY**: CVS, FedEx, Walgreens, Michaels
   - **CAR DEALERSHIP**: webuyanycar.com, Truck Sales at U-Haul, Enterprise Car Sales
   - **DENTIST OFFICE**: Affordable Dentures & Implants, Brighter Dental, Center for Oral & Maxillofacial Surgery, Dental Health Associates P.A., Eastern Dental
   - **DOCTORS OFFICE**: Alliance Orthopedics, Atlantic Health Urgent Care, Family Health Center, Foot & Ankle Centers, Interventional Pain Management & Ortho-Spine Center, Pascack Valley Medical Group - Primary Care, Penn Medicine Becker ENT & Allergy, PM Pediatric Urgent Care, Princeton Dermatology Associates, Princeton Nassau Pediatrics, Retina Center of New Jersey, Vanguard Medical Group
   - **FUNERAL HOME**: Simple Cremation of NJ, CVS, FedEx, Walgreens, Michaels
   - **LAW OFFICE**: CVS, FedEx, Walgreens, Michaels
   - **PHYSICAL THERAPY OFFICE**: Atlantic Rehabilitation, BSR Physical Therapy, Excel Physical Therapy, Ivy Rehab for Kids, Ivy Rehab HSS Physical Therapy Center of Excellence, Ivy Rehab Physical Therapy, JAG Physical Therapy, ProFysio Physical Therapy, Spear Physical Therapy, Strive Physical Therapy, The Training Room, Trinity Rehab
   - **CHURCH**: CVS, FedEx, Walgreens, Michaels
   - **HOTEL/MOTEL**: CVS, FedEx, Walgreens, Michaels
   - **VETERINARY OFFICE**: CVS, FedEx, Walgreens, Michaels
   - **DISPENSARY**: CVS, FedEx, Walgreens, Michaels
   - **GYM**: 24 Hour Fitness, Alpha Fit Club, Anytime Fitness, barre3, Burn Boot Camp, Club Pilates, Fitness Factory Health Club, Gold's Gym, Jersey Strong Gym, LA Fitness, Life Time, Orangetheory Fitness, Pure Barre, Rumble Boxing, Snap Fitness, StretchLab, The Edge Fitness Clubs
   - **ADULT DAYCARE**: Michaels, CVS, FedEx, Walgreens
   - **RESTAURANT**: CVS, FedEx, Walgreens, Michaels
   - **NURSING HOME**: CVS, FedEx, Walgreens, Michaels

   The matching between a job's search query/label and a facility type should be flexible (case-insensitive, partial keyword match — e.g. "Adult Daycare" matches "ADULT DAYCARE", "Restaurants" matches "RESTAURANT", "Physical Therapy" matches "PHYSICAL THERAPY OFFICE").

2. **ZIP code grouping** — After cleaning, data is sorted by ZIP code ascending so all businesses in the same ZIP are grouped together, in both the AG Grid view and CSV/Excel exports.

3. **Standardized export format** — The final cleaned and exported sheet (CSV/Excel) must use exactly these columns in this order:
   `BUSINESS NAME | PHONE NUMBER | TOWN | EMAIL | DM NAME | WEBSITE | INSTAGRAM | FACEBOOK | LINKEDIN | ZIP CODE TRACKING | DATE OF LAST AUDIT | NAME OF CURATOR`
   This matches the input data sheet format. The export should map internal database fields to these column headers (e.g. `businessName` → `BUSINESS NAME`, `phone` → `PHONE NUMBER`, `city` → `TOWN`, `contactName` → `DM NAME`, `zipCode` → `ZIP CODE TRACKING`). Fields like DATE OF LAST AUDIT and NAME OF CURATOR should be preserved from import and included in export.

## Done looks like
- When MiroClean cleans a job labeled "Adult Daycare", it automatically removes businesses like Michaels, CVS, FedEx, and Walgreens (the ADULT DAYCARE exclusion list)
- When cleaning a job labeled "Gym", it removes 24 Hour Fitness, LA Fitness, Orangetheory, etc.
- Excluded businesses appear under a "Facility Excluded" filter tab with count and bulk delete option
- The facility exclusion check always runs — it is not a user toggle
- The spreadsheet displays rows sorted by ZIP code ascending
- CSV and Excel exports output rows sorted by ZIP code with the exact column headers: BUSINESS NAME, PHONE NUMBER, TOWN, EMAIL, DM NAME, WEBSITE, INSTAGRAM, FACEBOOK, LINKEDIN, ZIP CODE TRACKING, DATE OF LAST AUDIT, NAME OF CURATOR
- The DATE OF LAST AUDIT and NAME OF CURATOR fields are preserved from the imported CSV and carried through to export

## Out of scope
- UI for editing the exclusion map (requires code update to add new facility types or names)
- Uploading facility notes as a file — the list is hardcoded

## Tasks
1. **Hardcode the facility exclusion map** — Add a `FACILITY_EXCLUSIONS` constant map to the MiroClean service, keyed by facility type with arrays of business names to exclude. Add a helper function that takes a job's search query and returns the matching exclusion list (using case-insensitive keyword matching against the facility type keys).

2. **Preserve DATE OF LAST AUDIT and NAME OF CURATOR on import** — Extend the CSV import column mapping to recognize and store these two fields. Store them in the business record's `customColumns` JSONB field (as `dateOfLastAudit` and `nameOfCurator`) so they survive the cleaning pipeline and are available for export.

3. **MiroClean cleaning integration** — Extend the `runMiroClean` function to always look up the job's search query against the facility exclusion map, get the matching exclusion list, and flag businesses whose name matches (case-insensitive contains) with `flagReason: "facility_excluded"`.

4. **Facility Excluded filter tab & bulk actions** — Add `facility_excluded` to the FLAG_META map in miroclean.tsx with an icon and label. Wire into filter tabs and bulk delete buttons.

5. **ZIP code sort default** — Set AG Grid default sort to ZIP code ascending. Ensure CSV and Excel exports also sort by ZIP code.

6. **Standardized export format** — Update the CSV and Excel export logic to output exactly these columns in order: BUSINESS NAME, PHONE NUMBER, TOWN, EMAIL, DM NAME, WEBSITE, INSTAGRAM, FACEBOOK, LINKEDIN, ZIP CODE TRACKING, DATE OF LAST AUDIT, NAME OF CURATOR. Map internal fields to these headers and include the preserved audit/curator fields from customColumns.

## Relevant files
- `server/services/miroclean.ts`
- `client/src/pages/miroclean.tsx`
- `client/src/components/data-spreadsheet.tsx`
- `server/routes.ts`
- `shared/schema.ts`