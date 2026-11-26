# Legal review: Privacy Policy, Terms of Service, Security page

The public pages are drafts written from what the code does on 2026-11-26. They do not
say "draft" publicly; this file is the reviewer's worksheet. Pages:

- `apps/web/app/privacy/page.tsx` → `/privacy`
- `apps/web/app/terms/page.tsx` → `/terms`
- `apps/web/app/security/page.tsx` → `/security`
- Register page consent line: `apps/web/app/register/page.tsx` ("By creating an account you
  agree to the Terms and acknowledge the Privacy Policy")

## 1. Placeholders to fill

| Placeholder | Where |
|---|---|
| `[Company legal name]` | Privacy §1, §11; Terms §1, §15 |
| `[Contact email]` | Privacy §1, §6 (stored-file deletion), §7 (rights requests, export of other data), §11; Terms §15 |
| `[Postal address]` | Privacy §1, §11; Terms §15 |
| `[Security contact email]` | Security §9 (also replace `security@twinid.example` in `SECURITY.md`) |
| `[Effective date]` | Privacy, Terms (Effective), Security (Last updated) |
| `[Governing law / venue]` | Terms §14 |

## 2. Decisions for counsel (the code does not settle these)

1. **Age.** Terms §2 and Privacy §9 say 18+. Signup has **no age check or attestation**
   (`apps/api/src/modules/auth/auth.service.ts` register; `apps/web/app/register/page.tsx`).
   Decide whether an attestation checkbox is required.
2. **Stored files after account deletion.** The purge deletes database rows only;
   object-storage files (résumé originals `resume/<identityId>/…`, page snapshots,
   evidence uploads `evidence/<findingId>/…`) remain
   (`apps/api/src/modules/account/account.service.ts` `purgeExpiredAccounts`). Privacy §6
   discloses this and offers deletion on request. Engineering blocker 2 in `DEPLOY.md`.
3. **Export completeness / right to know.** `GET /account/export` returns account, profile,
   identity, consent, findings, exposure history and scan jobs
   (`account.service.ts` `exportData`) — not actions, evidence, removal messages, alerts,
   monitoring rules, guidance progress, sessions, usage events or audit entries. Privacy §7
   says to ask for the rest. Decide if acceptable for CCPA/CPRA "right to know".
4. **Audit log retained after erasure.** Kept on purpose (tamper-evident chain); rows hold
   user ID, IP, user agent, action, target IDs, and for phone attestations a justification
   with the number's **last four digits** (`discovery.service.ts` `startPhoneLookup`).
   Privacy §6 says entries "no longer link to your name, email or details" — confirm the
   last-four detail is acceptable or remove it from the justification.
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
| Security log of sensitive actions with IP/UA | `schema/audit_analytics.ts` `auditLogs`; `shared/audit/audit-service.ts` |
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
| Résumé delete removes the file | `modules/identity/resume.service.ts` (storage `delete`) |
| Account deletion: signed out at once, 7-day grace, cancel by signing in, purge deletes DB data incl. usage events | `modules/account/account.service.ts` (`DELETION_GRACE_PERIOD_DAYS`, `scheduleDeletion`, `cancelDeletionWithCredentials`, `purgeExpiredAccounts`) |
| Download a copy (scope as listed) | `account.service.ts` `exportData`; `apps/web/app/app/identity/_components/import-export.tsx` |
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
| Delete account any time; 7 days to change mind | `account.service.ts` |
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
