import type { FastifyInstance } from 'fastify';
import { ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { requestContext } from '../../shared/http/request-context.js';
import { requireVerified } from '../../shared/authz/plugin.js';
import * as billingService from './billing.service.js';
import { startCheckoutSchema } from './billing.schemas.js';
import { requireFeature } from '../features/features.service.js';

export async function registerBillingRoutes(app: FastifyInstance): Promise<void> {
  app.get('/billing', async (req) => {
    const user = requireVerified(req);
    return ok(await billingService.getStatus(user.id), req.id);
  });

  // Paid plans need a real payment gateway. Without one (production today: billing is a
  // stub with no Stripe adapter) checkout, concierge and portal refuse with 503
  // feature_unavailable BEFORE anything else, so a plan can never change without payment.
  // Outside production the stub stays usable for the demo (GET /features reports testMode).
  app.post('/billing/checkout', async (req) => {
    requireFeature('paidPlans');
    const user = requireVerified(req);
    parse(startCheckoutSchema, req.body ?? {});
    const result = await billingService.startCheckout(user.id, requestContext(req));
    return ok(result, req.id);
  });

  app.post('/billing/portal', async (req) => {
    requireFeature('paidPlans');
    const user = requireVerified(req);
    return ok(await billingService.openPortal(user.id, requestContext(req)), req.id);
  });

  app.post('/billing/cancel', async (req) => {
    const user = requireVerified(req);
    return ok(await billingService.cancel(user.id, requestContext(req)), req.id);
  });

  app.post('/billing/concierge', async (req) => {
    requireFeature('paidPlans');
    const user = requireVerified(req);
    return ok(await billingService.purchaseConcierge(user.id, requestContext(req)), req.id);
  });

  // Public: Stripe (when wired) posts here unauthenticated; signature verification
  // happens inside the gateway. Stub returns {received:true} outside production; with no
  // real gateway in production it does nothing at all and answers 503.
  app.post('/billing/webhook', async (req) => {
    requireFeature('paidPlans');
    return ok(billingService.handleWebhook(req.body), req.id);
  });
}
