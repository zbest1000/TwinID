# TwinID — MVP Build Brief for an AI Engineering Agent

> **Read this entire document before writing any code.** This is the authoritative build specification. Where it conflicts with any other TwinID document, this document wins. It already contains every decision you need — do not ask for clarification on choices marked DECIDED, and do not substitute alternatives. Build exactly the MVP scoped here. Do not build deferred features even if they seem easy or related.

---

## 0. How to use this document

You are building the **MVP only**: a US-only, English-only, single-persona web application. The persona is a privacy-conscious professional aged 28–55 in the United States.

Three rules govern everything you do:

1. **The matching engine is the product.** Spend disproportionate care on identity resolution accuracy. A scan that returns garbage kills the product.
2. **Never build a deferred feature.** Section 3 lists hard prohibitions. Treat them as compile-time errors. If a task seems to require one, stop and flag it.
3. **Consent, audit, and security are not optional polish.** They are load-bearing. Build them as you build each feature, not afterward.

---

## 1. Product in one paragraph

TwinID builds a confirmed inventory of a person's public online footprint. The user enters their own identity details, consents to specific search categories, and TwinID discovers public findings (search results, forum posts, blog comments, breach records, data broker listings). Each finding gets a confidence score (is this really you?) and a risk score (does this matter?). The user confirms ownership, decides what to do (keep, monitor, request removal), follows a guided workflow, and TwinID verifies whether removal worked and monitors for new exposure. TwinID never promises to erase you from the internet. It promises visibility, control, evidence, and verification.

---

## 2. MVP scope — build exactly this

### 2.1 Features to build

1. **Auth**: email + password, TOTP MFA, passkey (WebAuthn) support. Email verification required. Session management with secure cookies.
2. **Identity profile**: text-input only. Names, previous names, aliases, usernames, emails, phone numbers, cities lived in, employers, schools, social profile URLs. Full CRUD.
3. **Resume upload (text parsing only)**: accept PDF/DOCX, extract text, parse out names/emails/employers/schools/dates, show extracted data to user for approve/edit/reject before saving. Allow deletion of the original file. **No image extraction, no headshot processing.**
4. **Consent system**: granular per-category consent toggles (search engines, forums, blogs, breach data, data brokers). Scans cannot run on a category without active consent. Consent is revocable and every grant/revoke is audit-logged.
5. **Discovery**: generate queries from identity data; run jobs against (a) a search API provider, (b) forum/blog public indexes via the same search API with site filters, (c) Have I Been Pwned for breach data, (d) a curated registry of 15–25 high-visibility US data brokers.
6. **Findings inventory**: list view with filters (source type, risk level, confidence level, status, date). Each finding shows source, URL, snippet, content type, confidence score, risk score, plain-language match explanation, and a server-captured screenshot.
7. **Confidence scoring**: rule-based weighted model (Section 7). Adjustable weights via config.
8. **Risk scoring**: six-category model (privacy, security, reputation, employment, family, executive) with a weighted composite and a human-readable explanation (Section 8).
9. **Ownership confirmation**: user marks each finding Mine / Not Mine / Unsure. Feedback is stored and feeds suppression logic (Section 7.4).
10. **Action workflows**: keep, monitor, make-private (instructions only), request-removal (guided). Generated email templates and copy-paste instructions. User-tracked status. User uploads their own after-evidence. **No automated submission to third parties in MVP.**
11. **Evidence**: server-side screenshot capture (before), hash + timestamp, stored encrypted. User-uploaded after-evidence.
12. **Verification**: re-check finding URL for HTTP status, presence of identifying text, and search snippet. Status: Verified Removed / Unverifiable / Reappeared / Still Present.
13. **Monitoring**: scheduled weekly re-scan; detect new findings and reappearances; trigger email alerts.
14. **Reporting**: a single weekly email digest (new findings, top risks, actions completed, exposure score change).
15. **Exposure score**: 0–100 composite, higher = safer. Trend over time. Category breakdown.
16. **Billing**: Stripe. One paid tier at $14.99/mo. A one-time $199 "concierge" SKU (just a purchasable flag + internal task; no automation).
17. **Admin**: internal-only views for job queues, source registry health, escalations, anonymized metrics. Admin access to any user's personal content requires break-glass justification and is audit-logged and surfaces a notification to the user.
18. **Internal labeling tool**: a separate internal UI where the team reviews findings against identity data and labels true/false/ambiguous, feeding matching-engine evaluation (Section 9).

