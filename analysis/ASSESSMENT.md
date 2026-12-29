# TwinID — Modernization Assessment

> **Status as of 2026-11-25:** historical (June) assessment. For the current state see
> `README.md`, `BUILD_PLAN.md` ("Since then") and `SECURITY.md`.

> **Scope note.** The command targets `legacy/`, but no `legacy/` directory exists. The only
> system present is the **active TwinID codebase** (`twinid-scaffold/twinid-scaffold/`), so this
> assessment was run against it. TwinID is *not* a legacy system — it is a freshly-built,
> type-checked TypeScript monorepo. The framing below therefore reads as a **pre-production
> hardening review** rather than a legacy-rescue plan, but follows the requested structure.
>
> Assessment date: 2026-06-08 · Tooling: `scc`/`cloc`/`lizard` were **not installed**, so LOC came
> from a `Get-ChildItem`+line-count fallback (PowerShell) and COCOMO-II was computed by hand
> (formula shown). Three analysis agents (2× structural/debt, 1× security) ran in parallel.

---

## Executive Summary

TwinID is a **~11.2k-SLOC TypeScript pnpm monorepo** (Fastify API + Next.js App Router web +
Drizzle/Postgres) implementing a privacy "digital-presence control center" across all four
milestones of its build brief: auth/identity/consent, a consent-gated discovery + confidence/risk
matching engine, action/evidence/verification workflows, and monitoring/reporting/billing/admin/
labeling. The architecture is **clean and modern** — layered modules, a tamper-evident hash-chained
audit log, AES-256-GCM field encryption, argon2id, parameterized queries, ownership checks on every
record, and zod validation at the boundary; the security agent found **no SQL injection, no IDOR,
and no broken RBAC**. Risk is concentrated in three places: a **synchronous discovery pipeline** that
will not survive real external providers, a handful of **production-secret/secret-handling
fail-open defaults**, and **thin automated test breadth** (5 unit tests + 1 smoke script over 85
API files). **Headline recommendation: Refactor (targeted hardening) — not rearchitect or rewrite.**
The system is ~1–2 focused engineer-months from production-track, dominated by moving discovery to
the (already-scaffolded but unused) BullMQ queue and closing the secret/XSS/rate-limit gaps.

---

## System Inventory

**LOC (PowerShell fallback; excludes `node_modules`, `dist`, `.next`, generated `migrations/`):**

| Language | Files | Lines |
|---|---:|---:|
| TypeScript (`.ts`) | 96 | 7,409 |
| TypeScript JSX (`.tsx`) | 27 | 3,760 |
| **Code subtotal (ts+tsx)** | **123** | **11,169** |
| Markdown (docs) | 5 | 817 |
| JSON (config/manifests) | 13 | 237 |
| CSS | 1 | 49 |
| YAML (excl. lockfile) | 3 | ~85 |

*(`pnpm-lock.yaml`, ~2.9k lines, excluded as generated.)*

**Technology fingerprint (file evidence):**

| Concern | Technology | Evidence |
|---|---|---|
| Language / runtime | TypeScript (NodeNext, strict + `noUncheckedIndexedAccess`), Node ≥20 | `tsconfig.base.json`, root `package.json` engines |
| API framework | Fastify 4 (+ helmet, cors, cookie, rate-limit) | `apps/api/src/main.ts`, `apps/api/package.json` |
| Web framework | Next.js 14 App Router + React 18 + Tailwind | `apps/web/`, `apps/web/tailwind.config.ts` |
| ORM / DB | Drizzle ORM 0.36 + Postgres 16 (pgvector image) | `packages/db/src/schema/*`, `infra/docker-compose.yml` |
| Auth | argon2id, DB-backed sessions, RFC-6238 TOTP (in-house), WebAuthn (`@simplewebauthn/server` 13) | `apps/api/src/shared/auth/*`, `modules/auth/passkey.service.ts` |
| Build / workspace | pnpm workspaces; `tsc` typecheck; vitest | root `package.json`, `pnpm-workspace.yaml` |
| Data stores | Postgres (full §6 schema), Drizzle migrations, broker seed | `packages/db/src/schema/`, `migrations/`, `seed/brokers.ts` |
| Integration points | Provider interfaces: search / screenshot / breach / email — **mock-only by default** | `apps/api/src/shared/providers/{interfaces,factory,mock}.ts` |
| Queue (intended) | BullMQ + ioredis — **scaffolded, unused** | `packages/jobs/src/index.ts` |
| Tests | vitest unit (matching, audit-chain, totp, guardrails, confidence) + `smoke.ts` | `apps/api/src/**/*.test.ts`, `packages/shared/src/confidence.test.ts` |

---

## Architecture-at-a-Glance

