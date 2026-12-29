# TwinID

A Digital Presence Control Center. TwinID builds a confirmed inventory of a person's public online footprint, scores each finding for confidence (is this really you?) and risk (does it matter?), runs guided removal + verification workflows, and monitors for new exposure.

> **TwinID does not promise to erase you from the internet.** It promises visibility, control, evidence, and verification.

## Read this first

**`TwinID_BUILD_BRIEF.md` is the authoritative build specification.** Read it fully before writing code. It contains every decision, the hard prohibitions, the data model, the API surface, the matching-engine spec, and the milestone-gated build sequence. Where anything conflicts with the brief, the brief wins.

The longer five-part product spec (Parts 1–5) and the strategic addendum (Part 6) provide context but are **not** the build instructions. Do not build features from them that the brief defers.

One recorded exception: agent-assisted removal submission intentionally supersedes the brief §3 auto-submission deferral — see `analysis/DECISION_auto_submission.md` and the legal gate in `SECURITY.md`.

## What this repo gives you

_Status as of 2026-11-25, verified against the code._

```
apps/
  web/            Next.js App Router frontend: 24 pages (8 public/auth incl. /privacy,
                  /terms, /security, plus a 404; 16 in-app:
                  dashboard, scan, findings, footprint graph, actions, alerts, reports,
                  identity, consent, phone lookup, email accounts, password check,
                  security, billing, admin, labeling). Dark/light design system
                  (apps/web/DESIGN.md), app shell with sidebar + command palette.
                  Being rebuilt page by page — counts move.
  api/            Fastify modular monolith — 99 method+path endpoints (incl. GET /features)
    src/modules/  account, actions, admin, analytics, auth, billing, consent,
                  discovery, features, exposure, guidance, identity, labeling, monitoring, osint,
                  pwned, removal, reporting, verification
    src/shared/   audit, auth, authz (RBAC + CSRF), crypto, events, http, jobs,
                  providers, storage, guardrails
    src/worker.ts BullMQ worker (JOBS_MODE=redis only)
packages/
  db/             Drizzle schema + migrations + broker directory import engine
                  (src/directory) and seeds: 35 curated brokers, 15 property/business
                  record sources, ~140 more from the workbook snapshot; optional CA
                  DELETE Act registry import
  shared/         API envelope, confidence engine, risk engine, bands, §9 benchmark
  jobs/           Queue names + per-queue retry policy (shared by API and worker)
infra/            docker-compose: Postgres 16 + pgvector (host port 5433), Redis,
                  MinIO, OpenSearch (provisioned, unused)
.github/          CI: typecheck, unit tests, web build, migrate + DB tests + smoke
```

### Load-bearing pieces

- **Matching + scoring:** confidence engine (`packages/shared/src/confidence.ts`) on
  results that passed word-boundary match verification (`modules/discovery/normalize.ts`);
  per-finding risk sub-scores driven by detected indicators (`modules/discovery/risk.ts`).
- **Exposure score** (0–100, higher = better protected) computed from per-finding
  sub-scores (`modules/exposure/exposure.score.ts`); `GET /exposure/summary` returns
  score, band, 7-day delta, components, top contributors, coverage, the next
  recommended action and 90-day history. Only *verified* removals improve it.
- **Providers** (`apps/api/src/shared/providers/`), all behind interfaces:
  search — SerpAPI, Brave, DuckDuckGo (keyless); breach — HIBP (breaches + pastes +
  keyless breach catalogue enrichment), LeakCheck (keyless); account discovery —
  EmailRep, Holehe (CLI); infrastructure — Shodan (staff only); email — Postmark,
  Resend (HTTPS); page capture — SSRF-safe HTML snapshot to object storage; Pwned
  Passwords k-anonymity check. Mocks exist for dev/CI only — **a production process
  refuses to start on any mock provider or without `S3_ENDPOINT`**
  (`production-guard.ts`).
