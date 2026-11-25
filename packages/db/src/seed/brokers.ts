import { and, eq, isNull } from 'drizzle-orm';
import { db, schema } from '../index.js';

/**
 * Seeds the source registry with a curated US data-broker opt-out directory (35,
 * modeled on public directories like DeleteMe's) plus the non-broker source-type
 * rows. These 35 carry hand-verified, self-serve opt-out URLs for the best-known
 * people-search brokers.
 *
 * For REAL breadth, run `import-registry-brokers.ts`, which loads the official
 * California DELETE Act registry (500+ registered brokers with state-recorded
 * websites, privacy-contact emails, and CCPA deletion URLs). It enriches these
 * curated rows in place rather than duplicating them.
 *
 * URLs and opt-out paths change frequently; verify each before relying on it.
 * This list is a starting point, not legal or operational advice.
 */
// Curated US data-broker opt-out directory. Modeled on public opt-out directories
// (e.g. the DeleteMe Data Broker Opt-Out Directory, which maps 750+ brokers): each
// entry is a broker + its self-serve removal URL so the action workflow can generate
// exact, broker-specific instructions. This is a high-value subset; the registry is
// meant to grow toward full directory coverage. URLs change — verify before relying.
const brokers = [
  { sourceName: 'Spokeo', optOutUrl: 'https://www.spokeo.com/optout' },
  { sourceName: 'Whitepages', optOutUrl: 'https://www.whitepages.com/suppression-requests' },
  { sourceName: 'BeenVerified', optOutUrl: 'https://www.beenverified.com/app/optout/search' },
  { sourceName: 'Intelius', optOutUrl: 'https://www.intelius.com/opt-out' },
  { sourceName: 'TruePeopleSearch', optOutUrl: 'https://www.truepeoplesearch.com/removal' },
  { sourceName: 'PeopleFinders', optOutUrl: 'https://www.peoplefinders.com/opt-out' },
  { sourceName: 'Radaris', optOutUrl: 'https://radaris.com/page/how-to-remove' },
  { sourceName: 'MyLife', optOutUrl: 'https://www.mylife.com/ccpa/index.pubview' },
  { sourceName: 'PeekYou', optOutUrl: 'https://www.peekyou.com/about/contact/optout/' },
  { sourceName: 'US Search', optOutUrl: 'https://www.ussearch.com/opt-out/' },
  { sourceName: 'FastPeopleSearch', optOutUrl: 'https://www.fastpeoplesearch.com/removal' },
  { sourceName: 'InstantCheckmate', optOutUrl: 'https://www.instantcheckmate.com/opt-out/' },
  { sourceName: 'TruthFinder', optOutUrl: 'https://www.truthfinder.com/opt-out/' },
  { sourceName: 'PublicDataUSA', optOutUrl: 'https://publicdatausa.com/remove.php' },
  { sourceName: 'Nuwber', optOutUrl: 'https://nuwber.com/removal/link' },
  { sourceName: 'ThatsThem', optOutUrl: 'https://thatsthem.com/optout' },
  { sourceName: 'FamilyTreeNow', optOutUrl: 'https://www.familytreenow.com/optout' },
  { sourceName: 'SmartBackgroundChecks', optOutUrl: 'https://www.smartbackgroundchecks.com/optout' },
  { sourceName: 'AdvancedBackgroundChecks', optOutUrl: 'https://www.advancedbackgroundchecks.com/removal' },
  { sourceName: 'SearchPeopleFree', optOutUrl: 'https://www.searchpeoplefree.com/opt-out' },
  { sourceName: 'USPhoneBook', optOutUrl: 'https://www.usphonebook.com/opt-out' },
  { sourceName: 'ClustrMaps', optOutUrl: 'https://clustrmaps.com/bl/opt-out' },
  { sourceName: 'CheckPeople', optOutUrl: 'https://www.checkpeople.com/opt-out' },
  { sourceName: 'PeopleSmart', optOutUrl: 'https://www.peoplesmart.com/optout-signup' },
  { sourceName: 'Addresses.com', optOutUrl: 'https://www.addresses.com/optout.php' },
  { sourceName: 'Zabasearch', optOutUrl: 'https://www.zabasearch.com/block_records/' },
  { sourceName: 'Pipl', optOutUrl: 'https://pipl.com/personal-information-removal-request' },
  { sourceName: 'LexisNexis', optOutUrl: 'https://optout.lexisnexis.com/' },
  { sourceName: 'Acxiom', optOutUrl: 'https://isapps.acxiom.com/optout/optout.aspx' },
  { sourceName: 'Epsilon', optOutUrl: 'https://www.epsilon.com/us/consumer-information/privacy-and-data' },
  { sourceName: 'Oracle Data Cloud', optOutUrl: 'https://datacloudoptout.oracle.com/' },
  { sourceName: 'PeopleConnect', optOutUrl: 'https://www.peopleconnect.us/optout/' },
  { sourceName: 'Verecor', optOutUrl: 'https://verecor.com/optout' },
  { sourceName: 'GoLookUp', optOutUrl: 'https://golookup.com/optout' },
  { sourceName: 'Dataveria', optOutUrl: 'https://dataveria.com/ng/control/privacy' },
];

