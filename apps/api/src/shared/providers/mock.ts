import { createHash } from 'node:crypto';
import type {
  AccountDiscoveryProvider,
  AccountHit,
  BreachProvider,
  BreachRecord,
  EmailMessage,
  EmailProvider,
  ScreenshotProvider,
  ScreenshotResult,
  SearchKind,
  SearchOptions,
  SearchProvider,
  SearchResult,
} from './interfaces.js';

/**
 * Deterministic, offline mock providers for local dev, tests, and CI. They satisfy
 * the provider contracts (including the §4 guardrails: no social crawling, no
 * passwords) so the whole pipeline runs without external API keys. Real providers
 * (SerpAPI, Browserless, HIBP, Postmark) drop in behind the same interfaces.
 */

export class MockSearchProvider implements SearchProvider {
  async search(query: string, opts: SearchOptions = {}): Promise<SearchResult[]> {
    if (opts.kind) return mockRecordResults(query, opts.kind, opts.siteFilter).slice(0, opts.limit ?? 5);
    const limit = opts.limit ?? 5;
    const seed = createHash('sha256').update(query + (opts.siteFilter ?? '')).digest();
    const results: SearchResult[] = [];
    for (let i = 0; i < limit; i++) {
      const n = seed[i % seed.length]!;
      const host = opts.siteFilter ?? `example-${n % 7}.com`;
      results.push({
        url: `https://${host}/result/${n}-${i}`,
        title: `Public mention for "${query.replace(/"/g, '')}" (#${i + 1})`,
        snippet: `Mock snippet referencing ${query}. No real data.`,
        sourceType: opts.siteFilter ? 'forum' : 'search_engine',
      });
    }
    return results;
  }
}

// ── Property / business record mocks ──────────────────────────────────────────
//
// Deterministic, realistic-looking records for the offline demo. They only ever echo
// what the query already contains (the user's own address, name and business) — no
// other people (co-owners, officers, neighbours) are invented, because TwinID never
// extracts or stores them.

const STATE_NAMES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas',
  KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts',
  MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico',
  NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma',
  OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const num = (s: string, mod = 1_000_000) => createHash('sha256').update(s).digest().readUInt32BE(0) % mod;

