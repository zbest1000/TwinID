import { FunnelEvent, bandFor, riskBandFor } from '@twinid/shared';
import { notFound } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as identityRepo from '../identity/identity.repo.js';
import * as exposureService from '../exposure/exposure.service.js';
import * as repo from './discovery.repo.js';
import { assembleFootprintGraph } from './footprint.js';

const ENTITY_LABEL: Record<string, string> = {
  email: 'email',
  username: 'username',
  name: 'name',
  employer: 'employer',
  location: 'city',
  school: 'school',
  phone: 'phone',
};

// Entity types distinctive enough to drive suppression when repeatedly rejected.
const DISTINCTIVE = new Set(['email', 'username']);

function explainEntities(entities: Array<{ entityType: string }>): string {
  const parts = Array.from(new Set(entities.map((e) => ENTITY_LABEL[e.entityType] ?? e.entityType)));
  return parts.length ? `Matched on ${parts.join(' + ')}` : 'Matched on weak signals';
}

/**
 * Partially mask a matched identifier for display — enough for the user to recognise which of
 * their accounts a finding is about, without fully revealing it. Names/cities aren't secret and
 * help confirm ownership, so they pass through; emails/phones/usernames are masked.
 */
function maskSignal(type: string, value: string): string {
  const v = (value ?? '').trim();
  if (!v) return v;
  if (type === 'email') {
    const [local, domain] = v.split('@');
    if (!local || !domain) return v;
    if (local.length <= 2) return `***@${domain}`;
    if (local.length <= 5) return `${local.slice(0, 2)}***@${domain}`;
    // Reveal the first AND last two chars of the local part for recognition (e.g.
    // "aguochabismark" -> "ag***rk"), keeping the middle hidden.
    return `${local.slice(0, 2)}***${local.slice(-2)}@${domain}`;
  }
  if (type === 'phone') {
    const d = v.replace(/\D/g, '');
    return d.length >= 4 ? `***-${d.slice(-4)}` : v;
  }
  if (type === 'username') return v.length > 2 ? `${v.slice(0, 2)}***` : v;
  return v;
}

/** The distinct (masked) signals that matched a finding — so the user can confirm it's theirs. */
function matchedSignalsFor(
  entities: Array<{ entityType: string; entityValue: string }>,
): Array<{ type: string; value: string }> {
  const seen = new Set<string>();
  const out: Array<{ type: string; value: string }> = [];
  for (const e of entities) {
    const value = maskSignal(e.entityType, e.entityValue);
    const key = `${e.entityType}:${value}`;
    if (!value || seen.has(key)) continue;
    seen.add(key);
    out.push({ type: e.entityType, value });
  }
  return out.slice(0, 4);
}

async function ownIdentity(userId: string) {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile yet.');
  return identity;
}

export async function list(userId: string, filter: repo.FindingFilter) {
  const identity = await ownIdentity(userId);
  const rows = await repo.listFindings(identity.id, filter);
  return rows.map((r) => ({
    id: r.id,
    sourceUrl: r.sourceUrl,
    title: r.title,
    snippet: r.snippet,
    sourceType: r.sourceType,
    sourceName: r.sourceName,
    confidenceScore: r.confidenceScore,
    confidenceBand: bandFor(r.confidenceScore),
    riskScore: r.riskScore,
    riskBand: riskBandFor(r.riskScore),
    riskExplanation: r.riskExplanation,
    matchExplanation: explainEntities(r.entities),
    matchedSignals: matchedSignalsFor(r.entities),
    ownershipStatus: r.ownershipStatus,
    findingStatus: r.findingStatus,
    discoveredAt: r.discoveredAt,
  }));
}

