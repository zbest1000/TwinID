import { assertNoRemovalGuarantee, GuardrailViolation } from '../../shared/guardrails.js';
import type { EmailMessage } from '../../shared/providers/interfaces.js';

/**
 * Alert email (monitoring / re-listing). Pure rendering: one email per run, however
 * many alerts the run raised. All copy runs through the removal-guarantee guardrail
 * (§3) before it can leave the system, exactly as the weekly digest does.
 */

export interface AlertEmailItem {
  title: string;
  message: string | null;
}

/**
 * Guardrail-safe copy: returns `text`, or `fallback` when `text` trips the
 * removal-guarantee guardrail. Used where copy embeds third-party text (a finding's
 * page title) that we don't control — the alert must still go out, without it.
 */
export function safeCopy(text: string, fallback: string): string {
  try {
    assertNoRemovalGuarantee(text);
    return text;
  } catch (err) {
    if (!(err instanceof GuardrailViolation)) throw err;
    assertNoRemovalGuarantee(fallback);
    return fallback;
  }
}

export function renderAlertEmail(to: string, items: AlertEmailItem[], webBaseUrl: string): EmailMessage {
  if (items.length === 0) throw new Error('renderAlertEmail needs at least one alert.');
  const dashboardUrl = `${webBaseUrl.replace(/\/+$/, '')}/app/alerts`;

  const subject =
    items.length === 1 ? `TwinID alert: ${items[0]!.title}` : `TwinID alert: ${items.length} new alerts`;

  const text = [
    'TwinID monitoring found something that needs your attention.',
    '',
    ...items.flatMap((item, i) => [
      `${i + 1}. ${item.title}`,
      ...(item.message ? [`   ${item.message}`] : []),
    ]),
    '',
    `Review the details and choose your next step in TwinID: ${dashboardUrl}`,
    '',
    'TwinID guides you through each request and tracks its status; whether a site acts on a request is up to that site.',
  ].join('\n');

  // GUARDRAIL: never let removal-guarantee language reach a user (§3).
  assertNoRemovalGuarantee(subject);
  assertNoRemovalGuarantee(text);

  const html = [
    '<h1>TwinID alert</h1>',
    '<p>TwinID monitoring found something that needs your attention.</p>',
    '<ul>',
    ...items.map(
      (item) =>
        `<li><strong>${escapeHtml(item.title)}</strong>${item.message ? `<br>${escapeHtml(item.message)}` : ''}</li>`,
    ),
    '</ul>',
    `<p><a href="${escapeHtml(dashboardUrl)}">Review the details in TwinID</a> and choose your next step.</p>`,
    '<p>TwinID guides you through each request and tracks its status; whether a site acts on a request is up to that site.</p>',
  ].join('');

  return { to, subject, text, html };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