14 domains (5–12 functional + shared/data umbrellas). Full dependency diagram in
`analysis/ARCHITECTURE.mmd`.

| Domain | Purpose | Key files | Depends on |
|---|---|---|---|
| Shared Infra (API) | Error envelope, validation, audit chain, analytics, session/TOTP, field crypto, authz, guardrails, provider abstraction | `apps/api/src/shared/**`, `main.ts`, `config.ts` | `@twinid/shared`, DB |
| Auth & Account | Register/login/verify/reset, MFA, passkeys, sessions, data export | `apps/api/src/modules/{auth,account}/**` | Infra, Identity, Consent, Discovery, Exposure |
| Identity | Self-identity + signals; resume/text import | `apps/api/src/modules/identity/**` | Infra, DB |
| Consent | Per-category scan consent grants | `apps/api/src/modules/consent/**` | Infra, DB |
| Discovery & Matching | **Core engine**: query gen, normalize, scan, dedup/suppression, confidence+risk, review | `apps/api/src/modules/discovery/**` | Infra, `@twinid/shared`, Identity, Consent, Exposure |
| Exposure Scoring | 0–100 score + history | `apps/api/src/modules/exposure/exposure.service.ts` | Discovery repo, DB |
| Actions & Verification | Remediation playbooks, steps, evidence, removal verification | `apps/api/src/modules/{actions,verification}/**` | Infra, Identity, Discovery, Exposure |
| Monitoring & Alerts | Weekly rescan rules + alerts | `apps/api/src/modules/monitoring/**` | Infra, Discovery service |
| Reporting | Weekly digest + email | `apps/api/src/modules/reporting/**` | Infra, Identity, providers |
| Billing | Plan/concierge via Stripe gateway (stub) | `apps/api/src/modules/billing/**` | Infra, DB |
| Admin & Labeling | Break-glass admin + internal labeling/eval | `apps/api/src/modules/{admin,labeling}/**` | Infra (`requireRole`), Discovery data |
| Web (Next.js) | Auth screens + `/app` dashboard, typed API client | `apps/web/app/**`, `apps/web/lib/**`, `components/**` | API (HTTP) |
| Shared Lib | Envelope, confidence bands, composite risk, funnel events | `packages/shared/src/**` | — |
| Data / Jobs | Drizzle schema + migrations + seed; BullMQ scaffold | `packages/db/**`, `packages/jobs/**` | — |

**Dangling / unimplemented (cited):**
- `@twinid/jobs` is **fully orphaned** — only `JOB_TYPES` constants; nothing imports it (`packages/jobs/src/index.ts`).
- `graph_nodes` / `graph_edges` tables are **migrated but unused** (`packages/db/src/schema/graph_actions.ts:23-48`); the "connected findings" graph endpoint is computed from `finding_entities` instead.
- Provider factory **ignores config and always returns mocks** (`apps/api/src/shared/providers/factory.ts`); real SerpAPI/HIBP/Browserless/Postmark adapters are referenced only in comments.

---

## Production Runtime Profile

**No telemetry available.** There is no APM/observability MCP, no batch-job logs, and no runtime
export to overlay. The codebase scaffolds OpenTelemetry/Sentry env vars (`.env.example`) but they
are **not wired** (no tracer/meter init in `main.ts`). Consequently, per-domain p50/p95/p99 and
p99/p50 variance cannot be reported, and the highest operational-variance domain cannot be named
from telemetry.

