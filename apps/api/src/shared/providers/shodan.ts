import type { ExposedService, InfrastructureProvider } from './interfaces.js';

/**
 * Shodan infrastructure-exposure provider (OSINT). Queries the Shodan REST API for
 * internet-exposed services/devices referencing a domain or org. Used as a STAFF
 * recon capability (admin-gated), not the consumer footprint scan — Shodan indexes
 * infrastructure, which only ties to an individual via a personal domain/IP.
 *
 * GUARDRAIL: we surface non-sensitive service metadata (host, port, product, org).
 * We do not store raw banners or anything that could include credentials.
 */
export class ShodanProvider implements InfrastructureProvider {
  public readonly live = true;
  private readonly base = 'https://api.shodan.io';

  constructor(private readonly apiKey: string) {}

  async searchExposure(query: string, opts: { limit?: number } = {}): Promise<ExposedService[]> {
    const limit = opts.limit ?? 20;
    // Shodan's REST API authenticates via the `key` query param. To keep the
    // key-bearing URL out of any error log, we catch fetch-level (network) errors
    // and re-throw a sanitized message that never contains the URL or key.
    const url = `${this.base}/shodan/host/search?key=${encodeURIComponent(this.apiKey)}&query=${encodeURIComponent(query)}`;
    const timeoutMs = Number(process.env.PROVIDER_TIMEOUT_MS) || 10_000;
    let res: Response;
    try {
      // Cap the call so a hung Shodan socket can't stall a scan (audit F05).
      res = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new Error('Shodan request failed (network error).');
    }
    if (res.status === 401) throw new Error('SHODAN_API_KEY is missing or invalid.');
    if (res.status === 429) throw new Error('Shodan rate limited.');
    if (!res.ok) throw new Error(`Shodan returned HTTP ${res.status}.`);

    const body = (await res.json()) as {
      matches?: Array<{
        ip_str?: string;
        port?: number;
        transport?: string;
        hostnames?: string[];
        org?: string | null;
        product?: string | null;
      }>;
    };

    return (body.matches ?? []).slice(0, limit).map((m) => ({
      ip: m.ip_str ?? '',
      port: m.port ?? 0,
      transport: m.transport ?? 'tcp',
      hostnames: m.hostnames ?? [],
      org: m.org ?? null,
      product: m.product ?? null,
      summary: [m.product, m.port ? `port ${m.port}` : null, (m.hostnames ?? [])[0]]
        .filter(Boolean)
        .join(' · '),
    }));
  }
}

/** Used when no Shodan key is configured: returns no exposure (and reports not-live). */
export class NoopInfrastructureProvider implements InfrastructureProvider {
  public readonly live = false;
  async searchExposure(_query?: string, _opts?: { limit?: number }): Promise<ExposedService[]> {
    return [];
  }
}
