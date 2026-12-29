/**
 * Matching-engine evaluation harness (§9). A checked-in, labeled benchmark corpus
 * plus metrics so every confidence-weight change is regression-tested: CI blocks a
 * merge if precision at the high-confidence band, recall, or calibration regress
 * past the §9 targets (audit F23 — the old "3 toy examples" were not a harness).
 *
 * Post-verification semantics (important): each case's `signals` are the signals the
 * discovery match-verification stage (§7.1 step 6) already CONFIRMED appear in the
 * result content. So an `email_exact` here means the email verifiably appeared —
 * which is why an exact-email match is a near-certain identity match. `isMatch` is the
 * ground truth: is this finding actually the target person?
 */
import { scoreConfidence, type MatchedSignal } from './confidence.js';

export interface BenchmarkCase {
  id: string;
  signals: MatchedSignal[];
  /** Ground truth: is this finding actually the target person? */
  isMatch: boolean;
  /** Common-name ambiguity case (feeds the §9 disambiguation subset). */
  ambiguous?: boolean;
  note: string;
}

const s = (type: MatchedSignal['type'], value: string): MatchedSignal => ({ type, value });

/**
 * §9 targets: precision ≥0.92 at confidence ≥80, recall ≥0.70, calibration ±10.
 * The corpus is intentionally realistic: verified strong signals (email/username)
 * are true matches; bare common-name hits are usually the wrong person.
 */
export const BENCHMARK_CORPUS: BenchmarkCase[] = [
  // ── Decisive verified-email matches → High/Very-High, true ──────────────────
  { id: 'email-only', signals: [s('email_exact', 'dana@example.com')], isMatch: true, note: 'verified exact email is near-unique' },
  { id: 'email-name', signals: [s('email_exact', 'dana@example.com'), s('name_full', 'Dana Rivera')], isMatch: true, note: 'email + name' },
  { id: 'email-name-employer', signals: [s('email_exact', 'dana@x.com'), s('name_full', 'Dana Rivera'), s('employer', 'Acme')], isMatch: true, note: 'email + name + employer' },
  { id: 'email-name-city-school', signals: [s('email_exact', 'd@x.com'), s('name_full', 'Dana Rivera'), s('location_city', 'Austin'), s('school', 'UT')], isMatch: true, note: 'four corroborating signals incl. email' },
  { id: 'email-city', signals: [s('email_exact', 'dana@example.com'), s('location_city', 'Austin')], isMatch: true, note: 'email + city' },

  // ── Decisive verified-phone matches → High, true (near-unique like email) ────
  { id: 'phone-only', signals: [s('phone_exact', '+15125550199')], isMatch: true, note: 'verified exact phone on a broker listing' },
  { id: 'phone-name', signals: [s('phone_exact', '+15125550199'), s('name_full', 'Dana Rivera')], isMatch: true, note: 'phone + name' },
  { id: 'phone-city', signals: [s('phone_exact', '+15125550199'), s('location_city', 'Austin')], isMatch: true, note: 'phone + city (broker)' },

  // ── Corroborated username → High, true ──────────────────────────────────────
  { id: 'user-name', signals: [s('username_unique', 'drivera'), s('name_full', 'Dana Rivera')], isMatch: true, note: 'unique username + name' },
  { id: 'user-employer', signals: [s('username_unique', 'drivera'), s('employer', 'Acme')], isMatch: true, note: 'username + employer' },
  { id: 'user-city-school', signals: [s('username_unique', 'drivera'), s('location_city', 'Austin'), s('school', 'UT')], isMatch: true, note: 'username + two mediums' },

  // ── Uncorroborated username → Medium at most, uncertain (often true) ─────────
  { id: 'user-only', signals: [s('username_unique', 'drivera')], isMatch: true, note: 'lone username, no corroboration' },
  { id: 'user-only-generic', signals: [s('username_unique', 'shadow')], isMatch: false, ambiguous: true, note: 'generic handle, likely someone else' },

  // ── Strong name-based corroboration, no strong signal → Medium, mostly true ──
  { id: 'name-emp-city', signals: [s('name_full', 'Dana Rivera'), s('employer', 'Acme'), s('location_city', 'Austin')], isMatch: true, note: 'name + employer + city (distinctive combo)' },
  { id: 'name-emp-school', signals: [s('name_full', 'Dana Rivera'), s('employer', 'Acme'), s('school', 'UT')], isMatch: true, note: 'name + employer + school' },
  { id: 'name-city-school', signals: [s('name_full', 'Dana Rivera'), s('location_city', 'Austin'), s('school', 'UT')], isMatch: true, note: 'name + city + school' },
  { id: 'name-employer', signals: [s('name_full', 'Dana Rivera'), s('employer', 'Acme')], isMatch: true, note: 'name + employer' },
  { id: 'name-city', signals: [s('name_full', 'Dana Rivera'), s('location_city', 'Austin')], isMatch: true, note: 'name + city' },

  // ── Property / business records (own address, own business) ─────────────────
  { id: 'name-address', signals: [s('name_full', 'Dana Rivera'), s('address_exact', '412 Oak Hollow Dr')], isMatch: true, note: 'deed/owner record: name + own street address' },
  { id: 'name-address-city', signals: [s('name_full', 'Dana Rivera'), s('address_exact', '412 Oak Hollow Dr'), s('location_city', 'Austin')], isMatch: true, note: 'owner record with city' },
  { id: 'name-business', signals: [s('name_full', 'Dana Rivera'), s('business_name', 'Rivera Analytics LLC')], isMatch: true, note: 'officer listing: name + own business' },
  { id: 'name-business-address', signals: [s('name_full', 'Dana Rivera'), s('business_name', 'Rivera Analytics LLC'), s('address_exact', '412 Oak Hollow Dr')], isMatch: true, note: 'business filing showing name + home address' },
  { id: 'business-address', signals: [s('business_name', 'Rivera Analytics LLC'), s('address_exact', '412 Oak Hollow Dr')], isMatch: true, note: 'filing lists the user\'s own business at the user\'s own home address' },
  { id: 'address-only', signals: [s('address_exact', '412 Oak Hollow Dr')], isMatch: false, ambiguous: true, note: 'address alone: could be a previous owner or tenant' },
  { id: 'address-city', signals: [s('address_exact', '412 Oak Hollow Dr'), s('location_city', 'Austin')], isMatch: true, note: 'portal/county page for the user\'s own home (street + city both verified)' },
  { id: 'business-only', signals: [s('business_name', 'Summit Consulting LLC')], isMatch: false, ambiguous: true, note: 'same business name can exist in another state' },

  // ── Common-name disambiguation subset → must stay ≤ Medium; mostly NOT the person
  { id: 'name-only-1', signals: [s('name_full', 'John Smith')], isMatch: false, ambiguous: true, note: 'common name alone, wrong person' },
  { id: 'name-only-2', signals: [s('name_full', 'Maria Garcia')], isMatch: false, ambiguous: true, note: 'common name alone, wrong person' },
  { id: 'name-only-3', signals: [s('name_full', 'David Lee')], isMatch: false, ambiguous: true, note: 'common name alone, wrong person' },
  { id: 'name-only-true', signals: [s('name_full', 'Dana Rivera')], isMatch: true, ambiguous: true, note: 'uncommon name alone — could be them, low confidence' },
  { id: 'name-city-wrong', signals: [s('name_full', 'John Smith'), s('location_city', 'Austin')], isMatch: false, ambiguous: true, note: 'common name + big city, still ambiguous' },
  { id: 'name-school-wrong', signals: [s('name_full', 'Maria Garcia'), s('school', 'State U')], isMatch: false, ambiguous: true, note: 'common name + large school' },
  { id: 'school-only', signals: [s('school', 'UT')], isMatch: false, ambiguous: true, note: 'school alone means nothing' },
  { id: 'city-only', signals: [s('location_city', 'Austin')], isMatch: false, ambiguous: true, note: 'city alone means nothing' },
  { id: 'employer-only', signals: [s('employer', 'Acme')], isMatch: false, ambiguous: true, note: 'employer alone means nothing' },
];

