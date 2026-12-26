# Deploying TwinID

Closes audit F56 (no deploy story). Companion pieces: `.github/workflows/ci.yml`
(CI gates), `apps/api/Dockerfile`, `apps/web/Dockerfile`.

## Topology (build brief §4 — decided)

Docker containers on a managed platform — **AWS ECS/Fargate or Render** — in a
**single US region**. Kubernetes is explicitly out of scope for MVP.

| Component | Managed service |
|---|---|
| API (`apps/api`) | ECS Fargate service / Render web service — image from `apps/api/Dockerfile` |
| Web (`apps/web`) | ECS Fargate service / Render web service — image from `apps/web/Dockerfile` |
| Postgres | Managed Postgres 16 **with pgvector** (RDS PG16 supports it; `db:migrate` runs `CREATE EXTENSION vector` and `uuid-ossp`, which the default RDS master user may run) |
| Redis | Managed Redis 7 (ElastiCache / Render Redis). Required only when `JOBS_MODE=redis`: the API enqueues to BullMQ and a separate worker service (same image, command `node dist/worker.js`) consumes the queues and schedules the recurring sweeps. With the default `JOBS_MODE=inline` the API runs scans and sweeps in-process and Redis is unused — fine for a single API instance; sweeps are advisory-locked, but run more than one instance only with `JOBS_MODE=redis` (the boot-time stale-scan reap assumes a sole runner in inline mode). |
| Object storage | S3 (page snapshots, evidence uploads, résumé files; enable server-side encryption). **Required** — production refuses to start without `S3_ENDPOINT`. MinIO locally. |
| Search index | OpenSearch — not used by any code; do not provision. |
| Email | Postmark or Resend (HTTPS adapters in `providers/email-http.ts`). Required — production refuses the mock. Authenticate the sending domain (SPF/DKIM/DMARC). |
| Secrets | AWS Secrets Manager / Render env groups. Never env files baked into images (`.dockerignore` enforces this). |

## Building the images

Both Dockerfiles expect the **repo root** as build context (pnpm workspace):

```bash
# API — listens on :4000, runs `node dist/main.js` as non-root
docker build -f apps/api/Dockerfile -t twinid-api .

# Web — listens on :3000, runs `next start` as non-root.
# NEXT_PUBLIC_API_URL is BUILD-TIME: Next inlines it into the client bundle.
docker build -f apps/web/Dockerfile \
  --build-arg NEXT_PUBLIC_API_URL=https://api.<your-domain> \
  -t twinid-web .
```

Both images must stay on **Node ≥ 24**: `@twinid/db` and `@twinid/shared` are
consumed as TypeScript source at runtime (Node type-stripping + pnpm's
outside-`node_modules` workspace symlinks). Do not downgrade the base image.

Run locally against real env:

```bash
docker run --rm -p 4000:4000 \
  -e DATABASE_URL=... -e FIELD_ENCRYPTION_KEY=... -e SESSION_SECRET=... \
  -e AUDIT_HMAC_KEY=... -e INBOUND_WEBHOOK_SECRET=... -e WEB_BASE_URL=... \
  twinid-api

docker run --rm -p 3000:3000 twinid-web
```

## API environment variables

Every `process.env` read in `apps/api/src` + `packages/db`, cross-checked
2026-11-25. Source of truth: `apps/api/src/config.ts`; `.env.example` documents every
variable including the tuning knobs not listed here.

**Dev note:** locally the API loads `apps/api/.env` (cwd-relative dotenv), *not*
a repo-root `.env`. In containers there is no `.env` — everything comes from the
environment.

### Fail-fast in production (`NODE_ENV=production`)

`config.ts` refuses to boot if any of these is unset — this is deliberate:

| Var | Purpose | Generate |
|---|---|---|
| `SESSION_SECRET` | Signs the session cookie | `openssl rand -base64 32` |
| `AUDIT_HMAC_KEY` | Keys the tamper-evident audit chain (never rotate casually — old rows verify against the key that wrote them) | `openssl rand -base64 32` |
| `INBOUND_WEBHOOK_SECRET` | Verifies `POST /webhooks/email/inbound` | `openssl rand -base64 32` |

### Required in practice (no boot-time check, but broken without them)

