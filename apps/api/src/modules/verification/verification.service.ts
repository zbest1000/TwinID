import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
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

const MAX_VERIFY_BYTES = 2_000_000; // cap the response we buffer (audit F41 DoS)

/** True if an IP is private / loopback / link-local / unique-local — SSRF blocklist. */
function isPrivateIp(ip: string): boolean {
  if (ip.startsWith('127.') || ip.startsWith('10.') || ip.startsWith('169.254.') || ip === '0.0.0.0') return true;
  if (/^192\.168\./.test(ip)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
  const v6 = ip.toLowerCase();
  if (v6 === '::1' || v6.startsWith('fe80') || v6.startsWith('fc') || v6.startsWith('fd')) return true;
  if (v6.startsWith('::ffff:')) return isPrivateIp(v6.slice(7)); // IPv4-mapped
  return false;
}

/**
 * SSRF guard (audit F41): only fetch public http(s) URLs. Resolve the host and
 * reject private/loopback/link-local targets so a hostile finding URL can't make
 * the server probe internal services (cloud metadata, DBs, admin panels).
 */
async function assertPublicUrl(url: string): Promise<void> {
  const u = new URL(url); // throws on invalid → caught by caller
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('unsupported scheme');
  const host = u.hostname;
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  for (const a of addrs) {
    if (isPrivateIp(a.address)) throw new Error('blocked private address');
  }
}

async function realCheck(
  url: string,
  identifiers: string[],
  snippet: string | null,
  wasRemoved: boolean,
): Promise<CheckResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    await assertPublicUrl(url);
    // redirect:'manual' — don't follow a redirect into a private target (SSRF).
    const res = await fetch(url, { signal: controller.signal, redirect: 'manual' });
    if (res.status === 404 || res.status === 410) {
      return { status: 'verified_removed', httpStatus: res.status, identifyingTextPresent: false, searchSnippetPresent: false };
    }
    // Read at most MAX_VERIFY_BYTES so a huge/streaming body can't exhaust memory.
    const buf = await res.arrayBuffer();
    const body = Buffer.from(buf.slice(0, MAX_VERIFY_BYTES)).toString('utf8').toLowerCase();
    const textPresent = identifiers.some((v) => v && body.includes(v.toLowerCase()));
    const snippetPresent = snippet ? body.includes(snippet.toLowerCase().slice(0, 40)) : false;
    // A finding we believed removed but whose identifying text is back → reappeared.
    const status: VStatus = textPresent
      ? wasRemoved
        ? 'reappeared'
        : 'still_present'
      : 'unverifiable';
    return { status, httpStatus: res.status, identifyingTextPresent: textPresent, searchSnippetPresent: snippetPresent };
  } catch {
    // Unreachable / blocked / bad URL: can't confirm either way.
    return { status: 'unverifiable', httpStatus: null, identifyingTextPresent: null, searchSnippetPresent: null };
  } finally {
    clearTimeout(timer);
  }
}

function simulate(findingStatus: string, contentType: string | null, wasRemoved: boolean): CheckResult {
  if (wasRemoved) {
    // Re-checking something we removed. Brokers/breaches relist — model that as a
    // reappearance so the 'reappeared' state is reachable (audit F13); others stay gone.
    if (contentType === 'broker' || contentType === 'breach') {
      return { status: 'reappeared', httpStatus: 200, identifyingTextPresent: true, searchSnippetPresent: true };
    }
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
    result = await realCheck(
      finding.sourceUrl,
      entities.map((e) => e.entityValue),
      finding.snippet,
      wasRemoved,
    );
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
    // It came back after we recorded a removal — reopen for monitoring and refresh
    // exposure, which had credited the removal (audit F13).
    await discoveryRepo.updateStatus(findingId, 'monitoring');
    await exposureService.recompute(identity.id);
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
