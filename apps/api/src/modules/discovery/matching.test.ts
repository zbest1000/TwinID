import { describe, expect, it } from 'vitest';
import {
  normalizeEmail,
  normalizePhoneE164,
  normalizeUrl,
  safeHttpUrl,
  usernameVariants,
  hasIdentifyingSignal,
  verifyResultSignals,
} from './normalize.js';
import { buildProfile, generateQueries } from './queries.js';
import type { MatchedSignal } from '@twinid/shared';

describe('normalize', () => {
  it('lowercases + trims emails', () => {
    expect(normalizeEmail('  Dana@Example.COM ')).toBe('dana@example.com');
  });

  it('formats US phones to E.164 and rejects junk', () => {
    expect(normalizePhoneE164('(512) 555-0199')).toBe('+15125550199');
    expect(normalizePhoneE164('1-512-555-0199')).toBe('+15125550199');
    expect(normalizePhoneE164('12345')).toBeNull();
  });

  it('keeps the query string, drops the fragment + trailing slash, lowercases host (F11)', () => {
    // Query string is retained so distinct ?t=123 pages don't collapse into one finding.
    expect(normalizeUrl('https://Example.com/Path/?a=1#x')).toBe('https://example.com/Path?a=1');
    expect(normalizeUrl('https://example.com/path/')).toBe('https://example.com/path');
    expect(normalizeUrl('https://forum.example/viewtopic?t=123')).not.toBe(
      normalizeUrl('https://forum.example/viewtopic?t=456'),
    );
  });

  it('produces punctuation-stripped username variants', () => {
    expect(usernameVariants('d.rivera')).toEqual(['d.rivera', 'drivera']);
  });

  it('safeHttpUrl accepts http(s) and rejects javascript:/data: (F44)', () => {
    expect(safeHttpUrl('https://example.com/x')).not.toBeNull();
    expect(safeHttpUrl('http://example.com')).not.toBeNull();
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,<script>')).toBeNull();
    expect(safeHttpUrl('not a url')).toBeNull();
  });
});

describe('match verification (§7.1 step 6 — F01)', () => {
  const email: MatchedSignal = { type: 'email_exact', value: 'dana@example.com' };
  const name: MatchedSignal = { type: 'name_full', value: 'Dana Rivera' };
  const city: MatchedSignal = { type: 'location_city', value: 'Austin' };

  it('keeps only signals whose value actually appears in the content', () => {
    const text = 'Profile page mentioning dana@example.com and Austin.';
    const verified = verifyResultSignals([email, name, city], text);
    expect(verified.map((s) => s.type).sort()).toEqual(['email_exact', 'location_city']);
    // The name never appeared, so it is not credited as a match.
    expect(verified.some((s) => s.type === 'name_full')).toBe(false);
  });

  it('drops every signal for a result that mentions none of them (not a match)', () => {
    expect(verifyResultSignals([email, name], 'An unrelated page about gardening.')).toHaveLength(0);
  });

  it('tolerates reordered names ("Rivera, Dana")', () => {
    expect(verifyResultSignals([name], 'Rivera, Dana — staff directory')).toHaveLength(1);
  });

  it('matches punctuation-stripped usernames', () => {
    const user: MatchedSignal = { type: 'username_unique', value: 'd.rivera' };
    expect(verifyResultSignals([user], 'github.com/drivera')).toHaveLength(1);
  });
});

