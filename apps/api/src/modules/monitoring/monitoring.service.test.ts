import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Sweep failure handling, with every I/O boundary mocked (no DB, no providers):
 * a run that throws must still advance the rule and record the failure, and one
 * failing rule must not stop the rest of the sweep.
 */

const h = vi.hoisted(() => ({
  config: {
    webBaseUrl: 'http://localhost:3000',
    jobs: { mode: 'inline' as 'inline' | 'redis', inlineSweepBatch: 5, redisSweepBatch: 500 },
  },
  repo: {
    ensureRuleForIdentity: vi.fn(),
    ensureRulesForScannedIdentities: vi.fn(),
    claimDueRules: vi.fn(),
    releaseClaim: vi.fn(),
    getRuleOwner: vi.fn(),
    recordRunOutcome: vi.fn(),
    getUserContact: vi.fn(),
    insertAlert: vi.fn(),
    listAlertsSince: vi.fn(),
  },
  scanNow: vi.fn(),
  getByUserId: vi.fn(),
  writeAudit: vi.fn(),
  emitEvent: vi.fn(),
  dispatch: vi.fn(),
  send: vi.fn(),
}));

vi.mock('../../config.js', () => ({ config: h.config }));
vi.mock('./monitoring.repo.js', () => h.repo);
vi.mock('../discovery/discovery.service.js', () => ({ scanNow: h.scanNow }));
vi.mock('../identity/identity.repo.js', () => ({ getByUserId: h.getByUserId }));
vi.mock('../../shared/audit/audit-service.js', () => ({ writeAudit: h.writeAudit }));
vi.mock('../../shared/events/analytics.js', () => ({ emitEvent: h.emitEvent }));
vi.mock('../../shared/jobs/dispatcher.js', () => ({
  dispatcher: { dispatch: h.dispatch },
  QUEUE: { monitoringRun: 'monitoring-run' },
}));
vi.mock('../../shared/providers/factory.js', () => ({ getEmailProvider: () => ({ send: h.send }) }));

import { WEEK_MS } from './schedule.js';
import { runMonitoring, runScheduledRule, sweepDueMonitoring, SYSTEM_CTX } from './monitoring.service.js';

const rule = (over: Record<string, unknown> = {}) => ({
  id: 'rule-1',
  frequency: 'weekly',
  consecutiveFailures: 0,
  ...over,
});
const activeOwner = (userId: string) => ({
  ruleId: 'r',
  enabled: true,
  userId,
  accountStatus: 'active',
  deletedAt: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.config.jobs.mode = 'inline';
  h.getByUserId.mockImplementation(async (userId: string) => ({ id: `identity-${userId}`, userId }));
  h.repo.ensureRuleForIdentity.mockResolvedValue(rule());
  h.repo.ensureRulesForScannedIdentities.mockResolvedValue(0);
  h.repo.getUserContact.mockResolvedValue({ email: 'me@example.com', accountStatus: 'active', deletedAt: null });
  h.send.mockResolvedValue({ id: 'm1' });
  h.scanNow.mockResolvedValue({ found: 0 });
  h.repo.listAlertsSince.mockResolvedValue([]);
});

