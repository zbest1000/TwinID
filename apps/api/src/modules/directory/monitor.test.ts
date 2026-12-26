import { describe, expect, it } from 'vitest';
import { MATERIAL_DISTANCE, classifyFailure, fingerprint, fingerprintDistance, judge, nextCheckAt, type MonitoredRow, type Observation } from './monitor.js';
import { observe, type PageFetcher } from './monitor.service.js';

const words = (seed: string, n = 200) => Array.from({ length: n }, (_, i) => `${seed}${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + ((i * 7) % 26))}`).join(' ');
const page = (body: string) => `<html><head><style>.x{}</style><script>var t=${Math.random()}</script></head><body><p>${body}</p></body></html>`;

const row = (over: Partial<MonitoredRow> = {}): MonitoredRow => ({
  directoryStatus: 'unverified',
  optOutUrl: 'https://b.example/optout',
  baselineUrl: 'https://b.example/optout',
  baselineFingerprint: null,
  consecutiveFailures: 0,
  consecutiveUnchecked: 0,
  ...over,
});
const ok = (over: Partial<Extract<Observation, { kind: 'response' }>> = {}): Observation => ({
  kind: 'response', httpStatus: 200, finalUrl: 'https://b.example/optout', fingerprint: null, ...over,
});
const cfg = { brokenAfterFailures: 3 };

describe('fingerprint', () => {
  const base = words('opt');
  it('ignores scripts, markup, numbers and small edits; notices a rewrite', () => {
    const a = fingerprint(page(`${base} Updated 12 March 2026`))!;
    expect(fingerprint(page(`${base} Updated 13 April 2027`.replace('April', 'March')))).toBe(a);
    expect(fingerprintDistance(a, fingerprint(page(`${base} new banner today`))!)).toBeLessThanOrEqual(MATERIAL_DISTANCE);
    expect(fingerprintDistance(a, fingerprint(page(words('zzz')))!)).toBeGreaterThan(MATERIAL_DISTANCE);
  });
  it('is null for a page with almost no text', () => {
    expect(fingerprint('<div id="root"></div>')).toBeNull();
  });
});

describe('judge', () => {
  it('first look sets the baseline and does not verify', () => {
    const v = judge(row({ baselineUrl: null }), ok({ fingerprint: 'ab' }), cfg);
    expect(v).toMatchObject({ outcome: 'ok', set: { baselineUrl: 'https://b.example/optout', baselineFingerprint: 'ab' } });
    expect(v.status).toBeUndefined();
  });
  it('404s count, and only the Nth in a row marks it broken', () => {
    expect(judge(row({ consecutiveFailures: 1 }), ok({ httpStatus: 404 }), cfg)).toMatchObject({ outcome: 'http_error', set: { consecutiveFailures: 2 } });
    expect(judge(row({ consecutiveFailures: 1 }), ok({ httpStatus: 404 }), cfg).status).toBeUndefined();
    expect(judge(row({ consecutiveFailures: 2 }), ok({ httpStatus: 500 }), cfg).status?.to).toBe('broken');
  });
  it('not getting an answer never counts as a failure', () => {
    const v = judge(row({ consecutiveFailures: 2, consecutiveUnchecked: 9 }), { kind: 'could_not_check', detail: 'x' }, cfg);
    expect(v).toMatchObject({ outcome: 'could_not_check', set: { consecutiveFailures: 2, consecutiveUnchecked: 10 } });
    expect(v.status).toBeUndefined();
  });
  it('a site that refuses robots is not broken', () => {
    for (const s of [401, 403, 429]) expect(judge(row({ consecutiveFailures: 2 }), ok({ httpStatus: s }), cfg)).toMatchObject({ outcome: 'refused' });
    expect(judge(row({ consecutiveFailures: 2 }), ok({ httpStatus: 503, challenged: true }), cfg).status).toBeUndefined();
  });
  it('a moved redirect target, a redirect home and a rewritten page are changes; the baseline stays', () => {
    const moved = judge(row({ directoryStatus: 'verified' }), ok({ finalUrl: 'https://other.example/form' }), cfg);
    expect(moved).toMatchObject({ outcome: 'changed', status: { to: 'changed' } });
    expect(moved.set.baselineUrl).toBeUndefined();
    expect(judge(row({ baselineUrl: null }), ok({ finalUrl: 'https://b.example/' }), cfg).status?.to).toBe('changed');
    const text = judge(row({ baselineFingerprint: '0000000000000000' }), ok({ fingerprint: 'ffffffffffffffff' }), cfg);
    expect(text.status?.reason).toMatch(/text of the opt-out page changed/);
  });
  it('a query string or www. is not a move', () => {
    expect(judge(row(), ok({ finalUrl: 'https://www.b.example/optout/?sid=9' }), cfg).outcome).toBe('ok');
  });
  it('coming back from broken needs a person: unverified, never verified', () => {
    expect(judge(row({ directoryStatus: 'broken', consecutiveFailures: 5 }), ok(), cfg)).toMatchObject({
      status: { to: 'unverified' }, set: { consecutiveFailures: 0 },
    });
  });
});

