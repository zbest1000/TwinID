// Production build: bundles the API and the worker into self-contained ESM files.
//
// The workspace packages (@twinid/db, @twinid/shared, @twinid/jobs) are consumed as
// TypeScript sources in development (tsx, vitest, Next). Plain `node` cannot load them:
// their relative imports use `.js` specifiers that only resolve to `.ts` under a
// TypeScript-aware loader, so `node dist/main.js` used to crash at startup. Bundling
// inlines those packages; every npm dependency stays external and is loaded from
// node_modules as usual.
import { cpSync, mkdirSync, readFileSync } from 'node:fs';
import { build } from 'esbuild';

// Only the API's own dependencies are left external: they are what the production
// image installs next to dist/. Anything a workspace package pulls in on its own
// (for example the Postgres driver used by @twinid/db) is bundled with it.
const own = new Set(Object.keys(JSON.parse(readFileSync('package.json', 'utf8')).dependencies ?? {}));
const packageName = (spec) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);

const externalNpm = {
  name: 'external-npm',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.path.startsWith('node:')) return undefined;
      const name = packageName(args.path);
      if (name.startsWith('@twinid/') || !own.has(name)) return undefined;
      return { path: args.path, external: true };
    });
  },
};

await build({
  entryPoints: ['src/main.ts', 'src/worker.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  logLevel: 'info',
  plugins: [externalNpm],
});

// @twinid/db reads its broker-directory snapshot relative to its own module URL
// (../seed/data). Once bundled, that URL is dist/, so ship the data file beside it.
mkdirSync('seed/data', { recursive: true });
cpSync('../../packages/db/src/seed/data/workbook-brokers.json', 'seed/data/workbook-brokers.json');
