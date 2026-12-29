import { importCaRegistry } from './import-registry-brokers.js';
import { db, directory, schema } from '../index.js';

/**
 * Fills the broker directory (`source_registry`) for a new environment, offline:
 *   1. the curated set below — 35 well-known people-search sites and data companies, and
 *      15 property / business record sources. These are the sources scans query;
 *   2. the committed facts-only workbook snapshot — another ~150 brokers with "how to opt
 *      out" details, not scanned by default.
 * Idempotent, and safe on a live database: it fills gaps and refreshes values this list
 * supplied earlier, and never touches a field a staff member edited or verified.
 *
 * Other loaders: `import-workbook-brokers.ts` (live page) and
 * `import-registry-brokers.ts` (the California data broker registry, 500+ companies).
 * Opt-out links change often, so every record starts as "unverified" until a person or a
 * real removal confirms it (docs/BROKER_DIRECTORY.md).
 */
const brokers = [
  { sourceName: 'Spokeo', baseUrl: 'https://www.spokeo.com', optOutUrl: 'https://www.spokeo.com/optout' },
  { sourceName: 'Whitepages', baseUrl: 'https://www.whitepages.com', optOutUrl: 'https://www.whitepages.com/suppression-requests' },
  { sourceName: 'BeenVerified', baseUrl: 'https://www.beenverified.com', optOutUrl: 'https://www.beenverified.com/app/optout/search' },
  { sourceName: 'Intelius', baseUrl: 'https://www.intelius.com', optOutUrl: 'https://www.intelius.com/opt-out' },
  { sourceName: 'TruePeopleSearch', baseUrl: 'https://www.truepeoplesearch.com', optOutUrl: 'https://www.truepeoplesearch.com/removal' },
  { sourceName: 'PeopleFinders', baseUrl: 'https://www.peoplefinders.com', optOutUrl: 'https://www.peoplefinders.com/opt-out' },
  { sourceName: 'Radaris', baseUrl: 'https://radaris.com', optOutUrl: 'https://radaris.com/page/how-to-remove' },
  { sourceName: 'MyLife', baseUrl: 'https://www.mylife.com', optOutUrl: 'https://www.mylife.com/ccpa/index.pubview' },
  { sourceName: 'PeekYou', baseUrl: 'https://www.peekyou.com', optOutUrl: 'https://www.peekyou.com/about/contact/optout/' },
  { sourceName: 'US Search', baseUrl: 'https://www.ussearch.com', optOutUrl: 'https://www.ussearch.com/opt-out/' },
  { sourceName: 'FastPeopleSearch', baseUrl: 'https://www.fastpeoplesearch.com', optOutUrl: 'https://www.fastpeoplesearch.com/removal' },
  { sourceName: 'InstantCheckmate', baseUrl: 'https://www.instantcheckmate.com', optOutUrl: 'https://www.instantcheckmate.com/opt-out/' },
  { sourceName: 'TruthFinder', baseUrl: 'https://www.truthfinder.com', optOutUrl: 'https://www.truthfinder.com/opt-out/' },
  { sourceName: 'PublicDataUSA', baseUrl: 'https://publicdatausa.com', optOutUrl: 'https://publicdatausa.com/remove.php' },
  { sourceName: 'Nuwber', baseUrl: 'https://nuwber.com', optOutUrl: 'https://nuwber.com/removal/link' },
  { sourceName: 'ThatsThem', baseUrl: 'https://thatsthem.com', optOutUrl: 'https://thatsthem.com/optout' },
  { sourceName: 'FamilyTreeNow', baseUrl: 'https://www.familytreenow.com', optOutUrl: 'https://www.familytreenow.com/optout' },
  { sourceName: 'SmartBackgroundChecks', baseUrl: 'https://www.smartbackgroundchecks.com', optOutUrl: 'https://www.smartbackgroundchecks.com/optout' },
  { sourceName: 'AdvancedBackgroundChecks', baseUrl: 'https://www.advancedbackgroundchecks.com', optOutUrl: 'https://www.advancedbackgroundchecks.com/removal' },
  { sourceName: 'SearchPeopleFree', baseUrl: 'https://www.searchpeoplefree.com', optOutUrl: 'https://www.searchpeoplefree.com/opt-out' },
  { sourceName: 'USPhoneBook', baseUrl: 'https://www.usphonebook.com', optOutUrl: 'https://www.usphonebook.com/opt-out' },
  { sourceName: 'ClustrMaps', baseUrl: 'https://clustrmaps.com', optOutUrl: 'https://clustrmaps.com/bl/opt-out' },
  { sourceName: 'CheckPeople', baseUrl: 'https://www.checkpeople.com', optOutUrl: 'https://www.checkpeople.com/opt-out' },
  { sourceName: 'PeopleSmart', baseUrl: 'https://www.peoplesmart.com', optOutUrl: 'https://www.peoplesmart.com/optout-signup' },
  { sourceName: 'Addresses.com', baseUrl: 'https://www.addresses.com', optOutUrl: 'https://www.addresses.com/optout.php' },
  { sourceName: 'Zabasearch', baseUrl: 'https://www.zabasearch.com', optOutUrl: 'https://www.zabasearch.com/block_records/' },
  { sourceName: 'Pipl', baseUrl: 'https://pipl.com', optOutUrl: 'https://pipl.com/personal-information-removal-request' },
  { sourceName: 'LexisNexis', baseUrl: 'https://lexisnexis.com', optOutUrl: 'https://optout.lexisnexis.com/' },
  { sourceName: 'Acxiom', baseUrl: 'https://acxiom.com', optOutUrl: 'https://isapps.acxiom.com/optout/optout.aspx' },
  { sourceName: 'Epsilon', baseUrl: 'https://www.epsilon.com', optOutUrl: 'https://www.epsilon.com/us/consumer-information/privacy-and-data' },
  { sourceName: 'Oracle Data Cloud', baseUrl: null, optOutUrl: 'https://datacloudoptout.oracle.com/' },
  { sourceName: 'PeopleConnect', baseUrl: 'https://www.peopleconnect.us', optOutUrl: 'https://www.peopleconnect.us/optout/' },
  { sourceName: 'Verecor', baseUrl: 'https://verecor.com', optOutUrl: 'https://verecor.com/optout' },
  { sourceName: 'GoLookUp', baseUrl: 'https://golookup.com', optOutUrl: 'https://golookup.com/optout' },
  { sourceName: 'Dataveria', baseUrl: 'https://dataveria.com', optOutUrl: 'https://dataveria.com/ng/control/privacy' },
];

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
  optOutMethod: schema.OptOutMethod | null;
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
    optOutMethod: 'account_required',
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
    optOutMethod: 'account_required',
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
    optOutMethod: 'account_required',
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
    optOutMethod: 'online_form',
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
    optOutMethod: 'online_form',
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
    optOutMethod: 'online_form',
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
    optOutMethod: 'account_required',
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
    optOutMethod: 'account_required',
    requiresId: null,
    riskCategory: 'privacy',
    removalNotes:
      'Domain registration data can show the registrant’s name, address, phone and email. Most registrars offer a privacy or proxy service that replaces your details with the service’s; turn it on in your registrar account. Copies kept by WHOIS history sites may remain.',
  },
];

