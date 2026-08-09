import * as repo from '../discovery/discovery.repo.js';

/**
 * Exposure score (§8.1): 0–100, higher = safer. Recomputed after each scan and after
 * a verified removal; history is stored for the trend chart. Penalize confirmed
 * high-risk findings + unresolved items + average risk; reward verified removals.
 */

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export interface ExposureResult {
  score: number;
  privacyComponent: number;
  securityComponent: number;
  reputationComponent: number;
  highRiskConfirmed: number;
  unresolved: number;
  removed: number;
}

export async function recompute(identityId: string): Promise<ExposureResult> {
  const s = await repo.findingStats(identityId);
  const penalty =
    Math.min(50, s.highRiskConfirmed * 10) +
    Math.min(30, s.unresolved * 2) +
    (s.avgRisk / 100) * 20;
  const reward = Math.min(15, s.removed * 3);
  const score = clamp(100 - penalty + reward);

  // Component "safety" scores per dimension (higher = safer). MVP uses overall avg
  // risk as the basis; per-dimension breakdown is refined when sub-scores are surfaced.
  const safety = clamp(100 - s.avgRisk);
  const result: ExposureResult = {
    score,
    privacyComponent: safety,
    securityComponent: safety,
    reputationComponent: safety,
    highRiskConfirmed: s.highRiskConfirmed,
    unresolved: s.unresolved,
    removed: s.removed,
  };

  await repo.insertExposure({
    identityId,
    score,
    privacyComponent: result.privacyComponent,
    securityComponent: result.securityComponent,
    reputationComponent: result.reputationComponent,
  });
  return result;
}

export async function current(identityId: string) {
  const latest = await repo.latestExposure(identityId);
  const stats = await repo.findingStats(identityId);
  return {
    score: latest?.score ?? null,
    privacyComponent: latest?.privacyComponent ?? null,
    securityComponent: latest?.securityComponent ?? null,
    reputationComponent: latest?.reputationComponent ?? null,
    computedAt: latest?.computedAt ?? null,
    totals: stats,
  };
}

export async function history(identityId: string) {
  const rows = await repo.exposureHistory(identityId);
  return rows.map((r) => ({ score: r.score, computedAt: r.computedAt }));
}
