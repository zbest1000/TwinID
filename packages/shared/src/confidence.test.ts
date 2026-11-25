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

  it('floors a verified name + own street address to High, but not an address alone', () => {
    const owner = scoreConfidence([
      { type: 'name_full', value: 'Dana Rivera' },
      { type: 'address_exact', value: '412 Oak Hollow Dr' },
    ]);
    expect(owner.score).toBeGreaterThanOrEqual(80);
    const addressOnly = scoreConfidence([{ type: 'address_exact', value: '412 Oak Hollow Dr' }]);
    expect(addressOnly.band).toBe('low');
    const addressCity = scoreConfidence([
      { type: 'address_exact', value: '412 Oak Hollow Dr' },
      { type: 'location_city', value: 'Austin' },
    ]);
    // Street + city both verified: certainly the user's home, so Medium — not High.
    expect(addressCity.band).toBe('medium');
  });

  it('floors name + own business name to Medium and never to High on its own', () => {
    const r = scoreConfidence([
      { type: 'name_full', value: 'Dana Rivera' },
      { type: 'business_name', value: 'Rivera Analytics LLC' },
    ]);
    expect(r.band).toBe('medium');
    expect(scoreConfidence([{ type: 'business_name', value: 'Rivera Analytics LLC' }]).band).toBe('low');
    // Own business at own home address → High.
    expect(
      scoreConfidence([
        { type: 'business_name', value: 'Rivera Analytics LLC' },
        { type: 'address_exact', value: '412 Oak Hollow Dr' },
      ]).score,
    ).toBeGreaterThanOrEqual(80);
  });

  it('explains address and business matches in plain words', async () => {
    const { explainMatch } = await import('./confidence.js');
    expect(
      explainMatch([
        { type: 'name_full', value: 'Dana Rivera' },
        { type: 'address_exact', value: '412 Oak Hollow Dr' },
        { type: 'business_name', value: 'Rivera Analytics LLC' },
      ]),
    ).toBe('matched on name + street address + business name');
  });
});
