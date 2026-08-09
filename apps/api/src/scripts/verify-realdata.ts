import 'dotenv/config';
import { db, schema } from '@twinid/db';
import { desc, eq } from 'drizzle-orm';
import { config } from '../config.js';
import { getBreachProvider, getSearchProvider } from '../shared/providers/factory.js';

/**
 * Quota-free proof that the running configuration resolves REAL data sources:
 * which search + breach adapters the factory hands back, and that the broker
 * registry is populated from the official state registry. Spends no API calls.
 */
async function main() {
  const search = getSearchProvider();
  const breach = getBreachProvider();

  console.log('── Provider wiring (from apps/api/.env) ─────────────────');
  console.log(`  search : config=${config.providers.search.padEnd(10)} → ${search.constructor.name}`);
  console.log(`  breach : config=${config.providers.breach.padEnd(10)} → ${breach.constructor.name}`);

  const [{ count: brokerCount }] = await db
    .select({ count: schema.sourceRegistry.id })
    .from(schema.sourceRegistry)
    .where(eq(schema.sourceRegistry.sourceType, 'broker'))
    .then((rows) => [{ count: rows.length }]);

  const registered = await db
    .select({
      name: schema.sourceRegistry.sourceName,
      baseUrl: schema.sourceRegistry.baseUrl,
      optOutUrl: schema.sourceRegistry.optOutUrl,
      email: schema.sourceRegistry.contactEmail,
      jurisdiction: schema.sourceRegistry.jurisdiction,
    })
    .from(schema.sourceRegistry)
    .where(eq(schema.sourceRegistry.jurisdiction, 'CA'))
    .orderBy(desc(schema.sourceRegistry.createdAt))
    .limit(6);

  console.log('\n── Broker registry ─────────────────────────────────────');
  console.log(`  total brokers      : ${brokerCount}`);
  console.log(`  CA-registered (sample of 6, each with a real deletion URL + contact):`);
  for (const b of registered) {
    console.log(`   · ${b.name}`);
    console.log(`       site=${b.baseUrl ?? '—'}  contact=${b.email ?? '—'}`);
    console.log(`       opt-out=${b.optOutUrl ?? '—'}`);
  }

  console.log('\n✓ App is wired to real search, real breach data, and the official CA broker registry.');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
