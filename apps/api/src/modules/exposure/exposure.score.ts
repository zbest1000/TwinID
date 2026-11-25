import { HIGH_RISK_THRESHOLD, bandFor } from '@twinid/shared';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';

/**
 * Exposure score (§8.1) — PURE computation, no DB.
 *
 * Direction: 0–100, HIGHER = BETTER PROTECTED (100 = nothing known to be exposed).
 *
 * How it is computed (and therefore how `contributors` reconcile with `score`):
 *
 *   1. Every finding that still counts (see `stateOf`) carries the per-dimension risk
 *      sub-scores stored when it was scored (§8): privacy, security, reputation,
 *      employment. Each is weighted by how sure we are the finding is the user:
 *      confirmed "mine" = 1.0; not yet reviewed = 0.35 / 0.15 / 0.05 by confidence band
 *      (very high or high / medium / low).
 *   2. Per dimension the findings combine into a 0–100 "load" with diminishing returns:
 *        load = 100 × (1 − Π (1 − LOAD_SCALE × weight × subScore/100))
 *      so one severe finding matters straight away (a confirmed 100-point finding alone
 *      is a load of 30) while the 20th similar listing adds less than the first; it
 *      approaches but never exceeds 100. The stored components are `100 − load`.
 *   3. penalty = Σ dimensionWeight × load  (0–100). Each dimension's load is split among
 *      its findings in proportion to weight × subScore, so every finding has an exact
 *      share of the penalty and contributor groups are sums of their findings' shares.
 *   4. bonus = +2 per VERIFIED removal (max +10, and never more than the penalty, so the
 *      score cannot exceed 100). A finding only counts as removed when the verification
 *      flow confirmed it — a user-set "removed" status earns nothing and still counts.
 *   5. score = round(100 − penalty + bonus).
 *
 * `contributors[].impact` are integers that sum EXACTLY to `score − 100`.
 */

export type Ownership = 'unreviewed' | 'mine' | 'not_mine' | 'unsure';

export interface ExposureFinding {
  id: string;
  title: string | null;
  /** findings.content_type: broker | breach | paste | forum | blog | search_engine | … */
  sourceType: string | null;
  sourceName: string | null;
  confidenceScore: number;
  riskScore: number;
  ownershipStatus: Ownership | string;
  findingStatus: string;
  privacy: number;
  security: number;
  reputation: number;
  employment: number;
  /** A breach/paste whose exposed data includes a password (the fact only — never the value). */
  credentialExposed: boolean;
  /**
   * The finding exposes a government ID number (breach data classes such as "Social
   * security numbers", or an ID number visible in the result text). Never the value.
   */
  governmentIdExposed?: boolean;
  /** The LATEST verification for this finding came back `verified_removed`. */
  removalVerified: boolean;
  /** An action (removal request, monitor, …) exists for this finding and isn't finished. */
  hasOpenAction: boolean;
}

export type ExposureDimension = 'privacy' | 'security' | 'reputation' | 'employment';

/**
 * Dimension weights for the exposure score. These are the §8 composite weights
 * (privacy .30 / security .25 / reputation .20 / employment .10) renormalised over the
 * four dimensions the MVP actually scores — family and executive are ~always zero, and
 * keeping their 15% would make the bottom 15 points of the scale unreachable.
 */
export const EXPOSURE_DIMENSION_WEIGHTS: Record<ExposureDimension, number> = {
  privacy: 0.35,
  security: 0.3,
  reputation: 0.2,
  employment: 0.15,
};

/**
 * How much of a dimension ONE confirmed, max-score finding uses up (0.3 → a load of 30).
 * Further findings compound with diminishing returns (see the header).
 */
export const LOAD_SCALE = 0.3;
/** How much a not-yet-reviewed finding counts, by confidence band (confirmed = 1). */
export const UNCONFIRMED_WEIGHT = { high: 0.35, medium: 0.15, low: 0.05 } as const;
export const REMOVAL_BONUS_EACH = 2;
export const REMOVAL_BONUS_MAX = 10;

const DIMENSIONS = Object.keys(EXPOSURE_DIMENSION_WEIGHTS) as ExposureDimension[];
const OPEN_STATUSES = new Set(['new', 'monitoring', 'action_pending', 'action_in_progress', 'reappeared', 'escalated', 'failed']);
const IN_PROGRESS_STATUSES = new Set(['action_pending', 'action_in_progress']);

export type FindingState = 'excluded' | 'removed' | 'confirmed' | 'unconfirmed';

