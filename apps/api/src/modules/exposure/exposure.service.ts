import { EXPOSURE_BANDS, exposureBandFor, type ExposureBand } from '@twinid/shared';
import * as discoveryRepo from '../discovery/discovery.repo.js';
import { detectIndicators } from '../discovery/risk.js';
import * as repo from './exposure.repo.js';
import * as guidanceRepo from '../guidance/guidance.repo.js';
import { isPlanComplete } from '../guidance/guidance.content.js';
import {
  computeExposure,
  dailyHistory,
  delta7d,
  historyWrite,
  selectNextAction,
  type Contributor,
  type ExposureComputation,
  type ExposureFinding,
  type ExposureTotals,
  type NextAction,
} from './exposure.score.js';

/**
 * Exposure score (§8.1): 0–100, HIGHER = BETTER PROTECTED. The maths live in
 * exposure.score.ts (pure, unit-tested); this module loads the inputs and applies the
 * history policy: a row is written only when the score changes, at most one per UTC day
 * (today's row is updated in place).
 */

export interface ExposureResult {
  score: number;
  privacyComponent: number;
  securityComponent: number;
  reputationComponent: number;
  highRiskConfirmed: number;
  unresolved: number;
  /** Verified removals only. */
  removed: number;
}

const HISTORY_DAYS = 90;
const DAY_MS = 86_400_000;

/** Password / government-ID exposure, read from the finding's own stored text. */
function exposedFlags(r: repo.ExposureFindingRow): { credentialExposed: boolean; governmentIdExposed: boolean } {
  const indicators = detectIndicators({
    sourceType: r.sourceType ?? 'search_engine',
    signals: [],
    text: `${r.title ?? ''} ${r.snippet ?? ''}`,
  });
  return {
    credentialExposed: (r.sourceType === 'breach' || r.sourceType === 'paste') && indicators.includes('password'),
    governmentIdExposed: indicators.includes('government_id'),
  };
}

/** Map DB rows to scoring inputs. Password exposure is read from the finding's own text. */
export function toExposureFindings(rows: repo.ExposureFindingRow[]): ExposureFinding[] {
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    sourceType: r.sourceType,
    sourceName: r.sourceName,
    confidenceScore: r.confidenceScore,
    riskScore: r.riskScore,
    ownershipStatus: r.ownershipStatus,
    findingStatus: r.findingStatus,
    privacy: r.privacy,
    security: r.security,
    reputation: r.reputation,
    employment: r.employment,
    ...exposedFlags(r),
    removalVerified: r.removalVerified,
    hasOpenAction: r.hasOpenAction,
  }));
}

async function load(identityId: string): Promise<{ findings: ExposureFinding[]; computed: ExposureComputation }> {
  const findings = toExposureFindings(await repo.findingsForScoring(identityId));
  return { findings, computed: computeExposure(findings) };
}

/** Apply the history policy. Never throws into the caller's request for a history hiccup. */
async function persist(identityId: string, c: ExposureComputation, now = new Date()): Promise<void> {
  const next = {
    score: c.score,
    privacyComponent: c.privacyComponent,
    securityComponent: c.securityComponent,
    reputationComponent: c.reputationComponent,
  };
  const latest = await repo.latest(identityId);
  const op = historyWrite(latest, next, now);
  if (op === 'insert') await repo.insert(identityId, next, now);
  else if (op === 'update' && latest) await repo.update(latest.id, next, now);
}

/** Recompute from the current findings and record the score if it changed. */
export async function recompute(identityId: string): Promise<ExposureResult> {
  const { computed } = await load(identityId);
  await persist(identityId, computed);
  return {
    score: computed.score,
    privacyComponent: computed.privacyComponent,
    securityComponent: computed.securityComponent,
    reputationComponent: computed.reputationComponent,
    highRiskConfirmed: computed.totals.highRiskConfirmed,
    unresolved: computed.totals.confirmedMine + computed.totals.needsReview,
    removed: computed.totals.removedVerified,
  };
}

