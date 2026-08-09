import { defineConfig, configDefaults } from 'vitest/config';

/**
 * Default (unit) test run: excludes *.db.test.ts, which need a migrated Postgres.
 * Those run in CI's integration job (with a DB) via `pnpm test:db`. Keeping unit
 * tests DB-free means `pnpm -r test` / the CI quality job stays fast and hermetic.
 */
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, '**/*.db.test.ts'],
  },
});
