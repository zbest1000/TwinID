/**
 * Builds the evidence trail (oldest first) from what the API stores, and the
 * client-side JSON export of it. Pure: no React, no fetching.
 */
import type { ActionFindingContext, ActionWithStatus, MonitoringRule, RemovalThread } from '../../../../lib/api';
import {
  displayStatusOf,
  EVIDENCE_TYPE_LABEL,
  fmtUtc,
  labelFor,
  nextRecheck,
  VERIFICATION_LABEL,
} from './model';

export interface TrailEvent {
  key: string;
  at: string | null;
  title: string;
  detail?: string;
  /** Long text (a broker reply) shown clamped under the detail. */
  quote?: string;
  state: 'done' | 'current' | 'pending';
  /** Outcome status for re-checks, rendered as a StatusPill. */
  outcome?: string;
  hash?: string;
}

/** Stored evidence notes use raw status words ("verified_removed"); show the labels. */
export function prettyEvidence(text: string): string {
  return text.replace(/\b(verified_removed|still_present|reappeared|unverifiable|not_applicable)\b/g, (m) =>
    labelFor(VERIFICATION_LABEL, m).toLowerCase(),
  ).replace(/^Verification:/, 'Re-check:');
}

const time = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : 0);

function recheckDetail(v: ActionFindingContext['verifications'][number]): string {
  const http = v.httpStatus ? ` (HTTP ${v.httpStatus})` : '';
  switch (v.status) {
    case 'verified_removed':
      return `We fetched the page and none of your details matched${http}.`;
    case 'still_present':
      return `We fetched the page and your details are still there${http}.`;
    case 'reappeared':
      return `Your details are back on the page after being recorded as gone${http}.`;
    default:
      return `We could not tell either way${http}. The page was unreachable, blocked us, or changed shape.`;
  }
}

export function buildTrail(
  action: ActionWithStatus,
  thread: RemovalThread | null,
  ctx: ActionFindingContext | null,
  monitoring: MonitoringRule | null,
): TrailEvent[] {
  const events: TrailEvent[] = [];
  const broker = ctx?.source?.name ?? 'the broker';

  const prepared = action.evidence.find((e) => e.type === 'request_copy') ?? null;
  const preparedAt =
    action.steps.map((s) => s.createdAt).filter(Boolean).sort()[0] ?? prepared?.capturedAt ?? null;
  if (preparedAt) {
    events.push({
      key: 'prepared',
      at: preparedAt,
      title: action.actionType === 'request_removal' || action.actionType === 'make_private' ? 'Request prepared' : 'Action created',
      detail:
        action.actionType === 'request_removal' || action.actionType === 'make_private'
          ? 'We drafted the request. Nothing was sent.'
          : action.actionType === 'monitor'
            ? 'Added to monitoring.'
            : 'You chose to keep this.',
      state: 'done',
    });
  }

  for (const ev of action.evidence) {
    if (ev.type === 'screenshot_before') {
      events.push({
        key: `ev-${ev.id}`,
        at: ev.capturedAt,
        title: 'Before-state captured',
        detail:
          ev.description && ev.description !== 'Before-state capture'
            ? ev.description
            : 'How the page looked when the request was prepared.',
        hash: ev.hash,
        state: 'done',
      });
    } else if (ev.type !== 'request_copy' && ev.type !== 'verification_result') {
      events.push({
        key: `ev-${ev.id}`,
        at: ev.capturedAt,
        title: 'Evidence added',
        detail: ev.description ? prettyEvidence(ev.description) : labelFor(EVIDENCE_TYPE_LABEL, ev.type),
        hash: ev.hash,
        state: 'done',
      });
    }
  }

  for (const s of action.steps) {
    if (s.status === 'done' && s.completedAt) {
      events.push({ key: `step-${s.id}`, at: s.completedAt, title: 'Step done', detail: s.title, state: 'done' });
    }
  }

  const outbound = (thread?.messages ?? []).filter((m) => m.direction === 'outbound');
  for (const m of thread?.messages ?? []) {
    if (m.direction === 'outbound') {
      const followUp = outbound.indexOf(m) > 0;
      events.push({
        key: `msg-${m.id}`,
        at: m.receivedAt,
        title: followUp ? 'Follow-up sent' : 'Request sent',
        detail: `Emailed to ${m.to ?? broker} by TwinID as your authorized agent${m.cc ? `, CC ${m.cc}` : ''}.`,
        state: 'done',
      });
    } else {
      events.push({
        key: `msg-${m.id}`,
        at: m.receivedAt,
        title: 'Broker replied',
        detail: `${m.from ?? broker}${m.subject ? `: “${m.subject}”` : ''}. This is their claim, not our check.`,
        quote: m.body ?? undefined,
        state: 'done',
      });
    }
  }

  // Manual sends have no outbound message; the API dates them when the steps were finished.
  if (outbound.length === 0 && action.submittedAt) {
    events.push({ key: 'sent-manual', at: action.submittedAt, title: 'Request sent', detail: 'You sent it yourself and ticked the steps.', state: 'done' });
  }

  const checks = ctx?.verifications ?? (action.verification ? [{ id: 'latest', status: action.verification.status as never, httpStatus: null, identifyingTextPresent: null, searchSnippetPresent: null, checkedAt: action.verification.checkedAt }] : []);
  for (const v of checks) {
    events.push({
      key: `chk-${v.id}`,
      at: v.checkedAt,
      title: 'Re-check',
      detail: recheckDetail(v),
      outcome: v.status,
      state: 'done',
    });
  }

  events.sort((a, b) => time(a.at) - time(b.at));

  // Upcoming (sorted among themselves, after everything that already happened)
  const upcoming: TrailEvent[] = [];
  const status = displayStatusOf(action);
  if (status === 'awaiting_response' && action.deadlineAt) {
    upcoming.push({
      key: 'deadline',
      at: action.deadlineAt,
      title: action.overdue ? 'Response deadline passed' : 'Response deadline',
      detail: `Day ${action.deadlineDays ?? 45} of the broker’s legal response window.`,
      state: action.overdue ? 'done' : 'current',
    });
  }
  const next = nextRecheck(action, monitoring);
  if (next) {
    upcoming.push({
      key: 'next',
      at: next.at,
      title: next.kind === 'relist' ? 'Next automatic re-check' : 'Next scheduled scan',
      detail: next.kind === 'relist' ? 'We look again in case it comes back (approximate).' : 'Your weekly scan looks at this source again.',
      state: 'pending',
    });
  }
  upcoming.sort((a, b) => time(a.at) - time(b.at));
  return [...events, ...upcoming];
}

