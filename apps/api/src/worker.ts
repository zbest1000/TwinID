import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import pino from 'pino';
import { config } from './config.js';
import { dispatcher, QUEUE } from './shared/jobs/dispatcher.js';
import { registerJobProcessors } from './shared/jobs/processors.js';

/**
 * Background worker entrypoint (§11, audit F02/F04). Run as a separate process:
 *   JOBS_MODE=redis pnpm --filter @twinid/api worker
 *
 * Consumes the discovery/monitoring queues and registers the repeatable scheduled
 * sweeps (weekly monitoring, and — when wired — the account-purge sweep). In inline
 * mode there is nothing to do: the API runs jobs in-process, so the worker exits.
 */
const logger = pino({ level: config.isProd ? 'info' : 'debug' });

async function main(): Promise<void> {
  if (config.jobs.mode !== 'redis') {
    logger.warn('JOBS_MODE is not "redis" — jobs run inline in the API process. Worker has nothing to do; exiting.');
    return;
  }

  registerJobProcessors();
  dispatcher.startWorkers(logger);

  // Repeatable scheduled sweeps. Both are idempotent (each advances its own state),
  // so a frequent tick is safe. Monitoring: due weekly rescans. Purge: hard-delete
  // accounts past their deletion grace period (GDPR/CCPA erasure).
  await dispatcher.schedule(QUEUE.monitoring, {}, config.jobs.monitoringSweepMs);
  await dispatcher.schedule(QUEUE.purge, {}, config.jobs.purgeSweepMs);
  await dispatcher.schedule(QUEUE.health, {}, config.jobs.healthSweepMs);

  logger.info(
    { mode: config.jobs.mode, monitoringSweepMs: config.jobs.monitoringSweepMs },
    'worker started',
  );

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      logger.info({ signal }, 'worker shutting down');
      dispatcher
        .close()
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
    });
  }
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