describe('runMonitoring', () => {
  it('when the scan throws: still advances nextRunAt, records the failure, audits it, rethrows', async () => {
    h.repo.ensureRuleForIdentity.mockResolvedValue(rule({ consecutiveFailures: 2 }));
    h.scanNow.mockRejectedValue(new Error('Grant consent for at least one category before scanning.'));
    const before = Date.now();

    await expect(runMonitoring('u1', SYSTEM_CTX, 'monitoring')).rejects.toThrow(/Grant consent/);

    expect(h.repo.recordRunOutcome).toHaveBeenCalledTimes(1);
    const [ruleId, outcome] = h.repo.recordRunOutcome.mock.calls[0]!;
    expect(ruleId).toBe('rule-1');
    expect(outcome.nextRunAt.getTime()).toBeGreaterThanOrEqual(before + WEEK_MS);
    expect(outcome.lastError).toMatch(/Grant consent/);
    expect(outcome.consecutiveFailures).toBe(3);
    expect(h.writeAudit).toHaveBeenCalledWith(
      expect.objectContaining({ actor: 'system', action: 'monitoring.run_failed' }),
    );
    expect(h.repo.insertAlert).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });

  it('on success: clears the failure streak; no alert or email when nothing new surfaced', async () => {
    h.repo.ensureRuleForIdentity.mockResolvedValue(rule({ consecutiveFailures: 4 }));
    const result = await runMonitoring('u1', SYSTEM_CTX, 'monitoring');
    expect(result).toMatchObject({ newFindings: 0, alertCreated: false, alertEmailSent: false });
    expect(h.repo.recordRunOutcome.mock.calls[0]![1]).toMatchObject({ lastError: null, consecutiveFailures: 0 });
    expect(h.send).not.toHaveBeenCalled();
  });

  it('new findings: one alert row and ONE email for the run (incl. alerts the scan raised)', async () => {
    h.scanNow.mockResolvedValue({ found: 3 });
    h.repo.listAlertsSince.mockResolvedValue([
      { title: '3 new exposures found', message: 'Review them to decide what to do next.' },
      { title: '1 listing you removed is back', message: null },
    ]);
    const result = await runMonitoring('u1', SYSTEM_CTX, 'monitoring');
    expect(result).toMatchObject({ newFindings: 3, alertCreated: true, alertEmailSent: true });
    expect(h.repo.insertAlert).toHaveBeenCalledTimes(1);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.send.mock.calls[0]![0]).toMatchObject({
      to: 'me@example.com',
      subject: 'TwinID alert: 2 new alerts',
    });
    expect(h.scanNow).toHaveBeenCalledWith('u1', SYSTEM_CTX, { triggeredBy: 'monitoring' });
  });

  it('a failed alert email does not fail the run (the alert row is the source of truth)', async () => {
    h.scanNow.mockResolvedValue({ found: 1 });
    h.repo.listAlertsSince.mockResolvedValue([{ title: '1 new exposure found', message: null }]);
    h.send.mockRejectedValue(new Error('ESP down'));
    const result = await runMonitoring('u1', SYSTEM_CTX, 'monitoring');
    expect(result).toMatchObject({ alertCreated: true, alertEmailSent: false });
    expect(h.repo.recordRunOutcome.mock.calls[0]![1]).toMatchObject({ lastError: null });
  });

  it('audits a user-triggered run as the user and a scheduled run as the system', async () => {
    await runMonitoring('u1', { ipAddress: '1.2.3.4' });
    expect(h.writeAudit).toHaveBeenLastCalledWith(expect.objectContaining({ actor: 'user', action: 'monitoring.run' }));
    await runMonitoring('u1', SYSTEM_CTX, 'monitoring');
    expect(h.writeAudit).toHaveBeenLastCalledWith(expect.objectContaining({ actor: 'system', action: 'monitoring.run' }));
  });
});

describe('runScheduledRule', () => {
  it.each([
    ['suspended', { accountStatus: 'suspended', deletedAt: null }],
    ['deleted (grace period)', { accountStatus: 'deleted', deletedAt: null }],
    ['soft-deleted', { accountStatus: 'active', deletedAt: new Date() }],
  ])('skips a %s account without scanning', async (_label, over) => {
    h.repo.getRuleOwner.mockResolvedValue({ ...activeOwner('u1'), ...over });
    await expect(runScheduledRule({ ruleId: 'r1' })).resolves.toEqual({ status: 'skipped', reason: 'account_inactive' });
    expect(h.scanNow).not.toHaveBeenCalled();
  });

  it('skips a missing or disabled rule', async () => {
    h.repo.getRuleOwner.mockResolvedValue(null);
    await expect(runScheduledRule({ ruleId: 'r1' })).resolves.toEqual({ status: 'skipped', reason: 'rule_missing' });
    h.repo.getRuleOwner.mockResolvedValue({ ...activeOwner('u1'), enabled: false });
    await expect(runScheduledRule({ ruleId: 'r1' })).resolves.toEqual({ status: 'skipped', reason: 'rule_disabled' });
  });
});