| Var | Purpose | Notes |
|---|---|---|
| `FIELD_ENCRYPTION_KEY` | AES-256-GCM key for `[ENC]` columns | Exactly 32 bytes base64 (`openssl rand -base64 32`). Missing/invalid → throws at first encrypted read/write. **Losing it loses the encrypted data.** |
| `DATABASE_URL` | Postgres DSN | Default points at `localhost:5433` (local compose) — always set in deploy. Also read by `db:migrate` and drizzle tooling. |
| `WEB_BASE_URL` | CORS allow-origin + verification/reset link base | Must be the real web origin, e.g. `https://app.<domain>` — wrong value breaks login from the browser. |
| `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGIN` / `WEBAUTHN_RP_NAME` | Passkeys | `RP_ID` = registrable domain (e.g. `twinid.app`), `ORIGIN` = full web origin. Defaults are localhost — passkeys break if unset in prod. |

### Operational knobs (safe defaults)

| Var | Default | Notes |
|---|---|---|
| `NODE_ENV` | set to `production` by the image | Enables fail-fast, secure cookies, `TRUST_PROXY=uniquelocal` |
| `PORT` | `4000` | |
| `TRUST_PROXY` | `uniquelocal` in prod | Which proxies to trust for the client IP: a comma-separated IP/CIDR list or a preset (`loopback`, `linklocal`, `uniquelocal`). The default assumes the load balancer is on a private network; if it is not, set this to its subnet, or every visitor shares one rate-limit bucket. A hop count or `true` stops the API at startup. |
| `COOKIE_SECURE` | `true` in prod | Set explicitly only for TLS-terminated non-prod envs |
| `SESSION_TTL_SECONDS` | 14 days | |
| `EMAIL_VERIFY_TTL_SECONDS` / `PASSWORD_RESET_TTL_SECONDS` / `WEBAUTHN_CHALLENGE_TTL_SECONDS` | 24 h / 1 h / 5 m | |
| `ALLOWED_SIGNUP_COUNTRIES` | `US` | Comma-separated ISO codes |
| `PROVIDER_TIMEOUT_MS` | 10000 | Outbound provider HTTP timeout (HIBP, LeakCheck, EmailRep, Shodan, email, snapshot) |
| `CSRF_TRUSTED_ORIGINS` | — | Extra web origins allowed to make non-GET requests (comma-separated; `WEB_BASE_URL` is always trusted) |
| `CSRF_REQUIRE_ORIGIN` | `true` in prod | Refuse cookie-bearing non-GET requests with neither Origin nor Referer |
| `JOBS_MODE` / `REDIS_URL` | `inline` | See Redis above |
| `DISCOVERY_MAX_BROKERS` | 0 (all scanned brokers, 36) | Cap on paid search calls per scan; keeps the highest priority |
| `DIRECTORY_SWEEP_MS` / `DIRECTORY_SWEEP_BATCH` | 1 h / 25 | Broker-directory monitor: tick and pages per tick |
| `DIRECTORY_CHECK_INTERVAL_DAYS` / `DIRECTORY_STALE_DAYS` | 7 / 90 | How often each opt-out page is checked; how long a verification stays fresh |
| `DIRECTORY_BROKEN_AFTER_FAILURES` / `DIRECTORY_HOST_DELAY_MS` / `DIRECTORY_CHECK_TIMEOUT_MS` | 3 / 5000 / 10000 | Real failures before "broken"; gap between requests to one host; per-page timeout |
| `DIRECTORY_ALERT_EMAIL` | unset | Staff address for one email per sweep that flags links; unset = admin badge only |
| `WORKBOOK_URL` | the live page | Reference page the admin re-import reads |
| `VERIFY_TIMEOUT_MS` / `VERIFY_MAX_BYTES` | 8000 / 2000000 | Verification re-check fetch caps |
| `REMOVAL_RESPONSE_WINDOW_DAYS` | 45 | Broker response window before a request shows overdue |
| `REMOVAL_STUCK_SUBMISSION_MINUTES` / `REMOVAL_REAP_SWEEP_MS` | 10 / 300000 | Stuck-submission reaper threshold and cadence |

### Providers and integrations

**Production refuses to start** (API and worker, at config load —
`providers/production-guard.ts`) if any provider resolves to `mock`, names an adapter
that does not exist, lacks its key, or if `S3_ENDPOINT` is unset. The error lists every
offending variable.

