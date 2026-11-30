# Testing

`cd backend && npm test` needs a migrated PostgreSQL/PostGIS test database (`TEST_DATABASE_URL`, default `postgres://herb:herbpass@localhost:5432/herbarium_test`; create it and `CREATE EXTENSION postgis`). The suite migrates and seeds reference data itself. Tests run against the real database and real HTTP stack (supertest); nothing is mocked except GBIF responses.

| File | Focus |
|---|---|
| auth.test.ts | login, lockout, token rotation and reuse, logout, RBAC, user administration, audit immutability |
| phase2.test.ts | taxonomy, specimen lifecycle, concurrent accession numbers, identification workflow, QR and public access, labels, files, export |
| phase3.test.ts | storage and capacity races, loans end to end, conservation alerts, notifications, scheduled checks |
| phase4.test.ts | projects, membership, project privacy, documents, observations and review, exports |
| phase5.test.ts | GIS coordinate protection, aggregates, analytics, reports |
| phase6.test.ts | duplicates, query builder and injection, Darwin Core, GBIF client with documented-format mocks |
| routes.test.ts | every route is authenticated and permissioned; OpenAPI mirrors the route table |
| integrity.test.ts | database invariants hold across all test data; corruption is detected (rollback-safe) |
| security.test.ts | headers, CORS, error hygiene, forged tokens, path-parameter abuse |

121 tests; the full suite was run twice in a row after every change to prove it is repeatable on a database that already holds earlier data.

Other checks (not part of `npm test`): `npm run perf` (latency on 100k specimens, see PERFORMANCE.md), `npm run db:check`, `npm run typecheck`, `npm audit`.

## Not covered
No frontend tests, no browser end-to-end tests (Playwright), no load or concurrency soak tests, no tests against the live GBIF service, no Docker image tests, no accessibility tests. These need the frontend or an environment this project did not have.
