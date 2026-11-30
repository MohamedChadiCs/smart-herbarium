# Known limitations and future work

**Product**
- No user interface yet; the API is complete enough to build one. Language and RTL requirements are undecided.
- No password reset, self-registration, e-mail delivery, 2FA.
- No settings API; business settings are edited in `system_settings`.
- "Institutional" visibility behaves like "private" until institution-level scoping exists.
- Administrators without herbarium access see empty collection analytics by design.
- No thumbnails, file removal/versioning, image annotation, bulk import, owner transfer, scan-to-verify inventory.

**Science and data**
- Taxonomy is whatever the institution enters; GBIF matching is advisory, not synchronisation. Identifiers are not validated against the live service yet.
- Distribution layers other than observed collection locations do not exist and are reported as unavailable.
- Collector names appear in all Darwin Core exports; review privacy implications.
- Darwin Core archives and the EML stub are unvalidated by GBIF tooling; metadata must be completed before publication.
- Demonstration data is synthetic (real taxon names, invented specimens) and must never be loaded in production.

**Technical**
- Docker files and reverse-proxy examples are untested.
- Performance measured on one machine with synthetic data; whole-dataset aggregates take 0.3-0.8 s at 100,000 specimens (see PERFORMANCE.md). No concurrent load testing.
- Scheduled checks run hourly in a single worker; no retry queue.
- Local disk storage only (interface ready for S3-compatible storage).
- OpenAPI contains routes, authentication and permissions but no body schemas.
- Three moderate advisories remain in a deploy-time tool's transitive dependencies (see SECURITY.md).
- Time zones: dates are UTC days; database `current_date` uses the server time zone (keep both on UTC).
