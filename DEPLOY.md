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
| `NODE_ENV` | set to `production` by the image | Enables fail-fast, secure cookies, `TRUST_PROXY=1` |
| `PORT` | `4000` | |
| `TRUST_PROXY` | `1` in prod | Number of proxy hops (ALB = 1). Never a bare "trust all" — IP rate limits depend on it. |
| `COOKIE_SECURE` | `true` in prod | Set explicitly only for TLS-terminated non-prod envs |
| `SESSION_TTL_SECONDS` | 14 days | |
| `EMAIL_VERIFY_TTL_SECONDS` / `PASSWORD_RESET_TTL_SECONDS` / `WEBAUTHN_CHALLENGE_TTL_SECONDS` | 24 h / 1 h / 5 m | |
| `ALLOWED_SIGNUP_COUNTRIES` | `US` | Comma-separated ISO codes |
| `PROVIDER_TIMEOUT_MS` | 10000 | Outbound provider HTTP timeout (HIBP, LeakCheck, EmailRep, Shodan, email, snapshot) |
| `CSRF_TRUSTED_ORIGINS` | — | Extra web origins allowed to make non-GET requests (comma-separated; `WEB_BASE_URL` is always trusted) |
| `CSRF_REQUIRE_ORIGIN` | `true` in prod | Refuse cookie-bearing non-GET requests with neither Origin nor Referer |
| `JOBS_MODE` / `REDIS_URL` | `inline` | See Redis above |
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
| `STRIPE_SECRET_KEY` | leave unset | Billing is a stub — see Launch blockers |
| `REMOVAL_AGENT_SUBMISSION_ENABLED` | `false` | Defaults off in production; see Launch blockers |
| `REMOVAL_AGENT_FROM` / `REMOVAL_REPLY_DOMAIN` | `.example` placeholders | Agent-removal sending identity + reply-alias domain |

(`SHOTS_API`/`SHOTS_WEB`/`SHOTS_DIR` are a local screenshot dev script only —
not deployment config.)

## Web environment variables

| Var | When | Notes |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | **Build-time** (`--build-arg`) | Inlined into the client bundle; also read at runtime by `next.config.js` for the CSP `connect-src`. Rebuild to change it; keep the runtime env identical to the build arg. |
| `PORT` | Runtime | Default 3000 |

## Database: migrations and seed

Migrations are committed under `packages/db/migrations` and applied with
drizzle's migrator. Run as a **release step** (CI job, one-off ECS task, or
Render pre-deploy command) — never at API container boot:

```bash
DATABASE_URL=postgres://... pnpm db:migrate                       # applies packages/db/migrations
DATABASE_URL=postgres://... pnpm --filter @twinid/db exec tsx src/seed/brokers.ts   # once per env, idempotent registry seed
```

(`pnpm db:generate` is a development step — it compiles the schema and writes
new migration SQL. CI runs it and fails if it produces a migration that is not
committed.)

## Release sequence

1. Provision Postgres (PG16 + pgvector available), create the `twinid` database and app role.
2. Put all fail-fast + required vars (secrets, real providers, S3) in the secret store; wire them to the services. A missing one stops the API at boot with a list of what to fix.
3. Run migrations + broker seed (above) against the new database.
4. Deploy `twinid-api`. LB target health check: **`/ready`** (probes the DB). The container's own HEALTHCHECK uses `/health` (liveness, no DB). With `JOBS_MODE=redis`, also deploy the worker (same image, `node dist/worker.js`).
5. Deploy `twinid-web` built with the real `NEXT_PUBLIC_API_URL`.
6. Manual smoke: register → verify email (real delivery) → MFA → identity → consent → scan → finding → action. (`pnpm --filter @twinid/api smoke` forces mock providers, so it runs in CI against a throwaway DB, not against production.)

Rolling deploys are safe: the API traps SIGTERM and drains in-flight requests.

## Launch blockers (deploy honesty — do not skip)

_As of 2026-11-25._

1. **Billing is a stub.** `POST /billing/checkout` upgrades the plan with no payment
   and `/billing/webhook` is an unauthenticated no-op. Build the Stripe adapter (with
   webhook signature verification) or hide paid plans before launch.
2. **Agent-removal submission must stay disabled until legal sign-off**
   (`REMOVAL_AGENT_SUBMISSION_ENABLED` defaults to off in production).
   `analysis/DECISION_auto_submission.md` lists the pre-production work
   (authorized-agent records, validated per-broker contacts, authenticated sending
   domain + inbound parse, legal review). Until then do not point
   `REMOVAL_AGENT_FROM`/`REMOVAL_REPLY_DOMAIN` at a real domain.
3. **Dependency advisories** (audit F19): `pnpm audit --prod` reported 3 critical /
   36 high on 2026-11-25. The CI audit job is report-only.
4. **Redis mode** has not been exercised against a live queue in automated tests —
   run a staging soak with `JOBS_MODE=redis` and the worker before relying on it.
5. **Audit-chain tail truncation** needs an external high-water-mark anchor (ops
   layer, not built).
