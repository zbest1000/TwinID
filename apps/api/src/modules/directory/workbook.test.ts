import { describe, expect, it } from 'vitest';
import { directory } from '@twinid/db';

const { classify, detectFamilies, extractEmails, firstUrl, hostKey, isPersonalAddress, nameKey, parseEntries, parseWorkbook, urlKey } = directory;

/** Encodes an address the way Cloudflare does (first byte is the XOR key). */
const cf = (email: string, key = 0x2a) =>
  Buffer.from([key, ...Buffer.from(email).map((b) => b ^ key)]).toString('hex');
const cfLink = (email: string) => `<a href="/x" class="__cf_email__" data-cfemail="${cf(email)}">[email&#160;protected]</a>`;

// Invented entries in the page's shape.
const PAGE = `<html><head><script>var a = "Service: Nope";</script></head><body>
<p>Intro text that must never be imported. (Updated March 2025)<br><br>
Service: Big Finder
<br>Website: <a href="https://bigfinder.example">https://bigfinder.example/p/</a>
<br>Removal Link: <a href="#">https://www.bigfinder.example/optout</a>
<br>Privacy Policy: None
<br>Contact: ${cfLink('Privacy@BigFinder.example')}, ${cfLink('jane.doe@bigfinder.example')}
<br>Requirements: Online submission, email verification
<br>Notes: SECRET PROSE about the first entry.

<br><br>Service: Small &amp; Co
<br>Website:
<br>https://small.example
<br>Removal Link: https://optout.bigfinder.example/form#x
<br>Privacy Policy: https://small.example/privacy
<br>Contact: help@ small.example
<br>Requirements: Online submission
<br>Notes: They will call asking for a PIN.

<br><br>Service: That’s Odd
<br>Website: thatsodd.example
<br>Removal Link: Embedded
<br>Privacy Policy: None
<br>Contact: https://thatsodd.example/contact
<br>Requirements: Online submission
<br>Notes: Use the link on each result.

<br><br>Service: Mirror
<br>Website: https://mirror.example
<br>Removal Link: See Big Finder
<br>Privacy Policy: See Big Finder
<br>Contact: None
<br>Requirements: Online submission
<br>Notes: Handled elsewhere.

</p><h4>Unrelated Book</h4><p>Buy the book</p></body></html>`;

describe('workbook parser', () => {
  const set = parseWorkbook(PAGE, { sourceUrl: 'https://ref.example/workbook', retrievedAt: '2026-01-01T00:00:00.000Z' });
  const by = (name: string) => set.facts.find((f) => f.name === name)!;

  it('reads entries, values on the next line, entities and the page date', () => {
    expect(set.facts.map((f) => f.name)).toEqual(['Big Finder', 'Small & Co', "That's Odd", 'Mirror']);
    expect(set.sourceLabel).toBe('March 2025');
    expect(by('Small & Co').baseUrl).toBe('https://small.example');
    expect(by('Big Finder').baseUrl).toBe('https://bigfinder.example'); // site root, not /p/
    expect(by('Big Finder').privacyPolicyUrl).toBeNull();
    expect(by("That's Odd").baseUrl).toBe('https://thatsodd.example'); // no scheme on the page
  });

  it('reads addresses as a browser shows them, repairs "@ host", and leaves out a named person', () => {
    expect(by('Big Finder').contactEmails).toEqual(['privacy@bigfinder.example']);
    expect(by('Small & Co').contactEmails).toEqual(['help@small.example']);
    expect(by("That's Odd").contactUrl).toBe('https://thatsodd.example/contact');
  });

  it('links families by the host of the removal link and by "See …"', () => {
    expect(by('Small & Co')).toMatchObject({ parentKey: 'bigfinder', optOutMethod: 'parent_handles' });
    expect(by('Mirror')).toMatchObject({
      parentKey: 'bigfinder',
      optOutMethod: 'parent_handles',
      optOutUrl: 'https://www.bigfinder.example/optout',
    });
    expect(by('Big Finder').parentKey).toBeNull();
  });

  it('keeps no prose: neither notes nor the introduction reach the facts', () => {
    const json = JSON.stringify(set);
    for (const s of ['SECRET', 'PROSE', 'Intro', 'PIN', 'Buy the book', 'Handled elsewhere']) expect(json).not.toContain(s);
  });

  it('does not let page text after the last entry leak into it', () => {
    expect(parseEntries(PAGE).at(-1)!.Notes).toBe('Handled elsewhere.');
  });

  it('refuses a page it cannot read instead of importing nothing', () => {
    expect(() => parseWorkbook('<html><p>New layout</p></html>', { sourceUrl: 'x' })).toThrow(/did not parse/);
  });

  it('the committed snapshot is facts only', () => {
    const snap = directory.readWorkbookSnapshot();
    expect(snap.facts.length).toBeGreaterThan(150);
    const allowed = new Set([
      'key', 'name', 'baseUrl', 'optOutUrl', 'privacyPolicyUrl', 'contactEmails', 'contactUrl', 'optOutMethod', 'requiresEmailVerification',
      'requiresPhoneVerification', 'requiresId', 'requiresAccount', 'requiresListingUrl', 'optOutOnListing', 'parentKey',
    ]);
    for (const f of snap.facts) expect(Object.keys(f).filter((k) => !allowed.has(k))).toEqual([]);
    expect(snap.facts.flatMap((f) => f.contactEmails ?? []).filter(isPersonalAddress)).toEqual([]);
  });
});

