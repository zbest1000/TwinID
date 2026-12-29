import { describe, expect, it } from 'vitest';
import {
  buildProfile,
  classifyWebResult,
  generateQueries,
  planBusinessSearches,
  planPropertySearches,
  planWebSearches,
} from './queries.js';

const profile = buildProfile({
  firstName: 'Dana',
  lastName: 'Rivera',
  emails: ['dana.rivera@work.example'],
  usernames: ['d_rivera'],
  phones: ['+15125550199'],
  cities: ['Austin'],
  employers: ['Northwind Labs'],
});
const queries = generateQueries(profile);

describe('generateQueries', () => {
  it('never emits the same query text twice', () => {
    const texts = queries.map((q) => q.text.toLowerCase());
    expect(new Set(texts).size).toBe(texts.length);
  });
});

describe('planWebSearches (forums/blogs are hinted web searches, not separate sources)', () => {
  it('runs every query exactly once for plain web search', () => {
    const plan = planWebSearches(queries, new Set(['search_engines']));
    expect(plan.map((p) => p.text)).toEqual(queries.map((q) => q.text));
    expect(plan.every((p) => p.hint === null && p.label === 'Web search')).toBe(true);
  });

  it('adds hinted re-runs only for broad (topical) queries', () => {
    const plain = planWebSearches(queries, new Set(['search_engines']));
    const all = planWebSearches(queries, new Set(['search_engines', 'forums', 'blogs']));
    const topical = queries.filter((q) => q.topical).length;
    expect(topical).toBeGreaterThan(0);
    expect(all.length).toBe(plain.length + topical * 2);
    // Far fewer paid calls than the old "every query × every category".
    expect(all.length).toBeLessThan(queries.length * 3);
  });

  it('never re-runs exact-identifier or dork queries with a hint', () => {
    const hinted = planWebSearches(queries, new Set(['forums', 'blogs']));
    for (const p of hinted) {
      expect(p.text).not.toMatch(/@|site:|filetype:|resume|\d{3}-\d{4}/);
    }
  });

  it('says what a hinted search really is', () => {
    const [first] = planWebSearches(queries, new Set(['forums']));
    expect(first).toMatchObject({ text: '"Dana Rivera" forum', hint: 'forum', category: 'forums' });
    expect(first!.label).toMatch(/^Web search/);
  });

  it('plans nothing without a web consent', () => {
    expect(planWebSearches(queries, new Set(['breach', 'data_brokers']))).toEqual([]);
  });
});

describe('classifyWebResult (label the result by what its URL is)', () => {
  it('recognises forum pages', () => {
    expect(classifyWebResult('https://www.reddit.com/r/austin/comments/abc')).toBe('forum');
    expect(classifyWebResult('https://forums.example.com/t/123')).toBe('forum');
    expect(classifyWebResult('https://example.com/forum/viewtopic.php?t=9')).toBe('forum');
  });

  it('recognises blog pages', () => {
    expect(classifyWebResult('https://dana.substack.com/p/hello')).toBe('blog');
    expect(classifyWebResult('https://blog.example.com/2024/post')).toBe('blog');
    expect(classifyWebResult('https://example.com/blog/post')).toBe('blog');
  });

  it('leaves everything else as a plain web search result', () => {
    expect(classifyWebResult('https://example-3.com/result/12-0')).toBe('search_engine');
    expect(classifyWebResult('https://example.com/blogger-awards')).toBe('search_engine');
    expect(classifyWebResult('not a url')).toBe('search_engine');
  });
});

