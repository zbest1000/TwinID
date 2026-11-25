import { describe, expect, it, vi } from 'vitest';

vi.mock('@twinid/db', () => ({ db: {}, schema: {} }));

import { maskSnippet, matchedSignalsFor, unmatchedSignalsFor } from './finding-detail.js';

describe('finding detail helpers', () => {
  it('masks the user\'s email and phone inside a snippet, in any phone formatting', () => {
    const entities = [
      { entityType: 'email', entityValue: 'dana.rivera@northwind.example' },
      { entityType: 'phone', entityValue: '+15125550199' },
      { entityType: 'name', entityValue: 'Dana Rivera' },
    ];
    const out = maskSnippet(
      'Dana Rivera — Dana.Rivera@northwind.example, (512) 555-0199 / 512.555.0199 / +1 512 555 0199. Other: 512-555-0142.',
      entities,
    )!;
    expect(out).not.toMatch(/dana\.rivera@/i);
    expect(out).not.toMatch(/555-0199|555\.0199|555 0199/);
    expect(out).toContain('da***ra@northwind.example');
    expect(out).toContain('***-0199');
    expect(out).toContain('Dana Rivera'); // names stay — they're how the user recognises the page
    expect(out).toContain('512-555-0142'); // someone else's number is not ours to mask
    expect(maskSnippet(null, entities)).toBeNull();
  });

  it('lists matched signals once each, masked, with labels', () => {
    expect(
      matchedSignalsFor([
        { entityType: 'email', entityValue: 'dana@personal.example' },
        { entityType: 'email', entityValue: 'dana@personal.example' },
        { entityType: 'location', entityValue: 'Austin' },
      ]),
    ).toEqual([
      { type: 'email', label: 'email', value: 'da***@personal.example' },
      { type: 'location', label: 'city', value: 'Austin' },
    ]);
  });

  it('unmatched = details on the profile that the result does not show', () => {
    const profile = { name: true, email: true, phone: true, username: false, employer: true, location: true, school: false };
    expect(unmatchedSignalsFor([{ entityType: 'name' }, { entityType: 'location' }], profile)).toEqual([
      { type: 'email', label: 'email', detail: 'Your email does not appear in this result.' },
      { type: 'phone', label: 'phone', detail: 'Your phone does not appear in this result.' },
      { type: 'employer', label: 'employer', detail: 'Your employer does not appear in this result.' },
    ]);
  });
});
