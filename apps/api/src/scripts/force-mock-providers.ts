/**
 * Imported FIRST (right after dotenv) by the dev scripts — smoke + seed — so they
 * always run on deterministic MOCK providers regardless of any real API keys in
 * .env. This keeps the smoke reproducible and, critically, stops a manual `smoke`
 * or `seed:demo` from silently spending your paid SerpAPI / HIBP quota (a single
 * scan fires ~50 search queries). The real app (src/main.ts) is unaffected and uses
 * whatever provider its keys/config select.
 *
 * Order matters: this must be imported before config.ts is first evaluated.
 */
process.env.SEARCH_PROVIDER = 'mock';
process.env.BREACH_PROVIDER = 'mock';
process.env.SCREENSHOT_PROVIDER = 'mock';
process.env.EMAIL_PROVIDER = 'mock';
process.env.ACCOUNT_PROVIDER = 'mock'; // never spawn the holehe CLI from smoke/seed
delete process.env.SERPAPI_KEY;
delete process.env.BRAVE_API_KEY;
delete process.env.HIBP_API_KEY;
delete process.env.HOLEHE_PATH;
delete process.env.EMAILREP_API_KEY;
// The dev-only "Coming soon" preview turns capabilities off; smoke/seed exercise them all.
delete process.env.FEATURES_SIMULATE_PRODUCTION;
