import { DuckDuckGoSearchProvider } from '../shared/providers/search.js';
import { verifyResultSignals } from '../modules/discovery/normalize.js';

/**
 * Live smoke of the real DuckDuckGo search adapter + the match-verification stage.
 * Run: pnpm --filter @twinid/api exec tsx src/scripts/verify-search.ts
 */
async function main(): Promise<void> {
  const provider = new DuckDuckGoSearchProvider();

  const results = await provider.search('OpenAI ChatGPT', { limit: 5 });
  console.log(`✓ DuckDuckGo returned ${results.length} real results:`);
  for (const r of results.slice(0, 5)) {
    console.log(`  · ${r.url}`);
    console.log(`    ${(r.title ?? '').slice(0, 80)}`);
  }
  if (results.length === 0) throw new Error('no results from DuckDuckGo');

  // Match verification against real content: does "OpenAI" actually appear?
  const verified = verifyResultSignals(
    [{ type: 'name_full', value: 'OpenAI' }],
    `${results[0]!.title ?? ''} ${results[0]!.snippet ?? ''}`,
  );
  console.log(`\n✓ match verification on real content: ${verified.length ? 'signal present' : 'not present'}`);

  // A site: filter — real broker/site scoping.
  const site = await provider.search('privacy', { siteFilter: 'wikipedia.org', limit: 3 });
  console.log(`\n✓ site-filtered search (wikipedia.org): ${site.length} results`);
  for (const r of site.slice(0, 3)) console.log(`  · ${r.url}`);

  console.log('\n🎉 real search adapter verified');
  process.exit(0);
}

main().catch((err) => {
  console.error('\n❌ SEARCH VERIFY FAILED');
  console.error(err);
  process.exit(1);
});
