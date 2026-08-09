import type { MatchedSignal } from '@twinid/shared';

/**
 * Normalization stage of the matching pipeline (§7.1 step 1). Pure functions so they
 * can be regression-tested against the benchmark set independently of I/O.
 */

/**
 * Match-verification stage (§7.1 step 6) — the step the matching engine was missing
 * (audit F01). Given the signals a query REPRESENTS and the actual result content
 * (title + snippet, later fetched body), return only the signals whose value truly
 * appears in the content. Confidence is then scored on VERIFIED signals, so a fuzzy
 * search hit that doesn't contain the searched email no longer inherits an email
 * match it never had.
 */
export function verifyResultSignals(signals: MatchedSignal[], text: string): MatchedSignal[] {
  const hay = text.toLowerCase();
  return signals.filter((sig) => {
    const v = sig.value.trim().toLowerCase();
    if (!v) return false;
    if (sig.type === 'username_unique') {
      const stripped = v.replace(/[._-]/g, '');
      return hay.includes(v) || (stripped.length >= 3 && hay.includes(stripped));
    }
    if (sig.type === 'name_full') {
      if (hay.includes(v)) return true;
      // Tolerate reordering ("Rivera, Dana") — require every name token present.
      const toks = v.split(/\s+/).filter(Boolean);
      return toks.length >= 2 && toks.every((t) => hay.includes(t));
    }
    return hay.includes(v);
  });
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Best-effort US E.164. Returns null if it doesn't look like a US number. */
export function normalizePhoneE164(raw: string, countryCode = 'US'): string | null {
  const digits = raw.replace(/[^\d]/g, '');
  if (countryCode === 'US') {
    if (digits.length === 10) return `+1${digits}`;
    if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
    return null;
  }
  return digits ? `+${digits}` : null;
}

/** Lowercased username plus a punctuation-stripped variant (d.rivera ↔ drivera). */
export function usernameVariants(username: string): string[] {
  const u = username.trim().toLowerCase();
  const stripped = u.replace(/[._-]/g, '');
  return Array.from(new Set([u, stripped].filter(Boolean)));
}

/** Common renderings of a person's name used to build search queries. */
export function nameVariants(first?: string | null, last?: string | null): string[] {
  const f = first?.trim();
  const l = last?.trim();
  if (!f || !l) return [f, l].filter(Boolean) as string[];
  return Array.from(
    new Set([`${f} ${l}`, `${l}, ${f}`, `${f[0]}. ${l}`]),
  );
}

export function fullName(first?: string | null, last?: string | null): string | null {
  const f = first?.trim();
  const l = last?.trim();
  return f && l ? `${f} ${l}` : null;
}

/**
 * Provider-supplied URLs are hostile input (they come from scraped pages). Only
 * http/https findings are ever stored so a `javascript:`/`data:` URL can never reach
 * an anchor href or an email template (audit F43/F44/F59). Returns the parsed URL or
 * null if it isn't a safe web URL.
 */
export function safeHttpUrl(url: string): URL | null {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}

/**
 * Stable hash input for finding de-dup: scheme + lowercased host + path + query,
 * no trailing slash. The query string is KEPT (audit F11) — dropping it collapsed
 * every `?t=123` forum thread into one finding; path/query case is preserved because
 * many sites are case-sensitive there.
 */
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return url.trim().toLowerCase();
  }
}