- **Broker directory** (`packages/db/src/directory`, `modules/directory`): TwinID's own,
  maintained record of who to contact about each broker. See below and
  `docs/BROKER_DIRECTORY.md`.
- **Security core:** AES-256-GCM field encryption, HMAC-keyed hash-chained audit log,
  DB-backed sessions, single-use TOTP, Origin/Referer CSRF check, SSRF-safe capped
  fetches. See `SECURITY.md`.
- **Guardrails** (`apps/api/src/shared/guardrails.ts`) — the §3 hard prohibitions in
  code. A `GuardrailViolation` means STOP, not work around.

## Try it on your own computer (real searches)

With Docker Desktop installed, one command starts a complete test copy on your machine:

```bash
./scripts/local-up.sh        # macOS / Linux
./scripts/local-up.ps1       # Windows PowerShell
```

Then open http://localhost:3000 and create an account. This stack uses keyless real data
sources (DuckDuckGo web search, LeakCheck and the Have I Been Pwned breach catalogue,
EmailRep), sends no email (your address is marked verified at sign-up), and keeps its data
in a local Docker volume. It is for hands-on testing, not production: see
`docker-compose.local.yml` for exactly what it runs and how to wipe it. Keyless web search
is rate-limited; if a scan reports that the search provider blocked it, wait a few minutes
or add a Brave or SerpAPI key to `.env.local` (`SEARCH_PROVIDER=brave`, `BRAVE_API_KEY=…`).

**No Docker?** With only Node 20+ and Git installed:

```bash
node scripts/local-native.mjs        # start (first run installs, builds, creates the database)
node scripts/local-native.mjs stop   # stop it
```

This downloads a self-contained Postgres into the project folder and keeps all data in
`.local/`. Settings are in `apps/api/.env`. To use Brave Search instead of the free search,
paste a key after `BRAVE_API_KEY=` in that file and restart; the script switches over by
itself.

Searches are paced: one at a time, a few seconds apart on the free search and about one a
second on Brave's free plan, so a full scan takes a few minutes rather than seconds
(`SEARCH_MIN_INTERVAL_MS` changes the spacing).

## Getting started

Needs Node ≥ 20 (images use 24), pnpm 9, Docker. Postgres **must have pgvector**
(`db:migrate` runs `CREATE EXTENSION vector`) — the compose image does.

```bash
pnpm install

# API env lives in apps/api/.env (dotenv reads the API's working dir, not the root).
cp .env.example apps/api/.env
# Set FIELD_ENCRYPTION_KEY to a real key (placeholder and wrong lengths are refused):
#   openssl rand -base64 32
# Keep it stable — rotating it makes existing encrypted fields unreadable.

pnpm infra:up                       # Postgres :5433, Redis, MinIO, OpenSearch

# packages/db does NOT read apps/api/.env. It falls back to the compose DSN; if your
# database is anywhere else, export it for these two commands.
export DATABASE_URL=postgresql://twinid:twinid@localhost:5433/twinid
pnpm db:migrate                     # migrations are committed; db:generate is only for schema changes
pnpm --filter @twinid/db exec tsx src/seed/brokers.ts      # broker directory (required, offline)
# optional: refresh from the live workbook page, or add the 500+ California registry companies
#   pnpm --filter @twinid/db exec tsx src/seed/import-workbook-brokers.ts
#   pnpm --filter @twinid/db exec tsx src/seed/import-registry-brokers.ts

pnpm dev                            # API :4000 (tsx watch) + web :3000

pnpm --filter @twinid/api smoke     # end-to-end smoke (forces mock providers)
pnpm --filter @twinid/api test      # unit tests
pnpm --filter @twinid/api test:db   # DB-backed tests (migrated DB + FIELD_ENCRYPTION_KEY)

pnpm --filter @twinid/api seed:demo # demo account: demo@twinid.app / TwinID-demo-2026
```

