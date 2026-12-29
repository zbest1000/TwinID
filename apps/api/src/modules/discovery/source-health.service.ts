import { safeFetch } from '../../shared/providers/safe-fetch.js';
import { classifyFailure } from '../directory/monitor.js';
import * as repo from './discovery.repo.js';

/**
 * Periodic health check of the sources scans use (brief §2.1 #5 / M2). Looks at each
 * source's website and records healthy / degraded / down + last_health_check_at + a
 * rolling success rate. Discovery skips 'down' sources (discovery.repo.listBrokers), so a
 * source is only marked down on evidence about the SITE: when our own network could not
 * reach it (DNS, proxy, egress policy, timeout) nothing is recorded and it stays in scans.
 *
 * Opt-out pages are watched separately by the directory monitor (modules/directory).
 */

const PROBE_TIMEOUT_MS = Number(process.env.SOURCE_HEALTH_TIMEOUT_MS) || 8_000;

type Health = 'healthy' | 'degraded' | 'down';

async function probe(baseUrl: string): Promise<Health | 'could_not_check'> {
  try {
    const res = await safeFetch(baseUrl, { maxBytes: 1_024, timeoutMs: PROBE_TIMEOUT_MS });
    // 401/403/405/429: the site is up and simply does not serve automated visitors.
    if (res.status < 400 || [401, 403, 405, 429].includes(res.status)) return 'healthy';
    return 'degraded';
  } catch (err) {
    return classifyFailure(err).kind === 'site_error' ? 'down' : 'could_not_check';
  }
}

export interface HealthCheckResult {
  checked: number;
  healthy: number;
  degraded: number;
  down: number;
  couldNotCheck: number;
}

export async function checkAllSources(): Promise<HealthCheckResult> {
  const sources = await repo.listCheckableSources();
  const result: HealthCheckResult = { checked: 0, healthy: 0, degraded: 0, down: 0, couldNotCheck: 0 };

  for (const source of sources) {
    const status = await probe(source.baseUrl!);
    if (status === 'could_not_check') {
      result.couldNotCheck++;
      continue;
    }
    result.checked++;
    result[status]++;
    // Nudge the rolling success rate toward the observation (EWMA-ish, bounded 0-100).
    const observed = status === 'healthy' ? 100 : status === 'degraded' ? 50 : 0;
    const nextRate = Math.round(source.successRate * 0.7 + observed * 0.3);
    await repo.updateSourceHealth(source.id, status, nextRate);
  }
  return result;
}
