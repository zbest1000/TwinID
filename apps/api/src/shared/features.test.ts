import { describe, expect, it } from 'vitest';
import { AppError } from './http/errors.js';
import { assertFeature, deriveFeatures, type FeatureConfigInput } from './features.js';

const REAL = { search: 'serpapi', breach: 'hibp', account: 'emailrep', screenshot: 'html-snapshot' };
const MOCK = { search: 'mock', breach: 'mock', account: 'mock', screenshot: 'mock' };

function input(over: Partial<FeatureConfigInput> = {}): FeatureConfigInput {
  return {
    isProd: false,
    providers: MOCK,
    agentSubmissionEnabled: true,
    agentSubmissionExplicitOptIn: false,
    paymentGatewayLive: false,
    allowedSignupCountries: ['US'],
    ...over,
  };
}

describe('deriveFeatures', () => {
  it('production today: no gateway → no paid plans, no test mode; agent sending off by default', () => {
    const f = deriveFeatures(input({ isProd: true, providers: REAL, agentSubmissionEnabled: false }));
    expect(f.billing).toEqual({ paidPlans: false, testMode: false });
    expect(f.agentSubmission).toBe(false);
    expect(f.demoData).toBe(false);
  });

  it('production with real providers reports each capability as available', () => {
    const f = deriveFeatures(input({ isProd: true, providers: REAL }));
    expect(f).toMatchObject({
      accountLookup: true,
      phoneLookup: true,
      breachLookup: true,
      liveSearch: true,
      evidenceCapture: true,
    });
  });

  it("'none' providers are unavailable everywhere (they would silently return nothing)", () => {
    for (const isProd of [true, false]) {
      const f = deriveFeatures(input({ isProd, providers: { ...REAL, account: 'none', screenshot: 'none' } }));
      expect(f.accountLookup).toBe(false);
      expect(f.evidenceCapture).toBe(false);
      expect(f.liveSearch).toBe(true);
    }
  });

  it('a mock provider never counts as available in production', () => {
    const f = deriveFeatures(input({ isProd: true, providers: MOCK }));
    expect([f.accountLookup, f.phoneLookup, f.breachLookup, f.liveSearch, f.evidenceCapture]).toEqual([
      false, false, false, false, false,
    ]);
  });

  it('non-production: mocks count as available so the demo works, flagged demoData; billing stub in test mode', () => {
    const f = deriveFeatures(input());
    expect(f.billing).toEqual({ paidPlans: true, testMode: true });
    expect([f.accountLookup, f.phoneLookup, f.breachLookup, f.liveSearch, f.evidenceCapture]).toEqual([
      true, true, true, true, true,
    ]);
    expect(f.demoData).toBe(true);
    expect(f.agentSubmission).toBe(true); // mirrors config.removal.agentSubmissionEnabled
    expect(deriveFeatures(input({ agentSubmissionEnabled: false })).agentSubmission).toBe(false);
  });

  it('a live payment gateway enables paid plans without test mode, in production too', () => {
    expect(deriveFeatures(input({ isProd: true, providers: REAL, paymentGatewayLive: true })).billing).toEqual({
      paidPlans: true,
      testMode: false,
    });
  });

  it('agent submission in production needs the explicit opt-in', () => {
    const on = deriveFeatures(input({ isProd: true, providers: REAL, agentSubmissionEnabled: true, agentSubmissionExplicitOptIn: true }));
    expect(on.agentSubmission).toBe(true);
  });

  it('simulateProduction reports the production answer and only ever turns flags off', () => {
    const base = input();
    const sim = deriveFeatures({ ...base, simulateProduction: true });
    const dev = deriveFeatures(base);
    expect(sim.billing).toEqual({ paidPlans: false, testMode: false });
    expect(sim.agentSubmission).toBe(false); // default-on in dev, but not explicitly opted in
    expect(sim.accountLookup || sim.phoneLookup || sim.breachLookup || sim.liveSearch || sim.evidenceCapture).toBe(false);
    expect(sim.demoData).toBe(true); // the data really is still example data
    // Never loosens: every boolean on in sim is also on without it.
    const flat = (f: typeof dev) => [f.billing.paidPlans, f.agentSubmission, f.accountLookup, f.phoneLookup, f.breachLookup, f.liveSearch, f.evidenceCapture];
    flat(sim).forEach((v, i) => expect(!v || flat(dev)[i]).toBe(true));
  });

  it('never claims what is not built', () => {
    for (const f of [deriveFeatures(input()), deriveFeatures(input({ isProd: true, providers: REAL, paymentGatewayLive: true }))]) {
      expect(f.ssnMatching).toBe(false);
      expect(f.internationalNumbers).toBe(false);
    }
    expect(deriveFeatures(input({ allowedSignupCountries: ['US', 'CA'] })).regions).toEqual(['US', 'CA']);
  });
});

describe('assertFeature', () => {
  it('throws 503 feature_unavailable with the user-facing message when off', () => {
    const f = deriveFeatures(input({ isProd: true, providers: REAL }));
    let err: unknown;
    try {
      assertFeature(f, 'paidPlans');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).statusCode).toBe(503);
    expect((err as AppError).code).toBe('feature_unavailable');
    expect((err as AppError).message).toBe('Paid plans are not available yet.');
    expect(() => assertFeature(f, 'liveSearch')).not.toThrow();
  });
});
