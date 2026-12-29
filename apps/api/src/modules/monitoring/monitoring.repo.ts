import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { computeNextRunAt, type RunOutcome } from './schedule.js';

/** DB access for monitoring rules and alerts. One weekly rule per identity. */

// ── Monitoring rules ────────────────────────────────────────────────────────

export async function getRule(identityId: string) {
  const rows = await db
    .select()
    .from(schema.monitoringRules)
    .where(eq(schema.monitoringRules.identityId, identityId))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Get-or-create the identity's weekly rule. A new rule is scheduled one interval out
 * (nextRunAt is never left NULL — the sweep only picks up rules with a due time).
 * Race-safe: the unique index on identity_id turns a concurrent create into a no-op.
 *
 * Dependency-free (db only) so discovery can call it after a scan without importing
 * the monitoring service (which imports discovery).
 */
export async function ensureRuleForIdentity(identityId: string, now: Date = new Date()) {
  const inserted = await db
    .insert(schema.monitoringRules)
    .values({
      identityId,
      ruleType: 'weekly_rescan',
      frequency: 'weekly',
      enabled: true,
      nextRunAt: computeNextRunAt(now, 'weekly'),
    })
    .onConflictDoNothing({ target: schema.monitoringRules.identityId })
    .returning();
  if (inserted[0]) return inserted[0];
  return (await getRule(identityId))!;
}

/**
 * Self-healing backfill, run at the top of every monitoring sweep: any identity with
 * a completed discovery scan but no rule gets one, due one week after its last scan.
 * This is what starts monitoring for a user who never opened the Monitoring page.
 */
export async function ensureRulesForScannedIdentities(): Promise<number> {
  const rows = await db.execute(sql`
    INSERT INTO monitoring_rules (identity_id, rule_type, frequency, enabled, next_run_at)
    SELECT j.identity_id, 'weekly_rescan', 'weekly', true,
           COALESCE(MAX(j.completed_at), now()) + interval '7 days'
    FROM discovery_jobs j
    WHERE j.job_type = 'discovery'
      AND j.status = 'completed'
      AND NOT EXISTS (SELECT 1 FROM monitoring_rules r WHERE r.identity_id = j.identity_id)
    GROUP BY j.identity_id
    ON CONFLICT (identity_id) DO NOTHING
    RETURNING id
  `);
  return rows.length;
}

export interface DueRule {
  ruleId: string;
  identityId: string;
  userId: string;
  /** The due time this claim consumed — part of the fan-out dedup key. */
  dueAt: Date;
}

/**
 * Atomically CLAIM up to `limit` due rules for ACTIVE accounts: lock them (SKIP LOCKED
 * so concurrent sweepers take disjoint sets) and push nextRunAt one interval out
 * before any scan runs. Claim-first is what makes the sweep livelock-free and safe
 * with several schedulers: whatever happens to the run, the rule is no longer due.
 * Suspended / deletion-pending accounts are skipped (their rules stay untouched).
 */
export async function claimDueRules(now: Date, limit: number): Promise<DueRule[]> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select({
        ruleId: schema.monitoringRules.id,
        identityId: schema.monitoringRules.identityId,
        userId: schema.identities.userId,
        frequency: schema.monitoringRules.frequency,
        dueAt: schema.monitoringRules.nextRunAt,
      })
      .from(schema.monitoringRules)
      .innerJoin(schema.identities, eq(schema.monitoringRules.identityId, schema.identities.id))
      .innerJoin(schema.users, eq(schema.identities.userId, schema.users.id))
      .where(
        and(
          eq(schema.monitoringRules.enabled, true),
          lte(schema.monitoringRules.nextRunAt, now),
          eq(schema.users.accountStatus, 'active'),
          isNull(schema.users.deletedAt),
        ),
      )
      .orderBy(asc(schema.monitoringRules.nextRunAt))
      .limit(limit)
      .for('update', { of: schema.monitoringRules, skipLocked: true });

    for (const rule of due) {
      await tx
        .update(schema.monitoringRules)
        .set({ nextRunAt: computeNextRunAt(now, rule.frequency), updatedAt: now })
        .where(eq(schema.monitoringRules.id, rule.ruleId));
    }
    return due.map((r) => ({
      ruleId: r.ruleId,
      identityId: r.identityId,
      userId: r.userId,
      dueAt: r.dueAt ?? now,
    }));
  });
}

