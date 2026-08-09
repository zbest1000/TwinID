import 'dotenv/config';
import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import cookie from '@fastify/cookie';
import { randomUUID } from 'node:crypto';
import { fail } from '@twinid/shared';
import { config } from './config.js';
import { GuardrailViolation } from './shared/guardrails.js';
import { AppError } from './shared/http/errors.js';
import { authPlugin } from './shared/authz/plugin.js';
import { registerAuthRoutes } from './modules/auth/auth.routes.js';
import { registerIdentityRoutes } from './modules/identity/identity.routes.js';
import { registerConsentRoutes } from './modules/consent/consent.routes.js';
import { registerDiscoveryRoutes } from './modules/discovery/discovery.routes.js';
import { registerActionRoutes } from './modules/actions/actions.routes.js';
import { registerAccountRoutes } from './modules/account/account.routes.js';
import { registerMonitoringRoutes } from './modules/monitoring/monitoring.routes.js';
import { registerReportingRoutes } from './modules/reporting/reporting.routes.js';
import { registerBillingRoutes } from './modules/billing/billing.routes.js';
import { registerAdminRoutes } from './modules/admin/admin.routes.js';
import { registerLabelingRoutes } from './modules/labeling/labeling.routes.js';
import { registerOsintRoutes } from './modules/osint/osint.routes.js';
import { registerRemovalRoutes } from './modules/removal/removal.routes.js';

/**
 * API entrypoint. Security middleware is wired here so every route inherits it (§12).
 * Domain modules register their routes under src/modules/<name>/*.routes.ts.
 */
export async function buildServer() {
  const app = Fastify({
    logger: { level: config.isProd ? 'info' : 'debug' },
    genReqId: () => randomUUID(),
    trustProxy: true, // accurate req.ip behind a load balancer (for audit logs)
  });

  await app.register(helmet);
  // The web client sends cookies cross-origin (port 3000 → 4000); allow credentials
  // for the configured web origin only.
  await app.register(cors, { origin: config.webBaseUrl, credentials: true });
  await app.register(cookie, { secret: process.env.SESSION_SECRET ?? 'dev-only-secret' });
  // Aggressive default rate limit; discovery/export routes tighten this further.
  await app.register(rateLimit, { max: 100, timeWindow: '1 minute' });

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
    // Fastify's own validation / rate-limit errors carry a statusCode.
    const statusCode = (err as { statusCode?: number }).statusCode;
    if (statusCode && statusCode < 500) {
      reply
        .code(statusCode)
        .send(fail({ code: 'request_error', message: err.message }, req.id));
      return;
    }
    req.log.error(err);
    reply.code(500).send(fail({ code: 'internal_error', message: 'Internal error' }, req.id));
  });

  app.get('/health', async () => ({ status: 'ok' }));

  await registerAuthRoutes(app);
  await registerIdentityRoutes(app);
  await registerConsentRoutes(app);
  await registerDiscoveryRoutes(app);
  await registerActionRoutes(app);
  await registerAccountRoutes(app);
  await registerMonitoringRoutes(app);
  await registerReportingRoutes(app);
  await registerBillingRoutes(app);
  await registerAdminRoutes(app);
  await registerLabelingRoutes(app);
  await registerOsintRoutes(app);
  await registerRemovalRoutes(app);

  return app;
}

async function main() {
  const app = await buildServer();
  await app.listen({ port: config.port, host: '0.0.0.0' });
}

// Only run when executed directly.
if (process.argv[1] && process.argv[1].endsWith('main.ts')) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
