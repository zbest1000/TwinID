import { config } from '../../config.js';
import { dispatcher, QUEUE, type QueueName } from './dispatcher.js';
import { runScan, type DiscoveryJobPayload, type ScanSummary } from '../../modules/discovery/discovery.service.js';
import {
  runScheduledRule,
  sweepDueMonitoring,
  type ScheduledRunPayload,
  type ScheduledRunResult,
} from '../../modules/monitoring/monitoring.service.js';
import { sweepRelistings } from '../../modules/monitoring/relist.service.js';
import { sweepWeeklyDigests } from '../../modules/reporting/reporting.service.js';
import { purgeExpiredAccounts } from '../../modules/account/account.service.js';
import { checkAllSources } from '../../modules/discovery/source-health.service.js';
import { runDirectorySweep } from '../../modules/directory/monitor.service.js';
import { reapStuckSubmissions } from '../../modules/removal/removal.service.js';

/**
 * Wires domain processors to the dispatcher. Imported at API boot (so inline mode can
 * run them in-process) AND by the worker entrypoint (so redis workers have them).
 * Kept separate from dispatcher.ts to avoid an import cycle: dispatcher.ts knows
 * nothing about domain code; this module depends on both.
 */
let registered = false;

export function registerJobProcessors(): void {
  if (registered) return;
  registered = true;
  dispatcher.register<DiscoveryJobPayload, ScanSummary>(QUEUE.discovery, runScan);
  dispatcher.register(QUEUE.monitoring, () => sweepDueMonitoring());
  dispatcher.register<ScheduledRunPayload, ScheduledRunResult>(QUEUE.monitoringRun, runScheduledRule);
  dispatcher.register(QUEUE.digest, () => sweepWeeklyDigests());
  dispatcher.register(QUEUE.relist, () => sweepRelistings());
  dispatcher.register(QUEUE.purge, () => purgeExpiredAccounts());
  dispatcher.register(QUEUE.health, () => checkAllSources());
  dispatcher.register(QUEUE.directory, () => runDirectorySweep());
  dispatcher.register(QUEUE.removalReap, () => reapStuckSubmissions());
}

export interface ScheduledSweep {
  queue: QueueName;
  everyMs: number;
}

/**
 * The recurring sweeps, defined ONCE and consumed by both schedulers: the redis
 * worker registers each as a BullMQ repeatable job; in inline mode the API's
 * in-process scheduler ticks each on the same cadence. Every sweep is safe to tick
 * often — each one claims / advances its own state in the database.
 */
export function scheduledSweeps(): ScheduledSweep[] {
  return [
    { queue: QUEUE.monitoring, everyMs: config.jobs.monitoringSweepMs }, // due weekly re-scans
    { queue: QUEUE.digest, everyMs: config.jobs.digestSweepMs }, // weekly digest emails
    { queue: QUEUE.relist, everyMs: config.jobs.relistSweepMs }, // re-listing detector
    { queue: QUEUE.purge, everyMs: config.jobs.purgeSweepMs }, // erasure past grace period
    { queue: QUEUE.health, everyMs: config.jobs.healthSweepMs }, // source-registry health
    { queue: QUEUE.directory, everyMs: config.jobs.directorySweepMs }, // broker opt-out pages
    { queue: QUEUE.removalReap, everyMs: config.jobs.removalReapSweepMs }, // interrupted removal sends
  ];
}
