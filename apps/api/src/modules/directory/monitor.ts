import { createHash } from 'node:crypto';
import { directory, type schema } from '@twinid/db';

/**
 * The directory monitor's judgement, without the I/O: what one look at an opt-out page
 * means and what it does to the record. Two rules matter most:
 *  - nothing here ever returns `verified` — a page that loads proves nothing about
 *    whether an opt-out works;
 *  - not getting an answer (DNS, proxy, egress policy, timeout) is `could_not_check`.
 *    Only an answer FROM THE SITE can count towards `broken`.
 */

export type Observation =
  | { kind: 'response'; httpStatus: number; finalUrl: string; fingerprint: string | null; challenged?: boolean }
  | { kind: 'site_error'; detail: string } // the site's own certificate is dead, redirect loop
  | { kind: 'could_not_check'; detail: string };

/** Errors that say something about the site itself rather than about our network. */
const SITE_ERROR_CODES = new Set(['CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID']);

/** A failed request → whose fault it was. Unknown errors are never blamed on the site. */
export function classifyFailure(err: unknown): Observation {
  const e = err as { code?: unknown; message?: unknown; cause?: { code?: unknown } } | null;
  const code = String(e?.code ?? e?.cause?.code ?? '');
  if (SITE_ERROR_CODES.has(code)) return { kind: 'site_error', detail: `Security certificate problem (${code})` };
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return { kind: 'could_not_check', detail: `Name lookup failed (${code})` };
  const message = String(e?.message ?? 'no answer').slice(0, 160);
  return { kind: 'could_not_check', detail: code ? `No answer (${code})` : `No answer (${message})` };
}

// ── Fingerprint ───────────────────────────────────────────────────────────────

const MIN_WORDS = 40;

/** Visible words of a page, without markup, scripts, numbers or tokens that vary per load. */
export function pageWords(html: string): string[] {
  return html
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?(?:<\/\1>|$)/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 && !/\d/.test(w));
}

/**
 * 64-bit similarity hash of the normalised text: near-identical pages give near-identical
 * hashes, so a rotating banner does not look like a rewritten page. Null when the page
 * has too little text to compare (for example, one drawn entirely by script).
 */
export function fingerprint(html: string): string | null {
  const words = pageWords(html);
  if (words.length < MIN_WORDS) return null;
  const votes = new Array<number>(64).fill(0);
  for (let i = 0; i + 2 < words.length; i++) {
    const h = createHash('sha256').update(`${words[i]} ${words[i + 1]} ${words[i + 2]}`).digest().readBigUInt64BE();
    for (let b = 0; b < 64; b++) votes[b]! += (h >> BigInt(b)) & 1n ? 1 : -1;
  }
  let out = 0n;
  for (let b = 0; b < 64; b++) if (votes[b]! > 0) out |= 1n << BigInt(b);
  return out.toString(16).padStart(16, '0');
}

export function fingerprintDistance(a: string, b: string): number {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  for (; x > 0n; x >>= 1n) if (x & 1n) n++;
  return n;
}

/** Differing bits (of 64) beyond which the text counts as rewritten. Unrelated pages ≈ 32. */
export const MATERIAL_DISTANCE = 14;

// ── State machine ─────────────────────────────────────────────────────────────

export type MonitoredRow = Pick<
  directory.DirectoryRow,
  | 'directoryStatus'
  | 'optOutUrl'
  | 'baselineUrl'
  | 'baselineFingerprint'
  | 'consecutiveFailures'
  | 'consecutiveUnchecked'
>;

export interface MonitorVerdict {
  outcome: schema.DirectoryCheckOutcome;
  detail: string;
  /** Columns to store whatever the status. */
  set: {
    consecutiveFailures: number;
    consecutiveUnchecked: number;
    lastHttpStatus?: number | null;
    observedUrl?: string;
    observedFingerprint?: string | null;
    baselineUrl?: string;
    baselineFingerprint?: string | null;
  };
  /** Set only when the directory status moves. Never 'verified'. */
  status?: { to: Exclude<schema.DirectoryStatus, 'verified'>; reason: string };
}

