# API guide (the platform currently has no user interface)

All paths are under `/api/v1`. The complete list with required permissions is in `API-ROUTES.md` and `openapi.json`; role defaults are in `ROLE-PERMISSION-MATRIX.md`. Bodies are JSON; errors are `{ "error": { "code", "message", "details", "requestId" } }`. Unknown fields are rejected.

## Sign in
```bash
curl -s -c jar -X POST localhost:4000/api/v1/auth/login -H 'content-type: application/json' -d '{"email":"botanist@demo.example","password":"<SEED_DEMO_PASSWORD>"}'
# -> { "data": { "accessToken": "...", "expiresInSec": 900 } }  (refresh cookie set)
TOKEN=...   # send as: Authorization: Bearer $TOKEN
curl -s -b jar -X POST localhost:4000/api/v1/auth/refresh        # rotates the cookie, returns a new access token
```
Demo accounts (only if seeded): `<role>@demo.example` for director, botanist, researcher, technician, student, plus `botanist2@demo.example`.

## Register, label and identify a specimen
1. `POST /specimens` `{ herbariumId, commonName?, fieldNumber?, collection:{ eventDate, locality, region, latitude, longitude, collectors[] }, initialTaxonId? }` returns the record with its accession code (`HER-YYYY-NNNNNN`), active QR and barcode, plus `duplicateWarnings`.
2. `GET /specimens/{id}/label.pdf?scheme=both` prints a label; `POST /labels` prints many.
3. `POST /specimens/{id}/identifications` `{ taxonId, evidence? }` proposes; a different reviewer calls `POST /identifications/{id}/approve` or `/reject` (comment required). `GET /specimens/{id}/identifications` shows the full history.
4. `POST /specimens/{id}/transfer` `{ storageUnitId }` places or moves it; `GET /specimens/{id}/movements` shows where it has been.

## Scan
`GET /scan?value=<qr code, QR URL or accession number>` resolves for signed-in users. Anonymous visitors use `GET /public/specimens/{code}` (public records only).

## Lend a specimen
Borrower `POST /loans` `{ specimenIds[], purpose }` -> reviewer `POST /loans/{id}/approve` (optional `dueOn`) -> technician `POST /loans/{id}/dispatch` -> `POST /loans/{id}/return` `{ items:[{ specimenId, condition, storageUnitId? }] }`.

## Research
`POST /research/projects`, invite with `POST /research/projects/{id}/members` `{ userId, role }`, invitee `POST .../invitation/accept`, link specimens `POST .../specimens`, record `POST /observations`, reviewers `POST /observations/{id}/review`.

## Find, map, report, export
- `GET /specimens?q=&familyId=&region=&identification=&sort=&page=&pageSize=`; saved/complex queries via `POST /search/run` (see `GET /search/fields`).
- `GET /gis/specimens?bbox=minLon,minLat,maxLon,maxLat&zoom=8`, `/gis/density`, `/gis/regions`, `/gis/compare-periods`, `/gis/distribution?taxonId=`.
- `GET /analytics/overview|taxonomy|collections|research`.
- `POST /reports` `{ type, format: "csv"|"pdf", herbariumId }`.
- `GET /exports/darwin-core?herbariumId=&scope=public|all&format=archive|csv|validate&license=CC-BY-4.0`.

Every response about coordinates follows the privacy rules described in `ARCHITECTURE.md`.