export interface BenchmarkMetrics {
  n: number;
  precisionAtHigh: number; // P(isMatch | score >= 80)
  recallAtMedium: number; // P(score >= 60 | isMatch)
  meanCalibrationError: number; // avg |bandMidpoint - 100*empiricalTrueRate|
  disambiguationMaxScore: number; // highest score among false ambiguous cases
  highBandCount: number;
}

const BANDS: Array<{ name: string; lo: number; hi: number; mid: number }> = [
  { name: 'very_high', lo: 95, hi: 100, mid: 97 },
  { name: 'high', lo: 80, hi: 94, mid: 87 },
  { name: 'medium', lo: 60, hi: 79, mid: 70 },
  { name: 'low', lo: 0, hi: 59, mid: 30 },
];

export function evaluateBenchmark(corpus: BenchmarkCase[] = BENCHMARK_CORPUS): BenchmarkMetrics {
  const scored = corpus.map((c) => ({ ...c, score: scoreConfidence(c.signals).score }));

  const highBand = scored.filter((c) => c.score >= 80);
  const precisionAtHigh = highBand.length
    ? highBand.filter((c) => c.isMatch).length / highBand.length
    : 1;

  const trueMatches = scored.filter((c) => c.isMatch);
  const recallAtMedium = trueMatches.length
    ? trueMatches.filter((c) => c.score >= 60).length / trueMatches.length
    : 1;

  // Calibration: within each populated band, compare the band midpoint to the
  // empirical true-match rate. Penalize only OVERconfidence (predicting higher than
  // reality) — for a safety product, underconfidence (a true match scored modestly)
  // is acceptable, but claiming high confidence for wrong matches is the real hazard.
  const errors: number[] = [];
  for (const band of BANDS) {
    const inBand = scored.filter((c) => c.score >= band.lo && c.score <= band.hi);
    if (inBand.length === 0) continue;
    const empirical = (inBand.filter((c) => c.isMatch).length / inBand.length) * 100;
    errors.push(Math.max(0, band.mid - empirical));
  }
  const meanCalibrationError = errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : 0;

  const disambiguationMaxScore = Math.max(
    0,
    ...scored.filter((c) => c.ambiguous && !c.isMatch).map((c) => c.score),
  );

  return {
    n: corpus.length,
    precisionAtHigh,
    recallAtMedium,
    meanCalibrationError,
    disambiguationMaxScore,
    highBandCount: highBand.length,
  };
}