/** JSON export: the trail + every evidence hash. Client-side only (Blob + object URL). */
export function exportEvidence(
  action: ActionWithStatus,
  trail: TrailEvent[],
  ctx: ActionFindingContext | null,
): void {
  const payload = {
    format: 'twinid.evidence.v1',
    exportedAt: new Date().toISOString(),
    note: 'Timestamps are UTC. Hashes are SHA-256 of the stored evidence. Broker replies are their claims; re-checks are our own fetches of the page.',
    action: {
      id: action.id,
      type: action.actionType,
      workflowStatus: action.actionStatus,
      displayStatus: displayStatusOf(action),
      displayDetail: action.displayDetail ?? null,
      approved: action.userApproved,
      submittedAt: action.submittedAt ?? null,
      deadlineAt: action.deadlineAt ?? null,
      deadlineDays: action.deadlineDays ?? null,
      lastCheckedAt: action.lastCheckedAt ?? null,
    },
    finding: { id: action.finding.id, title: action.finding.title, sourceUrl: action.finding.sourceUrl, source: ctx?.source?.name ?? null },
    timeline: trail.map((e) => ({
      at: e.at,
      atUtc: fmtUtc(e.at),
      event: e.title,
      detail: e.detail ?? null,
      reply: e.quote ?? null,
      upcoming: e.state === 'pending' || e.state === 'current',
      sha256: e.hash ?? null,
    })),
    evidence: action.evidence.map((e) => ({
      id: e.id,
      type: e.type,
      label: labelFor(EVIDENCE_TYPE_LABEL, e.type),
      capturedAt: e.capturedAt,
      sha256: e.hash,
      description: e.description ?? null,
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const slug = (action.finding.title ?? 'action').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'action';
  const a = document.createElement('a');
  a.href = url;
  a.download = `twinid-evidence-${slug}-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

