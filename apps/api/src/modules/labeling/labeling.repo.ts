import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import type { LabelFindingInput } from './labeling.schemas.js';

/**
 * DB access for the internal labeling tool + eval harness (§9).
 * Reads findings/finding_entities; writes finding_labels.
 */

// High-confidence band threshold for precision@high (§9).
const HIGH_CONFIDENCE = 80;

/** Findings with no finding_labels row yet, newest first. */
export async function unlabeledFindings(limit: number) {
  return db
    .select({
      id: schema.findings.id,
      title: schema.findings.title,
      sourceUrl: schema.findings.sourceUrl,
      confidenceScore: schema.findings.confidenceScore,
      riskScore: schema.findings.riskScore,
      ownershipStatus: schema.findings.ownershipStatus,
      discoveredAt: schema.findings.discoveredAt,
    })
    .from(schema.findings)
    .leftJoin(schema.findingLabels, eq(schema.findingLabels.findingId, schema.findings.id))
    .where(isNull(schema.findingLabels.id))
    .orderBy(desc(schema.findings.discoveredAt))
    .limit(limit);
}

/** Matched signals for a set of findings, grouped by caller. */
export async function entitiesForFindings(findingIds: string[]) {
  if (findingIds.length === 0) return [];
  return db
    .select({
      findingId: schema.findingEntities.findingId,
      entityType: schema.findingEntities.entityType,
      entityValue: schema.findingEntities.entityValue,
      confidence: schema.findingEntities.confidence,
    })
    .from(schema.findingEntities)
    .where(inArray(schema.findingEntities.findingId, findingIds));
}

export async function findingExists(findingId: string): Promise<boolean> {
  const rows = await db
    .select({ id: schema.findings.id })
    .from(schema.findings)
    .where(eq(schema.findings.id, findingId))
    .limit(1);
  return rows.length > 0;
}

export async function insertLabel(
  findingId: string,
  labeledBy: string,
  input: LabelFindingInput,
) {
  const rows = await db
    .insert(schema.findingLabels)
    .values({
      findingId,
      labeledBy,
      label: input.label,
      failureMode: input.failureMode ?? null,
      inBenchmarkSet: input.inBenchmarkSet ?? null,
    })
    .returning();
  return rows[0]!;
}

export interface LabelCounts {
  total: number;
  truePositive: number;
  falsePositive: number;
  ambiguous: number;
}

/** Counts per label across ALL labeled findings. */
export async function labelCounts(): Promise<LabelCounts> {
  const rows = await db
    .select({
      total: sql<number>`count(*)::int`,
      truePositive: sql<number>`count(*) filter (where ${schema.findingLabels.label} = 'true_positive')::int`,
      falsePositive: sql<number>`count(*) filter (where ${schema.findingLabels.label} = 'false_positive')::int`,
      ambiguous: sql<number>`count(*) filter (where ${schema.findingLabels.label} = 'ambiguous')::int`,
    })
    .from(schema.findingLabels);
  return rows[0]!;
}

/** TP/FP counts among labeled findings whose confidence is in the HIGH band (§9). */
export async function highConfidenceLabelCounts(): Promise<{
  truePositive: number;
  falsePositive: number;
}> {
  const rows = await db
    .select({
      truePositive: sql<number>`count(*) filter (where ${schema.findingLabels.label} = 'true_positive')::int`,
      falsePositive: sql<number>`count(*) filter (where ${schema.findingLabels.label} = 'false_positive')::int`,
    })
    .from(schema.findingLabels)
    .innerJoin(schema.findings, eq(schema.findingLabels.findingId, schema.findings.id))
    .where(
      and(
        gte(schema.findings.confidenceScore, HIGH_CONFIDENCE),
        inArray(schema.findingLabels.label, ['true_positive', 'false_positive']),
      ),
    );
  return rows[0]!;
}
