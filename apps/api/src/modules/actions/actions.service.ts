import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { FunnelEvent } from '@twinid/shared';
import { AppError, notFound, forbidden, badRequest } from '../../shared/http/errors.js';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import { guidanceTopicFor, isNonRemovablePublicRecord, publicRecordDetail } from '../discovery/public-records.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import { getScreenshotProvider } from '../../shared/providers/factory.js';
import {
  contentTypeForKey,
  getStorageService,
  isStoredObjectKey,
} from '../../shared/storage/storage.service.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as identityRepo from '../identity/identity.repo.js';
import * as discoveryRepo from '../discovery/discovery.repo.js';
import { contactForSource } from '../directory/directory.service.js';
import { generateAction, removalSubject, type ActionType } from './templates.js';
import * as repo from './actions.repo.js';
import { loadRemovalStatus } from '../removal/removal-status.loader.js';
import { buildAssistPlan, type AssistPlan, type AssistRequest } from '../removal/optout-assist.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** Render a stored E.164 phone as a readable form for the removal letter. */
function formatPhone(value: string): string {
  const d = value.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) return `(${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  return value;
}

const fullNameOf = (i: { legalFirstName: string | null; legalLastName: string | null }) =>
  [i.legalFirstName, i.legalLastName].filter(Boolean).join(' ') || null;

async function ownIdentity(userId: string) {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile yet.');
  return identity;
}

/** Resolve an action and assert it belongs to the requesting user (via its finding). */
async function ownedAction(userId: string, actionId: string) {
  const identity = await ownIdentity(userId);
  const action = await repo.getAction(actionId);
  if (!action) throw notFound('Action not found.');
  const finding = await discoveryRepo.getFinding(identity.id, action.findingId);
  if (!finding) throw forbidden();
  return { identity, action, finding };
}

export async function createAction(
  userId: string,
  findingId: string,
  actionType: ActionType,
  ctx: ReqCtx,
) {
  const identity = await ownIdentity(userId);
  const finding = await discoveryRepo.getFinding(identity.id, findingId);
  if (!finding) throw notFound('Finding not found.');
  const source = await discoveryRepo.sourceById(finding.sourceId);
  // Public records that cannot be removed (county property records, official business
  // filings, portals that keep public-record pages): a removal request would be a
  // promise we cannot keep. Refuse clearly and point at the guidance instead.
  if (
    (actionType === 'request_removal' || actionType === 'make_private') &&
    isNonRemovablePublicRecord(source)
  ) {
    const topic = guidanceTopicFor(finding.contentType ?? source?.sourceType);
    const message = `${source?.sourceName ?? 'This source'} does not remove this kind of public record, so TwinID will not prepare a removal request for it. ${publicRecordDetail(finding.contentType ?? source?.sourceType)}`;
    assertNoRemovalGuarantee(message);
    throw new AppError(400, 'removal_not_supported', message, {
      sourceName: source?.sourceName ?? null,
      sourceType: finding.contentType ?? source?.sourceType ?? null,
      guidanceTopic: topic,
      guidanceHref: topic ? `/app/protect/${topic}` : null,
    });
  }
  const fullName = fullNameOf(identity);

  // Name the record by its strongest matched signal so the request is actionable even
  // when the finding URL is a volatile search page.
  const entities = await discoveryRepo.entitiesFor(findingId);
  const DETAIL_LABEL: Record<string, string> = {
    email: 'Email address',
    phone: 'Phone number',
    username: 'Username',
  };
  let matchedDetail: { label: string; value: string } | null = null;
  for (const t of ['email', 'phone', 'username']) {
    const e = entities.find((x) => x.entityType === t);
    if (e) {
      matchedDetail = { label: DETAIL_LABEL[t]!, value: t === 'phone' ? formatPhone(e.entityValue) : e.entityValue };
      break;
    }
  }

  const gen = generateAction(actionType, {
    fullName,
    sourceName: source?.sourceName ?? null,
    sourceType: finding.contentType,
    sourceUrl: finding.sourceUrl,
    optOutUrl: source?.optOutUrl ?? null,
    contact: actionType === 'request_removal' ? await contactForSource(source) : null,
    matchedDetail,
  });

  const action = await repo.createAction(findingId, actionType);
  await repo.insertSteps(action.id, gen.steps);

  // Capture before-evidence + the generated request, both hashed + timestamped (§11).
  if (actionType === 'request_removal' || actionType === 'make_private') {
    const shot = await getScreenshotProvider().capture(finding.sourceUrl);
    try {
      await repo.insertEvidence({
        findingId,
        actionId: action.id,
        evidenceType: 'screenshot_before',
        storageUrl: shot.storageUrl,
        hash: shot.hash,
        description:
          shot.captured === false
            ? 'Before-state capture unavailable (the page could not be fetched)'
            : 'Before-state capture',
      });
    } catch (err) {
      if (isStoredObjectKey(shot.storageUrl)) {
        await getStorageService()
          .delete(shot.storageUrl)
          .catch(() => console.error('before-capture: could not discard a stored snapshot after a failed insert'));
      }
      throw err;
    }
  }
  if (gen.emailBody) {
    await repo.insertEvidence({
      findingId,
      actionId: action.id,
      evidenceType: 'request_copy',
      storageUrl: 'inline',
      hash: sha(gen.emailBody),
      description: gen.emailBody,
    });
  }

  // Status transitions.
  if (actionType === 'monitor') {
    await discoveryRepo.updateStatus(findingId, 'monitoring');
    await repo.setActionStatus(action.id, 'completed', true);
  } else if (actionType === 'keep') {
    await repo.setActionStatus(action.id, 'completed', true);
  } else {
    await discoveryRepo.updateStatus(findingId, 'action_pending');
  }

  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: `action.create.${actionType}`,
    targetType: 'action',
    targetId: action.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await emitEvent(FunnelEvent.CREATED_FIRST_ACTION, { userId, sessionId: ctx.sessionId }, {
    actionType,
  });

  return detail(userId, action.id);
}

export async function detail(userId: string, actionId: string) {
  const { identity, action, finding } = await ownedAction(userId, actionId);
  const fullName = fullNameOf(identity);
  const [steps, evidence, verification] = await Promise.all([
    repo.listSteps(actionId),
    repo.listEvidenceForFinding(finding.id),
    repo.latestVerification(finding.id),
  ]);
  const template = evidence.find((e) => e.evidenceType === 'request_copy');
  // Honest, derived removal status (displayStatus / submittedAt / deadlineAt / …):
  // see modules/removal/removal-status.ts. Stored enum values are unchanged.
  const source = await discoveryRepo.sourceById(finding.sourceId);
  const removalStatus = await loadRemovalStatus({
    action,
    contentType: finding.contentType,
    verification,
    steps,
    publicRecordDetail: isNonRemovablePublicRecord(source)
      ? publicRecordDetail(finding.contentType ?? source?.sourceType)
      : null,
  });
  // Read live, not from the stored steps: a link staff corrected since is the one to use.
  const contact = action.actionType === 'request_removal' ? await contactForSource(source) : null;
  const takesEmail = contact?.method === 'email' || contact?.method === 'online_and_email';
  return {
    id: action.id,
    actionType: action.actionType,
    actionStatus: action.actionStatus,
    ...removalStatus,
    userApproved: action.userApproved,
    finding: {
      id: finding.id,
      title: finding.title,
      sourceUrl: finding.sourceUrl,
      findingStatus: finding.findingStatus,
      riskScore: finding.riskScore,
    },
    steps,
    evidence: evidence.map((e) => ({
      id: e.id,
      type: e.evidenceType,
      hash: e.hash,
      capturedAt: e.capturedAt,
      description: e.evidenceType === 'request_copy' ? undefined : e.description,
      // Set when the evidence is a stored file (upload or page snapshot) the owner can
      // download from GET /evidence/:id/file.
      downloadPath: isStoredObjectKey(e.storageUrl) ? `/evidence/${e.id}/file` : null,
    })),
    emailTemplate: template?.description ?? null,
    contact,
    // Prefill for brokers that take requests by email.
    emailTo: takesEmail ? (contact.contactEmails[0] ?? null) : null,
    emailSubject: contact ? removalSubject(fullName) : null,
    verification: verification
      ? { status: verification.status, checkedAt: verification.checkedAt }
      : null,
  };
}

export async function listActions(userId: string) {
  const identity = await ownIdentity(userId);
  const rows = await repo.listForIdentity(identity.id);
  return Promise.all(rows.map((r) => detail(userId, r.action.id)));
}

/** "www.example.com" → "example.com", for naming a site TwinID has no directory entry for. */
function siteOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/**
 * The plan for the local assisted opt-out helper (scripts/optout-assist.mjs): one entry
 * per broker web form, for removal requests the user has approved and not yet sent
 * (displayStatus 'not_submitted', the same test the Actions page shows as "Not sent yet").
 * It carries the user's name, email, city and listing links, so it is only ever returned
 * to the signed-in owner and is not stored.
 */
export async function assistPlan(userId: string): Promise<AssistPlan> {
  const identity = await ownIdentity(userId);
  const rows = await repo.listForIdentity(identity.id);
  const requests: AssistRequest[] = [];
  for (const { action, finding } of rows) {
    if (action.actionType !== 'request_removal' || !action.userApproved) continue;
    const d = await detail(userId, action.id);
    if (d.displayStatus !== 'not_submitted') continue;
    requests.push({
      actionId: action.id,
      broker: d.contact?.name ?? siteOf(finding.sourceUrl),
      listingUrl: finding.sourceUrl,
      method: d.contact?.method ?? null,
      optOutUrl: d.contact?.optOutUrl ?? null,
      requirements: d.contact?.requirements.map((r) => r.label) ?? [],
    });
  }
  const [emails, locations] = await Promise.all([identityRepo.listEmails(identity.id), identityRepo.listLocations(identity.id)]);
  const email = (emails.find((e) => e.isPrimary) ?? emails[0])?.email ?? null;
  const home = locations.find((l) => l.current) ?? locations[0];
  // Oldest approved request first, so the order is stable between downloads.
  return buildAssistPlan(requests.reverse(), {
    firstName: identity.legalFirstName,
    lastName: identity.legalLastName,
    email,
    city: home?.city ?? null,
    state: home?.state ?? null,
  });
}

export async function approve(userId: string, actionId: string, ctx: ReqCtx) {
  const { identity, action } = await ownedAction(userId, actionId);
  await repo.setActionStatus(actionId, 'in_progress', true);
  await discoveryRepo.updateStatus(action.findingId, 'action_in_progress');
  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'action.approve',
    targetType: 'action',
    targetId: actionId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return detail(userId, actionId);
}

export async function completeStep(userId: string, actionId: string, stepId: string, ctx: ReqCtx) {
  const { identity } = await ownedAction(userId, actionId);
  const step = await repo.getStep(stepId);
  if (!step || step.actionId !== actionId) throw notFound('Step not found.');
  await repo.completeStep(stepId);
  const steps = await repo.listSteps(actionId);
  if (steps.every((s) => s.status === 'done')) {
    await repo.setActionStatus(actionId, 'completed');
  }
  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'action.complete_step',
    targetType: 'action_step',
    targetId: stepId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return detail(userId, actionId);
}

export async function addAfterEvidence(
  userId: string,
  actionId: string,
  input: { description: string; url?: string },
  ctx: ReqCtx,
) {
  const { identity, action } = await ownedAction(userId, actionId);
  const ev = await repo.insertEvidence({
    findingId: action.findingId,
    actionId,
    evidenceType: 'screenshot_after',
    storageUrl: input.url ?? 'user-note',
    hash: sha(`${input.url ?? ''}:${input.description}`),
    description: input.description,
  });
  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'action.add_evidence',
    targetType: 'evidence',
    targetId: ev.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return detail(userId, actionId);
}

/**
 * Upload a real binary after-evidence file (brief §2.1 #11 — evidence is now stored
 * bytes, not just a URL/note). Stored in object storage; the hash is over the actual
 * bytes so the evidence stays tamper-verifiable.
 */
export async function uploadAfterEvidence(
  userId: string,
  actionId: string,
  file: { buffer: Buffer; filename: string; contentType: string },
  description: string,
  ctx: ReqCtx,
) {
  const { identity, action } = await ownedAction(userId, actionId);
  if (file.buffer.length === 0) throw badRequest('Empty file.');
  const stored = await getStorageService().put(
    `evidence/${action.findingId}`,
    file.buffer,
    file.contentType,
  );
  let ev: Awaited<ReturnType<typeof repo.insertEvidence>>;
  try {
    ev = await repo.insertEvidence({
      findingId: action.findingId,
      actionId,
      evidenceType: 'screenshot_after',
      storageUrl: stored.key,
      hash: stored.hash, // sha256 of the actual bytes
      description: description || file.filename,
    });
  } catch (err) {
    // No object may exist without a row pointing at it (deletion finds files via rows).
    await getStorageService()
      .delete(stored.key)
      .catch(() => console.error('evidence upload: could not discard a stored file after a failed insert'));
    throw err;
  }
  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'action.add_evidence',
    targetType: 'evidence',
    targetId: ev.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return detail(userId, actionId);
}

/**
 * The bytes of one stored evidence file (an upload or a before-state page snapshot),
 * for its owner only. Audited as evidence access. 404 when the evidence is not the
 * caller's, is not a stored file (a note, link or inline copy), or the object is gone.
 */
export async function evidenceFile(userId: string, evidenceId: string, ctx: ReqCtx) {
  const identity = await ownIdentity(userId);
  const rows = await db
    .select({ e: schema.evidence })
    .from(schema.evidence)
    .innerJoin(schema.findings, eq(schema.evidence.findingId, schema.findings.id))
    .where(and(eq(schema.evidence.id, evidenceId), eq(schema.findings.identityId, identity.id)))
    .limit(1);
  const ev = rows[0]?.e;
  if (!ev || !isStoredObjectKey(ev.storageUrl)) throw notFound('No stored file for that evidence.');
  const body = await getStorageService().get(ev.storageUrl);
  if (!body) throw notFound('That file is no longer in storage.');
  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'evidence.download',
    targetType: 'evidence',
    targetId: ev.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  // Page snapshots are stored as raw HTML bytes under .bin; name them .html. They are
  // always served as an attachment (never rendered by the API origin).
  const stored = ev.storageUrl.split('.').pop() ?? 'bin';
  const ext = stored === 'bin' && ev.storageUrl.startsWith('snapshots/') ? 'html' : stored;
  return {
    body,
    contentType: contentTypeForKey(ev.storageUrl),
    filename: `twinid-evidence-${ev.evidenceType}-${ev.id.slice(0, 8)}.${ext}`,
  };
}
