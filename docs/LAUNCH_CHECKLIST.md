# Launch checklist

The go-live list. Companion to `DEPLOY.md` (topology, images, every env var, the
blockers) and `docs/LEGAL_REVIEW.md` (legal sign-off). Launch with what is genuinely
ready; what is not shows as "Coming soon", driven by `GET /features`.

## 1. External accounts to open

| Account | Why | Notes |
|---|---|---|
| Search API: **SerpAPI** or **Brave Search API** | Web, broker, phone, property and business searches | Use a keyed commercial provider for launch. `duckduckgo` scrapes `html.duckduckgo.com` (no key, no contract) — fine for dev, not for a paid-traffic launch. |
| Breach data: **Have I Been Pwned** (commercial key) | Breach + paste checks | `leakcheck` is keyless/public — dev only. Also set `HIBP_USER_AGENT`. |
| Email: **Postmark** or **Resend** | Verification, password reset, alerts, weekly summary | Authenticate the sending domain (SPF, DKIM, DMARC). |
| Object storage: **AWS S3** bucket (SSE on) | Résumé files, page snapshots, evidence uploads | Production refuses to boot without `S3_ENDPOINT`. |
| Managed **Postgres 16 + pgvector**; Redis only for `JOBS_MODE=redis` | Database / queue | Launch with one API instance and `JOBS_MODE=inline` unless Redis mode has been soaked. |
| Domain + TLS | Web and API origins | e.g. `app.<domain>` and `api.<domain>`. |
| Optional: **EmailRep** key | Email account lookup | Without an account provider set `ACCOUNT_PROVIDER=none` → the feature shows "Coming soon". |

## 2. Environment variables

**API** (secret store, never baked into images — full table in `DEPLOY.md`):

| Var | Value |
|---|---|
| `NODE_ENV` | `production` (set by the image) |
| `SESSION_SECRET`, `AUDIT_HMAC_KEY`, `INBOUND_WEBHOOK_SECRET` | `openssl rand -base64 32` each. Boot fails without them. Never rotate `AUDIT_HMAC_KEY` casually. |
| `FIELD_ENCRYPTION_KEY` | `openssl rand -base64 32` (exactly 32 bytes). Losing it loses the encrypted data — back it up. |
| `DATABASE_URL` | managed Postgres DSN |
| `WEB_BASE_URL` | `https://app.<domain>` (CORS, CSRF, email links) |
| `CSRF_TRUSTED_ORIGINS` | only extra web origins, if any (WEB_BASE_URL is always trusted) |
| `TRUST_PROXY` | set to the load balancer subnet if it is not on a private network (default `uniquelocal`); a wrong value makes every visitor share one rate limit |
| `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGIN` / `WEBAUTHN_RP_NAME` | `<domain>` / `https://app.<domain>` / `TwinID` |
| `SEARCH_PROVIDER` + key | `serpapi` + `SERPAPI_KEY`, or `brave` + `BRAVE_API_KEY` |
| `BREACH_PROVIDER` + key | `hibp` + `HIBP_API_KEY`, `HIBP_USER_AGENT`; `PASTE_PROVIDER=hibp` |
| `EMAIL_PROVIDER` + key | `postmark` + `POSTMARK_SERVER_TOKEN`, or `resend` + `RESEND_API_KEY`; `EMAIL_FROM` |
| `ACCOUNT_PROVIDER` | `emailrep` (optional `EMAILREP_API_KEY`) or `none` |
| `SCREENSHOT_PROVIDER` | `html-snapshot` |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | the bucket |
| `DIRECTORY_ALERT_EMAIL` | staff address told when a broker's opt-out link breaks or changes |
| `REMOVAL_AGENT_SUBMISSION_ENABLED` | leave unset/`false` |
| `STRIPE_SECRET_KEY`, `FEATURES_SIMULATE_PRODUCTION` | leave unset |

Production refuses to start on any mock provider, a provider without its key, or no
`S3_ENDPOINT`; the error lists every variable to fix.

**Web** (build args — Next inlines them; rebuild to change):

| Var | Value |
|---|---|
| `NEXT_PUBLIC_API_URL` | `https://api.<domain>` (also used for the CSP `connect-src`; keep the runtime env identical) |
| `NEXT_PUBLIC_SITE_URL` | `https://app.<domain>` (Open Graph / Twitter image URLs) |

## 3. Manual verification with real providers (staging, then production)

Run on a deployment with the real keys above, with a real person's own details.

1. `curl https://api.<domain>/features` → `billing.paidPlans: false`, `testMode: false`,
   `agentSubmission: false`, `demoData: false`, `liveSearch/breachLookup/phoneLookup: true`,
   `accountLookup` as configured. `/ready` returns `ready`.
2. Register → the verification email arrives (check SPF/DKIM pass) → confirm → set up MFA →
   sign out and in with the code; add a passkey.
3. Add identity details (name, email, phone, city; a property and a business to see the
   Beta flows). Turn on consent categories one at a time.
4. Run a scan → real results arrive with confidence words; nothing fabricated; no "Demo
   mode" banner anywhere.
