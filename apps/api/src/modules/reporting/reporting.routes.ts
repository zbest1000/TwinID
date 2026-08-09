import type { FastifyInstance } from 'fastify';
import { ok } from '@twinid/shared';
import { requestContext } from '../../shared/http/request-context.js';
import { requireVerified } from '../../shared/authz/plugin.js';
import * as reportingService from './reporting.service.js';

export async function registerReportingRoutes(app: FastifyInstance): Promise<void> {
  app.get('/reports/weekly', async (req) => {
    const user = requireVerified(req);
    return ok(await reportingService.weeklyReport(user.id), req.id);
  });

  app.post('/reports/weekly/send', async (req) => {
    const user = requireVerified(req);
    const result = await reportingService.sendWeeklyDigest(user.id, requestContext(req));
    return ok(result, req.id);
  });
}