With no provider keys everything runs on deterministic mocks, and verification
re-checks are **simulated** (flagged `simulated: true`). For real data in dev set e.g.
`SEARCH_PROVIDER=duckduckgo` and `BREACH_PROVIDER=leakcheck` (both keyless). The web
reads `NEXT_PUBLIC_API_URL` (default `http://localhost:4000`).

## How it works now

- **Scans are always asynchronous.** `POST /discover/start` → `202 {jobId, status:
  "queued"}`; poll `GET /discover/jobs/:id` (real progress counts, final summary);
  `POST /discover/jobs/:id/cancel`. One active scan per identity (409
  `scan_in_progress` with the existing jobId), a daily cap (429, default 20/day,
  scheduled rescans exempt), and stale jobs (no heartbeat for 15 min, or every active
  job at boot in single-instance inline mode) are failed so they stop blocking. Phone
  and email-account lookups run the same way (`/lookups/:jobId`).
- **Jobs.** `JOBS_MODE=inline` (default): scans run in the API process and an
  in-process scheduler ticks the sweeps (advisory-locked per sweep;
  `INLINE_SCHEDULER=false` turns it off). `JOBS_MODE=redis`: BullMQ queues, consumed by
  `pnpm --filter @twinid/api worker`, which also registers the sweeps as repeatable
  jobs. Sweeps: due monitoring re-scans, weekly digest emails (+ new-exposure alert
  emails from monitoring), re-listing re-verification of removed findings every 30
  days, stuck removal-submission reaper (every 5 min), account purge after the 7-day
  deletion grace period, source health, broker-directory monitor.
- **Reappearance.** A re-scan or a re-listing re-check that finds a removed listing
  again marks it `reappeared`, reopens it, refreshes exposure and raises an alert.
- **Findings** `GET /findings` pages with `limit`/`offset`, searches with `q`, filters
  by ownership/status/source/confidence band/risk band, and returns the total in
  `x-total-count`.
- **Removal status is honest.** Actions, verification and removal-thread responses
  carry a derived `displayStatus` (`verified_gone`, `broker_says_removed`,
  `broker_says_no_record`, `broker_declined`, `awaiting_response`, `still_present`,
  `reappeared`, `unverifiable`, `submitting`, `not_submitted`, `not_requested`,
  `not_applicable`) plus `displayLabel`, `displayDetail`, `submittedAt`, `deadlineAt`,
  `deadlineDays`, `dayOfDeadline`, `overdue`, `brokerRespondedAt`, `lastCheckedAt`.
  Only our own re-check yields `verified_gone`; a broker's word never does. Breach and
  paste findings are `not_applicable` (nothing to fetch, nothing removable).
- **Verification** fetches the live page through the SSRF-safe fetcher (pinned DNS,
  no redirects, 8 s / 2 MB caps) and says "removed" only on a 404/410 or when details
  we previously saw in the raw HTML are gone.
- **Evidence and files** go to S3/MinIO when `S3_ENDPOINT` is set (in-memory mock
  otherwise, refused in production): before/after page snapshots, evidence uploads
  (`/actions/:id/evidence/upload`), résumé uploads (PDF/DOCX, text-only extraction).
- **Account**: complete JSON export (right to know; per-file downloads), import (accepts
  the export file), and self-service deletion with a 7-day grace period (cancel from the
  sign-in page) and a scheduled purge that also deletes stored files.
