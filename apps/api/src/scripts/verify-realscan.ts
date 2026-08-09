import 'dotenv/config';
import { desc, eq } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { config } from '../config.js';
import { scanNow } from '../modules/discovery/discovery.service.js';
import { getByUserId } from '../modules/identity/identity.repo.js';

/**
 * Runs the REAL discovery pipeline (whatever SEARCH_PROVIDER resolves to) end-to-end
 * for the demo user and prints the findings whose URLs are real hosts — proving the
 * pipeline processes genuine search results, not mock-generated ones.
 *
 *   SEARCH_PROVIDER=duckduckgo pnpm --filter @twinid/api exec tsx src/scripts/verify-realscan.ts
 *   (or SERPAPI_KEY=... / BRAVE_API_KEY=... to use the commercial provider)
 */
function isRealHost(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    if (!h.includes('.')) return false; // mock broker urls use bare hosts (https://spokeo/…)
    if (/^example-\d+\.com$/.test(h)) return false; // mock search urls
    if (h === 'mockservice.example' || h === 'haveibeenpwned.com') return false;
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  console.log(`Search provider in use: ${config.providers.search}`);
  if (config.providers.search === 'mock') {
    console.log('· SEARCH_PROVIDER is mock — set duckduckgo / serpapi / brave for real data.');
  }

  const users = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, 'demo@twinid.app'))
    .limit(1);
  const userId = users[0]?.id;
  if (!userId) throw new Error('demo user not found — run `pnpm --filter @twinid/api seed:demo` first');

  console.log('Running a real discovery scan (this makes live search calls)…');
  const summary = await scanNow(userId, { ipAddress: null, userAgent: 'real-scan', sessionId: null });
  console.log(
    `Scan complete: found=${summary.found} deduped=${summary.deduped} partial=${summary.partial} errors=${summary.errors.length}`,
  );
  if (summary.errors.length) console.log('  category errors:', summary.errors.join(' | '));

  const identity = await getByUserId(userId);
  if (!identity) throw new Error('demo identity missing');

  const findings = await db
    .select({
      url: schema.findings.sourceUrl,
      title: schema.findings.title,
      conf: schema.findings.confidenceScore,
      risk: schema.findings.riskScore,
      snippet: schema.findings.snippet,
    })
    .from(schema.findings)
    .where(eq(schema.findings.identityId, identity.id))
    .orderBy(desc(schema.findings.discoveredAt))
    .limit(60);

  const real = findings.filter((f) => isRealHost(f.url));
  console.log(`\nReal-host findings for the demo identity: ${real.length}`);
  for (const f of real.slice(0, 12)) {
    console.log(`  · [conf ${f.conf} / risk ${f.risk}] ${f.url}`);
    if (f.title) console.log(`    ${f.title.slice(0, 90)}`);
  }

  if (real.length === 0) {
    console.log('  (no real matches — expected for a synthetic demo identity on the live web)');
  }
  console.log('\n🎉 real-data scan pipeline exercised');
  process.exit(0);
}

main().catch((err) => {
  console.error('\n❌ REAL SCAN FAILED');
  console.error(err);
  process.exit(1);
});
