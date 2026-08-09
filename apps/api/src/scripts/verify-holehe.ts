import 'dotenv/config';
import { getAccountDiscoveryProvider } from '../shared/providers/factory.js';

/**
 * Dev-real proof of the account-discovery provider: resolves the configured provider
 * (holehe when ACCOUNT_PROVIDER=holehe) and runs a live lookup against a throwaway
 * address. Spawns the holehe CLI, so it only works where Python + holehe are installed.
 */
async function main() {
  const provider = getAccountDiscoveryProvider();
  console.log(`provider: ${provider.constructor.name}  live: ${provider.live}`);
  const email = process.argv[2] ?? 'test@gmail.com';
  console.log(`Looking up account footprint for ${email} …`);
  const hits = await provider.discoverAccounts(email);
  console.log(`\n✓ ${hits.length} services where this email is registered:`);
  for (const h of hits) {
    console.log(`   · ${h.site}${h.category ? `  [${h.category}]` : ''}  → ${h.url}`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('ERR:', err.message);
  process.exit(1);
});
