import {
  FunnelEvent,
  bandFor,
  confidenceLabelFor,
  riskBandFor,
  riskLabelFor,
  type MatchedSignal,
} from '@twinid/shared';
import { badRequest, notFound } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as identityRepo from '../identity/identity.repo.js';
import * as exposureService from '../exposure/exposure.service.js';
import { contactForSource } from '../directory/directory.service.js';
import * as repo from './discovery.repo.js';
import { assembleFootprintGraph } from './footprint.js';
import { detectIndicators } from './risk.js';
import {
  guidanceTopicFor,
  isNonRemovablePublicRecord,
  publicRecordDetail,
} from './public-records.js';
import {
  CLOSED_ACTION_STATUSES,
  ENTITY_LABEL,
  actionsFor,
  explainEntities,
  maskSnippet,
  matchedSignalsFor,
  riskRowFor,
  unmatchedSignalsFor,
  verificationsFor,
} from './finding-detail.js';

// Entity types distinctive enough to drive suppression when repeatedly rejected.
const DISTINCTIVE = new Set(['email', 'username']);

/**
 * Statuses a user may set directly. `removed` is deliberately absent: a finding only
 * becomes removed when the verification flow confirms it (§8.1) — otherwise anyone could
 * award themselves the removal credit. The action_* states belong to the actions flow.
 */
export const USER_SETTABLE_STATUSES = ['new', 'monitoring', 'ignored', 'escalated'] as const;
export type UserSettableStatus = (typeof USER_SETTABLE_STATUSES)[number];

async function ownIdentity(userId: string) {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile yet.');
  return identity;
}

type ListRow = Awaited<ReturnType<typeof repo.listFindings>>[number];

function toListItem(r: ListRow) {
  return {
    id: r.id,
    sourceUrl: r.sourceUrl,
    title: r.title,
    snippet: r.snippet,
    // The user's own emails / phones masked — prefer this for display.
    maskedSnippet: maskSnippet(r.snippet, r.entities),
    // The finding's own content type (what the result IS: broker | breach | paste |
    // property_record | business_record | …), falling back to the registry source's type.
    // GET /findings?sourceType= filters on the same value.
    sourceType: r.contentType ?? r.sourceType,
    sourceName: r.sourceName,
    confidenceScore: r.confidenceScore,
    confidenceBand: bandFor(r.confidenceScore),
    confidenceLabel: confidenceLabelFor(r.confidenceScore),
    riskScore: r.riskScore,
    riskBand: riskBandFor(r.riskScore),
    riskLabel: riskLabelFor(r.riskScore),
    riskExplanation: r.riskExplanation,
    matchExplanation: explainEntities(r.entities),
    matchedSignals: matchedSignalsFor(r.entities, 4).map(({ type, value }) => ({ type, value })),
    ownershipStatus: r.ownershipStatus,
    findingStatus: r.findingStatus,
    discoveredAt: r.discoveredAt,
  };
}

/** One page of findings plus the total matching the filter (for x-total-count). */
export async function listPage(userId: string, filter: repo.FindingFilter) {
  const identity = await ownIdentity(userId);
  const [rows, total] = await Promise.all([
    repo.listFindings(identity.id, filter),
    repo.countFindings(identity.id, filter),
  ]);
  return { items: rows.map(toListItem), total };
}

/**
 * Findings as a plain array. With an explicit `limit` this is one page; WITHOUT one it
 * returns every matching finding (paged internally) — callers such as the data export
 * must not be silently truncated.
 */
export async function list(userId: string, filter: repo.FindingFilter) {
  const identity = await ownIdentity(userId);
  if (filter.limit !== undefined) {
    return (await repo.listFindings(identity.id, filter)).map(toListItem);
  }
  const all: ListRow[] = [];
  for (let offset = filter.offset ?? 0; ; offset += repo.FINDINGS_MAX_LIMIT) {
    const page = await repo.listFindings(identity.id, { ...filter, limit: repo.FINDINGS_MAX_LIMIT, offset });
    all.push(...page);
    if (page.length < repo.FINDINGS_MAX_LIMIT) break;
  }
  return all.map(toListItem);
}

const ENTITY_TO_SIGNAL: Record<string, MatchedSignal['type']> = {
  email: 'email_exact',
  phone: 'phone_exact',
  username: 'username_unique',
  name: 'name_full',
  employer: 'employer',
  location: 'location_city',
  school: 'school',
  address: 'address_exact',
  business: 'business_name',
};

