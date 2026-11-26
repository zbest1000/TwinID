/**
 * Billing gateway (#16, §4: "wrap every external dependency behind an internal
 * interface"). MVP ships a stub — there is NO `stripe` npm package installed and
 * we do not call out anywhere. When STRIPE_SECRET_KEY is present a real Stripe
 * adapter can be dropped in here without touching billing.service.ts.
 *
 * STRIPE_* env vars are read directly from process.env (config.ts is owned by the
 * orchestrator and must not be edited).
 */

export interface CheckoutSession {
  url: string;
  /** True when no real payment occurred (stub mode upgraded the plan directly). */
  simulated: boolean;
}

export interface PortalSession {
  url: string;
  simulated: boolean;
}

export interface BillingGateway {
  readonly simulated: boolean;
  createCheckoutSession(input: { userId: string; customerId: string | null }): Promise<CheckoutSession>;
  createPortalSession(input: { userId: string; customerId: string | null }): Promise<PortalSession>;
  verifyWebhook(payload: unknown): { received: boolean };
}

/** Pricing lives here so copy and the gateway agree on a single source of truth. */
export const PRICE_MONTHLY = '14.99';
export const CONCIERGE_PRICE = '199';

/**
 * Stub gateway. No network, no SDK. Returns local app URLs so the UI can complete
 * the flow without leaving TwinID.
 */
class StubBillingGateway implements BillingGateway {
  readonly simulated = true;

  async createCheckoutSession(): Promise<CheckoutSession> {
    return { url: '/app/billing?success=1', simulated: true };
  }

  async createPortalSession(): Promise<PortalSession> {
    return { url: '/app/billing', simulated: true };
  }

  verifyWebhook(): { received: boolean } {
    return { received: true };
  }
}

let gateway: BillingGateway | undefined;

export function getBillingGateway(): BillingGateway {
  if (!gateway) {
    if (process.env.STRIPE_SECRET_KEY) {
      // TODO(stripe): construct the real Stripe-backed gateway here once the
      // `stripe` package is available. It must implement BillingGateway with
      // `simulated = false`, create real Checkout/Portal sessions, and verify the
      // webhook signature with STRIPE_WEBHOOK_SECRET. Until then we fall through
      // to the stub so a half-configured key never half-charges anyone.
      gateway = new StubBillingGateway();
    } else {
      gateway = new StubBillingGateway();
    }
  }
  return gateway;
}

/**
 * Whether billing is simulated (stub gateway, nothing charged). Follows the GATEWAY, not
 * the mere presence of STRIPE_SECRET_KEY: a key with no adapter still runs the stub, and
 * reporting `simulated: false` then would tell the UI a real payment page exists.
 */
export function isSimulated(): boolean {
  return getBillingGateway().simulated;
}