/**
 * How a finding participates in the score:
 *  - excluded:    the user said "not mine" — not their exposure.
 *  - removed:     status `removed` AND the latest verification confirmed it.
 *  - confirmed:   the user said "mine" and it is still out there (this includes a
 *                 finding merely marked `ignored`, and a `removed` status that was never
 *                 verified — neither makes the exposure go away).
 *  - unconfirmed: not reviewed / unsure, still out there.
 */
export function stateOf(f: ExposureFinding): FindingState {
  if (f.ownershipStatus === 'not_mine') return 'excluded';
  if (f.findingStatus === 'removed' && f.removalVerified) return 'removed';
  return f.ownershipStatus === 'mine' ? 'confirmed' : 'unconfirmed';
}

/** How much a finding counts, by how sure we are it is really the user. */
export function ownershipWeight(f: ExposureFinding): number {
  const state = stateOf(f);
  if (state === 'confirmed') return 1;
  if (state !== 'unconfirmed') return 0;
  const band = bandFor(f.confidenceScore);
  if (band === 'very_high' || band === 'high') return UNCONFIRMED_WEIGHT.high;
  if (band === 'medium') return UNCONFIRMED_WEIGHT.medium;
  return UNCONFIRMED_WEIGHT.low;
}

export type ContributorSeverity = 'critical' | 'high' | 'medium' | 'low' | 'resolved';

export interface Contributor {
  key: string;
  label: string;
  count: number;
  /** Points this group moves the score by (negative = pulls it down). Integers; they sum to score − 100. */
  impact: number;
  severity: ContributorSeverity;
}

export interface ExposureTotals {
  /** All findings on record, including ones marked "not mine". */
  total: number;
  /** Confirmed "mine" and still out there. */
  confirmedMine: number;
  /** Still awaiting an ownership decision (unreviewed / unsure), not dismissed. */
  needsReview: number;
  /** Confirmed "mine", still out there, composite risk in the High band. */
  highRiskConfirmed: number;
  /** Removals confirmed by the verification flow. */
  removedVerified: number;
  /** Findings with a removal/remediation action under way. */
  inProgress: number;
}

export interface ExposureComputation {
  score: number;
  privacyComponent: number;
  securityComponent: number;
  reputationComponent: number;
  employmentComponent: number;
  /** Total points lost to exposure (unrounded). */
  penalty: number;
  /** Points earned back by verified removals (unrounded). */
  bonus: number;
  contributors: Contributor[];
  totals: ExposureTotals;
}

type GroupKey =
  | 'government_id'
  | 'breach_credentials'
  | 'breaches'
  | 'property_records'
  | 'business_records'
  | 'brokers'
  | 'public_posts'
  | 'web_mentions'
  | 'needs_review'
  | 'verified_removals';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const GROUP_LABEL: Record<GroupKey, (n: number) => string> = {
  government_id: (n) => plural(n, 'breach that included a government ID number', 'breaches that included a government ID number'),
  property_records: (n) => plural(n, 'property record showing your home or its ownership', 'property records showing your homes or their ownership'),
  business_records: (n) => plural(n, 'business record tied to you', 'business records tied to you'),
  breach_credentials: (n) => plural(n, 'breach that exposed a password', 'breaches that exposed a password'),
  breaches: (n) => plural(n, 'breach record with your account details', 'breach records with your account details'),
  brokers: (n) => plural(n, 'active data-broker listing', 'active data-broker listings'),
  public_posts: (n) => plural(n, 'forum or blog post tied to you', 'forum or blog posts tied to you'),
  web_mentions: (n) => plural(n, 'public web page showing your details', 'public web pages showing your details'),
  needs_review: (n) => plural(n, 'possible match waiting for your review', 'possible matches waiting for your review'),
  verified_removals: (n) => plural(n, 'removal verified', 'removals verified'),
};

function groupOf(f: ExposureFinding, state: FindingState): GroupKey {
  if (state === 'unconfirmed') return 'needs_review';
  switch (f.sourceType) {
    case 'breach':
    case 'paste':
      // A government ID number cannot be changed like a password, so a breach that
      // exposed one is grouped (and labelled) by that first.
      if (f.governmentIdExposed) return 'government_id';
      return f.credentialExposed ? 'breach_credentials' : 'breaches';
    case 'broker':
      return 'brokers';
    case 'property_record':
      return 'property_records';
    case 'business_record':
      return 'business_records';
    case 'forum':
    case 'blog':
      return 'public_posts';
    default:
      return 'web_mentions';
  }
}