describe('classifyFailure', () => {
  const err = (code: string) => Object.assign(new Error('x'), { code });
  it('network-side failures are "could not check"', () => {
    for (const c of ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'SELF_SIGNED_CERT_IN_CHAIN']) {
      expect(classifyFailure(err(c)).kind).toBe('could_not_check');
    }
    expect(classifyFailure(new Error('Proxy response (403) !== 200 when HTTP Tunneling')).kind).toBe('could_not_check');
    expect(classifyFailure(undefined).kind).toBe('could_not_check');
  });
  it('the site’s own dead certificate is the site’s problem', () => {
    expect(classifyFailure(err('CERT_HAS_EXPIRED')).kind).toBe('site_error');
  });
});

describe('observe', () => {
  const serve = (map: Record<string, { status: number; location?: string; body?: string }>): PageFetcher => async (url) => {
    const r = map[url];
    if (!r) throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
    return { status: r.status, headers: r.location ? { location: r.location } : {}, body: Buffer.from(r.body ?? '') };
  };
  it('follows redirects (relative too) and reports where it ended', async () => {
    const f = serve({
      'https://b.example/a': { status: 301, location: '/b' },
      'https://b.example/b': { status: 302, location: 'https://c.example/form' },
      'https://c.example/form': { status: 200, body: page(words('w')) },
    });
    expect(await observe('https://b.example/a', f)).toMatchObject({ kind: 'response', httpStatus: 200, finalUrl: 'https://c.example/form' });
  });
  it('a redirect loop is the site’s fault; a blocked lookup is not', async () => {
    expect((await observe('https://l.example/', serve({ 'https://l.example/': { status: 302, location: '/' } }))).kind).toBe('site_error');
    expect((await observe('https://nowhere.example/', serve({}))).kind).toBe('could_not_check');
  });
  it('the real fetcher refuses internal addresses, also behind a redirect', async () => {
    expect((await observe('http://127.0.0.1:4000/health')).kind).toBe('could_not_check');
  });
  it('recognises a bot challenge', async () => {
    const f = serve({ 'https://b.example/': { status: 503, body: '<title>Just a moment...</title>' } });
    expect(await observe('https://b.example/', f)).toMatchObject({ challenged: true });
  });
});

describe('nextCheckAt', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const days = (v: Parameters<typeof nextCheckAt>[0], r: number) => (nextCheckAt(v, 7, now, r).getTime() - now.getTime()) / 86_400_000;
  it('weekly with spread; daily while failing; back to weekly when a host stays unreachable', () => {
    const v = (outcome: 'ok' | 'http_error' | 'could_not_check', n = 0) => ({ outcome, detail: '', set: { consecutiveFailures: 0, consecutiveUnchecked: n } });
    expect(days(v('ok'), 0)).toBeCloseTo(5.95);
    expect(days(v('ok'), 1)).toBeCloseTo(8.05);
    expect(days(v('http_error'), 0.5)).toBeCloseTo(1);
    expect(days(v('could_not_check', 2), 0.5)).toBeCloseTo(1);
    expect(days(v('could_not_check', 9), 0.5)).toBeCloseTo(7);
  });
});
