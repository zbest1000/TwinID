# TwinID — Implementation Plan (agent-authored)

> Execution plan against `TwinID_BUILD_BRIEF.md`. The brief is authoritative; this
> file records *how* the scaffold is being filled in, in what order, and the
> deviations (with justification) from the scaffold's stated dependency choices.

## Current state (as of 2026-11-25, verified against the code)

M1–M4 are built and exercised end to end by `pnpm --filter @twinid/api smoke`, plus 385
API unit tests and DB-backed integration tests (`test:db`). The per-milestone notes
below are the original build record; where they say "synchronous", "mock-only" or
"deferred", the **Since then** section supersedes them.

## Deviations from scaffold deps (justified)

1. **`argon2` → `@node-rs/argon2`.** The brief mandates Argon2id via a vetted lib and
   forbids hand-rolling. `argon2` is node-gyp/native and fragile on Windows; `@node-rs/argon2`
   is a vetted Argon2id implementation shipped with prebuilt NAPI binaries — same algorithm,
   portable install. Swapped only if native `argon2` fails to install.
2. **TOTP implemented in-house** against RFC 6238 using `node:crypto` (no runtime dep).
   Small, auditable, no supply-chain surface. (Allowed: this is not password hashing.)
3. **DB-backed sessions** (`auth_sessions` table) for real logout/revocation, plus
   `email_verification_tokens`, `password_reset_tokens`, `webauthn_credentials`,
   `webauthn_challenges`. §6 defines the *domain* model; these are auth infrastructure
   tables and are a legitimate implementation detail, added in a new `auth` schema file.
4. **Passkey via `@simplewebauthn/server`** (pure TS, clean install).
5. **shadcn-style UI hand-built** (Button/Input/Card/Label/Alert/Badge) instead of the
   CLI, to stay self-contained and follow the anti-AI-generic + WCAG AA design rules.

## Build order (milestone-gated, per brief §13)

### M1 — Foundation  ✅ COMPLETE (verified end-to-end against real Postgres)

Status: all acceptance criteria met. `pnpm --filter @twinid/api smoke` walks
register → verify email → enable MFA → create self-identity (≥3 signals) → toggle
consent, and asserts: the verify-email guardrail (403), field-encrypted phone at rest,
an intact audit hash chain, and `completed_identity_entry` firing exactly once.
Full workspace `typecheck` + `test` green (21 tests); web app builds (12 routes).
Live HTTP boot verified (cookie + CORS-with-credentials). Deferred: resume upload/parse,
account export/delete self-service.
Shared services: `config`, `audit-service` (persists chained rows), `authz` (RBAC +
`requireUser`/`requireRole`), `events` (analytics emitter), `session` (cookie + DB store),
provider factory (mock impls for local dev). Repository base + encrypt-on-write helpers.

Modules:
- **auth** — register, login, logout, email/verify, password/reset(+request),
  mfa/setup, mfa/verify, passkey/register(+options), passkey/authenticate(+options).
  Argon2id hashing, US geo-block on signup (`assertUsSignup`), audit every event.
- **identity** — full CRUD on identity + aliases/emails/phones/locations/employers/
  schools. One `self` identity per user (`assertSelfProfile`). Encrypt phone + DOB.
  Emit `completed_identity_entry` at ≥3 signals.
- **consent** — GET/PATCH per-category grants; every change audit-logged.

Cross-cutting from commit 1: audit log on sensitive actions, analytics funnel events.

Web (M1): Tailwind + UI primitives; landing, register, verify-email, login, MFA setup,
identity editor, consent center, dashboard shell. API client with snake_case envelope
handling and backend-error extraction.

**Accept (brief §13 M1):** register → verify → enable MFA → create self-identity (≥3
signals) → toggle consent, with every action in the audit log and as analytics events.

### M2 — Discovery + matching  ✅ CORE COMPLETE (verified end-to-end)
Built: normalization (§7.1), signal-tagged query generation, consent-gated discovery
pipeline over search/forum/blog/breach/broker sources (synchronous for MVP — runs in
the request, structured to move to a BullMQ worker later), entity extraction, dedup via
`content_hash`, confidence scoring (shared engine), risk derivation (§8 six sub-scores +
explanation), findings inventory UI with filters + one-click ownership, Not-Mine
suppression (§7.4, activates at 3), exposure score + history (§8.1). Proven by the
extended smoke: 12 findings scored/explained, re-scan dedups, ownership + exposure +
export all work; audit chain intact; funnel fires started/completed_scan + confirmed.
Deferred within M2: BullMQ async workers + source health checks, internal labeling tool,
evaluation harness/benchmark set (§9).

### Data import/export (requested)  ✅ DONE
`GET /account/export` → full account JSON (audited, rate-limited). `POST /identities/import`
→ bulk signal import (accepts raw payload, an identity snapshot, or a full export file —
round-trips). `POST /identities/parse-text` → text-only résumé parsing → suggestions the
user approves (never auto-saves; honors the image-extraction guardrail). UI on the Identity
page: Export JSON / Import from JSON / paste-text-to-extract.

