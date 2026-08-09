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

  console.log(`Curated brokers: ${inserted} inserted, ${enriched} enriched (opt-out method + notes).`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
