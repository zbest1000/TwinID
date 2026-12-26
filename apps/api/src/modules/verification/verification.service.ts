import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { FunnelEvent } from '@twinid/shared';
import { config } from '../../config.js';
import { notFound } from '../../shared/http/errors.js';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import { supportsLiveVerification } from '../../shared/providers/factory.js';
import { safeFetch, UnsafeUrlError, type CappedResponse } from '../../shared/providers/safe-fetch.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as identityRepo from '../identity/identity.repo.js';
import * as discoveryRepo from '../discovery/discovery.repo.js';
import * as exposureService from '../exposure/exposure.service.js';
import { recordRemovalOutcome } from '../directory/monitor.service.js';
import * as actionsRepo from '../actions/actions.repo.js';
import { loadRemovalStatus } from '../removal/removal-status.loader.js';
import { isNonRemovableType, NOT_APPLICABLE_DETAIL, type RemovalStatus } from '../removal/removal-status.js';
import { classifyPage, type CheckResult, type Identifier } from './page-check.js';
import { guidanceTopicFor, isNonRemovablePublicRecord, publicRecordDetail } from '../discovery/public-records.js';

/**
 * Verification (M4 §12): re-check a finding's live page and record one of
 * Verified Removed / Still Present / Reappeared / Unverifiable.
 *
 *  - LIVE (any real search provider; always in production): an SSRF-safe, pinned,
 *    size- and time-capped fetch of the finding URL, classified by page-check.ts.
 *    "Verified removed" needs proof: a 404/410, or the page loading WITHOUT details
 *    we previously saw in its raw HTML.
 *  - SIMULATED (dev/CI/demo only, when findings come from the mock search provider
 *    and therefore point at synthetic URLs): a deterministic outcome tied to the
 *    workflow state, flagged `simulated: true`. `supportsLiveVerification()` is the
 *    single switch and is always true in production; `simulate` additionally throws
 *    there, so a simulated "removed" can never be recorded in production.
 *  - NOT APPLICABLE (breach / paste findings, and property/business public records
 *    whose registry source says removal is not supported): there is no page to re-check — the
 *    old behaviour fetched the breached site's homepage and always said
 *    "unverifiable". Nothing is fetched and no verification row is written.
 */

export type VerificationOutcomeStatus = CheckResult['status'] | 'not_applicable';

export interface VerificationOutcome extends RemovalStatus {
  /** Stored verification status, or 'not_applicable' for breach/paste data and non-removable public records (nothing stored). */
  status: VerificationOutcomeStatus;
  /** For a non-removable public record: the /guidance/:topic page with what the user can do. */
  guidanceTopic?: string | null;
  httpStatus: number | null;
  identifyingTextPresent: boolean | null;
  checkedAt: Date;
  /** Machine-readable reason for the status (see page-check.ts). */
  reason: string;
  /** True only for the dev/CI simulation — never true in production. */
  simulated: boolean;
}

/** Entity types that identify a person on their own (a city or employer does not). */
const IDENTIFYING_TYPES = new Set(['email', 'phone', 'username', 'name']);

async function liveCheck(
  url: string,
  identifiers: Identifier[],
  snippet: string | null,
  wasRemoved: boolean,
  hasBaseline: boolean,
): Promise<CheckResult> {
  let res: CappedResponse;
  try {
    res = await safeFetch(url, {
      maxBytes: config.verification.maxBytes,
      timeoutMs: config.verification.timeoutMs,
    });
  } catch (err) {
    // Blocked target, DNS failure, timeout, TLS error: can't confirm either way.
    return {
      status: 'unverifiable',
      httpStatus: null,
      identifyingTextPresent: null,
      searchSnippetPresent: null,
      reason: err instanceof UnsafeUrlError ? 'blocked_url' : 'unreachable',
    };
  }
  return classifyPage(
    {
      status: res.status,
      contentType: String(res.headers['content-type'] ?? ''),
      body: res.body.toString('utf8'),
      truncated: res.truncated,
    },
    { identifiers, snippet, wasRemoved, hasBaseline },
  );
}

