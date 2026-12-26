import 'dotenv/config';
import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { db } from '@twinid/db';
import { fail } from '@twinid/shared';
import { config } from './config.js';
import { GuardrailViolation } from './shared/guardrails.js';
import { AppError } from './shared/http/errors.js';
import { authPlugin } from './shared/authz/plugin.js';
import { dispatcher } from './shared/jobs/dispatcher.js';
import { registerJobProcessors, scheduledSweeps } from './shared/jobs/processors.js';
import { startInlineScheduler, type InlineScheduler } from './shared/jobs/inline-scheduler.js';
import { registerAuthRoutes } from './modules/auth/auth.routes.js';
import { registerIdentityRoutes } from './modules/identity/identity.routes.js';
import { registerConsentRoutes } from './modules/consent/consent.routes.js';
import { registerDiscoveryRoutes } from './modules/discovery/discovery.routes.js';
import { reapStaleJobs } from './modules/discovery/discovery.service.js';
import { registerPwnedRoutes } from './modules/pwned/pwned.routes.js';
import { registerActionRoutes } from './modules/actions/actions.routes.js';
import { registerAccountRoutes } from './modules/account/account.routes.js';
import { registerMonitoringRoutes } from './modules/monitoring/monitoring.routes.js';
import { registerReportingRoutes } from './modules/reporting/reporting.routes.js';
import { registerBillingRoutes } from './modules/billing/billing.routes.js';
import { registerAdminRoutes } from './modules/admin/admin.routes.js';
import { registerLabelingRoutes } from './modules/labeling/labeling.routes.js';
import { registerOsintRoutes } from './modules/osint/osint.routes.js';
import { registerRemovalRoutes } from './modules/removal/removal.routes.js';
import { registerAnalyticsRoutes } from './modules/analytics/analytics.routes.js';
import { registerGuidanceRoutes } from './modules/guidance/guidance.routes.js';
import { registerDirectoryRoutes } from './modules/directory/directory.routes.js';
import { registerFeatureRoutes } from './modules/features/features.routes.js';

/**
 * API entrypoint. Security middleware is wired here so every route inherits it (§12).
 * Domain modules register their routes under src/modules/<name>/*.routes.ts.
 */
export async function buildServer() {
  const app = Fastify({
    // JSON bodies here are small (the largest is a profile import), so a tight cap
    // limits the parse/validation work and memory any one request can cost. File
    // uploads go through multipart, which has its own 8 MB limit.
    bodyLimit: 128 * 1024,
    logger: {
      level: config.isProd ? 'info' : 'debug',
      // Never let secrets reach the logs (audit F50).
      redact: {
        paths: [
          'req.headers.cookie',
          'req.headers.authorization',
          'req.headers["hibp-api-key"]',
          'res.headers["set-cookie"]',
        ],
        remove: true,
      },
    },
    genReqId: () => randomUUID(),
    // Trust only the configured number of proxy hops so req.ip (and thus every
    // IP-keyed rate limit) can't be spoofed via X-Forwarded-For (audit F16).
    trustProxy: config.trustProxy,
  });

  await app.register(helmet);
  // The web client sends cookies cross-origin (port 3000 → 4000); allow credentials
  // for the configured web origin only.
  await app.register(cors, {
    origin: config.webBaseUrl,
    credentials: true,
    // Explicitly allow every method the web client uses. The consent toggle is a PATCH and
    // the default preflight response omitted it, so the browser blocked it cross-origin.
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    // Lets the web read the findings total for paging.
    exposedHeaders: ['x-total-count'],
  });
  await app.register(cookie, { secret: config.sessionSecret });
  // Aggressive default rate limit; discovery/export routes tighten this further.
  // Global per-IP ceiling. A single dashboard load makes several calls and a running scan
  // polls every ~1.5s, so 100/min locked real users out; auth routes keep their own tight
  // per-route limits. Health probes are exempt so a busy client cannot fail readiness.
  await app.register(rateLimit, {
    max: Number(process.env.RATE_LIMIT_MAX) || (config.isProd ? 300 : 2000),
    timeWindow: '1 minute',
    allowList: (req) => req.url === '/health' || req.url === '/ready',
  });
  // Résumé/evidence file uploads (multipart); 8 MB cap matches the service checks.
  await app.register(multipart, { limits: { fileSize: 8 * 1024 * 1024, files: 1 } });

  // Register background-job processors so inline mode (dev/CI/tests) can run scans
  // and monitoring in-process; the separate worker registers them too for redis mode.
  registerJobProcessors();

  // Hydrate request.authUser from the session cookie for every route. Called
  // directly (not via register) so the decorator + onRequest hook live in the ROOT
  // context and apply to routes registered below — register() would encapsulate them.
  await authPlugin(app);

  // Central error handler → standard envelope (§10).
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof GuardrailViolation) {
      reply.code(422).send(fail({ code: err.code, message: err.message }, req.id));
      return;
    }
    if (err instanceof AppError) {
      reply
        .code(err.statusCode)
        .send(fail({ code: err.code, message: err.message, details: err.details }, req.id));
      return;
    }
    // Fastify's own validation / rate-limit errors carry a statusCode. Fastify 5 types
    // the error-handler error as `unknown`, so read fields off a narrow cast.
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode && e.statusCode < 500) {
      // Log client errors at warn so 4xx (auth failures, validation, rate limits)
      // are diagnosable and correlate by request id (audit F50).
      req.log.warn({ err, statusCode: e.statusCode, reqId: req.id }, 'request rejected');
      reply
        .code(e.statusCode)
        .send(fail({ code: 'request_error', message: e.message ?? 'Request error' }, req.id));
      return;
    }
    req.log.error(err);
    reply.code(500).send(fail({ code: 'internal_error', message: 'Internal error' }, req.id));
  });

  // Liveness: process is up. Cheap, never touches the DB (audit F49).
  app.get('/health', async () => ({ status: 'ok' }));

  // Readiness: can we actually serve traffic? Probe the database.
  app.get('/ready', async (_req, reply) => {
    try {
      await db.execute(sql`SELECT 1`);
      return { status: 'ready' };
    } catch (err) {
      app.log.error(err, 'readiness probe failed');
      reply.code(503);
      return { status: 'unavailable' };
    }
  });

  await registerAuthRoutes(app);
  await registerIdentityRoutes(app);
  await registerConsentRoutes(app);
  await registerDiscoveryRoutes(app);
  await registerPwnedRoutes(app);
  await registerActionRoutes(app);
  await registerAccountRoutes(app);
  await registerMonitoringRoutes(app);
  await registerReportingRoutes(app);
  await registerBillingRoutes(app);
  await registerAdminRoutes(app);
  await registerLabelingRoutes(app);
  await registerOsintRoutes(app);
  await registerRemovalRoutes(app);
  await registerAnalyticsRoutes(app);
  await registerGuidanceRoutes(app);
  await registerDirectoryRoutes(app);
  await registerFeatureRoutes(app);

  return app;
}

