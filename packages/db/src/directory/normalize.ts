/** Name / host / URL / email normalisation for the broker directory. Pure. */

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;

/** "That’s Them" → "thatsthem"; "Addresses.com" → "addresses". The match key for names. */
export function nameKey(name: string): string {
  return name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\.com\s*$/, '')
    .replace(/[^a-z0-9]+/g, '');
}

/** Hostname without a leading www., or null. Accepts "wyty.com" as well as full URLs. */
export function hostKey(url: string | null | undefined): string | null {
  const clean = cleanUrl(url);
  return clean ? new URL(clean).hostname.replace(/^www\./, '') : null;
}

/** A validated absolute http(s) URL, or null ("None", "Embedded", "N/A", prose …). */
export function cleanUrl(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim();
  if (!s || /\s/.test(s) || !s.includes('.') || s.includes('@')) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return null;
    return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}

/** Site root of a URL ("https://clustrmaps.com/p/" → "https://clustrmaps.com"). */
export function originOf(raw: string | null | undefined): string | null {
  const u = cleanUrl(raw);
  return u ? new URL(u).origin : null;
}

/**
 * Comparison key for URLs: scheme, www., fragment, trailing slash and host case do not
 * make two links different; path and query do.
 */
export function urlKey(raw: string | null | undefined): string | null {
  const clean = cleanUrl(raw);
  if (!clean) return null;
  const u = new URL(clean);
  return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`;
}

/** Every address in a string, lower-cased and de-duplicated. Tolerates "privacy@ site.com". */
export function extractEmails(text: string | null | undefined): string[] {
  const found = (text ?? '').replace(/@\s+/g, '@').match(EMAIL_RE) ?? [];
  return [...new Set(found.map((e) => e.toLowerCase()))];
}

/**
 * Cloudflare shows visitors an address by XOR-ing it with its first byte in the page's
 * own script. A browser decodes it on load; we do the same to read the page as shown.
 */
export function decodeCfEmail(hex: string): string | null {
  if (!/^(?:[0-9a-f]{2}){2,}$/i.test(hex)) return null;
  const bytes = Buffer.from(hex, 'hex');
  const key = bytes[0]!;
  const text = Buffer.from(bytes.subarray(1).map((b) => b ^ key)).toString('utf8');
  return text.includes('@') ? text : null;
}

/** The first usable URL in a value that may hold several, or a URL next to an address. */
export function firstUrl(text: string | null | undefined): string | null {
  for (const part of (text ?? '').split(/[\s,|&]+(?=\S)/)) {
    const u = cleanUrl(part);
    if (u) return u;
  }
  return null;
}

const FREE_MAIL = /@(?:gmail|yahoo|hotmail|outlook|aol|icloud|proton(?:mail)?)\./;
const ROLE_WORD =
  /privacy|support|info|contact|data|opt|remov|help|custom|service|legal|complian|mail|press|webmaster|hello|client|research|request|admin|office|care|protection|issues/;

/**
 * An address a user should not be told to write to: a named person's mailbox
 * (first.last@) or a free-mail account. Sending personal details there is a risk to the
 * user, and TwinID has no business publishing individuals' addresses.
 */
export function isPersonalAddress(email: string): boolean {
  if (FREE_MAIL.test(email)) return true;
  const local = email.split('@')[0]!;
  return /^[a-z]+\.[a-z]+$/.test(local) && !ROLE_WORD.test(local);
}
