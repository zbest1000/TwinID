import { Queue, Worker, type ConnectionOptions, type Job } from 'bullmq';
import { config } from '../../config.js';

/**
 * Background-job dispatcher (§11, audit F02/F03/F04). Two modes:
 *   - 'inline'  — the processor runs in-process immediately (dev, CI, tests, and the
 *                 API's own manual triggers). No Redis. This is why the smoke test and
 *                 /discover/start still return a result synchronously.
 *   - 'redis'   — dispatch() enqueues to BullMQ with retry/backoff/DLQ; a separate
 *                 `worker` process (src/worker.ts) consumes the queues and runs the
 *                 same processors, plus repeatable scheduled sweeps.
 *
 * The SAME processor function runs in both modes, so behavior is identical — only the
 * execution boundary (in-request vs queued) changes.
 */

export const QUEUE = {
  discovery: 'discovery',
  monitoring: 'monitoring',
  purge: 'purge',
  health: 'health',
} as const;
export type QueueName = (typeof QUEUE)[keyof typeof QUEUE];

export type Processor<P = unknown, R = unknown> = (payload: P) => Promise<R>;

export class JobDispatcher {
  private readonly processors = new Map<string, Processor>();
  private readonly queues = new Map<string, Queue>();
  private readonly workers: Worker[] = [];
  // Connection OPTIONS (not an ioredis instance): BullMQ creates + owns its own
  // connections from these. Passing our own ioredis instance caused a type skew
  // between the app's ioredis and the one BullMQ bundles.
  private readonly connection: ConnectionOptions;

  constructor(
    private readonly mode: 'inline' | 'redis',
    redisUrl: string,
  ) {
    const u = new URL(redisUrl);
    this.connection = {
      host: u.hostname,
      port: Number(u.port) || 6379,
      username: u.username || undefined,
      password: u.password || undefined,
      // BullMQ requires this to be null on its blocking connections.
      maxRetriesPerRequest: null,
    };
  }

  register<P, R>(name: QueueName, processor: Processor<P, R>): void {
    this.processors.set(name, processor as Processor);
  }

  private queue(name: string): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: this.connection });
      this.queues.set(name, q);
    }
    return q;
  }

  /**
   * Run (inline) or enqueue (redis) a job. Inline returns the processor's result;
   * redis returns { enqueued: true } — callers that need the result synchronously
   * (the smoke, manual triggers) run in inline mode.
   */
  async dispatch<R = unknown>(name: QueueName, payload: unknown): Promise<R | { enqueued: true }> {
    if (this.mode === 'inline') {
      const proc = this.processors.get(name);
      if (!proc) throw new Error(`No processor registered for queue "${name}"`);
      return (await proc(payload)) as R;
    }
    await this.queue(name).add(name, payload, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: 200,
      removeOnFail: 1000, // failed jobs linger as a dead-letter record
    });
    return { enqueued: true };
  }

  /** Register a repeatable scheduled job (redis only). No-op inline. */
  async schedule(name: QueueName, payload: unknown, everyMs: number): Promise<void> {
    if (this.mode !== 'redis') return;
    await this.queue(name).add(name, payload, {
      repeat: { every: everyMs },
      removeOnComplete: 50,
      removeOnFail: 200,
    });
  }

  /** Start BullMQ workers for every registered processor (redis only). */
  startWorkers(logger: { info: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void }): void {
    if (this.mode !== 'redis') return;
    for (const [name, proc] of this.processors) {
      const w = new Worker(name, async (job: Job) => proc(job.data), { connection: this.connection });
      w.on('failed', (job, err) => logger.error({ queue: name, jobId: job?.id, err }, 'job failed'));
      w.on('completed', (job) => logger.info({ queue: name, jobId: job.id }, 'job completed'));
      this.workers.push(w);
    }
  }

  async close(): Promise<void> {
    // Closing the workers + queues closes the connections BullMQ created for them.
    await Promise.all(this.workers.map((w) => w.close()));
    await Promise.all([...this.queues.values()].map((q) => q.close()));
  }
}

/** Process-wide singleton, configured from env. */
export const dispatcher = new JobDispatcher(config.jobs.mode, config.jobs.redisUrl);
