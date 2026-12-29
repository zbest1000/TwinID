/**
 * Property and business records: source types, which sources count as public records
 * that cannot be removed, and how a web result is attributed to a registry source.
 *
 * Honesty rules (product owner): county property records and official business filings
 * are public and generally CANNOT be removed. TwinID finds them, shows what they expose,
 * and points at the copies that can be removed (portals, directories) plus mitigations.
 * Pure — no I/O.
 */

export const PROPERTY_RECORD = 'property_record';
export const BUSINESS_RECORD = 'business_record';
export const RECORD_SOURCE_TYPES: ReadonlySet<string> = new Set([PROPERTY_RECORD, BUSINESS_RECORD]);

/**
 * Registry rows with no single website (one per county / one per state). Must match the
 * names seeded by packages/db/src/seed/brokers.ts (RECORD_SOURCES).
 */
export const COUNTY_RECORDS_SOURCE = 'County assessor / recorder (public record)';
export const STATE_REGISTRY_SOURCE = 'State business registry (Secretary of State)';

export const GUIDANCE_TOPICS = ['government-id', 'tax-identity', 'property-records', 'business-records'] as const;
export type GuidanceTopic = (typeof GUIDANCE_TOPICS)[number];

/** The guidance page that explains what can be done about a record of this type. */
export function guidanceTopicFor(sourceType: string | null | undefined): GuidanceTopic | null {
  if (sourceType === PROPERTY_RECORD) return 'property-records';
  if (sourceType === BUSINESS_RECORD) return 'business-records';
  return null;
}

export interface RegistrySourceLike {
  id: string;
  sourceName: string;
  sourceType: string;
  baseUrl: string | null;
  removalSupported: boolean;
}

/**
 * A property/business record source whose registry entry says removal is not supported
 * (county records, state filings, SEC EDGAR, portals that keep public-record pages up).
 * Removal requests are refused for these and verification reports `not_applicable`.
 * Web pages found by search that are not a known record source are NOT covered — the
 * site operator may still act on a request.
 */
export function isNonRemovablePublicRecord(source: Pick<RegistrySourceLike, 'sourceType' | 'removalSupported'> | null | undefined): boolean {
  return !!source && RECORD_SOURCE_TYPES.has(source.sourceType) && source.removalSupported === false;
}

/** User-facing explanation for a record that cannot be removed. Guardrail-checked by tests. */
export function publicRecordDetail(sourceType: string | null | undefined): string {
  const what =
    sourceType === BUSINESS_RECORD
      ? 'This is a public business record. Official filings stay public and copies of them generally cannot be removed by request, so there is no removal to re-check.'
      : 'This is a public property record. County records stay public and sites that republish them generally do not delete them on request, so there is no removal to re-check.';
  return `${what} What you can do: limit what it exposes going forward and remove the copies that can be removed — see the guidance for this record type.`;
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

const isGovHost = (host: string) => /\.(gov|us)$/.test(host) || host.includes('.gov.');

/**
 * Which registry source a property/business web result came from: a known site by its
 * hostname, else a government host → the generic county / state-registry entry, else
 * null (an ordinary web page — the caller attributes it to the web-search source).
 */
export function matchRecordSource<T extends RegistrySourceLike>(
  url: string,
  sourceType: typeof PROPERTY_RECORD | typeof BUSINESS_RECORD,
  sources: T[],
): T | null {
  const host = hostOf(url);
  if (!host) return null;
  const candidates = sources.filter((s) => s.sourceType === sourceType);
  for (const s of candidates) {
    const base = s.baseUrl ? hostOf(s.baseUrl) : null;
    if (base && (host === base || host.endsWith(`.${base}`))) return s;
  }
  if (isGovHost(host)) {
    const generic = sourceType === PROPERTY_RECORD ? COUNTY_RECORDS_SOURCE : STATE_REGISTRY_SOURCE;
    return candidates.find((s) => s.sourceName === generic) ?? null;
  }
  return null;
}
