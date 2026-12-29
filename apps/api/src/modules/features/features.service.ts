import { config } from '../../config.js';
import { assertFeature, deriveFeatures, type FeatureKey, type Features } from '../../shared/features.js';
import { getBillingGateway } from '../billing/stripe-gateway.js';

/**
 * What THIS deployment can really do, derived from config (see shared/features.ts for
 * the rules). Recomputed per call: it is cheap and stays correct if a test swaps env.
 */
export function currentFeatures(): Features {
  return deriveFeatures({
    isProd: config.isProd,
    simulateProduction: config.features.simulateProduction,
    providers: {
      search: config.providers.search,
      breach: config.providers.breach,
      account: config.providers.account,
      screenshot: config.providers.screenshot,
    },
    agentSubmissionEnabled: config.removal.agentSubmissionEnabled,
    agentSubmissionExplicitOptIn: config.removal.agentSubmissionExplicitOptIn,
    paymentGatewayLive: !getBillingGateway().simulated,
    allowedSignupCountries: config.allowedSignupCountries,
  });
}

/** Server-side enforcement: 503 feature_unavailable unless this deployment has `key`. */
export function requireFeature(key: FeatureKey): void {
  assertFeature(currentFeatures(), key);
}
