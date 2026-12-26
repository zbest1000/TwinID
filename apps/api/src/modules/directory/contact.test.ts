import { describe, expect, it } from 'vitest';
import { schema } from '@twinid/db';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import { generateAction } from '../actions/templates.js';
import { brokerContact, freshnessOf, type DirectoryRow } from './contact.js';
import { csvCell } from './directory.service.js';
import { toStats } from './stats.js';

const now = new Date('2026-06-01T00:00:00Z');
const row = (over: Partial<DirectoryRow> = {}): DirectoryRow =>
  ({
    id: 'b1', sourceName: 'Finder', sourceType: 'broker', baseUrl: 'https://finder.example', removalSupported: true,
    optOutUrl: 'https://finder.example/optout', optOutMethod: 'online_form', contactEmails: [], contactUrl: null, privacyPolicyUrl: null,
    requiresEmailVerification: null, requiresPhoneVerification: null, requiresId: null, requiresAccount: null, requiresListingUrl: null,
    optOutOnListing: false, jurisdiction: null, removalNotes: null, priorityTier: 2, scanEnabled: true, healthStatus: 'healthy', parentSourceId: null,
    directoryStatus: 'unverified', lastVerifiedAt: null, lastCheckedAt: null,
    ...over,
  }) as DirectoryRow;

const letter = (r: DirectoryRow, family = {}) =>
  generateAction('request_removal', {
    fullName: 'Dana Rivera', sourceName: r.sourceName, sourceType: 'broker', sourceUrl: 'https://finder.example/dana', optOutUrl: r.optOutUrl,
    contact: brokerContact(r, family, now),
  });

describe('brokerContact', () => {
  it('freshness: verified, stale, and an honest default', () => {
    const at = (d: string) => ({ directoryStatus: 'verified' as const, lastVerifiedAt: new Date(d) });
    expect(freshnessOf(at('2026-05-01'), now, 90)).toBe('verified');
    expect(freshnessOf(at('2026-01-01'), now, 90)).toBe('stale');
    expect(brokerContact(row(at('2026-05-12')), {}, now).freshness.text).toBe('Opt-out details last verified 12 May 2026.');
    expect(brokerContact(row(), {}, now).freshness.text).toBe('Not yet verified by TwinID. The link may have changed.');
  });

  it('a site handled by a parent uses the parent’s route, requirements and freshness', () => {
    const parent = row({ id: 'p', sourceName: 'Big', optOutUrl: 'https://big.example/o', contactEmails: ['privacy@big.example'], requiresPhoneVerification: true, directoryStatus: 'broken' });
    const c = brokerContact(row({ optOutMethod: 'parent_handles', parentSourceId: 'p', optOutUrl: null, requiresListingUrl: true }), { parent }, now);
    expect(c).toMatchObject({ method: 'online_form', optOutUrl: 'https://big.example/o', handledBy: { name: 'Big' }, freshness: { status: 'broken' } });
    expect(c.requirements.map((r) => r.key)).toEqual(['listing_url', 'phone_verification']);
    expect(c.instructions).toMatch(/^Big handles opt-outs for Finder/);
  });

  it('lists the sites it covers', () => {
    expect(brokerContact(row(), { children: [row({ id: 'x', sourceName: 'Zed' }), row({ id: 'y', sourceName: 'Abc' })] }, now).alsoCovers.map((c) => c.name)).toEqual(['Abc', 'Zed']);
  });

  it('every method has instructions and steps that never promise removal or invent an ID', () => {
    for (const optOutMethod of [...schema.OPT_OUT_METHODS, null]) {
      for (const extra of [{}, { optOutUrl: null }, { optOutUrl: null, optOutOnListing: true }, { contactEmails: ['privacy@finder.example'], requiresId: true }]) {
        const r = row({ optOutMethod, ...extra });
        const c = brokerContact(r, {}, now);
        const a = letter(r);
        const text = [c.instructions, c.idAdvice ?? '', ...a.steps.map((s) => s.instructions)].join('\n');
        expect(c.instructions.length).toBeGreaterThan(20);
        expect(() => assertNoRemovalGuarantee(text)).not.toThrow();
        expect(text).not.toMatch(/fake|random|made[- ]up/i);
        expect(text).not.toMatch(/undefined|null/);
        expect(a.steps.at(-1)!.title).toBe('Verify');
      }
    }
  });

  it('ID advice: only your own real document, cover what is not needed', () => {
    expect(brokerContact(row({ requiresId: true }), {}, now).idAdvice).toMatch(/only your own real document.*cover/);
    expect(brokerContact(row(), {}, now).idAdvice).toBeNull();
  });
});

describe('removal steps follow the directory', () => {
  it('email brokers get the address', () => {
    const a = letter(row({ optOutMethod: 'email', optOutUrl: null, contactEmails: ['privacy@finder.example'] }));
    expect(a.steps[0]).toMatchObject({ title: 'Email Finder', instructions: expect.stringContaining('privacy@finder.example') });
  });
  it('form brokers get the link and what to have ready', () => {
    const a = letter(row({ requiresListingUrl: true, requiresEmailVerification: true }));
    expect(a.steps[0]!.instructions).toMatch(/link to your listing; an email address/);
    expect(a.steps[1]!.instructions).toContain('https://finder.example/optout');
  });
});

describe('small helpers', () => {
  it('stats', () => {
    expect(toStats({ requests: 8, replied: 3, gone: 6, reappeared: 1, overdue: 1, median_days: 11.26 })).toMatchObject({ verifiedGonePct: 75, medianDaysToRemoval: 11.3, reappearedPct: 17 });
    expect(toStats({ requests: 0, replied: 0, gone: 0, reappeared: 0, overdue: 0, median_days: null })).toMatchObject({ verifiedGonePct: null, reappearedPct: null, medianDaysToRemoval: null });
  });
  it('CSV cells are quoted and cannot run as formulas', () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell('=HYPERLINK(1)')).toBe(`"'=HYPERLINK(1)"`);
    expect(csvCell(['a', 'b'])).toBe('"a; b"');
    expect(csvCell(null)).toBe('""');
  });
});