describe('normalisation', () => {
  it('names', () => {
    expect(nameKey('White Pages')).toBe(nameKey('Whitepages'));
    expect(nameKey('That’s Them')).toBe(nameKey('ThatsThem'));
    expect(nameKey('Addresses.com')).toBe('addresses');
    expect(nameKey('True People Search.net')).not.toBe(nameKey('TruePeopleSearch'));
    expect(nameKey('People Finder')).not.toBe(nameKey('PeopleFinders'));
  });
  it('hosts and URLs', () => {
    expect(hostKey('https://www.Site.example/x')).toBe('site.example');
    expect(hostKey('None')).toBeNull();
    expect(hostKey('javascript:alert(1)')).toBeNull();
    expect(urlKey('http://www.a.example/opt-out/#IT')).toBe(urlKey('https://a.example/opt-out'));
    expect(urlKey('https://a.example/opt-out')).not.toBe(urlKey('https://a.example/opt_out'));
    expect(urlKey('https://a.example/f?w=1')).not.toBe(urlKey('https://a.example/f?w=2'));
    expect(firstUrl('https://a.example/one | https://a.example/two')).toBe('https://a.example/one');
    expect(firstUrl('help@a.example & https://a.example/contact')).toBe('https://a.example/contact');
  });
  it('emails', () => {
    expect(extractEmails('a@ x.example, A@x.example ; none')).toEqual(['a@x.example']);
    expect(isPersonalAddress('jane.doe@corp.example')).toBe(true);
    expect(isPersonalAddress('someone@gmail.com')).toBe(true);
    expect(isPersonalAddress('data.protection@corp.example')).toBe(false);
    expect(isPersonalAddress('privacy@corp.example')).toBe(false);
  });
});

describe('method and requirement classification', () => {
  const c = (Requirements: string, Notes = '', link = 'https://a.example/o', has: Partial<{ email: boolean; contactUrl: boolean }> = {}) =>
    classify(
      { Requirements, Notes, 'Removal Link': link },
      { link: link.startsWith('http'), email: true, contactUrl: false, ...has },
    );

  it('methods', () => {
    expect(c('Online submission').optOutMethod).toBe('online_form');
    expect(c('Email submission', '', 'None').optOutMethod).toBe('email');
    expect(c('Email or online submission').optOutMethod).toBe('online_and_email');
    expect(c('Postal mail submission').optOutMethod).toBe('mail');
    expect(c('Fax submission', '', 'None').optOutMethod).toBe('mail');
    expect(c('Remove data from the original source', '', 'None').optOutMethod).toBe('none_known');
    expect(c('Online submission', 'Sign up and delete your details.').optOutMethod).toBe('account_required');
    // "email verification" is a requirement, not an email route.
    expect(c('Online submission, email verification')).toMatchObject({ optOutMethod: 'online_form', requiresEmailVerification: true });
    // Email route without an address, but with a contact page: a form in practice.
    expect(c('Email submission', '', 'None', { email: false, contactUrl: true }).optOutMethod).toBe('online_form');
  });

  it('requirements are true or unknown, never a guessed "no"', () => {
    expect(c('Online submission')).toMatchObject({
      requiresEmailVerification: null, requiresPhoneVerification: null, requiresId: null, requiresAccount: null, requiresListingUrl: null,
    });
    expect(c('Online submission', 'Submit the URL of the entry. They will call with a PIN.')).toMatchObject({
      requiresListingUrl: true, requiresPhoneVerification: true,
    });
    expect(c('Online submission', 'Upload a photo ID.').requiresId).toBe(true);
    expect(c('Online submission', '', 'Embedded').optOutOnListing).toBe(true);
  });
});

describe('family detection', () => {
  const f = (name: string, baseUrl: string, optOutUrl: string | null) => ({ key: nameKey(name), name, baseUrl, optOutUrl });
  it('groups sites that share one off-site form under the first of them', () => {
    const p = detectFamilies([
      f('A', 'https://a.example', 'https://short.example/form'),
      f('B', 'https://b.example', 'https://short.example/form'),
      f('C', 'https://c.example', 'https://other.example/form'),
    ]);
    expect([...p]).toEqual([['b', 'a']]);
  });
  it('a site’s own subdomain is not a family, and loops are dropped', () => {
    expect(detectFamilies([f('A', 'https://a.example', 'https://members.a.example/x')]).size).toBe(0);
    const loop = detectFamilies([f('A', 'https://a.example', 'https://b.example/x'), f('B', 'https://b.example', 'https://a.example/x')]);
    expect(loop.size).toBeLessThan(2);
  });
});
