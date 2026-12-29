import { describe, expect, it } from 'vitest';
import {
  GUIDANCE_TOPICS,
  assertGuidanceCopy,
  guidanceContent,
  isGuidanceTopic,
  isPlanComplete,
  requiredStepIds,
} from './guidance.content.js';
import { CONSENT_DESCRIPTIONS } from '../consent/consent.schemas.js';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import { publicRecordDetail } from '../discovery/public-records.js';

const OFFICIAL = /^https:\/\/(www\.)?(irs\.gov|ssa\.gov|identitytheft\.gov|annualcreditreport\.com|consumer\.ftc\.gov)\//;

describe('guidance content', () => {
  it('serves the four topics', () => {
    expect([...GUIDANCE_TOPICS]).toEqual(['government-id', 'tax-identity', 'property-records', 'business-records']);
    expect(isGuidanceTopic('government-id')).toBe(true);
    expect(isGuidanceTopic('ssn-lookup')).toBe(false);
  });

  for (const topic of GUIDANCE_TOPICS) {
    it(`${topic}: passes the no-removal-guarantee guardrail and is well-formed`, () => {
      const c = guidanceContent(topic);
      expect(() => assertGuidanceCopy(c)).not.toThrow();
      expect(c.steps.length).toBeGreaterThanOrEqual(4);
      expect(c.limits.length).toBeGreaterThan(0);
      const ids = c.steps.map((s) => s.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const s of c.steps) {
        expect(s.id).toMatch(/^[a-z0-9-]+$/);
        expect(s.effort.length).toBeGreaterThan(0);
        // Only official sites we are certain of.
        if (s.link) expect(`${s.link.url.replace(/\/?$/, '/')}`).toMatch(OFFICIAL);
      }
    });
  }

  it('government-id covers the freeze, fraud alert, IP PIN, credit reports, SSA/IRS accounts and IdentityTheft.gov', () => {
    const c = guidanceContent('government-id');
    const text = JSON.stringify(c);
    for (const needle of ['Equifax', 'Experian', 'TransUnion', 'fraud alert', 'Identity Protection PIN', 'annualcreditreport.com', 'ssa.gov', 'irs.gov', 'identitytheft.gov']) {
      expect(text.toLowerCase()).toContain(needle.toLowerCase());
    }
    expect(text).toMatch(/does not ask for, collect or store your Social Security number/);
  });

  it('tax-identity is honest that IRS records are not checked', () => {
    const c = guidanceContent('tax-identity');
    expect(c.limits.join(' ')).toMatch(/not public/);
    expect(JSON.stringify(c)).toMatch(/Form 14039/);
  });

  it('plan completion counts only required steps', () => {
    const req = requiredStepIds('government-id');
    expect(req).toContain('credit-freeze');
    expect(req).not.toContain('fraud-alert');
    expect(isPlanComplete('government-id', req.slice(1))).toBe(false);
    expect(isPlanComplete('government-id', req)).toBe(true);
  });

  it('consent descriptions and public-record copy pass the guardrail', () => {
    for (const d of Object.values(CONSENT_DESCRIPTIONS)) assertNoRemovalGuarantee(`${d.label} ${d.description}`);
    assertNoRemovalGuarantee(publicRecordDetail('property_record'));
    assertNoRemovalGuarantee(publicRecordDetail('business_record'));
    expect(CONSENT_DESCRIPTIONS.property_records.description).toMatch(/cannot be removed/);
  });
});
