import { and, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { HIGH_RISK_THRESHOLD } from '@twinid/shared';
import type { RiskResult } from './risk.js';

/** DB access for discovery, findings, suppression, sources, and exposure history. */

// ── Sources ───────────────────────────────────────────────────────────────────

export async function sourceIdByType(sourceType: string): Promise<string | null> {
  const rows = await db
    .select({ id: schema.sourceRegistry.id })
    .from(schema.sourceRegistry)
    .where(eq(schema.sourceRegistry.sourceType, sourceType))
    .limit(1);
  return rows[0]?.id ?? null;
}

export async function listBrokers() {
  // Skip brokers the health check has marked 'down' — §7.1 step 3 selects only
  // healthy sources (audit F38). Degraded sources still run (best-effort).
  return db
    .select()
    .from(schema.sourceRegistry)
    .where(
      and(
        eq(schema.sourceRegistry.sourceType, 'broker'),
        ne(schema.sourceRegistry.healthStatus, 'down'),
      ),
    );
}

/** All sources with a base URL, for the periodic health check. */
export async function listCheckableSources() {
  return db.select().from(schema.sourceRegistry);
}

export async function updateSourceHealth(
  id: string,
  healthStatus: string,
  successRate: number,
): Promise<void> {
  await db
    .update(schema.sourceRegistry)
    .set({
      healthStatus,
      successRate,
      lastHealthCheckAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(schema.sourceRegistry.id, id));
}

export async function sourceById(id: string | null) {
  if (!id) return null;
  const rows = await db
    .select()
    .from(schema.sourceRegistry)
    .where(eq(schema.sourceRegistry.id, id))
    .limit(1);
  return rows[0] ?? null;
}

// ── Jobs + queries ─────────────────────────────────────────────────────────────

export async function createJob(identityId: string, jobType: string, createdBy: string) {
  const rows = await db
    .insert(schema.discoveryJobs)
    .values({ identityId, jobType, status: 'running', startedAt: new Date(), createdBy })
    .returning();
  return rows[0]!;
}

export async function completeJob(jobId: string, status: 'completed' | 'failed', error?: string) {
  await db
    .update(schema.discoveryJobs)
    .set({ status, completedAt: new Date(), errorMessage: error ?? null, updatedAt: new Date() })
    .where(eq(schema.discoveryJobs.id, jobId));
}

export async function listJobs(identityId: string) {
  return db
    .select()
    .from(schema.discoveryJobs)
    .where(eq(schema.discoveryJobs.identityId, identityId))
    .orderBy(desc(schema.discoveryJobs.createdAt))
    .limit(20);
}

/** Store a lookup's serialized result and mark it completed. */
export async function setJobResult(jobId: string, resultJson: string) {
  await db
    .update(schema.discoveryJobs)
    .set({ status: 'completed', resultJson, completedAt: new Date(), updatedAt: new Date() })
    .where(eq(schema.discoveryJobs.id, jobId));
}

/** Current status of a job — used for cooperative cancellation checks mid-scan. */
export async function jobStatus(jobId: string): Promise<string | null> {
  const rows = await db
    .select({ status: schema.discoveryJobs.status })
    .from(schema.discoveryJobs)
    .where(eq(schema.discoveryJobs.id, jobId))
    .limit(1);
  return rows[0]?.status ?? null;
}

/** Own-identity fetch of a lookup job for polling its status/result. */
export async function getLookupJob(identityId: string, jobId: string) {
  const rows = await db
    .select({
      id: schema.discoveryJobs.id,
      jobType: schema.discoveryJobs.jobType,
      status: schema.discoveryJobs.status,
      resultJson: schema.discoveryJobs.resultJson,
      errorMessage: schema.discoveryJobs.errorMessage,
    })
    .from(schema.discoveryJobs)
    .where(and(eq(schema.discoveryJobs.id, jobId), eq(schema.discoveryJobs.identityId, identityId)))
    .limit(1);
  return rows[0] ?? null;
}

/** Cooperatively cancel a running/queued lookup the user owns. Returns true if flipped. */
export async function cancelJob(identityId: string, jobId: string): Promise<boolean> {
  const updated = await db
    .update(schema.discoveryJobs)
    .set({ status: 'cancelled', completedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(schema.discoveryJobs.id, jobId),
        eq(schema.discoveryJobs.identityId, identityId),
        inArray(schema.discoveryJobs.status, ['queued', 'running']),
      ),
    )
    .returning({ id: schema.discoveryJobs.id });
  return updated.length > 0;
}

export async function createQuery(jobId: string, queryText: string, sourceType: string) {
  const rows = await db
    .insert(schema.discoveryQueries)
    .values({ jobId, queryText, sourceType, status: 'completed' })
    .returning();
  return rows[0]!;
}

export async function setQueryResults(queryId: string, count: number) {
  await db
    .update(schema.discoveryQueries)
    .set({ resultsCount: count, updatedAt: new Date() })
    .where(eq(schema.discoveryQueries.id, queryId));
}

// ── Findings ────────────────────────────────────────────────────────────────────

export async function findingExists(identityId: string, contentHash: string): Promise<boolean> {
  const rows = await db
    .select({ id: schema.findings.id })
    .from(schema.findings)
    .where(and(eq(schema.findings.identityId, identityId), eq(schema.findings.contentHash, contentHash)))
    .limit(1);
  return rows.length > 0;
}

export interface NewFinding {
  identityId: string;
  sourceId: string | null;
  queryId: string;
  sourceUrl: string;
  title: string | null;
  snippet: string | null;
  contentType: string | null;
  confidenceScore: number;
  riskScore: number;
  contentHash: string;
  entities: Array<{ entityType: string; entityValue: string; confidence: number }>;
  risk: RiskResult;
}

/** Returns the inserted finding, or null if a concurrent scan already had it. */
export async function insertFinding(f: NewFinding) {
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(schema.findings)
      .values({
        identityId: f.identityId,
        sourceId: f.sourceId,
        queryId: f.queryId,
        sourceUrl: f.sourceUrl,
        title: f.title,
        snippet: f.snippet,
        contentType: f.contentType,
        confidenceScore: f.confidenceScore,
        riskScore: f.riskScore,
        contentHash: f.contentHash,
      })
      // Race-safe against the (identity_id, content_hash) unique index (audit F14):
      // a concurrent scan that inserted first wins; we skip and report no new row.
      .onConflictDoNothing({
        target: [schema.findings.identityId, schema.findings.contentHash],
      })
      .returning();
    const finding = inserted[0];
    if (!finding) return null;
    if (f.entities.length > 0) {
      await tx
        .insert(schema.findingEntities)
        .values(f.entities.map((e) => ({ findingId: finding.id, ...e })));
    }
    await tx.insert(schema.riskScores).values({
      findingId: finding.id,
      privacyRisk: f.risk.privacy,
      securityRisk: f.risk.security,
      reputationRisk: f.risk.reputation,
      employmentRisk: f.risk.employment,
      familyRisk: f.risk.family,
      executiveRisk: f.risk.executive,
      overallRisk: f.risk.overall,
      explanation: f.risk.explanation,
    });
    return finding;
  });
}

