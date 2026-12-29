# Security Policy

TwinID handles highly sensitive personal identity data. Security is the foundation of the product, not a feature. This file is a living document; keep it current.

## Responsible disclosure

If you believe you have found a security vulnerability, email **security@twinid.example** with details and reproduction steps. We commit to:

- Acknowledging your report within 3 business days.
- Providing a remediation timeline once triaged.
- A safe-harbor commitment: good-faith research conducted under this policy will not result in legal action.

Do not access, modify, or exfiltrate data belonging to other users. Do not run automated scanning that degrades service.

## Security controls enforced in code

- **Field-level encryption:** AES-256-GCM on all `[ENC]` columns (`apps/api/src/shared/crypto/field-encryption.ts`). The key (`FIELD_ENCRYPTION_KEY`) must decode to exactly 32 bytes; the placeholder value is refused. Encrypt on write / decrypt on read, in the repository layer only.
- **Authentication:** Argon2id password hashing, TOTP MFA, WebAuthn passkeys; sessions are opaque tokens, stored server-side as hashes, and revocable (DB-backed). TOTP codes are single-use: the last accepted time step is persisted (`users.mfa_last_step`) and a code at or before it is refused, closing the in-window replay gap.
- **Authorization:** RBAC (`owner`, `support_agent`, `admin`). Support agents have **no** access to personal content without break-glass.
- **Break-glass:** admin access to a user's personal content requires a documented justification, is written to the tamper-evident audit log, and notifies the affected user.
- **Audit log:** append-only and **HMAC-chained** (`apps/api/src/shared/audit/audit-chain.ts`). Each row's hash is `HMAC-SHA256(AUDIT_HMAC_KEY, prevHash + payload)`; the key is held by the app process and never by the database role, so a DB-only compromise cannot forge or rewrite history. Never `UPDATE` or `DELETE` audit rows. (Residual: tail-truncation detection needs an external high-water-mark anchor — tracked for the ops layer.)
- **No personal data in audit rows.** Audit rows outlive account deletion, so `target_id` / `justification` carry row ids, categories and fixed text — never names, emails, phone digits or street addresses. Reference a person's detail by its row id (e.g. the phone attestation uses `target_type='identity_phone'`, `target_id=<phone row id>`), never by value. `shared/audit/pii-scan.ts` (`findPersonalDataInAudit`) checks rows for a known person's details; the smoke run applies it to every row it writes, and `phone-attestation.test.ts` pins the attestation entry. Exceptions by design: IP and user agent (stated in the Privacy Policy); the staff break-glass reason (free text, also sent to the user — do not put personal details in it); the staff-only Shodan lookup's domain. **History:** before 2026-11-26, `identity.phone_ownership_attested` rows recorded the attested number's **last four digits** in `justification`, and `removal.submitted_on_behalf` rows recorded the **authorized name**. Those rows are not rewritten (that would break the chain). Every pre-launch database must be reset (fresh migrate, no copied rows) before production so no production row contains them.
- **Rate limiting:** global 100 req/min per IP, tightened per route — auth endpoints (login, MFA verify, passkey, reset) 5/min, account export 5/min, discovery start 10/min, monitoring 10/min, removal submit 20/min.
- **Proxy trust:** the API trusts only the proxies named in `TRUST_PROXY` (an IP/CIDR list or preset; default `uniquelocal` in production, none in dev) — never a blanket "trust all" — so client IPs, and therefore IP-keyed rate limits, cannot be spoofed via `X-Forwarded-For`.
- **Cookies:** the session cookie is `HttpOnly`, `SameSite=Lax`, and `Secure` by default in production; any internet-facing non-prod env sets `COOKIE_SECURE=true` explicitly.
- **CSRF (defence in depth):** every non-GET/HEAD/OPTIONS request must carry an `Origin` (or, failing that, `Referer`) equal to `WEB_BASE_URL` or a `CSRF_TRUSTED_ORIGINS` entry; `Origin: null` is refused. In production (`CSRF_REQUIRE_ORIGIN`) a cookie-bearing request with neither header is refused too; requests without a session cookie and without origin headers (non-browser clients) are allowed because they carry no ambient authority. The two machine webhooks (`/webhooks/email/inbound`, secret-verified; `/billing/webhook`, a stub) are exempt (`apps/api/src/shared/authz/csrf.ts`).
- **Security headers:** helmet on the API; the web app ships CSP (with `frame-ancestors 'none'`), `X-Frame-Options: DENY`, HSTS, `nosniff`, Referrer-Policy, and Permissions-Policy on every response (`apps/web/next.config.js`).
- **SSRF guard:** verification re-checks and page snapshots fetch untrusted URLs only through `apps/api/src/shared/providers/safe-fetch.ts`: http(s) only, no URL credentials, the host is resolved once and every address must be public (private, loopback, link-local/metadata, CGNAT, reserved ranges refused), the socket is pinned to the vetted address (no DNS rebinding), redirects are never followed, and the body is streamed under a byte cap and one overall deadline (`VERIFY_MAX_BYTES`, `VERIFY_TIMEOUT_MS`).
- **Broker directory:** every record keeps where each fact came from (curated list, workbook, state registry, staff) with URL and date, and an append-only change history (who, what, when, why); staff edits, verifications, suggestion decisions, imports and exports also go to the audit chain. Staff endpoints require the `admin` role. The monitor fetches opt-out pages through the same SSRF-safe fetcher and vets every redirect hop. The re-import URL is server configuration, never user input. CSV exports neutralise spreadsheet formulas. Outcome figures are counts only, shown to users from 5 requests up.
- **Fail-fast configuration:** in production the API and worker refuse to boot without `SESSION_SECRET`, `INBOUND_WEBHOOK_SECRET`, and `AUDIT_HMAC_KEY`, and refuse any mock provider (mock search/breach/account data is fabricated, mock email silently drops mail), any provider name without an adapter or its key, and a missing `S3_ENDPOINT` (`apps/api/src/shared/providers/production-guard.ts`); the factory independently refuses to construct a mock in production. Verification has no simulated path in production. Outbound provider calls carry timeouts (`PROVIDER_TIMEOUT_MS`).
- **Logging hygiene:** cookies, authorization headers, and API keys are redacted from logs; 4xx rejections are logged with request IDs for correlation.
- **Consent:** enforced server-side before any discovery in a category; revocable; every change is audited. `property_records` and `business_records` default to OFF like every other category; no property or business query is planned without them.
- **Government ID numbers are never collected.** TwinID does not ask for, collect or store Social Security numbers (or passport, driver's licence or tax ID numbers). Government-ID exposure is inferred only from breach data-class labels (e.g. HIBP "Social security numbers") and from patterns in public result text; the number itself is never stored or displayed. IRS records are not public and are never queried.
- **Property street addresses are field-encrypted.** `identity_properties.address_line1` is an `[ENC]` column (AES-256-GCM, like phone and date of birth), decrypted only in memory. It is never logged, never written to `discovery_queries` (query rows record `property:<id>`), never written to the audit log (entries carry row ids only), and `finding_entities` stores only a masked form with the house number hidden (`••• Oak Hollow Dr`); the weekly digest email hides the house number too. City, state and ZIP are stored in the clear. Note that a finding's title/snippet is public page text copied as-is (as for every finding), so a property record found on the web still shows the address it was found under. The street line is sent to the configured search provider to run the search, exactly as names, emails and phone numbers are.
- **Own records only.** Businesses and properties are the account owner's own. Other owners, officers, agents, relatives or neighbours named on a record are never queried, extracted or stored as entities.

## Deployment & process requirements

These are required posture, not (yet) all enforced by code in this repo:

- **Encryption in transit:** TLS 1.3 at the edge. **At rest:** provider-managed AES-256 in addition to the application field-level encryption above.
- **Secrets:** stored in a managed secret store. Never commit secrets. `.env` is git-ignored; only `.env.example` is tracked.
- **MFA** required for admin accounts and evidence access.
- **Supply chain:** dependencies are locked via the pnpm lockfile. CI (`.github/workflows/ci.yml`) runs `pnpm audit --prod --audit-level high` and fails the build on a finding; accepted exceptions must be listed in `pnpm.auditConfig.ignoreCves` and explained in `docs/DEPENDENCY_NOTES.md` (none at present). No SBOM generation yet.

## Current posture — audit

The full adversarial audit is **`analysis/AUDIT_2026-08-08.md`** (findings F01–F62).
Status as of 2026-11-25: closed since the audit — HMAC audit chain (F18), auth rate
limits (F17), proxy trust (F16), CSP/security headers (F45), SSRF + unbounded fetch
(F41), fail-fast and no-mock-in-production providers (F09), production entrypoint
(F20), log redaction (F50), health/readiness + graceful shutdown (F49), CI (F21),
TOTP single use (F42), CSRF defence in depth (F46), crash-safe removal submission
(F07), async jobs + scheduler (F02/F03/F04/F24), reachable `reappeared` state (F13).
Dependency advisories (F19) are closed and gated in CI. Still open: billing webhook signature verification
(F26/F58 — billing is a stub), audit-chain tail-truncation anchor, and the single
global audit advisory lock (F08 — kept on purpose: it is what gives the chain one total
order; the reasoning is in `apps/api/src/shared/audit/audit-service.ts`).

## Hard product guardrails (see `apps/api/src/shared/guardrails.ts`)

These are invariants enforced in code. Changing them requires legal sign-off:

- US-only signups in this release.
- Only `self` identity profiles (no family, minor, or executive profiles).
- Discovery only on the verified account owner's own identity.
- Text-only resume extraction (no image/photo/biometric processing).
- Never accept third-party platform passwords or tokens.
- No removal-guarantee language anywhere in copy or generated templates.
- Never advise a false document. Where a broker asks for ID, TwinID says so and suggests covering what is not needed on the person's own real document. The admin edit endpoint refuses instructions that suggest a fake, random or someone else's ID or photo (`modules/directory/directory.service.ts` `assertConsistent`).

## Agent-assisted removal — legal gate

Per **`analysis/DECISION_auto_submission.md`**, TwinID can submit removal requests on the user's behalf as their authorized agent. This is an intentional, recorded supersession of the build brief's §3 "no automated submission" deferral — and it is **gated off by default**: `REMOVAL_AGENT_SUBMISSION_ENABLED=false` until legal sign-off on:

1. **Authorized-agent compliance** (CCPA/CPRA §1798.135 and state equivalents): signed authorization plus consumer identity verification before acting as agent.
2. **Validated per-broker contacts** — sending uses the broker directory's contact address and falls back to a `privacy@<host>` guess when it has none. Before enabling, require a *verified* directory record and drop the guess.
3. **Deliverability + inbound infrastructure** — an authenticated sending domain (SPF/DKIM/DMARC) and an inbound-parse webhook bound to the reply domain.
4. **Legal review** of agent ToS, broker ToS compatibility, and consumer disclosures.

Guardrails that remain in force regardless of the flag: submission requires an active opt-in `removal_authorization` **and** per-action user approval; agent submission is restricted to registry brokers with an opt-out URL (non-broker findings are refused); all generated copy still passes `assertNoRemovalGuarantee`; authorization, submission, and every inbound broker reply are written to the audit chain; the inbound webhook is secret-verified (`INBOUND_WEBHOOK_SECRET`). The manual user-sends flow is unaffected by the flag.

## Breach notification runbook (72-hour clock)

On suspicion or confirmation of a personal-data breach:

1. **Detect & declare.** Open an incident; assign an incident commander. Start the clock.
2. **Contain.** Revoke compromised credentials/sessions; isolate affected systems; preserve logs and evidence.
3. **Assess.** Determine what data, which users, and what scope. Consult the audit log.
4. **Notify.** Notify affected users and any required regulators within applicable deadlines (target: within 72 hours of becoming aware). Use legal counsel for jurisdiction-specific obligations.
5. **Remediate.** Patch the root cause; rotate secrets; restore from clean state.
6. **Review.** Post-incident review; update controls; document lessons learned.

Keep contact details for legal counsel, cyber-insurance carrier, and any data-protection authority on file with the incident commander.

## Data retention & user controls

Users can delete identity attributes, reference data, uploaded résumés (the stored
object is deleted before the row; a storage error leaves both and returns 503), and
findings state; export everything held about the account as one JSON document
(`GET /account/export`, audited, 5/min — `exportVersion` 2 with a `sections` map; stored
files are listed with owner-only, audited, attachment-only download routes
`GET /evidence/:id/file` and `GET /identities/documents/:id/file`) and import it back
(`POST /identities/import` accepts the export file); and delete their account themselves
(`POST /account/delete`): sessions are revoked at once and no new session can start
(password sign-in answers `deletion_scheduled` after a correct password so the login page
can offer the cancel; passkey sign-in is refused); the request can be cancelled with the
password (+ TOTP) during the 7-day grace period (`POST /account/delete/cancel`); then the
scheduled purge deletes the account's stored objects (résumés, page snapshots, evidence
uploads — enumerated from `identity_documents.file_url` and `evidence.storage_url`) and
only after all are gone deletes its rows. A storage failure defers that account to the
next run with its rows intact, so no file is orphaned; the purge is audited with counts
only. Signup requires an 18+ attestation (`users.age_confirmed_at`, `auth.age_attested`).
