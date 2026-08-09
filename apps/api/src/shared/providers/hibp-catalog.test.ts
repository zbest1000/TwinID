import { afterEach, describe, expect, it, vi } from 'vitest';
import { HibpBreachCatalogProvider, NoopBreachCatalogProvider } from './hibp-catalog.js';

function mockFetch(status: number, body: unknown) {
  return vi.fn().mockResolvedValue({
    status,
    ok: status >= 200 && status < 300,
    headers: new Map(),
    json: async () => body,
  } as unknown as Response);
}

const ADOBE = {
  Name: 'Adobe',
  Title: 'Adobe',
  Domain: 'adobe.com',
  BreachDate: '2013-10-04',
  PwnCount: 152445165,
  Description: 'In October 2013, <a href="x">153 million</a> Adobe accounts &amp; hints were breached.',
  DataClasses: ['Email addresses', 'Password hints', 'Passwords', 'Usernames'],
  IsSensitive: false,
  IsMalware: false,
  IsStealerLog: false,
  IsSpamList: false,
  LogoPath: 'https://logos.haveibeenpwned.com/Adobe.png',
};

afterEach(() => vi.unstubAllGlobals());

describe('HibpBreachCatalogProvider', () => {
  it('maps the breach model and strips HTML from the description', async () => {
    vi.stubGlobal('fetch', mockFetch(200, ADOBE));
    const entry = await new HibpBreachCatalogProvider('test-ua').getBreach('Adobe');
    expect(entry).not.toBeNull();
    expect(entry!.title).toBe('Adobe');
    expect(entry!.domain).toBe('adobe.com');
    expect(entry!.pwnCount).toBe(152445165);
    expect(entry!.dataClasses).toContain('Passwords'); // LABEL only, never a value
    expect(entry!.description).toBe('In October 2013, 153 million Adobe accounts & hints were breached.');
    expect(entry!.description).not.toMatch(/[<>]/); // no tags left
    expect(JSON.stringify(entry)).not.toMatch(/"password"\s*:|passwordhash/i); // no secret values
  });

  it('returns null for an unknown breach (404)', async () => {
    vi.stubGlobal('fetch', mockFetch(404, undefined));
    expect(await new HibpBreachCatalogProvider('test-ua').getBreach('Nope')).toBeNull();
  });

  it('memoises by name — the same breach is fetched once (case-insensitive)', async () => {
    const f = mockFetch(200, ADOBE);
    vi.stubGlobal('fetch', f);
    const p = new HibpBreachCatalogProvider('test-ua');
    await p.getBreach('Adobe');
    await p.getBreach('adobe');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('flags malware / stealer-log breaches', async () => {
    vi.stubGlobal('fetch', mockFetch(200, { ...ADOBE, Name: 'StealerX', IsStealerLog: true, IsMalware: true }));
    const entry = await new HibpBreachCatalogProvider('test-ua').getBreach('StealerX');
    expect(entry!.isStealerLog).toBe(true);
    expect(entry!.isMalware).toBe(true);
  });

  it('sends a descriptive user-agent and NO api key (keyless)', async () => {
    const f = mockFetch(404, undefined);
    vi.stubGlobal('fetch', f);
    await new HibpBreachCatalogProvider('test-ua').getBreach('Adobe');
    const [, init] = f.mock.calls[0]!;
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers['user-agent']).toContain('test-ua');
    expect(headers['hibp-api-key']).toBeUndefined();
  });
});

describe('NoopBreachCatalogProvider', () => {
  it('makes no network calls and returns null', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    const p = new NoopBreachCatalogProvider();
    expect(await p.getBreach('Adobe')).toBeNull();
    expect(await p.latestBreach()).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
});
