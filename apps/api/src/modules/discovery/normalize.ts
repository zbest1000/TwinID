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
  return signals.filter((sig) => {
    const v = sig.value.trim();
    if (!v) return false;
    if (sig.type === 'phone_exact') return phoneAppearsIn(sig.value, text);
    if (sig.type === 'email_exact') return emailAppearsIn(v, text);
    if (sig.type === 'username_unique') return usernameAppearsIn(v, text);
    if (sig.type === 'name_full') return nameAppearsIn(v, text);
    // employer / city / school: whole-word phrase ("Austin" must not match "Austintown").
    return containsWord(text, v);
  });
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Unicode-aware whole-word containment. `\b` is ASCII-only in JS (it would split
 * "José" at the é and never bound "Müller"), so boundaries are expressed as "not
 * adjacent to a letter, mark or digit" with `\p{…}` classes. Case-insensitive; runs
 * of whitespace in the needle match any whitespace run in the text.
 */
export function containsWord(text: string, needle: string): boolean {
  const n = needle.trim();
  if (!n) return false;
  const body = n.split(/\s+/).map(escapeRegExp).join('\\s+');
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${body}(?![\\p{L}\\p{M}\\p{N}])`, 'iu').test(text);
}

/**
 * A person's name appears when the full name is present as a phrase, or — tolerating
 * reordering and middle names ("Rivera, Dana", "Dana Q. Rivera") — when EVERY name
 * token is present as a whole word. Substring hits no longer count: "Dan Li" does not
 * match "danger … linen", and "Ann Lee" does not match "Joanne Leeds".
 */
export function nameAppearsIn(name: string, text: string): boolean {
  if (containsWord(text, name)) return true;
  const toks = name.trim().split(/\s+/).filter(Boolean);
  return toks.length >= 2 && toks.every((t) => containsWord(text, t));
}

/** Exact address only — not as the tail of a longer one ("xdana@…") or a longer domain ("….com.au"). */
export function emailAppearsIn(email: string, text: string): boolean {
  const e = email.trim();
  if (!e) return false;
  return new RegExp(
    `(?<![\\p{L}\\p{N}._%+-])${escapeRegExp(e)}(?![\\p{L}\\p{N}-])(?!\\.[\\p{L}\\p{N}])`,
    'iu',
  ).test(text);
}

/**
 * Username as a whole handle (bounded by anything that can't be part of a handle),
 * or its punctuation-stripped variant (d.rivera ↔ drivera) when that is ≥3 chars.
 */
export function usernameAppearsIn(username: string, text: string): boolean {
  const u = username.trim().toLowerCase();
  if (!u) return false;
  const handle = (h: string) =>
    new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(h)}(?![\\p{L}\\p{N}_])`, 'iu').test(text);
  const stripped = u.replace(/[._-]/g, '');
  return handle(u) || (stripped !== u && stripped.length >= 3 && handle(stripped));
}

/**
 * A phone matches result text only when its digits appear as a RECOGNIZABLE number —
 * grouped with phone-formatting separators (spaces, dashes, dots, parens) or fully
 * contiguous — and not preceded/followed by another digit. This rejects the coincidental
 * substring matches a naive "strip all non-digits and includes()" produced: e.g. a search
 * result reading "401 - 500, 7,961 total" must NOT verify as the number 401-500-7961.
 */
export function phoneAppearsIn(phone: string, text: string): boolean {
  // US/NANP only. A non-US number is NOT reduced to its last 10 digits (that made
  // +44 20 7946 0958 "match" the unrelated US number (207) 946-0958): it is reported
  // as unsupported by parsePhone and never matches here.
  const parsed = parsePhone(phone);
  if (!parsed.ok) return false;
  const d = parsed.national;
  const S = '[\\s.()\\-]{0,3}'; // only phone-formatting chars between the 3-3-4 groups
  const grouped = new RegExp(`(?<!\\d)(?:\\+?1${S})?${d.slice(0, 3)}${S}${d.slice(3, 6)}${S}${d.slice(6)}(?!\\d)`);
  const contiguous = new RegExp(`(?<!\\d)\\+?1?${d}(?!\\d)`);
  return grouped.test(text) || contiguous.test(text);
}

