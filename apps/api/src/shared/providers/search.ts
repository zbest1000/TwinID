import type { SearchProvider, SearchResult } from './interfaces.js';

/**
 * Real SearchProvider adapters (brief §4: "use a commercial search API behind a
 * SearchProvider interface; never operate your own crawler against social platforms").
 *
 *  - DuckDuckGoSearchProvider — keyless real web results (DuckDuckGo's public HTML
 *    endpoint). The "real data now" default for dev; not a social-platform crawler.
 *  - SerpApiSearchProvider / BraveSearchProvider — commercial, keyed, for production.
 *
 * All results flow through the SAME match-verification stage as the mock, so a real
 * result only produces a finding if the identity's signal actually appears in it.
 */

// Search gets a more generous timeout than other providers: a real scan bursts many
// queries and the SerpAPI free plan queues them under load, so a throttled-but-alive
// query needs headroom to complete (10s dropped ~10 web queries per live scan).
const DEFAULT_TIMEOUT_MS = Number(process.env.SEARCH_TIMEOUT_MS) || 20_000;
const UA =
  process.env.SEARCH_USER_AGENT ||
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Safari/537.36';

/** Fold a discovery siteFilter into a real search query. */
function applySiteFilter(query: string, siteFilter?: string): string {
  if (!siteFilter) return query;
  // A hostname → real site: operator; a keyword (e.g. "forum") → extra term.
  return siteFilter.includes('.') ? `${query} site:${siteFilter}` : `${query} ${siteFilter}`;
}

function cleanText(s: string): string {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Resolve DuckDuckGo's redirect href (//duckduckgo.com/l/?uddg=<encoded>) to the target. */
function resolveDdgUrl(href: string): string | null {
  try {
    const abs = href.startsWith('//') ? `https:${href}` : href;
    const u = new URL(abs, 'https://duckduckgo.com');
    const uddg = u.searchParams.get('uddg');
    const target = uddg ? decodeURIComponent(uddg) : abs;
    const t = new URL(target);
    if (t.protocol !== 'http:' && t.protocol !== 'https:') return null;
    // Drop DDG's own ad/redirect trackers (y.js) — keep only organic results.
    if (t.hostname === 'duckduckgo.com' || t.hostname.endsWith('.duckduckgo.com')) return null;
    return t.toString();
  } catch {
    return null;
  }
}

/** Parse DuckDuckGo HTML results. Exported for a hermetic parser test. */
export function parseDuckDuckGoHtml(html: string, sourceType: string, limit: number): SearchResult[] {
  const anchorRe = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  const snippetRe = /<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;

  const anchors: Array<{ url: string; title: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(html)) !== null && anchors.length < limit) {
    const url = resolveDdgUrl(m[1]!);
    if (url) anchors.push({ url, title: cleanText(m[2]!) });
  }
  const snippets: string[] = [];
  while ((m = snippetRe.exec(html)) !== null && snippets.length < limit) {
    snippets.push(cleanText(m[1]!));
  }

  return anchors.map((a, i) => ({
    url: a.url,
    title: a.title || null,
    snippet: snippets[i] ?? null,
    sourceType,
  }));
}

export class DuckDuckGoSearchProvider implements SearchProvider {
  private readonly base = 'https://html.duckduckgo.com/html/';

  async search(query: string, opts: { siteFilter?: string; limit?: number } = {}): Promise<SearchResult[]> {
    const limit = opts.limit ?? 5;
    const q = applySiteFilter(query, opts.siteFilter);
    const sourceType = opts.siteFilter && !opts.siteFilter.includes('.') ? 'forum' : 'search_engine';

    let res: Response;
    try {
      res = await fetch(this.base, {
        method: 'POST',
        headers: {
          'user-agent': UA,
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'text/html',
        },
        body: new URLSearchParams({ q, kl: 'us-en' }).toString(),
        signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      });
    } catch {
      throw new Error('Search request failed (network error).');
    }
    // DDG's HTML endpoint returns 200 or 202, both with results in the body.
    if (res.status === 429) throw new Error('Search rate limited; slow down.');
    if (!res.ok && res.status !== 202) throw new Error(`Search returned HTTP ${res.status}.`);
    const html = await res.text();
    // A bot challenge comes back as a normal-looking page with no results. Treating it
    // as "nothing found" would report a blocked scan as a clean one, so fail loudly.
    if (isDuckDuckGoChallenge(html)) {
      throw new Error('Search provider blocked the request (bot challenge); no results were checked.');
    }
    return parseDuckDuckGoHtml(html, sourceType, limit);
  }
}

/** True when DuckDuckGo served its anti-bot challenge instead of results. */
export function isDuckDuckGoChallenge(html: string): boolean {
  if (/class="[^"]*result__a/.test(html)) return false;
  return /anomaly-modal|anomaly\.js|challenge-form|bots use DuckDuckGo/i.test(html);
}

export class SerpApiSearchProvider implements SearchProvider {
  private readonly base = 'https://serpapi.com/search.json';
  constructor(private readonly apiKey: string) {}

  async search(query: string, opts: { siteFilter?: string; limit?: number } = {}): Promise<SearchResult[]> {
    const limit = opts.limit ?? 5;
    const params = new URLSearchParams({
      engine: 'google',
      q: applySiteFilter(query, opts.siteFilter),
      num: String(Math.min(limit, 20)),
      api_key: this.apiKey,
    });
    const res = await fetch(`${this.base}?${params.toString()}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (res.status === 401) throw new Error('SERPAPI_KEY is missing or invalid.');
    if (res.status === 429) throw new Error('SerpAPI rate limited.');
    if (!res.ok) throw new Error(`SerpAPI returned HTTP ${res.status}.`);
    const body = (await res.json()) as {
      organic_results?: Array<{ link?: string; title?: string; snippet?: string }>;
    };
    const sourceType = opts.siteFilter && !opts.siteFilter.includes('.') ? 'forum' : 'search_engine';
    return (body.organic_results ?? []).slice(0, limit).flatMap((r) =>
      r.link ? [{ url: r.link, title: r.title ?? null, snippet: r.snippet ?? null, sourceType }] : [],
    );
  }
}

export class BraveSearchProvider implements SearchProvider {
  private readonly base = 'https://api.search.brave.com/res/v1/web/search';
  constructor(private readonly apiKey: string) {}

  async search(query: string, opts: { siteFilter?: string; limit?: number } = {}): Promise<SearchResult[]> {
    const limit = opts.limit ?? 5;
    const params = new URLSearchParams({
      q: applySiteFilter(query, opts.siteFilter),
      count: String(Math.min(limit, 20)),
    });
    const res = await fetch(`${this.base}?${params.toString()}`, {
      headers: { accept: 'application/json', 'x-subscription-token': this.apiKey },
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (res.status === 401 || res.status === 422) throw new Error('BRAVE_API_KEY is missing or invalid.');
    if (res.status === 429) throw new Error('Brave Search rate limited.');
    if (!res.ok) throw new Error(`Brave Search returned HTTP ${res.status}.`);
    const body = (await res.json()) as {
      web?: { results?: Array<{ url?: string; title?: string; description?: string }> };
    };
    const sourceType = opts.siteFilter && !opts.siteFilter.includes('.') ? 'forum' : 'search_engine';
    return (body.web?.results ?? []).slice(0, limit).flatMap((r) =>
      r.url ? [{ url: r.url, title: r.title ?? null, snippet: r.description ?? null, sourceType }] : [],
    );
  }
}