/** Dev/CI/demo only. Deterministic outcome tied to the workflow state. */
function simulate(findingStatus: string, contentType: string | null, wasRemoved: boolean): CheckResult {
  if (config.isProd) {
    // Unreachable via start() (supportsLiveVerification() is true in production);
    // kept as a hard stop so no future call path can fabricate a result there.
    throw new Error('Simulated verification is not available in production.');
  }
  const gone: CheckResult = {
    status: 'verified_removed',
    httpStatus: 404,
    identifyingTextPresent: false,
    searchSnippetPresent: false,
    reason: 'simulated',
  };
  const present = (status: 'reappeared' | 'still_present'): CheckResult => ({
    status,
    httpStatus: 200,
    identifyingTextPresent: true,
    searchSnippetPresent: true,
    reason: 'simulated',
  });
  if (wasRemoved) {
    // Brokers relist — model that so the 'reappeared' state is reachable (audit F13).
    return contentType === 'broker' ? present('reappeared') : gone;
  }
  if (findingStatus === 'action_pending' || findingStatus === 'action_in_progress') return gone;
  if (contentType === 'broker') return present('still_present');
  return {
    status: 'unverifiable',
    httpStatus: 200,
    identifyingTextPresent: false,
    searchSnippetPresent: false,
    reason: 'simulated',
  };
}

/** Have we ever fetched this page and SEEN the user's details in its raw HTML? */
async function hasPresenceBaseline(findingId: string): Promise<boolean> {
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.verifications)
    .where(
      and(eq(schema.verifications.findingId, findingId), eq(schema.verifications.identifyingTextPresent, true)),
    );
  return (rows[0]?.n ?? 0) > 0;
}

export interface StartOptions {
  /**
   * Who initiated the check. 'user' (default): the signed-in user from a route.
   * 'system': a scheduler or webhook (re-listing sweep, post-inbound re-check) —
   * audited as actor 'system' and never emits product funnel events.
   */
  triggeredBy?: 'user' | 'system';
}

