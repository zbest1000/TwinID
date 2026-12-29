import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The default lock needs Postgres; every test injects its own `withLock`.
vi.mock('@twinid/db', () => ({ db: {} }));

import { startInlineScheduler, type LockResult } from './inline-scheduler.js';

const logger = { info: vi.fn(), error: vi.fn() };
const alwaysLock = async <T,>(_name: string, fn: () => Promise<T>): Promise<LockResult<T>> => ({
  acquired: true,
  result: await fn(),
});

describe('inline scheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    logger.info.mockClear();
    logger.error.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs each sweep after the initial delay and then on its interval', async () => {
    const run = vi.fn(async (_name: string) => 'ok');
    const s = startInlineScheduler({
      sweeps: [{ name: 'monitoring', everyMs: 1000 }, { name: 'digest', everyMs: 5000 }],
      run,
      logger,
      withLock: alwaysLock,
      initialDelayMs: 100,
      staggerMs: 10,
    });
    expect(run).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(150);
    expect(run.mock.calls.map((c) => c[0])).toEqual(['monitoring', 'digest']);

    await vi.advanceTimersByTimeAsync(2000);
    expect(run.mock.calls.filter((c) => c[0] === 'monitoring')).toHaveLength(3);
    expect(run.mock.calls.filter((c) => c[0] === 'digest')).toHaveLength(1);
    await s.stop();
  });

  it('skips the run when another instance holds the lock', async () => {
    const run = vi.fn(async (_name: string) => 'ok');
    const s = startInlineScheduler({
      sweeps: [{ name: 'monitoring', everyMs: 1000 }],
      run,
      logger,
      withLock: async () => ({ acquired: false }),
      initialDelayMs: 10,
    });
    await vi.advanceTimersByTimeAsync(2500);
    expect(run).not.toHaveBeenCalled();
    await s.stop();
  });

  it('does not stack a sweep that is still running when its next tick fires', async () => {
    let release!: () => void;
    const run = vi.fn((_name: string) => new Promise<void>((resolve) => (release = resolve)));
    const s = startInlineScheduler({
      sweeps: [{ name: 'monitoring', everyMs: 100 }],
      run,
      logger,
      withLock: alwaysLock,
      initialDelayMs: 10,
    });
    await vi.advanceTimersByTimeAsync(1000); // ~10 ticks while the first run hangs
    expect(run).toHaveBeenCalledTimes(1);

    release();
    await vi.advanceTimersByTimeAsync(150);
    expect(run).toHaveBeenCalledTimes(2);
    release();
    await s.stop();
  });

  it('a throwing sweep is logged and does not stop later sweeps', async () => {
    const run = vi.fn(async (name: string) => {
      if (name === 'monitoring') throw new Error('db down');
      return 'ok';
    });
    const s = startInlineScheduler({
      sweeps: [{ name: 'monitoring', everyMs: 1000 }, { name: 'purge', everyMs: 1000 }],
      run,
      logger,
      withLock: alwaysLock,
      initialDelayMs: 10,
      staggerMs: 10,
    });
    await vi.advanceTimersByTimeAsync(1100);
    expect(logger.error).toHaveBeenCalled();
    expect(run.mock.calls.filter((c) => c[0] === 'purge').length).toBeGreaterThanOrEqual(1);
    expect(run.mock.calls.filter((c) => c[0] === 'monitoring').length).toBeGreaterThanOrEqual(2);
    await s.stop();
  });

  it('stop() cancels every timer: nothing runs afterwards', async () => {
    const run = vi.fn(async (_name: string) => 'ok');
    const s = startInlineScheduler({
      sweeps: [{ name: 'monitoring', everyMs: 100 }],
      run,
      logger,
      withLock: alwaysLock,
      initialDelayMs: 10,
    });
    await vi.advanceTimersByTimeAsync(150);
    const before = run.mock.calls.length;
    expect(before).toBeGreaterThan(0);
    await s.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(run).toHaveBeenCalledTimes(before);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stop() gives up waiting on a hung sweep after stopTimeoutMs', async () => {
    const run = vi.fn((_name: string) => new Promise<void>(() => undefined)); // never settles
    const s = startInlineScheduler({
      sweeps: [{ name: 'monitoring', everyMs: 1000 }],
      run,
      logger,
      withLock: alwaysLock,
      initialDelayMs: 10,
      stopTimeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(20);
    const stopping = s.stop();
    await vi.advanceTimersByTimeAsync(600);
    await expect(stopping).resolves.toBeUndefined();
  });
});
