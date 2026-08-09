import { dispatcher, QUEUE } from './dispatcher.js';
import { runScan, type DiscoveryJobPayload, type ScanSummary } from '../../modules/discovery/discovery.service.js';
import { sweepDueMonitoring } from '../../modules/monitoring/monitoring.service.js';
import { purgeExpiredAccounts } from '../../modules/account/account.service.js';
import { checkAllSources } from '../../modules/discovery/source-health.service.js';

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
  dispatcher.register(QUEUE.purge, () => purgeExpiredAccounts());
  dispatcher.register(QUEUE.health, () => checkAllSources());
}
