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
- **Authentication:** Argon2id password hashing, TOTP MFA, WebAuthn passkeys; sessions are opaque tokens, stored server-side as hashes, and revocable (DB-backed).
- **Authorization:** RBAC (`owner`, `support_agent`, `admin`). Support agents have **no** access to personal content without break-glass.
- **Break-glass:** admin access to a user's personal content requires a documented justification, is written to the tamper-evident audit log, and notifies the affected user.
- **Audit log:** append-only and **HMAC-chained** (`apps/api/src/shared/audit/audit-chain.ts`). Each row's hash is `HMAC-SHA256(AUDIT_HMAC_KEY, prevHash + payload)`; the key is held by the app process and never by the database role, so a DB-only compromise cannot forge or rewrite history. Never `UPDATE` or `DELETE` audit rows. (Residual: tail-truncation detection needs an external high-water-mark anchor — tracked for the ops layer.)
- **Rate limiting:** global 100 req/min per IP, tightened per route — auth endpoints (login, MFA verify, passkey, reset) 5/min, account export 5/min, discovery start 10/min, monitoring 10/min, removal submit 20/min.
- **Proxy trust:** the API trusts a fixed number of proxy hops (`TRUST_PROXY`; default 1 in production, none in dev) — never a blanket "trust all" — so client IPs, and therefore IP-keyed rate limits, cannot be spoofed via `X-Forwarded-For`.
- **Cookies:** the session cookie is `Secure` by default in production; any internet-facing non-prod env sets `COOKIE_SECURE=true` explicitly.
- **Security headers:** helmet on the API; the web app ships CSP (with `frame-ancestors 'none'`), `X-Frame-Options: DENY`, HSTS, `nosniff`, Referrer-Policy, and Permissions-Policy on every response (`apps/web/next.config.js`).
- **SSRF guard:** verification re-checks only fetch public http(s) URLs — the host is DNS-resolved and private/loopback/link-local/unique-local addresses are refused, and redirects are not followed automatically (`apps/api/src/modules/verification/verification.service.ts`).
- **Fail-fast configuration:** in production the API refuses to boot without `SESSION_SECRET`, `INBOUND_WEBHOOK_SECRET`, and `AUDIT_HMAC_KEY`; the provider factory throws when config names a provider with no real adapter instead of silently serving mock data; outbound provider calls carry timeouts (`PROVIDER_TIMEOUT_MS`).
- **Logging hygiene:** cookies, authorization headers, and API keys are redacted from logs; 4xx rejections are logged with request IDs for correlation.
- **Consent:** enforced server-side before any discovery in a category; revocable; every change is audited.

## Deployment & process requirements

These are required posture, not (yet) all enforced by code in this repo:

- **Encryption in transit:** TLS 1.3 at the edge. **At rest:** provider-managed AES-256 in addition to the application field-level encryption above.
- **Secrets:** stored in a managed secret store. Never commit secrets. `.env` is git-ignored; only `.env.example` is tracked.
- **MFA** required for admin accounts and evidence access.
- **Supply chain:** dependencies are locked via the pnpm lockfile. Automated dependency scanning / SBOM generation in CI is **not yet wired** — there is currently no CI pipeline, and the dependency tree carries known advisories; both are tracked in the audit (F19, F21) and must be closed before production.

## Current posture — audit

The full adversarial audit of this codebase is **`analysis/AUDIT_2026-08-08.md`**: a findings register (F01–F62) with severity, evidence, and fixes, plus a prioritized roadmap. Consult it before making any production-readiness claim. The 2026-08 hardening pass closed the audit's surgical security items (HMAC audit chain F18, auth rate limits F17, proxy trust F16, CSP/security headers F45, SSRF guard F41, fail-fast providers F09, production entrypoint F20, log redaction F50, health/readiness + graceful shutdown F49). Notable items still open there include dependency advisories (F19), CI (F21), CSRF defense-in-depth (F46), TOTP single-use (F42), and the async worker layer.

## Hard product guardrails (see `apps/api/src/shared/guardrails.ts`)

These are invariants enforced in code. Changing them requires legal sign-off:

- US-only signups in this release.
- Only `self` identity profiles (no family, minor, or executive profiles).
- Discovery only on the verified account owner's own identity.
- Text-only resume extraction (no image/photo/biometric processing).
- Never accept third-party platform passwords or tokens.
- No removal-guarantee language anywhere in copy or generated templates.

## Agent-assisted removal — legal gate

Per **`analysis/DECISION_auto_submission.md`**, TwinID can submit removal requests on the user's behalf as their authorized agent. This is an intentional, recorded supersession of the build brief's §3 "no automated submission" deferral — and it is **gated off by default**: `REMOVAL_AGENT_SUBMISSION_ENABLED=false` until legal sign-off on:

1. **Authorized-agent compliance** (CCPA/CPRA §1798.135 and state equivalents): signed authorization plus consumer identity verification before acting as agent.
2. **Validated per-broker contacts** — the current `privacy@<host>` heuristic is not production-grade.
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

Users can delete identity attributes, reference data, and findings state; export all account data as JSON (`GET /account/export`, audited and rate-limited); and import it back. **Account deletion self-service (with a grace-period purge) is not built yet** — it is tracked as deferred work in `BUILD_PLAN.md` and the audit roadmap, and must exist before production launch.
