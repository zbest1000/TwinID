import type { AccountDiscoveryProvider, AccountHit } from './interfaces.js';

/**
 * EmailRep account-discovery provider (emailrep.io). EmailRep returns a reputation
 * report for an email, including `details.profiles` — the public services it's seen
 * associated with. We surface those as account hits, so EmailRep drops into the same
 * AccountDiscoveryProvider slot as Holehe. Unlike Holehe (a Python CLI, dev-real only),
 * EmailRep is a plain HTTPS call, so it also runs in CI/prod when a key is configured.
 *
 * Free without a key but heavily rate-limited; a free key (emailrep.io) raises limits.
 *
 * GUARDRAIL: EmailRep reports reputation + associated public profiles, never any
 * credential — we keep only the profile list, consistent with the no-password rule.
 */
interface EmailRepResponse {
  email?: string;
  reputation?: string;
  details?: { profiles?: string[] };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// EmailRep reports bare service slugs ("twitter"); map the common ones to a registrable
// host + a category so the UI can link out. Unknown slugs pass through with no URL.
const PROFILE_MAP: Record<string, { domain: string; category: string | null }> = {
  twitter: { domain: 'twitter.com', category: 'social' },
  facebook: { domain: 'facebook.com', category: 'social' },
  instagram: { domain: 'instagram.com', category: 'social' },
  pinterest: { domain: 'pinterest.com', category: 'social' },
  flickr: { domain: 'flickr.com', category: 'social' },
  foursquare: { domain: 'foursquare.com', category: 'social' },
  aboutme: { domain: 'about.me', category: 'social' },
  disqus: { domain: 'disqus.com', category: 'social' },
  vimeo: { domain: 'vimeo.com', category: 'media' },
  spotify: { domain: 'spotify.com', category: 'media' },
  lastfm: { domain: 'last.fm', category: 'media' },
  soundcloud: { domain: 'soundcloud.com', category: 'media' },
  github: { domain: 'github.com', category: 'dev' },
  gitlab: { domain: 'gitlab.com', category: 'dev' },
  bitbucket: { domain: 'bitbucket.org', category: 'dev' },
  wordpress: { domain: 'wordpress.com', category: 'blog' },
  medium: { domain: 'medium.com', category: 'blog' },
  gravatar: { domain: 'gravatar.com', category: 'account' },
  google: { domain: 'google.com', category: 'account' },
  microsoft: { domain: 'microsoft.com', category: 'account' },
  amazon: { domain: 'amazon.com', category: 'shopping' },
  ebay: { domain: 'ebay.com', category: 'shopping' },
  airbnb: { domain: 'airbnb.com', category: 'travel' },
};

/** Map an EmailRep report's `details.profiles` to account hits. Pure + testable. */
export function parseEmailRepProfiles(body: EmailRepResponse): AccountHit[] {
  const profiles = body?.details?.profiles;
  if (!Array.isArray(profiles)) return [];
  const seen = new Set<string>();
  const hits: AccountHit[] = [];
  for (const raw of profiles) {
    if (typeof raw !== 'string') continue;
    const slug = raw.trim().toLowerCase();
    if (!slug) continue;
    const mapped = PROFILE_MAP[slug];
    const site = mapped?.domain ?? slug;
    if (seen.has(site)) continue;
    seen.add(site);
    hits.push({
      site,
      category: mapped?.category ?? null,
      url: mapped ? `https://${mapped.domain}` : null,
    });
  }
  return hits;
}

export class EmailRepAccountProvider implements AccountDiscoveryProvider {
  readonly live = true;
  private readonly base = 'https://emailrep.io';
  private readonly timeoutMs = Number(process.env.PROVIDER_TIMEOUT_MS) || 10_000;

  constructor(
    private readonly apiKey?: string,
    private readonly userAgent = 'TwinID/1.0 (privacy-footprint-monitoring)',
  ) {}

  async discoverAccounts(email: string): Promise<AccountHit[]> {
    if (!EMAIL_RE.test(email)) return [];
    const headers: Record<string, string> = { 'user-agent': this.userAgent, accept: 'application/json' };
    if (this.apiKey) headers['Key'] = this.apiKey;

    let res: Response;
    try {
      res = await fetch(`${this.base}/${encodeURIComponent(email)}`, {
        headers,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new Error('EmailRep request failed (network error).');
    }
    if (res.status === 401) throw new Error('EmailRep rejected the API key (401).');
    if (res.status === 429) throw new Error('EmailRep rate limited; retry shortly.');
    if (res.status === 400) return []; // malformed query → treat as no hits
    if (!res.ok) throw new Error(`EmailRep returned HTTP ${res.status}.`);

    return parseEmailRepProfiles((await res.json()) as EmailRepResponse);
  }
}
