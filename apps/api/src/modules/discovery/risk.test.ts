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

describe('government ID exposure', () => {
  it('matches the HIBP government-ID data classes case-insensitively', () => {
    for (const cls of [
      'Social security numbers',
      'Government issued IDs',
      'Passport numbers',
      "Driver's licenses",
      'Driver’s licenses',
      'National identity numbers',
      'Tax file numbers',
      'Taxation records',
      'SOCIAL SECURITY NUMBERS',
    ]) {
      expect(detectIndicators({ sourceType: 'breach', signals: [], breachDataClasses: ['Email addresses', cls] })).toContain(
        'government_id',
      );
    }
    expect(detectIndicators({ sourceType: 'breach', signals: [], breachDataClasses: ['Email addresses', 'Names'] })).not.toContain(
      'government_id',
    );
  });

  it('reads it back from the stored "Exposed data" snippet', () => {
    expect(
      detectIndicators({ sourceType: 'breach', signals: [], text: 'Exposed data: Email addresses, Social security numbers.' }),
    ).toContain('government_id');
  });

  it('detects an SSN or ID number in result text, but not the bare words', () => {
    expect(detectIndicators({ sourceType: 'search_engine', signals: [NAME], text: 'Dana Rivera SSN: 123-45-6789' })).toContain('government_id');
    expect(detectIndicators({ sourceType: 'search_engine', signals: [NAME], text: 'Dana Rivera ssn ***-**-6789' })).toContain('government_id');
    expect(detectIndicators({ sourceType: 'search_engine', signals: [NAME], text: "Driver's license no. D1234567" })).toContain('government_id');
    expect(
      detectIndicators({ sourceType: 'search_engine', signals: [NAME], text: 'How to protect your Social Security number' }),
    ).not.toContain('government_id');
  });
});

describe('property and business record indicators', () => {
  const ADDR: MatchedSignal = { type: 'address_exact', value: '412 Oak Hollow Dr' };
  const BIZ: MatchedSignal = { type: 'business_name', value: 'Rivera Analytics LLC' };

  it('property_ownership: a property record tying the name to the address', () => {
    const text = 'Deed record: Dana Rivera purchased 412 Oak Hollow Dr, Austin in 2019.';
    expect(detectIndicators({ sourceType: 'property_record', signals: [NAME, ADDR], text })).toEqual(
      expect.arrayContaining(['address', 'property_ownership']),
    );
    // The address alone (no name) is a home listing, not an ownership tie.
    expect(detectIndicators({ sourceType: 'property_record', signals: [ADDR], text: '412 Oak Hollow Dr, Austin' })).not.toContain(
      'property_ownership',
    );
  });

  it('business_officer and home_address_on_business_record', () => {
    expect(detectIndicators({ sourceType: 'business_record', signals: [BIZ, NAME], text: 'Managing member: Dana Rivera' })).toContain(
      'business_officer',
    );
    const filing = 'Rivera Analytics LLC annual report. Principal office: 412 Oak Hollow Drive.';
    expect(
      detectIndicators({ sourceType: 'business_record', signals: [BIZ], text: filing, knownAddresses: ['412 Oak Hollow Dr'] }),
    ).toContain('home_address_on_business_record');
    expect(detectIndicators({ sourceType: 'business_record', signals: [BIZ], text: filing, knownAddresses: ['9 Elm St'] })).not.toContain(
      'home_address_on_business_record',
    );
    // Only on business records.
    expect(detectIndicators({ sourceType: 'broker', signals: [NAME], text: 'Dana Rivera' })).not.toContain('business_officer');
  });

  it('explains the new indicators in plain language', () => {
    const r = deriveRisk({
      sourceType: 'business_record',
      signals: [BIZ, NAME, ADDR],
      text: 'Rivera Analytics LLC. Managing member: Dana Rivera. Principal office: 412 Oak Hollow Dr.',
    });
    expect(r.indicators).toEqual(expect.arrayContaining(['home_address_on_business_record', 'business_officer']));
    expect(r.explanation).toMatch(/home address appears on a business record/);
    expect(r.explanation).toMatch(/owner, officer or registered agent/);
  });
});

describe('addresses: the user\'s own address vs a page about a building', () => {
  const ADDR: MatchedSignal = { type: 'address_exact', value: '412 Oak Hollow Dr' };
  const CITY: MatchedSignal = { type: 'location_city', value: 'Austin' };
  const known = ['412 Oak Hollow Dr'];

  it('flags a people-search listing that shows an address the user gave us', () => {
    const text = 'Dana Rivera, age 41. Lives at 412 Oak Hollow Dr, Austin TX.';
    const ind = detectIndicators({ sourceType: 'broker', signals: [NAME], knownAddresses: known, text });
    expect(ind).toContain('own_address');
    expect(ind).not.toContain('address');
    const withAddress = deriveRisk({ sourceType: 'broker', signals: [NAME], knownAddresses: known, text });
    const otherAddress = deriveRisk({ sourceType: 'broker', signals: [NAME], knownAddresses: known, text: 'Dana Rivera, age 41. Lives at 9 Elm St, Austin TX.' });
    expect(withAddress.overall).toBeGreaterThan(otherAddress.overall);
    expect(withAddress.explanation).toContain('yours');
  });

  it('keeps the plain address indicator for a street address that is not the user\'s', () => {
    const ind = detectIndicators({ sourceType: 'broker', signals: [NAME], knownAddresses: known, text: 'Dana Rivera, 9 Elm St, Austin' });
    expect(ind).toContain('address');
    expect(ind).not.toContain('own_address');
  });

  it('scores a property page that does not name the user as low', () => {
    const text = 'Oak Hollow Apartments, 412 Oak Hollow Dr, Austin, TX 78701. 1-3 beds. Call (512) 555-0100.';
    const unnamed = deriveRisk({ sourceType: 'property_record', signals: [ADDR, CITY], knownAddresses: known, text });
    expect(unnamed.indicators).toEqual([]);
    expect(unnamed.overall).toBeLessThan(15);
    expect(unnamed.explanation).toContain('does not name you');
    const named = deriveRisk({
      sourceType: 'property_record',
      signals: [NAME, ADDR, CITY],
      knownAddresses: known,
      text: 'Deed record: Dana Rivera purchased 412 Oak Hollow Dr, Austin in 2019.',
    });
    expect(named.indicators).toEqual(expect.arrayContaining(['address', 'property_ownership']));
    expect(named.overall).toBeGreaterThan(unnamed.overall + 20);
  });
});