/** Human/search renderings of a US phone number for query generation. */
export function phoneVariants(e164: string): string[] {
  const parsed = parsePhone(e164);
  // Unsupported country / invalid: no US renderings to offer — search the value as given.
  if (!parsed.ok) return [e164];
  const ten = parsed.national;
  const national = `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
  const dashed = `${ten.slice(0, 3)}-${ten.slice(3, 6)}-${ten.slice(6)}`;
  return Array.from(new Set([national, dashed, e164]));
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Explicit result of parsing a phone number. Matching and query generation support
 * US numbers (country code +1, 10 national digits) ONLY, so a well-formed number
 * from another country gets a typed `unsupported_country` result the caller can
 * surface ("non-US numbers aren't supported yet") instead of a value that is stored
 * and then silently never matches anything.
 */
export type PhoneParseResult =
  | { ok: true; country: 'US'; e164: string; national: string }
  | { ok: false; reason: 'unsupported_country'; e164: string; countryCallingCode: string }
  | { ok: false; reason: 'empty' | 'invalid' };

/** ITU calling codes are prefix-free; these are the 1-digit and 2-digit ones (the rest are 3). */
const TWO_DIGIT_CALLING_CODES = new Set([
  20, 27, 30, 31, 32, 33, 34, 36, 39, 40, 41, 43, 44, 45, 46, 47, 48, 49, 51, 52, 53, 54, 55, 56, 57,
  58, 60, 61, 62, 63, 64, 65, 66, 81, 82, 84, 86, 90, 91, 92, 93, 94, 95, 98,
]);

function callingCodeOf(digits: string): string {
  if (digits.startsWith('1') || digits.startsWith('7')) return digits[0]!;
  return TWO_DIGIT_CALLING_CODES.has(Number(digits.slice(0, 2))) ? digits.slice(0, 2) : digits.slice(0, 3);
}

/**
 * Parse user/provider phone input. Accepted US forms: 10 digits in any punctuation
 * ("(512) 555-0199", "512.555.0199"), 11 digits led by 1 ("1-512-555-0199"), and
 * "+1" followed by 10 digits. A leading "+" (or "00") with any other calling code →
 * `unsupported_country`. Everything else → `invalid`.
 */
export function parsePhone(raw: string): PhoneParseResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: 'empty' };
  // Letters mean it isn't a number (vanity numbers / extensions are not supported).
  if (/[a-z]/i.test(trimmed)) return { ok: false, reason: 'invalid' };
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return { ok: false, reason: 'invalid' };
  const international = trimmed.startsWith('+') || trimmed.startsWith('00');
  if (!trimmed.startsWith('+') && trimmed.startsWith('00')) digits = digits.slice(2);

  const us = (national: string): PhoneParseResult =>
    // NANP area codes start with 2–9 (a leading 0/1 is never a valid US number).
    /^[2-9]\d{9}$/.test(national)
      ? { ok: true, country: 'US', e164: `+1${national}`, national }
      : { ok: false, reason: 'invalid' };

  if (international) {
    if (digits.length < 7 || digits.length > 15) return { ok: false, reason: 'invalid' };
    if (digits.startsWith('1')) return digits.length === 11 ? us(digits.slice(1)) : { ok: false, reason: 'invalid' };
    return { ok: false, reason: 'unsupported_country', e164: `+${digits}`, countryCallingCode: callingCodeOf(digits) };
  }
  if (digits.length === 10) return us(digits);
  if (digits.length === 11 && digits.startsWith('1')) return us(digits.slice(1));
  return { ok: false, reason: 'invalid' };
}

/**
 * Format-only normalization to E.164 (storage form). An explicit country code
 * (leading `+`) is kept as-is when it is a valid E.164 length (7–15 digits); a bare
 * number uses US rules (10 digits → `+1…`, or 11 digits led by `1`). This does NOT
 * mean the number is supported for matching — use `parsePhone` for that.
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