function severityFor(key: GroupKey, impact: number): ContributorSeverity {
  if (key === 'verified_removals') return 'resolved';
  if (key === 'breach_credentials' || key === 'government_id') return 'critical';
  const sev: ContributorSeverity = impact <= -10 ? 'high' : impact <= -4 ? 'medium' : 'low';
  // Unconfirmed matches may not even be the user — never louder than "medium".
  if (key === 'needs_review' && sev === 'high') return 'medium';
  return sev;
}

/**
 * Round `values` to integers that sum exactly to `target` (largest-remainder method),
 * so the displayed per-group impacts always add up to the displayed score change.
 */
export function roundToTotal(values: number[], target: number): number[] {
  const floors = values.map((v) => Math.floor(v));
  let remaining = target - floors.reduce((a, b) => a + b, 0);
  const order = values
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  const out = [...floors];
  // target = round(Σ values), so `remaining` is within 0..n: hand the leftover points
  // to the largest fractional parts.
  for (const { i } of order) {
    if (remaining <= 0) break;
    out[i]! += 1;
    remaining -= 1;
  }
  // Defensive only (cannot happen for target = round(Σ values)).
  for (let k = order.length - 1; k >= 0 && remaining < 0; k--, remaining++) out[order[k]!.i]! -= 1;
  return out;
}

export function computeExposure(findings: ExposureFinding[]): ExposureComputation {
  // 1–2. Per-dimension load from the stored sub-scores (diminishing returns).
  const counted = findings
    .map((f) => ({ f, state: stateOf(f), w: ownershipWeight(f) }))
    .filter((x) => x.w > 0);
  const load = {} as Record<ExposureDimension, number>;
  const mass = {} as Record<ExposureDimension, number>; // Σ weight × subScore, for attribution
  for (const d of DIMENSIONS) {
    let untouched = 1;
    let total = 0;
    for (const { f, w } of counted) {
      const x = w * clampPct(f[d]);
      untouched *= 1 - (LOAD_SCALE * x) / 100;
      total += x;
    }
    load[d] = 100 * (1 - untouched);
    mass[d] = total;
  }

  // 3. Each finding's exact share of the penalty, summed per contributor group.
  const groups = new Map<GroupKey, { count: number; penalty: number }>();
  let penalty = 0;
  for (const { f, state, w } of counted) {
    let share = 0;
    for (const d of DIMENSIONS) {
      if (mass[d] > 0) share += EXPOSURE_DIMENSION_WEIGHTS[d] * load[d] * ((w * clampPct(f[d])) / mass[d]);
    }
    penalty += share;
    const key = groupOf(f, state);
    const g = groups.get(key) ?? { count: 0, penalty: 0 };
    g.count += 1;
    g.penalty += share;
    groups.set(key, g);
  }

  // 4. Verified removals.
  const removedVerified = findings.filter((f) => stateOf(f) === 'removed').length;
  const bonus = Math.min(REMOVAL_BONUS_MAX, removedVerified * REMOVAL_BONUS_EACH, penalty);

  // 5. Score.
  const score = Math.max(0, Math.min(100, Math.round(100 - penalty + bonus)));

  // Contributors, with integer impacts that sum exactly to score − 100.
  const entries: Array<{ key: GroupKey; count: number; raw: number }> = [];
  for (const [key, g] of groups) entries.push({ key, count: g.count, raw: -g.penalty });
  if (removedVerified > 0) entries.push({ key: 'verified_removals', count: removedVerified, raw: bonus });
  const impacts = roundToTotal(entries.map((e) => e.raw), score - 100);
  const contributors: Contributor[] = entries
    .map((e, i) => ({
      key: e.key as string,
      label: GROUP_LABEL[e.key](e.count),
      count: e.count,
      impact: impacts[i]! === 0 ? 0 : impacts[i]!, // normalise -0
      severity: severityFor(e.key, impacts[i]!),
      raw: e.raw,
    }))
    // Biggest drag first; things that help last.
    .sort((a, b) => a.raw - b.raw || a.key.localeCompare(b.key))
    .map(({ raw: _raw, ...c }) => c);

  const totals: ExposureTotals = {
    total: findings.length,
    confirmedMine: findings.filter((f) => stateOf(f) === 'confirmed').length,
    needsReview: findings.filter((f) => needsReview(f)).length,
    highRiskConfirmed: findings.filter((f) => stateOf(f) === 'confirmed' && f.riskScore >= HIGH_RISK_THRESHOLD).length,
    removedVerified,
    inProgress: findings.filter(
      (f) => stateOf(f) !== 'excluded' && stateOf(f) !== 'removed' && IN_PROGRESS_STATUSES.has(f.findingStatus),
    ).length,
  };

  return {
    score,
    privacyComponent: Math.round(100 - load.privacy),
    securityComponent: Math.round(100 - load.security),
    reputationComponent: Math.round(100 - load.reputation),
    employmentComponent: Math.round(100 - load.employment),
    penalty,
    bonus,
    contributors,
    totals,
  };
}

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, Number.isFinite(n) ? n : 0));
}

