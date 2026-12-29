import { and, desc, eq, gte, inArray, ne, notInArray, or, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';

/** Read/write access for the exposure score: scoring inputs, history, scan coverage. */

export interface ExposureFindingRow {
  id: string;
  title: string | null;
  snippet: string | null;
  sourceType: string | null;
  sourceName: string | null;
  confidenceScore: number;
  riskScore: number;
  ownershipStatus: string;
  findingStatus: string;
  privacy: number;
  security: number;
  reputation: number;
  employment: number;
  removalVerified: boolean;
  hasOpenAction: boolean;
}

// An action in one of these states is finished — it no longer blocks suggesting a new one.
const CLOSED_ACTION_STATUSES = ['completed', 'failed', 'cancelled'];

/** Every finding of an identity with its stored risk sub-scores and action/verification state. */
export async function findingsForScoring(identityId: string): Promise<ExposureFindingRow[]> {
  const rows = await db
    .select({
      id: schema.findings.id,
      title: schema.findings.title,
      snippet: schema.findings.snippet,
      sourceType: schema.findings.contentType,
      sourceName: schema.sourceRegistry.sourceName,
      confidenceScore: schema.findings.confidenceScore,
      riskScore: schema.findings.riskScore,
      ownershipStatus: schema.findings.ownershipStatus,
      findingStatus: schema.findings.findingStatus,
      privacy: schema.riskScores.privacyRisk,
      security: schema.riskScores.securityRisk,
      reputation: schema.riskScores.reputationRisk,
      employment: schema.riskScores.employmentRisk,
    })
    .from(schema.findings)
    .leftJoin(schema.sourceRegistry, eq(schema.findings.sourceId, schema.sourceRegistry.id))
    .leftJoin(schema.riskScores, eq(schema.riskScores.findingId, schema.findings.id))
    .where(eq(schema.findings.identityId, identityId));

  const ownFindings = db
    .select({ id: schema.findings.id })
    .from(schema.findings)
    .where(eq(schema.findings.identityId, identityId));

  // Latest verification per finding — only a `verified_removed` latest check counts.
  const verifs = await db
    .selectDistinctOn([schema.verifications.findingId], {
      findingId: schema.verifications.findingId,
      status: schema.verifications.status,
    })
    .from(schema.verifications)
    .where(inArray(schema.verifications.findingId, ownFindings))
    .orderBy(schema.verifications.findingId, desc(schema.verifications.checkedAt));
  const verified = new Set(verifs.filter((v) => v.status === 'verified_removed').map((v) => v.findingId));

  const open = await db
    .selectDistinct({ findingId: schema.actions.findingId })
    .from(schema.actions)
    .where(
      and(
        inArray(schema.actions.findingId, ownFindings),
        notInArray(schema.actions.actionStatus, CLOSED_ACTION_STATUSES),
      ),
    );
  const openSet = new Set(open.map((a) => a.findingId));

  // A finding has one risk row; dedupe defensively so a stray duplicate can't double-count.
  const seen = new Set<string>();
  const out: ExposureFindingRow[] = [];
  for (const r of rows) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    out.push({
      ...r,
      privacy: r.privacy ?? 0,
      security: r.security ?? 0,
      reputation: r.reputation ?? 0,
      employment: r.employment ?? 0,
      removalVerified: verified.has(r.id),
      hasOpenAction: openSet.has(r.id),
    });
  }
  return out;
}

// ── History ──────────────────────────────────────────────────────────────────

export async function latest(identityId: string) {
  const rows = await db
    .select()
    .from(schema.exposureScores)
    .where(eq(schema.exposureScores.identityId, identityId))
    .orderBy(desc(schema.exposureScores.computedAt))
    .limit(1);
  return rows[0] ?? null;
}

export interface ScoreRow {
  score: number;
  privacyComponent: number;
  securityComponent: number;
  reputationComponent: number;
}

export async function insert(identityId: string, row: ScoreRow, now: Date) {
  await db.insert(schema.exposureScores).values({ identityId, ...row, computedAt: now });
}

export async function update(id: string, row: ScoreRow, now: Date) {
  await db
    .update(schema.exposureScores)
    .set({ ...row, computedAt: now, updatedAt: now })
    .where(eq(schema.exposureScores.id, id));
}

/** Score rows from the trailing window, oldest first. */
export async function since(identityId: string, from: Date) {
  return db
    .select({ score: schema.exposureScores.score, computedAt: schema.exposureScores.computedAt })
    .from(schema.exposureScores)
    .where(and(eq(schema.exposureScores.identityId, identityId), gte(schema.exposureScores.computedAt, from)))
    .orderBy(schema.exposureScores.computedAt);
}

// ── Scan coverage ────────────────────────────────────────────────────────────

/**
 * Coverage of the latest COMPLETED full scan, derived only from what that scan recorded:
 * its query rows (one per broker, plus one or more per non-broker source type) matched
 * against the source registry. Null when no full scan has completed.
 */
export async function latestScanCoverage(identityId: string) {
  const jobs = await db
    .select({ id: schema.discoveryJobs.id, completedAt: schema.discoveryJobs.completedAt })
    .from(schema.discoveryJobs)
    .where(
      and(
        eq(schema.discoveryJobs.identityId, identityId),
        eq(schema.discoveryJobs.jobType, 'discovery'),
        eq(schema.discoveryJobs.status, 'completed'),
      ),
    )
    .orderBy(desc(schema.discoveryJobs.completedAt))
    .limit(1);
  const job = jobs[0];
  if (!job) return null;

  const [queries, sources] = await Promise.all([
    db
      .selectDistinct({
        queryText: schema.discoveryQueries.queryText,
        sourceType: schema.discoveryQueries.sourceType,
      })
      .from(schema.discoveryQueries)
      .where(eq(schema.discoveryQueries.jobId, job.id)),
    db
      .select({
        sourceName: schema.sourceRegistry.sourceName,
        sourceType: schema.sourceRegistry.sourceType,
      })
      .from(schema.sourceRegistry)
      // Directory-only brokers are never scanned, so they are not missing coverage.
      .where(or(ne(schema.sourceRegistry.sourceType, 'broker'), eq(schema.sourceRegistry.scanEnabled, true))),
  ]);

  const brokersQueried = new Set(
    queries.filter((q) => q.sourceType === 'broker').map((q) => q.queryText.replace(/^broker:/, '').toLowerCase()),
  );
  const typesQueried = new Set(queries.filter((q) => q.sourceType !== 'broker').map((q) => q.sourceType));
  const sourcesChecked = sources.filter((s) =>
    s.sourceType === 'broker' ? brokersQueried.has(s.sourceName.toLowerCase()) : typesQueried.has(s.sourceType),
  ).length;

  return {
    sourcesChecked,
    sourcesTotal: sources.length,
    lastScanAt: job.completedAt ? job.completedAt.toISOString() : null,
  };
}

/** Suppression transparency (§7.4): how many signals are currently suppressed. */
export async function activeSuppressionCount(identityId: string): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.suppressionRules)
    .where(and(eq(schema.suppressionRules.identityId, identityId), eq(schema.suppressionRules.active, true)));
  return Number(rows[0]?.n ?? 0);
}
