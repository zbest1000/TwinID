import { describe, expect, it } from 'vitest';
import { EXPOSURE_BANDS, exposureBandFor } from '@twinid/shared';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import {
  EXPOSURE_DIMENSION_WEIGHTS,
  LOAD_SCALE,
  computeExposure,
  dailyHistory,
  delta7d,
  historyWrite,
  ownershipWeight,
  roundToTotal,
  selectNextAction,
  stateOf,
  type ExposureFinding,
} from './exposure.score.js';
import { buildSummary } from './exposure.service.js';

let seq = 0;
function finding(over: Partial<ExposureFinding> = {}): ExposureFinding {
  seq += 1;
  return {
    id: `f-${String(seq).padStart(4, '0')}`,
    title: 'Listing',
    sourceType: 'broker',
    sourceName: 'Spokeo',
    confidenceScore: 85,
    riskScore: 30,
    ownershipStatus: 'mine',
    findingStatus: 'new',
    privacy: 70,
    security: 10,
    reputation: 0,
    employment: 0,
    credentialExposed: false,
    removalVerified: false,
    hasOpenAction: false,
    ...over,
  };
}
const breach = (over: Partial<ExposureFinding> = {}) =>
  finding({ sourceType: 'breach', sourceName: 'Adobe', privacy: 35, security: 95, credentialExposed: true, ...over });
const sumImpacts = (c: { impact: number }[]) => c.reduce((a, b) => a + b.impact, 0);

describe('computeExposure — direction and basics', () => {
  it('is 100 (best) with no findings: higher = better protected', () => {
    const r = computeExposure([]);
    expect(r.score).toBe(100);
    expect(r.contributors).toEqual([]);
    expect(r.privacyComponent).toBe(100);
  });

  it('more confirmed exposure lowers the score', () => {
    const one = computeExposure([finding()]);
    const three = computeExposure([finding(), finding(), finding()]);
    expect(one.score).toBeLessThan(100);
    expect(three.score).toBeLessThan(one.score);
  });

  it('is deterministic and independent of input order', () => {
    const fs = [finding(), breach(), finding({ ownershipStatus: 'unreviewed', confidenceScore: 15 })];
    expect(computeExposure(fs)).toEqual(computeExposure([...fs].reverse()));
  });

  it('never leaves 0..100, even with extreme exposure', () => {
    const many = Array.from({ length: 300 }, () =>
      finding({ privacy: 100, security: 100, reputation: 100, employment: 100 }),
    );
    const r = computeExposure(many);
    expect(r.score).toBe(0);
    expect(r.privacyComponent).toBe(0);
    expect(100 + sumImpacts(r.contributors)).toBe(r.score);
  });
});

describe('computeExposure — real per-dimension components', () => {
  it('derives each component from that dimension\'s stored sub-scores (they differ)', () => {
    const r = computeExposure([finding({ privacy: 80, security: 20, reputation: 0 })]);
    expect(r.privacyComponent).toBe(Math.round(100 - 80 * LOAD_SCALE));
    expect(r.securityComponent).toBe(Math.round(100 - 20 * LOAD_SCALE));
    expect(r.reputationComponent).toBe(100);
    expect(new Set([r.privacyComponent, r.securityComponent, r.reputationComponent]).size).toBe(3);
  });

  it('score = 100 − Σ weight × load + bonus', () => {
    const f = finding({ privacy: 80, security: 40, reputation: 20, employment: 10 });
    const r = computeExposure([f]);
    const expected =
      100 -
      LOAD_SCALE *
        (80 * EXPOSURE_DIMENSION_WEIGHTS.privacy +
          40 * EXPOSURE_DIMENSION_WEIGHTS.security +
          20 * EXPOSURE_DIMENSION_WEIGHTS.reputation +
          10 * EXPOSURE_DIMENSION_WEIGHTS.employment);
    expect(r.score).toBe(Math.round(expected));
    expect(r.penalty).toBeCloseTo(100 - expected, 10);
  });

  it('dimension weights sum to 1 so the full 0..100 range is reachable', () => {
    const total = Object.values(EXPOSURE_DIMENSION_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 10);
  });
});

