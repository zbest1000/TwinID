import type { FastifyInstance } from 'fastify';
import { ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { requestContext } from '../../shared/http/request-context.js';
import { requireRole } from '../../shared/authz/plugin.js';
import * as labelingService from './labeling.service.js';
import { labelFindingSchema } from './labeling.schemas.js';

/**
 * Internal labeling tool + eval harness (§9). Staff-only: admins and support agents.
 */
export async function registerLabelingRoutes(app: FastifyInstance): Promise<void> {
  app.get('/labeling/queue', async (req) => {
    requireRole(req, 'admin', 'support_agent');
    return ok(await labelingService.queue(), req.id);
  });

  app.post('/labeling/:findingId/label', async (req) => {
    const user = requireRole(req, 'admin', 'support_agent');
    const { findingId } = req.params as { findingId: string };
    const input = parse(labelFindingSchema, req.body);
    const result = await labelingService.label(user.id, findingId, input, requestContext(req));
    return ok(result, req.id);
  });

  app.get('/labeling/metrics', async (req) => {
    requireRole(req, 'admin', 'support_agent');
    return ok(await labelingService.metrics(), req.id);
  });
}