export async function detail(userId: string, id: string, ctx: ReqCtx) {
  const identity = await ownIdentity(userId);
  const finding = await repo.getFinding(identity.id, id);
  if (!finding) throw notFound('Finding not found.');
  const entities = await repo.entitiesFor(id);
  await emitEvent(FunnelEvent.REVIEWED_FIRST_FINDING, { userId, sessionId: ctx.sessionId }, {
    findingId: id,
  });
  return {
    ...finding,
    confidenceBand: bandFor(finding.confidenceScore),
    riskBand: riskBandFor(finding.riskScore),
    matchExplanation: explainEntities(entities),
    entities,
  };
}

export async function setOwnership(
  userId: string,
  id: string,
  ownership: 'mine' | 'not_mine' | 'unsure',
  ctx: ReqCtx,
) {
  const identity = await ownIdentity(userId);
  const finding = await repo.getFinding(identity.id, id);
  if (!finding) throw notFound('Finding not found.');

  await repo.updateOwnership(id, ownership);

  if (ownership === 'not_mine') {
    // Learn suppression from distinctive signals on a rejected finding (§7.4).
    const entities = await repo.entitiesFor(id);
    for (const e of entities) {
      if (DISTINCTIVE.has(e.entityType)) {
        await repo.recordNotMine(identity.id, e.entityType, e.entityValue);
      }
    }
    await repo.updateStatus(id, 'ignored');
  }

  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: `finding.ownership.${ownership}`,
    targetType: 'finding',
    targetId: id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  if (ownership === 'mine') {
    await emitEvent(FunnelEvent.CONFIRMED_FIRST_FINDING, { userId, sessionId: ctx.sessionId });
  }

  // Ownership changes which findings count as confirmed-high-risk → exposure shifts.
  await exposureService.recompute(identity.id);
  return list(userId, {});
}

/** "Everything connected to this finding" via shared identity signals (§6.4). */
export async function graph(userId: string, id: string) {
  const identity = await ownIdentity(userId);
  const finding = await repo.getFinding(identity.id, id);
  if (!finding) throw notFound('Finding not found.');
  const entities = await repo.entitiesFor(id);
  const related = await repo.relatedByEntities(identity.id, entities.map((e) => e.entityValue), id);

  // Group connected findings under the signal that links them.
  const groups = entities.map((e) => ({
    entityType: e.entityType,
    entityLabel: ENTITY_LABEL[e.entityType] ?? e.entityType,
    entityValue: e.entityValue,
    findings: related
      .filter((r) => r.entityValue === e.entityValue)
      .map((r) => ({ id: r.findingId, title: r.title, riskScore: r.riskScore, sourceType: r.sourceType })),
  }));

  return {
    center: { id: finding.id, title: finding.title, sourceUrl: finding.sourceUrl },
    groups: groups.filter((g) => g.findings.length > 0),
    connectedCount: new Set(related.map((r) => r.findingId)).size,
  };
}

/**
 * The whole-footprint graph: YOU → your signals → every source that exposes them.
 * A read-only aggregation over the identity's own findings (own-identity via ownIdentity).
 */
export async function footprint(userId: string) {
  const identity = await ownIdentity(userId);
  const findings = await repo.listFindings(identity.id, { limit: 200 });
  return assembleFootprintGraph(
    findings.map((f) => ({
      id: f.id,
      sourceName: f.sourceName,
      sourceType: f.sourceType,
      sourceUrl: f.sourceUrl,
      title: f.title,
      snippet: f.snippet,
      riskScore: f.riskScore,
      ownershipStatus: f.ownershipStatus,
      entities: f.entities.map((e) => ({ entityType: e.entityType, entityValue: e.entityValue })),
    })),
  );
}

export async function setStatus(userId: string, id: string, status: string, ctx: ReqCtx) {
  const identity = await ownIdentity(userId);
  const finding = await repo.getFinding(identity.id, id);
  if (!finding) throw notFound('Finding not found.');
  await repo.updateStatus(id, status);
  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: `finding.status.${status}`,
    targetType: 'finding',
    targetId: id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  if (status === 'removed') await exposureService.recompute(identity.id);
  return { ok: true };
}
