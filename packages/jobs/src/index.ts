/**
 * Background-job contract (§11): the single home of queue names and per-queue retry
 * policy. Dependency-free on purpose — the API's dispatcher (BullMQ in `redis` mode,
 * in-process in `inline` mode), the worker and the in-process scheduler all import
 * these, so a queue can never be consumed under one name and produced under another.
 */

export const QUEUE = {
  /** One discovery scan (paid provider calls). */
  discovery: 'discovery',
  /** Sweep: find due monitoring rules and fan out one `monitoringRun` per rule. */
  monitoring: 'monitoring',
  /** One scheduled monitoring re-scan for a single rule (paid provider calls). */
  monitoringRun: 'monitoring-run',
  /** Sweep: weekly digest emails (at most one per user per week). */
  digest: 'digest',
  /** Sweep: re-verify findings recorded as removed, to detect re-listing. */
  relist: 'relist',
  /** Sweep: hard-delete accounts past their deletion grace period. */
  purge: 'purge',
  /** Sweep: source-registry health checks. */
  health: 'health',
  /** Sweep: broker-directory monitor (are the opt-out pages still there and unchanged?). */
  directory: 'directory-monitor',
  /** Sweep: resolve removal submissions left in 'submitting' by a crashed process. */
  removalReap: 'removal-reap',
} as const;

export type QueueName = (typeof QUEUE)[keyof typeof QUEUE];

export interface RetryPolicy {
  /** Total tries, including the first. 1 = never retried automatically. */
  attempts: number;
  backoff?: { type: 'exponential'; delay: number };
}

const DEFAULT_RETRY: RetryPolicy = { attempts: 3, backoff: { type: 'exponential', delay: 2000 } };

/**
 * Queues whose jobs run a whole discovery scan. A retry re-runs every provider call
 * of a paid scan, so these get exactly one attempt: the failure is recorded on the
 * job / rule and the next scheduled run (or the user) tries again.
 */
const SINGLE_ATTEMPT: ReadonlySet<QueueName> = new Set([QUEUE.discovery, QUEUE.monitoringRun]);

export function retryPolicyFor(queue: QueueName): RetryPolicy {
  return SINGLE_ATTEMPT.has(queue) ? { attempts: 1 } : DEFAULT_RETRY;
}
