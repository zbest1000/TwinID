import { describe, expect, it } from 'vitest';
import { normalizePhoneE164, parsePhone, phoneAppearsIn, phoneVariants } from './normalize.js';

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

describe('parsePhone (explicit US support, typed result for everything else)', () => {
  it.each([
    '(512) 555-0199',
    '512-555-0199',
    '512.555.0199',
    '5125550199',
    '1-512-555-0199',
    '+1 512 555 0199',
    '+15125550199',
    '001 512 555 0199',
  ])('accepts US form %s', (raw) => {
    expect(parsePhone(raw)).toEqual({ ok: true, country: 'US', e164: '+15125550199', national: '5125550199' });
  });

  it('returns a typed unsupported_country result for other countries', () => {
    expect(parsePhone('+44 20 7946 0958')).toEqual({
      ok: false,
      reason: 'unsupported_country',
      e164: '+442079460958',
      countryCallingCode: '44',
    });
    expect(parsePhone('+353 1 234 5678')).toMatchObject({ reason: 'unsupported_country', countryCallingCode: '353' });
    expect(parsePhone('+7 495 123 45 67')).toMatchObject({ reason: 'unsupported_country', countryCallingCode: '7' });
    expect(parsePhone('0044 20 7946 0958')).toMatchObject({ reason: 'unsupported_country', e164: '+442079460958' });
  });

  it('distinguishes empty and invalid input', () => {
    expect(parsePhone('   ')).toEqual({ ok: false, reason: 'empty' });
    for (const bad of ['12345', 'not a phone', '555-0199', '+1 512 555', '+123', '0125550199', '1-800-FLOWERS', '+1234567890123456']) {
      expect(parsePhone(bad)).toEqual({ ok: false, reason: 'invalid' });
    }
  });
});

describe('non-US numbers never produce a US match', () => {
  it('does not reduce a UK number to its last 10 digits', () => {
    // Before: +44 20 7946 0958 was sliced to 2079460958 and "matched" a Maine number.
    expect(phoneAppearsIn('+442079460958', 'Call (207) 946-0958 today')).toBe(false);
    expect(phoneAppearsIn('+442079460958', '+44 20 7946 0958')).toBe(false); // unsupported, explicitly
  });
  it('offers no US renderings for an unsupported number', () => {
    expect(phoneVariants('+442079460958')).toEqual(['+442079460958']);
    expect(phoneVariants('+15125550199')).toEqual(['(512) 555-0199', '512-555-0199', '+15125550199']);
  });
});
