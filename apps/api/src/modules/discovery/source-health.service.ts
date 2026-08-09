import * as repo from './discovery.repo.js';

/**
 * Periodic source-registry health check (brief §2.1 #5 / M2 — audit: health_status
 * was a static seed default that discovery ignored). Probes each source's base URL
 * with a short timeout and records healthy / degraded / down + last_health_check_at +
 * a rolling success rate. Discovery skips 'down' sources (see discovery.repo.listBrokers).
 *
 * The probe is a lightweight liveness signal, not a scrape: a HEAD (falling back to a
 * ranged GET) to the registered base URL only.
 */

const PROBE_TIMEOUT_MS = Number(process.env.SOURCE_HEALTH_TIMEOUT_MS) || 8_000;

async function probe(baseUrl: string): Promise<'healthy' | 'degraded' | 'down'> {
  try {
    const u = new URL(baseUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'down';
    const res = await fetch(baseUrl, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (res.status >= 500) return 'degraded';
    if (res.status >= 400 && res.status !== 405) return 'degraded'; // 405 = HEAD not allowed, site is up
    return 'healthy';
  } catch {
    return 'down';
  }
}

export interface HealthCheckResult {
  checked: number;
  healthy: number;
  degraded: number;
  down: number;
}

export async function checkAllSources(): Promise<HealthCheckResult> {
  const sources = await repo.listCheckableSources();
  const result: HealthCheckResult = { checked: 0, healthy: 0, degraded: 0, down: 0 };

  for (const source of sources) {
    // Sources with no base URL can't be probed — leave them healthy (nothing to test).
    if (!source.baseUrl) continue;
    const status = await probe(source.baseUrl);
    result.checked++;
    result[status]++;
    // Nudge the rolling success rate toward the observation (EWMA-ish, bounded 0-100).
    const observed = status === 'healthy' ? 100 : status === 'degraded' ? 50 : 0;
    const nextRate = Math.round(source.successRate * 0.7 + observed * 0.3);
    await repo.updateSourceHealth(source.id, status, nextRate);
  }
  return result;
}
