import { and, desc, eq, isNotNull, lte } from 'drizzle-orm';
import { db, schema } from '@twinid/db';

/** DB access for monitoring rules and alerts. One weekly rule per identity. */

/** Enabled rules whose next run is due — the scheduler's work list (audit F04). */
export async function listDueRules(now: Date) {
  return db
    .select({
      ruleId: schema.monitoringRules.id,
      identityId: schema.monitoringRules.identityId,
      userId: schema.identities.userId,
    })
    .from(schema.monitoringRules)
    .innerJoin(schema.identities, eq(schema.monitoringRules.identityId, schema.identities.id))
    .where(
      and(
        eq(schema.monitoringRules.enabled, true),
        isNotNull(schema.monitoringRules.nextRunAt),
        lte(schema.monitoringRules.nextRunAt, now),
      ),
    )
    .limit(500);
}

// ── Monitoring rules ────────────────────────────────────────────────────────

export async function getRule(identityId: string) {
  const rows = await db
    .select()
    .from(schema.monitoringRules)
    .where(eq(schema.monitoringRules.identityId, identityId))
    .limit(1);
  return rows[0] ?? null;
}

export async function createRule(identityId: string) {
  const rows = await db
    .insert(schema.monitoringRules)
    .values({
      identityId,
      ruleType: 'weekly_rescan',
      frequency: 'weekly',
      enabled: true,
    })
    .returning();
  return rows[0]!;
}

export async function updateRunTimes(ruleId: string, lastRunAt: Date, nextRunAt: Date) {
  const rows = await db
    .update(schema.monitoringRules)
    .set({ lastRunAt, nextRunAt, updatedAt: new Date() })
    .where(eq(schema.monitoringRules.id, ruleId))
    .returning();
  return rows[0]!;
}

// ── Alerts ──────────────────────────────────────────────────────────────────

export interface NewAlert {
  identityId: string;
  alertType: string;
  severity: string;
  title: string;
  message: string;
}

export async function insertAlert(a: NewAlert) {
  const rows = await db.insert(schema.alerts).values(a).returning();
  return rows[0]!;
}

export async function listAlertsByIdentity(identityId: string) {
  return db
    .select()
    .from(schema.alerts)
    .where(eq(schema.alerts.identityId, identityId))
    .orderBy(desc(schema.alerts.createdAt))
    .limit(100);
}

export async function getAlert(identityId: string, id: string) {
  const rows = await db
    .select()
    .from(schema.alerts)
    .where(and(eq(schema.alerts.id, id), eq(schema.alerts.identityId, identityId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function markAlertRead(id: string) {
  const now = new Date();
  const rows = await db
    .update(schema.alerts)
    .set({ readAt: now, updatedAt: now })
    .where(eq(schema.alerts.id, id))
    .returning();
  return rows[0]!;
}
