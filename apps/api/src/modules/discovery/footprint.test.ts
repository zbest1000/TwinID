import { describe, expect, it } from 'vitest';
import { assembleFootprintGraph, listingSubject, type FootprintFinding } from './footprint.js';

const FINDINGS: FootprintFinding[] = [
  {
    id: 'a',
    sourceName: 'Spokeo',
    sourceType: 'broker',
    sourceUrl: 'https://spokeo.com/a',
    snippet: 'Dana Rivera, Springfield, IL. Related to: John Rivera and Mary Rivera.',
    riskScore: 40,
    ownershipStatus: 'mine',
    entities: [
      { entityType: 'name', entityValue: 'Dana Rivera' },
      { entityType: 'phone', entityValue: '5125550199' },
    ],
  },
  {
    id: 'b',
    sourceName: 'MockServiceBreach2021',
    sourceType: 'breach',
    sourceUrl: 'https://mockservice.example/b',
    snippet: 'Exposed data: Password, Email addresses, Physical addresses.',
    riskScore: 80,
    ownershipStatus: 'mine',
    entities: [{ entityType: 'email', entityValue: 'dana@example.com' }],
  },
  {
    id: 'c',
    sourceName: 'Spokeo',
    sourceType: 'broker',
    sourceUrl: 'https://spokeo.com/c',
    snippet: null,
    riskScore: 60,
    ownershipStatus: 'mine',
    entities: [{ entityType: 'email', entityValue: 'dana@example.com' }],
  },
  {
    id: 'd',
    sourceName: 'NotYou',
    sourceType: 'broker',
    sourceUrl: 'https://notyou.com/d',
    snippet: 'Exposed data: Password.',
    riskScore: 90,
    ownershipStatus: 'not_mine', // excluded — including its attributes
    entities: [{ entityType: 'name', entityValue: 'Someone Else' }],
  },
];

describe('assembleFootprintGraph', () => {
  const g = assembleFootprintGraph(FINDINGS, 'Dana');

  it('creates one signal node per distinct signal, masking email + phone', () => {
    const signals = g.nodes.filter((n) => n.type === 'signal');
    expect(signals.map((s) => s.label).sort()).toEqual(['***-0199', 'Dana Rivera', 'da***@example.com']);
  });

  it('extracts a leaked-password attribute from breach exposed-data categories (never the value)', () => {
    const pw = g.nodes.find((n) => n.type === 'attribute' && n.attrKind === 'credential');
    expect(pw).toMatchObject({ label: 'Password leaked', severity: 'high' });
    // The attribute links YOU→attr and attr→the breach source.
    expect(g.edges.some((e) => e.from === 'you' && e.to === pw!.id)).toBe(true);
    const breach = g.nodes.find((n) => n.type === 'source' && n.label === 'MockServiceBreach2021')!;
    expect(g.edges.some((e) => e.from === pw!.id && e.to === breach.id)).toBe(true);
    expect(g.stats.credentialLeaks).toBe(1);
  });

  it('extracts the physical-address attribute, and relatives as people linked to you', () => {
    const labels = g.nodes.filter((n) => n.type === 'attribute').map((n) => n.label);
    expect(labels).toContain('Physical address');
    const people = g.nodes.filter((n) => n.type === 'person');
    expect(people.map((n) => n.label).sort()).toEqual(['John R.', 'Mary R.']);
    expect(people.every((n) => n.relation === 'possible_relative' && n.count === 1)).toBe(true);
    const spokeo = g.nodes.find((n) => n.type === 'source' && n.label === 'Spokeo')!;
    for (const person of people) {
      expect(g.edges).toContainEqual({ from: 'you', to: person.id });
      expect(g.edges).toContainEqual({ from: person.id, to: spokeo.id });
    }
    expect(g.stats.people).toBe(2);
  });

  it('excludes not_mine findings and their attributes; reports stats', () => {
    expect(g.nodes.some((n) => n.label === 'Someone Else')).toBe(false);
    expect(g.stats).toMatchObject({ signals: 3, sources: 2, findings: 3, topRiskSource: 'MockServiceBreach2021' });
    expect(g.stats.attributes).toBeGreaterThanOrEqual(2); // password, address
  });

  it('flags stealer-log malware but does NOT mistake "Email addresses" for a physical address', () => {
    const g2 = assembleFootprintGraph(
      [
        {
          id: 'x',
          sourceName: 'StealerLogsJan2025',
          sourceType: 'breach',
          sourceUrl: 'https://haveibeenpwned.com/',
          snippet: 'Exposed data: Email addresses, Passwords. Sourced from stealer-log malware.',
          riskScore: 90,
          ownershipStatus: 'mine',
          entities: [{ entityType: 'email', entityValue: 'dana@example.com' }],
        },
      ],
      'Dana',
    );
    const labels = g2.nodes.filter((n) => n.type === 'attribute').map((n) => n.label);
    expect(labels).toContain('Password leaked');
    expect(labels).toContain('Credentials stolen by malware');
    expect(labels).not.toContain('Physical address'); // "Email addresses" must not trigger it
  });
});

