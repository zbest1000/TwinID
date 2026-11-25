import { describe, expect, it } from 'vitest';
import { csrfCheck, type CsrfInput } from './csrf.js';

const base: CsrfInput = {
  method: 'POST',
  path: '/actions',
  hasSessionCookie: true,
  trustedOrigins: ['https://app.twinid.example'],
  requireOrigin: true,
};
const check = (over: Partial<CsrfInput>) => csrfCheck({ ...base, ...over });

describe('csrfCheck', () => {
  it('never checks safe methods', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS', 'get']) {
      expect(check({ method, origin: 'https://evil.example' })).toEqual({ ok: true });
    }
  });

  it('accepts the trusted web origin on every state-changing method', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(check({ method, origin: 'https://app.twinid.example' })).toEqual({ ok: true });
    }
  });

  it('rejects a foreign, sibling-subdomain, scheme-downgraded or null Origin', () => {
    for (const origin of [
      'https://evil.example',
      'https://blog.twinid.example',
      'https://app.twinid.example.evil.example',
      'http://app.twinid.example',
      'https://app.twinid.example:8443',
      'null',
      'garbage',
    ]) {
      expect(check({ origin })).toEqual({ ok: false, reason: 'origin_mismatch' });
    }
  });

  it('rejects a foreign Origin even without a session cookie (login CSRF)', () => {
    expect(check({ hasSessionCookie: false, origin: 'https://evil.example', path: '/auth/login' }).ok).toBe(false);
  });

  it('falls back to Referer when Origin is absent', () => {
    expect(check({ referer: 'https://app.twinid.example/app/findings?x=1' })).toEqual({ ok: true });
    expect(check({ referer: 'https://evil.example/app.twinid.example' })).toEqual({
      ok: false,
      reason: 'referer_mismatch',
    });
  });

  it('Origin wins over Referer', () => {
    expect(check({ origin: 'https://evil.example', referer: 'https://app.twinid.example/' }).ok).toBe(false);
  });

  it('no Origin and no Referer: allowed only without a session cookie when strict', () => {
    expect(check({ hasSessionCookie: false })).toEqual({ ok: true }); // non-browser client, no ambient authority
    expect(check({ hasSessionCookie: true })).toEqual({ ok: false, reason: 'origin_missing' });
  });

  it('non-strict mode (dev/CI scripted clients) allows a cookie without origin info but still rejects a wrong Origin', () => {
    expect(check({ requireOrigin: false })).toEqual({ ok: true });
    expect(check({ requireOrigin: false, origin: 'https://evil.example' }).ok).toBe(false);
  });

  it('exempts the machine-to-machine webhooks, and only those exact paths', () => {
    expect(check({ path: '/webhooks/email/inbound', origin: 'https://esp.example' })).toEqual({ ok: true });
    expect(check({ path: '/billing/webhook?x=1', hasSessionCookie: false })).toEqual({ ok: true });
    expect(check({ path: '/billing/webhook/', origin: 'https://stripe.example' })).toEqual({ ok: true });
    expect(check({ path: '/billing/webhook/../checkout', origin: 'https://evil.example' }).ok).toBe(false);
    expect(check({ path: '/billing/checkout', origin: 'https://evil.example' }).ok).toBe(false);
  });

  it('accepts any of several trusted origins and tolerates a trailing slash in config', () => {
    const trustedOrigins = ['https://app.twinid.example/', 'https://staging.twinid.example'];
    expect(check({ trustedOrigins, origin: 'https://staging.twinid.example' })).toEqual({ ok: true });
    expect(check({ trustedOrigins, origin: 'https://app.twinid.example' })).toEqual({ ok: true });
  });
});
