import { afterEach, describe, expect, it, vi } from 'vitest';
import { LeakCheckBreachProvider } from './leakcheck.js';

afterEach(() => vi.unstubAllGlobals());

function stubFetch(body: unknown, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body })),
  );
}

describe('LeakCheckBreachProvider', () => {
  it('maps sources to breach records with category labels (no passwords)', async () => {
    stubFetch({
      success: true,
      found: 3,
      fields: ['email', 'password', 'last_name'],
      sources: [
        { name: 'MyHeritage.com', date: '2017-10' },
        { name: 'Mobifriends', date: '2019-11' },
      ],
    });
    const records = await new LeakCheckBreachProvider().lookupEmail('dana@example.com');
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ breachName: 'MyHeritage.com', domain: 'myheritage.com' });
    // Non-domain source name → no domain.
    expect(records[1]!.domain).toBeNull();
    // Category labels are humanised; NEVER an actual password value.
    expect(records[0]!.dataClasses).toContain('Password');
    expect(records[0]!.dataClasses).toContain('Email');
    expect(records[0]!.dataClasses.join()).not.toMatch(/hunter2|secret123/);
  });

  it('returns [] when the account is not found', async () => {
    stubFetch({ success: false });
    expect(await new LeakCheckBreachProvider().lookupEmail('x@y.com')).toEqual([]);
  });

  it('throws on rate limit (429) so the worker can back off', async () => {
    stubFetch({}, 429);
    await expect(new LeakCheckBreachProvider().lookupEmail('x@y.com')).rejects.toThrow(/rate limited/i);
  });

  it('caps the number of sources', async () => {
    stubFetch({
      success: true,
      fields: ['email'],
      sources: Array.from({ length: 100 }, (_, i) => ({ name: `Breach${i}.com`, date: '2020-01' })),
    });
    const records = await new LeakCheckBreachProvider().lookupEmail('x@y.com');
    expect(records.length).toBeLessThanOrEqual(25);
  });
});