describe('computeExposure — ownership and removal rules', () => {
  it('"not mine" findings do not count at all', () => {
    const r = computeExposure([finding({ ownershipStatus: 'not_mine', findingStatus: 'ignored' })]);
    expect(r.score).toBe(100);
    expect(r.totals.total).toBe(1);
    expect(r.totals.confirmedMine).toBe(0);
  });

  it('unreviewed findings count less than confirmed ones, scaled by confidence band', () => {
    expect(ownershipWeight(finding({ ownershipStatus: 'mine' }))).toBe(1);
    expect(ownershipWeight(finding({ ownershipStatus: 'unreviewed', confidenceScore: 96 }))).toBe(0.35);
    expect(ownershipWeight(finding({ ownershipStatus: 'unreviewed', confidenceScore: 80 }))).toBe(0.35);
    expect(ownershipWeight(finding({ ownershipStatus: 'unsure', confidenceScore: 65 }))).toBe(0.15);
    expect(ownershipWeight(finding({ ownershipStatus: 'unreviewed', confidenceScore: 15 }))).toBe(0.05);
    expect(ownershipWeight(finding({ ownershipStatus: 'not_mine' }))).toBe(0);
  });

  it('a user-set "removed" status WITHOUT verification earns nothing and still counts', () => {
    const active = computeExposure([finding({ privacy: 100 })]);
    const selfRemoved = computeExposure([finding({ privacy: 100, findingStatus: 'removed', removalVerified: false })]);
    expect(stateOf(finding({ findingStatus: 'removed', removalVerified: false }))).toBe('confirmed');
    expect(selfRemoved.score).toBe(active.score);
    expect(selfRemoved.totals.removedVerified).toBe(0);
    expect(selfRemoved.contributors.find((c) => c.key === 'verified_removals')).toBeUndefined();
  });

  it('a VERIFIED removal drops the penalty and adds a bonus', () => {
    const others = [finding({ privacy: 100 }), finding({ privacy: 100 })];
    const before = computeExposure([...others, finding({ privacy: 100 })]);
    const after = computeExposure([...others, finding({ privacy: 100, findingStatus: 'removed', removalVerified: true })]);
    expect(after.score).toBeGreaterThan(before.score);
    expect(after.totals.removedVerified).toBe(1);
    const c = after.contributors.find((x) => x.key === 'verified_removals')!;
    expect(c).toMatchObject({ count: 1, severity: 'resolved', label: '1 removal verified' });
    expect(c.impact).toBeGreaterThan(0);
  });

  it('a verification on a finding that is not in "removed" status earns nothing (it reappeared)', () => {
    const r = computeExposure([finding({ findingStatus: 'monitoring', removalVerified: true })]);
    expect(r.totals.removedVerified).toBe(0);
  });

  it('the removal bonus is capped and can never push the score above 100', () => {
    const removed = Array.from({ length: 20 }, () => finding({ findingStatus: 'removed', removalVerified: true }));
    expect(computeExposure(removed).score).toBe(100);
    const r = computeExposure([...removed, ...Array.from({ length: 5 }, () => finding({ privacy: 100, security: 100 }))]);
    expect(r.bonus).toBe(10);
    expect(r.score).toBeLessThanOrEqual(100);
  });

  it('marking a finding "ignored" does not make its exposure disappear', () => {
    const active = computeExposure([finding()]);
    const ignored = computeExposure([finding({ findingStatus: 'ignored' })]);
    expect(ignored.score).toBe(active.score);
  });
});