// MyLife is known to push people to the phone; everyone else here has a self-serve form.
const METHOD_OVERRIDES: Record<string, schema.OptOutMethod> = { MyLife: 'phone' };

const curated: directory.FactSet = {
  origin: 'curated',
  sourceUrl: null,
  sourceLabel: null,
  retrievedAt: new Date().toISOString(),
  facts: [
    ...brokers.map((b) => ({
      key: directory.nameKey(b.sourceName),
      name: b.sourceName,
      baseUrl: b.baseUrl,
      optOutUrl: b.optOutUrl,
      optOutMethod: METHOD_OVERRIDES[b.sourceName] ?? ('online_form' as const),
      removalSupported: true,
      priorityTier: directory.isTierOne(b.sourceName) ? 1 : 2,
      onCreate: { sourceType: 'broker', scanEnabled: true, riskCategory: 'privacy' },
    })),
    ...RECORD_SOURCES.map((r) => ({
      key: directory.nameKey(r.sourceName),
      name: r.sourceName,
      baseUrl: r.baseUrl,
      optOutUrl: r.optOutUrl,
      optOutMethod: r.optOutMethod,
      requiresId: r.requiresId,
      removalSupported: r.removalSupported,
      removalNotes: r.removalNotes,
      onCreate: { sourceType: r.sourceType, scanEnabled: true, riskCategory: r.riskCategory },
    })),
  ],
};

async function main() {
  // Non-broker source-type anchors used by the discovery pipeline (insert once).
  const anchors = [
    { sourceName: 'Search Engine (provider)', sourceType: 'search_engine' },
    { sourceName: 'Forum Index (provider)', sourceType: 'forum' },
    { sourceName: 'Blog/Comment Index (provider)', sourceType: 'blog' },
    { sourceName: 'Have I Been Pwned', sourceType: 'breach' },
  ];
  const existing = new Set(
    (await db.select({ n: schema.sourceRegistry.sourceName }).from(schema.sourceRegistry)).map((r) => r.n.trim().toLowerCase()),
  );
  for (const a of anchors) {
    if (!existing.has(a.sourceName.toLowerCase())) await db.insert(schema.sourceRegistry).values(a);
  }

  for (const set of [curated, directory.readWorkbookSnapshot()]) {
    const { counts: c } = await directory.applyImport(db, set);
    console.log(
      `${directory.ORIGIN_LABEL[set.origin]}: ${c.added} added, ${c.updated} updated, ${c.unchanged} unchanged, ${c.newSuggestions} new suggestions for review.`,
    );
  }
  // The California data-broker registry (500+ registered companies, directory-only).
  await importCaRegistry();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