**Static proxy (not telemetry):** the Discovery domain is the obvious latency/variance hotspot — it
runs N provider round-trips × DB writes **synchronously in the request thread** (see Debt #1). This
is a static-analysis opinion, not a measured one. **Recommendation:** wire OTel spans around
`runDiscovery`, provider calls, and DB writes before the first production load test.

---

## Technical Debt (Top 10, ranked by remediation value = impact ÷ effort)

| # | Finding | Evidence | Why it matters | Fix |
|---|---|---|---|---|
| 1 | **Discovery runs synchronously in the HTTP request** | `discovery.routes.ts:37`, `discovery.service.ts:114-201` | N provider round-trips + N inserts on the request thread; with real providers this exceeds HTTP timeouts, no retry/cancel/progress | Enqueue a `discovery` BullMQ job, return `202 + jobId`, report via `/discover/jobs` |
| 2 | **`SESSION_SECRET` silently defaults to `'dev-only-secret'`** | `main.ts:40` | Fails *open*: prod without the env ships a known cookie-signing secret → session forgery | Read via `config.ts` `str()` that throws in prod (mirror `field-encryption.ts`) |
| 3 | **BullMQ jobs package is dead scaffold** | `packages/jobs/src/index.ts` | Signals intended-but-unbuilt async arch; ships unused deps; blocks #1 | Implement a `discovery` worker as the first real job |
| 4 | **`as never` ORM casts defeat enum type safety** | `discovery.repo.ts:151,152,213,220`; `actions.repo.ts:9,96,126` | Launders `string` into enum columns → typos compile, fail at runtime on user routes | Type params with the schema enum union (`$inferInsert`), drop casts |
| 5 | **Test breadth thin & skewed to pure fns** | 5 `*.test.ts` / 85 API files; `scripts/smoke.ts` is a script not a test | Riskiest code (discovery orchestration, actions, billing, authz) has no automated coverage; refactors #1/#4 would be blind | Add integration tests (test DB) for `runDiscovery`, action lifecycle, authz |
| 6 | **Blocking, throwing analytics/audit writes in request path** | 53 in-request `await emitEvent/writeAudit`; `analytics.ts:20-25` no try/catch | A telemetry-table failure 500s an otherwise-successful business op; adds latency | Make `emitEvent` non-throwing (catch+log); keep audit awaited but see #7 |
| 7 | **All audit writes contend on one global advisory lock** | `audit-service.ts:17,27` (`AUDIT_LOCK_KEY` fixed) | Serializes every audit write process-wide; with #1 (one row per finding) becomes a throughput bottleneck | Partition the chain per-identity, or batch appends within a scan |
| 8 | **Duplicated identity-lookup boilerplate** | `getByUserId`→`notFound` in 9 sites (`discovery.routes.ts:46,95,102`, `actions.service.ts:17`, …) with 3 different messages | Inconsistent errors; a guaranteed missed spot when the authz rule changes | Extract `requireIdentity(userId)` helper |
| 9 | **God component `identity/page.tsx` (591 LOC)** | `apps/web/app/app/identity/page.tsx` (admin 446) | Six editable sub-resources in one file; hard to test/review; state-leak risk | Split each sub-section + a shared CRUD list primitive |
| 10 | **Field key derived on every call** | `field-encryption.ts:28,40` per row at `identity.repo.ts:82,114…` | Redundant base64 decode on a hot path (correctness fine) | Memoize the decoded key Buffer at module load |

---

## Security Findings (CWE-tagged)

> Verified sound (no finding): SQL injection (all Drizzle `sql` uses bound params/column refs),
> IDOR/access control (every record scoped to caller's identity; `:id` cannot reach others'
> data), RBAC (`requireRole` uniform; smoke asserts owner→403), crypto (AES-256-GCM, random IV,
> auth tag verified, key length enforced, placeholder refused; tokens stored as SHA-256 hashes;
> argon2id; `timingSafeEqual` TOTP), append-only break-glass with required justification + user
> notification, zod at every mutating boundary, anti-enumeration auth.

| CWE | Title | Severity | File:line | Why | Fix |
|---|---|---|---|---|---|
| CWE-79 | Unescaped `sourceUrl` in weekly-digest email HTML | **High** | `reporting.service.ts:123` | `href="${r.sourceUrl}"` unescaped; URL originates from untrusted providers (`discovery.service.ts:256` stores `args.url` verbatim, never scheme-validated) → HTML/JS or `javascript:`/`data:` link in the email | Escape the attribute **and** allow-list `http(s)`; best: validate scheme at ingest before `insertFinding` |
| CWE-798 / CWE-321 | Hard-coded `FIELD_ENCRYPTION_KEY` + `SESSION_SECRET` in `apps/api/.env` | **High** (dev-only acceptable; must-fix pre-prod) | `apps/api/.env:7,11` | A real 32-byte key that decrypts all `[ENC]` PII (DOB, phone, TOTP secret) lives on disk and is reused by the demo seed. `.env` is gitignored + labeled dev-only, but the value is now known | Prod must source secrets from a managed store (code comments say so); treat the dev key as compromised; add rotation/versioning |
| CWE-307 | No brute-force rate limit on login / MFA / reset | **Med-High** | `auth.routes.ts:36,69,89` | Only the global 100/min/IP applies; `/discover/start` proves per-route limits exist but weren't applied to auth → password spraying + online TOTP guessing + reset email-bombing | Add `rateLimit { max: 5, timeWindow: '1m' }` (keyed by email+IP) to login, mfa/verify, passkey/authenticate, reset/request; consider lockout |
| CWE-352 | Cookie `sameSite=lax` + credentialed CORS, no CSRF token | **Med** | `authz/plugin.ts:64`, `main.ts:39` | `lax` blocks classic form-CSRF, but state-changing `PATCH/DELETE` trust the cookie alone; no defense-in-depth token | Pre-prod: double-submit token or required custom header; CORS origin is already a single allow-listed value (good) |
| CWE-307 / CWE-863 | TOTP replayable for ~90s (no single-use) | Low-Med | `totp.ts:87-109`, `auth.service.ts:123` | ±1 step window, no consumed-code tracking → captured code replayable; widens guessing window with the missing rate limit | Mostly fixed by the login rate limit; optionally track last-used counter |
| CWE-1004 / CWE-614 | Cookie `Secure` gated only on `NODE_ENV==='production'` | Low | `config.ts:28` | A non-`production` env exposed over HTTP transmits the session cookie in cleartext | Gate on an explicit `COOKIE_SECURE`/TLS flag, or ensure all internet-facing envs set `NODE_ENV=production` |
| CWE-209 / CWE-532 | Mock email provider logs recipient + subject | Low (dev-only) | `providers/mock.ts:75` | Mock is the default; if `EMAIL_PROVIDER` unset in a deployed env, recipient emails leak to logs | Fail fast if `EMAIL_PROVIDER==='mock'` && `isProd` |

---

## Documentation Gaps (Top 5)

The repo docs (`README.md`, `BUILD_PLAN.md`, the brief) claim M1–M4 complete — accurate — but a new
engineer would be misled by these undocumented divergences between what the code *says* and *does*:

1. **Discovery is synchronous, not queued.** §11 of the brief and the `@twinid/jobs` package imply
   BullMQ; in reality scans run inline in the request. The jobs package is empty.
2. **`graph_nodes`/`graph_edges` are unused.** The "Twin Map"/identity-graph tables exist and are
   migrated, but the graph endpoint is computed from `finding_entities`. No doc explains this.
3. **Providers are mock-only.** `factory.ts` always returns mocks regardless of `SEARCH_PROVIDER`/
   `HIBP_API_KEY`/etc.; real adapters are TODO comments. A new eng will wonder why real keys do nothing.
4. **Verification is *simulated* in mock mode.** `verification.service.ts` returns a deterministic
   result tied to workflow state (you acted → "verified removed"), not a real fetch — non-obvious when
   debugging "why did it say removed?".
5. **Security-relevant dev defaults.** The fixed `FIELD_ENCRYPTION_KEY` and `SESSION_SECRET` fallback
   are not surfaced in the README's setup/security notes; an engineer could copy them forward.

---

## Effort Estimation (COCOMO-II, hand-computed)

`scc` was unavailable, so effort is computed from the LOC fallback. **This estimates the
greenfield-rebuild cost of what exists** (a "what is this asset worth in effort" figure) — *not*
remaining hardening work.

```
Inputs:
  Physical code SLOC (ts+tsx)        = 11,169
  Logical SLOC (×0.78 comment/blank) ≈  8,700  → KSLOC = 8.7
Formula (COCOMO-II basic, nominal):
  PM = 2.94 × KSLOC^1.10
     = 2.94 × 8.7^1.10
     = 2.94 × 10.79
     ≈ 31.7 person-months
```

| Scenario | KSLOC | Person-Months | Loaded cost @ ~$15k/PM |
|---|---:|---:|---:|
| Optimistic (logical, favorable) | 8.7 | ~24 | ~$360k |
| **Nominal** | **8.7** | **~32** | **~$480k** |
| Pessimistic (physical SLOC) | 11.2 | ~42 | ~$630k |

**Key cost drivers:** the matching engine (confidence/risk/normalize/dedup), the cross-cutting
security plumbing (audit chain, field crypto, authz, guardrails), and breadth (15 API modules + a
full Next.js app). **Remaining hardening work** (the Refactor below) is a far smaller **~1.5–2.5
person-months**, dominated by the async-discovery move and the security fixes.

---

## Recommended Modernization Pattern: **Refactor (targeted hardening)**

TwinID is not a candidate for Rehost, Replatform, Rearchitect, Rebuild, or Replace — it is already a
modern, idiomatic, type-safe stack with sound architecture and security fundamentals. The correct
pattern is a **focused Refactor to production-readiness**, sequenced by the findings above:

1. **Async discovery** — implement the BullMQ `discovery` worker (Debt #1/#3); return `202 + jobId`.
   *Single biggest scalability + UX win; unblocks real providers.*
2. **Secret hardening** — fail-fast `SESSION_SECRET` via config (Debt #2), document/rotate the dev
   `FIELD_ENCRYPTION_KEY` (CWE-798), source all secrets from a managed store.
3. **The one real external-input vuln** — escape + scheme-validate `sourceUrl` (CWE-79).
4. **Auth rate limiting** — per-route limits on login/MFA/reset (CWE-307); mechanism already exists.
5. **Test breadth** — integration tests for discovery/actions/authz before/after the async refactor (Debt #5).
6. **Decide the scaffold** — implement or delete `graph_nodes`/`graph_edges` and wire real providers,
   then update the docs (Gaps #1–#4).

Rationale: every issue is local and additive; none requires touching the data model or the module
boundaries. The system can reach production-track in ~1.5–2.5 engineer-months without a rewrite.
