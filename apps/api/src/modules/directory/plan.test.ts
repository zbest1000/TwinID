import { describe, expect, it } from 'vitest';
import { directory } from '@twinid/db';

const { planImport, nameKey } = directory;
type Row = directory.ExistingRow;
type Fact = directory.BrokerFact;

const row = (over: Partial<Row> & { sourceName: string }): Row => ({
  id: `id-${nameKey(over.sourceName)}`,
  sourceType: 'broker',
  baseUrl: null, optOutUrl: null, optOutMethod: null, parentSourceId: null, contactEmails: [], contactUrl: null, privacyPolicyUrl: null,
  requiresEmailVerification: null, requiresPhoneVerification: null, requiresId: null, requiresAccount: null, requiresListingUrl: null,
  optOutOnListing: false, jurisdiction: null, removalNotes: null, removalSupported: true, priorityTier: 2,
  provenance: {}, importKeys: {}, verifiedBy: null, verifiedByUserId: null, directoryStatus: 'unverified',
  ...over,
});
const fact = (name: string, over: Partial<Fact> = {}): Fact => ({ key: nameKey(name), name, ...over });
const set = (facts: Fact[], origin: directory.FactSet['origin'] = 'workbook', retrievedAt = '2026-02-01T00:00:00.000Z') => ({
  origin, sourceUrl: null, sourceLabel: null, retrievedAt, facts,
});
const only = (facts: Fact[], rows: Row[], sugg: directory.ExistingSuggestion[] = []) => planImport(set(facts), rows, sugg).items[0]!;

describe('planImport: matching', () => {
  it('matches by name, then by website', () => {
    const rows = [row({ sourceName: 'Whitepages' }), row({ sourceName: 'LexisNexis', baseUrl: 'https://www.lexis.example' })];
    const p = planImport(set([fact('White Pages'), fact('Lexis/Accurint', { baseUrl: 'https://lexis.example' })]), rows);
    expect(p.items.map((i) => i.id)).toEqual(['id-whitepages', 'id-lexisnexis']);
  });
  it('a second entry for a matched site is separate only when it has its own opt-out link', () => {
    const rows = [row({ sourceName: 'Epsilon', baseUrl: 'https://e.example', optOutMethod: 'email' })];
    const p = planImport(
      set([
        fact('Epsilon-Main', { baseUrl: 'https://e.example', contactEmails: ['a@e.example'] }),
        fact('Epsilon-Two', { baseUrl: 'https://e.example', contactEmails: ['b@e.example'] }),
        fact('Epsilon Mail', { baseUrl: 'https://e.example', optOutUrl: 'https://e.example/mail' }),
      ]),
      rows,
    );
    expect(p.items).toHaveLength(2);
    expect(p.items[0]).toMatchObject({ id: 'id-epsilon', factKeys: ['epsilonmain', 'epsilontwo'] });
    expect(p.items[0]!.changes.find((c) => c.field === 'contactEmails')?.to).toEqual(['a@e.example', 'b@e.example']);
    expect(p.items[1]).toMatchObject({ kind: 'add', name: 'Epsilon Mail' });
  });
  it('ignores provider rows that are not directory records', () => {
    expect(only([fact('Have I Been Pwned')], [row({ sourceName: 'Have I Been Pwned', sourceType: 'breach' })]).kind).toBe('add');
  });
});

