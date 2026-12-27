import { describe, expect, it } from 'vitest';
import type { SearchProvider } from './interfaces.js';
import { BLOCKED_FAST_MESSAGE, PacedSearchProvider, isThrottleError, pacingFor } from './paced-search.js';

function harness(inner: SearchProvider, extra = {}) {
  let t = 1_000_000;
  const sleeps: number[] = [];
  const paced = new PacedSearchProvider(inner, {
    minIntervalMs: 1000,
    backoffMs: 5000,
    breakerThreshold: 2,
    breakerCooldownMs: 60_000,
    now: () => t,
    random: () => 0,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
    ...extra,
  });
  return { paced, sleeps, advance: (ms: number) => (t += ms) };
}

const BLOCK = new Error('Search provider blocked the request (bot challenge); no results were checked.');

describe('PacedSearchProvider', () => {
  it('runs searches one at a time, spaced by the minimum interval', async () => {
    let active = 0;
    let maxActive = 0;
    const inner: SearchProvider = {
      async search() {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await Promise.resolve();
        active -= 1;
        return [];
      },
    };
    const { paced, sleeps } = harness(inner);
    await Promise.all([paced.search('a'), paced.search('b'), paced.search('c')]);
    expect(maxActive).toBe(1);
    expect(sleeps).toEqual([1000, 1000]);
  });

  it('backs off and retries once when throttled, then succeeds', async () => {
    let calls = 0;
    const inner: SearchProvider = {
      async search() {
        calls += 1;
        if (calls === 1) throw BLOCK;
        return [{ url: 'https://x.example', title: 't', snippet: null, sourceType: 'search_engine' }];
      },
    };
    const { paced, sleeps } = harness(inner);
    expect(await paced.search('a')).toHaveLength(1);
    expect(calls).toBe(2);
    expect(sleeps).toEqual([5000]);
  });

  it('does not retry ordinary errors', async () => {
    let calls = 0;
    const inner: SearchProvider = {
      async search() {
        calls += 1;
        throw new Error('Search request failed (network error).');
      },
    };
    const { paced } = harness(inner);
    await expect(paced.search('a')).rejects.toThrow('network error');
    expect(calls).toBe(1);
  });

  it('stops asking after repeated refusals, then resumes after the cooldown', async () => {
    let calls = 0;
    let blocked = true;
    const inner: SearchProvider = {
      async search() {
        calls += 1;
        if (blocked) throw BLOCK;
        return [];
      },
    };
    const { paced, advance } = harness(inner);
    await expect(paced.search('a')).rejects.toThrow('bot challenge');
    await expect(paced.search('b')).rejects.toThrow('bot challenge');
    expect(calls).toBe(4);
    await expect(paced.search('c')).rejects.toThrow(BLOCKED_FAST_MESSAGE);
    expect(calls).toBe(4);
    advance(60_001);
    blocked = false;
    await expect(paced.search('d')).resolves.toEqual([]);
  });
});

describe('pacing configuration', () => {
  it('recognises throttle errors', () => {
    expect(isThrottleError(new Error('Brave Search rate limited.'))).toBe(true);
    expect(isThrottleError(BLOCK)).toBe(true);
    expect(isThrottleError(new Error('BRAVE_API_KEY is missing or invalid.'))).toBe(false);
  });
  it('has per-provider defaults and an override', () => {
    expect(pacingFor('brave', {})?.minIntervalMs).toBe(1100);
    expect(pacingFor('duckduckgo', {})?.minIntervalMs).toBe(4000);
    expect(pacingFor('mock', {})).toBeNull();
    expect(pacingFor('brave', { SEARCH_MIN_INTERVAL_MS: '50' })?.minIntervalMs).toBe(50);
    expect(pacingFor('brave', { SEARCH_MIN_INTERVAL_MS: '0' })).toBeNull();
  });
});