/** Awaiting an ownership decision: unreviewed/unsure, still out there, not dismissed. */
function needsReview(f: ExposureFinding): boolean {
  return stateOf(f) === 'unconfirmed' && f.findingStatus !== 'ignored';
}

// ── Next best action ─────────────────────────────────────────────────────────

export interface NextAction {
  kind: 'change_password' | 'protect_government_id' | 'request_removal' | 'review_findings';
  title: string;
  detail: string;
  severity: Exclude<ContributorSeverity, 'resolved'>;
  findingId: string | null;
  /** Web-app path to send the user to. */
  href: string;
}

const sourceLabel = (f: ExposureFinding) => f.sourceName?.trim() || f.title?.trim() || 'this site';
const byId = (a: ExposureFinding, b: ExposureFinding) => a.id.localeCompare(b.id);
/**
 * "The Adobe breach" / "A page on Spokeo". A breach finding's source is the breach
 * PROVIDER (e.g. Have I Been Pwned), so its name comes from the finding title
 * ("<Breach> breach (<domain>)") instead.
 */
function exposedBy(f: ExposureFinding): string {
  if (f.sourceType === 'breach' || f.sourceType === 'paste') {
    const name = f.title?.replace(/\s+breach(?:\s*\([^)]*\))?\s*$/i, '').trim();
    return name ? `The ${name} breach` : 'A data breach';
  }
  return `A page on ${sourceLabel(f)}`;
}

export interface NextActionOptions {
  /** Every required step of the /guidance/government-id plan is marked done. */
  governmentIdPlanComplete?: boolean;
}

/**
 * The single most valuable thing to do now. Deterministic priority:
 *   1. a confirmed breach that exposed a password and hasn't been dealt with → change it;
 *   2. a confirmed finding that exposed a government ID number while the government-ID
 *      protection plan is not complete → follow the plan (/app/protect/government-id);
 *   3. the highest-risk confirmed data-broker listing with no action under way → request removal;
 *   4. findings still waiting for an ownership decision → review them;
 *   5. otherwise nothing.
 */
export function selectNextAction(findings: ExposureFinding[], opts: NextActionOptions = {}): NextAction | null {
  const live = findings.filter((f) => stateOf(f) === 'confirmed' && f.findingStatus !== 'ignored');
  const untouched = (f: ExposureFinding) => !f.hasOpenAction && OPEN_STATUSES.has(f.findingStatus) && !IN_PROGRESS_STATUSES.has(f.findingStatus);

  // 1. Password exposed in a breach the user confirmed is theirs, nothing done yet.
  const breach = live
    .filter((f) => (f.sourceType === 'breach' || f.sourceType === 'paste') && f.credentialExposed)
    .filter((f) => f.findingStatus === 'new' || f.findingStatus === 'reappeared')
    .filter((f) => !f.hasOpenAction)
    .sort((a, b) => b.security - a.security || b.riskScore - a.riskScore || byId(a, b))[0];
  if (breach) {
    return checked({
      kind: 'change_password',
      title: `Change the password you used on ${sourceLabel(breach)}`,
      detail:
        'This breach exposed a password for your account. Change it there and anywhere else you reused it, and turn on two-step verification where it is offered.',
      severity: 'critical',
      findingId: breach.id,
      href: `/app/findings?finding=${breach.id}`,
    });
  }

  // 2. A government ID number was exposed and the protection plan isn't done.
  if (!opts.governmentIdPlanComplete) {
    const gov = live
      .filter((f) => f.governmentIdExposed)
      .sort((a, b) => b.security - a.security || b.riskScore - a.riskScore || byId(a, b))[0];
    if (gov) {
      return checked({
        kind: 'protect_government_id',
        title: 'Protect your identity: a government ID number was exposed',
        detail: `${exposedBy(gov)} included a government ID number, such as a Social Security number. It cannot be pulled back, but a few free steps make it much harder to misuse: freeze your credit with the three bureaus, get an IRS Identity Protection PIN, and secure your Social Security and IRS online accounts.`,
        severity: 'critical',
        findingId: gov.id,
        href: '/app/protect/government-id',
      });
    }
  }

  // 3. Highest-risk confirmed broker listing with nothing under way.
  const broker = live
    .filter((f) => f.sourceType === 'broker' && untouched(f))
    .sort((a, b) => b.riskScore - a.riskScore || b.privacy - a.privacy || byId(a, b))[0];
  if (broker) {
    return checked({
      kind: 'request_removal',
      title: `Request removal of your ${sourceLabel(broker)} listing`,
      detail:
        'This is your highest-risk confirmed data-broker listing with no request under way. We prepare the opt-out request and track the outcome; the broker decides whether and when to act on it.',
      severity: broker.riskScore >= HIGH_RISK_THRESHOLD || broker.privacy >= HIGH_RISK_THRESHOLD ? 'high' : 'medium',
      findingId: broker.id,
      href: `/app/findings?finding=${broker.id}`,
    });
  }

  // 4. Ownership decisions outstanding.
  const pending = findings
    .filter(needsReview)
    .sort((a, b) => b.confidenceScore - a.confidenceScore || b.riskScore - a.riskScore || byId(a, b));
  if (pending.length > 0) {
    const top = pending[0]!;
    const n = pending.length;
    return checked({
      kind: 'review_findings',
      title: n === 1 ? 'Review 1 finding that may be you' : `Review ${n} findings that may be you`,
      detail:
        'Tell us which of these are really you. Confirmed findings can be acted on, and ones that are not you stop counting against your score.',
      severity: bandFor(top.confidenceScore) === 'low' ? 'low' : 'medium',
      findingId: top.id,
      href: '/app/findings?ownership=unreviewed',
    });
  }

  return null;
}

