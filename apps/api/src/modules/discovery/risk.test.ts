import { describe, expect, it } from 'vitest';
import type { MatchedSignal } from '@twinid/shared';
import { deriveRisk, detectIndicators, ownPhoneIn, phoneCandidates } from './risk.js';

const NAME: MatchedSignal = { type: 'name_full', value: 'Dana Rivera' };
const PHONE = '+15125550199';

describe('phone detection', () => {
  it('finds phone-like strings in several national formats', () => {
    expect(phoneCandidates('Call (512) 555-0199 today')).toEqual(['5125550199']);
    expect(phoneCandidates('tel +44 20 7946 0958')).toEqual(['442079460958']);
    expect(phoneCandidates('Tel. 030 1234 5678')).toEqual(['03012345678']);
  });

  it('does not mistake dates, year ranges, IPs or bare IDs for phones', () => {
    expect(phoneCandidates('Posted 2026-11-25, updated 12/03/2024')).toEqual([]);
    expect(phoneCandidates('Worked there 2019-2021')).toEqual([]);
    expect(phoneCandidates('from 192.168.1.100')).toEqual([]);
    expect(phoneCandidates('order 123456789012')).toEqual([]);
    expect(phoneCandidates('MockServiceBreach2021 — 1,234,567 accounts')).toEqual([]);
  });

  it('recognises the user\'s own number in any formatting, ignoring the country prefix', () => {
    expect(ownPhoneIn('reach me at 512.555.0199', [PHONE])).toBe(true);
    expect(ownPhoneIn('reach me at +1 (512) 555-0199', ['512-555-0199'])).toBe(true);
    expect(ownPhoneIn('reach me at 512-555-0142', [PHONE])).toBe(false);
  });

  it('recognises a masked tail of the user\'s number, but only with >= 4 visible digits', () => {
    expect(ownPhoneIn('Phone: ***-0199', [PHONE])).toBe(true);
    expect(ownPhoneIn('Phone: (512) XXX-0199', [PHONE])).toBe(true);
    expect(ownPhoneIn('Phone: ***-***-0142', [PHONE])).toBe(false);
    expect(ownPhoneIn('Phone: ***-99', [PHONE])).toBe(false);
    expect(ownPhoneIn('Phone: ***-0199', [])).toBe(false);
  });
});

describe('detectIndicators', () => {
  it('a broker hit that only shows a name carries NO contact or address indicator', () => {
    // Regression: every broker hit used to get "direct contact identifier" + "home
    // location" just because the profile had a phone / the source was a broker.
    const ind = detectIndicators({
      sourceType: 'broker',
      signals: [NAME],
      hasPhone: true,
      knownPhones: [PHONE],
      text: 'Acxiom listing Dana Rivera — view full profile',
    });
    expect(ind).toEqual([]);
  });

  it('flags phone exposure only when the user\'s number (or masked tail) is present', () => {
    const base = { sourceType: 'broker', signals: [NAME], knownPhones: [PHONE] };
    expect(detectIndicators({ ...base, text: 'Dana Rivera, phone ***-0199' })).toContain('phone');
    expect(detectIndicators({ ...base, text: 'Dana Rivera, phone (512) 555-0199' })).toContain('phone');
    // Someone else's number on the page is reported as unconfirmed, never as "yours".
    const other = detectIndicators({ ...base, text: 'Dana Rivera, phone (303) 555-0142' });
    expect(other).not.toContain('phone');
    expect(other).toContain('phone_unconfirmed');
  });

  it('a verified phone signal counts as the user\'s phone', () => {
    const ind = detectIndicators({
      sourceType: 'search_engine',
      signals: [{ type: 'phone_exact', value: PHONE }],
      text: 'Public mention',
    });
    expect(ind).toContain('phone');
    expect(ind).not.toContain('phone_unconfirmed');
  });

  it('detects street addresses in US and non-US shapes, but not a bare city/ZIP', () => {
    const at = (text: string) => detectIndicators({ sourceType: 'broker', signals: [NAME], text });
    expect(at('Lives at 1420 Barton Springs Rd, Austin')).toContain('address');
    expect(at('12b Baker Street, London')).toContain('address');
    expect(at('Musterstraße 5, 10115 Berlin')).toContain('address');
    expect(at('14 rue de Rivoli, Paris')).toContain('address');
    expect(at('Austin, TX 78704')).not.toContain('address');
    expect(at('Ranked 5 best places in 2024')).not.toContain('address');
  });

  it('a date is a date of birth only next to a birth keyword', () => {
    const at = (text: string) => detectIndicators({ sourceType: 'search_engine', signals: [NAME], text });
    expect(at('Born 03/14/1988 in Austin')).toContain('dob');
    expect(at('DOB: 1988-03-14')).toContain('dob');
    expect(at('date of birth 14 March 1988')).toContain('dob');
    expect(at('Posted on 03/14/2024')).not.toContain('dob');
    expect(at('Dana Rivera, age 38')).toEqual(['age']);
  });

  it('reads breach exposure from data classes and from the stored snippet', () => {
    const fromClasses = detectIndicators({
      sourceType: 'breach',
      signals: [{ type: 'email_exact', value: 'dana@example.com' }],
      breachDataClasses: ['Email addresses', 'Passwords', 'Physical addresses'],
    });
    expect(fromClasses).toEqual(['password', 'address', 'email']);

    const fromSnippet = detectIndicators({
      sourceType: 'breach',
      signals: [{ type: 'email_exact', value: 'dana@example.com' }],
      text: 'Exposed data: Email addresses, Passwords, Phone numbers. 1,000 accounts affected.',
    });
    expect(fromSnippet).toEqual(['password', 'phone', 'email']);
  });

  it('"Email addresses" / "IP addresses" in a breach are not a physical address', () => {
    const ind = detectIndicators({
      sourceType: 'breach',
      signals: [{ type: 'email_exact', value: 'dana@example.com' }],
      breachDataClasses: ['Email addresses', 'IP addresses', 'Usernames'],
    });
    expect(ind).toEqual(['email']);
  });

  it('breach categories are only read for breach/paste sources', () => {
    const ind = detectIndicators({
      sourceType: 'blog',
      signals: [NAME],
      text: 'How to choose strong passwords — by Dana Rivera',
    });
    expect(ind).not.toContain('password');
  });
});

