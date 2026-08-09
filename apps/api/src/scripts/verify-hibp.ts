/**
 * Live integration check for the HIBP providers using HIBP's public TEST key
 * (`00000000000000000000000000000000`) and the KEYLESS breach-catalogue endpoints. It hits
 * the REAL HIBP API but only against canned `hibp-integration-tests.com` accounts and public
 * catalogue data, so it spends no real quota and needs no paid subscription. It proves OUR
 * providers' headers, HTTP handling, and field mapping work end-to-end — the vitest unit
 * tests only mock `fetch`.
 *
 * NOT part of vitest/CI (it makes network calls). Run on demand:
 *   pnpm --filter @twinid/api verify:hibp
 *
 * Docs: https://haveibeenpwned.com/API/v3#TestAPIKey
 */
import { HibpBreachProvider } from '../shared/providers/hibp.js';
import { HibpBreachCatalogProvider } from '../shared/providers/hibp-catalog.js';
import type { BreachRecord } from '../shared/providers/interfaces.js';

const TEST_KEY = '00000000000000000000000000000000';
const DOMAIN = 'hibp-integration-tests.com';
const provider = new HibpBreachProvider(TEST_KEY);
const catalog = new HibpBreachCatalogProvider();

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

/**
 * GUARDRAIL assertion (brief §3): the response may legitimately carry the category LABEL
 * "Passwords", but must never carry an actual password VALUE field.
 */
function noPasswordMaterial(value: unknown): boolean {
  const blob = JSON.stringify(value);
  return !/"password"\s*:|passwordhash|"plaintext"/i.test(blob);
}

const pause = () => new Promise((r) => setTimeout(r, 1700)); // respect HIBP's ~1 req/1.5s tier

async function lookup(alias: string): Promise<BreachRecord[]> {
  const out = await provider.lookupEmail(`${alias}@${DOMAIN}`);
  await pause();
  return out;
}

async function main(): Promise<void> {
  console.log('── breachedAccount (authed, test key) ──────────────────');

  const exists = await lookup('account-exists');
  console.log('  account-exists    →', JSON.stringify(exists));
  check('account-exists returns exactly 1 breach', exists.length === 1, `got ${exists.length}`);
  check('  breachName mapped (Adobe)', exists[0]?.breachName === 'Adobe', exists[0]?.breachName ?? '—');
  check('  domain = real breached site (adobe.com)', exists[0]?.domain === 'adobe.com', exists[0]?.domain ?? '—');
  check('  dataClasses are labels incl. "Passwords"', !!exists[0]?.dataClasses.includes('Passwords'));
  check('  GUARDRAIL: no password material leaked', noPasswordMaterial(exists));

  const multi = await lookup('multiple-breaches');
  console.log('  multiple-breaches →', multi.map((b) => `${b.breachName} (${b.domain ?? '—'})`).join(', '));
  check('multiple-breaches returns 3 breaches', multi.length === 3, `got ${multi.length}`);
  check('  three distinct real domains mapped', new Set(multi.map((b) => b.domain)).size === 3);
  check('  GUARDRAIL: no password material leaked', noPasswordMaterial(multi));

  const none = await lookup('not-active-breach');
  check('not-active-breach → [] (404 handled as "no breaches")', none.length === 0, `got ${none.length}`);

  console.log('\n── breach catalogue (KEYLESS — /breach, /latestBreach) ──');

  const adobe = await catalog.getBreach('Adobe');
  await pause();
  console.log(
    '  getBreach("Adobe") →',
    adobe ? `${adobe.title} · ${adobe.pwnCount.toLocaleString()} accounts · [${adobe.dataClasses.join(', ')}]` : 'null',
  );
  check('catalogue maps Adobe (keyless)', adobe?.title === 'Adobe', adobe?.title ?? '—');
  check('  real domain + prevalence', adobe?.domain === 'adobe.com' && (adobe?.pwnCount ?? 0) > 0);
  check('  data classes incl. "Passwords" (label)', !!adobe?.dataClasses.includes('Passwords'));
  check('  description is plain text (HTML stripped)', !!adobe && adobe.description.length > 0 && !/[<>]/.test(adobe.description));
  check('  GUARDRAIL: no password material leaked', noPasswordMaterial(adobe));

  const missing = await catalog.getBreach('__nonexistent-breach__');
  await pause();
  check('unknown breach → null (404)', missing === null);

  const latest = await catalog.latestBreach();
  console.log('  latestBreach()     →', latest ? `${latest.title} (added most recently)` : 'null');
  check('latestBreach returns a named breach', !!latest?.name, latest?.name ?? '—');

  console.log(
    `\n${failures === 0 ? '✓ PASS' : `✗ FAIL (${failures} check(s))`} — HIBP breach + catalogue providers verified against the live API.`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
