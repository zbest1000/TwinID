import type { FastifyInstance } from 'fastify';
import { ok } from '@twinid/shared';
import { requestContext } from '../../shared/http/request-context.js';
import { requireVerified } from '../../shared/authz/plugin.js';
import * as accountService from './account.service.js';

export async function registerAccountRoutes(app: FastifyInstance): Promise<void> {
  // Export is sensitive + potentially large → tighter rate limit (§10).
  app.get('/account/export', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const user = requireVerified(req);
    return ok(await accountService.exportData(user.id, requestContext(req)), req.id);
  });
}