describe('footprint: property and business records', () => {
  it('adds address/business signal nodes and record attributes, never other people', () => {
    const g = assembleFootprintGraph([
      {
        id: 'p1',
        sourceName: 'County assessor / recorder (public record)',
        sourceType: 'property_record',
        sourceUrl: 'https://assessor.austincounty.gov/parcel/1',
        snippet: 'Deed record: Dana Rivera and Sam Lee purchased ••• Oak Hollow Dr.',
        riskScore: 70,
        ownershipStatus: 'mine',
        entities: [
          { entityType: 'name', entityValue: 'Dana Rivera' },
          { entityType: 'address', entityValue: '••• Oak Hollow Dr' },
        ],
      },
      {
        id: 'b1',
        sourceName: 'State business registry (Secretary of State)',
        sourceType: 'business_record',
        sourceUrl: 'https://www.sos.tx.gov/business/rivera-analytics-llc/annual-report-2024',
        snippet: 'Rivera Analytics LLC annual report.',
        riskScore: 60,
        ownershipStatus: 'unreviewed',
        entities: [
          { entityType: 'business', entityValue: 'Rivera Analytics LLC' },
          { entityType: 'address', entityValue: '••• Oak Hollow Dr' },
        ],
      },
    ]);
    const signalTypes = g.nodes.filter((n) => n.type === 'signal').map((n) => n.signalType);
    expect(signalTypes).toEqual(expect.arrayContaining(['address', 'business', 'name']));
    const attrs = g.nodes.filter((n) => n.type === 'attribute').map((n) => n.label);
    expect(attrs).toEqual(expect.arrayContaining(['Property ownership record', 'Home address on a business record']));
    // A co-owner named in the record text is never turned into a node.
    expect(g.nodes.some((n) => /Sam Lee/.test(n.label))).toBe(false);
    expect(g.stats.byType).toMatchObject({ property_record: 1, business_record: 1 });
  });
});

describe('people a listing ties to you', () => {
  const me = [{ entityType: 'name', entityValue: 'Dana Rivera' }];
  const f = (over: Partial<FootprintFinding>): FootprintFinding => ({
    id: Math.random().toString(36).slice(2),
    sourceName: 'Whitepages',
    sourceType: 'broker',
    sourceUrl: 'https://www.whitepages.com/name/Dana-Rivera',
    snippet: null,
    riskScore: 30,
    ownershipStatus: 'unknown',
    entities: me,
    ...over,
  });

  it('reads who a listing is about from its URL or title', () => {
    const broker = (sourceUrl: string) => listingSubject({ sourceUrl, sourceType: 'broker' });
    expect(broker('https://www.instantcheckmate.com/people/john-rivera/')).toBe('John Rivera');
    expect(broker('https://www.whitepages.com/name/Mary-J-Rivera/Springfield-IL/Pk3n')).toBe('Mary J Rivera');
    expect(broker('https://www.fastpeoplesearch.com/sam-okafor_id_G7036019118074785711')).toBe('Sam Okafor');
    expect(broker('https://www.usphonebook.com/address/12-example-ave_springfield-il')).toBeNull();
    expect(broker('https://www.whitepages.com/phone/1-555-010?page=3')).toBeNull();
    expect(broker('https://www.truepeoplesearch.com/find/person/p0000000000000000000')).toBeNull();
    expect(
      listingSubject({ title: 'Mary Rivera in Springfield, IL (age 52)', sourceUrl: 'https://x.example/p/1', sourceType: 'search_engine' }),
    ).toBe('Mary Rivera');
    // An ordinary page title that starts with a name is not a people-search listing.
    expect(listingSubject({ title: 'Mary Rivera - Engineer at Acme', sourceUrl: 'https://x.example/in/mary', sourceType: 'search_engine' })).toBeNull();
  });

  it("links the person a listing is about, and merges them across sites", () => {
    const g = assembleFootprintGraph([
      f({ sourceUrl: 'https://www.whitepages.com/name/Mary-J-Rivera/Springfield-IL/x' }),
      f({ sourceName: 'ThatsThem', sourceUrl: 'https://thatsthem.com/name/Mary-Rivera' }),
      f({ sourceName: 'FastPeopleSearch', sourceUrl: 'https://www.fastpeoplesearch.com/sam-okafor_id_G1' }),
    ]);
    const people = g.nodes.filter((n) => n.type === 'person');
    expect(people).toHaveLength(2);
    expect(people.find((n) => n.label === 'Mary R.')).toMatchObject({ relation: 'possible_relative', count: 2 });
    expect(people.find((n) => n.label === 'Sam O.')).toMatchObject({ relation: 'listed_together', count: 1 });
    expect(g.stats.people).toBe(2);
  });

  it("does not turn the user's own listing, or a relative's relatives, into people", () => {
    const own = assembleFootprintGraph([f({ sourceUrl: 'https://www.whitepages.com/name/Dana-M-Rivera' })]);
    expect(own.nodes.some((n) => n.type === 'person')).toBe(false);
    const theirs = assembleFootprintGraph([
      f({
        sourceUrl: 'https://www.whitepages.com/name/Mary-Rivera',
        snippet: 'Mary Rivera. Related to: Dana Rivera, Peter Stone.',
      }),
    ]);
    expect(theirs.nodes.filter((n) => n.type === 'person').map((n) => n.label)).toEqual(['Mary R.']);
  });

  it('ignores findings marked not mine and pages matched without a name', () => {
    const g = assembleFootprintGraph([
      f({ sourceUrl: 'https://www.whitepages.com/name/Mary-Rivera', ownershipStatus: 'not_mine' }),
      f({ sourceUrl: 'https://thatsthem.com/name/Mary-Rivera', entities: [{ entityType: 'phone', entityValue: '5125550199' }] }),
    ]);
    expect(g.nodes.some((n) => n.type === 'person')).toBe(false);
  });
});