describe('planPropertySearches / planBusinessSearches (consent-gated, own records only)', () => {
  const props = [{ id: 'p1', addressLine1: '412 Oak Hollow Dr', city: 'Austin', state: 'TX' }];
  const biz = [{ id: 'b1', legalName: 'Rivera Analytics LLC', dbaName: 'Rivera Data', state: 'TX', usesHomeAddress: true }];

  it('plans nothing without the matching consent', () => {
    const all = new Set(['search_engines', 'forums', 'blogs', 'breach', 'data_brokers']);
    expect(planPropertySearches(props, 'Dana Rivera', all)).toEqual([]);
    expect(planBusinessSearches(biz, 'Dana Rivera', ['412 Oak Hollow Dr'], all)).toEqual([]);
  });

  it('plans address, owner-name and lien searches with the street line never in the log text', () => {
    const plan = planPropertySearches(props, 'Dana Rivera', new Set(['property_records']));
    expect(plan.map((p) => p.kind)).toEqual(['property', 'property_owner', 'tax_lien']);
    expect(plan[0]!.text).toBe('"412 Oak Hollow Dr" Austin TX');
    expect(plan[1]!.text).toContain('"Dana Rivera"');
    for (const p of plan) {
      expect(p.logText).not.toContain('Oak');
      expect(p.sourceType).toBe('property_record');
      expect(p.category).toBe('property_records');
    }
    expect(plan[0]!.signals.map((s) => s.type)).toContain('address_exact');
  });

  it('plans business, DBA, registered-agent, officer and home-address searches', () => {
    const plan = planBusinessSearches(biz, 'Dana Rivera', ['412 Oak Hollow Dr'], new Set(['business_records']));
    expect(plan.map((p) => p.kind)).toEqual([
      'business',
      'business',
      'business_agent',
      'business_officer',
      'business_address',
    ]);
    expect(plan.every((p) => p.sourceType === 'business_record')).toBe(true);
    expect(plan.every((p) => !p.logText.includes('Oak'))).toBe(true);
    // The only person ever searched is the user.
    expect(plan.filter((p) => p.text.includes('"Dana Rivera"')).length).toBe(1);
  });

  it('skips the home-address search unless the user said it is on the registration', () => {
    const plan = planBusinessSearches(
      [{ ...biz[0]!, usesHomeAddress: false }],
      'Dana Rivera',
      ['412 Oak Hollow Dr'],
      new Set(['business_records']),
    );
    expect(plan.some((p) => p.kind === 'business_address')).toBe(false);
  });
});

describe('resultIsOnSite', () => {
  it('accepts the site and its subdomains', async () => {
    const { resultIsOnSite } = await import('./queries.js');
    expect(resultIsOnSite('https://www.spokeo.com/Jane-Doe', 'spokeo.com')).toBe(true);
    expect(resultIsOnSite('https://people.spokeo.com/x', 'www.spokeo.com')).toBe(true);
  });
  it('rejects another site, a look-alike host and a bad URL', async () => {
    const { resultIsOnSite } = await import('./queries.js');
    expect(resultIsOnSite('https://www.zoominfo.com/p/Jane-Doe/1', 'spokeo.com')).toBe(false);
    expect(resultIsOnSite('https://notspokeo.com/x', 'spokeo.com')).toBe(false);
    expect(resultIsOnSite('not a url', 'spokeo.com')).toBe(false);
  });
  it('accepts anything when the scope is only a display name', async () => {
    const { resultIsOnSite } = await import('./queries.js');
    expect(resultIsOnSite('https://example.com/x', 'Spokeo')).toBe(true);
  });
});

describe('phoneExposureQueries', () => {
  it('searches the other renderings and the reverse-phone sites, as phone-exact signals', async () => {
    const { phoneExposureQueries, REVERSE_PHONE_SITES } = await import('./queries.js');
    const qs = phoneExposureQueries('+15125550199');
    expect(qs).toHaveLength(2);
    expect(qs[0]!.text).toBe('"5125550199" OR "512.555.0199" OR "+1 512-555-0199" OR "1-512-555-0199"');
    expect(qs[1]!.text).toContain('("512-555-0199" OR "(512) 555-0199")');
    for (const site of REVERSE_PHONE_SITES) expect(qs[1]!.text).toContain(`site:${site}`);
    expect(qs.every((q) => q.signals[0]!.type === 'phone_exact')).toBe(true);
  });
  it('plans nothing for a number it cannot render', async () => {
    const { phoneExposureQueries } = await import('./queries.js');
    expect(phoneExposureQueries('+442079460958')).toEqual([]);
  });
});
