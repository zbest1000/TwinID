import { createHash } from 'node:crypto';
import { FunnelEvent } from '@twinid/shared';
import { config } from '../../config.js';
import { notFound } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as identityRepo from '../identity/identity.repo.js';
import * as discoveryRepo from '../discovery/discovery.repo.js';
import * as exposureService from '../exposure/exposure.service.js';
import * as actionsRepo from '../actions/actions.repo.js';

/**
 * Verification (M4 §12): re-check a finding's URL for HTTP status, presence of
 * identifying text, and the search snippet → one of
 * Verified Removed / Unverifiable / Reappeared / Still Present.
 *
 * Findings in MVP are synthetic (mock providers), so when SEARCH_PROVIDER=mock we
 * deterministically simulate a check tied to the workflow state (you acted → it's
 * gone). With real providers this does an actual fetch + text match.
 */

type VStatus = 'verified_removed' | 'unverifiable' | 'reappeared' | 'still_present';

interface CheckResult {
  status: VStatus;
  httpStatus: number | null;
  identifyingTextPresent: boolean | null;
  searchSnippetPresent: boolean | null;
}

async function realCheck(url: string, identifiers: string[], snippet: string | null): Promise<CheckResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    if (res.status === 404 || res.status === 410) {
      return { status: 'verified_removed', httpStatus: res.status, identifyingTextPresent: false, searchSnippetPresent: false };
    }
    const body = (await res.text()).toLowerCase();
    const textPresent = identifiers.some((v) => v && body.includes(v.toLowerCase()));
    const snippetPresent = snippet ? body.includes(snippet.toLowerCase().slice(0, 40)) : false;
    return {
      status: textPresent ? 'still_present' : 'unverifiable',
      httpStatus: res.status,
      identifyingTextPresent: textPresent,
      searchSnippetPresent: snippetPresent,
    };
  } catch {
    // Unreachable: can't confirm either way.
    return { status: 'unverifiable', httpStatus: null, identifyingTextPresent: null, searchSnippetPresent: null };
  } finally {
    clearTimeout(timer);
  }
}

function simulate(findingStatus: string, contentType: string | null, wasRemoved: boolean): CheckResult {
  if (wasRemoved) {
    // Previously removed but we re-check it → still gone (no reappearance in the demo).
    return { status: 'verified_removed', httpStatus: 404, identifyingTextPresent: false, searchSnippetPresent: false };
  }
  if (findingStatus === 'action_pending' || findingStatus === 'action_in_progress') {
    // The user submitted a removal → simulate success.
    return { status: 'verified_removed', httpStatus: 404, identifyingTextPresent: false, searchSnippetPresent: false };
  }
  if (contentType === 'broker' || contentType === 'breach') {
    return { status: 'still_present', httpStatus: 200, identifyingTextPresent: true, searchSnippetPresent: true };
  }
  return { status: 'unverifiable', httpStatus: 200, identifyingTextPresent: false, searchSnippetPresent: false };
}

export async function start(userId: string, findingId: string, ctx: ReqCtx) {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile yet.');
  const finding = await discoveryRepo.getFinding(identity.id, findingId);
  if (!finding) throw notFound('Finding not found.');

  const prior = await actionsRepo.latestVerification(findingId);
  const wasRemoved = finding.findingStatus === 'removed' || prior?.status === 'verified_removed';

  let result: CheckResult;
  if (config.providers.search === 'mock') {
    result = simulate(finding.findingStatus, finding.contentType, wasRemoved);
  } else {
    const entities = await discoveryRepo.entitiesFor(findingId);
    result = await realCheck(finding.sourceUrl, entities.map((e) => e.entityValue), finding.snippet);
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
    description: `Verification: ${result.status} (HTTP ${result.httpStatus ?? 'n/a'})`,
  });

  // Status transitions + side effects.
  if (result.status === 'verified_removed') {
    await discoveryRepo.updateStatus(findingId, 'removed');
    await exposureService.recompute(identity.id);
    await emitEvent(FunnelEvent.VERIFIED_FIRST_REMOVAL, { userId, sessionId: ctx.sessionId });
  } else if (result.status === 'reappeared') {
    await discoveryRepo.updateStatus(findingId, 'monitoring');
  } else if (result.status === 'still_present' && finding.findingStatus === 'new') {
    await discoveryRepo.updateStatus(findingId, 'monitoring');
  }

  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: `verification.${result.status}`,
    targetType: 'finding',
    targetId: findingId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  return {
    status: result.status,
    httpStatus: result.httpStatus,
    identifyingTextPresent: result.identifyingTextPresent,
    checkedAt: verification.checkedAt,
  };
}
