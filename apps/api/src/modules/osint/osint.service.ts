import { writeAudit } from '../../shared/audit/audit-service.js';
import { getInfrastructureProvider } from '../../shared/providers/factory.js';
import type { ReqCtx } from '../auth/auth.service.js';

/**
 * Infrastructure-exposure OSINT lookups (Shodan). Staff-only recon: given a domain,
 * return exposed services/devices. Kept out of the consumer footprint scan because
 * Shodan indexes infrastructure, not people — it only ties to an individual via a
 * personal domain. Every lookup is audited.
 */
export async function infrastructureExposure(
  adminUserId: string,
  domain: string,
  ctx: ReqCtx,
) {
  const provider = getInfrastructureProvider();
  const results = await provider.searchExposure(`hostname:${domain}`, { limit: 25 });
  await writeAudit({
    userId: adminUserId,
    actor: 'admin',
    action: 'osint.infrastructure_lookup',
    targetType: 'domain',
    targetId: domain,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return {
    live: provider.live, // false when no SHODAN_API_KEY is configured
    query: domain,
    count: results.length,
    results,
  };
}
