import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AccountDiscoveryProvider, AccountHit } from './interfaces.js';

const execFileAsync = promisify(execFile);

/**
 * Holehe account-discovery provider — wraps the open-source `holehe` CLI
 * (github.com/megadose/holehe), which checks ~120 services for whether an email is
 * registered (via each site's password-reset/login response, without ever logging in).
 *
 * This adapter shells out to the CLI, so it is DEV-REAL: it runs where Python + holehe
 * are installed. In CI / prod images without holehe it is never selected (the factory
 * defaults to the mock, and force-mock-providers guards smoke/seed). That mirrors how
 * SerpAPI / LeakCheck are real when configured and mock otherwise.
 *
 * GUARDRAILS: the caller restricts this to the user's OWN verified email; holehe only
 * reveals whether a registration EXISTS — never passwords, sessions, or account content.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// eslint-disable-next-line no-control-regex -- strip ANSI colour codes from CLI output
const ANSI_RE = /\[[0-9;]*m/g;

// Best-effort grouping for the common services holehe checks; unknown → null.
const SITE_CATEGORY: Record<string, string> = {
  'twitter.com': 'social',
  'instagram.com': 'social',
  'facebook.com': 'social',
  'snapchat.com': 'social',
  'pinterest.com': 'social',
  'flickr.com': 'social',
  'plurk.com': 'social',
  'tumblr.com': 'social',
  'spotify.com': 'media',
  'lastpass.com': 'security',
  'office365.com': 'productivity',
  'firefox.com': 'productivity',
  'eventbrite.com': 'events',
  'freelancer.com': 'work',
  'coroflot.com': 'work',
  'github.com': 'dev',
  'gitlab.com': 'dev',
  'devrant.com': 'dev',
  'amazon.com': 'shopping',
  'ebay.com': 'shopping',
  'wordpress.com': 'blog',
  'diigo.com': 'productivity',
  'xnxx.com': 'adult',
  'xvideos.com': 'adult',
  'pornhub.com': 'adult',
};

/** Parse holehe's `--only-used --no-color` stdout into account hits. Pure + testable. */
export function parseHoleheOutput(stdout: string): AccountHit[] {
  const seen = new Set<string>();
  const hits: AccountHit[] = [];
  for (const rawLine of stdout.replace(ANSI_RE, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    // A positive registration line looks like: "[+] twitter.com"
    const m = /^\[\+\]\s+(\S+)/.exec(line);
    if (!m) continue;
    const site = m[1]!.toLowerCase();
    if (!site.includes('.') || seen.has(site)) continue;
    seen.add(site);
    hits.push({
      site,
      category: SITE_CATEGORY[site] ?? null,
      url: `https://${site}`,
    });
  }
  return hits;
}

export class HoleheAccountProvider implements AccountDiscoveryProvider {
  readonly live = true;

  constructor(
    private readonly binary = 'holehe',
    private readonly timeoutMs = 120_000,
  ) {}

  async discoverAccounts(email: string): Promise<AccountHit[]> {
    // Validate BEFORE spawning. execFile (no shell) already blocks shell injection, but a
    // malformed value would just waste a process — reject it up front.
    if (!EMAIL_RE.test(email)) return [];
    try {
      const { stdout } = await execFileAsync(
        this.binary,
        [email, '--only-used', '--no-color'],
        { timeout: this.timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      );
      return parseHoleheOutput(stdout);
    } catch (err) {
      // A non-zero exit with partial stdout still carries useful hits — salvage them.
      const stdout = (err as { stdout?: string })?.stdout;
      if (typeof stdout === 'string' && stdout.length > 0) return parseHoleheOutput(stdout);
      throw new Error(`holehe lookup failed: ${(err as Error).message}`);
    }
  }
}