/** Everything the finding detail drawer needs, in one own-identity read. */
export async function detail(userId: string, id: string, ctx: ReqCtx) {
  const identity = await ownIdentity(userId);
  const finding = await repo.getFinding(identity.id, id);
  if (!finding) throw notFound('Finding not found.');

  const [
    entities,
    source,
    riskRow,
    actions,
    verifications,
    emails,
    phones,
    aliases,
    employers,
    locations,
    schools,
    properties,
    businesses,
  ] = await Promise.all([
      repo.entitiesFor(id),
      repo.sourceById(finding.sourceId),
      riskRowFor(id),
      actionsFor(id),
      verificationsFor(id),
      identityRepo.listEmails(identity.id),
      identityRepo.listPhones(identity.id),
      identityRepo.listAliases(identity.id),
      identityRepo.listEmployers(identity.id),
      identityRepo.listLocations(identity.id),
      identityRepo.listSchools(identity.id),
      identityRepo.listProperties(identity.id),
      identityRepo.listBusinesses(identity.id),
    ]);

  await emitEvent(FunnelEvent.REVIEWED_FIRST_FINDING, { userId, sessionId: ctx.sessionId }, {
    findingId: id,
  });

  const sourceType = finding.contentType ?? source?.sourceType ?? null;
  const contact = await contactForSource(source);
  const signals: MatchedSignal[] = entities
    .filter((e) => ENTITY_TO_SIGNAL[e.entityType])
    .map((e) => ({ type: ENTITY_TO_SIGNAL[e.entityType]!, value: e.entityValue }));
  const matchedTypes = new Set(entities.map((e) => e.entityType));
  const openAction = actions.find((a) => !CLOSED_ACTION_STATUSES.has(a.actionStatus)) ?? null;
  const latestAction = actions[0] ?? null;
  const nonRemovable = isNonRemovablePublicRecord(source);
  const indicators = detectIndicators({
    sourceType: sourceType ?? 'search_engine',
    signals,
    knownPhones: phones.map((p) => p.phoneNumber),
    knownAddresses: properties.map((p) => p.addressLine1),
    text: `${finding.title ?? ''} ${finding.snippet ?? ''}`,
  });
  const actionView = (a: (typeof actions)[number]) => ({
    id: a.id,
    actionType: a.actionType,
    actionStatus: a.actionStatus,
    userApproved: a.userApproved,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  });

  return {
    ...finding,
    sourceType,
    // The user's own emails / phones are masked in the snippet; `snippet` stays raw for
    // backwards compatibility — render `maskedSnippet`.
    maskedSnippet: maskSnippet(finding.snippet, entities),
    confidenceBand: bandFor(finding.confidenceScore),
    confidenceLabel: confidenceLabelFor(finding.confidenceScore),
    riskBand: riskBandFor(finding.riskScore),
    riskLabel: riskLabelFor(finding.riskScore),
    matchExplanation: explainEntities(entities),
    matchedSignals: matchedSignalsFor(entities),
    // Details on the user's profile that this result does NOT show (absence, not conflict).
    unmatchedSignals: unmatchedSignalsFor(entities, {
      name: Boolean(identity.legalFirstName || identity.legalLastName || identity.preferredName),
      email: emails.length > 0,
      phone: phones.length > 0,
      username: aliases.some((a) => a.aliasType === 'username' || a.aliasType === 'handle'),
      employer: employers.length > 0,
      location: locations.length > 0,
      school: schools.length > 0,
      // Record findings only: a property record is checked for the address, a business
      // record for the business and the (home) address.
      ...(sourceType === 'property_record' ? { address: properties.length > 0 } : {}),
      ...(sourceType === 'business_record' ? { address: properties.length > 0, business: businesses.length > 0 } : {}),
    }),
    // The engine stores only the signals that matched; it does not record contradicting
    // evidence (e.g. a different city on the page), so this is always empty for now.
    mismatchedSignals: [] as Array<{ type: string; label: string; detail: string }>,
    // §7.5: a name on its own can never rise above "Possibly you".
    nameOnlyMatch: matchedTypes.size === 1 && matchedTypes.has('name'),
    risk: {
      overall: finding.riskScore,
      band: riskBandFor(finding.riskScore),
      label: riskLabelFor(finding.riskScore),
      explanation: riskRow?.explanation ?? null,
      subScores: riskRow
        ? {
            privacy: riskRow.privacyRisk,
            security: riskRow.securityRisk,
            reputation: riskRow.reputationRisk,
            employment: riskRow.employmentRisk,
            family: riskRow.familyRisk,
            executive: riskRow.executiveRisk,
          }
        : null,
      // What this finding exposes, re-derived from its stored text + matched signals.
      indicators,
    },
    // Public records (county property records, official business filings, …) whose
    // registry entry says removal is not supported: removal requests are refused and
    // verification answers `not_applicable`. Point the user at the guidance instead.
    nonRemovablePublicRecord: nonRemovable,
    publicRecordDetail: nonRemovable ? publicRecordDetail(sourceType) : null,
    // Which /guidance/:topic page helps with this finding (records → their topic; a
    // finding exposing a government ID → government-id), or null.
    guidanceTopic: indicators.includes('government_id') ? 'government-id' : guidanceTopicFor(sourceType),
    riskExplanation: riskRow?.explanation ?? null,
    source: source
      ? {
          id: source.id,
          name: source.sourceName,
          type: source.sourceType,
          baseUrl: source.baseUrl,
          removalSupported: source.removalSupported,
          optOutUrl: source.optOutUrl,
          optOutMethod: source.optOutMethod,
          requiresId: source.requiresId,
          removalNotes: source.removalNotes,
          jurisdiction: source.jurisdiction,
          // "Who to contact": route, requirements, family and freshness from the broker
          // directory. Null when there is nobody to ask (public records that stay up).
          contact,
        }
      : null,
    openAction: openAction ? actionView(openAction) : null,
    latestAction: latestAction ? actionView(latestAction) : null,
    verifications: verifications.map((v) => ({
      id: v.id,
      status: v.status,
      httpStatus: v.httpStatus,
      identifyingTextPresent: v.identifyingTextPresent,
      searchSnippetPresent: v.searchSnippetPresent,
      checkedAt: v.checkedAt,
    })),
    removalVerified: finding.findingStatus === 'removed' && verifications[0]?.status === 'verified_removed',
    entities,
  };
}

