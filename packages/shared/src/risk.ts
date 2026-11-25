/**
 * Risk scoring (§8). Six sub-scores 0-100 + weighted composite.
 * Weights are config-driven and will be overridable per user segment later.
 */

import { HIGH_RISK_THRESHOLD, MODERATE_RISK_THRESHOLD, type RiskBand } from './bands.js';

export interface RiskWeights {
  privacy: number;
  security: number;
  reputation: number;
  employment: number;
  family: number;
  executive: number;
}

// Default composite weights from §8.
export const DEFAULT_RISK_WEIGHTS: RiskWeights = {
  privacy: 0.3,
  security: 0.25,
  reputation: 0.2,
  employment: 0.1,
  family: 0.1,
  executive: 0.05,
};

export interface RiskSubScores {
  privacy: number;
  security: number;
  reputation: number;
  employment: number;
  family: number;
  executive: number;
}

export function compositeRisk(
  sub: RiskSubScores,
  weights: RiskWeights = DEFAULT_RISK_WEIGHTS,
): number {
  const raw =
    sub.privacy * weights.privacy +
    sub.security * weights.security +
    sub.reputation * weights.reputation +
    sub.employment * weights.employment +
    sub.family * weights.family +
    sub.executive * weights.executive;
  return Math.max(0, Math.min(100, Math.round(raw)));
}

// Single source of truth for the §8 High/Moderate/Low cutoffs lives in ./bands.ts
// (together with the confidence + exposure bands and their plain-language labels).
// Every consumer — the API band, the SQL aggregates, the "high risk only" filter and
// the web app — imports from @twinid/shared instead of re-typing the numbers.
export * from './bands.js';

/**
 * Map a composite risk score (§8) to a band. The API attaches the band to every
 * finding so the client renders it directly instead of re-deriving the cutoffs.
 */
export function riskBandFor(score: number): RiskBand {
  if (score >= HIGH_RISK_THRESHOLD) return 'high';
  if (score >= MODERATE_RISK_THRESHOLD) return 'moderate';
  return 'low';
}

/** Inverse of riskBandFor: the inclusive score range for a band (for filtering). */
export function riskBandRange(band: RiskBand): { min: number; max: number } {
  switch (band) {
    case 'high':
      return { min: HIGH_RISK_THRESHOLD, max: 100 };
    case 'moderate':
      return { min: MODERATE_RISK_THRESHOLD, max: HIGH_RISK_THRESHOLD - 1 };
    case 'low':
      return { min: 0, max: MODERATE_RISK_THRESHOLD - 1 };
  }
}
