import { describe, expect, it } from 'vitest';
import { ASSIST_FIELD_RULES, buildAssistPlan, matchField, type AssistRequest } from './optout-assist.js';

const f = (text: string, type = 'text', tag = 'input') => ({ tag, type, text });

describe('matchField', () => {
  it('recognises the usual opt-out form fields from their labels', () => {
    expect(matchField(f('Email address email'))).toBe('email');
    expect(matchField(f('', 'email'))).toBe('email');
    expect(matchField(f('Profile URL profileUrl'))).toBe('listingUrl');
    expect(matchField(f('Link to your record'))).toBe('listingUrl');
    expect(matchField(f('First Name first_name'))).toBe('firstName');
    expect(matchField(f('Last name lname'))).toBe('lastName');
    expect(matchField(f('Full name'))).toBe('fullName');
    expect(matchField(f('Name *'))).toBe('fullName');
    expect(matchField(f('City'))).toBe('city');
    expect(matchField(f('State state', '', 'select'))).toBe('state');
  });

  it('never claims sign-in, payment, search, consent or CAPTCHA controls', () => {
    expect(matchField(f('Password', 'password'))).toBeNull();
    expect(matchField(f('Search by name', 'search'))).toBeNull();
    expect(matchField(f('Search for a name'))).toBeNull();
    expect(matchField(f('I agree', 'checkbox'))).toBeNull();
    expect(matchField(f('Card number name on card'))).toBeNull();
    expect(matchField(f('g-recaptcha-response captcha', '', 'textarea'))).toBeNull();
    expect(matchField(f('Last 4 of SSN'))).toBeNull();
    expect(matchField(f('Comments'))).toBeNull();
  });

  it('ships rules that compile as regular expressions', () => {
    for (const r of ASSIST_FIELD_RULES) expect(() => new RegExp(r.pattern, 'i')).not.toThrow();
  });
});

describe('buildAssistPlan', () => {
  const person = { firstName: 'Dana', lastName: 'Rivera', email: 'dana@example.com', city: 'Austin', state: 'TX' };
  const req = (over: Partial<AssistRequest>): AssistRequest => ({
    actionId: 'a1',
    broker: 'PeopleFinder',
    listingUrl: 'https://peoplefinder.example/p/dana-rivera',
    method: 'online_form',
    optOutUrl: 'https://peoplefinder.example/optout',
    requirements: [],
    ...over,
  });

  it('makes one entry per broker form and carries every listing', () => {
    const plan = buildAssistPlan(
      [req({}), req({ actionId: 'a2', listingUrl: 'https://peoplefinder.example/p/dana-m-rivera' }), req({ actionId: 'a3', broker: 'Other', optOutUrl: 'https://other.example/remove', listingUrl: 'https://other.example/x' })],
      person,
    );
    expect(plan.entries).toHaveLength(2);
    expect(plan.entries[0]).toMatchObject({ actionId: 'a1', broker: 'PeopleFinder' });
    expect(plan.entries[0]!.listingUrls).toHaveLength(2);
    expect(plan.entries[0]!.values).toEqual({
      firstName: 'Dana',
      lastName: 'Rivera',
      fullName: 'Dana Rivera',
      email: 'dana@example.com',
      city: 'Austin',
      state: 'TX',
      listingUrl: 'https://peoplefinder.example/p/dana-rivera',
    });
  });

  it('gives only what a form needs: no phone, street address or date of birth', () => {
    const keys = Object.keys(buildAssistPlan([req({})], person).entries[0]!.values);
    expect(keys.sort()).toEqual(['city', 'email', 'firstName', 'fullName', 'lastName', 'listingUrl', 'state']);
  });

  it('skips brokers without an https web form, once each, with a reason', () => {
    const plan = buildAssistPlan(
      [
        req({ broker: 'MailOnly', method: 'email', optOutUrl: null }),
        req({ broker: 'MailOnly', method: 'email', optOutUrl: null, actionId: 'a9' }),
        req({ broker: 'Plain', optOutUrl: 'http://plain.example/optout' }),
        req({ broker: null, method: null, optOutUrl: null }),
      ],
      person,
    );
    expect(plan.entries).toHaveLength(0);
    expect(plan.skipped.map((s) => s.broker)).toEqual(['MailOnly', 'Plain', 'This site']);
  });
});

describe('the helper sample plan', () => {
  it('carries the same rules and skip lists the API sends', async () => {
    const { readFileSync } = await import('node:fs');
    const { ASSIST_SKIP, ASSIST_NOTICE } = await import('./optout-assist.js');
    const sample = JSON.parse(
      readFileSync(new URL('../../../../../scripts/fixtures/optout-plan.sample.json', import.meta.url), 'utf8'),
    );
    expect(sample.rules).toEqual(ASSIST_FIELD_RULES);
    expect(sample.skip).toEqual(ASSIST_SKIP);
    expect(sample.notice).toBe(ASSIST_NOTICE);
  });
});
