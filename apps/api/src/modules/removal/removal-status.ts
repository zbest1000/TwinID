/**
 * Honest removal-status vocabulary (pure — no I/O, unit-tested).
 *
 * The stored states (`actions.action_status`, `verifications.status`,
 * `findings.finding_status`) are workflow states. What the user needs is the answer
 * to "is it gone, and how do you know?". `deriveRemovalStatus` maps the stored states
 * onto a display vocabulary that never claims more than the evidence supports:
 *
 *   verified_gone         WE re-fetched the page and the user's details no longer match
 *   broker_says_removed   the broker replied that it removed the record — not yet confirmed by us
 *   broker_says_no_record the broker replied that it holds no matching record — not confirmed by us
 *   broker_declined       the broker refused the request
 *   awaiting_response     sent; inside (or past — see `overdue`) the legal response window
 *   still_present         we re-fetched the page and the details are still there
 *   reappeared            previously recorded as gone, found again
 *   unverifiable          we tried to re-check and could not tell either way
 *   submitting            a send is in flight (or being recovered after a crash)
 *   not_submitted         a request exists but has not been sent yet
 *   not_requested         no removal was requested (keep / monitor)
 *   not_applicable        breach/paste data, or a public record whose source does not
 *                         support removal (county property records, official business
 *                         filings): nothing that can be taken down, nothing to re-check
 *
 * No enum migration: the DB values are untouched; this is derived on read.
 */

export type DisplayStatus =
  | 'verified_gone'
  | 'broker_says_removed'
  | 'broker_says_no_record'
  | 'broker_declined'
  | 'awaiting_response'
  | 'still_present'
  | 'reappeared'
  | 'unverifiable'
  | 'submitting'
  | 'not_submitted'
  | 'not_requested'
  | 'not_applicable';

export type StoredVerificationStatus = 'verified_removed' | 'unverifiable' | 'reappeared' | 'still_present';

export type BrokerReplyKind = 'removed' | 'no_record' | 'rejected' | 'acknowledged';

/** Source/content types where a page re-check is meaningless (breach data can't be removed). */
const NON_REMOVABLE_TYPES = new Set(['breach', 'paste']);

export function isNonRemovableType(contentType: string | null | undefined): boolean {
  return contentType != null && NON_REMOVABLE_TYPES.has(contentType);
}

