import { notFound } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import { getEmailProvider } from '../../shared/providers/factory.js';
import type { EmailMessage } from '../../shared/providers/interfaces.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as identityRepo from '../identity/identity.repo.js';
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
  const report = await weeklyReport(userId);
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

export async function sendWeeklyDigest(userId: string, ctx: ReqCtx): Promise<{ sent: true }> {
  const identity = await ownIdentity(userId);
  const message = await renderDigestEmail(userId);
  await getEmailProvider().send(message);

  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'report.weekly_sent',
    targetType: 'report',
    targetId: 'weekly_digest',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await emitEvent('weekly_digest_sent', { userId, sessionId: ctx.sessionId });

  return { sent: true };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
