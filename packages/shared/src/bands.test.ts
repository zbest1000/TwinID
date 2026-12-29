import { describe, expect, it } from 'vitest';
import {
  CONFIDENCE_BANDS,
  EXPOSURE_BANDS,
  RISK_BANDS,
  HIGH_RISK_THRESHOLD,
  MODERATE_RISK_THRESHOLD,
  confidenceBandInfo,
  confidenceBandRange,
  confidenceLabelFor,
  exposureBandFor,
  exposureBandRange,
  riskBandInfo,
} from './bands.js';
import { bandFor } from './confidence.js';
import { riskBandFor, riskBandRange } from './risk.js';

describe('canonical bands', () => {
  it('lists every band highest-first, ending at 0', () => {
    for (const defs of [RISK_BANDS, CONFIDENCE_BANDS, EXPOSURE_BANDS]) {
      const mins = defs.map((d) => d.min);
      expect(mins).toEqual([...mins].sort((a, b) => b - a));
      expect(mins[mins.length - 1]).toBe(0);
    }
  });

  it('risk bands agree with riskBandFor / riskBandRange at every score', () => {
    expect(RISK_BANDS.map((b) => b.min)).toEqual([HIGH_RISK_THRESHOLD, MODERATE_RISK_THRESHOLD, 0]);
    for (let s = 0; s <= 100; s++) expect(riskBandInfo(s).band).toBe(riskBandFor(s));
    for (const b of RISK_BANDS) expect(riskBandRange(b.band).min).toBe(b.min);
  });

  it('confidence bands agree with the engine bandFor at every score (§7.3)', () => {
    for (let s = 0; s <= 100; s++) expect(confidenceBandInfo(s).band).toBe(bandFor(s));
    expect(confidenceBandRange('high')).toEqual({ min: 80, max: 94 });
    expect(confidenceBandRange('very_high')).toEqual({ min: 95, max: 100 });
    expect(confidenceBandRange('low')).toEqual({ min: 0, max: 59 });
  });

  it('uses plain-language confidence words', () => {
    expect(confidenceLabelFor(100)).toBe('Almost certainly you');
    expect(confidenceLabelFor(80)).toBe('Very likely you');
    expect(confidenceLabelFor(60)).toBe('Possibly you');
    expect(confidenceLabelFor(15)).toBe('Probably not you');
  });

  it('exposure bands: strong >= 85, good >= 70, fair >= 50, else weak', () => {
    expect(exposureBandFor(100)).toBe('strong');
    expect(exposureBandFor(85)).toBe('strong');
    expect(exposureBandFor(84)).toBe('good');
    expect(exposureBandFor(70)).toBe('good');
    expect(exposureBandFor(69)).toBe('fair');
    expect(exposureBandFor(50)).toBe('fair');
    expect(exposureBandFor(49)).toBe('weak');
    expect(exposureBandFor(0)).toBe('weak');
    expect(exposureBandRange('good')).toEqual({ min: 70, max: 84 });
  });
});