// Opt-out method knowledge (the actionable half of a removal). These are FACTS about
// how each broker's own opt-out works — the common case is a self-serve web form — not
// copied from any third party's curated notes. Default 'form'; overrides where known.
const METHOD_OVERRIDES: Record<string, string> = {
  MyLife: 'phone',
};
const METHOD_NOTE: Record<string, string> = {
  form: 'Self-serve web opt-out at the listed URL; typically confirmed by email or phone.',
  phone: 'Opt out by phone or email to the broker; expect a slower, manual process.',
};

// Property and business record sources. Removal metadata is deliberately conservative:
// where we could not confirm an opt-out URL it is null, and removalSupported is true
// only where the site is known to act on removal requests. These records are often
// copies of public records that cannot be removed at all — the notes say so plainly.
// The two generic rows (no single website) must keep these exact names; the API matches
// government-hosted results to them (apps/api/src/modules/discovery/public-records.ts).
type RecordSource = {
  sourceName: string;
  sourceType: 'property_record' | 'business_record';
  baseUrl: string | null;
  removalSupported: boolean;
  optOutUrl: string | null;
  optOutMethod: string | null;
  requiresId: boolean | null;
  riskCategory: string;
  removalNotes: string;
};
const RECORD_SOURCES: RecordSource[] = [
  // ── Property ──────────────────────────────────────────────────────────────
  {
    sourceName: 'County assessor / recorder (public record)',
    sourceType: 'property_record',
    baseUrl: null,
    removalSupported: false,
    optOutUrl: null,
    optOutMethod: null,
    requiresId: null,
    riskCategory: 'public_record',
    removalNotes:
      'County assessor and recorder offices keep ownership, deed and property-tax records. They are public by law and cannot be removed. Some states let people who qualify (for example survivors of domestic violence, or judges and police officers) shield their address through an address confidentiality program or a records-redaction request.',
  },
  {
    sourceName: 'Zillow',
    sourceType: 'property_record',
    baseUrl: 'https://www.zillow.com',
    removalSupported: false,
    optOutUrl: null,
    optOutMethod: 'account',
    requiresId: null,
    riskCategory: 'privacy',
    removalNotes:
      'Zillow keeps a page for most US homes, built from public records and past listings, and does not delete those pages on request. As the owner you can claim the home in a Zillow account to edit its details and ask for listing photos to be taken down.',
  },
  {
    sourceName: 'Redfin',
    sourceType: 'property_record',
    baseUrl: 'https://www.redfin.com',
    removalSupported: false,
    optOutUrl: null,
    optOutMethod: 'account',
    requiresId: null,
    riskCategory: 'privacy',
    removalNotes:
      'Redfin shows home pages built from public records and listing data and does not delete them on request. Owners can claim the home in a Redfin account to update its details; photo removal can be requested through Redfin support.',
  },
  {
    sourceName: 'Realtor.com',
    sourceType: 'property_record',
    baseUrl: 'https://www.realtor.com',
    removalSupported: false,
    optOutUrl: null,
    optOutMethod: 'account',
    requiresId: null,
    riskCategory: 'privacy',
    removalNotes:
      'Realtor.com keeps property pages built from public records and listings and does not delete them on request. Owners can claim the home in a Realtor.com account to edit its details.',
  },
  {
    sourceName: 'BlockShopper',
    sourceType: 'property_record',
    baseUrl: 'https://blockshopper.com',
    removalSupported: false,
    optOutUrl: null,
    optOutMethod: 'email',
    requiresId: null,
    riskCategory: 'privacy',
    removalNotes:
      'BlockShopper publishes buyer and seller names and sale prices from public deed records. We could not confirm a self-serve opt-out. You can write to the site to ask, but it may decline because the deed record itself is public.',
  },
  {
    sourceName: 'PropertyShark',
    sourceType: 'property_record',
    baseUrl: 'https://www.propertyshark.com',
    removalSupported: false,
    optOutUrl: null,
    optOutMethod: 'email',
    requiresId: null,
    riskCategory: 'privacy',
    removalNotes:
      'PropertyShark republishes owner names and sale, mortgage and tax data from public records. We could not confirm a removal process; you can contact the site to ask whether it will hide your name.',
  },
  {
    sourceName: 'Rehold',
    sourceType: 'property_record',
    baseUrl: 'https://rehold.com',
    removalSupported: true,
    optOutUrl: null,
    optOutMethod: 'form',
    requiresId: null,
    riskCategory: 'privacy',
    removalNotes:
      'Rehold lists the residents of an address with their contact details, like a people-search site, and offers an opt-out for resident listings. Use the opt-out or privacy link on the site (we have not verified the exact URL). The address page itself stays.',
  },
  {
    sourceName: 'Homemetry',
    sourceType: 'property_record',
    baseUrl: 'https://homemetry.com',
    removalSupported: true,
    optOutUrl: null,
    optOutMethod: 'form',
    requiresId: null,
    riskCategory: 'privacy',
    removalNotes:
      'Homemetry lists residents and contact details by address and accepts removal requests for resident listings. Use the removal link on the site (we have not verified the exact URL). The address page itself stays.',
  },
  // ── Business ──────────────────────────────────────────────────────────────
  {
    sourceName: 'State business registry (Secretary of State)',
    sourceType: 'business_record',
    baseUrl: null,
    removalSupported: false,
    optOutUrl: null,
    optOutMethod: null,
    requiresId: null,
    riskCategory: 'public_record',
    removalNotes:
      'State business filings (formation documents, annual reports, the registered agent and the principal address) are public records and cannot be removed. To keep your home address off future filings, use a registered agent service and a commercial or virtual business address, then file an amendment. Older filings usually stay visible.',
  },
  {
    sourceName: 'OpenCorporates',
    sourceType: 'business_record',
    baseUrl: 'https://opencorporates.com',
    removalSupported: true,
    optOutUrl: null,
    optOutMethod: 'form',
    requiresId: null,
    riskCategory: 'privacy',
    removalNotes:
      'OpenCorporates republishes official company registry data. It has a request process for removing or redacting personal details such as a home address, and usually expects the official registry record to be corrected first.',
  },
  {
    sourceName: 'Bizapedia',
    sourceType: 'business_record',
    baseUrl: 'https://www.bizapedia.com',
    removalSupported: false,
    optOutUrl: null,
    optOutMethod: null,
    requiresId: null,
    riskCategory: 'privacy',
    removalNotes:
      'Bizapedia republishes state business filings, including officer names and addresses. We could not confirm a removal process. The usual route is to correct the official filing and then ask the site to refresh its copy.',
  },
  {
    sourceName: 'Buzzfile',
    sourceType: 'business_record',
    baseUrl: 'https://www.buzzfile.com',
    removalSupported: false,
    optOutUrl: null,
    optOutMethod: null,
    requiresId: null,
    riskCategory: 'privacy',
    removalNotes:
      'Buzzfile is a business directory built from public and commercial data. Business owners can ask for a listing to be updated; we could not confirm a removal process.',
  },
  {
    sourceName: 'Dun & Bradstreet',
    sourceType: 'business_record',
    baseUrl: 'https://www.dnb.com',
    removalSupported: false,
    optOutUrl: null,
    optOutMethod: 'account',
    requiresId: null,
    riskCategory: 'privacy',
    removalNotes:
      'Dun & Bradstreet keeps business credit files (D-U-N-S records). Owners can update the business details, including the address, through D&B’s own tools; deleting a business record is not generally offered.',
  },
  {
    sourceName: 'SEC EDGAR',
    sourceType: 'business_record',
    baseUrl: 'https://www.sec.gov',
    removalSupported: false,
    optOutUrl: null,
    optOutMethod: null,
    requiresId: null,
    riskCategory: 'public_record',
    removalNotes:
      'Filings on the SEC’s EDGAR system are permanent public records and cannot be removed by request.',
  },
  {
    sourceName: 'Domain registration (WHOIS / RDAP)',
    sourceType: 'business_record',
    baseUrl: 'https://lookup.icann.org',
    removalSupported: false,
    optOutUrl: null,
    optOutMethod: 'account',
    requiresId: null,
    riskCategory: 'privacy',
    removalNotes:
      'Domain registration data can show the registrant’s name, address, phone and email. Most registrars offer a privacy or proxy service that replaces your details with the service’s; turn it on in your registrar account. Copies kept by WHOIS history sites may remain.',
  },
];