| Var | Production values | Notes |
|---|---|---|
| `SEARCH_PROVIDER` | `serpapi` (+`SERPAPI_KEY`) · `brave` (+`BRAVE_API_KEY`) · `duckduckgo` | Blank auto-selects by key |
| `BREACH_PROVIDER` | `hibp` (+`HIBP_API_KEY`) · `leakcheck` | Blank auto-selects `hibp` when keyed. Real sources also use the keyless HIBP catalogue |
| `PASTE_PROVIDER` | `hibp` (+`HIBP_API_KEY`) or unset | Unset/`mock` is a no-op (no findings), allowed |
| `EMAIL_PROVIDER` | `postmark` (+`POSTMARK_SERVER_TOKEN`, optional `POSTMARK_MESSAGE_STREAM`) · `resend` (+`RESEND_API_KEY`) | Blank auto-selects by key. `EMAIL_FROM` sets the sender |
| `ACCOUNT_PROVIDER` | `emailrep` (optional `EMAILREP_API_KEY`) · `holehe` (CLI on host) · `none` | |
| `SCREENSHOT_PROVIDER` | `html-snapshot` · `none` | |
| `S3_ENDPOINT` / `S3_BUCKET` / `S3_REGION` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | required | Bucket auto-created on first use |
| `HIBP_USER_AGENT` | — | Sent to HIBP |
| `SHODAN_API_KEY` | optional | Unset → no-op; staff-only OSINT route |
| `STRIPE_SECRET_KEY` | leave unset | Billing is a stub; paid plans are gated off (`/features`) — see Launch blockers |
| `REMOVAL_AGENT_SUBMISSION_ENABLED` | `false` | Defaults off in production (`/features` → `agentSubmission: false`); see Launch blockers |
| `FEATURES_SIMULATE_PRODUCTION` | unset | Dev-only preview of production's "Coming soon" states; ignored in production |
| `REMOVAL_AGENT_FROM` / `REMOVAL_REPLY_DOMAIN` | `.example` placeholders | Agent-removal sending identity + reply-alias domain |

(`SHOTS_API`/`SHOTS_WEB`/`SHOTS_DIR` are a local screenshot dev script only —
not deployment config.)

## Web environment variables

| Var | When | Notes |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | **Build-time** (`--build-arg`) | Inlined into the client bundle; also read at runtime by `next.config.js` for the CSP `connect-src`. Rebuild to change it; keep the runtime env identical to the build arg. |
| `NEXT_PUBLIC_SITE_URL` | Build-time | Absolute base for Open Graph / Twitter image URLs (`app/layout.tsx`). Set to the public web origin. |
| `PORT` | Runtime | Default 3000 |

## Database: migrations and seed

Migrations are committed under `packages/db/migrations` and applied with
drizzle's migrator. Run as a **release step** (CI job, one-off ECS task, or
Render pre-deploy command) — never at API container boot:

```bash
DATABASE_URL=postgres://... pnpm db:migrate                       # applies packages/db/migrations
DATABASE_URL=postgres://... pnpm --filter @twinid/db exec tsx src/seed/brokers.ts   # broker directory; idempotent, safe to run on every release
```

The seed is offline (curated list + committed workbook snapshot) and never overwrites what
staff edited or verified. To refresh from the live workbook use Admin → Broker directory, or
`src/seed/import-workbook-brokers.ts`. Migration 0012 keeps the curated brokers in scans and
takes companies loaded earlier from the California registry out of them (each scanned broker
is a paid search call); turn individual ones on in Admin. Migration 0013 drops
`contact_email` (moved to `contact_emails` by 0012), so do not run an older API against it.

**Outbound access**: the directory monitor and the removal re-check connect straight to
broker sites (any host, 443 and some 80) and do not use an HTTP proxy. Behind an egress
allowlist, unreachable hosts are recorded as "could not check", never as broken. The admin
re-import needs `inteltechniques.com`.

(`pnpm db:generate` is a development step — it compiles the schema and writes
new migration SQL. CI runs it and fails if it produces a migration that is not
committed.)

## Release sequence

1. Provision Postgres (PG16 + pgvector available), create the `twinid` database and app role.
2. Put all fail-fast + required vars (secrets, real providers, S3) in the secret store; wire them to the services. A missing one stops the API at boot with a list of what to fix.
3. Run migrations + broker directory seed (above) against the new database.
4. Deploy `twinid-api`. LB target health check: **`/ready`** (probes the DB). The container's own HEALTHCHECK uses `/health` (liveness, no DB). With `JOBS_MODE=redis`, also deploy the worker (same image, `node dist/worker.js`).
5. Deploy `twinid-web` built with the real `NEXT_PUBLIC_API_URL`.
6. Manual smoke: register → verify email (real delivery) → MFA → identity → consent → scan → finding → action. (`pnpm --filter @twinid/api smoke` forces mock providers, so it runs in CI against a throwaway DB, not against production.)

Rolling deploys are safe: the API traps SIGTERM and drains in-flight requests.

## Launch blockers (deploy honesty — do not skip)

