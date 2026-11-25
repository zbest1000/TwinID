# TwinID

A Digital Presence Control Center. TwinID builds a confirmed inventory of a person's public online footprint, scores each finding for confidence (is this really you?) and risk (does it matter?), runs guided removal + verification workflows, and monitors for new exposure.

> **TwinID does not promise to erase you from the internet.** It promises visibility, control, evidence, and verification.

## Read this first

**`TwinID_BUILD_BRIEF.md` is the authoritative build specification.** Read it fully before writing code. It contains every decision, the hard prohibitions, the data model, the API surface, the matching-engine spec, and the milestone-gated build sequence. Where anything conflicts with the brief, the brief wins.

The longer five-part product spec (Parts 1–5) and the strategic addendum (Part 6) provide context but are **not** the build instructions. Do not build features from them that the brief defers.

One recorded exception: agent-assisted removal submission intentionally supersedes the brief §3 auto-submission deferral — see `analysis/DECISION_auto_submission.md` and the legal gate in `SECURITY.md`.

## What this repo gives you

```
apps/
  web/            Next.js + React + TS frontend (19 routes: auth flows, dashboard,
                  findings, actions, identity, consent, alerts, reports, billing,
                  admin, labeling, security)
  api/            Node/TS modular monolith (Fastify)
    src/modules/  one folder per domain (auth, identity, consent, discovery,
                  actions, account, monitoring, reporting, billing, admin,
                  labeling, removal, osint)
    src/shared/   crypto, audit, authz, events, providers, guardrails
packages/
  db/             Drizzle schema (full §6 data model) + migrations + broker seed
  shared/         API envelope, confidence engine, risk engine (with tests)
  jobs/           Job contract: queue names + per-queue retry policy (used by the API dispatcher/worker)
infra/            docker-compose for local Postgres/Redis/OpenSearch/MinIO
SECURITY.md       disclosure policy, guardrails, legal gates, breach runbook
```

### The load-bearing shared pieces

- **Full database schema** in `packages/db/src/schema/` — every table from brief §6, with `[ENC]` fields marked and enums constrained.
- **Confidence engine** in `packages/shared/src/confidence.ts` — the rule-based weighted model from §7, including the disambiguation guardrail, with passing tests.
- **Risk engine** in `packages/shared/src/risk.ts` — the six-category composite from §8.
- **Field-level encryption** (AES-256-GCM) in `apps/api/src/shared/crypto/`.
- **HMAC-keyed, hash-chained audit log** in `apps/api/src/shared/audit/` — keyed with `AUDIT_HMAC_KEY` so a database-only actor cannot forge history.
- **Provider interfaces** (search, screenshot, breach, email, OSINT) in `apps/api/src/shared/providers/` — HIBP (breach) and Shodan (OSINT) have real adapters; the rest run deterministic offline mocks, and the factory refuses to silently mock in production.
- **Guardrails** in `apps/api/src/shared/guardrails.ts` — the §3 hard prohibitions enforced in code. Treat a `GuardrailViolation` as a signal to STOP, not to work around.

## Getting started

```bash
# 1. Install
pnpm install

# 2. Configure — the API loads env from apps/api/.env (dotenv resolves from the
#    API's working directory, NOT the repo root):
cp .env.example apps/api/.env
# then set FIELD_ENCRYPTION_KEY to a REAL 32-byte base64 key — the API refuses
# the placeholder (and any key that doesn't decode to exactly 32 bytes):
#   openssl rand -base64 32   →  FIELD_ENCRYPTION_KEY

# 3. Start local dependencies (Postgres on host port 5433, Redis, OpenSearch, MinIO)
pnpm infra:up

# 4. Generate + apply DB migrations
pnpm db:generate
pnpm db:migrate

# 5. Seed the broker registry (required for broker findings + the admin source view)
pnpm --filter @twinid/db exec tsx src/seed/brokers.ts

# 6. Run
pnpm dev

# 7. Verify M1–M4 end-to-end (register → verify → MFA → identity → consent → scan
#    → ownership → actions → evidence → verification → monitoring → digest →
#    billing upgrade → RBAC), with the audit chain and activation funnel asserted.
#    Requires a migrated DB and a real FIELD_ENCRYPTION_KEY in apps/api/.env.
pnpm --filter @twinid/api smoke

# 8. Seed a ready-to-use demo account, then sign in with the on-screen
#    "Take a tour with the demo account" button (or the credentials below).
pnpm --filter @twinid/api seed:demo
#    →  email: demo@twinid.app   password: TwinID-demo-2026
```

> **Dev env:** `apps/api/.env` is gitignored — create it in step 2, and keep the same
> `FIELD_ENCRYPTION_KEY` across restarts so encrypted fields round-trip (and the demo
> seed keeps working). The web reads `NEXT_PUBLIC_API_URL` (defaults to
> `http://localhost:4000`).

