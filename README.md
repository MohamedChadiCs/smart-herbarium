# Smart Herbarium

Start with `docs/README.md`. Key facts: 121 integration tests, 22 database integrity checks (`npm run db:check`), generated API/permission/schema docs, backup and restore scripts, and an honest list of limits in `docs/KNOWN-LIMITATIONS.md`.

Botanical collection management and research platform. **Status: backend complete through Phase 7 (hardening, performance review, documentation); the React frontend is not built.** See `docs-integrations.md` for what was verified about external services and what was not.

## What exists now
- Monorepo: `shared/` (Zod schemas, permission matrix), `backend/` (Express 5, TypeScript, Kysely, PostgreSQL + PostGIS).
- Foundation migration: institutions, herbaria, users, roles, permissions, sessions, audit log (append-only via triggers), settings.
- Authentication: login, refresh-token rotation with reuse detection, logout, `/auth/me`, lockout after repeated failures, rate limiting.
- RBAC enforced on the backend per request (roles re-read from the database; the JWT carries identity only).
- Users (list, create, update, disable, assign roles), roles list, institutions, herbaria, audit-log read API.
- Phase 2 backend: hierarchical taxonomy with synonyms; specimens (sectioned data, collection events with PostGIS points, collectors); accession numbers `HER-YYYY-NNNNNN` from a locked per-(prefix, year) sequence; identification proposals reviewed by a different expert, with immutable history enforced by database triggers; opaque QR codes + Code 128 barcodes, scan resolution, PDF labels (single and batch); photo/attachment upload validated by file content; server-side search/filter/sort/pagination; optimistic locking; archive/restore (no delete); CSV export; anonymous public projection with coordinate protection.
- Phase 3 backend: configurable storage hierarchy (default Room > Cabinet > Shelf > Box) with capacity limits; single/bulk/missing/found transfers with full movement history, unlocated report and inventory summary; loan workflow (request, review, approve/reject, dispatch, partial/full return, cancel) with database-enforced no-double-loan, configurable limits (`loan.max_days`, `loan.max_items` in `system_settings`), derived overdue status; conservation records and rule-based alerts (no sensor/environmental monitoring is claimed); in-app notifications with preferences and de-duplicated scheduled checks (`npm run worker`, advisory-locked so only one runs).
- Phase 4 backend: research projects (status lifecycle, archive/restore read-only, optimistic locking), membership (owner, lead, contributor, viewer; invitations, join requests, approval), associated specimens (association never widens specimen access), milestones with progress, notes, project documents with per-document access level, publications with DOI validation, contribution history, and dataset export for leads. Scientific observations with configurable categories, review (never self-review), comments, versioned edits with append-only history, and attachments. Project data is private to members: administrators manage membership and archiving but cannot read documents or observations.
- Phase 5 backend: PostGIS map API (bbox, radius, taxon/family/genus/date/region filters, server-side clustering, density grid, species richness by region and cell, period comparison, sampling coverage, distribution with observed / known / modelled layers kept separate, the last two reported as unavailable until real sources exist); analytics (administrative and scientific indicators, research activity) with explicit empty states; reports (7 types, CSV and PDF) with auditing. All map points and aggregates come from one SQL projection that applies the coordinate policy, so restricted or generalised locations cannot be recovered through clusters, density, radius search or exports. Maps and statistics cover active specimens only.
- Phase 6 backend (selected): duplicate warnings for human review (collector+number, same day/place, proximity; persisted human decisions; nothing merged or deleted); advanced query builder (whitelisted fields/operators, nested AND/OR, saved and shared searches that always run with the runner's access, CSV export); Darwin Core export (mapping + validation, public vs full scope, zip archive with meta.xml); read-only GBIF v2 name matching with attribution, retries, timeouts and fail-closed validation, plus guarded identifier linking.
- 104 integration tests against real PostgreSQL/PostGIS (auth, RBAC, taxonomy, specimen lifecycle, identification workflow, QR/public access, files, export).

## Not built yet
- React frontend (all screens, including QR scanner UI and label printing UI), OpenAPI generation, password reset (needs SMTP decision), notifications (Phase 3).
- Demo data: with `SEED_DEMO_PASSWORD` set, `npm run seed` also loads 32 labelled demonstration specimens (18 species, one synonym, mixed identification states, 2 restricted-coordinate, 11 public). Demo data also includes a research project with members, milestones, a publication record and observations in each review state, plus a shelving hierarchy, loans in each state (one overdue) and conservation records. Remaining gaps (Phase 2-5): Excel report export, saved/scheduled reports, map tile or boundary layers (GIS API returns points and aggregates only), performance benchmarking at scale, image thumbnails, scan-to-verify inventory sessions, loan policy settings UI, e-mail notifications, institution-specific loan policy beyond two limits, file removal/versioning, duplicate detection (Phase 6), current storage location (Phase 3).
- Known policy choices to confirm: no self-approval of identifications; public sees coordinates generalised to 0.1 degree; institutional visibility is treated like private until institution scoping is added.

## Run locally
Requires Node 20+ and PostgreSQL 16 with PostGIS.
```bash
cp .env.example .env          # edit every CHANGE value
npm install
createdb herbarium && psql herbarium -c "create extension postgis"   # or: docker compose up db
npm run migrate
npm run seed                  # reference data + demo institution + admin from SEED_ADMIN_*
npm run dev:api               # http://localhost:4000/api/v1/health
```
## Tests
```bash
createdb herbarium_test && psql herbarium_test -c "create extension postgis"
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/herbarium_test npm test
```
## Docker
`docker compose up --build db api` after filling `.env`. Then: `docker compose run --rm api node dist/database/migrate.js` and `docker compose run --rm api node dist/database/seed.js`.
Docker files are written but NOT yet tested in this environment.

## Security notes
No secrets are committed. Demo users exist only when `SEED_DEMO_PASSWORD` is set and are labelled demonstration data. Production requires `COOKIE_SECURE=true` and HTTPS.
