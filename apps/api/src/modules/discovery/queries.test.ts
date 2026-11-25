import { describe, expect, it } from 'vitest';
import { buildProfile, classifyWebResult, generateQueries, planWebSearches } from './queries.js';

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
