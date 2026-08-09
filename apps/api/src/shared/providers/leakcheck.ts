import type { BreachProvider, BreachRecord } from './interfaces.js';

/**
 * LeakCheck breach provider — a FREE, keyless real breach source (leakcheck.io public
 * API). An owner-chosen alternative to the paid HIBP key: same BreachProvider contract,
 * so it drops into the factory without touching domain logic.
 *
 * GUARDRAILS (brief §3): the public API returns breach SOURCE names + exposed-data
 * CATEGORY labels (e.g. "email", "password", "phone") — never the actual secret
 * values. We keep only those labels (to drive the security-risk heuristic) and NEVER
 * surface password material, exactly as with HIBP.
 *
 * The public endpoint is rate-limited (a few requests/min); discovery does one lookup
 * per email, and the worker layer retries with backoff on 429.
 */
interface LeakCheckPublicResponse {
  success: boolean;
  found?: number;
  fields?: string[];
  sources?: Array<{ name: string; date?: string }>;
  error?: string;
}

const MAX_SOURCES = 25; // cap findings per email; a hit can span thousands of sources

function looksLikeDomain(name: string): boolean {
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(name);
}

/** Title-case a LeakCheck field label ("last_name" → "Last name"). Labels only. */
function humaniseField(field: string): string {
  const s = field.replace(/[_-]+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export class LeakCheckBreachProvider implements BreachProvider {
  private readonly base = 'https://leakcheck.io/api/public';
  private readonly timeoutMs = Number(process.env.PROVIDER_TIMEOUT_MS) || 10_000;

  constructor(private readonly userAgent = 'TwinID/1.0 (privacy-footprint-monitoring)') {}

  async lookupEmail(email: string): Promise<BreachRecord[]> {
    const url = `${this.base}?check=${encodeURIComponent(email)}`;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { 'user-agent': this.userAgent, accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new Error('LeakCheck request failed (network error).');
    }
    if (res.status === 429) throw new Error('LeakCheck rate limited; retry shortly.');
    if (res.status === 400 || res.status === 422) return []; // malformed query → treat as no hits
    if (!res.ok) throw new Error(`LeakCheck returned HTTP ${res.status}.`);

    const body = (await res.json()) as LeakCheckPublicResponse;
    if (!body.success || !body.sources || body.sources.length === 0) return [];

    // Aggregate exposed-data CATEGORY labels (never values) — the public API reports
    // these across the account's breaches, so they're attached to each source record.
    const dataClasses = (body.fields ?? [])
      .filter((f) => typeof f === 'string')
      .map(humaniseField)
      .filter(Boolean);

    return body.sources.slice(0, MAX_SOURCES).map((s) => ({
      breachName: s.name,
      dateAdded: s.date ? `${s.date}-01T00:00:00Z`.slice(0, 24) : null, // "2019-11" → ISO-ish
      dataClasses, // category labels only — GUARDRAIL: never password values
      email,
      domain: looksLikeDomain(s.name) ? s.name.toLowerCase() : null,
    }));
  }
}
