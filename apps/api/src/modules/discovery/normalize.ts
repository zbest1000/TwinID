/**
 * Normalization stage of the matching pipeline (§7.1 step 1). Pure functions so they
 * can be regression-tested against the benchmark set independently of I/O.
 */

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

/** Stable hash input for finding de-dup: scheme+host+path, no query/fragment, no trailing slash. */
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.protocol}//${u.host.toLowerCase()}${path}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}
