import { createHash } from 'node:crypto';
import { normalizeUrl } from './normalize.js';

/**
 * Finding de-duplication keys.
 *
 * The dedup hash used to be sha256(normalizeUrl(url)), which kept the whole query
 * string — so the same page reached through `?utm_source=a` and `?utm_source=b`, or
 * with and without a click id, became separate findings. `canonicalUrl` strips the
 * parts of a URL that never change which page it is.
 *
 * Existing rows were hashed the old way, so a lookup must accept BOTH the canonical
 * hash and the legacy one (see `urlDedupKeys`); new rows are stored under the
 * canonical hash. Nothing is re-hashed in place, so no existing finding is orphaned.
 */

/** Query parameters that only carry campaign/click tracking, never page identity. */
const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'yclid',
  'mc_cid',
  'mc_eid',
  'igshid',
  '_ga',
  '_gl',
]);

function isTrackingParam(name: string): boolean {
  const n = name.toLowerCase();
  return n.startsWith('utm_') || TRACKING_PARAMS.has(n);
}

/**
 * Canonical form of a result URL for dedup: lowercased scheme + host, no fragment,
 * no tracking parameters, remaining parameters in a stable order, no trailing slash.
 * Path and remaining query values keep their case (many sites are case-sensitive
 * there) and non-tracking parameters are kept — `?t=123` is a different forum thread.
 */
export function canonicalUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return url.trim().toLowerCase();
  }
  const params = [...u.searchParams.entries()].filter(([k]) => !isTrackingParam(k));
  // Stable order so `?a=1&b=2` and `?b=2&a=1` are one page. Sort by key, then value.
  params.sort((x, y) => (x[0] === y[0] ? x[1].localeCompare(y[1]) : x[0].localeCompare(y[0])));
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : '';
  const path = u.pathname.replace(/\/+$/, '');
  // URL already lowercases protocol + host and drops default ports.
  return `${u.protocol}//${u.host.toLowerCase()}${path}${query}`;
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

export interface DedupKeys {
  /** The hash a NEW finding is stored under. */
  primary: string;
  /** Every hash an EXISTING finding for the same thing may be stored under. */
  all: string[];
}

/**
 * Dedup keys for a finding. With an explicit seed (breaches, pastes — identity is the
 * breach, not the URL) there is one key. For a URL there are two: the canonical hash,
 * and the legacy pre-canonicalisation hash so rows written before this change match.
 */
export function dedupKeys(url: string, hashSeed?: string): DedupKeys {
  if (hashSeed) {
    const h = sha256Hex(hashSeed);
    return { primary: h, all: [h] };
  }
  const primary = sha256Hex(canonicalUrl(url));
  const legacy = sha256Hex(normalizeUrl(url));
  return { primary, all: primary === legacy ? [primary] : [primary, legacy] };
}

/** Source types whose dedup identity is an explicit seed, not their URL. */
const SEEDED_SOURCE_TYPES = new Set(['breach', 'paste']);

export interface KnownFinding {
  id: string;
  findingStatus: string;
}

/**
 * In-memory index of an identity's existing findings, built once per scan. Each row
 * is reachable by its stored hash AND — for URL-identified rows — by the canonical
 * hash of its stored URL. The second key is what lets a legacy row saved as
 * `…/p?utm_source=a` dedup against a new result `…/p?utm_source=b`.
 */
export class DedupIndex {
  private readonly byHash = new Map<string, KnownFinding>();

  constructor(
    rows: Array<{
      id: string;
      sourceUrl: string;
      contentType: string | null;
      contentHash: string | null;
      findingStatus: string;
    }> = [],
  ) {
    for (const r of rows) {
      const known: KnownFinding = { id: r.id, findingStatus: r.findingStatus };
      if (r.contentHash) this.byHash.set(r.contentHash, known);
      if (!SEEDED_SOURCE_TYPES.has(r.contentType ?? '')) {
        const canonical = sha256Hex(canonicalUrl(r.sourceUrl));
        if (!this.byHash.has(canonical)) this.byHash.set(canonical, known);
      }
    }
  }

  find(keys: DedupKeys): KnownFinding | null {
    for (const k of keys.all) {
      const hit = this.byHash.get(k);
      if (hit) return hit;
    }
    return null;
  }

  add(keys: DedupKeys, finding: KnownFinding): void {
    this.byHash.set(keys.primary, finding);
  }
}
