/**
 * The ONE place in the web app that maps scores and bands to severity levels, labels
 * and plain-language words. Pages and primitives import from here — never re-type a
 * threshold or a label.
 *
 * Thresholds and words are NOT defined here: they come from the canonical band
 * definitions in packages/shared/src/bands.ts (shared with the API). This file adds
 * only what is UI-specific: the five-level severity scale with its glyph colours.
 */
// Deep import on purpose: bands.ts is dependency-free, while the package index pulls in
// zod schemas the browser bundle does not need (and does not re-export bands yet).
import {
  CONFIDENCE_BANDS,
  EXPOSURE_BANDS,
  HIGH_RISK_THRESHOLD,
  MODERATE_RISK_THRESHOLD,
  RISK_BANDS,
  confidenceBandInfo,
  confidenceBandRange,
  confidenceLabelFor,
  exposureBandFor,
  exposureBandInfo,
  exposureBandRange,
  riskBandInfo,
  riskLabelFor,
  type BandDef,
  type ConfidenceBandKey,
  type ExposureBand,
  type RiskBand,
} from '@twinid/shared/src/bands';

// Re-exported so pages import every band helper from ONE place (this file).
export {
  CONFIDENCE_BANDS,
  EXPOSURE_BANDS,
  HIGH_RISK_THRESHOLD,
  MODERATE_RISK_THRESHOLD,
  RISK_BANDS,
  confidenceBandInfo,
  confidenceBandRange,
  confidenceLabelFor,
  exposureBandFor,
  exposureBandInfo,
  exposureBandRange,
  riskBandInfo,
  riskLabelFor,
};
export type { BandDef, ConfidenceBandKey, ExposureBand, RiskBand };

/** UI-only: the top slice of the High band is shown as Critical. Not an API band. */
export const CRITICAL_RISK_THRESHOLD = 85;

// ── Severity (risk) ─────────────────────────────────────────────────────────────

export type SeverityLevel = 'critical' | 'high' | 'medium' | 'low' | 'resolved';

export const SEVERITY_ORDER: SeverityLevel[] = ['critical', 'high', 'medium', 'low', 'resolved'];

export interface SeverityMeta {
  level: SeverityLevel;
  /** The word shown next to the glyph. */
  label: string;
  /** One plain sentence for tooltips / legends. Never alarmist. */
  description: string;
  /** Tailwind classes — static strings so the JIT sees them. */
  text: string;
  bg: string;
  softBg: string;
  border: string;
  /** CSS colour for SVG fills/strokes. */
  color: string;
}

export const SEVERITY: Record<SeverityLevel, SeverityMeta> = {
  critical: {
    level: 'critical',
    label: 'Critical',
    description: 'Deal with this first. It can be used against you directly.',
    text: 'text-critical',
    bg: 'bg-critical',
    softBg: 'bg-critical-soft',
    border: 'border-critical',
    color: 'hsl(var(--critical))',
  },
  high: {
    level: 'high',
    label: 'High',
    description: 'Worth acting on soon.',
    text: 'text-high',
    bg: 'bg-high',
    softBg: 'bg-high-soft',
    border: 'border-high',
    color: 'hsl(var(--high))',
  },
  medium: {
    level: 'medium',
    label: 'Medium',
    description: 'Some exposure. Review when you have time.',
    text: 'text-medium',
    bg: 'bg-medium',
    softBg: 'bg-medium-soft',
    border: 'border-medium',
    color: 'hsl(var(--medium))',
  },
  low: {
    level: 'low',
    label: 'Low',
    description: 'Little harm on its own. Most people keep these.',
    text: 'text-low',
    bg: 'bg-low',
    softBg: 'bg-low-soft',
    border: 'border-low',
    color: 'hsl(var(--low))',
  },
  resolved: {
    level: 'resolved',
    label: 'Resolved',
    description: 'We re-checked and it is no longer there.',
    text: 'text-resolved',
    bg: 'bg-resolved',
    softBg: 'bg-resolved-soft',
    border: 'border-resolved',
    color: 'hsl(var(--resolved))',
  },
};

/** Composite risk score (0–100) → severity level (bands from shared RISK_BANDS). */
export function severityForRisk(score: number): SeverityLevel {
  if (score >= CRITICAL_RISK_THRESHOLD) return 'critical';
  return severityForRiskBand(riskBandInfo(score).band);
}

/** API risk band → severity level. Pass the score too to split Critical out of High. */
export function severityForRiskBand(band: RiskBand, score?: number): SeverityLevel {
  if (band === 'high') return score !== undefined && score >= CRITICAL_RISK_THRESHOLD ? 'critical' : 'high';
  return band === 'moderate' ? 'medium' : 'low';
}

/** Convenience for a finding-shaped object. Resolved wins when the finding is gone. */
export function severityForFinding(f: { riskScore: number; riskBand?: RiskBand; findingStatus?: string }): SeverityLevel {
  if (f.findingStatus === 'removed' || f.findingStatus === 'resolved') return 'resolved';
  return f.riskBand ? severityForRiskBand(f.riskBand, f.riskScore) : severityForRisk(f.riskScore);
}

/** Short UI word per API risk band (matches the SeverityBadge words). For the long
 *  shared label ("Moderate risk") use riskBandInfo(score).label / riskLabelFor(score). */
export const RISK_BAND_LABEL: Record<RiskBand, string> = { high: 'High', moderate: 'Medium', low: 'Low' };

/** API exposure band → severity level, for colouring the protection score's band word. */
export function severityForExposureBand(band: ExposureBand): SeverityLevel {
  return band === 'strong' ? 'resolved' : band === 'good' ? 'low' : band === 'fair' ? 'medium' : 'high';
}

// ── Confidence ("is this really you?") ──────────────────────────────────────────

function clampScore(score: number): number {
  return Math.max(0, Math.min(100, Math.round(Number.isFinite(score) ? score : 0)));
}

/**
 * Band + plain-language word + one-sentence description for a confidence score.
 * Words (from shared): "Almost certainly you" · "Very likely you" · "Possibly you" ·
 * "Probably not you". The cutoffs are the shared CONFIDENCE_BANDS `min` values.
 */
export function confidenceFor(score: number): BandDef<ConfidenceBandKey> {
  return confidenceBandInfo(clampScore(score));
}

export function confidenceWord(score: number): string {
  return confidenceFor(score).label;
}

/** Word for an API `confidenceBand` when no score is at hand. */
export function confidenceWordForBand(band: ConfidenceBandKey): string {
  return CONFIDENCE_BANDS.find((b) => b.band === band)?.label ?? 'Probably not you';
}

// ── Protection / exposure score (0–100, higher is better) ───────────────────────

/** Band word (Strong / Good / Fair / Weak) + description for the 0–100 score. */
export function scoreBandFor(score: number): BandDef<ExposureBand> {
  return exposureBandInfo(clampScore(score));
}