describe('computeExposure — contributors reconcile with the score', () => {
  const mixed = () => [
    breach(),
    breach({ credentialExposed: false, security: 55 }),
    finding(),
    finding({ privacy: 50 }),
    finding({ sourceType: 'forum', sourceName: null, privacy: 20, reputation: 55 }),
    finding({ sourceType: 'search_engine', sourceName: null, privacy: 40, security: 10 }),
    ...Array.from({ length: 9 }, () => finding({ ownershipStatus: 'unreviewed', confidenceScore: 15, privacy: 40 })),
    finding({ ownershipStatus: 'unsure', confidenceScore: 85, privacy: 40 }),
    finding({ findingStatus: 'removed', removalVerified: true }),
    finding({ ownershipStatus: 'not_mine', findingStatus: 'ignored' }),
  ];

  it('integer impacts sum EXACTLY to score − 100', () => {
    const r = computeExposure(mixed());
    expect(100 + sumImpacts(r.contributors)).toBe(r.score);
    for (const c of r.contributors) expect(Number.isInteger(c.impact)).toBe(true);
  });

  it('reconciles for many random-ish mixes', () => {
    for (let n = 0; n < 60; n++) {
      const fs = Array.from({ length: (n * 7) % 23 }, (_, i) =>
        finding({
          sourceType: ['broker', 'breach', 'forum', 'search_engine', 'paste', 'property_record', 'business_record'][(i + n) % 7]!,
          governmentIdExposed: (i + 2 * n) % 4 === 0,
          ownershipStatus: ['mine', 'unreviewed', 'unsure', 'not_mine'][(i * 3 + n) % 4]!,
          findingStatus: ['new', 'monitoring', 'removed', 'ignored', 'action_in_progress'][(i + 2 * n) % 5]!,
          removalVerified: (i + n) % 3 === 0,
          credentialExposed: (i + n) % 2 === 0,
          confidenceScore: (i * 37 + n * 11) % 101,
          privacy: (i * 53 + n) % 101,
          security: (i * 29 + n * 3) % 101,
          reputation: (i * 17 + n * 5) % 101,
          employment: (i * 13 + n * 7) % 101,
        }),
      );
      const r = computeExposure(fs);
      expect(100 + sumImpacts(r.contributors)).toBe(r.score);
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.score).toBeLessThanOrEqual(100);
    }
  });

  it('groups by what the exposure is, with plain-language labels and counts', () => {
    const r = computeExposure(mixed());
    const by = Object.fromEntries(r.contributors.map((c) => [c.key, c]));
    expect(by.breach_credentials).toMatchObject({ count: 1, label: '1 breach that exposed a password', severity: 'critical' });
    expect(by.breaches).toMatchObject({ count: 1 });
    expect(by.brokers).toMatchObject({ count: 2, label: '2 active data-broker listings' });
    expect(by.public_posts).toMatchObject({ count: 1 });
    expect(by.web_mentions).toMatchObject({ count: 1 });
    expect(by.needs_review).toMatchObject({ count: 10, label: '10 possible matches waiting for your review' });
    expect(by.verified_removals).toMatchObject({ count: 1, severity: 'resolved' });
    // Things pulling the score down are negative; the verified removal is positive.
    for (const c of r.contributors) {
      if (c.key === 'verified_removals') expect(c.impact).toBeGreaterThanOrEqual(0);
      else expect(c.impact).toBeLessThanOrEqual(0);
    }
  });

  it('orders the biggest drag first and what helps last', () => {
    const r = computeExposure(mixed());
    const negatives = r.contributors.filter((c) => c.key !== 'verified_removals').map((c) => c.impact);
    expect(negatives).toEqual([...negatives].sort((a, b) => a - b));
    expect(r.contributors[r.contributors.length - 1]!.key).toBe('verified_removals');
  });

  it('splits each dimension\'s load in proportion to weight × sub-score', () => {
    // Identical exposure in two different groups → identical impact.
    const twin = { privacy: 60, security: 20, reputation: 0, employment: 0 };
    const r = computeExposure([
      finding({ ...twin, sourceType: 'broker' }),
      finding({ ...twin, sourceType: 'search_engine' }),
    ]);
    const by = Object.fromEntries(r.contributors.map((c) => [c.key, c.impact]));
    expect(Math.abs(by.brokers! - by.web_mentions!)).toBeLessThanOrEqual(1); // rounding only
    // And the unrounded shares add up to the whole penalty.
    expect(r.penalty).toBeCloseTo(
      EXPOSURE_DIMENSION_WEIGHTS.privacy * (100 - 100 * (1 - LOAD_SCALE * 0.6) ** 2) +
        EXPOSURE_DIMENSION_WEIGHTS.security * (100 - 100 * (1 - LOAD_SCALE * 0.2) ** 2),
      10,
    );
  });

  it('diminishing returns: one severe finding matters at once, the tenth similar one adds less', () => {
    const one = computeExposure([breach()]);
    expect(100 - one.score).toBeGreaterThanOrEqual(10);
    const nine = computeExposure(Array.from({ length: 9 }, () => finding()));
    const ten = computeExposure(Array.from({ length: 10 }, () => finding()));
    const first = 100 - computeExposure([finding()]).penalty;
    expect(nine.penalty - 0).toBeLessThan(9 * (100 - first));
    expect(ten.penalty - nine.penalty).toBeLessThan(100 - first);
    expect(ten.score).toBeLessThanOrEqual(nine.score);
  });

  it('unconfirmed matches are never louder than "medium"', () => {
    const r = computeExposure(
      Array.from({ length: 80 }, () => finding({ ownershipStatus: 'unreviewed', confidenceScore: 85, privacy: 100 })),
    );
    const c = r.contributors.find((x) => x.key === 'needs_review')!;
    expect(c.impact).toBeLessThanOrEqual(-10);
    expect(c.severity).toBe('medium');
  });

  it('totals count what the dashboard shows', () => {
    const r = computeExposure(mixed());
    expect(r.totals).toEqual({
      total: 18,
      confirmedMine: 6,
      needsReview: 10,
      highRiskConfirmed: 0,
      removedVerified: 1,
      inProgress: 0,
    });
    const hi = computeExposure([finding({ riskScore: 67 }), finding({ riskScore: 90, ownershipStatus: 'unreviewed' }), finding({ findingStatus: 'action_in_progress' })]);
    expect(hi.totals.highRiskConfirmed).toBe(1);
    expect(hi.totals.inProgress).toBe(1);
  });
});

