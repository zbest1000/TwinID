const HEX5 = /^[0-9a-fA-F]{5}$/;

/**
 * HIBP Pwned Passwords range API — k-anonymity password check.
 *
 * The CLIENT (browser) SHA-1-hashes the candidate password and sends ONLY the first 5 hex
 * characters of that hash. We forward that prefix to HIBP and return the raw `SUFFIX:COUNT`
 * lines. The password — and even its full hash — never reach this server: a 5-char prefix
 * matches hundreds of candidate hashes (k-anonymity), so it can't be reversed to a password.
 * We store and log nothing. `Add-Padding` pads the response so its length can't hint at how
 * many suffixes the prefix has. This is the same model HIBP itself promotes, and it keeps
 * the feature inside TwinID's "never handle password material" guardrail (§3).
 *
 * We deliberately do NOT ship the full offline Pwned Passwords corpus (~30-40 GB via the
 * downloader) — the online range API is free, keyless, always current, and zero-ops.
 */
export class PwnedPasswordsProvider {
  private readonly base = 'https://api.pwnedpasswords.com/range';
  private readonly timeoutMs = Number(process.env.PROVIDER_TIMEOUT_MS) || 10_000;

  constructor(private readonly userAgent = 'TwinID/1.0 (privacy-footprint-monitoring)') {}

  async range(prefix: string): Promise<string> {
    if (!HEX5.test(prefix)) throw new Error('prefix must be exactly 5 hex characters');
    const res = await fetch(`${this.base}/${prefix.toUpperCase()}`, {
      headers: { 'user-agent': this.userAgent, 'Add-Padding': 'true' },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`Pwned Passwords returned HTTP ${res.status}`);
    return res.text();
  }
}

/**
 * Find the breach count for a SHA-1 hash SUFFIX within a range response. Pure so it's the
 * browser that runs it — the suffix never leaves the client. Padding rows carry a count of
 * 0 and simply don't match. (Reference implementation; the web client has its own copy.)
 */
export function pwnedCountForSuffix(rangeText: string, suffix: string): number {
  const target = suffix.trim().toUpperCase();
  for (const line of rangeText.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    if (line.slice(0, idx).trim().toUpperCase() === target) {
      return Number(line.slice(idx + 1).trim()) || 0;
    }
  }
  return 0;
}
