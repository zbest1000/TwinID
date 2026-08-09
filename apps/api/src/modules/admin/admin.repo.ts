import { desc, eq, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';

/**
 * DB access for the admin module (§17). All reads here span every user, so this
 * module is only reachable behind requireRole(req, 'admin'). The metrics queries
 * return anonymized counts only — never personal content.
 */

// ── Jobs (across all users) ─────────────────────────────────────────────────────

export async function listJobs() {
  return db
    .select()
    .from(schema.discoveryJobs)
    .orderBy(desc(schema.discoveryJobs.createdAt))
    .limit(50);
}

// ── Source registry ──────────────────────────────────────────────────────────────

export async function listSources() {
  return db.select().from(schema.sourceRegistry).orderBy(schema.sourceRegistry.sourceName);
}

export async function getSource(id: string) {
  const rows = await db
    .select()
    .from(schema.sourceRegistry)
    .where(eq(schema.sourceRegistry.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export interface SourcePatch {
  healthStatus?: string;
  recheckIntervalDays?: number;
}

export async function updateSource(id: string, patch: SourcePatch) {
  const set: Partial<typeof schema.sourceRegistry.$inferInsert> = { updatedAt: new Date() };
  if (patch.healthStatus !== undefined) set.healthStatus = patch.healthStatus;
  if (patch.recheckIntervalDays !== undefined) set.recheckIntervalDays = patch.recheckIntervalDays;
  const rows = await db
    .update(schema.sourceRegistry)
    .set(set)
    .where(eq(schema.sourceRegistry.id, id))
    .returning();
  return rows[0] ?? null;
}

// ── Escalations ──────────────────────────────────────────────────────────────────

export async function listEscalations() {
  return db
    .select()
    .from(schema.findings)
    .where(eq(schema.findings.findingStatus, 'escalated'))
    .orderBy(desc(schema.findings.discoveredAt))
    .limit(50);
}

// ── Anonymized metrics ─────────────────────────────────────────────────────────

export async function userCount(): Promise<number> {
  const rows = await db.select({ c: sql<number>`count(*)::int` }).from(schema.users);
  return rows[0]?.c ?? 0;
}

export async function identityCount(): Promise<number> {
  const rows = await db.select({ c: sql<number>`count(*)::int` }).from(schema.identities);
  return rows[0]?.c ?? 0;
}

export async function findingCount(): Promise<number> {
  const rows = await db.select({ c: sql<number>`count(*)::int` }).from(schema.findings);
  return rows[0]?.c ?? 0;
}

export async function jobCount(): Promise<number> {
  const rows = await db.select({ c: sql<number>`count(*)::int` }).from(schema.discoveryJobs);
  return rows[0]?.c ?? 0;
}

/** Funnel: counts of analytics events grouped by event name (anonymized aggregate). */
export async function funnelCounts(): Promise<Array<{ eventName: string; count: number }>> {
  const rows = await db
    .select({
      eventName: schema.analyticsEvents.eventName,
      count: sql<number>`count(*)::int`,
    })
    .from(schema.analyticsEvents)
    .groupBy(schema.analyticsEvents.eventName)
    .orderBy(desc(sql`count(*)`));
  return rows.map((r) => ({ eventName: r.eventName, count: r.count }));
}

// ── Break-glass notification (insert an alert for the target user's identity) ──────

/**
 * Resolve the target user's identity and insert an alert so they are notified the
 * account was accessed by a support agent (§12 break-glass transparency). Returns
 * false if the target has no identity profile (nothing to attach the alert to).
 */
export async function notifyTargetOfAccess(
  targetUserId: string,
  title: string,
  message: string,
): Promise<boolean> {
  const identityRows = await db
    .select({ id: schema.identities.id })
    .from(schema.identities)
    .where(eq(schema.identities.userId, targetUserId))
    .limit(1);
  const identityId = identityRows[0]?.id;
  if (!identityId) return false;
  await db.insert(schema.alerts).values({
    identityId,
    alertType: 'admin_access',
    severity: 'info',
    title,
    message,
  });
  return true;
}
