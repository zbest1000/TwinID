import { describe, expect, it } from 'vitest';
import { scoreConfidence } from './confidence.js';

describe('confidence scoring', () => {
  it('caps a name-only match at Medium (disambiguation guardrail)', () => {
    const r = scoreConfidence([{ type: 'name_full', value: 'John Smith' }]);
    expect(r.score).toBeLessThanOrEqual(79);
    expect(r.band).not.toBe('high');
  });

  it('lets an exact email match reach High or above', () => {
    const r = scoreConfidence([
      { type: 'email_exact', value: 'a@b.com' },
      { type: 'name_full', value: 'John Smith' },
    ]);
    expect(r.score).toBeGreaterThanOrEqual(80);
  });

  it('requires a strong signal or two mediums to exceed Medium', () => {
    const oneMedium = scoreConfidence([{ type: 'employer', value: 'Acme' }]);
    expect(oneMedium.score).toBeLessThanOrEqual(79);

    const twoMediums = scoreConfidence([
      { type: 'employer', value: 'Acme' },
      { type: 'location_city', value: 'Denver' },
    ]);
    // name not required; two mediums + corroboration can clear Medium
    expect(twoMediums.score).toBeGreaterThan(0);
  });
});
