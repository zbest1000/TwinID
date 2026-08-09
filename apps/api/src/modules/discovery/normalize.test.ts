import { describe, expect, it } from 'vitest';
import { normalizePhoneE164, phoneAppearsIn } from './normalize.js';

describe('phoneAppearsIn (match verification, not coincidental digits)', () => {
  const phone = '4015007961';
  it('matches real phone renderings', () => {
    expect(phoneAppearsIn(phone, '(401) 500-7961, Cell Phone')).toBe(true);
    expect(phoneAppearsIn(phone, 'call 401-500-7961 today')).toBe(true);
    expect(phoneAppearsIn(phone, '+1 401 500 7961')).toBe(true);
    expect(phoneAppearsIn(phone, 'number: 4015007961')).toBe(true);
    expect(phoneAppearsIn(phone, '401.500.7961')).toBe(true);
  });
  it('does NOT match coincidental digits scattered across unrelated numbers', () => {
    // The real false positive found via a live scan — pagination text on an unrelated site.
    expect(phoneAppearsIn(phone, '401 - 500, 7,961 total. 1 ... 3 · 4 · 5 · 6 · 7 ... 30')).toBe(false);
    expect(phoneAppearsIn(phone, 'SKU 94015007961 in stock')).toBe(false); // part of a longer number
    expect(phoneAppearsIn(phone, 'random 401 area code, 500 items, 7961 units')).toBe(false);
  });
});

describe('normalizePhoneE164', () => {
  it('normalizes a bare US 10-digit number to +1', () => {
    expect(normalizePhoneE164('4015007961')).toBe('+14015007961');
    expect(normalizePhoneE164('(401) 500-7961')).toBe('+14015007961');
    expect(normalizePhoneE164('14015007961')).toBe('+14015007961');
  });

  it('accepts an explicit international country code (leading +)', () => {
    expect(normalizePhoneE164('+1 401 500 7961')).toBe('+14015007961');
    expect(normalizePhoneE164('+44 20 7946 0958')).toBe('+442079460958');
    expect(normalizePhoneE164('+61 2 1234 5678')).toBe('+61212345678');
  });

  it('rejects invalid input', () => {
    expect(normalizePhoneE164('')).toBeNull();
    expect(normalizePhoneE164('not a phone')).toBeNull();
    expect(normalizePhoneE164('12345')).toBeNull(); // too short for bare US
    expect(normalizePhoneE164('+123')).toBeNull(); // below E.164 minimum
    expect(normalizePhoneE164('+1234567890123456')).toBeNull(); // above 15 digits
  });
});
