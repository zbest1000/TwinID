import { db } from '@twinid/db';

/**
 * In-process scheduler for JOBS_MODE=inline. In that mode there is no worker process
 * and no BullMQ repeatable jobs, so without this nothing recurring ever runs: no
 * monitoring sweep, no weekly digest, no re-listing check, no account purge, no
 * stuck-submission reaper.
 *
 * It ticks the SAME sweeps the redis worker schedules (processors.scheduledSweeps),
 * through the same dispatcher processors. Design:
 *   - setInterval per sweep, every timer unref'd so it never keeps the process alive;
 *   - sweeps run one at a time in this process, and a sweep still running when its
 *     next tick fires is skipped rather than stacked;
 *   - each run is wrapped in a Postgres advisory lock keyed on the sweep name, so two
 *     API instances never run the same sweep concurrently. (Staggered instances are
 *     additionally safe because every sweep claims its own rows in the database.)
 *   - stop() clears the timers and waits briefly for an in-flight sweep.
 */

export interface SchedulerLogger {
  info: (obj: unknown, msg?: string) => void;
  error: (obj: unknown, msg?: string) => void;
}

export interface InlineSweep {
  name: string;
  everyMs: number;
}

export type LockResult<T> = { acquired: false } | { acquired: true; result: T };

export interface InlineSchedulerOptions {
  sweeps: InlineSweep[];
  /** Runs one sweep by name (production: dispatcher.dispatch(name, {})). */
  run: (name: string) => Promise<unknown>;
  logger: SchedulerLogger;
  /** Cross-instance mutual exclusion. Defaults to a Postgres advisory lock. */
  withLock?: <T>(name: string, fn: () => Promise<T>) => Promise<LockResult<T>>;
  /** Delay before each sweep's first run (staggered by `staggerMs` per sweep). */
  initialDelayMs?: number;
  staggerMs?: number;
  /** How long stop() waits for an in-flight sweep before returning anyway. */
  stopTimeoutMs?: number;
}

export interface InlineScheduler {
  stop(): Promise<void>;
}

// setTimeout/setInterval silently treat delays above this as 1ms.
const MAX_TIMER_MS = 2 ** 31 - 1;

function clampDelay(ms: number): number {
  return Math.min(Math.max(1, Math.floor(ms)), MAX_TIMER_MS);
}

/**
 * Session-level advisory lock on a dedicated (reserved) connection, held only while
 * `fn` runs. try-lock: if another instance holds it, skip this tick instead of
 * queueing behind it. No open transaction is held, and Postgres releases the lock by
 * itself if this process dies mid-sweep.
 */
export async function withPgAdvisoryLock<T>(name: string, fn: () => Promise<T>): Promise<LockResult<T>> {
  const key = `twinid:sweep:${name}`;
  const conn = await db.$client.reserve();
  try {
    const rows = await conn`SELECT pg_try_advisory_lock(hashtext(${key})) AS locked`;
    if (rows[0]?.locked !== true) return { acquired: false };
    try {
      return { acquired: true, result: await fn() };
    } finally {
      await conn`SELECT pg_advisory_unlock(hashtext(${key}))`.catch(() => undefined);
    }
  } finally {
    conn.release();
  }
}

export function startInlineScheduler(options: InlineSchedulerOptions): InlineScheduler {
  const {
    sweeps,
    run,
    logger,
    withLock = withPgAdvisoryLock,
    initialDelayMs = 60_000,
    staggerMs = 5_000,
    stopTimeoutMs = 10_000,
  } = options;

  let stopped = false;
  const timers: NodeJS.Timeout[] = [];
  const pending = new Set<string>(); // queued or running — at most one per sweep
  let chain: Promise<void> = Promise.resolve(); // serializes sweeps in this process

  const runOnce = async (name: string): Promise<void> => {
    if (stopped) return;
    const startedAt = Date.now();
    try {
      const outcome = await withLock(name, () => run(name));
      if (!outcome.acquired) {
        logger.info({ sweep: name }, 'scheduled sweep skipped: another instance holds the lock');
        return;
      }
      logger.info({ sweep: name, ms: Date.now() - startedAt, result: outcome.result }, 'scheduled sweep finished');
    } catch (err) {
      // A failing sweep must never take the scheduler (or the API) down with it.
      logger.error({ sweep: name, err }, 'scheduled sweep failed');
    }
  };

  const tick = (name: string): void => {
    if (stopped || pending.has(name)) return;
    pending.add(name);
    chain = chain.then(() => runOnce(name)).finally(() => pending.delete(name));
  };

  sweeps.forEach((sweep, i) => {
    const every = clampDelay(sweep.everyMs);
    const first = setTimeout(
      () => {
        tick(sweep.name);
        const interval = setInterval(() => tick(sweep.name), every);
        interval.unref();
        timers.push(interval);
      },
      clampDelay(Math.min(initialDelayMs + i * staggerMs, every)),
    );
    first.unref();
    timers.push(first);
  });

  logger.info({ sweeps: sweeps.map((s) => ({ name: s.name, everyMs: s.everyMs })) }, 'inline scheduler started');

  return {
    async stop(): Promise<void> {
      stopped = true;
      for (const t of timers) clearTimeout(t); // clearTimeout also clears intervals
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, stopTimeoutMs);
        timer.unref();
      });
      await Promise.race([chain, timeout]);
      if (timer) clearTimeout(timer);
    },
  };
}
