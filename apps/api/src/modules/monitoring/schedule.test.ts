import { describe, expect, it } from 'vitest';
import {
  DAY_MS,
  WEEK_MS,
  computeNextRunAt,
  describeError,
  digestDueCutoff,
  digestRetryStamp,
  intervalMsFor,
  isDigestDue,
  isRelistCheckDue,
  relistDueCutoff,
  runOutcome,
} from './schedule.js';

const NOW = new Date('2026-11-25T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);

describe('next-run computation', () => {
  it('schedules a weekly rule exactly 7 days out', () => {
    expect(computeNextRunAt(NOW, 'weekly').toISOString()).toBe('2026-12-02T12:00:00.000Z');
  });

  it('defaults to weekly for a missing or unknown frequency', () => {
    expect(intervalMsFor(undefined)).toBe(WEEK_MS);
    expect(intervalMsFor(null)).toBe(WEEK_MS);
    expect(intervalMsFor('fortnightly-ish')).toBe(WEEK_MS);
    expect(computeNextRunAt(NOW).getTime()).toBe(NOW.getTime() + WEEK_MS);
  });

  it('never returns a time at or before `from` (a new rule is never born due or null)', () => {
    for (const f of ['daily', 'weekly', 'monthly', 'nonsense']) {
      expect(computeNextRunAt(NOW, f).getTime()).toBeGreaterThan(NOW.getTime());
    }
  });
});

describe('run outcome (sweep failure handling)', () => {
  it('success: advances nextRunAt, clears the error and resets the failure streak', () => {
    const o = runOutcome(NOW, 'weekly', 3);
    expect(o).toEqual({
      lastRunAt: NOW,
      nextRunAt: new Date(NOW.getTime() + WEEK_MS),
      lastError: null,
      consecutiveFailures: 0,
    });
  });

  it('failure: STILL advances nextRunAt, and records the error + streak', () => {
    const o = runOutcome(NOW, 'weekly', 2, new Error('Grant consent for at least one category before scanning.'));
    expect(o.nextRunAt.getTime()).toBe(NOW.getTime() + WEEK_MS);
    expect(o.lastRunAt).toBe(NOW);
    expect(o.lastError).toBe('Grant consent for at least one category before scanning.');
    expect(o.consecutiveFailures).toBe(3);
  });

  it('treats any thrown value as a failure and bounds the stored message', () => {
    expect(runOutcome(NOW, 'weekly', 0, 'boom').lastError).toBe('boom');
    expect(runOutcome(NOW, 'weekly', 0, null).consecutiveFailures).toBe(1);
    expect(describeError(new Error('x'.repeat(5000)))).toHaveLength(500);
    expect(describeError(new Error(''))).toBe('unknown error');
  });
});

describe('digest idempotency decision', () => {
  const created = ago(30 * DAY_MS);

  it('is not due again within 7 days of the last stamp', () => {
    expect(isDigestDue({ lastDigestSentAt: ago(1), ruleCreatedAt: created }, NOW)).toBe(false);
    expect(isDigestDue({ lastDigestSentAt: ago(WEEK_MS - 1), ruleCreatedAt: created }, NOW)).toBe(false);
  });

  it('is due once a full week has passed since the last stamp', () => {
    expect(isDigestDue({ lastDigestSentAt: ago(WEEK_MS), ruleCreatedAt: created }, NOW)).toBe(true);
    expect(isDigestDue({ lastDigestSentAt: ago(9 * DAY_MS), ruleCreatedAt: created }, NOW)).toBe(true);
  });

  it('first digest waits a week from when monitoring started', () => {
    expect(isDigestDue({ lastDigestSentAt: null, ruleCreatedAt: ago(2 * DAY_MS) }, NOW)).toBe(false);
    expect(isDigestDue({ lastDigestSentAt: null, ruleCreatedAt: ago(8 * DAY_MS) }, NOW)).toBe(true);
  });

  it('a claim (stamp = now) makes the user not due, so a second sweep cannot re-send', () => {
    const state = { lastDigestSentAt: ago(8 * DAY_MS), ruleCreatedAt: created };
    expect(isDigestDue(state, NOW)).toBe(true);
    const claimed = { ...state, lastDigestSentAt: NOW };
    expect(isDigestDue(claimed, NOW)).toBe(false);
    expect(isDigestDue(claimed, new Date(NOW.getTime() + 60 * 60 * 1000))).toBe(false);
  });

  it('the SQL cutoff agrees with the decision at the boundary', () => {
    const cutoff = digestDueCutoff(NOW);
    expect(isDigestDue({ lastDigestSentAt: cutoff, ruleCreatedAt: created }, NOW)).toBe(true);
    expect(
      isDigestDue({ lastDigestSentAt: new Date(cutoff.getTime() + 1), ruleCreatedAt: created }, NOW),
    ).toBe(false);
  });

  it('after a failed send the user is retried in 24h — not immediately, not next week', () => {
    const state = { lastDigestSentAt: digestRetryStamp(NOW), ruleCreatedAt: created };
    expect(isDigestDue(state, NOW)).toBe(false);
    expect(isDigestDue(state, new Date(NOW.getTime() + DAY_MS - 1))).toBe(false);
    expect(isDigestDue(state, new Date(NOW.getTime() + DAY_MS))).toBe(true);
  });
});

describe('re-listing check cadence', () => {
  it('is due only after the configured interval', () => {
    expect(isRelistCheckDue(ago(29 * DAY_MS), NOW, 30)).toBe(false);
    expect(isRelistCheckDue(ago(30 * DAY_MS), NOW, 30)).toBe(true);
    expect(isRelistCheckDue(ago(8 * DAY_MS), NOW, 7)).toBe(true);
  });

  it('clamps a zero/negative interval to one day so the sweep cannot hot-loop', () => {
    expect(relistDueCutoff(NOW, 0).getTime()).toBe(NOW.getTime() - DAY_MS);
    expect(relistDueCutoff(NOW, -5).getTime()).toBe(NOW.getTime() - DAY_MS);
  });
});