describe('roundToTotal', () => {
  it('rounds to integers that hit the target exactly', () => {
    const out = roundToTotal([-2.4, -2.4, -2.4], -7);
    expect(out.reduce((a, b) => a + b, 0)).toBe(-7);
    expect([...out].sort()).toEqual([-2, -2, -3]);
    expect(roundToTotal([-0.5, -0.5, 1.5], 1).reduce((a, b) => a + b, 0)).toBe(1);
    expect(roundToTotal([], 0)).toEqual([]);
  });
});

describe('selectNextAction', () => {
  it('1st: a confirmed breach that exposed a password → change it', () => {
    const b = breach({ sourceName: 'Adobe' });
    const a = selectNextAction([finding({ riskScore: 90 }), b, finding({ ownershipStatus: 'unreviewed' })])!;
    expect(a.kind).toBe('change_password');
    expect(a.findingId).toBe(b.id);
    expect(a.severity).toBe('critical');
    expect(a.title).toBe('Change the password you used on Adobe');
    expect(a.href).toBe(`/app/findings?finding=${b.id}`);
  });

  it('a password breach that is unconfirmed, already handled, or without a password does not qualify', () => {
    const broker = finding();
    for (const over of [
      { ownershipStatus: 'unreviewed' },
      { findingStatus: 'monitoring' },
      { hasOpenAction: true },
      { credentialExposed: false },
      { ownershipStatus: 'not_mine' },
    ] as Partial<ExposureFinding>[]) {
      const a = selectNextAction([breach(over), broker])!;
      expect(a.kind).not.toBe('change_password');
    }
  });

  it('2nd: the highest-risk confirmed broker listing with no action under way → request removal', () => {
    const low = finding({ riskScore: 20, privacy: 40, sourceName: 'Acxiom' });
    const high = finding({ riskScore: 45, privacy: 50, sourceName: 'Spokeo' });
    const busy = finding({ riskScore: 99, sourceName: 'Whitepages', hasOpenAction: true });
    const pending = finding({ riskScore: 98, sourceName: 'Intelius', findingStatus: 'action_in_progress' });
    const unconfirmed = finding({ riskScore: 97, ownershipStatus: 'unreviewed' });
    const a = selectNextAction([low, busy, pending, unconfirmed, high])!;
    expect(a.kind).toBe('request_removal');
    expect(a.findingId).toBe(high.id);
    expect(a.title).toBe('Request removal of your Spokeo listing');
    expect(a.severity).toBe('medium');
    expect(selectNextAction([finding({ riskScore: 70 })])!.severity).toBe('high');
  });

  it('3rd: otherwise, findings waiting for an ownership decision → review them', () => {
    const a = selectNextAction([
      finding({ ownershipStatus: 'unreviewed', confidenceScore: 15 }),
      finding({ ownershipStatus: 'unsure', confidenceScore: 85, id: 'top' }),
      finding({ ownershipStatus: 'unreviewed', findingStatus: 'ignored' }), // dismissed — not counted
      finding({ sourceType: 'search_engine' }), // confirmed, not a broker
    ])!;
    expect(a.kind).toBe('review_findings');
    expect(a.title).toBe('Review 2 findings that may be you');
    expect(a.findingId).toBe('top');
    expect(a.href).toBe('/app/findings?ownership=unreviewed');
    expect(a.severity).toBe('medium');
    expect(selectNextAction([finding({ ownershipStatus: 'unreviewed', confidenceScore: 15 })])!.title).toBe(
      'Review 1 finding that may be you',
    );
  });

  it('nothing to do → null', () => {
    expect(selectNextAction([])).toBeNull();
    expect(
      selectNextAction([
        finding({ findingStatus: 'removed', removalVerified: true }),
        finding({ ownershipStatus: 'not_mine', findingStatus: 'ignored' }),
        finding({ hasOpenAction: true, findingStatus: 'action_in_progress' }),
      ]),
    ).toBeNull();
  });

  it('is deterministic on ties (lowest id wins)', () => {
    const a = finding({ id: 'b-2' });
    const b = finding({ id: 'b-1' });
    expect(selectNextAction([a, b])!.findingId).toBe('b-1');
    expect(selectNextAction([b, a])!.findingId).toBe('b-1');
  });

  it('copy never promises removal (§3 guardrail)', () => {
    const cases = [
      [breach()],
      [finding()],
      [finding({ ownershipStatus: 'unreviewed' })],
    ];
    for (const fs of cases) {
      const a = selectNextAction(fs)!;
      expect(() => assertNoRemovalGuarantee(`${a.title} ${a.detail}`)).not.toThrow();
      expect(`${a.title} ${a.detail}`).not.toMatch(/guarantee|will be removed|we(?:'ll| will) remove|erase/i);
    }
    for (const c of computeExposure([breach(), finding(), finding({ findingStatus: 'removed', removalVerified: true })]).contributors) {
      expect(() => assertNoRemovalGuarantee(c.label)).not.toThrow();
    }
  });
});

describe('history policy', () => {
  const at = (iso: string) => new Date(iso);
  const row = (score: number, iso: string) => ({
    score,
    privacyComponent: 90,
    securityComponent: 90,
    reputationComponent: 90,
    computedAt: at(iso),
  });
  const next = (score: number) => ({ score, privacyComponent: 90, securityComponent: 90, reputationComponent: 90 });

  it('first score ever → insert', () => {
    expect(historyWrite(null, next(80), at('2026-03-10T12:00:00Z'))).toBe('insert');
  });

  it('same day: unchanged → nothing; changed → update today\'s row (at most one per day)', () => {
    const latest = row(80, '2026-03-10T08:00:00Z');
    expect(historyWrite(latest, next(80), at('2026-03-10T12:00:00Z'))).toBe('none');
    expect(historyWrite(latest, next(77), at('2026-03-10T12:00:00Z'))).toBe('update');
  });

  it('a later day: unchanged → nothing; changed → insert', () => {
    const latest = row(80, '2026-03-10T08:00:00Z');
    expect(historyWrite(latest, next(80), at('2026-03-12T12:00:00Z'))).toBe('none');
    expect(historyWrite(latest, next(81), at('2026-03-12T12:00:00Z'))).toBe('insert');
  });

  it('dailyHistory: one point per day (the last), oldest first, 90-day window, extended to today', () => {
    const now = at('2026-03-10T12:00:00Z');
    const rows = [
      { score: 50, computedAt: at('2025-11-01T00:00:00Z') }, // outside 90 days
      { score: 70, computedAt: at('2026-03-01T09:00:00Z') },
      { score: 72, computedAt: at('2026-03-01T18:00:00Z') },
      { score: 75, computedAt: at('2026-03-05T10:00:00Z') },
    ];
    expect(dailyHistory(rows, now)).toEqual([
      { date: '2026-03-01', score: 72 },
      { date: '2026-03-05', score: 75 },
      { date: '2026-03-10', score: 75 },
    ]);
    expect(dailyHistory([], now)).toEqual([]);
  });

  it('delta7d: now minus the score in force 7 days ago; null without history that old', () => {
    const now = at('2026-03-10T12:00:00Z');
    const rows = [
      { score: 60, computedAt: at('2026-02-20T00:00:00Z') },
      { score: 70, computedAt: at('2026-03-02T00:00:00Z') },
      { score: 75, computedAt: at('2026-03-08T00:00:00Z') },
    ];
    expect(delta7d(rows, 78, now)).toBe(8);
    expect(delta7d([{ score: 75, computedAt: at('2026-03-08T00:00:00Z') }], 78, now)).toBeNull();
    expect(delta7d(rows, null, now)).toBeNull();
  });
});

describe('buildSummary', () => {
  const now = new Date('2026-03-10T12:00:00Z');

  it('no findings and no scan ever → null score, nothing invented', () => {
    const s = buildSummary({ findings: [], computed: computeExposure([]), historyRows: [], everScored: false, coverage: null, now });
    expect(s.score).toBeNull();
    expect(s.band).toBeNull();
    expect(s.delta7d).toBeNull();
    expect(s.contributors).toEqual([]);
    expect(s.coverage).toBeNull();
    expect(s.nextAction).toBeNull();
    expect(s.history).toEqual([]);
    expect(s.bands.map((b) => b.band)).toEqual(['strong', 'good', 'fair', 'weak']);
  });

  it('returns a score whose band, contributors and thresholds are consistent', () => {
    const findings = [breach(), finding(), finding({ ownershipStatus: 'unreviewed' })];
    const computed = computeExposure(findings);
    const s = buildSummary({
      findings,
      computed,
      historyRows: [
        { score: 90, computedAt: new Date('2026-03-01T00:00:00Z') },
        { score: computed.score, computedAt: now },
      ],
      everScored: true,
      coverage: { sourcesChecked: 12, sourcesTotal: 39, lastScanAt: '2026-03-09T00:00:00.000Z' },
      now,
    });
    expect(s.score).toBe(computed.score);
    expect(s.band).toBe(exposureBandFor(computed.score));
    expect(s.bands).toEqual(EXPOSURE_BANDS.map((b) => ({ band: b.band, min: b.min, label: b.label })));
    expect(100 + sumImpacts(s.contributors)).toBe(s.score);
    expect(s.delta7d).toBe(computed.score - 90);
    expect(s.nextAction?.kind).toBe('change_password');
    expect(s.history[s.history.length - 1]).toEqual({ date: '2026-03-10', score: computed.score });
    expect(s.coverage).toEqual({ sourcesChecked: 12, sourcesTotal: 39, lastScanAt: '2026-03-09T00:00:00.000Z' });
  });
});

describe('government ID, property and business contributor groups', () => {
  const mix = () => [
    breach({ credentialExposed: false, governmentIdExposed: true, security: 90, privacy: 60 }),
    breach({ credentialExposed: true, governmentIdExposed: true, security: 95 }),
    breach(),
    finding({ sourceType: 'property_record', sourceName: 'County assessor / recorder (public record)', privacy: 75 }),
    finding({ sourceType: 'property_record', sourceName: 'Zillow', privacy: 45 }),
    finding({ sourceType: 'business_record', sourceName: 'OpenCorporates', privacy: 55, security: 10 }),
    finding({ sourceType: 'business_record', ownershipStatus: 'unreviewed', confidenceScore: 40, privacy: 50 }),
    finding(),
  ];

  it('groups them with plain-language labels and still reconciles exactly with the score', () => {
    const r = computeExposure(mix());
    expect(100 + sumImpacts(r.contributors)).toBe(r.score);
    const by = Object.fromEntries(r.contributors.map((c) => [c.key, c]));
    expect(by.government_id).toMatchObject({
      count: 2,
      label: '2 breaches that included a government ID number',
      severity: 'critical',
    });
    expect(by.breach_credentials).toMatchObject({ count: 1 });
    expect(by.property_records).toMatchObject({ count: 2, label: '2 property records showing your homes or their ownership' });
    expect(by.business_records).toMatchObject({ count: 1, label: '1 business record tied to you' });
    // The unconfirmed business record waits for review like any other.
    expect(by.needs_review).toMatchObject({ count: 1 });
    expect(computeExposure([breach({ credentialExposed: false, governmentIdExposed: true })]).contributors[0]!.label).toBe(
      '1 breach that included a government ID number',
    );
  });

  it('next action: an exposed password still comes first', () => {
    const gov = breach({ credentialExposed: false, governmentIdExposed: true });
    const pwd = breach({ sourceName: 'Adobe' });
    expect(selectNextAction([gov, pwd, finding()])!.kind).toBe('change_password');
  });

  it('next action: a confirmed government-ID exposure outranks broker removals until the plan is complete', () => {
    const gov = breach({
      credentialExposed: false,
      governmentIdExposed: true,
      sourceName: 'Have I Been Pwned',
      title: 'TaxPrep breach (taxprep.example)',
    });
    const broker = finding({ riskScore: 99 });
    const a = selectNextAction([broker, gov, finding({ ownershipStatus: 'unreviewed' })])!;
    expect(a).toMatchObject({
      kind: 'protect_government_id',
      severity: 'critical',
      findingId: gov.id,
      href: '/app/protect/government-id',
    });
    expect(() => assertNoRemovalGuarantee(`${a.title} ${a.detail}`)).not.toThrow();
    expect(a.detail).toMatch(/^The TaxPrep breach included a government ID number/);
    expect(a.detail).toMatch(/^The TaxPrep breach included a government ID number/);
    // Plan done → back to the usual order.
    expect(selectNextAction([broker, gov], { governmentIdPlanComplete: true })!.kind).toBe('request_removal');
    // Unconfirmed government-ID exposure does not trigger it.
    expect(
      selectNextAction([breach({ credentialExposed: false, governmentIdExposed: true, ownershipStatus: 'unreviewed' }), broker])!.kind,
    ).toBe('request_removal');
  });

  it('buildSummary passes plan completion through', () => {
    const findings = [breach({ credentialExposed: false, governmentIdExposed: true })];
    const base = {
      findings,
      computed: computeExposure(findings),
      historyRows: [],
      everScored: true,
      coverage: null,
      now: new Date('2026-11-25T12:00:00Z'),
    };
    expect(buildSummary(base).nextAction?.kind).toBe('protect_government_id');
    expect(buildSummary({ ...base, governmentIdPlanComplete: true }).nextAction).toBeNull();
  });
});