### 2.2 Activation funnel — instrument from the first commit

Emit analytics events for every step: visited → started scan → completed identity entry (≥3 signals) → completed initial scan → reviewed first finding → confirmed first finding → created first action → verified first removal → upgraded to paid. Store events in a way you can build a funnel report. This instrumentation is a hard requirement, not a nice-to-have.

---

## 3. HARD PROHIBITIONS — do not build these in MVP under any circumstances

These are deferred for regulatory and legal reasons. Building any of them in the MVP is a defect. If a task appears to require one, stop and flag it instead of implementing.

- **No image/photo discovery, no reverse-image search, no facial recognition, no biometric processing of any kind.** Resume parsing is text-only; if a resume contains a photo, ignore it.
- **No family or minor profiles.** The only `profile_type` value in MVP is `self`. Do not build child/spouse/parent profiles. Do not accept identity data for anyone other than the account owner.
- **No executive-tier intelligence features**, no monitoring of third parties, no doxxing-style aggregation.
- **No automated social media login, posting, deletion, or modification.** Never accept third-party platform passwords. Never automate actions against a platform.
- **No automated submission of removal requests to brokers or sites.** MVP generates templates and instructions; the user sends them. Tracking is user-driven.
- **No dark web / breach-marketplace crawling.** Breach data comes only from the licensed HIBP API. Never display breached passwords.
- **No discovery on a person who is not the verified account owner.** Do not let a user run scans on someone else's identifiers.
- **No EU/UK users in MVP.** Geo-block account creation to US only. English only. Single US cloud region.
- **No guarantees of removal** anywhere in copy, UI, or generated templates.
- **No dark patterns**: cancellation must be self-service and as easy as signup; renewals clearly disclosed; no pre-checked consent boxes.
- **No selling, sharing, or advertising use of user data.** Ever.

When you encounter ambiguity about whether something falls under a prohibition, treat it as prohibited and flag it.

---

## 4. Technology stack — DECIDED

- **Frontend**: Next.js (App Router) + React + TypeScript + Tailwind CSS + shadcn/ui.
- **Backend**: Modular monolith. Node.js with TypeScript (NestJS or a structured Express/Fastify layout). REST API. Organize code by domain module (auth, identity, discovery, findings, risk, actions, verification, monitoring, notifications, reporting, billing, admin) so services can be split out later.
- **Database**: PostgreSQL. Use it for relational data AND the identity graph via adjacency tables (Section 6.4). Add the `pgvector` extension now even though MVP scoring is rule-based — it will be used in V1.
- **Cache / queue**: Redis with BullMQ for background jobs.
- **Search index**: OpenSearch for fast finding search.
- **Object storage**: S3-compatible (AWS S3) for screenshots and evidence, with server-side encryption and per-object access control.
- **Screenshot service**: BUY for MVP — use a managed headless-browser API (e.g., Browserless or ScrapingBee). Wrap it behind an internal `ScreenshotService` interface so it can be swapped for self-hosted Playwright in V1.
- **Search/discovery API**: use a commercial search API (e.g., Bing Web Search API or SerpAPI) behind a `SearchProvider` interface. Never operate your own crawler against social platforms.
- **Breach data**: Have I Been Pwned commercial API only.
- **Auth**: implement with a vetted library (e.g., Lucia, Auth.js, or equivalent) — do not hand-roll password hashing or session logic. Use Argon2id for password hashing.
- **Payments**: Stripe (Checkout + Billing + Customer Portal for self-service cancellation).
- **Email**: a transactional provider (e.g., Postmark or SES).
- **Observability**: OpenTelemetry traces, Prometheus metrics, Sentry for errors, structured JSON logs.
- **Deployment**: Docker containers on a managed platform (e.g., AWS ECS/Fargate or Render) for MVP. Managed Postgres, managed Redis, managed object storage. Kubernetes is explicitly out of scope for MVP.
- **Infra region**: a single US region. No multi-region.

Wrap every external dependency (search, screenshots, breach data, email) behind an internal interface so providers can be swapped without touching domain logic.

---

## 5. Architecture and module layout

Build a modular monolith. Suggested top-level structure:

