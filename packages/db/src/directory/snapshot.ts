import { readFileSync, writeFileSync } from 'node:fs';
import type { FactSet } from './facts.js';

/**
 * Facts-only copy of the last reviewed workbook import, committed so a fresh clone (or
 * CI) can fill the directory offline. It carries no prose from the page.
 */
const SNAPSHOT = new URL('../seed/data/workbook-brokers.json', import.meta.url);

export const readWorkbookSnapshot = (): FactSet => JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as FactSet;

export function writeWorkbookSnapshot(set: FactSet): void {
  // One entry per line keeps review diffs readable.
  const { facts, ...meta } = set;
  const head = JSON.stringify(meta, null, 2).replace(/\n}$/, '');
  writeFileSync(SNAPSHOT, `${head},\n  "facts": [\n${facts.map((f) => `    ${JSON.stringify(f)}`).join(',\n')}\n  ]\n}\n`);
}
