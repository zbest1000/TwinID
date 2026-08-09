import { FunnelEvent } from '@twinid/shared';
import { notFound } from '../../shared/http/errors.js';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as repo from './billing.repo.js';
import {
  CONCIERGE_PRICE,
  PRICE_MONTHLY,
  getBillingGateway,
  isSimulated,
} from './stripe-gateway.js';

/**
 * Billing (#16). Stripe is stubbed — in stub mode an "upgrade" flips the plan
 * directly so the rest of the funnel works end-to-end. Cancellation is a one-call
 * downgrade with no friction (§14: cancelling must be as easy as signing up — no
 * dark patterns). Plan/concierge are stored on the user's single profile row.
 */

export interface BillingStatus {
  planType: 'free' | 'paid';
  conciergePurchased: boolean;
  priceMonthly: string;
  conciergePrice: string;
  simulated: boolean;
}

async function ownProfile(userId: string) {
  const profile = await repo.getProfile(userId);
  if (!profile) throw notFound('No billing profile yet.');
  return profile;
}

function toStatus(profile: { planType: 'free' | 'paid'; conciergePurchased: boolean }): BillingStatus {
  return {
    planType: profile.planType,
    conciergePurchased: profile.conciergePurchased,
    priceMonthly: PRICE_MONTHLY,
    conciergePrice: CONCIERGE_PRICE,
    simulated: isSimulated(),
  };
}

export async function getStatus(userId: string): Promise<BillingStatus> {
  const profile = await ownProfile(userId);
  return toStatus(profile);
}

export interface CheckoutResult {
  url: string;
  simulated: boolean;
}

export async function startCheckout(userId: string, ctx: ReqCtx): Promise<CheckoutResult> {
  const profile = await ownProfile(userId);
  const gateway = getBillingGateway();

  if (gateway.simulated) {
    // Stub mode: no payment processor wired, so grant Pro directly so the activation
    // funnel and Pro-gated features work in dev/demo.
    const updated = (await repo.setPlan(userId, 'paid')) ?? profile;
    await writeAudit({
      userId,
      actor: 'user',
      action: 'billing.upgrade',
      targetType: 'plan',
      targetId: 'paid',
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
    await emitEvent(FunnelEvent.UPGRADED_TO_PAID, { userId, sessionId: ctx.sessionId }, {
      simulated: true,
    });
    void updated;
    return { url: '/app/billing?success=1', simulated: true };
  }

  // TODO(stripe): real Checkout. When STRIPE_SECRET_KEY is set, create a Stripe
  // Checkout Session via the gateway and redirect the user to gateway-provided URL.
  // The plan must NOT flip to 'paid' here — it flips in handleWebhook on
  // checkout.session.completed so we only grant access after Stripe confirms payment.
  const session = await gateway.createCheckoutSession({
    userId,
    customerId: profile.stripeCustomerId,
  });
  return { url: session.url, simulated: session.simulated };
}

export interface PortalResult {
  url: string;
}

export async function openPortal(userId: string, ctx: ReqCtx): Promise<PortalResult> {
  const profile = await ownProfile(userId);
  const gateway = getBillingGateway();
  const session = await gateway.createPortalSession({
    userId,
    customerId: profile.stripeCustomerId,
  });
  await writeAudit({
    userId,
    actor: 'user',
    action: 'billing.portal.open',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  // Stub: self-service back to the billing page (cancel/manage are first-class buttons).
  return { url: session.url };
}

export async function cancel(userId: string, ctx: ReqCtx): Promise<BillingStatus> {
  await ownProfile(userId);
  // §14: cancelling is a single, no-friction action — downgrade immediately.
  const updated = await repo.setPlan(userId, 'free');
  if (!updated) throw notFound('No billing profile yet.');
  await writeAudit({
    userId,
    actor: 'user',
    action: 'billing.cancel',
    targetType: 'plan',
    targetId: 'free',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await emitEvent('plan_canceled', { userId, sessionId: ctx.sessionId });
  return toStatus(updated);
}

export async function purchaseConcierge(userId: string, ctx: ReqCtx): Promise<BillingStatus> {
  await ownProfile(userId);
  const updated = await repo.setConcierge(userId, true);
  if (!updated) throw notFound('No billing profile yet.');
  await writeAudit({
    userId,
    actor: 'user',
    action: 'billing.concierge',
    targetType: 'concierge',
    targetId: userId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await emitEvent('concierge_purchased', { userId, sessionId: ctx.sessionId });
  return toStatus(updated);
}

/**
 * Webhook receiver. Stub returns {received:true} so Stripe (when wired) gets a 200.
 * TODO(stripe): verify the signature with STRIPE_WEBHOOK_SECRET, then on
 * checkout.session.completed flip the plan to 'paid' and emit UPGRADED_TO_PAID;
 * on customer.subscription.deleted downgrade to 'free'.
 */
export function handleWebhook(payload: unknown): { received: boolean } {
  return getBillingGateway().verifyWebhook(payload);
}

// Guardrail self-check (§3): the only user-facing copy this module produces is the
// concierge label. Keep it removal-guarantee-free at module load so a bad edit fails
// loudly in tests rather than shipping a prohibited promise.
assertNoRemovalGuarantee(
  `TwinID Concierge: a specialist works your removal requests for you. $${CONCIERGE_PRICE} one-time.`,
);