```
/apps
  /web            Next.js frontend
  /api            Node/TS backend (modular monolith)
/packages
  /db             Prisma/Drizzle schema + migrations
  /shared         shared types, DTOs, validation schemas (zod)
  /jobs           BullMQ job definitions and workers
/infra            IaC, docker-compose for local dev
```

Backend domain modules, each with its own controllers, services, and repository layer:

`auth`, `identity`, `consent`, `discovery`, `findings`, `graph`, `risk`, `actions`, `verification`, `monitoring`, `notifications`, `reporting`, `billing`, `admin`, `labeling`.

Cross-cutting concerns implemented as shared middleware/services: `audit` (append-only audit log), `authz` (RBAC), `crypto` (field-level encryption), `events` (analytics funnel events).

---

## 6. Data model

Use this schema. All tables include `id` (UUID), `created_at`, `updated_at`, and where relevant `deleted_at` for soft delete. All timestamps are UTC. Apply field-level encryption (AES-256) to the fields marked **[ENC]**.

### 6.1 Accounts and identity

**users**: id, email (unique), password_hash, mfa_enabled, mfa_secret **[ENC]**, account_status (active/suspended/deleted), email_verified_at, created_at, updated_at, deleted_at.

**user_profiles**: id, user_id (FK), display_name, timezone, plan_type (free/paid), concierge_purchased (bool), onboarding_status, created_at, updated_at.

**identities**: id, user_id (FK), profile_type (**MVP: always `self`**), legal_first_name, legal_middle_name, legal_last_name, preferred_name, date_of_birth **[ENC, optional]**, created_at, updated_at. *Enforce one identity per user in MVP; the table supports more for later phases but the app must reject non-`self` types.*

**identity_aliases**: id, identity_id (FK), alias_type (nickname/previous_name/username/handle), value, confidence, user_verified, created_at.

**identity_emails**: id, identity_id (FK), email, is_primary, verified, historical, created_at.

**identity_phones**: id, identity_id (FK), phone_number **[ENC]**, country_code, is_primary, historical, verified, created_at.

**identity_locations**: id, identity_id (FK), city, state, country (MVP: US only), start_date, end_date, current, confidence.

**identity_employers**: id, identity_id (FK), employer_name, title, start_date, end_date, current, source.

**identity_schools**: id, identity_id (FK), school_name, degree, start_date, end_date, source.

**identity_documents**: id, identity_id (FK), document_type (resume/cv), file_url, parsed_text **[ENC]**, extraction_status, created_at. *Original file deletable by user.*

### 6.2 Consent and sources

**consent_grants**: id, user_id (FK), category (search_engines/forums/blogs/breach/data_brokers), granted (bool), granted_at, revoked_at. *Every change writes an audit log entry.*

**source_registry**: id, source_name, source_type, base_url, api_available, removal_supported, opt_out_url, recheck_interval_days, risk_category, health_status (healthy/degraded/down), last_health_check_at, success_rate.

### 6.3 Discovery and findings

**discovery_jobs**: id, identity_id (FK), job_type, status (queued/running/completed/failed/cancelled), started_at, completed_at, error_message, created_by.

**discovery_queries**: id, job_id (FK), query_text, source_type, status, results_count, created_at.

**findings**: id, identity_id (FK), source_id (FK), source_url, title, snippet, content_type, confidence_score (0–100), risk_score (0–100), ownership_status (unreviewed/mine/not_mine/unsure), finding_status (new/monitoring/action_pending/action_in_progress/removed/failed/ignored/escalated), discovered_at, last_checked_at, query_id (FK — which query found it), content_hash (for dedup).

**finding_entities**: id, finding_id (FK), entity_type (name/email/username/phone/employer/school/location), entity_value, confidence, created_at. *These are the signals that produced the match; used for explanations and suppression.*

**risk_scores**: id, finding_id (FK), privacy_risk, security_risk, reputation_risk, employment_risk, family_risk, executive_risk, overall_risk, explanation, created_at.

### 6.4 Identity graph (Postgres adjacency tables)

Implement the graph in Postgres for MVP — no separate graph DB.

**graph_nodes**: id, identity_id (FK), node_type (person/email/phone/username/employer/school/domain/account/post/comment/mention/breach_record/broker_record/finding), node_ref_id (FK to the source row, polymorphic), label, created_at.