- **Property, business and government-ID exposure.** The identity profile takes the
  user's own businesses (`/identities/:id/businesses`) and properties
  (`/identities/:id/properties`; the street line is field-encrypted). With the
  `property_records` / `business_records` consents (default off) a scan searches for
  the user's addresses (street + city, street + own name, public lien records under the
  name) and businesses (legal/DBA name + state, registered agent, own name + business,
  business + home address), plus site-scoped searches on known record sites. Results are
  verified (the address / business name must appear in the text), scored with the
  `address_exact` / `business_name` signals, and attributed to registry sources
  (property portals, county records, state registries, OpenCorporates, EDGAR, WHOIS …)
  with honest removal metadata. New risk indicators: `property_ownership`,
  `home_address_on_business_record`, `business_officer`; `government_id` now reads the
  HIBP government-ID data classes and ID-number patterns in text. The exposure summary
  adds `government_id`, `property_records` and `business_records` contributor groups and
  a `protect_government_id` next action. `GET /guidance/:topic` serves step-by-step
  guidance (`government-id`, `tax-identity`, `property-records`, `business-records`)
  with per-user step completion. The message throughout: **find it, show what it
  exposes, remove the copies that can be removed.**

## The broker directory

What it holds per broker: website, opt-out link and method, contact emails, what they ask
for, which sites one opt-out covers, priority, where every fact came from, and whether a
person has verified it. Users see it at `/app/brokers` and as "Who to contact" on findings
and removal requests, whose steps and email follow the broker's real method.

- **Sources**: our curated list, the IntelTechniques Data Removal Workbook (reference; facts
  only, our own wording), the California broker registry, and staff. References fill gaps;
  where one disagrees with us, both values are kept and a person decides.
- **Kept current by** staff (verify, edit with a reason, decide suggestions, re-import with a
  preview), a monitor that looks at every opt-out page about weekly, and real outcomes: a
  removal our own re-check confirms also verifies the broker's details.
- **Scans do not grow with it.** A scan makes one paid search call per broker, so only
  brokers with `scan_enabled` are searched: the curated set plus the priority tier (36). The
  rest are "opt-out info only". `DISCOVERY_MAX_BROKERS` caps it further, priority first.
- **API**: `GET /brokers`, `GET /brokers/:id` (signed in); `/admin/brokers/**` (admin).

## Assisted opt-out (web forms)

Most people-search sites only take removal requests through a web form with a CAPTCHA and an
emailed confirmation link. TwinID does not bypass either. For requests you have approved:

1. In **Actions**, press **Download the plan** (`GET /actions/assist-plan`). The file holds your
   name, email, city and listing links; it is built on request and not stored by the server.
2. On your own computer run `node scripts/optout-assist.mjs twinid-optout-plan.json`.
3. A browser window opens each broker's form and fills the fields it recognises from their labels.
   You solve any CAPTCHA, check the form and press Submit. The helper never clicks anything.
4. Mark the requests as sent in Actions so the listing gets re-checked, and delete the plan file.

`node scripts/optout-assist.mjs --self-test` checks the form filler against two stand-in forms in
`scripts/fixtures/`. It has not yet been run against every broker's live form; a form whose fields
it does not recognise is simply left for you to fill in.

## Known limits (be honest about these)

- Broker opt-out details start unverified. The workbook's own date is October 2024 and
  no broker page has been opened by a person or reached by the monitor yet: the
  development network blocks those hosts. Work through priority 1 before launch
  (`docs/BROKER_DIRECTORY.md`).

- The composite risk formula (§8 weights; family/executive sub-scores are ~0 for self
  profiles) rarely reaches the High band — on the demo account every finding is Low.
- "Forums" and "blogs" consent categories are general web searches with a topical hint,
  not separate indexes.
- **What is not ready is shown as "Coming soon", driven by the server.** `GET /features`
  (public, cached 1 min) reports what this deployment really has, derived from config
  (`apps/api/src/shared/features.ts`); the web reads it (`apps/web/lib/features.ts`) and
  the API refuses gated endpoints with 503 `feature_unavailable`. Outside production,
  mock providers count as available and `demoData: true` puts a "Demo mode" banner in
  the app. `FEATURES_SIMULATE_PRODUCTION=true` previews production's answer locally.
