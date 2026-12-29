import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const connectionString =
  process.env.DATABASE_URL ?? 'postgresql://twinid:twinid@localhost:5433/twinid';

async function main() {
  const client = postgres(connectionString, { max: 1 });
  const db = drizzle(client);
  // Enable required extensions before applying generated migrations.
  await client`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`;
  // pgvector is reserved for later use; no table depends on it yet. A Postgres build
  // without it (for example the self-contained one used by scripts/local-native.mjs)
  // can still run everything, so its absence is a warning, not a failure.
  try {
    await client`CREATE EXTENSION IF NOT EXISTS vector`;
  } catch (err) {
    console.warn(`pgvector is not available on this Postgres (${(err as Error).message}); continuing without it.`);
  }
  await migrate(db, { migrationsFolder: './migrations' });
  await client.end();
  console.log('Migrations applied.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