describe('planImport: who wins', () => {
  const theirs = 'https://s.example/new';
  const link = (over: Partial<Row> = {}) => row({ sourceName: 'S', optOutUrl: 'https://s.example/old', ...over });

  it('fills a gap', () => {
    const i = only([fact('S', { optOutUrl: theirs })], [row({ sourceName: 'S' })]);
    expect(i.changes).toMatchObject([{ field: 'optOutUrl', from: null, to: theirs }]);
    expect(i.kind).toBe('update');
  });
  it('a different value from another reference becomes a suggestion, not an overwrite', () => {
    const i = only([fact('S', { optOutUrl: theirs })], [link({ provenance: { optOutUrl: { origin: 'curated' } } })]);
    expect(i.changes).toEqual([]);
    expect(i.suggestions).toMatchObject([{ field: 'optOutUrl', to: theirs, state: 'new' }]);
    expect(i.kind).toBe('conflict');
  });
  it('spelling differences of the same link are not a conflict', () => {
    expect(only([fact('S', { optOutUrl: 'http://www.s.example/old/' })], [link()]).kind).toBe('unchanged');
  });
  it('updates its own earlier value, unless ours was read more recently', () => {
    const mine = (retrievedAt: string) => link({ provenance: { optOutUrl: { origin: 'workbook', retrievedAt } } });
    expect(only([fact('S', { optOutUrl: theirs })], [mine('2026-01-01T00:00:00.000Z')]).changes).toHaveLength(1);
    expect(only([fact('S', { optOutUrl: theirs })], [mine('2026-03-01T00:00:00.000Z')]).kind).toBe('unchanged');
  });
  it('never overwrites a field staff edited, or anything on a record staff verified', () => {
    const edited = link({ provenance: { optOutUrl: { origin: 'staff' } } });
    const cleared = row({ sourceName: 'S', provenance: { optOutUrl: { origin: 'staff' } } });
    const verified = link({ provenance: { optOutUrl: { origin: 'workbook' } }, verifiedByUserId: 'u1', verifiedBy: 'automated' });
    for (const r of [edited, cleared, verified]) {
      const i = only([fact('S', { optOutUrl: theirs })], [r]);
      expect(i.changes).toEqual([]);
      expect(i.suggestions).toHaveLength(1);
    }
  });
  it('does not repeat a pending or a rejected suggestion', () => {
    const s = (status: string) => [{ sourceId: 'id-s', field: 'optOutUrl', origin: 'workbook' as const, status, suggestedValue: theirs }];
    expect(only([fact('S', { optOutUrl: theirs })], [link()], s('pending'))).toMatchObject({ kind: 'unchanged', suggestions: [{ state: 'pending' }] });
    expect(only([fact('S', { optOutUrl: theirs })], [link()], s('rejected'))).toMatchObject({ kind: 'unchanged', suggestions: [{ state: 'dismissed' }] });
  });
  it('withdraws only what this reference supplied when it stops listing it', () => {
    const own = link({ provenance: { optOutUrl: { origin: 'workbook' } } });
    expect(only([fact('S', { optOutUrl: null })], [own]).changes).toMatchObject([{ field: 'optOutUrl', to: null }]);
    expect(only([fact('S', { optOutUrl: null })], [link()]).kind).toBe('unchanged');
  });
  it('property / business sources only ever get suggestions', () => {
    const i = only([fact('S', { contactEmails: ['a@s.example'] })], [row({ sourceName: 'S', sourceType: 'property_record', removalSupported: false })]);
    expect(i.changes).toEqual([]);
    expect(i.suggestions).toHaveLength(1);
  });
  it('the curated seed fills gaps but never raises suggestions or undoes other values', () => {
    const p = planImport(set([fact('S', { optOutUrl: theirs, priorityTier: 1 })], 'curated'), [link({ provenance: { optOutUrl: { origin: 'staff' } } })]);
    expect(p.items[0]!.suggestions).toEqual([]);
    expect(p.items[0]!.changes.map((c) => c.field)).toEqual(['priorityTier']);
  });
});

describe('planImport: families, new records, removals', () => {
  it('a parent that is new in the same import is referenced by key; new long-tail records are not scanned', () => {
    const p = planImport(set([fact('Kid', { parentKey: 'head', optOutMethod: 'parent_handles' }), fact('Head', { parentKey: null })]), []);
    expect(p.items[0]!.changes.find((c) => c.field === 'parentSourceId')?.parent).toEqual({ newKey: 'head', label: 'Head' });
    expect(p.items.map((i) => i.onCreate?.scanEnabled)).toEqual([false, false]);
    expect(p.items[1]!.changes.find((c) => c.field === 'priorityTier')?.to).toBe(2);
    expect(p.families).toEqual([{ child: 'Kid', parent: 'Head' }]);
  });
  it('high-priority brokers are scanned', () => {
    expect(only([fact('Info Tracer')], []).onCreate?.scanEnabled).toBe(true);
  });
  it('the parent waits for a person while the link itself is in dispute', () => {
    const rows = [row({ sourceName: 'Kid', optOutUrl: 'https://kid.example/o' }), row({ sourceName: 'Head' })];
    const p = planImport(set([fact('Kid', { optOutUrl: 'https://head.example/o', parentKey: 'head' }), fact('Head')]), rows);
    expect(p.items[0]!.suggestions.map((s) => s.field)).toEqual(['optOutUrl', 'parentSourceId']);
  });
  it('never closes a loop through an existing link', () => {
    const rows = [row({ sourceName: 'A' }), row({ sourceName: 'B', parentSourceId: 'id-a' })];
    const p = planImport(set([fact('A', { parentKey: 'b' }), fact('B')]), rows);
    expect(p.items[0]!.changes).toEqual([]);
  });
  it('reports records the reference dropped', () => {
    const p = planImport(set([fact('A')]), [row({ sourceName: 'A', importKeys: { workbook: ['a'] } }), row({ sourceName: 'Gone', importKeys: { workbook: ['gone'] } })]);
    expect(p.removed).toEqual([{ id: 'id-gone', name: 'Gone' }]);
  });
  it('the hash follows the content of the plan', () => {
    const h = (u: string) => planImport(set([fact('A', { optOutUrl: u })]), []).hash;
    expect(h('https://a.example/1')).toBe(h('https://a.example/1'));
    expect(h('https://a.example/1')).not.toBe(h('https://a.example/2'));
  });
});