- Billing is a Stripe **stub**. In production paid plans are gated off: checkout,
  concierge, portal and the webhook refuse with 503, and Pro/Concierge show as "Coming
  soon" with no prices. Outside production the stub is a labelled test-mode demo
  (checkout upgrades the plan with no payment).
- `JOBS_MODE=redis` is unit-tested with mocks only; no test runs against a live queue.
- Phone matching is US/NANP only; signups are US-only.
- Agent-assisted removal submission stays off until legal sign-off
  (`analysis/DECISION_auto_submission.md`); the app shows "Send on my behalf" as
  "Coming soon" and never calls the submit endpoint.
- SSN exposure matching is not built ("Coming soon" on Protection plans). Property and
  business records work but are labelled **Beta**: their removal options are not yet
  verified and they have only been exercised with example data.
- Account purge deletes the account's object-storage files (résumés, page snapshots,
  evidence uploads) before its rows; if storage is down the purge is deferred and retried
  (rows kept, so no file is orphaned) and logs a count each run. `GET /account/export` is
  one JSON document with every section (`exportVersion` 2); stored files are listed with
  an owner-only download route rather than inlined, and each section is capped at 50,000
  rows with a `truncated` flag. Neither has been exercised against a real S3 bucket yet
  (`docs/LAUNCH_CHECKLIST.md` §3).
- Signup requires an "I am 18 or older" attestation (`users.age_confirmed_at`); no date of
  birth is collected for it. Accounts created before migration 0010 have no attestation
  recorded (pre-launch only — reset those environments).
- Security-log rows written before 2026-11-26 for phone-ownership attestations hold the
  number's last four digits, and agent-removal rows hold the authorized name; new rows do
  not. The chain cannot be edited — reset pre-launch databases (`docs/LEGAL_REVIEW.md` §4).
- Legal pages (`/privacy`, `/terms`, `/security`) are drafts awaiting legal review; the
  placeholders and statements to confirm are in `docs/LEGAL_REVIEW.md`.
- Dependency advisories: none known in production dependencies as of 2026-11-26; CI fails
  on new high or critical ones (`docs/DEPENDENCY_NOTES.md`).
- OpenSearch is provisioned in compose but unused.
- Public records usually cannot be removed. County property records, state business
  filings and SEC filings stay public; removal requests for registry sources marked
  non-removable are refused (`removal_not_supported`) and verification reports
  `not_applicable` with guidance instead. Removal metadata for property/business sites
  is conservative: opt-out URLs we could not confirm are null.
- TwinID never asks for or stores an SSN, and IRS records are not public: tax-identity
  "checks" are limited to breach data classes, public lien records found by search, and
  guidance. Government-ID exposure in breaches depends on the breach provider's data
  classes (the keyless HIBP catalogue when a real breach source is configured).
- Property/business searches run through the general search provider (no paid record
  vendor), so coverage depends on what the search index has; site-scoped record searches
  skip sources the health check marks `down`.

## Security

`SECURITY.md` is the security front door: the disclosure policy, the controls actually
enforced in code (field encryption, HMAC audit chain, RBAC + break-glass, consent
enforcement, rate limits, CSRF, SSRF guard), the hard product guardrails, the agent-removal
legal gate, and the breach runbook. The full adversarial audit of this codebase — the
findings register and prioritized roadmap — is `analysis/AUDIT_2026-08-08.md` (many
items since closed; see its status note). `DEPLOY.md` lists the launch blockers;
`docs/LAUNCH_CHECKLIST.md` is the go-live list.

## Non-negotiables

1. The matching engine is the product. Regression-test it against the benchmark set on every change (brief §9).
2. Never build a §3 prohibited feature. If a task seems to require one, stop and flag it. (The one recorded supersession — agent removal submission — is documented in `analysis/DECISION_auto_submission.md` and stays off until legal sign-off.)
3. Consent, audit, and field encryption are built alongside each feature, never bolted on after.
4. Instrument the activation funnel from the first commit (brief §2.2).
