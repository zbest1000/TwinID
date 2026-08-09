import { describe, expect, it } from 'vitest';
import { extractEmails, isValidEmail } from './email-extract.js';

describe('extractEmails', () => {
  it('extracts valid addresses, lower-cased and de-duplicated', () => {
    const text = 'Reach Dana at Dana.Rivera@Example.COM or dana.rivera@example.com (personal: d+cv@sub.domain.co.uk).';
    expect(extractEmails(text).sort()).toEqual([
      'd+cv@sub.domain.co.uk',
      'dana.rivera@example.com',
    ]);
  });

  it('strips trailing sentence punctuation', () => {
    expect(extractEmails('Email me@x.com.')).toEqual(['me@x.com']);
    expect(extractEmails('(contact: jane@acme.io)')).toEqual(['jane@acme.io']);
  });

  it('rejects the false positives a naive regex accepts', () => {
    expect(extractEmails('a@b..com')).toEqual([]); // consecutive dots in domain
    expect(extractEmails('.lead@x.com')).toEqual([]); // leading dot in local
    expect(extractEmails('trail.@x.com')).toEqual([]); // trailing dot in local
    expect(extractEmails('build 1.2.3@4.5 shipped')).toEqual([]); // numeric TLD
    expect(extractEmails('no-tld@localhost')).toEqual([]); // no dot in domain
    expect(extractEmails('the logo@2x.png asset')).toEqual([]); // retina filename, not email
    expect(extractEmails('bundle app.min.js@1x.css')).toEqual([]); // file extensions
  });

  it('isValidEmail enforces the rules directly', () => {
    expect(isValidEmail('john.doe@example.com')).toBe(true);
    expect(isValidEmail(`${'a'.repeat(65)}@example.com`)).toBe(false); // local > 64
    expect(isValidEmail('a@-bad.com')).toBe(false); // label leading hyphen
    expect(isValidEmail('a@bad-.com')).toBe(false); // label trailing hyphen
  });
});
