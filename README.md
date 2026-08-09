# TwinID

A Digital Presence Control Center. TwinID builds a confirmed inventory of a person's public online footprint, scores each finding for confidence (is this really you?) and risk (does it matter?), runs guided removal + verification workflows, and monitors for new exposure.

> **TwinID does not promise to erase you from the internet.** It promises visibility, control, evidence, and verification.

## Read this first

**`TwinID_BUILD_BRIEF.md` is the authoritative build specification.** Read it fully before writing code. It contains every decision, the hard prohibitions, the data model, the API surface, the matching-engine spec, and the milestone-gated build sequence. Where anything conflicts with the brief, the brief wins.

The longer five-part product spec (Parts 1–5) and the strategic addendum (Part 6) provide context but are **not** the build instructions. Do not build features from them that the brief defers.

## What this scaffold gives you

```
apps/
  web/            Next.js + React + TS frontend (placeholder)
  api/            Node/TS modular monolith (Fastify)
    src/modules/  one folder per domain (auth, identity, discovery, ...)
    src/shared/   crypto, audit, authz, events, providers, guardrails
packages/
  db/             Drizzle schema (full §6 data model) + migrations + broker seed
  shared/         API envelope, confidence engine, risk engine (with tests)
  jobs/           BullMQ workers (to build)
infra/            docker-compose for local Postgres/Redis/OpenSearch/MinIO
SECURITY.md       disclosure policy, guardrails, breach runbook
```

### Already implemented (the load-bearing pieces)

- **Full database schema** in `packages/db/src/schema/` — every table from brief §6, with `[ENC]` fields marked and enums constrained.
- **Confidence engine** in `packages/shared/src/confidence.ts` — the rule-based weighted model from §7, including the disambiguation guardrail, with passing tests.
- **Risk engine** in `packages/shared/src/risk.ts` — the six-category composite from §8.
- **Field-level encryption** (AES-256-GCM) in `apps/api/src/shared/crypto/`.
- **Hash-chained audit log** helper in `apps/api/src/shared/audit/`.
- **Provider interfaces** (search, screenshot, breach, email) in `apps/api/src/shared/providers/` — swap implementations without touching domain logic.
- **Guardrails** in `apps/api/src/shared/guardrails.ts` — the §3 hard prohibitions enforced in code. Treat a `GuardrailViolation` as a signal to STOP, not to work around.

### To build (per milestone — see brief §13)

Domain modules under `apps/api/src/modules/` and the matching UI under `apps/web/`. Build M1 → M2 → M3 → M4 in order; do not start a milestone until the previous one's acceptance criteria pass.

## Getting started

```bash
# 1. Install
pnpm install

# 2. Configure
cp .env.example .env
# generate a real encryption key:
#   openssl rand -base64 32   →  FIELD_ENCRYPTION_KEY

# 3. Start local dependencies (Postgres, Redis, OpenSearch, MinIO)
pnpm infra:up

# 4. Generate + apply DB migrations
pnpm db:generate
pnpm db:migrate

# 5. Seed the broker registry
pnpm --filter @twinid/db exec tsx src/seed/brokers.ts

# 6. Run
pnpm dev

# 7. Verify M1 end-to-end (register → verify → MFA → identity → consent + audit/funnel)
#    Requires a migrated DB and a real FIELD_ENCRYPTION_KEY in your env.
pnpm --filter @twinid/api smoke

# 8. Seed a ready-to-use demo account, then sign in with the on-screen
#    "Take a tour with the demo account" button (or the credentials below).
pnpm --filter @twinid/api seed:demo
#    →  email: demo@twinid.app   password: TwinID-demo-2026
```

> **Dev env:** the API loads `apps/api/.env` via `dotenv` (gitignored; a fixed dev
> `FIELD_ENCRYPTION_KEY` lives there so encrypted fields round-trip across restarts and
> the demo seed). The web reads `NEXT_PUBLIC_API_URL` (defaults to `http://localhost:4000`).

> **Local Postgres note:** docker-compose maps Postgres to host port **5433** (not 5432)
> to avoid clashing with a native Postgres, and uses the `pgvector/pgvector:pg16` image
> (the migration creates the `vector` extension). `db:generate` compiles the schema to
> JS first (`packages/db/dist`) because drizzle-kit can't resolve NodeNext `.js` import
> suffixes from TypeScript sources directly.

## Build status

**M1 — Foundation: COMPLETE and verified.** Auth (email+password, TOTP MFA, passkey/
WebAuthn, email verification, password reset, DB-backed sessions), identity profile CRUD
with field-encrypted phone/DOB, granular consent, hash-chained audit log, and the
activation-funnel analytics pipeline — all wired into the API and a Next.js web app
(register/login/verify/reset + dashboard, identity editor, consent center, security).
Proven by `pnpm --filter @twinid/api smoke` against real Postgres. M2–M4 are next per
`TwinID_BUILD_BRIEF.md` §13.

**Deferred from M1** (tracked, not yet built): resume upload + text parsing (needs an
S3/parse step) and account-data export/delete self-service. See `BUILD_PLAN.md`.

## Non-negotiables

1. The matching engine is the product. Regression-test it against the benchmark set on every change (brief §9).
2. Never build a §3 prohibited feature. If a task seems to require one, stop and flag it.
3. Consent, audit, and field encryption are built alongside each feature, never bolted on after.
4. Instrument the activation funnel from the first commit (brief §2.2).