export interface FindingFilter {
  ownership?: string;
  status?: string;
  minConfidence?: number;
  maxConfidence?: number;
  minRisk?: number;
  maxRisk?: number;
  sourceType?: string;
  limit?: number;
  offset?: number;
}

export async function listFindings(identityId: string, filter: FindingFilter = {}) {
  const conds = [eq(schema.findings.identityId, identityId)];
  if (filter.ownership) conds.push(eq(schema.findings.ownershipStatus, filter.ownership as never));
  if (filter.status) conds.push(eq(schema.findings.findingStatus, filter.status as never));
  if (filter.minConfidence !== undefined)
    conds.push(gte(schema.findings.confidenceScore, filter.minConfidence));
  if (filter.maxConfidence !== undefined)
    conds.push(lte(schema.findings.confidenceScore, filter.maxConfidence));
  if (filter.minRisk !== undefined) conds.push(gte(schema.findings.riskScore, filter.minRisk));
  if (filter.maxRisk !== undefined) conds.push(lte(schema.findings.riskScore, filter.maxRisk));
  // Push sourceType into the SQL WHERE — findings.contentType mirrors the source's
  // type. Filtering in JS after LIMIT dropped matching rows ranked below the cap
  // and there was no pagination at all (audit F37).
  if (filter.sourceType) conds.push(eq(schema.findings.contentType, filter.sourceType));

  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 200);
  const offset = Math.max(filter.offset ?? 0, 0);

  const rows = await db
    .select({
      finding: schema.findings,
      sourceType: schema.sourceRegistry.sourceType,
      sourceName: schema.sourceRegistry.sourceName,
      explanation: schema.riskScores.explanation,
    })
    .from(schema.findings)
    .leftJoin(schema.sourceRegistry, eq(schema.findings.sourceId, schema.sourceRegistry.id))
    .leftJoin(schema.riskScores, eq(schema.riskScores.findingId, schema.findings.id))
    .where(and(...conds))
    .orderBy(desc(schema.findings.riskScore), desc(schema.findings.confidenceScore))
    .limit(limit)
    .offset(offset);

  const filtered = rows;

  // Attach matched-signal entities for explanations.
  const ids = filtered.map((r) => r.finding.id);
  const entities = ids.length
    ? await db
        .select()
        .from(schema.findingEntities)
        .where(inArray(schema.findingEntities.findingId, ids))
    : [];
  const byFinding = new Map<string, typeof entities>();
  for (const e of entities) {
    const list = byFinding.get(e.findingId) ?? [];
    list.push(e);
    byFinding.set(e.findingId, list);
  }

  return filtered.map((r) => ({
    ...r.finding,
    sourceType: r.sourceType,
    sourceName: r.sourceName,
    riskExplanation: r.explanation,
    entities: byFinding.get(r.finding.id) ?? [],
  }));
}

