import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema/index.js';

const connectionString =
  process.env.DATABASE_URL ?? 'postgresql://twinid:twinid@localhost:5433/twinid';

// Single shared connection pool for the app.
const client = postgres(connectionString, { max: 10 });

export const db = drizzle(client, { schema });
export { schema };
export type Db = typeof db;
export * as directory from './directory/index.js';
