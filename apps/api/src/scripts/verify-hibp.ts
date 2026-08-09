/**
 * Live end-to-end check for the HIBP providers + breach-catalogue enrichment, using HIBP's
 * public TEST key (`00000000000000000000000000000000`) and the KEYLESS catalogue endpoints.
 * It hits the REAL HIBP API but only against canned `hibp-integration-tests.com` accounts and
 * public catalogue data, so it spends no real quota and needs no paid subscription. It proves
 * OUR providers' headers/HTTP handling/mapping AND the enrichment→footprint chain end-to-end —
 * the vitest unit tests only mock `fetch`.
 *
 * NOT part of vitest/CI (it makes network calls). Run on demand:
 *   pnpm --filter @twinid/api verify:hibp
 *
 * Docs: https://haveibeenpwned.com/API/v3#TestAPIKey
 */
import { HibpBreachProvider } from '../shared/providers/hibp.js';
import { HibpBreachCatalogProvider } from '../shared/providers/hibp-catalog.js';
import type { BreachRecord } from '../shared/providers/interfaces.js';
import { enrichBreach } from '../modules/discovery/breach-enrich.js';
import { assembleFootprintGraph, type FootprintFinding } from '../modules/discovery/footprint.js';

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
  check('  breachName = canonical Name (Adobe)', exists[0]?.breachName === 'Adobe', exists[0]?.breachName ?? '—');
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
  await pause();
  console.log('  latestBreach()     →', latest ? `${latest.title} (added most recently)` : 'null');
  check('latestBreach returns a named breach', !!latest?.name, latest?.name ?? '—');

  console.log('\n── end-to-end: test-key breach → catalogue enrich → footprint ──');

  const slRecords = await lookup('stealer-log');
  const slRec = slRecords[0];
  check('stealer-log account returns a breach', !!slRec, slRec?.breachName ?? '—');
  const slMeta = slRec ? await catalog.getBreach(slRec.breachName) : null;
  await pause();
  check('  catalogue resolves it by canonical Name + flags stealer log', slMeta?.isStealerLog === true, slMeta?.name ?? 'null');

  if (slRec) {
    const enriched = enrichBreach(slRec, slMeta);
    console.log('  enriched finding   →', enriched.snippet);
    const finding: FootprintFinding = {
      id: 'f1',
      sourceName: enriched.displayName,
      sourceType: 'breach',
      sourceUrl: 'https://haveibeenpwned.com/',
      snippet: enriched.snippet,
      riskScore: 90,
      ownershipStatus: 'confirmed',
      entities: [{ entityType: 'email', entityValue: `stealer-log@${DOMAIN}` }],
    };
    const graph = assembleFootprintGraph([finding], 'You');
    const attrLabels = graph.nodes.filter((n) => n.type === 'attribute').map((n) => n.label);
    console.log('  footprint attributes →', attrLabels.join(' · ') || '(none)');
    check('  graph surfaces "Credentials stolen by malware"', attrLabels.includes('Credentials stolen by malware'));
    check('  graph surfaces "Password leaked"', attrLabels.includes('Password leaked'));
  }

  console.log(
    `\n${failures === 0 ? '✓ PASS' : `✗ FAIL (${failures} check(s))`} — HIBP breach + catalogue + enrichment verified end-to-end.`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
