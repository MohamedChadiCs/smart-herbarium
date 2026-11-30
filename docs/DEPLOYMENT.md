# Installation, configuration and deployment

## Requirements
Node.js 20+ (22 tested), PostgreSQL 16 with PostGIS 3, a TLS reverse proxy for production. Docker files exist but have **not been run** (no Docker in the development sandbox): treat them as a starting point and test them.

## Local development
```bash
cp .env.example .env            # edit every CHANGE value; DATABASE_URL must match your database
npm install
createdb herbarium && psql herbarium -c "create extension postgis"
npm run migrate                 # applies backend/migrations
npm run seed                    # reference data, demo institution, admin from SEED_ADMIN_*; with SEED_DEMO_PASSWORD also demo users and data
npm run dev:api                 # http://localhost:4000/api/v1/health
npm run worker                  # scheduled checks (separate terminal)
```

## Environment variables
| Variable | Purpose | Notes |
|---|---|---|
| NODE_ENV, PORT, LOG_LEVEL | runtime | production requires COOKIE_SECURE=true |
| DATABASE_URL | PostgreSQL connection | |
| JWT_ACCESS_SECRET | signs access tokens | at least 32 random characters; the process refuses to start otherwise |
| ACCESS_TOKEN_TTL_MIN, REFRESH_TOKEN_TTL_DAYS | token lifetimes | default 15 min / 7 days |
| LOCKOUT_MAX_ATTEMPTS, LOCKOUT_MINUTES | login lockout | default 5 / 15 |
| CORS_ORIGINS | allowed browser origins, comma separated | |
| COOKIE_SECURE, TRUST_PROXY | HTTPS and proxy awareness | true in production behind a proxy |
| RATE_LIMIT_ENABLED | request limits | keep true |
| STORAGE_DIR, MAX_UPLOAD_MB | uploaded files | back up STORAGE_DIR |
| PUBLIC_BASE_URL | base of QR links (`/s/{code}`) | the public address of the web client |
| GBIF_BASE_URL, EXTERNAL_TIMEOUT_MS, EXTERNAL_SERVICES_ENABLED | external taxonomy lookups | set the last to false to disable |
| SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD, SEED_DEMO_PASSWORD, SEED_DEMO_SPECIMENS | seeding only | demo data is labelled and must not be loaded in production |

Business settings live in the `system_settings` table: `loan.max_days` (90), `loan.max_items` (10), `conservation.inspection_interval_days` (365).

## Docker Compose (untested)
`docker compose up --build` starts `db`, a one-shot `migrate`, `api` and `worker`. Seed once with `docker compose run --rm api node dist/database/seed.js`. The API listens on 127.0.0.1:4000: put nginx, Caddy or similar in front for TLS, for example:
```nginx
server { listen 443 ssl; server_name herbarium.example.org;
  location /api/ { proxy_pass http://127.0.0.1:4000; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $remote_addr; proxy_set_header X-Forwarded-Proto https; client_max_body_size 12m; } }
```

## Upgrades
1. Back up (below). 2. Deploy new code. 3. `node dist/database/migrate.js up` (or the compose `migrate` service). 4. Restart api and worker. 5. `npm run db:check`. Migrations have Down sections for development; do not rely on rolling back production data.

## Backup and restore
`backend/scripts/backup.sh` writes a custom-format database dump plus a storage archive with checksums; `restore.sh` restores into an empty database and storage folder and verifies checksums. Both were exercised end to end in the sandbox. After a restore run `npm run db:check -- --files`. Schedule backups (cron) and copy them off the server; test a restore regularly.

## Operations
- Health: `GET /api/v1/health` (200 when the database answers).
- Integrity: `npm run db:check` (22 invariants; `--files` also compares stored files with the database).
- Logs are JSON on stdout with request ids and redaction of credentials.
