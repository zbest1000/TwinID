import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import pino from 'pino';
import { config } from './config.js';
import { dispatcher } from './shared/jobs/dispatcher.js';
import { registerJobProcessors, scheduledSweeps } from './shared/jobs/processors.js';

/**
 * Background worker entrypoint (§11, audit F02/F04). Run as a separate process:
 *   JOBS_MODE=redis pnpm --filter @twinid/api worker
 *
 * Consumes every queue and registers the repeatable scheduled sweeps (monitoring,
 * weekly digest, re-listing detector, account purge, source health, stuck removal-submission
 * reaper — the list lives in processors.scheduledSweeps). In inline mode there is nothing
 * to do: the API runs jobs in-process and ticks the same sweeps from its own scheduler
 * (shared/jobs/inline-scheduler.ts), so the worker exits.
 */
const logger = pino({ level: config.isProd ? 'info' : 'debug' });

async function main(): Promise<void> {
  if (config.jobs.mode !== 'redis') {
    logger.warn('JOBS_MODE is not "redis" — jobs run inline in the API process. Worker has nothing to do; exiting.');
    return;
  }

  registerJobProcessors();
  dispatcher.startWorkers(logger);

  // Repeatable scheduled sweeps. Each is idempotent (it claims / advances its own
  // state in the database), so a frequent tick is safe.
  const sweeps = scheduledSweeps();
  for (const sweep of sweeps) {
    await dispatcher.schedule(sweep.queue, {}, sweep.everyMs);
  }

  logger.info({ mode: config.jobs.mode, sweeps }, 'worker started');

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
