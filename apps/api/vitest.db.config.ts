import { defineConfig } from 'vitest/config';

/**
 * DB-backed integration tests (need a migrated Postgres + FIELD_ENCRYPTION_KEY).
 * Files run one at a time: they share one database, and the account purge sweeps
 * EVERY past-due account, so a purge in one file must not race another file's
 * deliberately-failing purge.
 */
export default defineConfig({
  test: {
    include: ['**/*.db.test.ts'],
    fileParallelism: false,
  },
});