async function main() {
  // Snapshot existing rows so seeding is idempotent (there is no unique index on
  // source_name, so a blind insert would duplicate the curated set on every rerun).
  const existing = await db
    .select({
      id: schema.sourceRegistry.id,
      sourceName: schema.sourceRegistry.sourceName,
      optOutUrl: schema.sourceRegistry.optOutUrl,
      optOutMethod: schema.sourceRegistry.optOutMethod,
      removalNotes: schema.sourceRegistry.removalNotes,
    })
    .from(schema.sourceRegistry);
  const byName = new Map(existing.map((e) => [e.sourceName.trim().toLowerCase(), e]));

  let inserted = 0;
  let enriched = 0;
  for (const b of brokers) {
    const method = METHOD_OVERRIDES[b.sourceName] ?? 'form';
    const note = METHOD_NOTE[method];
    if (byName.has(b.sourceName.toLowerCase())) {
      // Enrich EVERY row with this name (pre-idempotency reruns left duplicates) that
      // has no method yet — fill opt-out method + notes without overwriting real data.
      await db
        .update(schema.sourceRegistry)
        .set({ optOutMethod: method, removalNotes: note, removalSupported: true })
        .where(
          and(
            eq(schema.sourceRegistry.sourceName, b.sourceName),
            isNull(schema.sourceRegistry.optOutMethod),
          ),
        );
      enriched++;
    } else {
      await db.insert(schema.sourceRegistry).values({
        sourceName: b.sourceName,
        sourceType: 'broker',
        optOutUrl: b.optOutUrl,
        optOutMethod: method,
        removalNotes: note,
        removalSupported: true,
        recheckIntervalDays: 30,
        riskCategory: 'privacy',
      });
      inserted++;
    }
  }

  // Non-broker source-type anchors used by the discovery pipeline (insert once).
  const sources = [
    { sourceName: 'Search Engine (provider)', sourceType: 'search_engine' },
    { sourceName: 'Forum Index (provider)', sourceType: 'forum' },
    { sourceName: 'Blog/Comment Index (provider)', sourceType: 'blog' },
    { sourceName: 'Have I Been Pwned', sourceType: 'breach' },
  ];
  for (const s of sources) {
    if (!byName.has(s.sourceName.toLowerCase())) {
      await db.insert(schema.sourceRegistry).values(s);
    }
  }

  // Property / business record sources: insert once; on re-runs refresh the curated
  // removal metadata in place (these rows are ours, not registry imports).
  let recordsInserted = 0;
  let recordsUpdated = 0;
  for (const r of RECORD_SOURCES) {
    const values = { ...r, recheckIntervalDays: 30 };
    if (byName.has(r.sourceName.toLowerCase())) {
      await db
        .update(schema.sourceRegistry)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(schema.sourceRegistry.sourceName, r.sourceName));
      recordsUpdated++;
    } else {
      await db.insert(schema.sourceRegistry).values(values);
      recordsInserted++;
    }
  }

  console.log(`Curated brokers: ${inserted} inserted, ${enriched} enriched (opt-out method + notes).`);
  console.log(`Property/business record sources: ${recordsInserted} inserted, ${recordsUpdated} refreshed.`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