describe('deriveRisk', () => {
  it('is deterministic', () => {
    const input = {
      sourceType: 'broker',
      signals: [NAME, { type: 'location_city', value: 'Austin' } as MatchedSignal],
      knownPhones: [PHONE],
      text: 'Dana Rivera, 1420 Barton Springs Rd, Austin. Phone ***-0199. Related to Sam Rivera.',
    };
    expect(deriveRisk(input)).toEqual(deriveRisk(input));
  });

  it('scores what is detected: a detail-rich broker listing outranks a name-only one', () => {
    const bare = deriveRisk({ sourceType: 'broker', signals: [NAME], hasPhone: true, text: 'Dana Rivera' });
    const rich = deriveRisk({
      sourceType: 'broker',
      signals: [NAME],
      knownPhones: [PHONE],
      text: 'Dana Rivera, 1420 Barton Springs Rd. Phone (512) 555-0199. Related to Sam Rivera.',
    });
    expect(bare.privacy).toBe(40);
    expect(bare.indicators).toEqual([]);
    expect(bare.explanation).not.toMatch(/phone|contact|address|location/i);
    expect(rich.indicators).toEqual(['address', 'phone', 'relatives']);
    expect(rich.privacy).toBeGreaterThan(bare.privacy);
    expect(rich.family).toBeGreaterThan(0);
    expect(rich.overall).toBeGreaterThan(bare.overall);
    expect(rich.explanation).toMatch(/street address/);
    expect(rich.explanation).toMatch(/your phone number/);
  });

  it('the deprecated hasPhone flag has no effect', () => {
    const a = deriveRisk({ sourceType: 'broker', signals: [NAME], text: 'Dana Rivera', hasPhone: true });
    const b = deriveRisk({ sourceType: 'broker', signals: [NAME], text: 'Dana Rivera', hasPhone: false });
    expect(a).toEqual(b);
  });

  it('a breach exposing a password scores higher security than one that does not', () => {
    const email: MatchedSignal = { type: 'email_exact', value: 'dana@example.com' };
    const without = deriveRisk({ sourceType: 'breach', signals: [email], breachDataClasses: ['Email addresses'] });
    const withPw = deriveRisk({
      sourceType: 'breach',
      signals: [email],
      breachDataClasses: ['Email addresses', 'Passwords'],
    });
    expect(withPw.security).toBeGreaterThan(without.security);
    expect(withPw.indicators).toContain('password');
    expect(withPw.explanation).toMatch(/password/);
  });

  it('keeps every sub-score within 0..100 and executive at zero (MVP)', () => {
    const r = deriveRisk({
      sourceType: 'breach',
      signals: [
        { type: 'email_exact', value: 'dana@example.com' },
        { type: 'phone_exact', value: PHONE },
        { type: 'employer', value: 'Northwind' },
      ],
      breachDataClasses: ['Passwords', 'Social security numbers', 'Credit cards', 'Security questions and answers', 'Physical addresses', 'Dates of birth'],
    });
    for (const k of ['privacy', 'security', 'reputation', 'employment', 'family', 'executive'] as const) {
      expect(r[k]).toBeGreaterThanOrEqual(0);
      expect(r[k]).toBeLessThanOrEqual(100);
    }
    expect(r.security).toBe(100);
    expect(r.executive).toBe(0);
  });

  it('a plain web mention with nothing sensitive says so', () => {
    const r = deriveRisk({ sourceType: 'search_engine', signals: [NAME], text: 'Dana Rivera spoke at the meetup' });
    expect(r.indicators).toEqual([]);
    expect(r.explanation).toBe('Low risk — a public page mentions you, with no sensitive details detected.');
  });
});
