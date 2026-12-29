import { describe, expect, it } from 'vitest';
import { DedupIndex, canonicalUrl, dedupKeys, sha256Hex } from './dedup.js';
import { normalizeUrl } from './normalize.js';

describe('canonicalUrl', () => {
  it('lowercases the host and scheme but keeps path case', () => {
    expect(canonicalUrl('HTTPS://Example.COM/People/Dana-Rivera')).toBe('https://example.com/People/Dana-Rivera');
  });

  it('strips utm_*, fbclid, gclid and other click ids', () => {
    expect(
      canonicalUrl('https://example.com/p?utm_source=news&utm_medium=email&UTM_Campaign=x&fbclid=abc&gclid=def&msclkid=9'),
    ).toBe('https://example.com/p');
  });

  it('strips the fragment and trailing slashes', () => {
    expect(canonicalUrl('https://example.com/p/#section')).toBe('https://example.com/p');
    expect(canonicalUrl('https://example.com/')).toBe('https://example.com');
    expect(canonicalUrl('https://example.com///')).toBe('https://example.com');
  });

  it('keeps meaningful query parameters — a different thread is a different page', () => {
    expect(canonicalUrl('https://forum.example.com/viewtopic.php?t=123&utm_source=x')).toBe(
      'https://forum.example.com/viewtopic.php?t=123',
    );
    expect(canonicalUrl('https://example.com/t?t=123')).not.toBe(canonicalUrl('https://example.com/t?t=124'));
  });

  it('is insensitive to parameter order', () => {
    expect(canonicalUrl('https://example.com/s?b=2&a=1')).toBe(canonicalUrl('https://example.com/s?a=1&b=2'));
  });

  it('treats tracking-only variants of one page as the same URL', () => {
    const variants = [
      'https://example.com/profile/dana',
      'https://EXAMPLE.com/profile/dana/',
      'https://example.com/profile/dana?utm_source=a',
      'https://example.com/profile/dana?gclid=zzz#top',
    ];
    expect(new Set(variants.map(canonicalUrl)).size).toBe(1);
  });

  it('does not throw on a non-URL', () => {
    expect(canonicalUrl('  Not A Url ')).toBe('not a url');
  });
});

describe('dedupKeys', () => {
  it('uses the seed alone when one is given (breach identity, not URL)', () => {
    const k = dedupKeys('https://mockservice.example', 'breach:a@b.c:Mock2021');
    expect(k.all).toEqual([sha256Hex('breach:a@b.c:Mock2021')]);
    expect(k.primary).toBe(k.all[0]);
  });

  it('includes the legacy hash so rows stored before canonicalisation still match', () => {
    const url = 'https://example.com/p?utm_source=a';
    const k = dedupKeys(url);
    expect(k.primary).toBe(sha256Hex('https://example.com/p'));
    expect(k.all).toContain(sha256Hex(normalizeUrl(url))); // how the row was hashed before
  });

  it('has a single key when canonical and legacy forms agree', () => {
    expect(dedupKeys('https://example.com/p').all).toHaveLength(1);
  });
});

describe('DedupIndex (existing rows are never orphaned)', () => {
  const legacyRow = (sourceUrl: string, findingStatus = 'new', contentType = 'search_engine') => ({
    id: `id:${sourceUrl}`,
    sourceUrl,
    contentType,
    contentHash: sha256Hex(normalizeUrl(sourceUrl)), // the pre-canonicalisation hash
    findingStatus,
  });

  it('matches a legacy row re-found at the identical URL', () => {
    const idx = new DedupIndex([legacyRow('https://example.com/p?utm_source=a')]);
    expect(idx.find(dedupKeys('https://example.com/p?utm_source=a'))?.id).toBe('id:https://example.com/p?utm_source=a');
  });

  it('matches a legacy row re-found under a DIFFERENT tracking variant', () => {
    const idx = new DedupIndex([legacyRow('https://example.com/p?utm_source=a')]);
    expect(idx.find(dedupKeys('https://Example.com/p/?utm_source=b&fbclid=1#x'))).not.toBeNull();
  });

  it('does not match a genuinely different page', () => {
    const idx = new DedupIndex([legacyRow('https://example.com/p?t=1')]);
    expect(idx.find(dedupKeys('https://example.com/p?t=2'))).toBeNull();
  });

  it('never dedups a web result against a breach row that merely shares its URL', () => {
    const breach = {
      id: 'b1',
      sourceUrl: 'https://mockservice.example',
      contentType: 'breach',
      contentHash: sha256Hex('breach:a@b.c:Mock2021'),
      findingStatus: 'new',
    };
    const idx = new DedupIndex([breach]);
    expect(idx.find(dedupKeys('https://mockservice.example'))).toBeNull();
    expect(idx.find(dedupKeys('https://mockservice.example', 'breach:a@b.c:Mock2021'))?.id).toBe('b1');
  });

  it('exposes the stored status so a removed finding can be flagged as reappeared', () => {
    const idx = new DedupIndex([legacyRow('https://example.com/p', 'removed')]);
    expect(idx.find(dedupKeys('https://example.com/p/'))?.findingStatus).toBe('removed');
  });

  it('finds rows added during the same scan', () => {
    const idx = new DedupIndex();
    const keys = dedupKeys('https://example.com/new?utm_source=a');
    idx.add(keys, { id: 'n1', findingStatus: 'new' });
    expect(idx.find(dedupKeys('https://example.com/new'))?.id).toBe('n1');
  });
});
