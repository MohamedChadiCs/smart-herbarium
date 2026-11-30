# Architecture

Modular monolith: one API process, one worker process, one PostgreSQL/PostGIS database, one file-storage service. No microservices.

```mermaid
flowchart LR
  B[Browser client - not built yet] -->|HTTPS| P[Reverse proxy: TLS]
  P --> A[Express API /api/v1]
  A --> D[(PostgreSQL + PostGIS)]
  A --> S[Storage service: local disk, S3 interface ready]
  W[Worker: scheduled checks] --> D
  A -.->|read-only, rate limited| G[GBIF species match v2]
```

## Layering (per module under backend/src/modules)
routes (HTTP + permission) -> services (business rules, transactions, audit, notifications) -> SQL via Kysely. Validation schemas live in `shared/src` (Zod) so a future frontend reuses them. Cross-cutting: `middleware/` (auth, permission, rate limit, errors), `utils/` (security, CSV, pagination), `services/` (storage, external), `jobs/`.

## Authentication
Argon2id passwords. Access token: JWT HS256, 15 minutes, identity only (user id + session family id). Refresh token: random, 7 days, httpOnly SameSite=Strict cookie, stored hashed, rotated on every use; reusing an old token revokes the whole login family. Roles and permissions are re-read from the database on every request, so disabling a user or changing a role is immediate. Lockout after repeated failures plus IP rate limits.

## Authorization (three layers, all server-side)
1. Permission (`resource:action`, from `shared/src/permissions.ts`).
2. Scope: herbarium access, project membership and role, ownership.
3. Record visibility (private / institutional / public; institutional currently behaves like private).
Hidden records answer 404, not 403. A test enumerates every route and fails if one lacks authentication or a permission (`tests/routes.test.ts`).

## Data integrity
Foreign keys everywhere (mostly ON DELETE RESTRICT); partial unique indexes for "one current location", "one active loan per specimen", "one current identification", "one owner per project"; triggers make identifications, audit logs and observation revisions append-only; transactions with row locks for transfers, loans and approvals. `npm run db:check` verifies 22 further invariants.

## QR and barcodes
QR = `{PUBLIC_BASE_URL}/s/{code}`, code = 80 random bits (16 base32 chars), unrelated to the accession number, revocable. Code 128 encodes the accession number. The public endpoint returns a hand-built projection (never a raw row); unknown, revoked, private and archived codes are indistinguishable.

## Coordinates
One policy (`specimens.policy.coordinatesFor`, mirrored in the GIS SQL projection): staff exact; members exact unless restricted; others generalised to 0.1 degree; restricted never shown. Maps, clusters, density, radius search and exports all use it.

## Files
`StorageProvider` interface, local driver now. Content-sniffed types only, server-generated keys, authorised streaming, non-image downloads forced as attachments.

## Deviations from the original plan (deliberate)
- Storage hierarchy is a configurable tree (`storage_units` + `storage_unit_types`), not four fixed tables.
- One `files` table with link tables; one `specimen_codes` table for QR and barcodes.
- Scheduled checks use a plain loop with a PostgreSQL advisory lock instead of a job queue.
- Kysely with SQL migrations instead of an ORM (PostGIS support).
- OpenAPI is a generated route inventory (paths, auth, permissions), not full body schemas.

## Diagrams
See `WORKFLOWS.md` and the generated `DATABASE-SCHEMA.md`.
