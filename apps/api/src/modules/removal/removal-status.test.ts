import { describe, expect, it } from 'vitest';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import {
  classifyBrokerReply,
  deriveRemovalStatus,
  NOT_APPLICABLE_DETAIL,
  responseWindowDays,
  type RemovalStatusInput,
} from './removal-status.js';

const d = (iso: string) => new Date(`${iso}T12:00:00Z`);
const base: RemovalStatusInput = {
  now: d('2026-03-12'),
  actionType: 'request_removal',
  actionStatus: 'drafted',
  contentType: 'broker',
  submittedAt: null,
  brokerReply: null,
  verification: null,
};
const status = (over: Partial<RemovalStatusInput>) => deriveRemovalStatus({ ...base, ...over });

describe('classifyBrokerReply', () => {
  it.each([
    ['Your records have been removed from our database.', 'removed'],
    ['We have processed your opt-out and suppressed the listing.', 'removed'],
    ['Your opt-out request has been completed.', 'removed'],
    ['We were unable to locate any record matching the details provided.', 'no_record'],
    ['We do not have any information about you in our systems.', 'no_record'],
    ['No records found for that name and address.', 'no_record'],
    ['We must deny this request because we could verify your identity.', 'rejected'],
    ['We are unable to process requests submitted by third-party agents.', 'rejected'],
    ['Your request was rejected.', 'rejected'],
    ['Thank you. We received your request and will respond within 45 days.', 'acknowledged'],
    ['Please confirm your identity by clicking the link below.', 'acknowledged'],
    ['', 'acknowledged'],
  ] as const)('%s → %s', (text, kind) => {
    expect(classifyBrokerReply(text)).toBe(kind);
  });

  it('treats null/undefined as a bare acknowledgement', () => {
    expect(classifyBrokerReply(null)).toBe('acknowledged');
    expect(classifyBrokerReply(undefined)).toBe('acknowledged');
  });
});

describe('responseWindowDays', () => {
  it('defaults to 45 days and honours the fallback', () => {
    expect(responseWindowDays()).toBe(45);
    expect(responseWindowDays(null)).toBe(45);
    expect(responseWindowDays('ZZ', 30)).toBe(30);
  });
  it('looks up a state case-insensitively, with or without the US- prefix', () => {
    expect(responseWindowDays('ca', 10)).toBe(45);
    expect(responseWindowDays('US-CA', 10)).toBe(45);
  });
});