describe('word-boundary matching (no substring credit)', () => {
  const sig = (type: MatchedSignal['type'], value: string): MatchedSignal => ({ type, value });

  it('does not match name tokens inside longer words ("dan" in "danger")', () => {
    expect(verifyResultSignals([sig('name_full', 'Dan Li')], 'Danger: linen sale this weekend')).toHaveLength(0);
    expect(verifyResultSignals([sig('name_full', 'Ann Lee')], 'Joanne Leeds, staff directory')).toHaveLength(0);
    expect(verifyResultSignals([sig('name_full', 'Dana Rivera')], 'Danae Riverados profile')).toHaveLength(0);
  });

  it('still matches whole-word names in any order, case and punctuation', () => {
    const name = sig('name_full', 'Dan Li');
    expect(verifyResultSignals([name], 'Profile: Dan Li, Austin TX')).toHaveLength(1);
    expect(verifyResultSignals([name], 'LI, DAN (age 41)')).toHaveLength(1);
    expect(verifyResultSignals([name], 'Dan Q. Li — public records')).toHaveLength(1);
    expect(verifyResultSignals([name], '"dan li"')).toHaveLength(1);
    expect(verifyResultSignals([name], 'Dan\n   Li')).toHaveLength(1);
  });

  it('requires EVERY name token as a whole word', () => {
    expect(verifyResultSignals([sig('name_full', 'Dana Rivera')], 'Dana Smith lives on Riverside')).toHaveLength(0);
  });

  it('is Unicode-aware (accents, non-Latin scripts)', () => {
    expect(verifyResultSignals([sig('name_full', 'José Núñez')], 'Perfil de José Núñez')).toHaveLength(1);
    expect(verifyResultSignals([sig('name_full', 'José Núñez')], 'NÚÑEZ, JOSÉ')).toHaveLength(1);
    // "Jos" must not match inside "José" — ASCII \\b would wrongly see a boundary before é.
    expect(verifyResultSignals([sig('name_full', 'Jos Nu')], 'José Nuñez')).toHaveLength(0);
    expect(verifyResultSignals([sig('name_full', 'Zoë Müller')], 'Zoë Müllerová')).toHaveLength(0);
    expect(verifyResultSignals([sig('name_full', '王 伟')], '联系人: 王 伟')).toHaveLength(1);
  });

  it('handles regex metacharacters and hyphen/apostrophe names literally', () => {
    expect(verifyResultSignals([sig('name_full', "Mary-Jane O'Neil")], "Mary-Jane O'Neil, 34")).toHaveLength(1);
    expect(verifyResultSignals([sig('name_full', 'A.J. (Al) Smith')], 'Contact A.J. (Al) Smith today')).toHaveLength(1);
    expect(verifyResultSignals([sig('name_full', 'A.J. Smith')], 'AxJx Smithers')).toHaveLength(0);
  });

  it('matches city / employer / school as whole words only', () => {
    expect(verifyResultSignals([sig('location_city', 'Austin')], 'Lives in Austin, TX')).toHaveLength(1);
    expect(verifyResultSignals([sig('location_city', 'Austin')], 'Lives in Austintown, OH')).toHaveLength(0);
    expect(verifyResultSignals([sig('employer', 'Acme')], 'Works at ACME Corp.')).toHaveLength(1);
    expect(verifyResultSignals([sig('employer', 'Acme')], 'Pacmental Ltd')).toHaveLength(0);
  });

  it('matches an email only as the exact address', () => {
    const e = sig('email_exact', 'dana@example.com');
    expect(verifyResultSignals([e], 'Contact: Dana@Example.com.')).toHaveLength(1);
    expect(verifyResultSignals([e], '<a href="mailto:dana@example.com">')).toHaveLength(1);
    expect(verifyResultSignals([e], 'jordana@example.com')).toHaveLength(0);
    expect(verifyResultSignals([e], 'dana@example.com.au')).toHaveLength(0);
    expect(verifyResultSignals([e], 'dana@example.community')).toHaveLength(0);
  });

  it('matches a username only as a whole handle', () => {
    const u = sig('username_unique', 'drivera');
    expect(verifyResultSignals([u], 'twitter.com/drivera')).toHaveLength(1);
    expect(verifyResultSignals([u], '@drivera posted')).toHaveLength(1);
    expect(verifyResultSignals([u], 'drivera1987')).toHaveLength(0);
    expect(verifyResultSignals([u], 'screwdrivera_set')).toHaveLength(0);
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

describe('hasIdentifyingSignal', () => {
  it('rejects a page that only matched the city, employer or school', () => {
    expect(hasIdentifyingSignal([{ type: 'location_city', value: 'Austin' }])).toBe(false);
    expect(
      hasIdentifyingSignal([
        { type: 'employer', value: 'Acme' },
        { type: 'school', value: 'UT' },
      ]),
    ).toBe(false);
    expect(hasIdentifyingSignal([])).toBe(false);
  });
  it('accepts a page with a name, phone or other identifying detail', () => {
    expect(
      hasIdentifyingSignal([
        { type: 'location_city', value: 'Austin' },
        { type: 'name_full', value: 'Dana Rivera' },
      ]),
    ).toBe(true);
    expect(hasIdentifyingSignal([{ type: 'phone_exact', value: '+15125550199' }])).toBe(true);
  });
});
