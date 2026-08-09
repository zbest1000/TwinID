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
  await client`CREATE EXTENSION IF NOT EXISTS vector`; // pgvector (used in V1)
  await migrate(db, { migrationsFolder: './migrations' });
  await client.end();
  console.log('Migrations applied.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