const NO_RECORD =
  /\b(?:no (?:matching |such )?(?:records?|match(?:es)?|information|data|listings?|profiles?|results?)\b|(?:unable|not able) to (?:locate|find|identify)|(?:could ?n[o'’]t|can(?:no|')t|did ?n[o'’]t|were not able to) (?:locate|find|identify)|do(?:es)? not (?:have|hold|maintain|possess) (?:any |a )?(?:records?|information|data|listing|profile)|not (?:found )?in our (?:database|records|systems?))/i;
const REJECTED =
  /\b(?:reject(?:ed|ing)?|den(?:y|ied|ial)|declin(?:e|ed|ing)|(?:unable|not able) to (?:process|honou?r|comply|fulfil+|complete|remove|delete)|can(?:no|')t (?:process|honou?r|comply|fulfil+|complete|remove|delete)|will not (?:be )?(?:remov|delet|process|honou?r))/i;
const REMOVED =
  /\b(?:(?:has|have) been (?:removed|deleted|suppressed|opted[- ]out|processed|completed|honou?red)|(?:was|were|is|are) (?:removed|deleted|suppressed|opted[- ]out)|(?:we(?:'ve| have)?|i(?:'ve| have)?) (?:removed|deleted|suppressed|opted you out|processed|completed)|successfully (?:removed|deleted|suppressed|opted|processed)|(?:removal|opt[- ]out|deletion|request) (?:is|was|has been) (?:complete|completed|processed|honou?red|successful))/i;

/**
 * Classify a broker's reply by what it CLAIMS. Conservative: anything that isn't a
 * clear claim (auto-acknowledgements, "we will process within 45 days", identity
 * verification demands) is only `acknowledged` — it never upgrades the status.
 * "No record" is tested before "rejected" because those replies usually contain
 * "unable to locate".
 */
export function classifyBrokerReply(text: string | null | undefined): BrokerReplyKind {
  const t = (text ?? '').replace(/\s+/g, ' ');
  if (!t.trim()) return 'acknowledged';
  if (NO_RECORD.test(t)) return 'no_record';
  if (REJECTED.test(t)) return 'rejected';
  if (REMOVED.test(t)) return 'removed';
  return 'acknowledged';
}

/**
 * Days a business has to respond to a deletion/opt-out request, by US state. Every
 * comprehensive state privacy law in force uses 45 days (CCPA/CPRA §1798.130(a)(2),
 * and the VA/CO/CT/UT/TX/OR statutes modelled on it), so the table is uniform today;
 * it exists so a jurisdiction with a different window is a one-line change. Unknown
 * or missing jurisdiction → `fallbackDays` (default 45, REMOVAL_RESPONSE_WINDOW_DAYS).
 */
export const RESPONSE_WINDOW_DAYS_BY_JURISDICTION: Readonly<Record<string, number>> = {
  CA: 45,
  VA: 45,
  CO: 45,
  CT: 45,
  UT: 45,
  TX: 45,
  OR: 45,
};

export const DEFAULT_RESPONSE_WINDOW_DAYS = 45;

export function responseWindowDays(
  jurisdiction?: string | null,
  fallbackDays = DEFAULT_RESPONSE_WINDOW_DAYS,
): number {
  const key = jurisdiction?.trim().toUpperCase().replace(/^US-/, '');
  return (key && RESPONSE_WINDOW_DAYS_BY_JURISDICTION[key]) || fallbackDays;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RemovalStatusInput {
  now?: Date;
  /** null when there is no action for the finding (verification-only view). */
  actionType: string | null;
  actionStatus: string | null;
  /** finding.content_type (broker | breach | paste | search_engine | …). */
  contentType: string | null;
  /** When the request went out: outbound agent email, or the user finishing the manual steps. */
  submittedAt: Date | null;
  /** Latest inbound broker reply, already classified. */
  brokerReply: { kind: BrokerReplyKind; at: Date } | null;
  /** Latest stored verification row. */
  verification: { status: StoredVerificationStatus; checkedAt: Date } | null;
  jurisdiction?: string | null;
  fallbackWindowDays?: number;
  /**
   * The finding is a property/business public record whose registry source says removal
   * is not supported (public-records.ts isNonRemovablePublicRecord). Set with the copy
   * to show, e.g. publicRecordDetail(contentType).
   */
  publicRecordDetail?: string | null;
}

export interface RemovalStatus {
  displayStatus: DisplayStatus;
  /** Short human label for the status. */
  displayLabel: string;
  /** One or two plain sentences: what we know and how we know it. */
  displayDetail: string;
  /** ISO timestamp the request was sent, or null. */
  submittedAt: string | null;
  /** ISO timestamp the broker's response window ends, or null if nothing was sent. */
  deadlineAt: string | null;
  /** Length of the response window in days (45 by default), or null. */
  deadlineDays: number | null;
  /** 1-based day of the response window we are on ("day 12 of 45"); can exceed deadlineDays. */
  dayOfDeadline: number | null;
  /** True when we are still awaiting a response and the window has passed. */
  overdue: boolean;
  /** ISO timestamp of the broker's latest reply, or null. */
  brokerRespondedAt: string | null;
  /** ISO timestamp of our latest re-check of the page, or null. */
  lastCheckedAt: string | null;
}

const LABEL: Record<DisplayStatus, string> = {
  verified_gone: 'Verified gone',
  broker_says_removed: 'Broker says removed',
  broker_says_no_record: 'Broker says no record',
  broker_declined: 'Request declined',
  awaiting_response: 'Awaiting response',
  still_present: 'Still present',
  reappeared: 'Reappeared',
  unverifiable: 'Could not verify',
  submitting: 'Sending',
  not_submitted: 'Not sent yet',
  not_requested: 'No removal requested',
  not_applicable: 'Not removable',
};

const fmt = (d: Date) => d.toISOString().slice(0, 10);

export function deriveRemovalStatus(input: RemovalStatusInput): RemovalStatus {
  const now = input.now ?? new Date();
  const { verification: v, brokerReply: reply, submittedAt } = input;

  const windowDays = submittedAt
    ? responseWindowDays(input.jurisdiction, input.fallbackWindowDays)
    : null;
  const deadline = submittedAt && windowDays ? new Date(submittedAt.getTime() + windowDays * DAY_MS) : null;
  const dayOfDeadline = submittedAt
    ? Math.max(1, Math.floor((now.getTime() - submittedAt.getTime()) / DAY_MS) + 1)
    : null;

  const base = {
    submittedAt: submittedAt?.toISOString() ?? null,
    deadlineAt: deadline?.toISOString() ?? null,
    deadlineDays: windowDays,
    dayOfDeadline,
    brokerRespondedAt: reply?.at.toISOString() ?? null,
    lastCheckedAt: v?.checkedAt.toISOString() ?? null,
  };
  const out = (displayStatus: DisplayStatus, displayDetail: string, overdue = false): RemovalStatus => ({
    displayStatus,
    displayLabel: LABEL[displayStatus],
    displayDetail,
    ...base,
    overdue,
  });

  // 1. Breach / paste data: nothing to re-check, nothing that can be taken down.
  if (isNonRemovableType(input.contentType)) {
    return {
      ...out('not_applicable', NOT_APPLICABLE_DETAIL),
      // No broker deadline applies to breach data.
      deadlineAt: null,
      deadlineDays: null,
      dayOfDeadline: null,
    };
  }

  // 1b. A public record that cannot be removed (county records, state filings, …).
  if (input.publicRecordDetail) {
    return {
      ...out('not_applicable', input.publicRecordDetail),
      deadlineAt: null,
      deadlineDays: null,
      dayOfDeadline: null,
    };
  }

  // 2. Our own re-check, when it is conclusive AND not stale relative to newer events.
  //    A "still present" seen before the request was sent / before the broker replied
  //    says nothing about what happened afterwards.
  const latestEvent = Math.max(submittedAt?.getTime() ?? 0, reply?.at.getTime() ?? 0);
  if (v?.status === 'verified_removed') {
    return out(
      'verified_gone',
      `We re-checked the page on ${fmt(v.checkedAt)} and your details no longer appear there. Listings can come back, so it stays monitored.`,
    );
  }
  if (v?.status === 'reappeared') {
    return out(
      'reappeared',
      `This was recorded as gone, but our re-check on ${fmt(v.checkedAt)} found your details there again. You can send a new request.`,
    );
  }
  if (v?.status === 'still_present' && v.checkedAt.getTime() >= latestEvent) {
    const claim =
      reply?.kind === 'removed'
        ? ' The broker replied that it removed the record, but the page still shows it.'
        : reply?.kind === 'no_record'
          ? ' The broker replied that it has no matching record, but the page still shows it.'
          : '';
    return out('still_present', `Our re-check on ${fmt(v.checkedAt)} still found your details on the page.${claim}`);
  }

  // 3. The broker's own claim — reported as a claim, never as proof.
  const notConfirmed =
    v?.status === 'unverifiable' && reply && v.checkedAt.getTime() >= reply.at.getTime()
      ? ` We tried to confirm this on ${fmt(v.checkedAt)} but could not read the page.`
      : ' We have not confirmed this ourselves yet.';
  if (reply?.kind === 'removed') {
    return out(
      'broker_says_removed',
      `The broker replied on ${fmt(reply.at)} that your record was removed.${notConfirmed}`,
    );
  }
  if (reply?.kind === 'no_record') {
    return out(
      'broker_says_no_record',
      `The broker replied on ${fmt(reply.at)} that it holds no record matching your details.${notConfirmed}`,
    );
  }
  if (reply?.kind === 'rejected' || input.actionStatus === 'rejected') {
    return out(
      'broker_declined',
      'The broker declined the request. Read its reply, then consider following up or using another channel.',
    );
  }

  // 4. In flight.
  if (input.actionStatus === 'submitting') {
    return out('submitting', 'The request is being sent. If sending cannot be confirmed you will be asked to send it again.');
  }
  if (submittedAt && deadline && windowDays) {
    const overdue = now.getTime() > deadline.getTime();
    const ack = reply?.kind === 'acknowledged' ? ' The broker has acknowledged the request.' : '';
    return out(
      'awaiting_response',
      overdue
        ? `Sent ${fmt(submittedAt)}. The ${windowDays}-day response window ended on ${fmt(deadline)} without a decision from the broker. Consider following up.${ack}`
        : `Sent ${fmt(submittedAt)}. The broker has until ${fmt(deadline)} to respond (day ${dayOfDeadline} of ${windowDays}).${ack}`,
      overdue,
    );
  }

  // 5. A re-check that could not tell either way.
  if (v?.status === 'unverifiable') {
    return out(
      'unverifiable',
      `We tried to re-check the page on ${fmt(v.checkedAt)} but could not tell whether your details are still there (the page was unreachable, blocked automated access, or no longer shows identifying text).`,
    );
  }
  if (v?.status === 'still_present') {
    return out('still_present', `Our re-check on ${fmt(v.checkedAt)} found your details on the page.`);
  }

  // 6. Nothing sent.
  if (input.actionType === 'request_removal' || input.actionType === 'make_private') {
    return out('not_submitted', 'The request is prepared but has not been sent yet.');
  }
  return out('not_requested', 'No removal has been requested for this finding.');
}

/** Copy for breach/paste findings — exported so the verification API can reuse it verbatim. */
export const NOT_APPLICABLE_DETAIL =
  'This is breach data, not a live listing. It cannot be taken down from the breached service or from copies already in circulation, so there is no page to re-check. What helps: change the password for this account and anywhere you reused it, and turn on two-factor authentication.';
