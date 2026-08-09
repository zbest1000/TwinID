# Security Policy

TwinID handles highly sensitive personal identity data. Security is the foundation of the product, not a feature. This file is a living document; keep it current.

## Responsible disclosure

If you believe you have found a security vulnerability, email **security@twinid.example** with details and reproduction steps. We commit to:

- Acknowledging your report within 3 business days.
- Providing a remediation timeline once triaged.
- A safe-harbor commitment: good-faith research conducted under this policy will not result in legal action.

Do not access, modify, or exfiltrate data belonging to other users. Do not run automated scanning that degrades service.

## Security principles (enforced in the codebase)

- **Encryption in transit:** TLS 1.3.
- **Encryption at rest:** AES-256 (provider-managed) plus application field-level encryption (AES-256-GCM) on `[ENC]` columns — see `apps/api/src/shared/crypto/field-encryption.ts`.
- **Authentication:** Argon2id password hashing, TOTP MFA, WebAuthn passkeys. MFA required for admin accounts and evidence access.
- **Authorization:** RBAC (`owner`, `support_agent`, `admin`). Support agents have **no** access to personal content without break-glass.
- **Break-glass:** admin access to a user's personal content requires a documented justification, is time-boxed, is written to the append-only audit log, and notifies the affected user.
- **Audit log:** append-only and hash-chained (`apps/api/src/shared/audit/audit-chain.ts`). Never `UPDATE` or `DELETE` audit rows.
- **Consent:** enforced server-side before any discovery in a category; revocable; every change is audited.
- **Secrets:** stored in a managed secret store. Never commit secrets. `.env` is git-ignored; only `.env.example` is tracked.
- **Supply chain:** dependency scanning and SBOM generation run in CI; dependencies are locked.

## Hard product guardrails (see `apps/api/src/shared/guardrails.ts`)

These are invariants enforced in code. Changing them requires legal sign-off:

- US-only signups in this release.
- Only `self` identity profiles (no family, minor, or executive profiles).
- Discovery only on the verified account owner's own identity.
- Text-only resume extraction (no image/photo/biometric processing).
- Never accept third-party platform passwords or tokens.
- No removal-guarantee language anywhere in copy or generated templates.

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

Users can delete identity attributes, documents, reference data, findings, and evidence; export all account data as JSON; and delete their account (with a grace-period purge). Deleted-account data is purged after the grace period.
