# Decision: Agent-Assisted Removal (supersedes brief §3 auto-submission prohibition)

> **Status as of 2026-11-25:** still gated off (`REMOVAL_AGENT_SUBMISSION_ENABLED`, default
> off in production); legal sign-off not yet recorded. Submission is now crash-safe
> (`submitting` claim + reaper, never auto-resent) and real email adapters exist (Postmark,
> Resend), but the remaining pre-production items below still apply.

**Status:** Accepted (product-owner decision) · **Date:** 2026-06 · **Requires:** legal sign-off before production

## Context
TwinID's build brief §3 explicitly defers automated removal submission:
> "No automated submission of removal requests to brokers or sites. MVP generates
> templates and instructions; the user sends them. Tracking is user-driven."

The product owner has decided to **supersede this MVP deferral** and have TwinID submit
removal requests **on the client's behalf**, with the client optionally CC'd, so TwinID
can monitor broker correspondence and tie it to request status. This document records the
decision, the design, and the guardrails that REMAIN in force.

## What changed
- TwinID now acts as the user's **authorized agent** to send removal requests. This is
  **opt-in**: a `removal_authorization` (the legal basis) must be active for the user.
- On submit, TwinID emails the broker from an agent address, with `Reply-To` a per-action
  alias (`removals+{token}@<reply-domain>`); the client is CC'd if they opted in.
- Broker responses hit `POST /webhooks/email/inbound` (secret-verified), are linked to the
  action via the reply token, stored as correspondence, update the action status, alert the
  user (feedback loop), and trigger a verification re-check of the live listing.

## Guardrails that REMAIN (not waived)
- **Never promise removal.** All generated/agent copy still passes `assertNoRemovalGuarantee`.
- **Opt-in authorization required.** No submission without an active `removal_authorization`;
  the user must have **approved** the specific action first.
- **Audited.** Authorization, submission (actor `system`, with justification naming the
  authorized client), and every inbound response are written to the tamper-evident audit log.
- **No passwords / no §3-prohibited sources.** Unchanged.

## MUST-DO before production (legal/compliance)
1. **Authorized-agent compliance** (CCPA/CPRA §1798.135 authorized agent; state equivalents):
   capture signed authorization + verify the consumer's identity before acting as agent.
   The current `removal_authorizations` row is a placeholder for that record — strengthen it
   (signed document, verification artifacts) before going live.
2. **Real per-broker submission**: brokers use a mix of web forms (often CAPTCHA), email, and
   APIs. Agent submission is now **restricted to sources that have a registry opt-out URL**
   (i.e. brokers); non-broker findings (search engines, breaches) are refused with "submit
   manually". The broker address is still derived heuristically (`privacy@<host>`) — replace
   this with a **validated per-broker contact map** (email address / form adapter / API) before
   production. Re-submission is blocked once an action is in a terminal state; inbound replies
   are idempotent on the provider message id.
3. **Deliverability + inbound infra**: a real ESP (Postmark/SES) with an authenticated sending
   domain (SPF/DKIM/DMARC) and an inbound parse webhook bound to the reply domain.
4. **Legal sign-off** on agent ToS, broker ToS compatibility, and consumer disclosures.

## Implementation
- Schema: `packages/db/src/schema/removal.ts` (`removal_authorizations`, `removal_messages`).
- Module: `apps/api/src/modules/removal/` (repo, service, routes).
- Routes: `GET/POST/DELETE /removal/authorization`, `POST /removal/submit`,
  `GET /removal/thread`, `POST /webhooks/email/inbound`.
- Email contract extended (`from`/`cc`/`replyTo`) in `shared/providers/interfaces.ts`.
- Config: `REMOVAL_AGENT_FROM`, `REMOVAL_REPLY_DOMAIN`, `INBOUND_WEBHOOK_SECRET`.

If the §3 prohibition is to be re-instated, disable the `/removal/*` routes and the submit
button; the rest of the app is unaffected (the user-sends flow still works).
