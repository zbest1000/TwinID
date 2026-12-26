import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  parseDuckDuckGoHtml,
  SerpApiSearchProvider,
  BraveSearchProvider,
} from './search.js';

/** Hermetic tests for the real search adapters — no network (fetch is stubbed). */

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(body: unknown, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
    })),
  );
}

describe('DuckDuckGo HTML parser', () => {
  const html = `
    <div class="result">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdana&rut=abc">Dana Rivera — Profile</a>
      <a class="result__snippet" href="x">Dana Rivera in Austin, dana@example.com</a>
    </div>
    <div class="result">
      <a class="result__a" href="//duckduckgo.com/y.js?ad_domain=apple.com&uddg=https%3A%2F%2Fduckduckgo.com%2Fy.js">Ad</a>
      <a class="result__snippet" href="x">Sponsored</a>
    </div>
    <div class="result">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fspokeo.com%2Fdana-rivera">Spokeo listing</a>
      <a class="result__snippet" href="x">Public records for Dana Rivera</a>
    </div>`;

  it('extracts organic results and decodes the target URL', () => {
    const results = parseDuckDuckGoHtml(html, 'search_engine', 10);
    const urls = results.map((r) => r.url);
    expect(urls).toContain('https://example.com/dana');
    expect(urls).toContain('https://spokeo.com/dana-rivera');
    expect(results[0]!.title).toBe('Dana Rivera — Profile');
    expect(results[0]!.snippet).toContain('dana@example.com');
  });

  it('drops DuckDuckGo ad/redirect (y.js) results', () => {
    const results = parseDuckDuckGoHtml(html, 'search_engine', 10);
    expect(results.every((r) => !r.url.includes('duckduckgo.com'))).toBe(true);
    expect(results).toHaveLength(2);
  });

  it('respects the limit', () => {
    expect(parseDuckDuckGoHtml(html, 'search_engine', 1)).toHaveLength(1);
  });
});

describe('SerpApiSearchProvider (commercial, Google)', () => {
  it('parses organic_results into SearchResult[]', async () => {
    stubFetch({
      organic_results: [
        { position: 1, title: 'Dana Rivera', link: 'https://spokeo.com/dana', snippet: 'Records for Dana' },
        { position: 2, title: 'Austin dir', link: 'https://example.com/x', snippet: 'dana@example.com' },
      ],
    });
    const provider = new SerpApiSearchProvider('test-key');
    const results = await provider.search('Dana Rivera', { limit: 5 });
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ url: 'https://spokeo.com/dana', title: 'Dana Rivera' });
  });

  it('throws a clear error on a bad key (401)', async () => {
    stubFetch({}, 401);
    await expect(new SerpApiSearchProvider('bad').search('x')).rejects.toThrow(/SERPAPI_KEY/);
  });
});

describe('BraveSearchProvider (commercial)', () => {
  it('parses web.results into SearchResult[]', async () => {
    stubFetch({
      web: {
        results: [
          { title: 'Dana on Whitepages', url: 'https://whitepages.com/dana', description: '512-555-0199' },
        ],
      },
    });
    const provider = new BraveSearchProvider('test-key');
    const results = await provider.search('Dana Rivera', { siteFilter: 'whitepages.com', limit: 5 });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      url: 'https://whitepages.com/dana',
      snippet: '512-555-0199',
    });
  });

  it('throws a clear error on a bad key (422)', async () => {
    stubFetch({}, 422);
    await expect(new BraveSearchProvider('bad').search('x')).rejects.toThrow(/BRAVE_API_KEY/);
  });
});

describe('isDuckDuckGoChallenge', () => {
  it('flags the anti-bot page', async () => {
    const { isDuckDuckGoChallenge } = await import('./search.js');
    expect(isDuckDuckGoChallenge('<div class="anomaly-modal__title">Unfortunately, bots use DuckDuckGo too.</div>')).toBe(true);
  });
  it('does not flag a results page or a genuine empty page', async () => {
    const { isDuckDuckGoChallenge } = await import('./search.js');
    expect(isDuckDuckGoChallenge('<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com">x</a>')).toBe(false);
    expect(isDuckDuckGoChallenge('<div class="no-results">No results.</div>')).toBe(false);
  });
});
