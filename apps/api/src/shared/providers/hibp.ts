import type { BreachProvider, BreachRecord } from './interfaces.js';

/**
 * Real Have I Been Pwned breach provider (brief §4: "Breach data: HIBP commercial
 * API only"). Implements the same BreachProvider contract as the mock, so it drops
 * into the factory without touching domain logic.
 *
 * Uses HIBP REST API v3 (`GET /breachedaccount/{email}`). The HIBP MCP server
 * (https://haveibeenpwned.com/mcp) wraps the same data for agent/tool use; the app
 * itself calls the REST endpoint at runtime.
 *
 * GUARDRAILS (brief §3): HIBP never returns password material, and neither do we.
 * `dataClasses` are *category labels* (e.g. "Passwords", "Email addresses") — never
 * secret values — so they are safe to keep and feed the security-risk heuristic.
 */
export class HibpBreachProvider implements BreachProvider {
  private readonly base = 'https://haveibeenpwned.com/api/v3';

  constructor(
    private readonly apiKey: string,
    // HIBP requires a descriptive, app-identifying User-Agent or it returns 403.
    private readonly userAgent = 'TwinID/1.0 (privacy-footprint-monitoring)',
  ) {}

  // Cap every outbound call so a hung provider socket can't hold a scan open
  // indefinitely (audit F05). The worker layer adds retry/backoff on top.
  private readonly timeoutMs = Number(process.env.PROVIDER_TIMEOUT_MS) || 10_000;

  async lookupEmail(email: string): Promise<BreachRecord[]> {
    const url = `${this.base}/breachedaccount/${encodeURIComponent(email)}?truncateResponse=false`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: {
        'hibp-api-key': this.apiKey,
        'user-agent': this.userAgent,
        accept: 'application/json',
      },
    });

    // 404 = the account is in no breaches (the common, healthy case).
    if (res.status === 404) return [];
    if (res.status === 401) throw new Error('HIBP_API_KEY is missing or invalid.');
    if (res.status === 403) throw new Error('HIBP rejected the request (User-Agent required).');
    if (res.status === 429) {
      const retry = res.headers.get('retry-after') ?? 'unknown';
      throw new Error(`HIBP rate limited; retry after ${retry}s.`);
    }
    if (!res.ok) throw new Error(`HIBP returned HTTP ${res.status}.`);

    const breaches = (await res.json()) as Array<{
      Name: string;
      Title?: string;
      Domain?: string;
      AddedDate?: string;
      BreachDate?: string;
      DataClasses?: string[];
    }>;

    return breaches.map((b) => ({
      // Use the STABLE canonical Name (not the changeable Title): it's what the keyless
      // breach catalogue (`/breach/{name}`) and our dedup key resolve on. The human display
      // Title is recovered during catalogue enrichment.
      breachName: b.Name,
      dateAdded: b.AddedDate ?? b.BreachDate ?? null,
      // Category labels only — never password material.
      dataClasses: b.DataClasses ?? [],
      email,
      domain: b.Domain || null, // the real breached site
    }));
  }
}
