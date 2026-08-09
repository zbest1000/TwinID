/**
 * Confidence scoring (§7). Rule-based, config-driven so weights are tunable
 * without a deploy. This is the core of the product — treat changes as
 * regression-tested against the benchmark set (§9).
 */

export type SignalType =
  | 'email_exact'
  | 'username_unique'
  | 'name_full'
  | 'employer'
  | 'location_city'
  | 'school';

export interface ConfidenceWeights {
  email_exact: number;
  username_unique: number;
  name_full: number;
  employer: number;
  location_city: number;
  school: number;
  corroboration_bonus: number;
}

// Defaults from §7.2. Override via config/remote config, never hardcode at call sites.
export const DEFAULT_CONFIDENCE_WEIGHTS: ConfidenceWeights = {
  email_exact: 30,
  username_unique: 20,
  name_full: 15,
  employer: 10,
  location_city: 10,
  school: 5,
  corroboration_bonus: 10,
};

export type ConfidenceBand = 'very_high' | 'high' | 'medium' | 'low';

export function bandFor(score: number): ConfidenceBand {
  if (score >= 95) return 'very_high';
  if (score >= 80) return 'high';
  if (score >= 60) return 'medium';
  return 'low';
}

export interface MatchedSignal {
  type: SignalType;
  value: string;
}

export interface ScoreResult {
  score: number; // capped 0-100
  band: ConfidenceBand;
  contributingSignals: MatchedSignal[];
  /** Disambiguation guardrail tripped: name-only match held below/at Medium. */
  nameOnlyCapped: boolean;
}

const STRONG: SignalType[] = ['email_exact', 'username_unique'];
const MEDIUM: SignalType[] = ['name_full', 'employer', 'location_city', 'school'];

/**
 * Compute confidence for a finding from its matched signals.
 *
 * Disambiguation guardrail (§7.5):
 *  - A name-only match never exceeds Medium (cap 79).
 *  - For common names, require >=1 strong OR >=2 medium signals to exceed Medium.
 */
export function scoreConfidence(
  signals: MatchedSignal[],
  weights: ConfidenceWeights = DEFAULT_CONFIDENCE_WEIGHTS,
): ScoreResult {
  let score = 0;
  for (const s of signals) {
    score += weights[s.type] ?? 0;
  }

  const distinctTypes = new Set(signals.map((s) => s.type));
  if (distinctTypes.size >= 2) score += weights.corroboration_bonus;

  // Strong-signal floor: an exact email match is the most decisive signal in the
  // model, so it guarantees at least the High band (§7.2/§7.3). A unique username
  // with at least one corroborating signal does the same.
  const hasEmail = signals.some((s) => s.type === 'email_exact');
  const hasUsername = signals.some((s) => s.type === 'username_unique');
  if (hasEmail) score = Math.max(score, 80);
  else if (hasUsername && distinctTypes.size >= 2) score = Math.max(score, 80);

  const hasStrong = signals.some((s) => STRONG.includes(s.type));
  const mediumCount = signals.filter((s) => MEDIUM.includes(s.type)).length;
  const nameOnly = distinctTypes.size === 1 && distinctTypes.has('name_full');

  let nameOnlyCapped = false;

  // Name-only never exceeds Medium.
  if (nameOnly && score > 79) {
    score = 79;
    nameOnlyCapped = true;
  }

  // To exceed Medium at all, require a strong signal or two mediums.
  if (!hasStrong && mediumCount < 2 && score > 79) {
    score = 79;
    nameOnlyCapped = true;
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  return {
    score,
    band: bandFor(score),
    contributingSignals: signals,
    nameOnlyCapped,
  };
}

/** Human-readable explanation, e.g. "matched on email + employer + city". */
export function explainMatch(signals: MatchedSignal[]): string {
  const labels: Record<SignalType, string> = {
    email_exact: 'email',
    username_unique: 'username',
    name_full: 'name',
    employer: 'employer',
    location_city: 'city',
    school: 'school',
  };
  const parts = signals.map((s) => labels[s.type]);
  if (parts.length === 0) return 'no strong identifying signals matched';
  return `matched on ${parts.join(' + ')}`;
}
