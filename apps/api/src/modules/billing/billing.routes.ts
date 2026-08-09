import type { FastifyInstance } from 'fastify';
import { ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { requestContext } from '../../shared/http/request-context.js';
import { requireVerified } from '../../shared/authz/plugin.js';
import * as billingService from './billing.service.js';
import { startCheckoutSchema } from './billing.schemas.js';

export async function registerBillingRoutes(app: FastifyInstance): Promise<void> {
  app.get('/billing', async (req) => {
    const user = requireVerified(req);
    return ok(await billingService.getStatus(user.id), req.id);
  });

  app.post('/billing/checkout', async (req) => {
    const user = requireVerified(req);
    parse(startCheckoutSchema, req.body ?? {});
    const result = await billingService.startCheckout(user.id, requestContext(req));
    return ok(result, req.id);
  });

  app.post('/billing/portal', async (req) => {
    const user = requireVerified(req);
    return ok(await billingService.openPortal(user.id, requestContext(req)), req.id);
  });

  app.post('/billing/cancel', async (req) => {
    const user = requireVerified(req);
    return ok(await billingService.cancel(user.id, requestContext(req)), req.id);
  });

  app.post('/billing/concierge', async (req) => {
    const user = requireVerified(req);
    return ok(await billingService.purchaseConcierge(user.id, requestContext(req)), req.id);
  });

  // Public: Stripe (when wired) posts here unauthenticated; signature verification
  // happens inside the gateway. Stub returns {received:true}.
  app.post('/billing/webhook', async (req) => {
    return ok(billingService.handleWebhook(req.body), req.id);
  });
}
