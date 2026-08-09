import type { Config } from 'drizzle-kit';

export default {
  // Point at the COMPILED schema. drizzle-kit loads schema via CJS require, which
  // can't rewrite the NodeNext `.js` import suffixes in our .ts sources; the emitted
  // dist/*.js files resolve those imports against real .js files. `pnpm generate`
  // runs `tsc` first. See BUILD_PLAN.md.
  schema: './dist/schema/*.js',
  out: './migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgresql://twinid:twinid@localhost:5433/twinid',
  },
} satisfies Config;
