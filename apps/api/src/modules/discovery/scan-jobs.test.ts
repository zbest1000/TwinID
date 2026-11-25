import { describe, expect, it } from 'vitest';
import { canFinishFrom, decideScanStart, parseScanDoc, serializeScanDoc } from './scan-jobs.js';

describe('canFinishFrom (cancel-safe completion)', () => {
  it('allows finishing only an active job', () => {
    expect(canFinishFrom('queued')).toBe(true);
    expect(canFinishFrom('running')).toBe(true);
  });

  it('never lets a late completion overwrite cancelled', () => {
    expect(canFinishFrom('cancelled')).toBe(false);
  });

  it('never rewrites a job that already reached a terminal state', () => {
    expect(canFinishFrom('completed')).toBe(false);
    expect(canFinishFrom('failed')).toBe(false);
  });
});

describe('decideScanStart (per-identity lock + daily cap)', () => {
  const now = new Date('2026-11-25T12:00:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const base = {
    activeJobs: [],
    scansInWindow: 0,
    dailyCap: 20,
    triggeredBy: 'user' as const,
    now,
    staleAfterMs: 15 * 60_000,
  };

  it('starts when nothing is active', () => {
    expect(decideScanStart(base)).toEqual({ kind: 'start', staleJobIds: [] });
  });

  it('rejects with the existing job id while a scan is running', () => {
    const d = decideScanStart({ ...base, activeJobs: [{ id: 'j1', status: 'running', since: ago(5_000) }] });
    expect(d).toEqual({ kind: 'conflict', jobId: 'j1', status: 'running', staleJobIds: [] });
  });

  it('rejects while a scan is still queued', () => {
    const d = decideScanStart({ ...base, activeJobs: [{ id: 'j1', status: 'queued', since: ago(1_000) }] });
    expect(d.kind).toBe('conflict');
  });

  it('applies the lock to monitoring-triggered scans too', () => {
    const d = decideScanStart({
      ...base,
      triggeredBy: 'monitoring',
      activeJobs: [{ id: 'j1', status: 'running', since: ago(1_000) }],
    });
    expect(d.kind).toBe('conflict');
  });

  it('does not let a crashed (stale) job hold the lock, and reports it for reaping', () => {
    const d = decideScanStart({ ...base, activeJobs: [{ id: 'dead', status: 'running', since: ago(16 * 60_000) }] });
    expect(d).toEqual({ kind: 'start', staleJobIds: ['dead'] });
  });

  it('attaches to the live job even when a stale one is also present', () => {
    const d = decideScanStart({
      ...base,
      activeJobs: [
        { id: 'dead', status: 'running', since: ago(60 * 60_000) },
        { id: 'live', status: 'running', since: ago(2_000) },
      ],
    });
    expect(d).toEqual({ kind: 'conflict', jobId: 'live', status: 'running', staleJobIds: ['dead'] });
  });

  it('ignores jobs that are not active', () => {
    const d = decideScanStart({ ...base, activeJobs: [{ id: 'done', status: 'completed', since: ago(1_000) }] });
    expect(d.kind).toBe('start');
  });

  it('enforces the daily cap for user scans', () => {
    expect(decideScanStart({ ...base, scansInWindow: 19 }).kind).toBe('start');
    expect(decideScanStart({ ...base, scansInWindow: 20 })).toEqual({
      kind: 'quota',
      limit: 20,
      used: 20,
      staleJobIds: [],
    });
  });

  it('treats a cap of 0 as unlimited', () => {
    expect(decideScanStart({ ...base, dailyCap: 0, scansInWindow: 500 }).kind).toBe('start');
  });

  it('does not charge scheduled monitoring rescans against the user cap', () => {
    expect(decideScanStart({ ...base, triggeredBy: 'monitoring', scansInWindow: 500 }).kind).toBe('start');
  });

  it('reports the lock before the quota (attach rather than refuse)', () => {
    const d = decideScanStart({
      ...base,
      scansInWindow: 99,
      activeJobs: [{ id: 'j1', status: 'running', since: ago(1_000) }],
    });
    expect(d.kind).toBe('conflict');
  });
});

describe('scan job document', () => {
  it('round-trips progress and summary', () => {
    const doc = {
      progress: { checked: 3, total: 45, currentSource: 'Web search', found: 2 },
      summary: null,
    };
    expect(parseScanDoc(serializeScanDoc(doc))).toEqual(doc);
  });

  it('reads a job with no document (queued, or a pre-existing row) as zero progress', () => {
    expect(parseScanDoc(null)).toEqual({
      progress: { checked: 0, total: 0, currentSource: null, found: 0 },
      summary: null,
    });
    expect(parseScanDoc('not json').progress.total).toBe(0);
  });
});
