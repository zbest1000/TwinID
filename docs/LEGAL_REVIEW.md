# Legal review: Privacy Policy, Terms of Service, Security page

The public pages are drafts written from what the code does on 2026-11-26. They do not
say "draft" publicly; this file is the reviewer's worksheet. Pages:

- `apps/web/app/privacy/page.tsx` → `/privacy`
- `apps/web/app/terms/page.tsx` → `/terms`
- `apps/web/app/security/page.tsx` → `/security`
- Register page: required "I am 18 or older" checkbox plus the consent line
  (`apps/web/app/register/page.tsx`: "By creating an account you agree to the Terms and
  acknowledge the Privacy Policy")

## 1. Placeholders to fill

| Placeholder | Where |
|---|---|
| `[Company legal name]` | Privacy §1, §11; Terms §1, §15 |
| `[Contact email]` | Privacy §1, §7 (rights requests), §11; Terms §15 |
| `[Postal address]` | Privacy §1, §11; Terms §15 |
| `[Security contact email]` | Security §9 (also replace `security@twinid.example` in `SECURITY.md`) |
| `[Effective date]` | Privacy, Terms (Effective), Security (Last updated) |
| `[Governing law / venue]` | Terms §14 |

## 2. Decisions for counsel (the code does not settle these)

1. **Age — resolved in code 2026-11-26.** Signup requires an attestation: the API's
   `registerSchema` takes `ageConfirmed: true` only (anything else → field error
   "Confirm that you are 18 or older to create an account."), `users.age_confirmed_at`
   records when (migration `0010_kind_pyro.sql`), and an `auth.age_attested` audit entry is
   written. No date of birth is collected for it. There is no other signup path (passkeys
   are added to an existing account). Counsel: confirm a self-attestation is sufficient
   for an adults-only service not directed to children. Accounts created before the
   migration have no attestation — pre-launch only; reset those environments.
2. **Stored files after account deletion — resolved in code 2026-11-26.** The purge
   deletes every object the account has in storage (résumé originals
   `resume/<identityId>/…`, page snapshots `snapshots/…`, evidence uploads
   `evidence/<findingId>/…`, found through `identity_documents.file_url` and
   `evidence.storage_url`) before the rows; if storage fails the account's rows are kept
   and the purge retries on the next run, so no file is left without a record
   (`account.service.ts` `purgeExpiredAccounts`). Résumé delete removes the object before
   the row and reports an error instead of leaving the file. The purge is audited with
   counts only. Privacy §6 now says files are deleted with the account. Note for counsel:
   a persistent storage outage delays the purge past 7 days (logged every run) rather than
   completing it partially.
3. **Export completeness / right to know — resolved in code 2026-11-26.** `GET
   /account/export` (`modules/account/export.service.ts`) returns one JSON document
   `{ exportVersion: 2, format, generatedAt, account, sections, meta }` with sections:
   account (incl. age attestation time), profile, billing, signIn (passkeys metadata,
   sessions with created/expires/revoked/IP/browser, reset/verification request times),
   identity (decrypted), documents (incl. parsed résumé text), consent (current + change
   history), findings (matched details, risk components, explanations), suppressionRules,
   connections, actions + steps, evidence (hash, type, times, file metadata + download
   path), verifications, removalAuthorizations, removalMessages (sent requests and broker
   replies), monitoring, alerts, guidanceProgress, exposureHistory, scansAndLookups (with
   the searches each ran and the result shown), usageEvents, auditLog (own entries; staff
   access to the account with its stated reason, staff identity redacted). Excluded and
   stated in `meta.notes`: password hash, MFA secret, passkey public keys, token hashes,
   the audit hash chain, internal staff quality labels. Files are not inlined; each has an
   authenticated owner-only download route. Sections are capped at 50,000 rows each with a
   `truncated` flag (none expected in practice). Sessions have no last-seen time (not
   recorded). Counsel: confirm the exclusions and that file links (not inlined bytes)
   satisfy "in a portable format".
4. **Audit log retained after erasure.** Kept on purpose (tamper-evident chain); rows hold
   user ID, IP, user agent, action, target type/ID and a short justification. Since
   2026-11-26 no audit write puts personal data in those fields (sweep of all 78
   `writeAudit` calls; a unit test pins the phone attestation, and the smoke run scans
   every row it writes for the test person's email, phone digits, street address and
   name). **What older rows contain, precisely:**
   - `identity.phone_ownership_attested` rows written before 2026-11-26 carry, in
     `justification`, "User attested ownership of the number ending NNNN to run a phone
     lookup" — the **last four digits** of the attested number. New rows carry no digits:
     `target_type = 'identity_phone'`, `target_id` = the phone row id (which joins to
     nothing after the purge) and a fixed justification.
   - `removal.submitted_on_behalf` rows written before 2026-11-26 carry "Authorized agent
     for <authorized name>" — the **name** the user authorized. New rows reference the
     authorization row id instead. (Agent submission has been gated off by default, so
     this only exists where `REMOVAL_AGENT_SUBMISSION_ENABLED` was turned on, e.g. smoke
     runs with the flag.)
   These rows cannot be edited or deleted without breaking HMAC verification of every
   later row, so history is **not** rewritten. Requirement: every pre-launch environment
   that will become production is **reset** (fresh database from migrations, no copied
   rows), so no production row ever contains either value. Remaining by design, for
   counsel to confirm: IP address and browser on every row (Privacy §2 states it);
   `osint.infrastructure_lookup` rows (staff-only Shodan lookup) record the looked-up
   domain as `target_id`, which can be a personal domain — kept for staff accountability,
   not linked to a TwinID account; `admin.break_glass` keeps the staff member's free-text
   reason as written (also sent to the user) — staff guidance should say not to put
   personal details in it.
5. **Backups and hosting region.** Nothing in code covers backup retention. Privacy §4 says
   hosting/storage is in the United States (`DEPLOY.md` topology: single US region —
   confirm the provider and region at deploy).
6. **Retention while active.** Data is kept until the user deletes it or the account; there
   is no automatic expiry of findings, sessions history (sessions expire at 14 days but rows
   remain until purge), discovery query logs or usage events. Confirm "while your account
   is open" is acceptable.
7. **Email.** Weekly summaries and alerts go only to users with monitoring on
   (`reporting.repo.ts` `claimDueDigests`); turning monitoring off stops them. There is no
   one-click unsubscribe link in the emails — confirm they count as transactional /
   relationship messages.
8. **Provider terms.** If `duckduckgo` (HTML scraping), `leakcheck` (public API) or
   `holehe` (probes sites' signup endpoints) are used in production, review those sources'
   terms. The launch checklist recommends keyed commercial providers instead.
9. **Not a consumer reporting agency.** Terms §6 prohibits eligibility uses (FCRA). Confirm
   wording.
10. **Liability cap.** Terms §11 uses "greater of fees paid in 12 months or US $100".
11. **Broker directory: reuse of the IntelTechniques workbook.** The page is marked
    "Copyright © 2009-2026 IntelTechniques.com — All Rights Reserved". Our position: we take
    facts only (broker names, URLs, contact addresses, and our own classification of method
    and requirements), store and show none of its notes or introduction, write our own
    instructions, and credit it in the admin screens and docs. Counsel to confirm that this is
    acceptable, including copying facts from most of its entries (its selection may itself be
    protected), committing the facts-only snapshot (`packages/db/src/seed/data/workbook-brokers.json`),
    and any site terms. Asking the author for permission would settle it.
    The page also masks email addresses against harvesting (Cloudflare); the importer decodes
    them as a browser does. They are company privacy/support contacts; named people's and
    free-mail addresses are dropped. Confirm, or import without addresses.
12. **Statements about brokers.** Users see how a broker takes requests, "link not working",
    and (from 5 requests) how often listings were gone afterwards. These come from the
    references, our checks and aggregated, anonymous counts of users' own requests. Confirm
    the wording and that the Privacy Policy covers that aggregate use.

## 3. Statements to confirm, with the code behind them

### Privacy Policy

| Statement | Code reference |
|---|---|
| Passwords stored only as a hash (Argon2id) | `apps/api/src/modules/auth/auth.service.ts` (argon2), `packages/db/src/schema/identity.ts` `users.passwordHash` |
| Two-step secret encrypted; passkey public key kept | `auth.repo.ts` (`encryptField(plaintextSecret)`), `schema/auth.ts` `webauthnCredentials` |
| Sessions recorded with IP and browser | `schema/auth.ts` `authSessions.ipAddress/userAgent`; tokens stored as SHA-256 hashes |
| Identity details collected (names, aliases/usernames, emails, phones, locations, employers, schools, businesses, properties, optional DOB, résumé) | `packages/db/src/schema/identity.ts` |
| Phones, DOB, property street line, résumé text encrypted (AES-256-GCM); city/state/ZIP clear | `schema/identity.ts` `[ENC]` markers; `identity.repo.ts` (`encryptField`), `apps/api/src/shared/crypto/field-encryption.ts` |
| Résumé: file kept, text-only extraction, no images | `modules/identity/resume.service.ts`; guardrail `assertTextOnlyExtraction` in `shared/guardrails.ts` |
| Findings keep URL, title, snippet, matched details, confidence, risk, decisions | `schema/discovery.ts` `findings`, `findingEntities`, `riskScores` |
| Evidence: before/after captures with SHA-256, uploads, re-check results | `schema/graph_actions.ts` `evidence`, `verifications`; `modules/actions/actions.service.ts` |
| Consent categories off by default; changes recorded | `modules/consent/consent.service.ts` (audit + `consent_granted/revoked` events); `SECURITY.md` |
| Usage events with account ID + random browser ID; anonymous landing visit with browser type; no third-party analytics | `shared/events/analytics.ts`, `modules/analytics/analytics.routes.ts`, `apps/web/lib/api.ts` (`twinid_sid`), `apps/web/components/visit-ping.tsx`; CSP in `apps/web/next.config.js` blocks third-party scripts |
| Security log of sensitive actions with IP/UA; no personal details in entries | `schema/audit_analytics.ts` `auditLogs`; `shared/audit/audit-service.ts`; §2 item 4 above |
| Never collect SSN / government ID numbers; inferred from breach data classes only | `SECURITY.md`; `modules/discovery/risk.ts` (`government_id`), `breach-enrich.ts` |
| No face recognition / biometrics | `shared/guardrails.ts`; no image processing anywhere |
| Password check sends 5 chars of a browser-computed hash | `shared/providers/pwned-passwords.ts`, `modules/pwned/pwned.routes.ts`, `apps/web/app/app/password/page.tsx` |
| One cookie `twinid_session`, HttpOnly, SameSite=Lax, Secure in prod, 14 days | `apps/api/src/config.ts` `cookie`; `modules/auth/auth.routes.ts` |
| Browser storage: theme, random ID, lookup state, display settings | `apps/web/lib/theme*.ts`, `lib/api.ts`, `lib/use-lookup.ts`, `app/app/layout.tsx` (demo banner, session storage) |
| Search providers receive search terms from your details incl. property street+city and business name+state | `modules/discovery/queries.ts`, `public-records.ts`; `shared/providers/search.ts` |
| Breach providers receive email addresses; public breach catalogue read without personal data | `shared/providers/hibp.ts`, `hibp-paste.ts`, `leakcheck.ts`, `hibp-catalog.ts` |
| Account lookup sends the email to the lookup service | `shared/providers/emailrep.ts`, `holehe.ts`; `discovery.service.ts` `executeEmailAccountLookup` |
| Our servers open public listing pages (SSRF-safe) | `shared/providers/page-snapshot.ts`, `safe-fetch.ts`, `modules/verification/page-check.ts` |
| Email provider receives address + content | `shared/providers/email-http.ts` |
| Requests prepared with minimum info; nothing sent until approval; user sends today; agent sending coming soon (separate authorization + per-request approval) | `modules/actions/templates.ts`, `modules/removal/removal.service.ts` (`requireFeature('agentSubmission')`), `config.removal.agentSubmissionEnabled` |
| Support staff no access; admin break-glass with justification, logged, user alerted | `modules/admin/admin.service.ts` `breakGlass`, `admin.repo.ts` `notifyTargetOfAccess` |
| We do not sell or share for advertising | No code path sends user data to any party other than the providers above; no ad/analytics SDKs (web has no third-party scripts) |
| Résumé delete removes the file (object first, then the row; error if storage fails) | `modules/identity/resume.service.ts` `deleteResume`; `purge-storage.db.test.ts` |
| Account deletion: signed out at once, 7-day grace, cancel by signing in with the password (sign-in answers `deletion_scheduled` and the login page offers "Cancel deletion"), purge deletes stored files then DB data incl. usage events | `modules/account/account.service.ts` (`DELETION_GRACE_PERIOD_DAYS`, `scheduleDeletion`, `cancelDeletionWithCredentials`, `listStoredObjectKeys`, `purgeExpiredAccounts`), `modules/auth/auth.service.ts` `login`, `apps/web/app/login/page.tsx`; tests `account.db.test.ts`, `purge-storage.db.test.ts` |
| Download a copy of everything held, with a link per stored file | `modules/account/export.service.ts`; routes `GET /evidence/:id/file`, `GET /identities/documents/:id/file`; `apps/web/app/app/security/page.tsx`, `identity/_components/import-export.tsx`; test `export.db.test.ts` |
| 18+ confirmed at signup, time recorded, no date of birth | `modules/auth/auth.schemas.ts` `registerSchema.ageConfirmed`, `auth.service.ts` `register`, `users.age_confirmed_at`; `apps/web/app/register/page.tsx`; tests `auth.schemas.test.ts`, `register.db.test.ts` |
| Security log holds no names, emails, phone numbers or street addresses (staff reason kept as written) | `discovery.service.ts` `phoneAttestationAudit`, `removal.service.ts` `submitOnBehalf`; `shared/audit/pii-scan.ts`; tests `phone-attestation.test.ts`, smoke audit scan |
| Monitoring off stops alerts and weekly summaries | `reporting.repo.ts` `claimDueDigests` (enabled rules only); `modules/monitoring/monitoring.service.ts` |
| US only | `shared/guardrails.ts` `assertUsSignup`, `config.allowedSignupCountries` |
| Breach notification "as the law requires" | Process only: `SECURITY.md` breach runbook |

### Terms of Service

| Statement | Code reference |
|---|---|
| One person per account, self only | `shared/guardrails.ts` (`assertSelfProfile`, own-identity checks) |
| No guarantee of removal; broker "removed" ≠ verified gone; listings can reappear | `modules/removal/removal-status.ts` (`displayStatus`), `modules/monitoring/relist.service.ts`; guardrail `assertNoRemovalGuarantee` |
| Public records usually cannot be removed | `modules/discovery/public-records.ts`; `removal_not_supported` refusal |
| Confidence scores are estimates | `packages/shared/src/confidence.ts` |
| Coming soon / Beta labels | `GET /features` (`apps/api/src/shared/features.ts`), `apps/web/components/coming-soon.tsx` |
| Phone number must be on profile or attested | `discovery.service.ts` `startPhoneLookup` |
| Agent sending coming soon; would need authorization + per-request approval | `removal.service.ts` `submitOnBehalf`, `SECURITY.md` agent gate. **Update §5 before enabling `REMOVAL_AGENT_SUBMISSION_ENABLED`.** |
| Free today; no payment details taken; paid plans coming soon | `modules/billing/*` (stub, no payment SDK), `billing.routes.ts` (`requireFeature('paidPlans')` → 503 in production). **Update §7 before offering paid plans.** |
| 18+, confirmed at signup | `auth.schemas.ts` (`ageConfirmed`), `apps/web/app/register/page.tsx` |
| Delete account any time; 7 days to change mind (sign in and cancel); stored files deleted with it | `account.service.ts`, `auth.service.ts` `login`, `apps/web/app/login/page.tsx` |
| Rate limits / security controls (acceptable use) | `apps/api/src/main.ts`, per-route `rateLimit` configs |

### Security page

| Statement | Code reference |
|---|---|
| AES-256-GCM on phones, DOB, property street, résumé text, MFA secret | `shared/crypto/field-encryption.ts`; repos as above |
| Argon2id passwords; tokens stored as hashes | `auth.service.ts`; `schema/auth.ts` |
| Street lines kept out of logs and audit; house number masked in summaries | `SECURITY.md` (property section); `discovery.service.ts`, `alert-email.ts` |
| SHA-256 on captures | `page-snapshot.ts`, `storage.service.ts` |
| Single-use TOTP; passkeys; revocable server-side sessions; cookie flags; auth rate limits | `auth.service.ts` (`mfaLastStep`), `passkey.service.ts`, `config.ts`, `auth.routes.ts` |
| Support staff no access; break-glass logged and user alerted | `admin.service.ts` |
| HMAC hash-chained append-only audit log | `shared/audit/audit-chain.ts`, `audit-service.ts` |
| Consent checked server-side before each search; own identity only | `discovery.service.ts`, `consent.service.ts`, `guardrails.ts` |
| Safe fetching: public addresses only, no redirects, size/time caps | `shared/providers/safe-fetch.ts` |
| CSP, frame protection, HTTPS-only (HSTS) | `apps/web/next.config.js` |
| Disclosure: acknowledge in 3 business days, safe harbor | `SECURITY.md` responsible disclosure |