/**
 * Inline mode has no worker process, so the API itself ticks the recurring sweeps
 * (monitoring, weekly digest, re-listing, purge, source health). Started only from
 * the real entrypoint — never from buildServer(), so tests/smoke stay timer-free.
 * In redis mode the worker owns scheduling and this returns null.
 */
function startSchedulerIfInline(logger: {
  info: (o: unknown, m?: string) => void;
  error: (o: unknown, m?: string) => void;
}): InlineScheduler | null {
  if (config.jobs.mode !== 'inline' || !config.jobs.inlineScheduler) return null;
  const sweeps = scheduledSweeps();
  return startInlineScheduler({
    sweeps: sweeps.map((s) => ({ name: s.queue, everyMs: s.everyMs })),
    run: (name) => {
      const sweep = sweeps.find((s) => s.queue === name);
      if (!sweep) throw new Error(`Unknown scheduled sweep "${name}"`);
      return dispatcher.dispatch(sweep.queue, {});
    },
    logger,
  });
}

async function main() {
  const app = await buildServer();
  let scheduler: InlineScheduler | null = null;

  // Graceful shutdown: stop accepting new connections and drain in-flight
  // requests before the process exits, so a rolling deploy / SIGTERM doesn't
  // sever active requests (audit F49).
  let shuttingDown = false;
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      if (shuttingDown) return;
      shuttingDown = true;
      app.log.info({ signal }, 'shutting down');
      // Stop scheduling first (no new sweeps; brief wait for one in flight), then drain HTTP.
      Promise.resolve(scheduler?.stop())
        .then(() => app.close())
        .then(() => process.exit(0))
        .catch((err) => {
          app.log.error(err, 'error during shutdown');
          process.exit(1);
        });
    });
  }

  // Scans left `running` by a crashed process would otherwise block new scans.
  await reapStaleJobs({ olderThanMs: config.jobs.mode === 'inline' ? 0 : undefined }).catch((err) =>
    app.log.error(err, 'stale job reap failed'),
  );
  await app.listen({ port: config.port, host: '0.0.0.0' });
  scheduler = startSchedulerIfInline({
    info: (o, m) => app.log.info(o, m),
    error: (o, m) => app.log.error(o, m),
  });
}

// Run only when this file is the process entrypoint. Compare resolved URLs so it
// works for both `tsx src/main.ts` (dev) and `node dist/main.js` (prod) — the old
// `endsWith('main.ts')` guard silently no-op'd the compiled server (audit F20).
const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
