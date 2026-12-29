/**
 * Canonical band thresholds + plain-language labels (§7.3 confidence, §8 risk, §8.1
 * exposure). ONE source of truth shared by the API and the web app — no screen should
 * re-type a cutoff (the product previously drifted between 60/40, 70/40 and 67/34).
 *
 * Every list is ordered highest band first; `min` is the inclusive lower bound and the
 * band runs up to (but not including) the previous entry's `min` (or 100 for the first).
 */

// ── Risk (§8): composite 0-100, higher = riskier ─────────────────────────────

export type RiskBand = 'high' | 'moderate' | 'low';

export const HIGH_RISK_THRESHOLD = 67;
export const MODERATE_RISK_THRESHOLD = 34;

export interface BandDef<B extends string> {
  band: B;
  /** Inclusive lower bound of the band. */
  min: number;
  /** Short label for chips/legends. */
  label: string;
  /** One plain-language sentence for tooltips / detail views. */
  description: string;
}

export const RISK_BANDS: ReadonlyArray<BandDef<RiskBand>> = [
  {
    band: 'high',
    min: HIGH_RISK_THRESHOLD,
    label: 'High risk',
    description: 'Exposes sensitive details that are easy to misuse. Deal with this first.',
  },
  {
    band: 'moderate',
    min: MODERATE_RISK_THRESHOLD,
    label: 'Moderate risk',
    description: 'Exposes personal details worth cleaning up when you can.',
  },
  {
    band: 'low',
    min: 0,
    label: 'Low risk',
    description: 'Limited personal detail. Usually fine to keep an eye on.',
  },
];

// ── Confidence (§7.3): 0-100, higher = more likely to be the user ────────────

export type ConfidenceBandKey = 'very_high' | 'high' | 'medium' | 'low';

export const CONFIDENCE_BANDS: ReadonlyArray<BandDef<ConfidenceBandKey>> = [
  {
    band: 'very_high',
    min: 95,
    label: 'Almost certainly you',
    description: 'Several of your details match, including a unique one such as your email.',
  },
  {
    band: 'high',
    min: 80,
    label: 'Very likely you',
    description: 'A unique detail of yours matches. Please confirm before acting on it.',
  },
  {
    band: 'medium',
    min: 60,
    label: 'Possibly you',
    description: 'Some details match, but not enough to be sure. Needs your review.',
  },
  {
    band: 'low',
    min: 0,
    label: 'Probably not you',
    description: 'Only a weak match, such as a name on its own. Could easily be someone else.',
  },
];

// ── Exposure score (§8.1): 0-100, higher = better protected ──────────────────

export type ExposureBand = 'strong' | 'good' | 'fair' | 'weak';

export const EXPOSURE_BANDS: ReadonlyArray<BandDef<ExposureBand>> = [
  { band: 'strong', min: 85, label: 'Strong', description: 'Very little of your personal information is exposed.' },
  { band: 'good', min: 70, label: 'Good', description: 'Some exposure, with nothing urgent outstanding.' },
  { band: 'fair', min: 50, label: 'Fair', description: 'Noticeable exposure. A few actions would make a real difference.' },
  { band: 'weak', min: 0, label: 'Weak', description: 'A lot of your personal information is exposed right now.' },
];

// ── Helpers ──────────────────────────────────────────────────────────────────

function pick<B extends string>(defs: ReadonlyArray<BandDef<B>>, score: number): BandDef<B> {
  return defs.find((d) => score >= d.min) ?? defs[defs.length - 1]!;
}

function rangeOf<B extends string>(defs: ReadonlyArray<BandDef<B>>, band: B): { min: number; max: number } {
  const i = defs.findIndex((d) => d.band === band);
  if (i < 0) throw new Error(`Unknown band: ${band}`);
  return { min: defs[i]!.min, max: i === 0 ? 100 : defs[i - 1]!.min - 1 };
}

export function exposureBandFor(score: number): ExposureBand {
  return pick(EXPOSURE_BANDS, score).band;
}

/** Full definition (label + description) for a composite risk score. */
export function riskBandInfo(score: number): BandDef<RiskBand> {
  return pick(RISK_BANDS, score);
}

/** Full definition (plain-language label + description) for a confidence score. */
export function confidenceBandInfo(score: number): BandDef<ConfidenceBandKey> {
  return pick(CONFIDENCE_BANDS, score);
}

export function exposureBandInfo(score: number): BandDef<ExposureBand> {
  return pick(EXPOSURE_BANDS, score);
}

/** Plain-language confidence words, e.g. 87 → "Very likely you". */
export function confidenceLabelFor(score: number): string {
  return confidenceBandInfo(score).label;
}

export function riskLabelFor(score: number): string {
  return riskBandInfo(score).label;
}

/** Inclusive score range of a confidence band (for server-side filtering). */
export function confidenceBandRange(band: ConfidenceBandKey): { min: number; max: number } {
  return rangeOf(CONFIDENCE_BANDS, band);
}

export function exposureBandRange(band: ExposureBand): { min: number; max: number } {
  return rangeOf(EXPOSURE_BANDS, band);
}
