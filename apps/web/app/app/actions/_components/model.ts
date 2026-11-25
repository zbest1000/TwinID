/**
 * Removals page model: labels, the ONE display-status mapping, tab grouping and the
 * one-line "what happens next". Pure functions only, no React.
 */
import type { ActionWithStatus, DisplayStatus, MonitoringRule } from '../../../../lib/api';

export const ACTION_TYPE_LABEL: Record<string, string> = {
  keep: 'Keep',
  monitor: 'Monitor only',
  make_private: 'Make private',
  request_removal: 'Removal request',
};

/** Stored workflow states → words (the old page did `.replace('_', ' ')`). */
export const ACTION_STATUS_LABEL: Record<string, string> = {
  drafted: 'Drafted',
  in_progress: 'In progress',
  submitting: 'Sending',
  submitted: 'Sent',
  awaiting_response: 'Awaiting response',
  responded: 'Broker replied',
  rejected: 'Declined',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const EVIDENCE_TYPE_LABEL: Record<string, string> = {
  screenshot_before: 'Before capture',
  screenshot_after: 'Your evidence',
  request_copy: 'Request copy',
  verification_result: 'Re-check result',
  upload: 'Uploaded file',
  document: 'Uploaded file',
};

export const VERIFICATION_LABEL: Record<string, string> = {
  verified_removed: 'Verified gone',
  still_present: 'Still present',
  reappeared: 'Reappeared',
  unverifiable: 'Could not verify',
  not_applicable: 'Not applicable',
};

/** Fallback for any snake_case value without a label: every underscore, sentence case. */
export function humanize(value: string): string {
  const s = value.replace(/_/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function labelFor(map: Record<string, string>, value: string | null | undefined): string {
  if (!value) return '';
  return map[value] ?? humanize(value);
}

const REMOVAL_TYPES = new Set(['request_removal', 'make_private']);
export const isRemovalType = (t: string) => REMOVAL_TYPES.has(t);

/**
 * The display status for an action. The API derives it (`displayStatus`, see
 * apps/api/src/modules/removal/removal-status.ts). If an older API omits it, derive
 * a conservative one here from actionStatus + latest verification. This is the only
 * client-side derivation on the page; it never upgrades a broker claim to "gone".
 */
export function displayStatusOf(a: ActionWithStatus): DisplayStatus {
  if (a.displayStatus) return a.displayStatus;
  const v = a.verification?.status;
  if (v === 'verified_removed') return 'verified_gone';
  if (v === 'reappeared') return 'reappeared';
  if (v === 'still_present') return 'still_present';
  switch (a.actionStatus) {
    case 'rejected':
      return 'broker_declined';
    case 'submitting':
      return 'submitting';
    case 'submitted':
    case 'awaiting_response':
    case 'responded':
      return 'awaiting_response';
  }
  if (v === 'unverifiable') return 'unverifiable';
  return isRemovalType(a.actionType) ? 'not_submitted' : 'not_requested';
}

/**
 * A `not_applicable` that is a public record (county / state filing), not breach data.
 * GET /actions carries no reason code, so read the API's own detail sentence; the
 * finding detail (`nonRemovablePublicRecord`) or a re-check (`reason`) confirm it in the drawer.
 */
export function isPublicRecordNotApplicable(a: Pick<ActionWithStatus, 'displayStatus' | 'displayDetail'>): boolean {
  return a.displayStatus === 'not_applicable' && /\bpublic (property |business )?record\b/i.test(a.displayDetail ?? '');
}

export const PUBLIC_RECORD_LABEL = 'Not removable — public record';

export type Bucket = 'needs_you' | 'in_progress' | 'done';

export function needsApproval(a: ActionWithStatus): boolean {
  return isRemovalType(a.actionType) && !a.userApproved;
}

export function bucketOf(a: ActionWithStatus): Bucket {
  const s = displayStatusOf(a);
  if (needsApproval(a)) return 'needs_you';
  if (s === 'not_submitted' || s === 'still_present' || s === 'reappeared' || s === 'broker_declined') return 'needs_you';
  if (s === 'awaiting_response' && a.overdue) return 'needs_you';
  if (s === 'verified_gone' || s === 'not_applicable' || s === 'not_requested') return 'done';
  return 'in_progress';
}

const DAY = 24 * 60 * 60 * 1000;
/** Default relist re-check interval for verified-gone listings (API: RELIST_CHECK_INTERVAL_DAYS). */
export const RELIST_INTERVAL_DAYS = 30;

/** When the next automatic look at this listing is due, if we know. */
export function nextRecheck(a: ActionWithStatus, monitoring: MonitoringRule | null): { at: string; kind: 'relist' | 'scan' } | null {
  const s = displayStatusOf(a);
  if (s === 'not_applicable' || s === 'not_requested') return null;
  const last = a.lastCheckedAt ?? a.verification?.checkedAt ?? null;
  if (s === 'verified_gone' && last) {
    return { at: new Date(new Date(last).getTime() + RELIST_INTERVAL_DAYS * DAY).toISOString(), kind: 'relist' };
  }
  if (monitoring?.enabled && monitoring.nextRunAt) return { at: monitoring.nextRunAt, kind: 'scan' };
  return null;
}

// ── Formatting (UTC everywhere so the evidence trail reads the same for everyone) ──

export function fmtUtc(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}

export function fmtIsoDay(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toISOString().slice(0, 10);
}

const SHORT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export function fmtDay(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : SHORT.format(d);
}

export function shortHash(hash: string): string {
  return hash.length > 12 ? `${hash.slice(0, 4)}…${hash.slice(-4)}` : hash;
}

export function stepsProgress(a: ActionWithStatus): { done: number; total: number } {
  return { done: a.steps.filter((s) => s.status === 'done').length, total: a.steps.length };
}

/** One plain line: what happens next, and who does it. */
export function nextLine(a: ActionWithStatus, monitoring: MonitoringRule | null, agentAuthorized: boolean): string {
  const s = displayStatusOf(a);
  const next = nextRecheck(a, monitoring);
  const nextText = next ? (next.kind === 'relist' ? `Next re-check around ${fmtDay(next.at)}.` : `Next scheduled scan ${fmtDay(next.at)}.`) : '';
  if (needsApproval(a)) return 'Review the request and approve it. Nothing is sent until you do.';
  switch (s) {
    case 'not_submitted': {
      const { done, total } = stepsProgress(a);
      const how = agentAuthorized ? 'Send it yourself with the template, or let us send it for you.' : 'Send it yourself with the template, then tick the steps.';
      return total ? `${how} ${done} of ${total} steps done.` : how;
    }
    case 'submitting':
      return 'Sending now. If we cannot confirm the send, we ask you to send it again.';
    case 'awaiting_response':
      return a.overdue
        ? `The response window ended ${fmtDay(a.deadlineAt)} with no decision. Consider following up.`
        : `Sent ${fmtDay(a.submittedAt)}. The broker has until ${fmtDay(a.deadlineAt)} to respond.`;
    case 'broker_says_removed':
      return `Replied ${fmtDay(a.brokerRespondedAt)}. We check the page ourselves before calling it gone. ${nextText}`.trim();
    case 'broker_says_no_record':
      return `Replied ${fmtDay(a.brokerRespondedAt)}. We re-check the listing to be sure. ${nextText}`.trim();
    case 'broker_declined':
      return 'The broker declined. Read the reply, then follow up or use their opt-out form.';
    case 'still_present':
      return `Re-checked ${fmtDay(a.lastCheckedAt ?? a.verification?.checkedAt)}: your details are still there. Follow up or send it again.`;
    case 'reappeared':
      return `It was gone and came back (seen ${fmtDay(a.lastCheckedAt ?? a.verification?.checkedAt)}). You can send a new request.`;
    case 'unverifiable':
      return `We could not load the page to check. Try the check again. ${nextText}`.trim();
    case 'verified_gone':
      return `Re-checked ${fmtDay(a.lastCheckedAt ?? a.verification?.checkedAt)}. ${nextText || 'Kept under monitoring.'}`;
    case 'not_applicable':
      return isPublicRecordNotApplicable(a)
        ? 'A public record generally stays public. The protection plan shows what you can change and which copies can be removed.'
        : 'Breach data cannot be taken down. Change the password and turn on two-factor.';
    case 'not_requested':
    default:
      return a.actionType === 'monitor' ? `Watching for changes. ${nextText}`.trim() : 'You chose to keep this. Nothing is sent.';
  }
}

/** Short workflow word for the row meta line. */
export function actionTypeLabel(a: ActionWithStatus): string {
  return labelFor(ACTION_TYPE_LABEL, a.actionType);
}

/**
 * The personal details a prepared request shares, read from the request itself
 * (the "• Label: value" lines of the generated template), so we state exactly what
 * goes out rather than a generic claim. Values are not echoed back, only labels.
 */
export function sharedDetails(template: string | null): string[] {
  if (!template) return [];
  const out: string[] = [];
  for (const line of template.split('\n')) {
    const m = /^\s*[•*-]\s*([^:]{2,40}):/.exec(line);
    if (m) {
      const label = m[1]!.trim().toLowerCase();
      out.push(/where it appears/.test(label) ? 'the listing it refers to' : `your ${label}`);
    }
  }
  return out;
}

/** "a", "a and b", "a, b and c". */
export function joinAnd(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
