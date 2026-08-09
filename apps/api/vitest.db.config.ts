import { defineConfig } from 'vitest/config';

/** DB-backed integration tests (need a migrated Postgres + FIELD_ENCRYPTION_KEY). */
export default defineConfig({
  test: {
    include: ['**/*.db.test.ts'],
  },
});
