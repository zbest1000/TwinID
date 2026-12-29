import { describe, it, expect } from 'vitest';
import {
  compositeRisk,
  riskBandFor,
  riskBandRange,
  HIGH_RISK_THRESHOLD,
  MODERATE_RISK_THRESHOLD,
} from './risk.js';

describe('riskBandFor', () => {
  it('maps scores to bands at the canonical §8 thresholds', () => {
    expect(riskBandFor(100)).toBe('high');
    expect(riskBandFor(HIGH_RISK_THRESHOLD)).toBe('high');
    expect(riskBandFor(HIGH_RISK_THRESHOLD - 1)).toBe('moderate');
    expect(riskBandFor(MODERATE_RISK_THRESHOLD)).toBe('moderate');
    expect(riskBandFor(MODERATE_RISK_THRESHOLD - 1)).toBe('low');
    expect(riskBandFor(0)).toBe('low');
  });
});

describe('riskBandRange', () => {
  it('is the inverse of riskBandFor for every band boundary', () => {
    for (const band of ['high', 'moderate', 'low'] as const) {
      const { min, max } = riskBandRange(band);
      expect(riskBandFor(min)).toBe(band);
      expect(riskBandFor(max)).toBe(band);
    }
  });

  it('produces contiguous, non-overlapping ranges covering 0..100', () => {
    expect(riskBandRange('low')).toEqual({ min: 0, max: MODERATE_RISK_THRESHOLD - 1 });
    expect(riskBandRange('moderate')).toEqual({
      min: MODERATE_RISK_THRESHOLD,
      max: HIGH_RISK_THRESHOLD - 1,
    });
    expect(riskBandRange('high')).toEqual({ min: HIGH_RISK_THRESHOLD, max: 100 });
  });
});

describe('compositeRisk', () => {
  it('clamps to 0..100', () => {
    const max = compositeRisk({
      privacy: 100,
      security: 100,
      reputation: 100,
      employment: 100,
      family: 100,
      executive: 100,
    });
    expect(max).toBe(100);
    expect(compositeRisk({ privacy: 0, security: 0, reputation: 0, employment: 0, family: 0, executive: 0 })).toBe(0);
  });
});

describe('compositeRisk dominant-dimension floor', () => {
  const zero = { privacy: 0, security: 0, reputation: 0, employment: 0, family: 0, executive: 0 };
  it('rates a single severe dimension as high risk', () => {
    expect(compositeRisk({ ...zero, security: 90 })).toBe(77);
    expect(riskBandFor(compositeRisk({ ...zero, security: 90 }))).toBe('high');
  });
  it('keeps a single mild dimension low', () => {
    expect(riskBandFor(compositeRisk({ ...zero, privacy: 30 }))).toBe('low');
  });
  it('lets breadth exceed the floor', () => {
    const broad = compositeRisk({ privacy: 90, security: 90, reputation: 90, employment: 90, family: 90, executive: 90 });
    expect(broad).toBe(90);
  });
});