5. Breach findings for a known-breached test address match HIBP's site.
6. Phone lookup on your own number; email account lookup if enabled, otherwise the page
   and nav show "Coming soon".
7. Confirm a broker finding → Request removal → approve → the before-capture is in S3
   (object exists, hash matches) → send the template yourself → "Send on my behalf"
   shows "Coming soon" and no submit request is made (browser network tab).
8. Re-check a removed listing → `verified_gone` only when the page is really gone.
9. Billing page: Free is current; Pro and Concierge show "Coming soon" with no purchase
   button. `curl -X POST https://api.<domain>/billing/checkout` → 503
   `feature_unavailable`; same for `/billing/concierge`, `/billing/portal`, `/billing/webhook`.
10. Landing: pricing shows "Coming soon" with no prices; the Coming soon section lists
    paid plans, sending on your behalf, SSN matching, outside the US. Footer links to
    `/privacy`, `/terms`, `/security` work; register page links Terms and Privacy; an
    unknown URL shows the 404.
11. Upload a résumé and an evidence file. Export your data (Security → Download your data):
    every section is present, `meta.sections` shows nothing truncated, and each listed
    file downloads from its `downloadPath` while signed in (and 404s for another account).
    Delete the résumé: its object is gone from the bucket. Delete the account (Security):
    signed out everywhere; signing in within 7 days offers "Cancel deletion"; after the
    purge (force `deletion_scheduled_at` into the past and run the purge job) the user's
    rows are gone AND `aws s3 ls s3://<bucket>/resume/<identityId>/`,
    `…/evidence/<findingId>/` and the account's `snapshots/` keys return nothing. Sign-in
    then fails. The IAM policy must allow `s3:DeleteObject` and `s3:GetObject` (HEAD uses it; with `s3:ListBucket` too a missing file reads as "unavailable" instead of "unknown").
12. Register a new account: the "I am 18 or older" box is required; `users.age_confirmed_at`
    is set and the security log has `auth.age_attested`.
13. Run the phone lookup with "This is my number" on a number not on the profile: the
    `identity.phone_ownership_attested` row has no digits of it (`target_type` is
    `identity_phone`, `target_id` the phone row id).
14. Production database starts empty from migrations — no rows copied from dev or staging
    (older audit rows may hold personal data; see `docs/LEGAL_REVIEW.md` §4).
15. Weekly summary and alert emails arrive and read correctly.
16. Broker directory: after migrate + `src/seed/brokers.ts`, Admin → Broker directory shows
    ~190 records. *Re-import from workbook* previews without error (needs
    `inteltechniques.com`). *Run check now* on Spokeo gives a real answer, not "Could not
    check" (that means the server cannot reach broker sites: open outbound 443/80).
17. A person verifies every priority-1 broker and decides the open suggestions (17 records on
    a fresh seed) — `docs/BROKER_DIRECTORY.md`. Until then users see "Not yet verified by
    TwinID" or "may have changed".
18. Two days later the monitor has run (Last check column) and nothing is mass-flagged.

## 4. Coming soon — and what turns each on

| Shown as "Coming soon" | `/features` flag | Turns on when |
|---|---|---|
| Pro / Concierge (paid plans) | `billing.paidPlans` | A real payment gateway in `apps/api/src/modules/billing/stripe-gateway.ts` (`simulated = false`, signed webhook). Update Terms §7 and the landing first. |
| Send on my behalf | `agentSubmission` | Legal sign-off (`SECURITY.md` agent gate, `analysis/DECISION_auto_submission.md`), then `REMOVAL_AGENT_SUBMISSION_ENABLED=true` with real `REMOVAL_AGENT_FROM` / `REMOVAL_REPLY_DOMAIN` and the inbound webhook. Update Terms §5 and Privacy §4. |
| Email account lookup | `accountLookup` | `ACCOUNT_PROVIDER=emailrep` (or `holehe` with the CLI on the host). |
| Phone lookup | `phoneLookup` | Follows the search provider (on whenever a real one is set). |
| SSN exposure matching | `ssnMatching` (hard-coded false) | Built and reviewed, without storing the number. |
| Support outside the US | `regions`, `internationalNumbers` | `ALLOWED_SIGNUP_COUNTRIES` plus phone matching and legal work. |
| Beta: property and business records | — | Removal metadata for each registry source verified with real searches; then drop the Beta badge (`components/coming-soon.tsx` users). |

Preview production's states locally with `FEATURES_SIMULATE_PRODUCTION=true` in
`apps/api/.env` (dev only; only turns things off).

## 5. Legal review

Before launch a lawyer reviews `/privacy`, `/terms` and `/security` using
`docs/LEGAL_REVIEW.md`: fill every placeholder (`[Company legal name]`, `[Contact email]`,
`[Postal address]`, `[Security contact email]`, `[Effective date]`, `[Governing law / venue]`),
confirm each listed statement against its code reference, and decide on the open
questions there (backups, retention while active, email, provider terms, liability).
Also replace `security@twinid.example` in `SECURITY.md`.

## 6. Still blocking

See `DEPLOY.md` → "Still blocking": legal review (and a fresh production database),
the real-provider pass above (including S3 deletes and file downloads), audit-chain
anchor, Redis soak (or run inline).