describe('sweepDueMonitoring (inline)', () => {
  const due = (n: number) => ({ ruleId: `r${n}`, identityId: `i${n}`, userId: `u${n}`, dueAt: new Date(1000 * n) });

  it('one failing rule does not stop the others, and the failure is reported', async () => {
    h.repo.claimDueRules.mockResolvedValue([due(1), due(2), due(3)]);
    h.repo.getRuleOwner.mockImplementation(async (ruleId: string) => activeOwner(`u${ruleId.slice(1)}`));
    h.scanNow.mockImplementation(async (userId: string) => {
      if (userId === 'u2') throw new Error('consent revoked');
      return { found: userId === 'u3' ? 2 : 0 };
    });

    const result = await sweepDueMonitoring();

    expect(result).toMatchObject({ swept: 3, completed: 2, skipped: 0, alerts: 1, enqueued: 0 });
    expect(result.errors).toEqual(['r2: consent revoked']);
    // Every run — including the failed one — recorded an outcome that moves it forward.
    expect(h.repo.recordRunOutcome).toHaveBeenCalledTimes(3);
    expect(h.dispatch).not.toHaveBeenCalled();
  });

  it('caps the tick at INLINE_SWEEP_BATCH and counts inactive accounts as skipped', async () => {
    h.repo.claimDueRules.mockResolvedValue([due(1)]);
    h.repo.getRuleOwner.mockResolvedValue({ ...activeOwner('u1'), accountStatus: 'deleted' });
    const result = await sweepDueMonitoring();
    expect(h.repo.claimDueRules).toHaveBeenCalledWith(expect.any(Date), 5);
    expect(result).toMatchObject({ swept: 1, completed: 0, skipped: 1, errors: [] });
  });

  it('a failing rule backfill does not block the sweep', async () => {
    h.repo.ensureRulesForScannedIdentities.mockRejectedValue(new Error('boom'));
    h.repo.claimDueRules.mockResolvedValue([]);
    const result = await sweepDueMonitoring();
    expect(result.errors).toEqual(['backfill: boom']);
    expect(result.swept).toBe(0);
  });
});

describe('sweepDueMonitoring (redis)', () => {
  it('fans out one deduped job per rule instead of scanning in the sweep', async () => {
    h.config.jobs.mode = 'redis';
    h.repo.claimDueRules.mockResolvedValue([
      { ruleId: 'r1', identityId: 'i1', userId: 'u1', dueAt: new Date(1000) },
      { ruleId: 'r2', identityId: 'i2', userId: 'u2', dueAt: new Date(2000) },
    ]);
    h.dispatch.mockResolvedValue({ enqueued: true });

    const result = await sweepDueMonitoring();

    expect(h.repo.claimDueRules).toHaveBeenCalledWith(expect.any(Date), 500);
    expect(result).toMatchObject({ swept: 2, enqueued: 2, completed: 0 });
    expect(h.dispatch).toHaveBeenCalledWith('monitoring-run', { ruleId: 'r1' }, { jobId: 'monitoring-run_r1_1000' });
    expect(h.dispatch).toHaveBeenCalledWith('monitoring-run', { ruleId: 'r2' }, { jobId: 'monitoring-run_r2_2000' });
    expect(h.scanNow).not.toHaveBeenCalled();
  });

  it('gives the claim back when a job cannot be enqueued', async () => {
    h.config.jobs.mode = 'redis';
    const dueAt = new Date(1000);
    h.repo.claimDueRules.mockResolvedValue([{ ruleId: 'r1', identityId: 'i1', userId: 'u1', dueAt }]);
    h.dispatch.mockRejectedValue(new Error('redis down'));
    h.repo.releaseClaim.mockResolvedValue(undefined);

    const result = await sweepDueMonitoring();

    expect(result.errors).toEqual(['r1: redis down']);
    expect(h.repo.releaseClaim).toHaveBeenCalledWith('r1', dueAt);
  });
});
