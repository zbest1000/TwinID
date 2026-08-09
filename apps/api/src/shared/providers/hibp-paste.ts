import type { PasteProvider, PasteRecord } from './interfaces.js';

/**
 * HIBP paste provider (brief §4). `GET /api/v3/pasteAccount/{email}` returns the public
 * paste-site dumps (Pastebin, …) an email has appeared in. AUTHENTICATED — it needs a
 * COMMERCIAL hibp-api-key; the free TEST key 401s on this endpoint (unlike breachedAccount),
 * so it only activates when a real key is configured.
 *
 * GUARDRAILS (§3): a paste exposes the FACT that an address appeared in a dump plus metadata
 * (source, date, how many addresses were in it) — never passwords. Passwords live only in the
 * separate Pwned Passwords service, queried via k-anonymity.
 */
interface HibpPasteModel {
  Source: string;
  Id: string;
  Title?: string | null;
  Date?: string | null;
  EmailCount?: number;
}

/** Resolve a public URL from Source + Id where the site allows it. */
function pasteUrl(source: string, id: string): string | null {
  if (source === 'Pastebin') return `https://pastebin.com/${encodeURIComponent(id)}`;
  if (source === 'AdHocUrl' && /^https?:\/\//i.test(id)) return id;
  return null;
}

export class HibpPasteProvider implements PasteProvider {
  private readonly base = 'https://haveibeenpwned.com/api/v3';
  private readonly timeoutMs = Number(process.env.PROVIDER_TIMEOUT_MS) || 10_000;

  constructor(
    private readonly apiKey: string,
    private readonly userAgent = 'TwinID/1.0 (privacy-footprint-monitoring)',
  ) {}

  async lookupEmail(email: string): Promise<PasteRecord[]> {
    const url = `${this.base}/pasteaccount/${encodeURIComponent(email)}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: {
        'hibp-api-key': this.apiKey,
        'user-agent': this.userAgent,
        accept: 'application/json',
      },
    });

    if (res.status === 404) return []; // not in any paste (the common, healthy case)
    if (res.status === 401) throw new Error('HIBP_API_KEY is missing or invalid.');
    if (res.status === 403) throw new Error('HIBP rejected the request (User-Agent required).');
    if (res.status === 429) {
      const retry = res.headers.get('retry-after') ?? 'unknown';
      throw new Error(`HIBP rate limited; retry after ${retry}s.`);
    }
    if (!res.ok) throw new Error(`HIBP paste lookup returned HTTP ${res.status}.`);

    const pastes = (await res.json()) as HibpPasteModel[];
    return pastes.map((p) => ({
      source: p.Source,
      id: p.Id,
      title: p.Title ?? null,
      date: p.Date ?? null,
      // Metadata only — never any password/secret from the paste content.
      emailCount: p.EmailCount ?? 0,
      url: pasteUrl(p.Source, p.Id),
    }));
  }
}

/**
 * No-op paste provider used when no real HIBP key is configured (dev/CI). Returns no pastes
 * and makes no network calls, so scans stay hermetic and never fabricate paste findings.
 */
export class NoopPasteProvider implements PasteProvider {
  async lookupEmail(_email: string): Promise<PasteRecord[]> {
    return [];
  }
}