### M3 — Risk + action + evidence  ✅ CORE COMPLETE (verified end-to-end)
Built: action workflows (keep/monitor/make_private/request_removal) with generated steps +
copy-paste removal email template (every string run through `assertNoRemovalGuarantee`);
before-screenshot evidence via ScreenshotProvider + request-copy, all hashed + timestamped;
approve / complete-step / add-after-evidence; **verification** re-check → Verified Removed /
Unverifiable / Reappeared / Still Present (real fetch with text-match; deterministic
simulation in mock mode tied to workflow state) → updates finding status + exposure +
fires `verified_first_removal`; **graph** "connected to this finding" via the entity
adjacency (§6.4). UI: Actions page (steps checklist, template copy, hashed evidence list,
approve/verify/add-evidence), findings "Start removal"/"Monitor" wired to create actions.
Proven by the smoke (action → template + before-evidence → approve → verify removed →
graph). The full §2.2 activation funnel now fires end-to-end. Risk/exposure persistence
done in M2. Deferred: real S3 binary evidence upload (currently URL/note evidence).

### M4 — Verification + monitoring + billing + admin  ✅ CORE COMPLETE (built by 5 parallel agents)
Built via multi-agent fan-out (one agent per module, disjoint files; integrated centrally):
- **monitoring**: weekly rule + manual re-run (reuses discovery), new-exposure **alerts**, Alerts page.
- **reporting**: weekly **digest** (new findings, top risks, actions completed, exposure trend) +
  guardrail-checked digest email, Reports page.
- **billing**: Stripe **stub** behind a gateway interface (real adapter drops in) — upgrade
  (fires `upgraded_to_paid`), self-service cancel, concierge SKU, webhook; Billing page.
- **admin**: anonymized metrics + **activation-funnel report** (feature #12), source registry,
  jobs, escalations, and **break-glass** (justification required, audited, user notified via alert);
  Admin page (role-gated).
- **labeling**: internal labeling tool + **precision-@-high-confidence eval harness** (§9); page (staff-gated).
Verification re-check was built in M3. RBAC enforced (owner blocked from admin/labeling → 403).
Smoke now covers monitoring + report + billing upgrade + RBAC; **the full §2.2 activation funnel
fires end-to-end** (visited → upgraded_to_paid). Deferred: real Stripe keys, scheduled (cron)
monitoring + auto digest send, BullMQ async workers, real S3 binary evidence, account-delete.

> Setup: see README "Getting started" (broker seed: 35 curated brokers + source-type rows).

## Since then (hardening, 2026-08 → 2026-11)

- **Async jobs:** scans always run off the request (`POST /discover/start` → 202 +
  jobId, polled progress, cancel, per-identity lock, daily cap, stale-job reaper).
  `JOBS_MODE=inline` runs them in-process with an in-process scheduler; `redis` uses
  BullMQ and `src/worker.ts`. Sweeps: monitoring, weekly digest, re-listing
  re-verification (30 days), stuck removal-submission reaper, account purge, source
  health — defined once in `shared/jobs/processors.ts`.
- **Real providers:** SerpAPI / Brave / DuckDuckGo search; HIBP breaches + pastes +
  catalogue, LeakCheck; EmailRep, Holehe; Shodan; Postmark / Resend email; HTML page
  snapshot. Production refuses to boot on any mock provider or without S3.
- **Matching + scoring:** result-level match verification (word-boundary names, US-only
  phones), indicator-driven risk sub-scores, exposure score from per-finding sub-scores
  with `GET /exposure/summary`; only verified removals count. Reappearance detection.
- **Removal + verification:** honest derived status (`displayStatus`, deadline day
  counter), broker-reply classification, crash-safe agent submission (`submitting`
  claim + reaper, never auto-resent), breach/paste findings `not_applicable`,
  SSRF-safe streamed capped re-checks, explicit simulated mode for mock data only,
  `triggeredBy: 'system'` for scheduled/webhook re-checks (audited as system, no
  funnel events).
- **Security:** HMAC audit chain, single-use TOTP, Origin/Referer CSRF check, auth
  rate limits, strict proxy trust, CSP. CI runs typecheck, tests, web build, migrate,
  DB tests and the smoke.
- **Storage + account:** S3/MinIO evidence and résumé uploads (PDF/DOCX, text-only),
  self-service deletion with 7-day grace and purge.
- **Web:** dark/light design system (`apps/web/DESIGN.md`), app shell with command
  palette, pages being rebuilt on it.

## Still open

- Billing is a Stripe stub (checkout upgrades without payment; webhook unverified).
- Dependency advisories (audit F19); CI audit is report-only.
- Redis mode has no test against a live queue.
- High risk band is rarely reachable with the §8 weights on self profiles.
- Agent-assisted submission stays gated off pending legal sign-off.
- OpenSearch unused; tail-truncation anchor for the audit chain not built.