/**
 * Undo a claim whose fan-out enqueue failed (e.g. Redis down): make the rule due
 * again at its original time so the next sweep retries, instead of losing a week.
 */
export async function releaseClaim(ruleId: string, dueAt: Date): Promise<void> {
  await db
    .update(schema.monitoringRules)
    .set({ nextRunAt: dueAt, updatedAt: new Date() })
    .where(eq(schema.monitoringRules.id, ruleId));
}

/** Rule + owner + account status, for a scheduled per-rule run. */
export async function getRuleOwner(ruleId: string) {
  const rows = await db
    .select({
      ruleId: schema.monitoringRules.id,
      enabled: schema.monitoringRules.enabled,
      userId: schema.identities.userId,
      accountStatus: schema.users.accountStatus,
      deletedAt: schema.users.deletedAt,
    })
    .from(schema.monitoringRules)
    .innerJoin(schema.identities, eq(schema.monitoringRules.identityId, schema.identities.id))
    .innerJoin(schema.users, eq(schema.identities.userId, schema.users.id))
    .where(eq(schema.monitoringRules.id, ruleId))
    .limit(1);
  return rows[0] ?? null;
}

/** Persist a run's outcome (success or failure) — see schedule.runOutcome. */
export async function recordRunOutcome(ruleId: string, outcome: RunOutcome) {
  const rows = await db
    .update(schema.monitoringRules)
    .set({
      lastRunAt: outcome.lastRunAt,
      nextRunAt: outcome.nextRunAt,
      lastError: outcome.lastError,
      consecutiveFailures: outcome.consecutiveFailures,
      updatedAt: new Date(),
    })
    .where(eq(schema.monitoringRules.id, ruleId))
    .returning();
  return rows[0] ?? null;
}

/** The account email + status for a user (alert-email recipient). */
export async function getUserContact(userId: string) {
  const rows = await db
    .select({
      email: schema.users.email,
      accountStatus: schema.users.accountStatus,
      deletedAt: schema.users.deletedAt,
    })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  return rows[0] ?? null;
}

// ── Re-listing detector ─────────────────────────────────────────────────────

export interface RelistCandidate {
  findingId: string;
  identityId: string;
  userId: string;
  title: string | null;
  sourceUrl: string;
}

/**
 * Atomically CLAIM up to `limit` findings recorded as removed whose last check
 * (findings.last_checked_at, falling back to updated_at = when they were marked
 * removed) is at or before `cutoff`, for ACTIVE accounts. The claim stamps
 * last_checked_at = now up front, so a check that throws is not retried until the
 * next interval and concurrent sweepers never re-verify the same finding.
 */
export async function claimRelistCandidates(
  now: Date,
  cutoff: Date,
  limit: number,
): Promise<RelistCandidate[]> {
  const lastChecked = sql`COALESCE(${schema.findings.lastCheckedAt}, ${schema.findings.updatedAt})`;
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({
        findingId: schema.findings.id,
        identityId: schema.findings.identityId,
        userId: schema.identities.userId,
        title: schema.findings.title,
        sourceUrl: schema.findings.sourceUrl,
      })
      .from(schema.findings)
      .innerJoin(schema.identities, eq(schema.findings.identityId, schema.identities.id))
      .innerJoin(schema.users, eq(schema.identities.userId, schema.users.id))
      .where(
        and(
          eq(schema.findings.findingStatus, 'removed'),
          sql`${lastChecked} <= ${cutoff.toISOString()}::timestamptz`,
          eq(schema.users.accountStatus, 'active'),
          isNull(schema.users.deletedAt),
        ),
      )
      .orderBy(sql`${lastChecked} ASC`)
      .limit(limit)
      .for('update', { of: schema.findings, skipLocked: true });

    if (rows.length > 0) {
      await tx
        .update(schema.findings)
        .set({ lastCheckedAt: now })
        .where(inArray(schema.findings.id, rows.map((r) => r.findingId)));
    }
    return rows;
  });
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

/** Alerts raised for an identity at or after `since` — everything one run produced. */
export async function listAlertsSince(identityId: string, since: Date) {
  return db
    .select({ title: schema.alerts.title, message: schema.alerts.message })
    .from(schema.alerts)
    .where(and(eq(schema.alerts.identityId, identityId), gte(schema.alerts.createdAt, since)))
    .orderBy(asc(schema.alerts.createdAt))
    .limit(20);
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
