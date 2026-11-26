import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

/**
 * Billing guard at the route level. With no real payment gateway, production must make a
 * plan change without payment impossible: checkout / concierge / portal refuse with 503
 * feature_unavailable and the unauthenticated webhook does nothing. FEATURES_SIMULATE_PRODUCTION
 * reports (and enforces) exactly that production answer in a non-production process, so the
 * real routes can be exercised here without a database: the guard runs before auth.
 */
const PAID_ROUTES = ['/billing/checkout', '/billing/concierge', '/billing/portal', '/billing/webhook'];

async function serverWith(env: Record<string, string | undefined>): Promise<FastifyInstance> {
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.resetModules();
  const { buildServer } = await import('../../main.js');
  return buildServer();
}

describe('billing guard: production answer (no payment gateway)', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await serverWith({ FEATURES_SIMULATE_PRODUCTION: 'true', STRIPE_SECRET_KEY: undefined });
  });
  afterAll(async () => {
    await app.close();
    delete process.env.FEATURES_SIMULATE_PRODUCTION;
  });

  it('GET /features reports no paid plans and no test mode, cacheable for a minute', async () => {
    const res = await app.inject({ method: 'GET', url: '/features' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(res.json().data.billing).toEqual({ paidPlans: false, testMode: false });
  });

  it.each(PAID_ROUTES)('POST %s refuses with 503 feature_unavailable', async (url) => {
    const res = await app.inject({ method: 'POST', url, payload: {} });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatchObject({
      code: 'feature_unavailable',
      message: 'Paid plans are not available yet.',
    });
  });

  it('a STRIPE_SECRET_KEY without an adapter does not unlock paid plans', async () => {
    const keyed = await serverWith({ FEATURES_SIMULATE_PRODUCTION: 'true', STRIPE_SECRET_KEY: 'sk_test_x' });
    try {
      const res = await keyed.inject({ method: 'POST', url: '/billing/checkout', payload: {} });
      expect(res.statusCode).toBe(503);
    } finally {
      await keyed.close();
      delete process.env.STRIPE_SECRET_KEY;
    }
  });
});

describe('billing guard: non-production demo (stub gateway in test mode)', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await serverWith({ FEATURES_SIMULATE_PRODUCTION: undefined, STRIPE_SECRET_KEY: undefined });
  });
  afterAll(async () => {
    await app.close();
  });

  it('reports paid plans in test mode and lets the request through to auth', async () => {
    const f = await app.inject({ method: 'GET', url: '/features' });
    expect(f.json().data.billing).toEqual({ paidPlans: true, testMode: true });
    const res = await app.inject({ method: 'POST', url: '/billing/checkout', payload: {} });
    expect(res.statusCode).toBe(401); // past the feature guard; needs a session
  });
});