const pageOf = (url: string) => directory.urlKey(url)?.replace(/\?.*$/, '') ?? url;
const isHome = (url: string) => {
  try {
    return new URL(url).pathname === '/';
  } catch {
    return false;
  }
};

export function judge(row: MonitoredRow, seen: Observation, opts: { brokenAfterFailures: number }): MonitorVerdict {
  if (seen.kind === 'could_not_check') {
    return {
      outcome: 'could_not_check',
      detail: seen.detail,
      set: { consecutiveFailures: row.consecutiveFailures, consecutiveUnchecked: row.consecutiveUnchecked + 1 },
    };
  }

  if (seen.kind === 'response' && (seen.challenged || [401, 403, 429].includes(seen.httpStatus))) {
    return {
      outcome: 'refused',
      detail: `HTTP ${seen.httpStatus}: the site turns automated visitors away. Open the link in a browser to check it.`,
      set: { consecutiveFailures: row.consecutiveFailures, consecutiveUnchecked: 0, lastHttpStatus: seen.httpStatus },
    };
  }

  if (seen.kind === 'site_error' || seen.httpStatus < 200 || seen.httpStatus >= 300) {
    const httpStatus = seen.kind === 'response' ? seen.httpStatus : null;
    const detail = seen.kind === 'response' ? `HTTP ${seen.httpStatus}` : seen.detail;
    const failures = row.consecutiveFailures + 1;
    return {
      outcome: 'http_error',
      detail,
      set: { consecutiveFailures: failures, consecutiveUnchecked: 0, lastHttpStatus: httpStatus },
      ...(failures >= opts.brokenAfterFailures && row.directoryStatus !== 'broken'
        ? { status: { to: 'broken' as const, reason: `The opt-out page failed ${failures} checks in a row (${detail}).` } }
        : {}),
    };
  }

  const set: MonitorVerdict['set'] = {
    consecutiveFailures: 0,
    consecutiveUnchecked: 0,
    lastHttpStatus: seen.httpStatus,
    observedUrl: seen.finalUrl,
    observedFingerprint: seen.fingerprint,
  };
  let moved: string | null = null;
  if (row.optOutUrl && !isHome(row.optOutUrl) && isHome(seen.finalUrl)) {
    moved = 'The opt-out link now lands on the site’s home page.';
  } else if (row.baselineUrl && pageOf(row.baselineUrl) !== pageOf(seen.finalUrl)) {
    moved = `The opt-out link now leads to ${pageOf(seen.finalUrl)}.`;
  } else if (
    row.baselineFingerprint &&
    seen.fingerprint &&
    fingerprintDistance(row.baselineFingerprint, seen.fingerprint) > MATERIAL_DISTANCE
  ) {
    moved = 'The text of the opt-out page changed a lot since it was last accepted.';
  }

  if (moved) {
    // The baseline stays put until a person accepts the new page.
    return {
      outcome: 'changed',
      detail: moved,
      set,
      ...(row.directoryStatus !== 'changed' ? { status: { to: 'changed' as const, reason: moved } } : {}),
    };
  }
  if (!row.baselineUrl) set.baselineUrl = seen.finalUrl;
  if (!row.baselineFingerprint && seen.fingerprint) set.baselineFingerprint = seen.fingerprint;
  return {
    outcome: 'ok',
    detail: `HTTP ${seen.httpStatus}`,
    set,
    // Back after an outage: working again is not the same as verified.
    ...(row.directoryStatus === 'broken'
      ? { status: { to: 'unverified' as const, reason: 'The opt-out page answers again. A person should confirm it still works.' } }
      : {}),
  };
}

const HOUR_MS = 3_600_000;

/**
 * When to look again: every `intervalDays`, spread ±15% so a bulk import does not turn
 * into a weekly burst; the next day while something is failing or unreachable, so a real
 * outage is confirmed in days rather than weeks.
 */
export function nextCheckAt(v: MonitorVerdict, intervalDays: number, now: Date, random = Math.random()): Date {
  const soon =
    v.outcome === 'http_error' || (v.outcome === 'could_not_check' && v.set.consecutiveUnchecked <= 3);
  const hours = (soon ? 1 : intervalDays) * 24 * (0.85 + random * 0.3);
  return new Date(now.getTime() + hours * HOUR_MS);
}
