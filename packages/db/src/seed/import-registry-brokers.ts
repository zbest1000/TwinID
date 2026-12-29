import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { db, directory } from '../index.js';

/**
 * Imports the REAL California data-broker registry (DELETE Act / SB 362) into the
 * source registry. The CPPA publishes the full list of registered brokers as a CSV
 * — each row carries the broker's legal name, primary website, privacy-contact email,
 * and the URL where consumers exercise their CCPA deletion rights. That last URL is
 * exactly the opt-out target our removal workflow hands to the user, sourced from the
 * state's own record rather than a hand-curated guess.
 *
 * Source: https://cppa.ca.gov/data_broker_registry/ → registry2025.csv (public data).
 *
 * Goes through the same import engine as every other reference (directory/plan.ts): gaps
 * are filled, a value that differs from ours becomes a suggestion for staff to decide, and
 * re-running changes nothing. New companies are directory-only (not scanned).
 */

const SOURCE_URL = 'https://cppa.ca.gov/data_broker_registry/';
const CSV_PATH = fileURLToPath(new URL('./data/ca_registry2025.csv', import.meta.url));
const JURISDICTION = 'CA';
const RETRIEVED_AT = '2026-08-09T00:00:00.000Z'; // when the committed CSV was downloaded

/** RFC-4180 tokenizer — handles quoted fields with embedded commas, quotes, newlines. */
function parseCsv(input: string): string[][] {
  let text = input;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // strip BOM
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (c !== '\r') {
      field += c;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Collapse all whitespace (incl. the NBSPs the CPPA export sprinkles into headers). */
function clean(s: string | undefined): string {
  return (s ?? '').replace(/\s+/g, ' ').trim();
}

function findColumn(header: string[], match: (h: string) => boolean): number {
  return header.findIndex((h) => match(clean(h).toLowerCase()));
}

/** Reads the committed registry CSV and applies it through the import engine. */
export async function importCaRegistry() {
  const rows = parseCsv(readFileSync(CSV_PATH, 'utf8'));

  // The CPPA export leads with an annotation row; the real header is the row whose
  // first cell names the broker. Find it rather than assuming a fixed offset.
  const headerIdx = rows.findIndex((r) => clean(r[0]).toLowerCase().includes('data broker name'));
  if (headerIdx === -1) throw new Error('Could not locate the header row in the registry CSV.');
  const header = rows[headerIdx]!;

  const nameIdx = findColumn(header, (h) => h.includes('data broker name'));
  const websiteIdx = findColumn(header, (h) => h.startsWith('data broker primary website'));
  const emailIdx = findColumn(header, (h) => h.includes('primary contact email'));
  const ccpaIdx = findColumn(
    header,
    (h) => h.includes('exercise their ca') || h.includes('consumer privacy act rights'),
  );
  if (nameIdx === -1) throw new Error('Registry CSV missing the broker-name column.');

  const facts = new Map<string, directory.BrokerFact>();
  for (const r of rows.slice(headerIdx + 1)) {
    const name = clean(r[nameIdx]);
    const key = directory.nameKey(name);
    if (!key || facts.has(key)) continue; // first row per company wins
    const cell = (i: number) => (i >= 0 ? clean(r[i]) : '');
    facts.set(key, {
      key,
      name,
      baseUrl: directory.originOf(cell(websiteIdx)),
      contactEmails: directory.extractEmails(cell(emailIdx)).filter((e) => !directory.isPersonalAddress(e)),
      optOutUrl: directory.firstUrl(cell(ccpaIdx)),
      jurisdiction: JURISDICTION,
    });
  }

  const plan = await directory.applyImport(db, {
    origin: 'ca_registry',
    sourceUrl: SOURCE_URL,
    sourceLabel: '2025',
    retrievedAt: RETRIEVED_AT,
    facts: [...facts.values()],
  });
  const c = plan.counts;
  console.log(
    `CA registry import: ${c.entries} companies → ${c.added} added, ${c.updated} updated, ${c.unchanged} unchanged, ${c.newSuggestions} new suggestions for review.`,
  );
  return plan;
}

// Run directly (`tsx src/seed/import-registry-brokers.ts`); `brokers.ts` also calls it.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  importCaRegistry()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