export async function setOwnership(
  userId: string,
  id: string,
  ownership: 'mine' | 'not_mine' | 'unsure' | 'unreviewed',
  ctx: ReqCtx,
  /** Which page of findings to return afterwards (defaults to the first page). */
  listFilter: repo.FindingFilter = {},
) {
  const identity = await ownIdentity(userId);
  const finding = await repo.getFinding(identity.id, id);
  if (!finding) throw notFound('Finding not found.');

  await repo.updateOwnership(id, ownership);

  // Suppression (§7.4) is a recount of the DISTINCT findings marked not-mine per
  // distinctive signal, so it must be refreshed on EVERY ownership change — marking a
  // finding not-mine can arm a rule, and taking that back must be able to disarm it.
  const wasNotMine = finding.ownershipStatus === 'not_mine';
  if (ownership === 'not_mine' || wasNotMine) {
    const entities = await repo.entitiesFor(id);
    const seen = new Set<string>();
    for (const e of entities) {
      const key = `${e.entityType}:${e.entityValue}`;
      if (!DISTINCTIVE.has(e.entityType) || seen.has(key)) continue;
      seen.add(key);
      await repo.recomputeSuppression(identity.id, e.entityType, e.entityValue);
    }
  }

  if (ownership === 'not_mine') {
    await repo.updateStatus(id, 'ignored');
  } else if (wasNotMine && finding.findingStatus === 'ignored') {
    // "Not mine" is what set it to ignored; undoing that puts it back in play.
    await repo.updateStatus(id, 'new');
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

  // Ownership changes which findings count → exposure shifts (a history row is only
  // written if the score actually changed).
  await exposureService.recompute(identity.id);
  return listPage(userId, { limit: repo.FINDINGS_DEFAULT_LIMIT, ...listFilter });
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
  if (!(USER_SETTABLE_STATUSES as readonly string[]).includes(status)) {
    throw badRequest(
      status === 'removed'
        ? 'A finding is marked removed only after a verification check confirms it. Run a verification instead.'
        : `Status "${status}" is set by the actions flow and cannot be set directly.`,
    );
  }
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
  // e.g. moving a verified-removed finding back to monitoring gives up its credit.
  await exposureService.recompute(identity.id);
  return { ok: true, findingStatus: status };
}
