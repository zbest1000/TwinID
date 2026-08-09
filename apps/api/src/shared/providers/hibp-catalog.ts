import type { BreachCatalogEntry, BreachCatalogProvider } from './interfaces.js';

/**
 * Keyless HIBP breach-catalogue provider (brief §4). Reads the PUBLIC breach model from
 * `GET /api/v3/breach/{name}` and `GET /api/v3/latestBreach` — no `hibp-api-key` required
 * (only a descriptive user-agent per HIBP's rules). Used to ENRICH breach findings: a bare
 * breach name from any breach provider becomes real data classes + prevalence + the
 * malware/stealer-log/sensitive flags.
 *
 * Breach metadata is effectively static and Cloudflare-cached at the edge, so we memoise per
 * breach name (misses included) for the process lifetime — a scan hits the same breach across
 * many emails and HIBP asks callers not to query more than necessary.
 *
 * GUARDRAILS (§3): `DataClasses` are category LABELS ("Passwords") — never the secret values,
 * exactly as with the authenticated breach APIs.
 */

interface HibpBreachModel {
  Name: string;
  Title?: string;
  Domain?: string;
  BreachDate?: string;
  PwnCount?: number;
  Description?: string;
  DataClasses?: string[];
  IsSensitive?: boolean;
  IsMalware?: boolean;
  IsStealerLog?: boolean;
  IsSpamList?: boolean;
  LogoPath?: string;
}

/** Strip HTML tags/entities from HIBP breach descriptions so they're safe as plain text. */
function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function toEntry(b: HibpBreachModel): BreachCatalogEntry {
  return {
    name: b.Name,
    title: b.Title ?? b.Name,
    domain: b.Domain || null,
    description: b.Description ? stripHtml(b.Description) : '',
    breachDate: b.BreachDate ?? null,
    pwnCount: b.PwnCount ?? 0,
    dataClasses: b.DataClasses ?? [],
    isSensitive: b.IsSensitive ?? false,
    isMalware: b.IsMalware ?? false,
    isStealerLog: b.IsStealerLog ?? false,
    isSpamList: b.IsSpamList ?? false,
    logoPath: b.LogoPath || null,
  };
}

export class HibpBreachCatalogProvider implements BreachCatalogProvider {
  private readonly base = 'https://haveibeenpwned.com/api/v3';
  private readonly timeoutMs = Number(process.env.PROVIDER_TIMEOUT_MS) || 10_000;
  // Memoise resolved names (including misses, stored as null) for the process lifetime.
  private readonly cache = new Map<string, BreachCatalogEntry | null>();

  constructor(private readonly userAgent = 'TwinID/1.0 (privacy-footprint-monitoring)') {}

  private async get(path: string): Promise<HibpBreachModel | null> {
    const res = await fetch(`${this.base}/${path}`, {
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { 'user-agent': this.userAgent, accept: 'application/json' },
    });
    if (res.status === 404) return null;
    if (res.status === 429) {
      const retry = res.headers.get('retry-after') ?? 'unknown';
      throw new Error(`HIBP catalogue rate limited; retry after ${retry}s.`);
    }
    if (!res.ok) throw new Error(`HIBP catalogue returned HTTP ${res.status}.`);
    return (await res.json()) as HibpBreachModel;
  }

  async getBreach(name: string): Promise<BreachCatalogEntry | null> {
    const key = name.trim();
    if (!key) return null;
    const cacheKey = key.toLowerCase();
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined) return cached;
    const model = await this.get(`breach/${encodeURIComponent(key)}`);
    const entry = model ? toEntry(model) : null;
    this.cache.set(cacheKey, entry);
    return entry;
  }

  async latestBreach(): Promise<BreachCatalogEntry | null> {
    const model = await this.get('latestbreach');
    return model ? toEntry(model) : null;
  }
}

/**
 * No-op catalogue used when no real breach source is configured (CI / offline dev). It makes
 * NO network calls, so scans that run against the mock breach provider stay hermetic.
 */
export class NoopBreachCatalogProvider implements BreachCatalogProvider {
  async getBreach(_name: string): Promise<BreachCatalogEntry | null> {
    return null;
  }
  async latestBreach(): Promise<BreachCatalogEntry | null> {
    return null;
  }
}