/** §3: no copy may promise removal. Enforced at the point the copy is produced. */
function checked(action: NextAction): NextAction {
  assertNoRemovalGuarantee(`${action.title} ${action.detail}`);
  return action;
}

// ── History ──────────────────────────────────────────────────────────────────

export interface HistoryRow {
  score: number;
  computedAt: Date;
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Collapse raw history rows to one point per UTC day (the day's last score), oldest
 * first, limited to the trailing `days` window. If the score hasn't changed today the
 * series is extended with today's (unchanged) score so a chart reaches "now".
 */
export function dailyHistory(rows: HistoryRow[], now: Date, days = 90): Array<{ date: string; score: number }> {
  const sorted = [...rows].sort((a, b) => a.computedAt.getTime() - b.computedAt.getTime());
  const perDay = new Map<string, number>();
  for (const r of sorted) perDay.set(dayOf(r.computedAt), r.score);
  const cutoff = dayOf(new Date(now.getTime() - days * 86_400_000));
  const out = [...perDay.entries()]
    .filter(([date]) => date >= cutoff)
    .map(([date, score]) => ({ date, score }));
  const today = dayOf(now);
  const last = sorted[sorted.length - 1];
  if (last && (out.length === 0 || out[out.length - 1]!.date < today)) {
    out.push({ date: today, score: last.score });
  }
  return out;
}

/**
 * Score now minus the score as it stood ~7 days ago: the last recorded score at or
 * before (now − 7d). Rows are only written when the score changes, so that row is the
 * score that was in force then. Null when there is no history that old.
 */
export function delta7d(rows: HistoryRow[], currentScore: number | null, now: Date): number | null {
  if (currentScore === null) return null;
  const cutoff = now.getTime() - 7 * 86_400_000;
  let base: HistoryRow | null = null;
  for (const r of rows) {
    if (r.computedAt.getTime() <= cutoff && (!base || r.computedAt > base.computedAt)) base = r;
  }
  return base ? currentScore - base.score : null;
}

/**
 * History write policy: persist only when something changed, at most one row per UTC
 * day (today's row is updated in place).
 */
export function historyWrite(
  latest: { score: number; privacyComponent: number; securityComponent: number; reputationComponent: number; computedAt: Date } | null,
  next: { score: number; privacyComponent: number; securityComponent: number; reputationComponent: number },
  now: Date,
): 'insert' | 'update' | 'none' {
  if (!latest) return 'insert';
  const sameDay = dayOf(latest.computedAt) === dayOf(now);
  const scoreChanged = latest.score !== next.score;
  const componentsChanged =
    latest.privacyComponent !== next.privacyComponent ||
    latest.securityComponent !== next.securityComponent ||
    latest.reputationComponent !== next.reputationComponent;
  if (sameDay) return scoreChanged || componentsChanged ? 'update' : 'none';
  return scoreChanged ? 'insert' : 'none';
}
