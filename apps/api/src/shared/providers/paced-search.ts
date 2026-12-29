import type { SearchProvider, SearchResult } from './interfaces.js';

/**
 * Paces calls to a search provider so a scan does not burst.
 *
 * A scan plans ~50 searches. Fired back to back they finish in seconds, which is
 * exactly what gets a client refused: the keyless DuckDuckGo endpoint answers with a
 * bot challenge after the first few, and Brave's free plan allows one request a
 * second. This wrapper:
 *
 *  - runs searches ONE AT A TIME, at least `minIntervalMs` apart (plus jitter);
 *  - when the provider says it is being throttled or blocked, waits `backoffMs` and
 *    retries that search once;
 *  - after `breakerThreshold` searches in a row are still refused, stops asking for
 *    `breakerCooldownMs` and fails fast, so a blocked scan ends promptly and says so
 *    instead of grinding through every remaining source.
 *
 * It never invents results: a refused search stays an error the scan reports.
 */
export interface PacingOptions {
  minIntervalMs: number;
  jitterMs?: number;
  backoffMs?: number;
  breakerThreshold?: number;
  breakerCooldownMs?: number;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

export const BLOCKED_FAST_MESSAGE =
  'Search provider is refusing requests right now; the remaining searches were skipped. Try again later.';

/** True for the errors a provider raises when it is throttling or blocking us. */
export function isThrottleError(err: unknown): boolean {
  return err instanceof Error && /rate limited|bot challenge|blocked the request|HTTP 429/i.test(err.message);
}

export class PacedSearchProvider implements SearchProvider {
  private tail: Promise<unknown> = Promise.resolve();
  private lastStart = 0;
  private refusedInARow = 0;
  private openUntil = 0;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly random: () => number;

  constructor(
    private readonly inner: SearchProvider,
    private readonly opts: PacingOptions,
  ) {
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = opts.now ?? Date.now;
    this.random = opts.random ?? Math.random;
  }

  search(query: string, opts: { siteFilter?: string; limit?: number } = {}): Promise<SearchResult[]> {
    const run = this.tail.then(() => this.paced(query, opts));
    // Keep the queue moving whether this search succeeds or fails.
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async paced(query: string, opts: { siteFilter?: string; limit?: number }): Promise<SearchResult[]> {
    if (this.now() < this.openUntil) throw new Error(BLOCKED_FAST_MESSAGE);
    await this.waitTurn();
    try {
      const results = await this.inner.search(query, opts);
      this.refusedInARow = 0;
      return results;
    } catch (err) {
      if (!isThrottleError(err)) throw err;
      await this.sleep(this.opts.backoffMs ?? 15_000);
      this.lastStart = this.now();
      try {
        const results = await this.inner.search(query, opts);
        this.refusedInARow = 0;
        return results;
      } catch (again) {
        if (isThrottleError(again)) {
          this.refusedInARow += 1;
          if (this.refusedInARow >= (this.opts.breakerThreshold ?? 3)) {
            this.openUntil = this.now() + (this.opts.breakerCooldownMs ?? 10 * 60_000);
            this.refusedInARow = 0;
          }
        }
        throw again;
      }
    }
  }

  private async waitTurn(): Promise<void> {
    const gap = this.opts.minIntervalMs + Math.floor(this.random() * (this.opts.jitterMs ?? 0));
    const wait = this.lastStart + gap - this.now();
    if (this.lastStart > 0 && wait > 0) await this.sleep(wait);
    this.lastStart = this.now();
  }
}

/** Default spacing per provider; `SEARCH_MIN_INTERVAL_MS` overrides (0 disables pacing). */
export function pacingFor(provider: string, env: NodeJS.ProcessEnv = process.env): PacingOptions | null {
  const defaults: Record<string, PacingOptions> = {
    // Keyless public endpoint: be slow and a little irregular.
    duckduckgo: { minIntervalMs: 4_000, jitterMs: 2_000, backoffMs: 20_000 },
    // Brave's free plan allows 1 request/second.
    brave: { minIntervalMs: 1_100, backoffMs: 2_000 },
    serpapi: { minIntervalMs: 250, backoffMs: 5_000 },
  };
  const base = defaults[provider];
  if (!base) return null;
  const raw = env.SEARCH_MIN_INTERVAL_MS;
  if (raw === undefined || raw.trim() === '') return base;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return base;
  return n === 0 ? null : { ...base, minIntervalMs: n };
}

export function withPacing(provider: string, inner: SearchProvider): SearchProvider {
  const opts = pacingFor(provider);
  return opts ? new PacedSearchProvider(inner, opts) : inner;
}
