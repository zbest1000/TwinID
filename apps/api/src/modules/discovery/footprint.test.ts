import { describe, expect, it } from 'vitest';
import { assembleFootprintGraph, type FootprintFinding } from './footprint.js';

const FINDINGS: FootprintFinding[] = [
  {
    id: 'a',
    sourceName: 'Spokeo',
    sourceType: 'broker',
    sourceUrl: 'https://spokeo.com/a',
    snippet: 'Dana Rivera, North Providence, RI. Related to: John Rivera and Mary Rivera.',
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

  it('extracts physical-address + relatives attributes', () => {
    const labels = g.nodes.filter((n) => n.type === 'attribute').map((n) => n.label);
    expect(labels).toContain('Physical address');
    expect(labels).toContain('Relative: John Rivera');
    expect(labels).toContain('Relative: Mary Rivera');
  });

  it('excludes not_mine findings and their attributes; reports stats', () => {
    expect(g.nodes.some((n) => n.label === 'Someone Else')).toBe(false);
    expect(g.stats).toMatchObject({ signals: 3, sources: 2, findings: 3, topRiskSource: 'MockServiceBreach2021' });
    expect(g.stats.attributes).toBeGreaterThanOrEqual(4); // password, address, 2 relatives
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
