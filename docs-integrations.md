# External integrations: verified facts and limits

Written before implementation, per the project rule "verify actual technical capabilities".

## GBIF (taxonomic name matching)
Sources: GBIF API reference (https://techdocs.gbif.org/en/openapi/) and Taxonomy interpretation
(https://techdocs.gbif.org/en/data-processing/taxonomy-interpretation), read 2026-11.

- Base URL https://api.gbif.org/. Most read use needs no authentication.
- The v1 **Species API is marked deprecated** (replaced by the Taxon API). This project does not use it.
- Used: `GET /v2/species/match?scientificName=...&checklistKey=...&kingdom=Plantae`.
  Checklists: Catalogue of Life eXtended Release `7ddf754f-d193-4cc9-b351-99906754a03b` (GBIF's primary taxonomy) and the
  frozen GBIF Backbone `d7dddbf4-2cf0-4f39-9b2a-bb099caae36c`.
- Response (documented): `usage{key,name,canonicalName,authorship,rank,status}`, `classification[{key,name,rank}]`,
  `diagnostics{matchType,confidence}`, `synonym`. The adapter validates this shape and fails closed on anything else.
- HTTP 429 is possible; GBIF asks clients to send a descriptive User-Agent. Both are handled.
- NOT verified against the live service: this environment has no access to api.gbif.org, so tests use responses in the
  documented format. Run one live lookup after deployment (GET /api/v1/taxa/external/gbif/match?name=...).
- Local records are never overwritten: lookups are read-only; linking stores an identifier in `taxa.external_refs`
  only after server-side re-verification, never replaces an existing link, and never edits name, status or hierarchy.

## Darwin Core
Sources: TDWG Darwin Core Text Guide (https://dwc.tdwg.org/text/) for term names, the Occurrence row type and the
meta.xml layout (core, id index, field index/term, ignoreHeaderLines).
- Export produces occurrence.csv + meta.xml + eml.xml (zip), or plain CSV.
- Records are mapped explicitly and validated (required: occurrenceID, basisOfRecord, scientificName; ISO eventDate).
- NOT verified: the archive has not been run through the GBIF Data Validator, and `eml.xml` is a minimal placeholder that
  the institution must complete (contacts, coverage, rights) before publishing anywhere.

## Not implemented (and why)
- Image-based identification: no model, no training data and no validated accuracy; a feature built only to look
  advanced is excluded by the project rules.
- Offline field collection: needs a conflict-resolution design agreed with the people who collect in the field first.
- Catalogue of Life / World Flora Online direct integrations: not investigated; GBIF's COL XR checklist covers the
  Catalogue of Life data for now.