**graph_edges**: id, identity_id (FK), from_node_id (FK), to_node_id (FK), edge_type (owns/uses/posted/commented/appears_in/mentions/worked_for/attended/found_on/removed_by/verified_by), weight, created_at.

Provide graph queries via recursive CTEs (e.g., "all findings within two degrees of a given email node"). This powers the V1 Twin Map; in MVP it powers the match explanations and the "everything connected to this email" view.

### 6.5 Actions, evidence, monitoring, alerts, audit

**actions**: id, finding_id (FK), action_type (keep/monitor/make_private/request_removal), action_status, user_approved (bool), created_at, updated_at.

**action_steps**: id, action_id (FK), step_order, title, instructions, status, completed_at.

**evidence**: id, finding_id (FK), action_id (FK, nullable), evidence_type (screenshot_before/screenshot_after/html_snapshot/request_copy/verification_result), storage_url, hash, captured_at, description.

**monitoring_rules**: id, identity_id (FK), rule_type, frequency (weekly in MVP), enabled, last_run_at, next_run_at.

**alerts**: id, identity_id (FK), alert_type, severity, title, message, read_at, created_at.

**audit_logs** (append-only, tamper-evident — chain each row's hash to the previous): id, user_id, identity_id, actor (user/admin/system), action, target_type, target_id, ip_address, user_agent, justification (for admin break-glass), prev_hash, row_hash, created_at.

**analytics_events**: id, user_id (nullable), session_id, event_name, properties (jsonb), created_at.

---

## 7. Matching engine (confidence scoring) — the core of the product

### 7.1 Pipeline

For each identity, run these stages:

1. **Normalize**: lowercase emails; strip punctuation; normalize US phone formats to E.164; generate name variants (nicknames, initials, hyphenation); generate username variants.
2. **Generate queries**: full name; name + city; name + employer; name + school; exact email; username; username + platform; "name" + "resume"; domain. Store which query produced each finding.
3. **Select sources**: only categories with active consent and a healthy source registry entry.
4. **Collect**: snippet, URL, screenshot, metadata, source context.
5. **Dedup**: by normalized URL and by `content_hash`.
6. **Extract entities**: pull names, emails, usernames, phones, employers, schools, dates from each result into `finding_entities`.
7. **Score confidence**: weighted model below.
8. **Score risk**: Section 8.
9. **Route to review queue**: write the finding; emit funnel event.

### 7.2 Confidence model (rule-based, config-driven)

Each matched signal contributes points; sum and cap at 100. Store weights in config so they're tunable without a deploy.

| Signal | Points |
|---|---|
| Exact email match | 30 |
| Unique username match with supporting context | 20 |
| Full name match | 15 |
| Employer match | 10 |
| Location (city) match | 10 |
| School match | 5 |
| Multiple corroborating signals bonus | +10 |

Always attach the contributing signals to the finding so the explanation can say exactly why it matched.

### 7.3 Confidence bands

- **Very High 95–100**: likely the user; still requires confirmation before any action.
- **High 80–94**: strong; prioritize on dashboard.
- **Medium 60–79**: needs review.
- **Low <60**: never triggers any action; show only in a low-confidence section.

### 7.4 Feedback and suppression

When a user marks a finding Not Mine, record the signal vector. If the same distinctive signal (e.g., a specific username or domain) produces ≥3 Not-Mine confirmations, automatically suppress or downgrade future findings carrying that signal for that identity within 24 hours. Surface a "we hid N likely-false matches" note so suppression is transparent.

### 7.5 Disambiguation guardrail

Never present a name-only match above Medium confidence. For common names, require at least one strong signal (email/username) or two medium signals before exceeding Medium. When in doubt, label "low confidence — please confirm" rather than guessing.

---

## 8. Risk scoring

Each finding gets six sub-scores (0–100) and a composite. Each sub-score is driven by detectable indicators; attach a plain-language explanation.

Indicators (non-exhaustive):
- **Privacy**: home address, phone number, DOB, location patterns.
- **Security**: breached email/username, public answers to common security questions (pet names, maiden names), public employer detail useful for social engineering.
- **Reputation**: offensive/controversial public content, heated public arguments, explicit content.
- **Employment**: content inconsistent with a professional brand, public conflicts with employers.
- **Family**: (MVP scores this but, because family profiles are prohibited, only on the self-identity's own data) — family names, home location co-occurrence.
- **Executive**: minimal in MVP; score low/zero.

**Composite** (default weights; make config-driven and overridable per user segment later):

```
overall = privacy*0.30 + security*0.25 + reputation*0.20
        + employment*0.10 + family*0.10 + executive*0.05
```

Explanation example to generate: "Marked high privacy risk because it shows your phone number and city on a public forum profile."

### 8.1 Exposure score (0–100, higher = safer)

Compute from: count of confirmed high-risk findings (more = lower score), unresolved item count, credential exposure, address exposure, broker exposure, and verification success rate. Recompute on each scan and after each verified removal. Store history for the trend chart.

---

## 9. Matching-engine evaluation (build the harness with the engine)

- **Internal benchmark set**: synthetic + consented identities with known ground truth. Regression-test every matching-engine change against it; block merge if precision at any confidence band drops >1 point.
- **Disambiguation set**: deliberately ambiguous common-name cases; measure precision under hardest conditions.
- **Production feedback corpus**: every Mine/Not-Mine/Unsure with its signal vector.
- **Targets for MVP**: precision ≥0.92 at confidence ≥80; recall ≥0.70; calibration within ±10 points.
- **Internal labeling tool** (feature #18): lets the team label findings true/false/ambiguous and tag examples into the sets. Build it in the same milestone as the matching engine, not later.

---

## 10. API surface (REST)

Standard envelope on every response: `{ "data": ..., "error": ..., "request_id": ..., "timestamp": ... }`.

```
Auth:        POST /auth/register, /auth/login, /auth/logout,
             POST /auth/mfa/setup, /auth/mfa/verify,
             POST /auth/passkey/register, /auth/passkey/authenticate,
             POST /auth/password/reset, POST /auth/email/verify
Identity:    GET/POST /identities, GET/PATCH/DELETE /identities/{id},
             POST /identities/{id}/aliases|emails|phones|locations|employers|schools|documents
Consent:     GET /consent, PATCH /consent
Discovery:   POST /discover/start, GET /discover/jobs, GET /discover/jobs/{id},
             POST /discover/jobs/{id}/cancel
Findings:    GET /findings (filterable), GET /findings/{id},
             PATCH /findings/{id}/ownership, PATCH /findings/{id}/status,
             GET /findings/{id}/evidence, GET /findings/{id}/graph
Actions:     POST /actions, GET /actions, GET /actions/{id}, PATCH /actions/{id},
             POST /actions/{id}/approve, POST /actions/{id}/complete-step,
             POST /actions/{id}/evidence
Verify:      POST /verification/start, GET /verification/{id}, POST /verification/{id}/retry
Exposure:    GET /exposure/score, GET /exposure/history
Reports:     GET /reports/weekly
Billing:     POST /billing/checkout, POST /billing/portal, POST /billing/webhook (Stripe)
Admin:       GET /admin/jobs, GET /admin/source-registry,
             PATCH /admin/source-registry/{id}, GET /admin/escalations,
             POST /admin/break-glass (requires justification; audited; notifies user)
Labeling:    GET /labeling/queue, POST /labeling/{finding_id}/label
```

Validate all inputs with zod (or equivalent) at the boundary. Enforce authz on every endpoint. Rate-limit discovery and export endpoints aggressively.

---

## 11. Background jobs (BullMQ)

Job types: `identity_parse`, `discovery`, `screenshot_capture`, `risk_classification`, `verification`, `monitoring`, `report_generation`, `notification`.

Every job must support: retry with backoff, dead-letter queue, structured error logging, progress reporting, cancellation, and idempotency (use `content_hash` and dedup so re-runs don't duplicate work or cost).

---

## 12. Security and compliance requirements (build alongside features)

- TLS 1.3 in transit; AES-256 at rest; field-level encryption on the **[ENC]** fields.
- MFA required for admin accounts and for the concierge/paid flows touching evidence.
- RBAC roles: `owner`, `support_agent`, `admin`. Support agents have NO access to personal content without break-glass (documented justification, time-boxed, user-notified, audit-logged).
- Append-only, hash-chained audit log for: login, identity changes, discovery start, finding review, action approval, evidence access, report export, admin access, account deletion, consent changes.
- Consent required before any scan in a category; revocable; enforced server-side.
- User self-service privacy controls: delete any identity attribute, delete documents, delete findings, delete evidence, export all account data (JSON), delete account (with grace-period purge).
- Secrets in a managed secret store; never in code or env files committed to git.
- Dependency scanning + SBOM in CI; locked dependencies; CSP and secure headers on the web app.
- Breach-notification runbook with a 72-hour clock (document it; you don't build it, but leave a `SECURITY.md`).
- Geo-block signup outside the US.
- No third-party platform passwords ever stored or requested.

---

## 13. Build sequence (milestones with acceptance criteria)

Build in this order. Do not start a milestone before the previous one's acceptance criteria pass.

**M1 — Foundation (Weeks 1–4)**
Auth (email+password, MFA, passkey, verification), user/identity data model, consent system, audit log, analytics event pipeline, CI with dependency scanning, local docker-compose dev env.
*Accept when*: a user can register, verify email, enable MFA, create their self-identity with ≥3 signals, toggle consent, and every action appears in the audit log and as analytics events.

**M2 — Discovery + matching (Weeks 5–8)**
Source registry with health checks, discovery job framework, search API integration, HIBP integration, 15-broker registry, confidence scoring, entity extraction, dedup, findings inventory UI, ownership confirmation, suppression logic, internal labeling tool, evaluation harness.
*Accept when*: a scan produces deduplicated, scored findings with explanations; user can mark Mine/Not Mine/Unsure; suppression works; precision on the benchmark set ≥0.90 at high-confidence band; labeling tool functions.

**M3 — Risk + action + evidence (Weeks 9–10)**
Risk scoring (6 categories + composite + explanation), exposure score + history, action workflows (keep/monitor/make-private/request-removal), generated templates, server-side screenshot capture with hash+timestamp, user-uploaded after-evidence, graph adjacency tables + "connected to this email" view.
*Accept when*: every confirmed finding has a risk score and explanation; user can run each action type; before-screenshots are captured, hashed, and stored encrypted; exposure score computes and trends.

**M4 — Verification + monitoring + billing + launch (Weeks 11–12)**
Verification re-check job (status: Verified Removed/Unverifiable/Reappeared/Still Present), weekly monitoring schedule, email alerts, weekly digest report, Stripe paid tier + self-service portal, concierge SKU, admin views, security review + pen test, closed beta with 50 users.
*Accept when*: verification updates finding status with evidence; weekly scan detects new/reappeared items and emails the user; a user can subscribe and self-cancel; admin break-glass works and notifies the user; no critical security findings outstanding.

---

## 14. Copy and UX rules (enforce in the UI)

- Never use the words "erase," "guaranteed removal," "delete everything," or "disappear."
- Always show confidence and a plain-language match explanation on every finding.
- Never trigger a destructive or public-facing action without an explicit confirmation screen that shows: the item, the consequence, whether it's reversible, what login the user will need, estimated time, and the verification plan.
- Make "Not Mine" correction one click.
- Separate discovery from action visually; a user should never accidentally act while reviewing.
- Status must never be conveyed by color alone (accessibility).
- Target WCAG 2.1 AA: keyboard nav, screen-reader labels, high-contrast support, responsive layout.
- Cancellation must be as easy as signup (Stripe Customer Portal link, no retention dark patterns).

---

## 15. Definition of done for the MVP

The MVP is done when a privacy-conscious US professional can:

1. Register, verify email, enable MFA/passkey.
2. Build a self-identity profile and upload a resume that's parsed (text only).
3. Grant granular consent and run a discovery scan.
4. See deduplicated findings with confidence scores, risk scores, explanations, and before-screenshots.
5. Confirm ownership, with false matches suppressed over time.
6. Choose an action and follow a guided removal workflow with generated templates and evidence tracking.
7. Get a verification result on a removal.
8. Receive a weekly monitoring email when something new or reappeared is found.
9. See an exposure score with a trend.
10. Subscribe for $14.99/mo and cancel themselves without friction.

— and the team can:

11. Review and label findings in the internal tool and see precision/recall against the benchmark set.
12. See the full activation funnel from analytics events.
13. Trace any sensitive data access in the audit log.

And none of the Section 3 prohibitions exist anywhere in the codebase.
