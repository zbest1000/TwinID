/**
 * Removal-state vocabulary. We never mark something removed on a broker's word:
 * each state says exactly what we know. Used by <StatusPill> and anywhere the
 * state is explained in copy.
 */
import type { SeverityLevel } from './severity';

export type RemovalStatus =
  | 'verified_gone'
  | 'broker_says_removed'
  | 'broker_says_no_record'
  | 'awaiting_response'
  | 'still_present'
  | 'reappeared'
  | 'unverifiable'
  | 'not_applicable'
  // Workflow states the API also derives (apps/api/src/modules/removal/removal-status.ts).
  | 'broker_declined'
  | 'submitting'
  | 'not_submitted'
  | 'not_requested';

/** The derived display fields the API attaches to removal / verification responses. */
export interface RemovalStatusView {
  displayStatus: RemovalStatus;
  displayLabel: string;
  /** One or two plain sentences: what we know and how we know it. */
  displayDetail: string;
  submittedAt: string | null;
  deadlineAt: string | null;
  deadlineDays: number | null;
  /** 1-based day of the response window ("day 12 of 45"); can exceed deadlineDays. */
  dayOfDeadline: number | null;
  overdue: boolean;
  brokerRespondedAt: string | null;
  lastCheckedAt: string | null;
}

export type StatusGlyph = 'check' | 'half' | 'ring' | 'clock' | 'triangle' | 'question' | 'dash';

export interface RemovalStatusMeta {
  status: RemovalStatus;
  label: string;
  /** One line: what we know, and what happens next. */
  explanation: string;
  glyph: StatusGlyph;
  /** Which severity colour the pill borrows. */
  tone: SeverityLevel;
}

export const REMOVAL_STATUS: Record<RemovalStatus, RemovalStatusMeta> = {
  verified_gone: {
    status: 'verified_gone',
    label: 'Verified gone',
    explanation: 'We re-checked the page ourselves and your details are no longer there.',
    glyph: 'check',
    tone: 'resolved',
  },
  broker_says_removed: {
    status: 'broker_says_removed',
    label: 'Broker says removed',
    explanation: 'They replied that it is removed. We have not confirmed it yet.',
    glyph: 'half',
    tone: 'medium',
  },
  broker_says_no_record: {
    status: 'broker_says_no_record',
    label: 'Broker says no record',
    explanation: 'They replied that they hold nothing on you. We re-check the listing to be sure.',
    glyph: 'ring',
    tone: 'low',
  },
  awaiting_response: {
    status: 'awaiting_response',
    label: 'Awaiting response',
    explanation: 'Request sent. The legal deadline clock is running.',
    glyph: 'clock',
    tone: 'low',
  },
  still_present: {
    status: 'still_present',
    label: 'Still present',
    explanation: 'We re-checked and your details are still on the page.',
    glyph: 'triangle',
    tone: 'high',
  },
  reappeared: {
    status: 'reappeared',
    label: 'Reappeared',
    explanation: 'It was gone and came back. We refile and keep the history.',
    glyph: 'triangle',
    tone: 'high',
  },
  unverifiable: {
    status: 'unverifiable',
    label: 'Could not verify',
    explanation: 'We could not load the page to check, so we cannot say either way yet.',
    glyph: 'question',
    tone: 'low',
  },
  not_applicable: {
    status: 'not_applicable',
    label: 'Not removable',
    explanation: 'There is no page to take down here, for example breach data. We help you limit the damage instead.',
    glyph: 'dash',
    tone: 'low',
  },
  broker_declined: {
    status: 'broker_declined',
    label: 'Request declined',
    explanation: 'The site refused the request. We show you the options that are left.',
    glyph: 'triangle',
    tone: 'high',
  },
  submitting: {
    status: 'submitting',
    label: 'Sending',
    explanation: 'The request is being sent now.',
    glyph: 'clock',
    tone: 'low',
  },
  not_submitted: {
    status: 'not_submitted',
    label: 'Not sent yet',
    explanation: 'A request is prepared but has not been sent.',
    glyph: 'ring',
    tone: 'low',
  },
  not_requested: {
    status: 'not_requested',
    label: 'No removal requested',
    explanation: 'You chose to keep or monitor this. Nothing has been sent.',
    glyph: 'dash',
    tone: 'low',
  },
};

/** API/legacy spellings → canonical status. */
const ALIASES: Record<string, RemovalStatus> = {
  verified_removed: 'verified_gone',
  removed: 'verified_gone',
  pending: 'awaiting_response',
  sent: 'awaiting_response',
  submitted: 'awaiting_response',
  rejected: 'broker_declined',
  declined: 'broker_declined',
  draft: 'not_submitted',
};

export function normalizeRemovalStatus(status: string | null | undefined): RemovalStatus {
  if (!status) return 'not_applicable';
  if (status in REMOVAL_STATUS) return status as RemovalStatus;
  return ALIASES[status] ?? 'unverifiable';
}

/** Label + one-line explanation (+ glyph and tone) for a removal state. */
export function describe(status: RemovalStatus | string): RemovalStatusMeta {
  return REMOVAL_STATUS[normalizeRemovalStatus(status)];
}
