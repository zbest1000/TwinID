import { describe, expect, it } from 'vitest';
import { assembleFootprintGraph, type FootprintFinding } from './footprint.js';

const FINDINGS: FootprintFinding[] = [
  {
    id: 'a',
    sourceName: 'Spokeo',
    sourceType: 'broker',
    sourceUrl: 'https://spokeo.com/a',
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
    riskScore: 80,
    ownershipStatus: 'mine',
    entities: [{ entityType: 'email', entityValue: 'dana@example.com' }],
  },
  {
    id: 'c',
    sourceName: 'Spokeo', // same source again → count 2, risk max(40,60)=60
    sourceType: 'broker',
    sourceUrl: 'https://spokeo.com/c',
    riskScore: 60,
    ownershipStatus: 'mine',
    entities: [{ entityType: 'email', entityValue: 'dana@example.com' }],
  },
  {
    id: 'd',
    sourceName: 'NotYou',
    sourceType: 'broker',
    sourceUrl: 'https://notyou.com/d',
    riskScore: 90,
    ownershipStatus: 'not_mine', // excluded
    entities: [{ entityType: 'name', entityValue: 'Someone Else' }],
  },
];

describe('assembleFootprintGraph', () => {
  const g = assembleFootprintGraph(FINDINGS, 'Dana');

  it('has one identity node using the given label', () => {
    const you = g.nodes.filter((n) => n.type === 'identity');
    expect(you).toHaveLength(1);
    expect(you[0]).toMatchObject({ id: 'you', label: 'Dana' });
  });

  it('creates one signal node per distinct signal, masking email + phone', () => {
    const signals = g.nodes.filter((n) => n.type === 'signal');
    expect(signals.map((s) => s.label).sort()).toEqual(['***-0199', 'Dana Rivera', 'da***@example.com']);
  });

  it('dedupes sources and aggregates risk (max) + count', () => {
    const spokeo = g.nodes.find((n) => n.type === 'source' && n.label === 'Spokeo');
    expect(spokeo).toMatchObject({ risk: 60, count: 2, sourceType: 'broker' });
    expect(g.nodes.filter((n) => n.type === 'source')).toHaveLength(2); // NotYou excluded
  });

  it('links YOU→signal and signal→source, deduping edges', () => {
    const emailNode = g.nodes.find((n) => n.label === 'da***@example.com')!;
    // email appears on both Spokeo (c) and the breach (b) → two signal→source edges
    const emailEdges = g.edges.filter((e) => e.from === emailNode.id);
    expect(emailEdges).toHaveLength(2);
    expect(g.edges.some((e) => e.from === 'you' && e.to === emailNode.id)).toBe(true);
  });

  it('excludes not_mine findings and reports stats', () => {
    expect(g.stats).toMatchObject({ signals: 3, sources: 2, findings: 3, topRiskSource: 'MockServiceBreach2021' });
    expect(g.stats.byType).toEqual({ broker: 1, breach: 1 });
    expect(g.nodes.some((n) => n.label === 'Someone Else')).toBe(false);
  });
});
