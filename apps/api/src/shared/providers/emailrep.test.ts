import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmailRepAccountProvider, parseEmailRepProfiles } from './emailrep.js';

afterEach(() => vi.unstubAllGlobals());

function stubFetch(body: unknown, status = 200) {
  const fetchMock = vi.fn(async (_url: string, _init: { headers: Record<string, string> }) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('parseEmailRepProfiles', () => {
  it('maps known profile slugs to host + category + url, unknown pass through', () => {
    const hits = parseEmailRepProfiles({
      details: { profiles: ['twitter', 'vimeo', 'github', 'someindieservice'] },
    });
    expect(hits).toEqual([
      { site: 'twitter.com', category: 'social', url: 'https://twitter.com' },
      { site: 'vimeo.com', category: 'media', url: 'https://vimeo.com' },
      { site: 'github.com', category: 'dev', url: 'https://github.com' },
      { site: 'someindieservice', category: null, url: null },
    ]);
  });

  it('returns [] when there are no profiles', () => {
    expect(parseEmailRepProfiles({ reputation: 'none', details: {} })).toEqual([]);
    expect(parseEmailRepProfiles({})).toEqual([]);
  });

  it('dedupes repeated services', () => {
    const hits = parseEmailRepProfiles({ details: { profiles: ['twitter', 'twitter'] } });
    expect(hits).toHaveLength(1);
  });
});

describe('EmailRepAccountProvider', () => {
  it('sends the Key header only when an API key is configured', async () => {
    const withKey = stubFetch({ details: { profiles: ['github'] } });
    await new EmailRepAccountProvider('secret-key').discoverAccounts('dana@example.com');
    expect(withKey.mock.calls[0]![1].headers.Key).toBe('secret-key');

    const noKey = stubFetch({ details: { profiles: ['github'] } });
    await new EmailRepAccountProvider().discoverAccounts('dana@example.com');
    expect(noKey.mock.calls[0]![1].headers.Key).toBeUndefined();
  });

  it('throws on 401 (bad key) and 429 (rate limit) so the caller can react', async () => {
    stubFetch({}, 401);
    await expect(new EmailRepAccountProvider('k').discoverAccounts('a@b.com')).rejects.toThrow(/401/);
    stubFetch({}, 429);
    await expect(new EmailRepAccountProvider('k').discoverAccounts('a@b.com')).rejects.toThrow(/rate limited/i);
  });

  it('does not call the API for a malformed email', async () => {
    const fetchMock = stubFetch({});
    expect(await new EmailRepAccountProvider().discoverAccounts('not-an-email')).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
