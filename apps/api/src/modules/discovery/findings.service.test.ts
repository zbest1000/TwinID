import { beforeEach, describe, expect, it, vi } from 'vitest';

// DB-free: the repos are replaced, so this pins the service's ORCHESTRATION — when
// suppression is recounted, when status is restored, what a user may set.
vi.mock('./discovery.repo.js', () => ({
  FINDINGS_DEFAULT_LIMIT: 50,
  FINDINGS_MAX_LIMIT: 200,
  getFinding: vi.fn(),
  entitiesFor: vi.fn(),
  updateOwnership: vi.fn(),
  updateStatus: vi.fn(),
  recomputeSuppression: vi.fn(),
  listFindings: vi.fn(async () => []),
  countFindings: vi.fn(async () => 0),
}));
vi.mock('./finding-detail.js', () => ({
  CLOSED_ACTION_STATUSES: new Set(['completed', 'failed', 'cancelled']),
  ENTITY_LABEL: {},
  actionsFor: vi.fn(),
  explainEntities: vi.fn(() => ''),
  maskSnippet: vi.fn(),
  matchedSignalsFor: vi.fn(() => []),
  riskRowFor: vi.fn(),
  unmatchedSignalsFor: vi.fn(() => []),
  verificationsFor: vi.fn(),
}));
vi.mock('../identity/identity.repo.js', () => ({ getByUserId: vi.fn(async () => ({ id: 'ident-1' })) }));
vi.mock('../exposure/exposure.service.js', () => ({ recompute: vi.fn(async () => ({ score: 80 })) }));
vi.mock('../../shared/audit/audit-service.js', () => ({ writeAudit: vi.fn(async () => undefined) }));
vi.mock('../../shared/events/analytics.js', () => ({ emitEvent: vi.fn(async () => undefined) }));

import * as repo from './discovery.repo.js';
import * as exposureService from '../exposure/exposure.service.js';
import { setOwnership, setStatus, USER_SETTABLE_STATUSES } from './findings.service.js';

const r = vi.mocked(repo);
const ENTITIES = [
  { entityType: 'username', entityValue: 'd_rivera' },
  { entityType: 'email', entityValue: 'dana@example.com' },
  { entityType: 'name', entityValue: 'Dana Rivera' }, // not distinctive
  { entityType: 'username', entityValue: 'd_rivera' }, // duplicate
];

function given(finding: { ownershipStatus: string; findingStatus: string }) {
  r.getFinding.mockResolvedValue({ id: 'f1', ...finding } as never);
  r.entitiesFor.mockResolvedValue(ENTITIES as never);
}

beforeEach(() => vi.clearAllMocks());

describe('setOwnership — suppression recompute (§7.4)', () => {
  it('"not mine" recounts every distinctive signal once and ignores the finding', async () => {
    given({ ownershipStatus: 'unreviewed', findingStatus: 'new' });
    await setOwnership('u1', 'f1', 'not_mine', {});
    expect(r.recomputeSuppression.mock.calls).toEqual([
      ['ident-1', 'username', 'd_rivera'],
      ['ident-1', 'email', 'dana@example.com'],
    ]);
    expect(r.updateStatus).toHaveBeenCalledWith('f1', 'ignored');
  });

  it('flipping "not mine" back to "mine" recounts (so the rule can disarm) and restores the status', async () => {
    given({ ownershipStatus: 'not_mine', findingStatus: 'ignored' });
    await setOwnership('u1', 'f1', 'mine', {});
    expect(r.updateOwnership).toHaveBeenCalledWith('f1', 'mine');
    expect(r.recomputeSuppression.mock.calls).toEqual([
      ['ident-1', 'username', 'd_rivera'],
      ['ident-1', 'email', 'dana@example.com'],
    ]);
    expect(r.updateStatus).toHaveBeenCalledWith('f1', 'new');
  });

  it('flipping "not mine" to "unsure" also recounts and restores', async () => {
    given({ ownershipStatus: 'not_mine', findingStatus: 'ignored' });
    await setOwnership('u1', 'f1', 'unsure', {});
    expect(r.recomputeSuppression).toHaveBeenCalledTimes(2);
    expect(r.updateStatus).toHaveBeenCalledWith('f1', 'new');
  });

  it('the recount runs AFTER the ownership write, so it sees the new state', async () => {
    given({ ownershipStatus: 'not_mine', findingStatus: 'ignored' });
    await setOwnership('u1', 'f1', 'mine', {});
    const wrote = r.updateOwnership.mock.invocationCallOrder[0]!;
    const recounted = r.recomputeSuppression.mock.invocationCallOrder[0]!;
    expect(wrote).toBeLessThan(recounted);
  });

  it('a change that never touched "not mine" leaves suppression and status alone', async () => {
    given({ ownershipStatus: 'unreviewed', findingStatus: 'monitoring' });
    await setOwnership('u1', 'f1', 'mine', {});
    expect(r.recomputeSuppression).not.toHaveBeenCalled();
    expect(r.updateStatus).not.toHaveBeenCalled();
  });

  it('does not clobber a status that was not "ignored" when undoing "not mine"', async () => {
    given({ ownershipStatus: 'not_mine', findingStatus: 'monitoring' });
    await setOwnership('u1', 'f1', 'mine', {});
    expect(r.updateStatus).not.toHaveBeenCalled();
  });

  it('recomputes exposure and returns the requested page with its total', async () => {
    given({ ownershipStatus: 'unreviewed', findingStatus: 'new' });
    r.countFindings.mockResolvedValue(78);
    const page = await setOwnership('u1', 'f1', 'mine', {}, { ownership: 'unreviewed', offset: 50 });
    expect(exposureService.recompute).toHaveBeenCalledWith('ident-1');
    expect(r.listFindings).toHaveBeenCalledWith('ident-1', { limit: 50, ownership: 'unreviewed', offset: 50 });
    expect(page).toEqual({ items: [], total: 78 });
  });
});

describe('setStatus — "removed" comes only from verification', () => {
  it('rejects a user-set "removed" without touching the finding', async () => {
    given({ ownershipStatus: 'mine', findingStatus: 'new' });
    await expect(setStatus('u1', 'f1', 'removed', {})).rejects.toMatchObject({ statusCode: 400 });
    expect(r.updateStatus).not.toHaveBeenCalled();
    expect(exposureService.recompute).not.toHaveBeenCalled();
  });

  it('rejects statuses owned by the actions flow', async () => {
    for (const s of ['action_pending', 'action_in_progress', 'failed', 'reappeared', 'nonsense']) {
      await expect(setStatus('u1', 'f1', s, {})).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(USER_SETTABLE_STATUSES).not.toContain('removed');
  });

  it('allows ignored / monitoring and refreshes the score', async () => {
    given({ ownershipStatus: 'mine', findingStatus: 'new' });
    await expect(setStatus('u1', 'f1', 'ignored', {})).resolves.toEqual({ ok: true, findingStatus: 'ignored' });
    await setStatus('u1', 'f1', 'monitoring', {});
    expect(r.updateStatus.mock.calls).toEqual([
      ['f1', 'ignored'],
      ['f1', 'monitoring'],
    ]);
    expect(exposureService.recompute).toHaveBeenCalledTimes(2);
  });
});
