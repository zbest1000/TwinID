import { describe, expect, it } from 'vitest';
import {
  normalizeEmail,
  normalizePhoneE164,
  normalizeUrl,
  safeHttpUrl,
  usernameVariants,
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
