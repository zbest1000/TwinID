import type { BreachCatalogEntry, BreachRecord } from '../../shared/providers/interfaces.js';

/**
 * Merge a raw breach record with its (optional) keyless HIBP catalogue entry into the fields
 * a finding needs. PURE — the async catalogue fetch happens in the caller, so this is fully
 * unit-testable and shared by the discovery scan and the `verify:hibp` end-to-end check (no
 * drift between "what we test" and "what we ship").
 *
 * Enrichment is additive and defensive: catalogue data classes are authoritative when present,
 * but a missing/empty catalogue entry falls back to the provider's own record. The display
 * name prefers the catalogue Title; the caller keeps the record's canonical name for dedup.
 * GUARDRAIL (§3): only category LABELS + flags flow through — never password material.
 */
export interface EnrichedBreach {
  displayName: string;
  domain: string | null;
  dataClasses: string[];
  snippet: string;
}

export function enrichBreach(rec: BreachRecord, meta: BreachCatalogEntry | null): EnrichedBreach {
  const dataClasses = meta && meta.dataClasses.length > 0 ? meta.dataClasses : rec.dataClasses;
  const domain = rec.domain ?? meta?.domain ?? null;
  const displayName = meta?.title ?? rec.breachName;

  const tags: string[] = [];
  if (meta?.isStealerLog) tags.push('stealer-log malware');
  else if (meta?.isMalware) tags.push('malware');
  if (meta?.isSensitive) tags.push('sensitive');
  const provenance = tags.length > 0 ? ` Sourced from ${tags.join(', ')}.` : '';
  const prevalence =
    meta && meta.pwnCount > 0 ? ` ${meta.pwnCount.toLocaleString()} accounts affected.` : '';

  return {
    displayName,
    domain,
    dataClasses,
    snippet: `Exposed data: ${dataClasses.join(', ')}.${provenance}${prevalence}`,
  };
}
