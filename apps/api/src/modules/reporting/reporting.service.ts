import { config } from '../../config.js';
import { notFound } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import { maskOwnAddresses } from '../discovery/normalize.js';
import { getEmailProvider } from '../../shared/providers/factory.js';
import type { EmailMessage } from '../../shared/providers/interfaces.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as identityRepo from '../identity/identity.repo.js';
import { safeCopy } from '../monitoring/alert-email.js';
import { describeError, digestDueCutoff, digestRetryStamp } from '../monitoring/schedule.js';
import * as repo from './reporting.repo.js';

/**
 * Weekly digest (brief feature #14): a once-a-week summary of what changed —
 * new findings, the user's highest-risk confirmed items, actions completed, and
 * the exposure-score trend. All user-facing copy runs through the removal-guarantee
 * guardrail before it can leave the system.
 */

const WEEK_DAYS = 7;
const TOP_RISKS_LIMIT = 5;

export interface TopRisk {
  id: string;
  title: string | null;
  riskScore: number;
  sourceUrl: string;
}

export interface ExposureTrend {
  current: number | null;
  previous: number | null;
  delta: number | null;
}

export interface WeeklyReport {
  newFindings: number;
  topRisks: TopRisk[];
  actionsCompleted: number;
  exposure: ExposureTrend;
  generatedAt: string;
}

async function ownIdentity(userId: string) {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile yet.');
  return identity;
}

export async function weeklyReport(userId: string): Promise<WeeklyReport> {
  const identity = await ownIdentity(userId);
  const since = new Date(Date.now() - WEEK_DAYS * 24 * 60 * 60 * 1000);

  const [newFindings, topRisks, actionsCompleted, latest, prior] = await Promise.all([
    repo.countNewFindings(identity.id, since),
    repo.topRisks(identity.id, TOP_RISKS_LIMIT),
    repo.countActionsCompleted(identity.id),
    repo.latestExposure(identity.id),
    repo.exposureAround(identity.id, WEEK_DAYS),
  ]);

  const current = latest?.score ?? null;
  const previous = prior?.score ?? null;
  const delta = current !== null && previous !== null ? current - previous : null;

  return {
    newFindings,
    topRisks: topRisks.map((r) => ({
      id: r.id,
      title: r.title,
      riskScore: r.riskScore,
      sourceUrl: r.sourceUrl,
    })),
    actionsCompleted,
    exposure: { current, previous, delta },
    generatedAt: new Date().toISOString(),
  };
}

function describeExposure(exposure: ExposureTrend): string {
  if (exposure.current === null) return 'No exposure score yet — run a scan to get your baseline.';
  if (exposure.delta === null || exposure.delta === 0) {
    return `Exposure score: ${exposure.current}/100 (no change).`;
  }
  const sign = exposure.delta > 0 ? '+' : '';
  const direction = exposure.delta > 0 ? 'safer' : 'more exposed';
  return `Exposure score: ${exposure.current}/100 (${sign}${exposure.delta}, ${direction} than last week).`;
}

