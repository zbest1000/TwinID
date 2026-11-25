import { describe, expect, it } from 'vitest';
import { QUEUE, retryPolicyFor } from '@twinid/jobs';
import { JobDispatcher, QUEUE as DISPATCHER_QUEUE } from './dispatcher.js';

describe('job contract (@twinid/jobs)', () => {
  it('the dispatcher uses the shared queue names', () => {
    expect(DISPATCHER_QUEUE).toBe(QUEUE);
  });

  it('never retries a whole paid scan: discovery + per-rule monitoring get ONE attempt', () => {
    expect(retryPolicyFor(QUEUE.discovery)).toEqual({ attempts: 1 });
    expect(retryPolicyFor(QUEUE.monitoringRun)).toEqual({ attempts: 1 });
  });

  it('cheap idempotent sweeps keep retry with backoff', () => {
    for (const q of [QUEUE.monitoring, QUEUE.digest, QUEUE.relist, QUEUE.purge, QUEUE.health, QUEUE.removalReap]) {
      expect(retryPolicyFor(q).attempts).toBe(3);
      expect(retryPolicyFor(q).backoff).toEqual({ type: 'exponential', delay: 2000 });
    }
  });
});

describe('JobDispatcher (inline mode)', () => {
  it('runs the registered processor in-process and returns its result', async () => {
    const d = new JobDispatcher('inline', 'redis://localhost:6379');
    d.register<{ n: number }, number>(QUEUE.digest, async (p) => p.n * 2);
    await expect(d.dispatch<number>(QUEUE.digest, { n: 21 }, { jobId: 'ignored-inline' })).resolves.toBe(42);
  });

  it('schedule() is a no-op and an unregistered queue is an error', async () => {
    const d = new JobDispatcher('inline', 'redis://localhost:6379');
    await expect(d.schedule(QUEUE.purge, {}, 1000)).resolves.toBeUndefined();
    await expect(d.dispatch(QUEUE.purge, {})).rejects.toThrow(/No processor registered/);
  });
});
