import { afterEach, describe, expect, it, vi } from 'vitest';
import { HibpPasteProvider, NoopPasteProvider } from './hibp-paste.js';

function mockFetch(status: number, body: unknown) {
  return vi.fn().mockResolvedValue({
    status,
    ok: status >= 200 && status < 300,
    headers: new Map(),
    json: async () => body,
  } as unknown as Response);
}

afterEach(() => vi.unstubAllGlobals());

describe('HibpPasteProvider', () => {
  const provider = new HibpPasteProvider('real-key');

  it('returns [] when the email is in no pastes (404)', async () => {
    vi.stubGlobal('fetch', mockFetch(404, undefined));
    expect(await provider.lookupEmail('clean@example.com')).toEqual([]);
  });

  it('maps pastes and resolves the Pastebin URL', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch(200, [
        { Source: 'Pastebin', Id: '8Q0BvKD8', Title: 'syslog', Date: '2014-03-04T19:14:54Z', EmailCount: 139 },
        { Source: 'Pastie', Id: '7152479', Date: '2013-03-28T16:51:10Z', EmailCount: 30 },
      ]),
    );
    const out = await provider.lookupEmail('dana@example.com');
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ source: 'Pastebin', emailCount: 139, url: 'https://pastebin.com/8Q0BvKD8' });
    expect(out[1]!.url).toBeNull(); // Pastie has no derivable public URL
    expect(JSON.stringify(out)).not.toMatch(/"password"\s*:|passwordhash/i); // metadata only
  });

  it('throws on an invalid API key (401)', async () => {
    vi.stubGlobal('fetch', mockFetch(401, undefined));
    await expect(provider.lookupEmail('x@example.com')).rejects.toThrow(/HIBP_API_KEY/);
  });

  it('sends the api key + descriptive user-agent', async () => {
    const f = mockFetch(404, undefined);
    vi.stubGlobal('fetch', f);
    await provider.lookupEmail('h@example.com');
    const [, init] = f.mock.calls[0]!;
    expect((init as RequestInit).headers).toMatchObject({
      'hibp-api-key': 'real-key',
      'user-agent': expect.stringContaining('TwinID'),
    });
  });
});

describe('NoopPasteProvider', () => {
  it('makes no network calls and returns []', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    expect(await new NoopPasteProvider().lookupEmail('a@example.com')).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });
});
