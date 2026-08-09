import { createHash } from 'node:crypto';
import { and, eq, notInArray } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { config } from '../../config.js';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import { badRequest, forbidden, notFound } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { getEmailProvider } from '../../shared/providers/factory.js';
import { generateToken } from '../../shared/auth/tokens.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as identityRepo from '../identity/identity.repo.js';
import * as authRepo from '../auth/auth.repo.js';
import * as discoveryRepo from '../discovery/discovery.repo.js';
import * as actionsRepo from '../actions/actions.repo.js';
import * as verificationService from '../verification/verification.service.js';
import { generateAction } from '../actions/templates.js';
import * as repo from './removal.repo.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

// ── Authorization (the legal basis to act as the user's agent) ────────────────

export async function getAuthorization(userId: string) {
  const a = await repo.getActiveAuthorization(userId);
  return a
    ? { authorized: true, authorizedName: a.authorizedName, ccClient: a.ccClient, authorizedAt: a.authorizedAt }
    : { authorized: false, authorizedName: null, ccClient: false, authorizedAt: null };
}

export async function authorize(
  userId: string,
  input: { authorizedName: string; ccClient: boolean },
  ctx: ReqCtx,
) {
  const row = await repo.upsertAuthorization(userId, input);
  await writeAudit({
    userId,
    actor: 'user',
    action: 'removal.authorize',
    targetType: 'removal_authorization',
    targetId: row.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return getAuthorization(userId);
}

export async function revoke(userId: string, ctx: ReqCtx) {
  await repo.revokeAuthorization(userId);
  await writeAudit({
    userId,
    actor: 'user',
    action: 'removal.revoke_authorization',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return getAuthorization(userId);
}

// ── Submit on behalf of the client ────────────────────────────────────────────

function brokerEmailFrom(url: string | null | undefined): string {
  try {
    if (url) return `privacy@${new URL(url).host.replace(/^www\./, '')}`;
  } catch {
    /* fall through */
  }
  return 'privacy@unknown.example';
}

export async function submitOnBehalf(userId: string, actionId: string, ctx: ReqCtx) {
  const authorization = await repo.getActiveAuthorization(userId);
  if (!authorization) {
    throw badRequest('Authorize TwinID to act on your behalf before submitting.');
  }
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile yet.');
  const action = await actionsRepo.getAction(actionId);
  if (!action) throw notFound('Action not found.');
  const finding = await discoveryRepo.getFinding(identity.id, action.findingId);
  if (!finding) throw forbidden();
  if (action.actionType !== 'request_removal') {
    throw badRequest('Only removal actions can be submitted on your behalf.');
  }
  if (!action.userApproved) throw badRequest('Approve the request before submitting.');

  // Safe-by-default gate (audit F16 / DECISION_auto_submission.md): acting as the
  // user's legal agent to email a broker is disabled unless explicitly enabled for
  // this deployment (default OFF in production, pending legal sign-off). The user can
  // always send the generated template themselves.
  if (!config.removal.agentSubmissionEnabled) {
    throw badRequest(
      'Agent-assisted submission is turned off for this environment. Use the generated removal template to send this request yourself.',
    );
  }

  const source = await discoveryRepo.sourceById(finding.sourceId);
  // Only submit where we have a verified broker opt-out contact. Non-broker findings
  // (search engines, breaches) have no agent contact channel — the user handles those.
  if (!source?.optOutUrl) {
    throw badRequest(
      'No verified removal contact for this source — please submit this request manually.',
    );
  }
  const clientUser = await authRepo.findUserById(userId);
  const clientEmail = clientUser?.email ?? null;

  const gen = generateAction('request_removal', {
    fullName: authorization.authorizedName,
    sourceName: source?.sourceName ?? null,
    sourceType: finding.contentType,
    sourceUrl: finding.sourceUrl,
    optOutUrl: source?.optOutUrl ?? null,
  });

  // Per-action reply alias → routes broker responses to the inbound webhook.
  const replyToken = generateToken(16);
  const replyTo = `removals+${replyToken}@${config.removal.replyDomain}`;
  const toAddr = brokerEmailFrom(source.optOutUrl);
  if (toAddr === 'privacy@unknown.example') {
    throw badRequest('Could not determine a removal contact for this source — submit manually.');
  }
  const ccAddr = authorization.ccClient ? clientEmail : null;

  const agentPreamble = `I am submitting this request as the authorized agent for ${authorization.authorizedName}, who has authorized TwinID to act on their behalf. Written authorization is on file and available on request.\n\n`;
  const body = agentPreamble + (gen.emailBody ?? '');
  const subject = gen.emailSubject ?? `Personal information removal request — ${authorization.authorizedName}`;
  assertNoRemovalGuarantee(`${subject}\n${body}`); // §3/§14: never promise removal

  // Atomically CLAIM the action for submission before doing anything externally
  // visible (audit F07): a conditional UPDATE that only one concurrent request can
  // win, so a double-click can't email the broker twice. The old check-then-act guard
  // let two requests both pass the status read.
  const claimed = await db
    .update(schema.actions)
    .set({ actionStatus: 'submitted', userApproved: true, updatedAt: new Date() })
    .where(
      and(
        eq(schema.actions.id, actionId),
        notInArray(schema.actions.actionStatus, [
          'submitted',
          'awaiting_response',
          'responded',
          'rejected',
        ] as never),
      ),
    )
    .returning({ id: schema.actions.id });
  if (claimed.length === 0) {
    throw badRequest('This request has already been submitted on your behalf.');
  }

  // Persist the outbound record BEFORE sending (audit F07): if the send throws we
  // still have a record of exactly what was attempted. Inbound matching keys on the
  // reply token, not the provider id, so a null externalId is fine.
  await repo.insertMessage({
    actionId,
    direction: 'outbound',
    replyToken,
    fromAddr: config.removal.agentFrom,
    toAddr,
    ccAddr,
    subject,
    body,
    externalId: null,
  });

  try {
    await getEmailProvider().send({
      to: toAddr,
      from: config.removal.agentFrom,
      replyTo,
      cc: ccAddr ?? undefined,
      subject,
      text: body,
      html: `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(body)}</pre>`,
    });
  } catch (err) {
    // Send failed after we claimed it: release the claim so the user can retry. The
    // outbound record above documents the attempt; no duplicate email was sent.
    await actionsRepo.setActionStatus(actionId, 'approved', true);
    throw badRequest(
      `Could not send the removal request (${err instanceof Error ? err.message : 'delivery failed'}). Please try again.`,
    );
  }

  // Tamper-evident copy of exactly what was sent.
  await actionsRepo.insertEvidence({
    findingId: finding.id,
    actionId,
    evidenceType: 'request_copy',
    storageUrl: 'inline',
    hash: sha(`${toAddr}:${subject}:${body}`),
    description: `Submitted on behalf to ${toAddr}${ccAddr ? ` (cc ${ccAddr})` : ''}`,
  });

  await discoveryRepo.updateStatus(finding.id, 'action_in_progress');

  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'system', // TwinID acted as agent
    action: 'removal.submitted_on_behalf',
    targetType: 'action',
    targetId: actionId,
    justification: `Authorized agent for ${authorization.authorizedName}`,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  return getThread(userId, actionId);
}

// ── Inbound broker responses (webhook) → status + verification + feedback ─────

export async function handleInbound(payload: {
  to: string;
  from?: string;
  subject?: string;
  text?: string;
  externalId?: string;
}): Promise<{ matched: boolean; status?: string }> {
  const token = /removals\+([^@]+)@/.exec(payload.to)?.[1];
  if (!token) return { matched: false };
  const actionId = await repo.actionIdByReplyToken(token);
  if (!actionId) return { matched: false };

  // Idempotency: providers deliver at-least-once; skip a message we've already seen.
  if (payload.externalId && (await repo.messageByExternalId(payload.externalId))) {
    return { matched: true, status: 'duplicate' };
  }

  const action = await actionsRepo.getAction(actionId);
  if (!action) return { matched: false };
  const owner = await findingOwner(action.findingId);
  if (!owner) return { matched: true, status: 'orphaned' }; // identity/finding gone

  await repo.insertMessage({
    actionId,
    direction: 'inbound',
    fromAddr: payload.from ?? null,
    toAddr: payload.to,
    subject: payload.subject ?? null,
    body: payload.text ?? null,
    externalId: payload.externalId ?? null,
  });

  const text = (payload.text ?? '').toLowerCase();
  const rejected = /reject|denied|cannot|unable|decline/.test(text);
  const status = rejected ? 'rejected' : 'responded';
  await actionsRepo.setActionStatus(actionId, status);

  // Feedback loop + auto-verify against the live listing.
  await insertAlert(
    owner.identityId,
    rejected ? 'removal_rejected' : 'removal_response',
    rejected
      ? 'A data broker declined a removal request'
      : 'A data broker responded to your removal request',
    rejected
      ? 'Review the response and consider escalating or trying another channel.'
      : 'We received a response and re-checked the listing. See your action for details.',
  );
  if (!rejected) {
    await verificationService
      .start(owner.userId, action.findingId, { ipAddress: null, userAgent: null, sessionId: null })
      // Best-effort re-check; log rather than swallow so a broken audit/verify is visible.
      .catch((err: unknown) => {
        // eslint-disable-next-line no-console
        console.warn('[removal] post-inbound verification failed:', err instanceof Error ? err.message : err);
      });
  }

  await writeAudit({
    actor: 'system',
    action: `removal.inbound.${status}`,
    targetType: 'action',
    targetId: actionId,
  });

  return { matched: true, status };
}

export async function getThread(userId: string, actionId: string) {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile yet.');
  const action = await actionsRepo.getAction(actionId);
  if (!action) throw notFound('Action not found.');
  const finding = await discoveryRepo.getFinding(identity.id, action.findingId);
  if (!finding) throw forbidden();
  const messages = await repo.listMessages(actionId);
  return {
    actionId,
    status: action.actionStatus,
    messages: messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      from: m.fromAddr,
      to: m.toAddr,
      cc: m.ccAddr,
      subject: m.subject,
      body: m.body,
      receivedAt: m.receivedAt,
    })),
  };
}

// ── helpers ───────────────────────────────────────────────────────────────────

/** Resolve a finding's owning identity + user in one query (used by the webhook). */
async function findingOwner(
  findingId: string,
): Promise<{ identityId: string; userId: string } | null> {
  const rows = await db
    .select({ identityId: schema.findings.identityId, userId: schema.identities.userId })
    .from(schema.findings)
    .innerJoin(schema.identities, eq(schema.findings.identityId, schema.identities.id))
    .where(eq(schema.findings.id, findingId))
    .limit(1);
  return rows[0] ?? null;
}

async function insertAlert(identityId: string, alertType: string, title: string, message: string) {
  assertNoRemovalGuarantee(`${title}\n${message}`);
  await db.insert(schema.alerts).values({ identityId, alertType, severity: 'info', title, message });
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}
