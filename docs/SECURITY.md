# Security review

Scope: the backend as built. Reviewed by code inspection, automated tests, a dependency audit, and manual checks in a sandbox. **No independent penetration test has been done.**

## Verified by automated tests
- Every non-public route requires authentication and a named permission (allow-list of 9 reviewed exceptions).
- Forged, unsigned (alg none), expired, wrong-issuer and session-less tokens are rejected; tokens are accepted only in the Authorization header.
- Refresh-token rotation, reuse detection, logout and disabling a user revoke sessions immediately.
- Account lockout; generic login errors; role escalation and mass assignment blocked (strict schemas).
- Security headers (helmet), no `X-Powered-By`, CORS limited to configured origins, 1 MB body limit, no stack or SQL in error bodies.
- Path parameters and the query builder resist injection (parameterised SQL, field/operator whitelists).
- Upload validation by content, macro-enabled Office files and executables rejected, safe download headers.
- Public endpoints return projections only; restricted coordinates stay hidden through every aggregate.
- No password hashes, token hashes or secrets in any response checked.

## Verified manually
- Rate limiting with limits enabled: the login limiter answers 429 from the 21st attempt in 15 minutes; the public endpoint from the 61st request in a minute.
- Backup and restore into a fresh database: identical row counts, integrity checks clean, audit immutability preserved.

## Dependency audit (`npm audit --omit=dev`)
- A high-severity zod issue (memory exhaustion on oversized collections) was fixed by upgrading to zod 4.6.7; all tests pass on it.
- Three moderate findings remain, all transitive dependencies (glob/minimatch ReDoS) of `node-pg-migrate`. They are not in the request path: the tool only runs at deploy time against the project's own migration folder. The suggested fix is a major downgrade; re-check periodically.

## Residual risks and things not done
- No two-factor authentication, no password-reset flow (needs SMTP), no e-mail verification.
- Cookie authentication for refresh relies on SameSite=Strict plus an Origin check; there is no separate CSRF token.
- No antivirus scanning of uploads (extension point only); no image re-encoding.
- No server-side session listing or "log out everywhere" endpoint.
- Secrets come from environment variables; rotating `JWT_ACCESS_SECRET` logs everyone out.
- Personal data: collector names are exported in Darwin Core files; review against your institution's privacy rules and applicable law.
- HTTPS is assumed to be terminated by a reverse proxy; set `COOKIE_SECURE=true` (enforced in production) and `TRUST_PROXY=true` behind it.

## Before going live
Change every `CHANGE_` value in `.env`, set production flags, put a TLS proxy in front, restrict database access to the API hosts, schedule `backend/scripts/backup.sh`, and run `npm run db:check`.
