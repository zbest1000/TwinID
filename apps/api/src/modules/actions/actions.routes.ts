import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { requestContext } from '../../shared/http/request-context.js';
import { requireVerified } from '../../shared/authz/plugin.js';
import * as actionsService from './actions.service.js';
import * as verificationService from '../verification/verification.service.js';

const createActionSchema = z.object({
  findingId: z.string().uuid(),
  actionType: z.enum(['keep', 'monitor', 'make_private', 'request_removal']),
});
const completeStepSchema = z.object({ stepId: z.string().uuid() });
const evidenceSchema = z.object({
  description: z.string().min(1).max(2000),
  url: z.string().url().max(2000).optional(),
});
const verifyStartSchema = z.object({ findingId: z.string().uuid() });

export async function registerActionRoutes(app: FastifyInstance): Promise<void> {
  app.post('/actions', async (req, reply) => {
    const user = requireVerified(req);
    const { findingId, actionType } = parse(createActionSchema, req.body);
    const result = await actionsService.createAction(user.id, findingId, actionType, requestContext(req));
    reply.code(201);
    return ok(result, req.id);
  });

  app.get('/actions', async (req) => {
    const user = requireVerified(req);
    return ok(await actionsService.listActions(user.id), req.id);
  });

  app.get('/actions/:id', async (req) => {
    const user = requireVerified(req);
    const { id } = req.params as { id: string };
    return ok(await actionsService.detail(user.id, id), req.id);
  });

  app.post('/actions/:id/approve', async (req) => {
    const user = requireVerified(req);
    const { id } = req.params as { id: string };
    return ok(await actionsService.approve(user.id, id, requestContext(req)), req.id);
  });

  app.post('/actions/:id/complete-step', async (req) => {
    const user = requireVerified(req);
    const { id } = req.params as { id: string };
    const { stepId } = parse(completeStepSchema, req.body);
    return ok(await actionsService.completeStep(user.id, id, stepId, requestContext(req)), req.id);
  });

  app.post('/actions/:id/evidence', async (req) => {
    const user = requireVerified(req);
    const { id } = req.params as { id: string };
    const input = parse(evidenceSchema, req.body);
    return ok(await actionsService.addAfterEvidence(user.id, id, input, requestContext(req)), req.id);
  });

  // ── Verification ───────────────────────────────────────────────────────────
  app.post('/verification/start', async (req) => {
    const user = requireVerified(req);
    const { findingId } = parse(verifyStartSchema, req.body);
    return ok(await verificationService.start(user.id, findingId, requestContext(req)), req.id);
  });

  app.post('/verification/retry', async (req) => {
    const user = requireVerified(req);
    const { findingId } = parse(verifyStartSchema, req.body);
    return ok(await verificationService.start(user.id, findingId, requestContext(req)), req.id);
  });
}