describe('deriveRemovalStatus — mapping of stored states', () => {
  it('drafted / approved / in_progress with nothing sent → not_submitted, no deadline', () => {
    for (const actionStatus of ['drafted', 'approved', 'in_progress']) {
      const s = status({ actionStatus });
      expect(s.displayStatus).toBe('not_submitted');
      expect(s.submittedAt).toBeNull();
      expect(s.deadlineAt).toBeNull();
      expect(s.dayOfDeadline).toBeNull();
      expect(s.overdue).toBe(false);
    }
  });

  it('keep / monitor actions → not_requested', () => {
    expect(status({ actionType: 'monitor', actionStatus: 'completed' }).displayStatus).toBe('not_requested');
    expect(status({ actionType: null, actionStatus: null }).displayStatus).toBe('not_requested');
  });

  it('submitting → submitting', () => {
    expect(status({ actionStatus: 'submitting' }).displayStatus).toBe('submitting');
  });

  it('submitted → awaiting_response with submittedAt, a 45-day deadlineAt and the day counter', () => {
    const s = status({ actionStatus: 'submitted', submittedAt: d('2026-03-01') });
    expect(s.displayStatus).toBe('awaiting_response');
    expect(s.submittedAt).toBe('2026-03-01T12:00:00.000Z');
    expect(s.deadlineAt).toBe('2026-04-15T12:00:00.000Z');
    expect(s.deadlineDays).toBe(45);
    expect(s.dayOfDeadline).toBe(12); // 1 Mar is day 1 → 12 Mar is day 12
    expect(s.overdue).toBe(false);
    expect(s.displayDetail).toContain('day 12 of 45');
  });

  it('day 1 on the day it is sent', () => {
    const s = status({ actionStatus: 'submitted', submittedAt: d('2026-03-12') });
    expect(s.dayOfDeadline).toBe(1);
  });

  it('past the window → still awaiting_response but overdue', () => {
    const s = status({ actionStatus: 'submitted', submittedAt: d('2026-01-01') });
    expect(s.displayStatus).toBe('awaiting_response');
    expect(s.overdue).toBe(true);
    expect(s.dayOfDeadline).toBe(71);
    expect(s.displayDetail).toMatch(/window ended on 2026-02-15/);
  });

  it('a bare acknowledgement keeps it awaiting_response', () => {
    const s = status({
      actionStatus: 'responded',
      submittedAt: d('2026-03-01'),
      brokerReply: { kind: 'acknowledged', at: d('2026-03-02') },
    });
    expect(s.displayStatus).toBe('awaiting_response');
    expect(s.brokerRespondedAt).toBe('2026-03-02T12:00:00.000Z');
  });

  it('broker claims removal, not re-checked → broker_says_removed (never verified_gone)', () => {
    const s = status({
      actionStatus: 'responded',
      submittedAt: d('2026-03-01'),
      brokerReply: { kind: 'removed', at: d('2026-03-05') },
    });
    expect(s.displayStatus).toBe('broker_says_removed');
    expect(s.displayDetail).toContain('not confirmed this ourselves');
  });

  it('broker claims removal and our re-check was inconclusive → still only broker_says_removed', () => {
    const s = status({
      actionStatus: 'responded',
      submittedAt: d('2026-03-01'),
      brokerReply: { kind: 'removed', at: d('2026-03-05') },
      verification: { status: 'unverifiable', checkedAt: d('2026-03-06') },
    });
    expect(s.displayStatus).toBe('broker_says_removed');
    expect(s.displayDetail).toContain('could not read the page');
  });

  it('broker says no record → broker_says_no_record', () => {
    const s = status({
      actionStatus: 'responded',
      submittedAt: d('2026-03-01'),
      brokerReply: { kind: 'no_record', at: d('2026-03-05') },
    });
    expect(s.displayStatus).toBe('broker_says_no_record');
  });

  it('rejected → broker_declined (from the reply or the stored action status)', () => {
    expect(
      status({ actionStatus: 'rejected', submittedAt: d('2026-03-01'), brokerReply: { kind: 'rejected', at: d('2026-03-03') } })
        .displayStatus,
    ).toBe('broker_declined');
    expect(status({ actionStatus: 'rejected', submittedAt: d('2026-03-01') }).displayStatus).toBe('broker_declined');
  });

  it('verified_removed → verified_gone, and it outranks the broker claim', () => {
    const s = status({
      actionStatus: 'responded',
      submittedAt: d('2026-03-01'),
      brokerReply: { kind: 'removed', at: d('2026-03-05') },
      verification: { status: 'verified_removed', checkedAt: d('2026-03-06') },
    });
    expect(s.displayStatus).toBe('verified_gone');
    expect(s.lastCheckedAt).toBe('2026-03-06T12:00:00.000Z');
  });

  it('broker says removed but our LATER re-check still finds it → still_present, and says so', () => {
    const s = status({
      actionStatus: 'responded',
      submittedAt: d('2026-03-01'),
      brokerReply: { kind: 'removed', at: d('2026-03-05') },
      verification: { status: 'still_present', checkedAt: d('2026-03-06') },
    });
    expect(s.displayStatus).toBe('still_present');
    expect(s.displayDetail).toContain('the page still shows it');
  });

  it('a still_present check from BEFORE the request was sent does not mask awaiting_response', () => {
    const s = status({
      actionStatus: 'submitted',
      submittedAt: d('2026-03-10'),
      verification: { status: 'still_present', checkedAt: d('2026-03-02') },
    });
    expect(s.displayStatus).toBe('awaiting_response');
  });

  it('a still_present check from BEFORE the broker replied does not override the reply', () => {
    const s = status({
      actionStatus: 'responded',
      submittedAt: d('2026-03-01'),
      brokerReply: { kind: 'removed', at: d('2026-03-08') },
      verification: { status: 'still_present', checkedAt: d('2026-03-04') },
    });
    expect(s.displayStatus).toBe('broker_says_removed');
  });

  it('still_present with nothing sent → still_present', () => {
    expect(status({ verification: { status: 'still_present', checkedAt: d('2026-03-02') } }).displayStatus).toBe(
      'still_present',
    );
  });

  it('reappeared → reappeared', () => {
    expect(
      status({ actionStatus: 'completed', verification: { status: 'reappeared', checkedAt: d('2026-03-11') } })
        .displayStatus,
    ).toBe('reappeared');
  });

  it('unverifiable with nothing else known → unverifiable', () => {
    expect(status({ verification: { status: 'unverifiable', checkedAt: d('2026-03-11') } }).displayStatus).toBe(
      'unverifiable',
    );
  });

  it('breach and paste findings → not_applicable, whatever else is stored, with no deadline', () => {
    for (const contentType of ['breach', 'paste']) {
      const s = status({
        contentType,
        actionStatus: 'completed',
        submittedAt: d('2026-03-01'),
        verification: { status: 'unverifiable', checkedAt: d('2026-03-02') },
      });
      expect(s.displayStatus).toBe('not_applicable');
      expect(s.displayDetail).toBe(NOT_APPLICABLE_DETAIL);
      expect(s.deadlineAt).toBeNull();
      expect(s.dayOfDeadline).toBeNull();
    }
  });

  it('uses the fallback window when given', () => {
    const s = status({ actionStatus: 'submitted', submittedAt: d('2026-03-01'), fallbackWindowDays: 30 });
    expect(s.deadlineDays).toBe(30);
    expect(s.deadlineAt).toBe('2026-03-31T12:00:00.000Z');
  });

  it('no copy for any status promises removal (guardrail §3)', () => {
    const cases: Array<Partial<RemovalStatusInput>> = [
      {},
      { actionType: 'monitor' },
      { actionStatus: 'submitting' },
      { actionStatus: 'submitted', submittedAt: d('2026-03-01') },
      { actionStatus: 'submitted', submittedAt: d('2026-01-01') },
      { actionStatus: 'responded', submittedAt: d('2026-03-01'), brokerReply: { kind: 'removed', at: d('2026-03-05') } },
      { actionStatus: 'responded', submittedAt: d('2026-03-01'), brokerReply: { kind: 'no_record', at: d('2026-03-05') } },
      { actionStatus: 'rejected', submittedAt: d('2026-03-01') },
      { verification: { status: 'verified_removed', checkedAt: d('2026-03-06') } },
      { verification: { status: 'still_present', checkedAt: d('2026-03-06') } },
      { verification: { status: 'reappeared', checkedAt: d('2026-03-06') } },
      { verification: { status: 'unverifiable', checkedAt: d('2026-03-06') } },
      { contentType: 'breach' },
    ];
    const seen = new Set<string>();
    for (const c of cases) {
      const s = status(c);
      seen.add(s.displayStatus);
      expect(() => assertNoRemovalGuarantee(`${s.displayLabel}\n${s.displayDetail}`)).not.toThrow();
      expect(s.displayLabel.length).toBeGreaterThan(0);
    }
    expect(seen.size).toBe(12); // every status in the vocabulary is covered
  });
});

describe('non-removable public records', () => {
  it('a property/business public record is not_applicable with the honest detail, whatever the workflow state', () => {
    const detail = 'This is a public property record. What you can do: see the guidance.';
    for (const verification of [null, { status: 'still_present' as const, checkedAt: new Date('2026-11-01') }]) {
      const s = status({ contentType: 'property_record', publicRecordDetail: detail, verification });
      expect(s.displayStatus).toBe('not_applicable');
      expect(s.displayLabel).toBe('Not removable');
      expect(s.displayDetail).toBe(detail);
      expect(s.deadlineAt).toBeNull();
    }
  });

  it('a property record from a site that supports removal follows the normal flow', () => {
    const s = status({ contentType: 'property_record', publicRecordDetail: null });
    expect(s.displayStatus).not.toBe('not_applicable');
  });
});
