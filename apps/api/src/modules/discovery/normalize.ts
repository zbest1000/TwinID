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
    if (sig.type === 'phone_exact') return phoneAppearsIn(sig.value, text);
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

/**
 * A phone matches result text only when its digits appear as a RECOGNIZABLE number —
 * grouped with phone-formatting separators (spaces, dashes, dots, parens) or fully
 * contiguous — and not preceded/followed by another digit. This rejects the coincidental
 * substring matches a naive "strip all non-digits and includes()" produced: e.g. a search
 * result reading "401 - 500, 7,961 total" must NOT verify as the number 401-500-7961.
 */
export function phoneAppearsIn(phone: string, text: string): boolean {
  const d = phone.replace(/\D/g, '').slice(-10);
  if (d.length !== 10) return false;
  const S = '[\\s.()\\-]{0,3}'; // only phone-formatting chars between the 3-3-4 groups
  const grouped = new RegExp(`(?<!\\d)(?:\\+?1${S})?${d.slice(0, 3)}${S}${d.slice(3, 6)}${S}${d.slice(6)}(?!\\d)`);
  const contiguous = new RegExp(`(?<!\\d)\\+?1?${d}(?!\\d)`);
  return grouped.test(text) || contiguous.test(text);
}

/** Human/search renderings of a US phone number for query generation. */
export function phoneVariants(e164: string): string[] {
  const digits = e164.replace(/\D/g, '');
  const ten = digits.slice(-10);
  if (ten.length !== 10) return [e164];
  const national = `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
  const dashed = `${ten.slice(0, 3)}-${ten.slice(3, 6)}-${ten.slice(6)}`;
  return Array.from(new Set([national, dashed, e164]));
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Best-effort US E.164. Returns null if it doesn't look like a US number. */
/**
 * Normalize a phone number to E.164. An explicit country code (leading `+`, e.g.
 * `+44 20 7946 0958`) is accepted as-is when it's a valid E.164 length (7–15 digits).
 * A bare number falls back to the default country's rules — US: 10 digits → `+1…`,
 * or 11 digits led by `1`.
 */
export function normalizePhoneE164(raw: string, defaultCountry = 'US'): string | null {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/[^\d]/g, '');
  if (!digits) return null;
  // Explicit international/country code → accept as E.164 (ITU: up to 15 digits).
  if (trimmed.startsWith('+')) {
    return digits.length >= 7 && digits.length <= 15 ? `+${digits}` : null;
  }
  if (defaultCountry === 'US') {
    if (digits.length === 10) return `+1${digits}`;
    if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
    return null;
  }
  return digits.length >= 7 && digits.length <= 15 ? `+${digits}` : null;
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
