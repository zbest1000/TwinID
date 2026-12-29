import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { badRequest } from '../../shared/http/errors.js';
import { requestContext } from '../../shared/http/request-context.js';
import { sendAttachment } from '../../shared/http/attachment.js';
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
const idParamSchema = z.object({ id: z.string().uuid() });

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

  // Plan for the assisted opt-out helper. Holds the owner's own details; never cached.
  app.get('/actions/assist-plan', async (req, reply) => {
    const user = requireVerified(req);
    reply.header('cache-control', 'no-store');
    return ok(await actionsService.assistPlan(user.id), req.id);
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

  // Download one stored evidence file (owner only). Always an attachment: the API
  // origin never renders user-supplied or third-party bytes.
  app.get('/evidence/:id/file', async (req, reply) => {
    const user = requireVerified(req);
    const { id } = parse(idParamSchema, req.params);
    const file = await actionsService.evidenceFile(user.id, id, requestContext(req));
    return sendAttachment(reply, file);
  });

  app.post('/actions/:id/evidence', async (req) => {
    const user = requireVerified(req);
    const { id } = req.params as { id: string };
    const input = parse(evidenceSchema, req.body);
    return ok(await actionsService.addAfterEvidence(user.id, id, input, requestContext(req)), req.id);
  });

  // Upload a real binary evidence file (image/PDF) → object storage (§2.1 #11).
  app.post(
    '/actions/:id/evidence/upload',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const user = requireVerified(req);
      const { id } = req.params as { id: string };
      const data = await req.file();
      if (!data) throw badRequest('No file uploaded.');
      const buffer = await data.toBuffer();
      const description =
        typeof data.fields?.description === 'object' && data.fields.description && 'value' in data.fields.description
          ? String((data.fields.description as { value: unknown }).value ?? '')
          : '';
      return ok(
        await actionsService.uploadAfterEvidence(
          user.id,
          id,
          { buffer, filename: data.filename, contentType: data.mimetype },
          description,
          requestContext(req),
        ),
        req.id,
      );
    },
  );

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
