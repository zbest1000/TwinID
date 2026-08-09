import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';

/**
 * DB access for the weekly digest report (§ monitoring/reporting). Read-only
 * aggregates over findings, actions, and exposure history — nothing here mutates.
 */

/** Count of findings discovered for this identity since `since`. */
export async function countNewFindings(identityId: string, since: Date): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.findings)
    .where(
      and(eq(schema.findings.identityId, identityId), gte(schema.findings.discoveredAt, since)),
    );
  return rows[0]?.n ?? 0;
}

/** Up to `limit` confirmed-yours findings, highest risk first. */
export async function topRisks(identityId: string, limit: number) {
  return db
    .select({
      id: schema.findings.id,
      title: schema.findings.title,
      riskScore: schema.findings.riskScore,
      sourceUrl: schema.findings.sourceUrl,
    })
    .from(schema.findings)
    .where(
      and(
        eq(schema.findings.identityId, identityId),
        eq(schema.findings.ownershipStatus, 'mine'),
      ),
    )
    .orderBy(desc(schema.findings.riskScore))
    .limit(limit);
}

/**
 * Count actions completed for this identity. `actions` joins to `findings` for the
 * identity scope; `actionStatus` is free-text so we compare against the literal.
 */
export async function countActionsCompleted(identityId: string): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.actions)
    .innerJoin(schema.findings, eq(schema.actions.findingId, schema.findings.id))
    .where(
      and(
        eq(schema.findings.identityId, identityId),
        eq(schema.actions.actionStatus, 'completed'),
      ),
    );
  return rows[0]?.n ?? 0;
}

/** Latest exposure score row, or null if no scan has computed one yet. */
export async function latestExposure(identityId: string) {
  const rows = await db
    .select({ score: schema.exposureScores.score, computedAt: schema.exposureScores.computedAt })
    .from(schema.exposureScores)
    .where(eq(schema.exposureScores.identityId, identityId))
    .orderBy(desc(schema.exposureScores.computedAt))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * The exposure score as it stood ~`days` days ago: the most recent row at or before
 * the cutoff. Falls back to the earliest row when nothing predates the cutoff.
 */
export async function exposureAround(identityId: string, days: number) {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const atOrBefore = await db
    .select({ score: schema.exposureScores.score, computedAt: schema.exposureScores.computedAt })
    .from(schema.exposureScores)
    .where(
      and(
        eq(schema.exposureScores.identityId, identityId),
        lte(schema.exposureScores.computedAt, cutoff),
      ),
    )
    .orderBy(desc(schema.exposureScores.computedAt))
    .limit(1);
  if (atOrBefore[0]) return atOrBefore[0];

  const earliest = await db
    .select({ score: schema.exposureScores.score, computedAt: schema.exposureScores.computedAt })
    .from(schema.exposureScores)
    .where(eq(schema.exposureScores.identityId, identityId))
    .orderBy(schema.exposureScores.computedAt)
    .limit(1);
  return earliest[0] ?? null;
}

/** The account email for this user (the digest recipient). */
export async function userEmail(userId: string): Promise<string | null> {
  const rows = await db
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  return rows[0]?.email ?? null;
}
