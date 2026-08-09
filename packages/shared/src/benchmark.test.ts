import { describe, expect, it } from 'vitest';
import { evaluateBenchmark, BENCHMARK_CORPUS } from './benchmark.js';

/**
 * §9 matching-engine regression gate. If a confidence-weight change drops any of
 * these below target, this test fails and the change must be justified/retuned
 * against the corpus (audit F23). Targets from brief §9.
 */
describe('matching-engine benchmark (§9)', () => {
  const m = evaluateBenchmark();

  it('has a non-trivial labeled corpus', () => {
    expect(BENCHMARK_CORPUS.length).toBeGreaterThanOrEqual(20);
    expect(m.highBandCount).toBeGreaterThan(0);
  });

  it('precision at high confidence (>=80) is >= 0.92', () => {
    expect(m.precisionAtHigh).toBeGreaterThanOrEqual(0.92);
  });

  it('recall at medium+ (score >= 60) among true matches is >= 0.70', () => {
    expect(m.recallAtMedium).toBeGreaterThanOrEqual(0.7);
  });

  it('calibration mean absolute error is within 10 points', () => {
    expect(m.meanCalibrationError).toBeLessThanOrEqual(10);
  });

  it('disambiguation: no false common-name case exceeds the Medium band (§7.5)', () => {
    // A wrong-person common-name match must never land in High.
    expect(m.disambiguationMaxScore).toBeLessThanOrEqual(79);
  });
});