> **Local Postgres note:** docker-compose maps Postgres to host port **5433** (not 5432)
> to avoid clashing with a native Postgres, and uses the `pgvector/pgvector:pg16` image
> (the migration creates the `vector` extension). `db:generate` compiles the schema to
> JS first (`packages/db/dist`) because drizzle-kit can't resolve NodeNext `.js` import
> suffixes from TypeScript sources directly.

## Build status

**M1–M4 core: COMPLETE and smoke-verified.** All four milestones from
`TwinID_BUILD_BRIEF.md` §13 are wired end-to-end and proven by
`pnpm --filter @twinid/api smoke` against real Postgres (see `BUILD_PLAN.md` for the
per-milestone record):

- **M1 — Foundation:** auth (email+password, TOTP MFA, passkeys/WebAuthn, email
  verification, password reset, DB-backed sessions), identity profile CRUD with
  field-encrypted phone/DOB, granular consent, HMAC-chained audit log,
  activation-funnel analytics.
- **M2 — Discovery + matching:** normalization (§7.1), consent-gated discovery across
  search/forum/blog/breach/broker sources, dedup via content hash, confidence scoring,
  risk derivation with explanations (§8), findings inventory UI, Not-Mine suppression
  (§7.4), exposure score + history.
- **M3 — Risk + action + evidence:** action workflows (keep/monitor/make-private/
  request-removal) with generated steps and removal templates (every string passes the
  no-removal-guarantee guardrail), hashed + timestamped evidence, verification
  re-check (Verified Removed / Unverifiable / Reappeared / Still Present), the finding
  graph, and the Actions UI.
- **M4 — Monitoring + reporting + billing + admin + labeling:** monitoring runs with
  new-exposure alerts, weekly digest + guardrail-checked digest email, Stripe-stub
  billing (upgrade/cancel/concierge), admin metrics + activation-funnel report +
  break-glass (justified, audited, user-notified), and the internal labeling tool with
  the §9 precision-at-high-confidence eval harness. RBAC enforced throughout.
- **Plus:** account export, bulk identity import (round-trips the export), text-only
  résumé parsing to user-approved suggestions, and agent-assisted removal submission
  (legal-gated — see `analysis/DECISION_auto_submission.md`).

The full §2.2 activation funnel fires end-to-end (visited → upgraded_to_paid). The
workspace typecheck, unit tests, web build, and the M1–M4 smoke are all green. A
hardening pass (2026-08) added the HMAC-keyed audit chain, per-route auth rate limits,
strict proxy trust, CSP/security headers on the web app, an SSRF guard on verification
fetches, a fail-fast provider factory, and health/readiness + graceful shutdown.

**Actually deferred** (tracked in `BUILD_PLAN.md` and `analysis/AUDIT_2026-08-08.md`):

- **Real search / screenshot / email providers** — mock-only today. The factory throws
  in production rather than silently mocking, but no real adapter exists yet for these
  three (HIBP breach data and Shodan OSINT are the two live integrations).
- **Scheduling** — recurring sweeps (weekly monitoring re-scan, weekly digest,
  re-listing detector, account purge, source health) run from the BullMQ worker in
  `JOBS_MODE=redis` (`pnpm --filter @twinid/api worker`) and from an in-process
  scheduler in the API in `JOBS_MODE=inline` (`INLINE_SCHEDULER=false` disables it).
- **S3 binary evidence** — evidence today is hashed, timestamped URL/note records; no
  binary upload to object storage yet (MinIO is provisioned in compose but unused).
- **Real Stripe keys** — billing is a stub gateway (no SDK installed, no real checkout,
  no webhook signature verification).
- Account-delete self-service and résumé *file* upload (text-paste parsing exists).

## Security

`SECURITY.md` is the security front door: the disclosure policy, the controls actually
enforced in code (field encryption, HMAC audit chain, RBAC + break-glass, consent
enforcement, rate limits, SSRF guard), the hard product guardrails, the agent-removal
legal gate, and the breach runbook. The full adversarial audit of this codebase — the
findings register and prioritized roadmap — is `analysis/AUDIT_2026-08-08.md`; read it
before making claims about what is production-ready.

## Non-negotiables

1. The matching engine is the product. Regression-test it against the benchmark set on every change (brief §9).
2. Never build a §3 prohibited feature. If a task seems to require one, stop and flag it. (The one recorded supersession — agent removal submission — is documented in `analysis/DECISION_auto_submission.md` and stays off until legal sign-off.)
3. Consent, audit, and field encryption are built alongside each feature, never bolted on after.
4. Instrument the activation funnel from the first commit (brief §2.2).
