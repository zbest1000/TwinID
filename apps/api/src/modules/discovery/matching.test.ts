import { describe, expect, it } from 'vitest';
import { normalizeEmail, normalizePhoneE164, normalizeUrl, usernameVariants } from './normalize.js';
import { buildProfile, generateQueries } from './queries.js';

describe('normalize', () => {
  it('lowercases + trims emails', () => {
    expect(normalizeEmail('  Dana@Example.COM ')).toBe('dana@example.com');
  });

  it('formats US phones to E.164 and rejects junk', () => {
    expect(normalizePhoneE164('(512) 555-0199')).toBe('+15125550199');
    expect(normalizePhoneE164('1-512-555-0199')).toBe('+15125550199');
    expect(normalizePhoneE164('12345')).toBeNull();
  });

  it('strips query/fragment + trailing slash for dedup', () => {
    expect(normalizeUrl('https://Example.com/Path/?a=1#x')).toBe('https://example.com/path');
    expect(normalizeUrl('https://example.com/path/')).toBe('https://example.com/path');
  });

  it('produces punctuation-stripped username variants', () => {
    expect(usernameVariants('d.rivera')).toEqual(['d.rivera', 'drivera']);
  });
});

describe('query generation (§7.1)', () => {
  const profile = buildProfile({
    firstName: 'Dana',
    lastName: 'Rivera',
    emails: ['dana@example.com'],
    usernames: ['d_rivera'],
    cities: ['Austin'],
    employers: ['Northwind'],
    schools: ['UT Austin'],
  });

  it('tags each query with the signals it represents', () => {
    const qs = generateQueries(profile);
    const email = qs.find((q) => q.signals.some((s) => s.type === 'email_exact'));
    expect(email?.signals).toHaveLength(1);
    const nameCity = qs.find(
      (q) =>
        q.signals.some((s) => s.type === 'name_full') &&
        q.signals.some((s) => s.type === 'location_city'),
    );
    expect(nameCity).toBeTruthy();
  });

  it('includes name, email, and username queries', () => {
    const qs = generateQueries(profile);
    const types = new Set(qs.flatMap((q) => q.signals.map((s) => s.type)));
    expect(types.has('name_full')).toBe(true);
    expect(types.has('email_exact')).toBe(true);
    expect(types.has('username_unique')).toBe(true);
  });
});
