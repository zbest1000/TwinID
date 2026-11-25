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
| Redis | Managed Redis 7 (ElastiCache / Render Redis). Required only when `JOBS_MODE=redis`: the API enqueues to BullMQ and the worker (`apps/api/src/worker.ts`) consumes the queues and schedules the recurring sweeps. With the default `JOBS_MODE=inline` the API runs jobs and sweeps in-process and Redis is unused. |
| Object storage | S3 (screenshots + evidence; server-side encryption). Not yet wired — MinIO in local compose is a placeholder for later milestones. |
| Search index | OpenSearch — later milestone; not required to run M1. |
| Email | Transactional ESP (Postmark/SES). **No real adapter exists yet** — see Launch blockers. |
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
2026-08. Source of truth: `apps/api/src/config.ts`.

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
| `PROVIDER_TIMEOUT_MS` | provider default | Outbound provider HTTP timeout (HIBP) |

### Providers and integrations

| Var | Default | Notes |
|---|---|---|
| `SEARCH_PROVIDER` / `SCREENSHOT_PROVIDER` / `EMAIL_PROVIDER` / `BREACH_PROVIDER` | `mock` | Naming an **unimplemented** non-mock provider fail-fasts in prod (F09). But see Launch blockers: `mock` itself is currently allowed in prod. |
| `EMAIL_FROM` | `alerts@twinid.example` | |
| `HIBP_API_KEY` / `HIBP_USER_AGENT` | — | `BREACH_PROVIDER=hibp` without a key fail-fasts in prod |
| `SHODAN_API_KEY` | — | Unset → no-op infrastructure provider |
| `STRIPE_SECRET_KEY` | — | Billing module |
| `REMOVAL_AGENT_FROM` / `REMOVAL_REPLY_DOMAIN` | `.example` placeholders | Agent-removal sending identity + reply-alias domain — see Launch blockers before setting real values |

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
new migration SQL; CI runs it to catch schema/migration drift.)

## Release sequence

1. Provision Postgres (PG16 + pgvector available), create the `twinid` database and app role.
2. Put all fail-fast + required vars in the secret store; wire them to the services.
3. Run migrations + broker seed (above) against the new database.
4. Deploy `twinid-api`. LB target health check: **`/ready`** (probes the DB). The container's own HEALTHCHECK uses `/health` (liveness, no DB).
5. Deploy `twinid-web` built with the real `NEXT_PUBLIC_API_URL`.
6. Smoke: register → verify → MFA → identity → consent (mirrors `pnpm --filter @twinid/api smoke`, which CI runs against a throwaway DB on every push).

Rolling deploys are safe: the API traps SIGTERM and drains in-flight requests.

## Launch blockers (deploy honesty — do not skip)

1. **Agent-removal submission MUST stay disabled until legal sign-off.**
   `analysis/DECISION_auto_submission.md` lists mandatory pre-production work
   (authorized-agent compliance records, validated per-broker contact map, real
   ESP with SPF/DKIM/DMARC + inbound parse, legal sign-off). Until then: do not
   point `REMOVAL_AGENT_FROM`/`REMOVAL_REPLY_DOMAIN` at a real sending domain,
   and leave `EMAIL_PROVIDER` unset/mock so no agent mail can leave.
2. **No real email adapter exists yet** (Postmark/SES are commented out in
   `providers/factory.ts`), and `EMAIL_PROVIDER=mock` is currently *permitted*
   in production — meaning verification and reset emails would silently go into
   an in-memory buffer. Implement a real adapter (and consider making prod
   reject `mock` email) before any real-user deployment.
3. Search/screenshot providers are mock-only today — discovery results in prod
   would be fabricated. Same treatment as email before exposing discovery.
4. Redis/BullMQ workers, OpenSearch, and S3 evidence storage are future
   milestones; provision them when the code that uses them lands.
