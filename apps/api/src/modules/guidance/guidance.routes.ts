import type { FastifyInstance } from 'fastify';
import { ok } from '@twinid/shared';
import { requestContext } from '../../shared/http/request-context.js';
import { requireVerified } from '../../shared/authz/plugin.js';
import * as guidanceService from './guidance.service.js';

/**
 * Guidance content (government ID, tax identity, property and business records) and
 * per-user step completion. The content itself is static; completion is per identity
 * and audit-logged.
 */
export async function registerGuidanceRoutes(app: FastifyInstance): Promise<void> {
  app.get('/guidance', async (req) => {
    requireVerified(req);
    return ok(guidanceService.listTopics(), req.id);
  });

  app.get('/guidance/:topic', async (req) => {
    const user = requireVerified(req);
    const { topic } = req.params as { topic: string };
    return ok(await guidanceService.view(user.id, topic), req.id);
  });

  app.post('/guidance/:topic/steps/:stepId/complete', async (req) => {
    const user = requireVerified(req);
    const { topic, stepId } = req.params as { topic: string; stepId: string };
    return ok(await guidanceService.setStep(user.id, topic, stepId, true, requestContext(req)), req.id);
  });

  app.delete('/guidance/:topic/steps/:stepId/complete', async (req) => {
    const user = requireVerified(req);
    const { topic, stepId } = req.params as { topic: string; stepId: string };
    return ok(await guidanceService.setStep(user.id, topic, stepId, false, requestContext(req)), req.id);
  });
}
