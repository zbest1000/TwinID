import { readFileSync } from 'node:fs';
import { db, directory } from '../index.js';

/**
 * Imports the IntelTechniques Data Removal Workbook into the broker directory: facts only
 * (names, URLs, contact addresses, method and requirement classification). See
 * docs/BROKER_DIRECTORY.md.
 *
 *   tsx src/seed/import-workbook-brokers.ts                 fetch the live page and apply
 *     --dry-run          print the diff, change nothing
 *     --file <path>      read a saved copy of the page instead
 *     --url <url>        read another address (default WORKBOOK_URL or the live page)
 *     --snapshot         use the committed facts-only snapshot (no network)
 *     --write-snapshot   also refresh that snapshot from what was read
 *
 * Idempotent. Values a staff member verified or edited are never overwritten; differences
 * become suggestions in Admin → Broker directory. Behind an HTTPS proxy, run with
 * NODE_USE_ENV_PROXY=1.
 */
async function main() {
  const argv = process.argv.slice(2);
  const has = (flag: string) => argv.includes(flag);
  const value = (flag: string) => {
    const i = argv.indexOf(flag);
    if (i === -1) return undefined;
    const v = argv[i + 1];
    if (!v || v.startsWith('--')) throw new Error(`${flag} needs a value.`);
    return v;
  };
  const known = new Set(['--dry-run', '--file', '--url', '--snapshot', '--write-snapshot']);
  const unknown = argv.find((a) => a.startsWith('--') && !known.has(a));
  if (unknown) throw new Error(`Unknown option ${unknown}.`);

  const url = value('--url') ?? (process.env.WORKBOOK_URL?.trim() || directory.WORKBOOK_URL);
  const file = value('--file');
  const set = has('--snapshot')
    ? directory.readWorkbookSnapshot()
    : file
      ? directory.parseWorkbook(readFileSync(file, 'utf8'), { sourceUrl: url })
      : await directory.fetchWorkbook(url);

  if (has('--write-snapshot')) {
    directory.writeWorkbookSnapshot(set);
    console.log(`Snapshot written: ${set.facts.length} entries.`);
  }
  const plan = has('--dry-run') ? await directory.previewImport(db, set) : await directory.applyImport(db, set);
  console.log(directory.formatPlan(plan));
  if (has('--dry-run')) console.log('Dry run: nothing was changed.');
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
