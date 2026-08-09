import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok } from '@twinid/shared';
import { config } from '../../config.js';
import { parse } from '../../shared/http/validation.js';
import { requestContext } from '../../shared/http/request-context.js';
import { requireVerified } from '../../shared/authz/plugin.js';
import { unauthorized } from '../../shared/http/errors.js';
import * as removalService from './removal.service.js';

const authorizeSchema = z.object({
  authorizedName: z.string().min(1).max(200),
  ccClient: z.boolean().default(false),
});
const submitSchema = z.object({ actionId: z.string().uuid() });
const inboundSchema = z.object({
  to: z.string().min(3),
  from: z.string().optional(),
  subject: z.string().optional(),
  text: z.string().optional(),
  externalId: z.string().optional(),
});

export async function registerRemovalRoutes(app: FastifyInstance): Promise<void> {
  app.get('/removal/authorization', async (req) => {
    const user = requireVerified(req);
    return ok(await removalService.getAuthorization(user.id), req.id);
  });

  app.post('/removal/authorization', async (req) => {
    const user = requireVerified(req);
    const input = parse(authorizeSchema, req.body);
    return ok(await removalService.authorize(user.id, input, requestContext(req)), req.id);
  });

  app.delete('/removal/authorization', async (req) => {
    const user = requireVerified(req);
    return ok(await removalService.revoke(user.id, requestContext(req)), req.id);
  });

  // Submit the (already approved) removal request on the user's behalf.
  app.post('/removal/submit', async (req) => {
    const user = requireVerified(req);
    const { actionId } = parse(submitSchema, req.body);
    return ok(await removalService.submitOnBehalf(user.id, actionId, requestContext(req)), req.id);
  });

  app.get('/removal/thread', async (req) => {
    const user = requireVerified(req);
    const { actionId } = parse(z.object({ actionId: z.string().uuid() }), req.query);
    return ok(await removalService.getThread(user.id, actionId), req.id);
  });

  // Inbound broker responses from the email provider (machine-to-machine).
  // Authenticated by a shared secret header (constant-time compare), NOT a user session.
  // Tighter rate limit than the global default — it's public and writes per call.
  app.post(
    '/webhooks/email/inbound',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req) => {
      if (!secretMatches(req.headers['x-webhook-secret'])) throw unauthorized('Bad webhook secret.');
      const payload = parse(inboundSchema, req.body);
      return ok(await removalService.handleInbound(payload), req.id);
    },
  );
}

/** Constant-time comparison of the webhook secret header. */
function secretMatches(provided: string | string[] | undefined): boolean {
  const actual = Array.isArray(provided) ? provided[0] : provided;
  const expected = config.removal.inboundSecret;
  if (!actual || actual.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}