/** GET /exposure/score — latest recorded score + per-dimension components + totals. */
export async function current(identityId: string) {
  const latest = await repo.latest(identityId);
  const stats = await discoveryRepo.findingStats(identityId);
  return {
    score: latest?.score ?? null,
    band: latest ? exposureBandFor(latest.score) : null,
    privacyComponent: latest?.privacyComponent ?? null,
    securityComponent: latest?.securityComponent ?? null,
    reputationComponent: latest?.reputationComponent ?? null,
    computedAt: latest?.computedAt ?? null,
    totals: stats,
  };
}

/** GET /exposure/history — raw change points (newest 60, oldest first). */
export async function history(identityId: string) {
  const rows = await discoveryRepo.exposureHistory(identityId);
  return rows.map((r) => ({ score: r.score, computedAt: r.computedAt }));
}

export interface ExposureSummary {
  score: number | null;
  band: ExposureBand | null;
  bands: Array<{ band: ExposureBand; min: number; label: string }>;
  delta7d: number | null;
  components: { privacy: number; security: number; reputation: number; employment: number } | null;
  contributors: Contributor[];
  totals: ExposureTotals;
  coverage: { sourcesChecked: number; sourcesTotal: number; lastScanAt: string | null } | null;
  nextAction: NextAction | null;
  history: Array<{ date: string; score: number }>;
}

const BANDS = EXPOSURE_BANDS.map((b) => ({ band: b.band, min: b.min, label: b.label }));

/** Pure assembly of the dashboard summary (unit-tested without a DB). */
export function buildSummary(input: {
  findings: ExposureFinding[];
  computed: ExposureComputation;
  /** History rows covering at least the trailing 90 days, including any row just written. */
  historyRows: Array<{ score: number; computedAt: Date }>;
  /** True once a score has ever been recorded (i.e. a scan has run). */
  everScored: boolean;
  coverage: ExposureSummary['coverage'];
  now: Date;
  /** Every required step of the government-ID protection plan is done. */
  governmentIdPlanComplete?: boolean;
}): ExposureSummary {
  const { findings, computed, historyRows, coverage, now } = input;
  // No findings and no scan ever recorded → there is nothing to base a score on yet.
  const hasScore = findings.length > 0 || input.everScored;
  const score = hasScore ? computed.score : null;
  return {
    score,
    band: score === null ? null : exposureBandFor(score),
    bands: BANDS,
    delta7d: delta7d(historyRows, score, now),
    components: hasScore
      ? {
          privacy: computed.privacyComponent,
          security: computed.securityComponent,
          reputation: computed.reputationComponent,
          employment: computed.employmentComponent,
        }
      : null,
    contributors: hasScore ? computed.contributors : [],
    totals: computed.totals,
    coverage,
    nextAction: selectNextAction(findings, { governmentIdPlanComplete: input.governmentIdPlanComplete ?? false }),
    history: hasScore ? dailyHistory(historyRows, now, HISTORY_DAYS) : [],
  };
}

/**
 * GET /exposure/summary — everything the dashboard needs in one call. The score is
 * computed live from the current findings so it always reconciles with `contributors`;
 * if it differs from the last recorded score, the history is brought up to date.
 */
export async function summary(identityId: string, now = new Date()): Promise<ExposureSummary> {
  const { findings, computed } = await load(identityId);
  const before = await repo.latest(identityId);
  const everScored = before !== null;
  if (findings.length > 0 || everScored) await persist(identityId, computed, now);

  const [windowRows, latestRow, coverage, govSteps] = await Promise.all([
    repo.since(identityId, new Date(now.getTime() - (HISTORY_DAYS + 1) * DAY_MS)),
    repo.latest(identityId),
    repo.latestScanCoverage(identityId),
    guidanceRepo.completedSteps(identityId, 'government-id'),
  ]);
  // If the score hasn't changed since before the window, the newest row is older than
  // the window — include it so the trend and the 7-day delta still have a baseline.
  const historyRows =
    windowRows.length === 0 && latestRow
      ? [{ score: latestRow.score, computedAt: latestRow.computedAt }]
      : windowRows;
  return buildSummary({
    findings,
    computed,
    historyRows,
    everScored: everScored || findings.length > 0,
    coverage,
    now,
    governmentIdPlanComplete: isPlanComplete('government-id', govSteps),
  });
}
