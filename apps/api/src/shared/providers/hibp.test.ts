import { afterEach, describe, expect, it, vi } from 'vitest';
import { HibpBreachProvider } from './hibp.js';

function mockFetch(status: number, body: unknown) {
  return vi.fn().mockResolvedValue({
    status,
    ok: status >= 200 && status < 300,
    headers: new Map(),
    json: async () => body,
  } as unknown as Response);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HibpBreachProvider', () => {
  const provider = new HibpBreachProvider('test-key');

  it('returns [] when the account is in no breaches (404)', async () => {
    vi.stubGlobal('fetch', mockFetch(404, undefined));
    expect(await provider.lookupEmail('clean@example.com')).toEqual([]);
  });

  it('maps breaches to BreachRecord (canonical Name preferred over Title, dataClasses kept)', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch(200, [
        {
          Name: 'AdobeSystems',
          Title: 'Adobe',
          Domain: 'adobe.com',
          AddedDate: '2013-12-04T00:00:00Z',
          DataClasses: ['Email addresses', 'Password hints', 'Passwords', 'Usernames'],
        },
      ]),
    );
    const out = await provider.lookupEmail('dana@example.com');
    expect(out).toHaveLength(1);
    // breachName is the STABLE canonical Name (catalogue + dedup key on it), never the
    // display Title, which HIBP documents as changeable.
    expect(out[0]!.breachName).toBe('AdobeSystems');
    expect(out[0]!.email).toBe('dana@example.com');
    expect(out[0]!.dateAdded).toBe('2013-12-04T00:00:00Z');
    expect(out[0]!.domain).toBe('adobe.com'); // links to the real breached site, not HIBP
    // dataClasses are category LABELS — never password material/values.
    expect(out[0]!.dataClasses).toContain('Passwords');
    const blob = JSON.stringify(out);
    expect(blob).not.toMatch(/passwordHash|"password":/i); // no secret values
  });

  it('throws on an invalid API key (401)', async () => {
    vi.stubGlobal('fetch', mockFetch(401, undefined));
    await expect(provider.lookupEmail('x@example.com')).rejects.toThrow(/HIBP_API_KEY/);
  });

  it('sends the API key + descriptive User-Agent header', async () => {
    const fetchMock = mockFetch(404, undefined);
    vi.stubGlobal('fetch', fetchMock);
    await provider.lookupEmail('h@example.com');
    const [, init] = fetchMock.mock.calls[0]!;
    expect((init as RequestInit).headers).toMatchObject({
      'hibp-api-key': 'test-key',
      'user-agent': expect.stringContaining('TwinID'),
    });
  });
});
