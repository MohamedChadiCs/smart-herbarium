# Developer guide

## Layout
`shared/` Zod schemas, permission matrix (single source of truth). `backend/src/modules/<name>/` routes + service per feature; `backend/migrations/` SQL migrations (`-- Up Migration` / `-- Down Migration`); `backend/tests/`; `backend/scripts/` tooling; `docs/` documentation (parts are generated).

## Commands (from the repository root unless noted)
`npm run dev:api`, `npm run worker`, `npm run migrate`, `npm run seed`, `npm test`, `npm run typecheck`; in `backend`: `npm run build`, `docs:generate` (OpenAPI, permission matrix, route table), `docs:schema` (needs a migrated DATABASE_URL), `db:check`, `perf`.

## Adding a feature (checklist)
1. Migration with constraints first: foreign keys, unique/partial-unique indexes, checks. Put invariants in the database when a bug must not be able to break them.
2. Permissions: add to `shared/src/permissions.ts` and the role matrix (the seed re-synchronises roles).
3. Validation schema in `shared/src` with `.strict()` and length limits.
4. Service: transaction, lock rows you will change (unit before specimen, to keep lock order), call `recordAudit(trx, ...)` for important changes, `notify(...)` for people who must know.
5. Route: `authenticate`, then `requirePermission(...)`. If a route truly needs no permission, add it to `AUTHENTICATED_WITHOUT_PERMISSION` with a reason (reviewed).
6. Coordinates or personal data: go through `coordinatesFor` / the GIS projection; never spread a database row into a public response.
7. Tests: real database, include the negative cases (403, 404 for hidden records, conflicts, concurrency). Use a fresh herbarium per test file so repeated runs stay deterministic.
8. Regenerate docs (`docs:generate`, `docs:schema`) and run `db:check`.

## Conventions
camelCase JSON, snake_case SQL, UUID primary keys, `{ data, meta }` responses, pagination `page`/`pageSize` (max 100), PATCH with an optimistic `version`, state changes as explicit action endpoints, archive instead of delete.
