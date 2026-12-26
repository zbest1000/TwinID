import { createHash } from 'node:crypto';
import { and, eq, lt, notInArray } from 'drizzle-orm';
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
import { contactForSource } from '../directory/directory.service.js';
import * as repo from './removal.repo.js';
import { classifyBrokerReply } from './removal-status.js';
import { loadRemovalStatus } from './removal-status.loader.js';
import { requireFeature } from '../features/features.service.js';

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
  // Refused with 503 feature_unavailable (GET /features reports agentSubmission: false).
  requireFeature('agentSubmission');

  const source = await discoveryRepo.sourceById(finding.sourceId);
  const contact = await contactForSource(source);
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
    contact,
  });

  // Per-action reply alias → routes broker responses to the inbound webhook.
  const replyToken = generateToken(16);
  const replyTo = `removals+${replyToken}@${config.removal.replyDomain}`;
  // The directory's address for this broker; the privacy@ guess is only the fallback.
  const toAddr = contact?.contactEmails[0] ?? brokerEmailFrom(source.optOutUrl);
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
  // win, so a double-click can't email the broker twice.
  //
  // The claim moves the action to the intermediate state 'submitting' — NOT
  // 'submitted'. It only becomes 'submitted' after the provider accepted the email,
  // so a process crash between the claim and the send can no longer leave an action
  // that says "submitted" with no email behind it. reapStuckSubmissions() resolves
  // claims that never completed.
  const claimed = await db
    .update(schema.actions)
    .set({ actionStatus: 'submitting', userApproved: true, updatedAt: new Date() })
    .where(
      and(
        eq(schema.actions.id, actionId),
        notInArray(schema.actions.actionStatus, [
          'submitting',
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
  const outbound = await repo.insertMessage({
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

  let sent: { id: string };
  try {
    sent = await getEmailProvider().send({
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
    // outbound record above documents the attempt (it keeps a null provider id, i.e.
    // "never confirmed sent"); no duplicate email was sent.
    await releaseClaim(actionId);
    throw badRequest(
      `Could not send the removal request (${err instanceof Error ? err.message : 'delivery failed'}). Please try again.`,
    );
  }

  // The provider accepted the message. Record its id on the outbound row FIRST: that
  // id is the durable proof-of-send the reaper uses to tell "sent, then crashed" from
  // "crashed before sending".
  await repo.markMessageSent(outbound.id, `out:${sent.id}`);
  await finalizeSubmission({
    actionId,
    findingId: finding.id,
    userId,
    identityId: identity.id,
    toAddr,
    ccAddr,
    subject,
    body,
    // No name here: audit rows outlive account deletion. The authorization row id is
    // the reference (it joins to nothing once the account is purged).
    justification: `Authorized agent under removal authorization ${authorization.id}`,
    ctx,
  });

  return getThread(userId, actionId);
}

/** Give a claimed-but-unsent action back to the user ('submitting' → 'approved'). */
async function releaseClaim(actionId: string): Promise<boolean> {
  const rows = await db
    .update(schema.actions)
    .set({ actionStatus: 'approved', userApproved: true, updatedAt: new Date() })
    .where(and(eq(schema.actions.id, actionId), eq(schema.actions.actionStatus, 'submitting')))
    .returning({ id: schema.actions.id });
  return rows.length > 0;
}

/**
 * Complete a confirmed send: 'submitting' → 'submitted' (conditional, so it runs at
 * most once even if the request path and the reaper race), then evidence, finding
 * status and audit.
 */
async function finalizeSubmission(a: {
  actionId: string;
  findingId: string;
  userId: string | null;
  identityId: string | null;
  toAddr: string;
  ccAddr: string | null;
  subject: string;
  body: string;
  justification: string;
  ctx: ReqCtx;
}): Promise<boolean> {
  const flipped = await db
    .update(schema.actions)
    .set({ actionStatus: 'submitted', updatedAt: new Date() })
    .where(and(eq(schema.actions.id, a.actionId), eq(schema.actions.actionStatus, 'submitting')))
    .returning({ id: schema.actions.id });
  if (flipped.length === 0) return false;

  // Tamper-evident copy of exactly what was sent.
  await actionsRepo.insertEvidence({
    findingId: a.findingId,
    actionId: a.actionId,
    evidenceType: 'request_copy',
    storageUrl: 'inline',
    hash: sha(`${a.toAddr}:${a.subject}:${a.body}`),
    description: `Submitted on behalf to ${a.toAddr}${a.ccAddr ? ` (cc ${a.ccAddr})` : ''}`,
  });

  await discoveryRepo.updateStatus(a.findingId, 'action_in_progress');

  await writeAudit({
    userId: a.userId,
    identityId: a.identityId,
    actor: 'system', // TwinID acted as agent
    action: 'removal.submitted_on_behalf',
    targetType: 'action',
    targetId: a.actionId,
    justification: a.justification,
    ipAddress: a.ctx.ipAddress,
    userAgent: a.ctx.userAgent,
  });
  return true;
}

// ── Crash recovery for in-flight submissions ─────────────────────────────────

export interface ReapResult {
  /** Stuck claims examined. */
  examined: number;
  /** The email HAD been accepted by the provider → completed as 'submitted'. */
  finalized: number;
  /** No proof the email was sent → returned to 'approved' and the user was alerted. */
  released: number;
  errors: string[];
}

/**
 * Resolve removal submissions stuck in 'submitting' (the process died between the
 * claim and the end of submitOnBehalf). Call it from a scheduler every few minutes;
 * it is idempotent and safe to run concurrently (every transition is a conditional
 * UPDATE on the 'submitting' state).
 *
 *  - Outbound row carries a provider message id → the send succeeded and only the
 *    bookkeeping was lost: finish it ('submitted' + evidence + audit).
 *  - No provider id → we cannot show the email left: release the claim to 'approved'
 *    and alert the user to send it again. It is NEVER re-sent automatically.
 *
 * `olderThanMs` must comfortably exceed the email provider timeout so a slow but
 * live request is not reaped (default REMOVAL_STUCK_SUBMISSION_MINUTES = 10).
 */
export async function reapStuckSubmissions(
  olderThanMs: number = config.removal.stuckSubmissionMinutes * 60_000,
  now: Date = new Date(),
): Promise<ReapResult> {
  const cutoff = new Date(now.getTime() - olderThanMs);
  const stuck = await db
    .select({ id: schema.actions.id, findingId: schema.actions.findingId })
    .from(schema.actions)
    .where(and(eq(schema.actions.actionStatus, 'submitting'), lt(schema.actions.updatedAt, cutoff)))
    .limit(200);

  const result: ReapResult = { examined: stuck.length, finalized: 0, released: 0, errors: [] };
  for (const action of stuck) {
    try {
      const owner = await findingOwner(action.findingId);
      const outbound = (await repo.listMessages(action.id)).filter((m) => m.direction === 'outbound').at(-1);
      if (outbound?.externalId) {
        const done = await finalizeSubmission({
          actionId: action.id,
          findingId: action.findingId,
          userId: owner?.userId ?? null,
          identityId: owner?.identityId ?? null,
          toAddr: outbound.toAddr ?? '',
          ccAddr: outbound.ccAddr,
          subject: outbound.subject ?? '',
          body: outbound.body ?? '',
          justification: 'Recovered after an interrupted submission (provider had accepted the message)',
          ctx: { ipAddress: null, userAgent: null, sessionId: null },
        });
        if (done) result.finalized++;
        continue;
      }
      if (!(await releaseClaim(action.id))) continue; // someone else resolved it
      result.released++;
      if (owner) {
        await insertAlert(
          owner.identityId,
          'removal_submission_interrupted',
          'A removal request may not have been sent',
          'We could not confirm that this request reached the data broker, so it has been returned to you. Open the action and submit it again.',
        );
      }
      await writeAudit({
        userId: owner?.userId ?? null,
        identityId: owner?.identityId ?? null,
        actor: 'system',
        action: 'removal.submission_released',
        targetType: 'action',
        targetId: action.id,
        justification: 'Interrupted submission with no proof of send; returned to the user',
      });
    } catch (err) {
      result.errors.push(`${action.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return result;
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

  // What the broker CLAIMS (removed / no record / rejected / mere acknowledgement).
  // Stored action states stay 'rejected' | 'responded'; the claim itself is derived
  // from the stored reply on read (removal-status.ts), so nothing here ever marks a
  // finding as removed on the broker's word alone.
  const kind = classifyBrokerReply(`${payload.subject ?? ''}\n${payload.text ?? ''}`);
  const rejected = kind === 'rejected';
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
      : kind === 'removed'
        ? 'The broker says it removed your record. We are re-checking the listing ourselves; see your action for what we could confirm.'
        : kind === 'no_record'
          ? 'The broker says it holds no record matching your details. We are re-checking the listing ourselves; see your action for what we could confirm.'
          : 'The broker replied but has not yet said the record was removed. See your action for the message.',
  );
  // Re-check the live listing only when the broker made a claim worth checking.
  if (kind === 'removed' || kind === 'no_record') {
    await verificationService
      .start(
        owner.userId,
        action.findingId,
        { ipAddress: null, userAgent: null, sessionId: null },
        { triggeredBy: 'system' },
      )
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
  const removalStatus = await loadRemovalStatus({
    action,
    contentType: finding.contentType,
    verification: await actionsRepo.latestVerification(finding.id),
    steps: await actionsRepo.listSteps(actionId),
  });
  return {
    actionId,
    status: action.actionStatus,
    ...removalStatus,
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