/** Split a mock query into its quoted phrases and the remaining bare words. */
function parseQuery(query: string): { quoted: string[]; rest: string[] } {
  const quoted = [...query.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
  const rest = query.replace(/"[^"]*"/g, ' ').split(/\s+/).filter(Boolean);
  return { quoted, rest };
}

function mockRecordResults(query: string, kind: SearchKind, siteFilter?: string): SearchResult[] {
  const { quoted, rest } = parseQuery(query);
  const site = siteFilter?.toLowerCase().replace(/^www\./, '');
  const st = rest.find((w) => /^[A-Z]{2}$/.test(w) && STATE_NAMES[w]) ?? 'TX';
  const stateName = STATE_NAMES[st] ?? st;
  const cityWords = rest.filter((w) => !(/^[A-Z]{2}$/.test(w) && STATE_NAMES[w]));
  const city = cityWords.join(' ') || 'Springfield';
  const r = (url: string, title: string, snippet: string): SearchResult => ({ url, title, snippet, sourceType: 'search_engine' });

  switch (kind) {
    case 'property': {
      const street = quoted[0] ?? '';
      const where = `${street}, ${city}`;
      const id = num(`${street}|${city}`);
      if (site === 'zillow.com') {
        return [r(`https://www.zillow.com/homedetails/${slug(where)}/${id}_zpid/`, `${where} | Zillow`, `${where} — home details, sale history and property tax history from public records.`)];
      }
      if (site === 'propertyshark.com') {
        return [r(`https://www.propertyshark.com/mason/Property/${id}/${slug(where)}/`, `${where} — property report`, `Property report for ${where}: owner of record, sale price, mortgage and tax assessment.`)];
      }
      if (site) return [];
      return [
        r(
          `https://assessor.${slug(city)}county.gov/parcel/${id}`,
          `${where} — property tax and ownership record`,
          `County assessor record for ${where}: owner of record, assessed value, tax year 2025 and deed history.`,
        ),
        r(
          `https://www.redfin.com/${st}/${slug(city)}/${slug(street)}/home/${id}`,
          `${where} — owner and sale history`,
          `${where}. Last sold in 2019. Sale history, property tax history and estimated value.`,
        ),
      ];
    }
    case 'property_owner': {
      const [street = '', name = ''] = quoted;
      if (site) return [];
      const where = `${street}, ${city}`;
      return [
        r(
          `https://blockshopper.com/${st.toLowerCase()}/${slug(city)}/property/${num(where)}/${slug(street)}`,
          `${where} — owner and sale history`,
          `Deed record: ${name} purchased ${where} in 2019. Sale price, deed date and property tax history.`,
        ),
      ];
    }
    case 'tax_lien':
      return []; // the demo profile has no lien records
    case 'business': {
      const name = quoted[0] ?? '';
      if (site) return [];
      return [
        r(
          `https://www.sos.${st.toLowerCase()}.gov/business/${slug(name)}`,
          `${name} — ${stateName} business registration`,
          `${name}. Entity status: Active. Formation date: 2018-03-14. Filing number ${num(name, 100_000_000)}. Registered agent and governing persons are listed on the state filing.`,
        ),
      ];
    }
    case 'business_agent': {
      const name = quoted[0] ?? '';
      if (site && site !== 'opencorporates.com') return [];
      return [
        r(
          `https://opencorporates.com/companies/us_${st.toLowerCase()}/${num(name, 100_000_000)}`,
          `${name} :: ${stateName} (US) :: OpenCorporates`,
          `${name}. Company number ${num(name, 100_000_000)}. Status: Active. Registered agent and officers from the ${stateName} Secretary of State.`,
        ),
      ];
    }
    case 'business_officer': {
      const [person = '', name = ''] = quoted;
      if (site && site !== 'bizapedia.com') return [];
      return [
        r(
          `https://www.bizapedia.com/${st.toLowerCase()}/${slug(name)}.html`,
          `${name} | Bizapedia`,
          `${name} is a ${stateName} limited liability company. Managing member: ${person}. Filed 2018-03-14.`,
        ),
      ];
    }
    case 'business_address': {
      const [name = '', street = ''] = quoted;
      if (site) return [];
      return [
        r(
          `https://www.sos.${st.toLowerCase()}.gov/business/${slug(name)}/annual-report-2024`,
          `${name} — 2024 annual report (public filing)`,
          `${name} annual report. Principal office and mailing address: ${street}. Filed with the ${stateName} Secretary of State.`,
        ),
      ];
    }
  }
}

export class MockScreenshotProvider implements ScreenshotProvider {
  async capture(url: string): Promise<ScreenshotResult> {
    const hash = createHash('sha256').update(`screenshot:${url}`).digest('hex');
    return {
      storageUrl: `mock-s3://twinid-evidence/${hash}.png`,
      hash,
      capturedAt: new Date().toISOString(),
    };
  }
}

export class MockBreachProvider implements BreachProvider {
  async lookupEmail(email: string): Promise<BreachRecord[]> {
    // Deterministic: emails whose local part length is even "appear" in a breach.
    const local = email.split('@')[0] ?? '';
    if (local.length % 2 !== 0) return [];
    const records: BreachRecord[] = [
      {
        breachName: 'MockServiceBreach2021',
        dateAdded: '2021-06-01T00:00:00Z',
        dataClasses: ['Email addresses', 'Usernames'], // never passwords
        email,
        domain: 'mockservice.example', // the real breached site
      },
    ];
    // Local part length divisible by 4: also a (fictional) tax-preparation breach whose
    // data classes include a government ID number — exercises government-ID exposure.
    if (local.length % 4 === 0) {
      records.push({
        breachName: 'MockTaxPrepBreach2023',
        dateAdded: '2023-02-14T00:00:00Z',
        // HIBP data-class labels (category names only, never values).
        dataClasses: ['Email addresses', 'Names', 'Physical addresses', 'Social security numbers'],
        email,
        domain: 'taxprep-mock.example',
      });
    }
    return records;
  }
}

/** ACCOUNT_PROVIDER=none — account discovery switched off; reports nothing (never fabricates). */
export class NoopAccountDiscoveryProvider implements AccountDiscoveryProvider {
  readonly live = false;
  async discoverAccounts(): Promise<AccountHit[]> {
    return [];
  }
}

export class MockAccountDiscoveryProvider implements AccountDiscoveryProvider {
  readonly live = false;
  async discoverAccounts(email: string): Promise<AccountHit[]> {
    // Deterministic offline stand-in: derive a small, stable set from the address so
    // tests and CI exercise the endpoint without spawning the real holehe CLI.
    const local = email.split('@')[0] ?? '';
    if (local.length % 2 !== 0) return [];
    return [
      { site: 'twitter.com', category: 'social', url: 'https://twitter.com' },
      { site: 'eventbrite.com', category: 'events', url: 'https://eventbrite.com' },
      { site: 'lastpass.com', category: 'security', url: 'https://lastpass.com' },
    ];
  }
}

export class MockEmailProvider implements EmailProvider {
  public readonly sent: EmailMessage[] = [];
  async send(message: EmailMessage): Promise<{ id: string }> {
    this.sent.push(message);
    // Visible in dev logs so verification/reset links are testable without a real ESP.
    // eslint-disable-next-line no-console
    console.log(
      `[mock-email] to=${message.to}${message.cc ? ` cc=${message.cc}` : ''}${message.replyTo ? ` replyTo=${message.replyTo}` : ''} subject="${message.subject}"`,
    );
    return { id: createHash('sha256').update(JSON.stringify(message)).digest('hex').slice(0, 16) };
  }
}