export async function renderDigestEmail(userId: string): Promise<EmailMessage> {
  const raw = await weeklyReport(userId);
  // Property-record titles quote the user's own street address; email is a weaker
  // channel than the app, so the house number is hidden there.
  const identity = await identityRepo.getByUserId(userId);
  const ownAddresses = identity ? (await identityRepo.listProperties(identity.id)).map((p) => p.addressLine1) : [];
  // Finding titles are third-party page text: one that happens to contain a
  // prohibited phrase must not block the whole digest — drop that title instead.
  const report = {
    ...raw,
    topRisks: raw.topRisks.map((r) => ({
      ...r,
      title: maskOwnAddresses(safeCopy(r.title ?? 'Untitled finding', 'Untitled finding'), ownAddresses),
    })),
  };
  const to = await repo.userEmail(userId);
  if (!to) throw notFound('No account email on file.');

  const subject = 'Your TwinID weekly digest';
  const exposureLine = describeExposure(report.exposure);

  const topRiskLines = report.topRisks.length
    ? report.topRisks
        .map((r, i) => `${i + 1}. ${r.title ?? 'Untitled finding'} — risk ${r.riskScore}/100 (${r.sourceUrl})`)
        .join('\n')
    : 'None of your confirmed findings are high risk right now.';

  const text = [
    'Here is what changed across your digital presence this week.',
    '',
    `New findings discovered: ${report.newFindings}`,
    `Actions completed: ${report.actionsCompleted}`,
    exposureLine,
    '',
    'Your top risks:',
    topRiskLines,
    '',
    'Review the full picture in your TwinID dashboard.',
  ].join('\n');

  // GUARDRAIL: never let removal-guarantee language reach a user (§3).
  assertNoRemovalGuarantee(subject);
  assertNoRemovalGuarantee(text);

  const topRisksHtml = report.topRisks.length
    ? `<ol>${report.topRisks
        .map(
          (r) =>
            `<li><a href="${r.sourceUrl}">${escapeHtml(r.title ?? 'Untitled finding')}</a> — risk ${r.riskScore}/100</li>`,
        )
        .join('')}</ol>`
    : '<p>None of your confirmed findings are high risk right now.</p>';

  const html = [
    '<h1>Your TwinID weekly digest</h1>',
    '<p>Here is what changed across your digital presence this week.</p>',
    '<ul>',
    `<li><strong>New findings discovered:</strong> ${report.newFindings}</li>`,
    `<li><strong>Actions completed:</strong> ${report.actionsCompleted}</li>`,
    `<li><strong>${escapeHtml(exposureLine)}</strong></li>`,
    '</ul>',
    '<h2>Your top risks</h2>',
    topRisksHtml,
    '<p>Review the full picture in your TwinID dashboard.</p>',
  ].join('');

  return { to, subject, text, html };
}

/** `trigger` 'scheduler' = the weekly digest sweep (audited as actor 'system'). */
export async function sendWeeklyDigest(
  userId: string,
  ctx: ReqCtx,
  trigger: 'user' | 'scheduler' = 'user',
): Promise<{ sent: true }> {
  const identity = await ownIdentity(userId);
  const message = await renderDigestEmail(userId);
  await getEmailProvider().send(message);

  await writeAudit({
    userId,
    identityId: identity.id,
    actor: trigger === 'scheduler' ? 'system' : 'user',
    action: 'report.weekly_sent',
    targetType: 'report',
    targetId: 'weekly_digest',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await emitEvent('weekly_digest_sent', { userId, sessionId: ctx.sessionId }, { trigger });

  return { sent: true };
}

export interface DigestSweepResult {
  sent: number;
  errors: string[];
}

const SCHEDULER_CTX: ReqCtx = { sessionId: undefined, ipAddress: null, userAgent: null };

/**
 * Scheduler entrypoint: send the weekly digest to every user who is due one. Safe to
 * tick often (hourly by default) — a user is claimed by stamping
 * monitoring_rules.last_digest_sent_at before the send, so each user gets at most one
 * digest per 7 days no matter how many schedulers or ticks run. If a claimed send
 * fails, the stamp is moved so that user is retried in 24h (not every tick).
 */
export async function sweepWeeklyDigests(now: Date = new Date()): Promise<DigestSweepResult> {
  const limit = config.jobs.mode === 'redis' ? config.jobs.redisSweepBatch : config.jobs.inlineSweepBatch;
  const claims = await repo.claimDueDigests(now, digestDueCutoff(now), limit);
  const result: DigestSweepResult = { sent: 0, errors: [] };
  for (const claim of claims) {
    try {
      await sendWeeklyDigest(claim.userId, SCHEDULER_CTX, 'scheduler');
      result.sent++;
    } catch (err) {
      result.errors.push(`${claim.ruleId}: ${describeError(err)}`);
      await repo.setDigestStamp(claim.ruleId, digestRetryStamp(now)).catch(() => undefined);
    }
  }
  return result;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
