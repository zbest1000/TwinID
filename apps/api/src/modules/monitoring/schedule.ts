/**
 * Pure scheduling decisions for monitoring, the weekly digest and the re-listing
 * detector. No I/O — the repos mirror these rules in SQL and the services call them,
 * so the cadence logic is unit-testable without a database.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;

/** Interval for a rule frequency. MVP supports weekly only; unknown values fall back to it. */
export function intervalMsFor(frequency: string | null | undefined): number {
  switch (frequency) {
    case 'daily':
      return DAY_MS;
    case 'monthly':
      return 30 * DAY_MS;
    case 'weekly':
    default:
      return WEEK_MS;
  }
}

/** When a rule that ran (or was created) at `from` should run next. */
export function computeNextRunAt(from: Date, frequency: string | null | undefined = 'weekly'): Date {
  return new Date(from.getTime() + intervalMsFor(frequency));
}

export interface DigestState {
  /** Last time the digest sweep stamped this user (sent, or deferred after a failure). */
  lastDigestSentAt: Date | null;
  /** When monitoring began — the first digest goes out one week after this. */
  ruleCreatedAt: Date;
}

/**
 * Digest idempotency decision: due at most once per 7 days, anchored on the last
 * stamp (or on rule creation for a user who has never had one).
 */
export function isDigestDue(state: DigestState, now: Date): boolean {
  const anchor = state.lastDigestSentAt ?? state.ruleCreatedAt;
  return now.getTime() - anchor.getTime() >= WEEK_MS;
}

/** The latest anchor that is still due at `now` (the SQL claim compares against this). */
export function digestDueCutoff(now: Date): Date {
  return new Date(now.getTime() - WEEK_MS);
}

/**
 * Stamp to store when a claimed digest failed to send: makes the user due again in
 * 24h. Not "immediately" (a permanently failing address would be retried every sweep
 * tick forever) and not "next week" (a transient ESP outage shouldn't cost a digest).
 */
export function digestRetryStamp(now: Date): Date {
  return new Date(now.getTime() - WEEK_MS + DAY_MS);
}

/** A removed finding last checked at or before this is due for a re-listing check. */
export function relistDueCutoff(now: Date, intervalDays: number): Date {
  return new Date(now.getTime() - Math.max(1, intervalDays) * DAY_MS);
}

export function isRelistCheckDue(lastCheckedAt: Date, now: Date, intervalDays: number): boolean {
  return lastCheckedAt.getTime() <= relistDueCutoff(now, intervalDays).getTime();
}

const MAX_ERROR_LENGTH = 500;

export interface RunOutcome {
  lastRunAt: Date;
  nextRunAt: Date;
  lastError: string | null;
  /** Failure streak after this run: 0 on success. */
  consecutiveFailures: number;
}

/**
 * What to persist on a rule after a run, success OR failure. nextRunAt always moves
 * one interval forward — a run that throws (consent revoked, provider down) must not
 * leave the rule due, or the sweep would retry it every tick forever.
 */
export function runOutcome(
  now: Date,
  frequency: string | null | undefined,
  previousFailures: number,
  error?: unknown,
): RunOutcome {
  const failed = error !== undefined;
  return {
    lastRunAt: now,
    nextRunAt: computeNextRunAt(now, frequency),
    lastError: failed ? describeError(error) : null,
    consecutiveFailures: failed ? previousFailures + 1 : 0,
  };
}

export function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? 'unknown error');
  return (message || 'unknown error').slice(0, MAX_ERROR_LENGTH);
}
