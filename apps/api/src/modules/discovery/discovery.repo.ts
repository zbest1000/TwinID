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
  return db
    .select()
    .from(schema.sourceRegistry)
    .where(eq(schema.sourceRegistry.sourceType, 'broker'));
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
      .returning();
    const finding = inserted[0]!;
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
    .limit(200);

  const filtered = filter.sourceType
    ? rows.filter((r) => r.sourceType === filter.sourceType)
    : rows;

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

// ── Suppression (§7.4) ────────────────────────────────────────────────────────

export async function activeSuppressions(identityId: string) {
  return db
    .select()
    .from(schema.suppressionRules)
    .where(and(eq(schema.suppressionRules.identityId, identityId), eq(schema.suppressionRules.active, true)));
}

const SUPPRESSION_THRESHOLD = 3;

/** Record Not-Mine feedback for a signal; activate suppression at the threshold. */
export async function recordNotMine(
  identityId: string,
  signalType: string,
  signalValue: string,
): Promise<void> {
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
    const count = existing[0].notMineCount + 1;
    await db
      .update(schema.suppressionRules)
      .set({ notMineCount: count, active: count >= SUPPRESSION_THRESHOLD, updatedAt: new Date() })
      .where(eq(schema.suppressionRules.id, existing[0].id));
  } else {
    await db.insert(schema.suppressionRules).values({
      identityId,
      signalType,
      signalValue,
      notMineCount: 1,
      active: 1 >= SUPPRESSION_THRESHOLD,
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
  return db
    .select()
    .from(schema.exposureScores)
    .where(eq(schema.exposureScores.identityId, identityId))
    .orderBy(schema.exposureScores.computedAt)
    .limit(60);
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
