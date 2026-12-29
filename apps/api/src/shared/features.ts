/**
 * Deployment capability flags (GET /features) and the server-side guard that enforces
 * them. "Launch with what is genuinely ready": anything this deployment cannot really
 * do is reported as unavailable, the web shows it as "Coming soon", and the endpoint
 * itself refuses with 503 `feature_unavailable` instead of failing obscurely or, worse,
 * pretending (e.g. upgrading a plan with no payment).
 *
 * `deriveFeatures` is PURE (no config import) so it is unit-testable with a config-like
 * object; `currentFeatures()` feeds it the real config.
 */
import { AppError } from './http/errors.js';

export interface Features {
  billing: {
    /** Paid plans can be offered: a real payment gateway is configured (or the stub, outside production). */
    paidPlans: boolean;
    /** Paid plans run on the stub gateway: nothing is charged (never true in production). */
    testMode: boolean;
  };
  /** TwinID may send approved removal requests as the user's authorized agent. */
  agentSubmission: boolean;
  /** "Which services is my email registered on?" (account discovery provider). */
  accountLookup: boolean;
  /** Phone-number lookup across brokers (runs on the search provider). */
  phoneLookup: boolean;
  /** Breach-record checks (breach provider). */
  breachLookup: boolean;
  /** Web / broker searches (search provider). */
  liveSearch: boolean;
  /** Before/after page captures kept as evidence (screenshot provider). */
  evidenceCapture: boolean;
  /** SSN exposure matching: not built. Always false. */
  ssnMatching: false;
  /** Phone numbers outside the US/NANP: not supported. Always false. */
  internationalNumbers: false;
  /** Countries where sign-up is open. */
  regions: string[];
  /** True when results come from example (mock) data providers: dev/demo only. */
  demoData: boolean;
}

export interface FeatureConfigInput {
  /** NODE_ENV=production. */
  isProd: boolean;
  /**
   * Dev-only override (FEATURES_SIMULATE_PRODUCTION=true): report the answer production
   * would give for this configuration. It only ever turns flags OFF, never on.
   */
  simulateProduction?: boolean;
  providers: { search: string; breach: string; account: string; screenshot: string };
  /** config.removal.agentSubmissionEnabled (default on outside production). */
  agentSubmissionEnabled: boolean;
  /** REMOVAL_AGENT_SUBMISSION_ENABLED was explicitly 'true' (production's only way to turn it on). */
  agentSubmissionExplicitOptIn: boolean;
  /** A real (non-stub) payment gateway is wired. False today: there is no Stripe adapter. */
  paymentGatewayLive: boolean;
  allowedSignupCountries: readonly string[];
}

/** Provider names that mean "this capability does nothing" (honest no-op adapters). */
const OFF = new Set(['none']);

export function deriveFeatures(input: FeatureConfigInput): Features {
  const productionLike = input.isProd || Boolean(input.simulateProduction);
  // Real adapter → available. Mock → available only outside production (the demo works,
  // flagged demoData). 'none' → off everywhere.
  const available = (name: string) => {
    if (OFF.has(name)) return false;
    if (name === 'mock') return !productionLike;
    return true;
  };
  const { search, breach, account, screenshot } = input.providers;

  const paidPlans = input.paymentGatewayLive || !productionLike;
  const testMode = paidPlans && !input.paymentGatewayLive;

  return {
    billing: { paidPlans, testMode },
    agentSubmission: productionLike
      ? input.agentSubmissionEnabled && input.agentSubmissionExplicitOptIn
      : input.agentSubmissionEnabled,
    accountLookup: available(account),
    // Phone lookup is a phone-scoped broker + web search: it needs the search provider.
    phoneLookup: available(search),
    breachLookup: available(breach),
    liveSearch: available(search),
    evidenceCapture: available(screenshot),
    ssnMatching: false,
    internationalNumbers: false,
    regions: [...input.allowedSignupCountries],
    demoData: [search, breach, account].includes('mock'),
  };
}

export type FeatureKey =
  | 'paidPlans'
  | 'agentSubmission'
  | 'accountLookup'
  | 'phoneLookup'
  | 'breachLookup'
  | 'liveSearch'
  | 'evidenceCapture';

export function isFeatureOn(features: Features, key: FeatureKey): boolean {
  return key === 'paidPlans' ? features.billing.paidPlans : features[key];
}

export const FEATURE_UNAVAILABLE_MESSAGE: Record<FeatureKey, string> = {
  paidPlans: 'Paid plans are not available yet.',
  agentSubmission:
    'Sending requests on your behalf is not available yet. Use the prepared request to send it yourself.',
  accountLookup: 'Email account lookup is not available yet.',
  phoneLookup: 'Phone lookup is not available yet.',
  breachLookup: 'Breach checks are not available yet.',
  liveSearch: 'Web searches are not available yet.',
  evidenceCapture: 'Page captures are not available yet.',
};

export function featureUnavailable(key: FeatureKey): AppError {
  return new AppError(503, 'feature_unavailable', FEATURE_UNAVAILABLE_MESSAGE[key], { feature: key });
}

/** Throws 503 feature_unavailable unless `key` is on in `features`. */
export function assertFeature(features: Features, key: FeatureKey): void {
  if (!isFeatureOn(features, key)) throw featureUnavailable(key);
}
