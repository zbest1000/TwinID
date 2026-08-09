import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { db, schema } from '../index.js';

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
 * Idempotent: a broker already in the registry (matched case-insensitively by name) is
 * ENRICHED — we attach jurisdiction + contact email and backfill website/opt-out only
 * where they're missing, so curated opt-out URLs are never clobbered. Unseen brokers
 * are inserted. Re-running never duplicates.
 */

const CSV_PATH = fileURLToPath(new URL('./data/ca_registry2025.csv', import.meta.url));
const JURISDICTION = 'CA';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

/** Normalize a registry-provided URL to a validated absolute href, or null. */
function normalizeUrl(raw: string | undefined): string | null {
  const s = (raw ?? '').trim();
  if (!s || !s.includes('.') || /^n\/?a$/i.test(s)) return null;
  const candidate = s.includes('://') ? s : `https://${s}`;
  try {
    const u = new URL(candidate);
    if (!u.hostname.includes('.')) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Collapse all whitespace (incl. the NBSPs the CPPA export sprinkles into headers). */
function clean(s: string | undefined): string {
  return (s ?? '').replace(/\s+/g, ' ').trim();
}

function findColumn(header: string[], match: (h: string) => boolean): number {
  return header.findIndex((h) => match(clean(h).toLowerCase()));
}

async function main() {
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

  // Parse + dedupe within the file (case-insensitive by name), first occurrence wins.
  const byName = new Map<string, { name: string; website: string | null; email: string | null; optOut: string | null }>();
  for (const r of rows.slice(headerIdx + 1)) {
    const name = clean(r[nameIdx]);
    if (!name) continue;
    const key = name.toLowerCase();
    if (byName.has(key)) continue;
    const website = normalizeUrl(websiteIdx >= 0 ? r[websiteIdx] : undefined);
    const email = ((emailIdx >= 0 ? r[emailIdx] : '') ?? '').trim();
    const optOut = normalizeUrl(ccpaIdx >= 0 ? r[ccpaIdx] : undefined) ?? website;
    byName.set(key, {
      name,
      website,
      email: EMAIL_RE.test(email) ? email.toLowerCase() : null,
      optOut,
    });
  }

  // Snapshot existing rows to decide enrich-vs-insert (no DB unique index on name).
  const existing = await db
    .select({
      id: schema.sourceRegistry.id,
      sourceName: schema.sourceRegistry.sourceName,
      baseUrl: schema.sourceRegistry.baseUrl,
      optOutUrl: schema.sourceRegistry.optOutUrl,
    })
    .from(schema.sourceRegistry);
  const existingByName = new Map(existing.map((e) => [e.sourceName.trim().toLowerCase(), e]));

  let inserted = 0;
  let enriched = 0;
  const toInsert: (typeof schema.sourceRegistry.$inferInsert)[] = [];

  for (const [key, b] of byName) {
    const hit = existingByName.get(key);
    if (hit) {
      // Enrich: add provenance; backfill website/opt-out only where currently empty so
      // known-good curated opt-out URLs are preserved.
      await db
        .update(schema.sourceRegistry)
        .set({
          jurisdiction: JURISDICTION,
          contactEmail: b.email,
          baseUrl: hit.baseUrl ?? b.website,
          optOutUrl: hit.optOutUrl ?? b.optOut,
          removalSupported: true,
        })
        .where(eq(schema.sourceRegistry.id, hit.id));
      enriched++;
    } else {
      toInsert.push({
        sourceName: b.name,
        sourceType: 'broker',
        baseUrl: b.website,
        optOutUrl: b.optOut,
        contactEmail: b.email,
        jurisdiction: JURISDICTION,
        removalSupported: true,
        recheckIntervalDays: 30,
        riskCategory: 'privacy',
      });
      inserted++;
    }
  }

  if (toInsert.length > 0) {
    // Chunk the bulk insert to stay well under Postgres parameter limits.
    const CHUNK = 200;
    for (let i = 0; i < toInsert.length; i += CHUNK) {
      await db.insert(schema.sourceRegistry).values(toInsert.slice(i, i + CHUNK));
    }
  }

  console.log(
    `CA registry import: ${byName.size} unique brokers in CSV → ${inserted} inserted, ${enriched} enriched.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