export async function start(
  userId: string,
  findingId: string,
  ctx: ReqCtx,
  opts: StartOptions = {},
): Promise<VerificationOutcome> {
  const actor = opts.triggeredBy ?? 'user';
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile yet.');
  const finding = await discoveryRepo.getFinding(identity.id, findingId);
  if (!finding) throw notFound('Finding not found.');
  const action = await actionsRepo.actionForFinding(findingId);

  // Breach / paste data: nothing to re-fetch and nothing that can be taken down.
  if (isNonRemovableType(finding.contentType)) {
    assertNoRemovalGuarantee(NOT_APPLICABLE_DETAIL);
    const status = await loadRemovalStatus({ action, contentType: finding.contentType, verification: null });
    await writeAudit({
      userId,
      identityId: identity.id,
      actor,
      action: 'verification.not_applicable',
      targetType: 'finding',
      targetId: findingId,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
    return {
      ...status,
      status: 'not_applicable',
      httpStatus: null,
      identifyingTextPresent: null,
      checkedAt: new Date(),
      reason: 'breach_data_not_removable',
      simulated: false,
    };
  }

  // Public records whose source does not support removal (county property records,
  // official business filings, …): there is no removal to verify. Say so honestly and
  // point at the guidance, instead of fetching the page and reporting "still present".
  const source = await discoveryRepo.sourceById(finding.sourceId);
  if (isNonRemovablePublicRecord(source)) {
    const detail = publicRecordDetail(finding.contentType ?? source?.sourceType);
    assertNoRemovalGuarantee(detail);
    const status = await loadRemovalStatus({
      action,
      contentType: finding.contentType,
      verification: null,
      publicRecordDetail: detail,
    });
    await writeAudit({
      userId,
      identityId: identity.id,
      actor,
      action: 'verification.not_applicable',
      targetType: 'finding',
      targetId: findingId,
      justification: 'public record — removal not supported by the source',
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
    return {
      ...status,
      status: 'not_applicable',
      httpStatus: null,
      identifyingTextPresent: null,
      checkedAt: new Date(),
      reason: 'public_record_not_removable',
      simulated: false,
      guidanceTopic: guidanceTopicFor(finding.contentType ?? source?.sourceType),
    };
  }

  const prior = await actionsRepo.latestVerification(findingId);
  const wasRemoved =
    finding.findingStatus === 'removed' ||
    (finding.findingStatus as string) === 'reappeared' ||
    prior?.status === 'verified_removed';

  const live = supportsLiveVerification();
  let result: CheckResult;
  if (live) {
    const entities = await discoveryRepo.entitiesFor(findingId);
    result = await liveCheck(
      finding.sourceUrl,
      entities
        .filter((e) => IDENTIFYING_TYPES.has(e.entityType))
        .map((e) => ({ type: e.entityType, value: e.entityValue })),
      finding.snippet,
      wasRemoved,
      await hasPresenceBaseline(findingId),
    );
  } else {
    result = simulate(finding.findingStatus, finding.contentType, wasRemoved);
  }

  const verification = await actionsRepo.insertVerification({
    findingId,
    status: result.status,
    httpStatus: result.httpStatus,
    identifyingTextPresent: result.identifyingTextPresent,
    searchSnippetPresent: result.searchSnippetPresent,
  });

  // Tamper-evident record of the verification outcome.
  await actionsRepo.insertEvidence({
    findingId,
    actionId: null,
    evidenceType: 'verification_result',
    storageUrl: 'inline',
    hash: createHash('sha256')
      .update(`${findingId}:${result.status}:${verification.checkedAt.toISOString()}`)
      .digest('hex'),
    description: `Verification: ${result.status} (HTTP ${result.httpStatus ?? 'n/a'}; ${result.reason}${live ? '' : '; SIMULATED — mock provider, no page was fetched'})`,
  });

  // Status transitions + side effects.
  if (result.status === 'verified_removed') {
    await discoveryRepo.updateStatus(findingId, 'removed');
    await exposureService.recompute(identity.id);
    // Funnel milestone: only a user-initiated check that newly confirms a removal.
    // Scheduled re-checks of already-removed findings must not re-emit it.
    if (actor === 'user' && !wasRemoved) {
      await emitEvent(FunnelEvent.VERIFIED_FIRST_REMOVAL, { userId, sessionId: ctx.sessionId });
    }
    // A request that really went out and a page we really re-checked: that is evidence the
    // broker's opt-out details work (never from a simulated check).
    if (live && !wasRemoved && action?.actionType === 'request_removal' && finding.sourceId) {
      const { submittedAt } = await loadRemovalStatus({
        action,
        contentType: finding.contentType,
        verification: null,
        steps: await actionsRepo.listSteps(action.id),
      });
      if (submittedAt) await recordRemovalOutcome(finding.sourceId, new Date(submittedAt));
    }
  } else if (result.status === 'reappeared') {
    // It came back after we recorded a removal — reopen it and refresh exposure,
    // which had credited the removal (audit F13).
    await discoveryRepo.updateStatus(findingId, 'reappeared');
    await exposureService.recompute(identity.id);
  } else if (result.status === 'still_present' && finding.findingStatus === 'new') {
    await discoveryRepo.updateStatus(findingId, 'monitoring');
  }

  await writeAudit({
    userId,
    identityId: identity.id,
    actor,
    action: `verification.${result.status}`,
    targetType: 'finding',
    targetId: findingId,
    justification: live ? undefined : 'simulated (mock provider)',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  const status = await loadRemovalStatus({
    action,
    contentType: finding.contentType,
    verification: { status: result.status, checkedAt: verification.checkedAt },
  });
  assertNoRemovalGuarantee(`${status.displayLabel}\n${status.displayDetail}`);

  return {
    ...status,
    status: result.status,
    httpStatus: result.httpStatus,
    identifyingTextPresent: result.identifyingTextPresent,
    checkedAt: verification.checkedAt,
    reason: result.reason,
    simulated: !live,
  };
}
