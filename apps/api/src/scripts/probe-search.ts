import 'dotenv/config';
import { getSearchProvider } from '../shared/providers/factory.js';

/** One-off: time real SerpAPI web queries to diagnose the full-scan web-category timeouts. */
async function main() {
  const s = getSearchProvider();
  const cases: Array<[string, string, { siteFilter?: string; limit?: number }]> = [
    ['plain (search_engines)', '"Obioma Aguocha" Providence', { limit: 3 }],
    ['forum siteFilter', '"Obioma Aguocha"', { siteFilter: 'forum', limit: 3 }],
    ['blog siteFilter', '"Obioma Aguocha"', { siteFilter: 'blog', limit: 3 }],
    ['broker style', '"Obioma Aguocha" Whitepages', { siteFilter: 'whitepages.com', limit: 1 }],
  ];
  for (const [label, q, opts] of cases) {
    const t = Date.now();
    try {
      const r = await s.search(q, opts);
      console.log(`${label}: ${((Date.now() - t) / 1000).toFixed(1)}s, ${r.length} results, url0=${r[0]?.url ?? 'none'}`);
    } catch (e) {
      console.log(`${label}: FAILED after ${((Date.now() - t) / 1000).toFixed(1)}s — ${(e as Error).message}`);
    }
  }
  process.exit(0);
}

main().catch((e) => {
  console.error('probe error:', e);
  process.exit(1);
});
