import type { FastifyInstance } from 'fastify';
import { ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { requestContext } from '../../shared/http/request-context.js';
import { requireVerified } from '../../shared/authz/plugin.js';
import * as consentService from './consent.service.js';
import { updateConsentSchema } from './consent.schemas.js';

export async function registerConsentRoutes(app: FastifyInstance): Promise<void> {
  app.get('/consent', async (req) => {
    const user = requireVerified(req);
    return ok(await consentService.getConsent(user.id), req.id);
  });

  app.patch('/consent', async (req) => {
    const user = requireVerified(req);
    const input = parse(updateConsentSchema, req.body);
    const result = await consentService.updateConsent(user.id, input, requestContext(req));
    return ok(result, req.id);
  });
}