export async function getFinding(identityId: string, id: string) {
  const rows = await db
    .select()
    .from(schema.findings)
    .where(and(eq(schema.findings.id, id), eq(schema.findings.identityId, identityId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function updateOwnership(id: string, ownership: string) {
  await db
    .update(schema.findings)
    .set({ ownershipStatus: ownership as never, updatedAt: new Date() })
    .where(eq(schema.findings.id, id));
}

export async function updateStatus(id: string, status: string) {
  await db
    .update(schema.findings)
    .set({ findingStatus: status as never, updatedAt: new Date() })
    .where(eq(schema.findings.id, id));
}

/** Findings that share any of the given entity values (the identity-graph adjacency). */
export async function relatedByEntities(
  identityId: string,
  values: string[],
  excludeFindingId: string,
) {
  if (values.length === 0) return [];
  return db
    .select({
      findingId: schema.findingEntities.findingId,
      entityType: schema.findingEntities.entityType,
      entityValue: schema.findingEntities.entityValue,
      title: schema.findings.title,
      riskScore: schema.findings.riskScore,
      sourceType: schema.findings.contentType,
    })
    .from(schema.findingEntities)
    .innerJoin(schema.findings, eq(schema.findingEntities.findingId, schema.findings.id))
    .where(
      and(
        eq(schema.findings.identityId, identityId),
        inArray(schema.findingEntities.entityValue, values),
        ne(schema.findingEntities.findingId, excludeFindingId),
      ),
    );
}

export async function entitiesFor(findingId: string) {
  return db
    .select()
    .from(schema.findingEntities)
    .where(eq(schema.findingEntities.findingId, findingId));
}

/** Findings that carry a specific matched entity (e.g. every source listing a phone). */
export async function findingsWithEntity(identityId: string, entityType: string, entityValue: string) {
  const rows = await db
    .select({
      findingId: schema.findings.id,
      sourceName: schema.sourceRegistry.sourceName,
      sourceType: schema.findings.contentType,
      url: schema.findings.sourceUrl,
      confidenceScore: schema.findings.confidenceScore,
      riskScore: schema.findings.riskScore,
      snippet: schema.findings.snippet,
      status: schema.findings.findingStatus,
      optOutUrl: schema.sourceRegistry.optOutUrl,
    })
    .from(schema.findings)
    .innerJoin(schema.findingEntities, eq(schema.findingEntities.findingId, schema.findings.id))
    .leftJoin(schema.sourceRegistry, eq(schema.findings.sourceId, schema.sourceRegistry.id))
    .where(
      and(
        eq(schema.findings.identityId, identityId),
        eq(schema.findingEntities.entityType, entityType),
        eq(schema.findingEntities.entityValue, entityValue),
      ),
    )
    .orderBy(desc(schema.findings.riskScore));
  // A finding carries the entity once, but dedup defensively.
  const seen = new Set<string>();
  return rows.filter((r) => (seen.has(r.findingId) ? false : (seen.add(r.findingId), true)));
}

// ── Suppression (§7.4) ────────────────────────────────────────────────────────

export async function activeSuppressions(identityId: string) {
  return db
    .select()
    .from(schema.suppressionRules)
    .where(and(eq(schema.suppressionRules.identityId, identityId), eq(schema.suppressionRules.active, true)));
}

const SUPPRESSION_THRESHOLD = 3;

/**
 * Record Not-Mine feedback for a signal and (de)activate suppression (§7.4). The
 * count is the number of DISTINCT findings the user marked not_mine that carry this
 * exact signal — recomputed from the findings, not an incrementing counter that one
 * finding toggled 3× could arm (and could never disarm). Flipping a finding back to
 * mine lowers the count and can deactivate the rule (audit F36).
 */
export async function recordNotMine(
  identityId: string,
  signalType: string,
  signalValue: string,
): Promise<void> {
  const counted = await db
    .select({ cnt: sql<number>`count(distinct ${schema.findings.id})::int` })
    .from(schema.findings)
    .innerJoin(schema.findingEntities, eq(schema.findingEntities.findingId, schema.findings.id))
    .where(
      and(
        eq(schema.findings.identityId, identityId),
        eq(schema.findings.ownershipStatus, 'not_mine'),
        eq(schema.findingEntities.entityType, signalType),
        eq(schema.findingEntities.entityValue, signalValue),
      ),
    );
  const count = Number(counted[0]?.cnt ?? 0);
  const active = count >= SUPPRESSION_THRESHOLD;

  const existing = await db
    .select()
    .from(schema.suppressionRules)
    .where(
      and(
        eq(schema.suppressionRules.identityId, identityId),
        eq(schema.suppressionRules.signalType, signalType),
        eq(schema.suppressionRules.signalValue, signalValue),
      ),
    )
    .limit(1);
  if (existing[0]) {
    await db
      .update(schema.suppressionRules)
      .set({ notMineCount: count, active, updatedAt: new Date() })
      .where(eq(schema.suppressionRules.id, existing[0].id));
  } else {
    await db.insert(schema.suppressionRules).values({
      identityId,
      signalType,
      signalValue,
      notMineCount: count,
      active,
    });
  }
}

// ── Exposure history ─────────────────────────────────────────────────────────

export async function insertExposure(input: {
  identityId: string;
  score: number;
  privacyComponent: number;
  securityComponent: number;
  reputationComponent: number;
}) {
  await db.insert(schema.exposureScores).values(input);
}

export async function latestExposure(identityId: string) {
  const rows = await db
    .select()
    .from(schema.exposureScores)
    .where(eq(schema.exposureScores.identityId, identityId))
    .orderBy(desc(schema.exposureScores.computedAt))
    .limit(1);
  return rows[0] ?? null;
}

export async function exposureHistory(identityId: string) {
  // Newest 60, oldest-first for charting. Ordering ascending + limit returned the
  // OLDEST 60 rows, freezing the trend once history passed 60 entries (audit F15).
  const rows = await db
    .select()
    .from(schema.exposureScores)
    .where(eq(schema.exposureScores.identityId, identityId))
    .orderBy(desc(schema.exposureScores.computedAt))
    .limit(60);
  return rows.reverse();
}

/** Aggregates for the exposure computation + dashboard summary. */
export async function findingStats(identityId: string) {
  const rows = await db
    .select({
      total: sql<number>`count(*)::int`,
      highRiskConfirmed: sql<number>`count(*) filter (where ${schema.findings.riskScore} >= ${HIGH_RISK_THRESHOLD} and ${schema.findings.ownershipStatus} = 'mine')::int`,
      unresolved: sql<number>`count(*) filter (where ${schema.findings.findingStatus} in ('new','monitoring','action_pending','action_in_progress'))::int`,
      removed: sql<number>`count(*) filter (where ${schema.findings.findingStatus} = 'removed')::int`,
      avgRisk: sql<number>`coalesce(avg(${schema.findings.riskScore}) filter (where ${schema.findings.ownershipStatus} <> 'not_mine'), 0)::int`,
    })
    .from(schema.findings)
    .where(eq(schema.findings.identityId, identityId));
  return rows[0]!;
}
