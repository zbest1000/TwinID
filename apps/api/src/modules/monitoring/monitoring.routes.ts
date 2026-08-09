import type { FastifyInstance } from 'fastify';
import { ok } from '@twinid/shared';
import { requestContext } from '../../shared/http/request-context.js';
import { requireVerified } from '../../shared/authz/plugin.js';
import * as monitoringService from './monitoring.service.js';

export async function registerMonitoringRoutes(app: FastifyInstance): Promise<void> {
  app.get('/monitoring', async (req) => {
    const user = requireVerified(req);
    return ok(await monitoringService.getRule(user.id), req.id);
  });

  // Manual trigger reuses the discovery pipeline — same tight rate limit as scan (§10).
  app.post(
    '/monitoring/run',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const user = requireVerified(req);
      const result = await monitoringService.runMonitoring(user.id, requestContext(req));
      return ok(result, req.id);
    },
  );

  app.get('/alerts', async (req) => {
    const user = requireVerified(req);
    return ok(await monitoringService.listAlerts(user.id), req.id);
  });

  app.post('/alerts/:id/read', async (req) => {
    const user = requireVerified(req);
    const { id } = req.params as { id: string };
    return ok(await monitoringService.markRead(user.id, id, requestContext(req)), req.id);
  });
}
