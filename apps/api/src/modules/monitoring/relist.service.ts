import { config } from '../../config.js';
import { emitEvent } from '../../shared/events/analytics.js';
import * as verificationService from '../verification/verification.service.js';
import * as repo from './monitoring.repo.js';
import { safeCopy, type AlertEmailItem } from './alert-email.js';
import { SYSTEM_CTX, sendAlertEmail } from './monitoring.service.js';
import { describeError, relistDueCutoff } from './schedule.js';

/**
 * Re-listing detector. Brokers and people-search sites routinely re-publish a record
 * some time after taking it down. On a schedule (default: each removed finding every
 * 30 days, RELIST_CHECK_INTERVAL_DAYS) this re-runs the EXISTING verification check
 * on findings recorded as removed. Verification owns the outcome — when the listing
 * is back it records `reappeared` and reopens the finding; this module only decides
 * what is due, then raises an alert (in-app row per finding + one email per user per
 * sweep) so the user can decide what to do next. Read-only against third parties:
 * it never submits anything to a site (§3).
 */

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'a site';
  }
}

/** Alert copy for one re-listed finding. Third-party titles are guardrail-checked. */
export function relistAlertCopy(finding: { title: string | null; sourceUrl: string }): AlertEmailItem {
  const host = hostOf(finding.sourceUrl);
  const generic = `A listing you removed is back on ${host}`;
  const title = finding.title
    ? safeCopy(`A listing you removed is back: ${finding.title}`, generic)
    : safeCopy(generic, 'A listing you removed is back');
  const message = safeCopy(
    `We re-checked ${host} and your information appears to be listed there again. Review it to decide what to do next.`,
    'We re-checked a site and your information appears to be listed there again. Review it to decide what to do next.',
  );
  return { title, message };
}

export interface RelistSweepResult {
  checked: number;
  reappeared: number;
  alerts: number;
  emails: number;
  errors: string[];
}

export async function sweepRelistings(now: Date = new Date()): Promise<RelistSweepResult> {
  const limit = config.jobs.mode === 'redis' ? config.jobs.redisSweepBatch : config.jobs.inlineSweepBatch;
  const cutoff = relistDueCutoff(now, config.jobs.relistCheckIntervalDays);
  // Claiming stamps last_checked_at, so a check that throws below is NOT retried
  // until the next interval (no livelock) and parallel sweepers never overlap.
  const candidates = await repo.claimRelistCandidates(now, cutoff, limit);

  const result: RelistSweepResult = { checked: 0, reappeared: 0, alerts: 0, emails: 0, errors: [] };
  const relistedByUser = new Map<string, AlertEmailItem[]>();

  for (const finding of candidates) {
    try {
      const outcome = await verificationService.start(finding.userId, finding.findingId, SYSTEM_CTX, {
        triggeredBy: 'system',
      });
      result.checked++;
      if (outcome.status !== 'reappeared') continue;
      result.reappeared++;

      const copy = relistAlertCopy(finding);
      await repo.insertAlert({
        identityId: finding.identityId,
        alertType: 'finding_reappeared',
        severity: 'warning',
        title: copy.title,
        message: copy.message ?? '',
      });
      result.alerts++;
      relistedByUser.set(finding.userId, [...(relistedByUser.get(finding.userId) ?? []), copy]);
    } catch (err) {
      result.errors.push(`${finding.findingId}: ${describeError(err)}`);
    }
  }

  // One email per user per sweep, however many of their listings came back.
  for (const [userId, items] of relistedByUser) {
    if (await sendAlertEmail(userId, items)) result.emails++;
    await emitEvent('relisting_detected', { userId }, { findings: items.length }).catch(() => undefined);
  }
  return result;
}