_As of 2026-11-26._ The owner's decision: launch with what is genuinely ready and show
the rest as "Coming soon". `GET /features` (public, `modules/features`,
`shared/features.ts`) reports what this deployment really has, derived from config; the
web reads it (`apps/web/lib/features.ts`) and the API enforces it (503
`feature_unavailable`). The step-by-step go-live list is `docs/LAUNCH_CHECKLIST.md`;
the legal review list is `docs/LEGAL_REVIEW.md`.

### Gated as "Coming soon" (no longer blocking — do not turn on without the work)

| Capability | Flag in `/features` | Production today | Turns on when |
|---|---|---|---|
| Paid plans (Pro, Concierge) | `billing.paidPlans` | **false**: billing is a stub with no Stripe adapter. `POST /billing/checkout`, `/billing/concierge`, `/billing/portal` and `/billing/webhook` refuse with 503 before touching anything, so a plan can never change without payment. The web shows Pro/Concierge as "Coming soon" with no prices. | A real gateway is built in `stripe-gateway.ts` (`simulated = false`, signed webhook with `STRIPE_WEBHOOK_SECRET`, plan flips only on `checkout.session.completed`). |
| Sending requests on the user's behalf | `agentSubmission` | **false** (`REMOVAL_AGENT_SUBMISSION_ENABLED` defaults off). `POST /removal/submit` refuses with 503; the web never calls it and says "For now, you send each request yourself; we prepare it and track the reply." | Legal sign-off and the work in `analysis/DECISION_auto_submission.md`, then `REMOVAL_AGENT_SUBMISSION_ENABLED=true` and real `REMOVAL_AGENT_FROM` / `REMOVAL_REPLY_DOMAIN`. Update the Terms (section 5) first. |
| Email account lookup | `accountLookup` | false when `ACCOUNT_PROVIDER=none`; `POST /discover/email-accounts` then refuses with 503 instead of reporting "no accounts". | `ACCOUNT_PROVIDER=emailrep` (or `holehe`). |
| Phone lookup | `phoneLookup` | follows the search provider (always real in production, so on). | — |
| SSN exposure matching | `ssnMatching` (always false) | not built; shown as "Coming soon" on Protection plans. TwinID flags breaches that reported government ID numbers. | Built, reviewed, without storing the number. |
| Outside the US / non-US numbers | `regions`, `internationalNumbers` (false) | US only. | `ALLOWED_SIGNUP_COUNTRIES` plus matching/legal work. |
| Property and business records | (no flag) | Working, labelled **Beta**: removal links for those sources are not verified and the flows have only been exercised with example data. | Verify each registry source's removal metadata with real searches. |

### Still blocking (a "Coming soon" label cannot fix these)

1. ~~Dependency advisories~~ — **resolved 2026-11-26.** `pnpm audit --prod` reports no
   known vulnerabilities (zod upgraded to 4.x; see `docs/DEPENDENCY_NOTES.md`), and the CI
   audit job now fails the build on high or critical advisories in production dependencies.
2. ~~Account purge leaves stored files behind~~ — **resolved 2026-11-26.** The purge
   enumerates every stored key of the account (`identity_documents.file_url`,
   `evidence.storage_url`), deletes each object (idempotent), and only then deletes the
   rows; a storage failure defers that account to the next run with its rows intact.
   Résumé delete removes the object first too. Still to do: exercise it against the real
   bucket (§3 of the launch checklist) — the IAM policy must allow `s3:DeleteObject`.
3. ~~Account export is partial~~ — **resolved 2026-11-26.** `GET /account/export` returns
   one document (`exportVersion`, `generatedAt`, `sections`, `meta`) covering every table
   that holds the user's data or activity; stored files are fetched through
   `GET /evidence/:id/file` and `GET /identities/documents/:id/file`.
4. **Legal review** of `/privacy`, `/terms`, `/security` and every placeholder in
   `docs/LEGAL_REVIEW.md` (legal entity, contact email, postal address, security contact,
   effective date, governing law). Signup now requires an 18+ attestation (resolved
   2026-11-26). **Reset every pre-launch database before go-live** (fresh migrate, no
   copied data): older security-log rows can hold phone last-four digits and authorized
   names, and cannot be edited without breaking the chain (`docs/LEGAL_REVIEW.md` §4).
5. **Real-provider verification pass** (`docs/LAUNCH_CHECKLIST.md` §3): CI and smoke run
   on mocks only; nothing automated has exercised the real search/breach/email/S3 path.
6. **Audit-chain tail truncation** needs an external high-water-mark anchor (ops layer,
   not built).
7. **Redis mode** has not been exercised against a live queue — run one API instance
   with `JOBS_MODE=inline` at launch, or soak `JOBS_MODE=redis` + worker in staging first.
