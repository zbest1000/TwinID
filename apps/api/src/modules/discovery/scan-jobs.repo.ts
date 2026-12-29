import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { ACTIVE_JOB_STATUSES, decideScanStart, type ScanStartDecision } from './scan-jobs.js';

/**
 * DB access for the discovery-job lifecycle: the per-identity scan lock, progress
 * heartbeats, cancel-safe completion, the stale-job reaper, and the dedup /
 * reappearance lookups a scan needs. Kept apart from discovery.repo.ts (findings).
 */

const ACTIVE = [...ACTIVE_JOB_STATUSES];
const DAY_MS = 24 * 60 * 60 * 1000;
/** Namespace for the per-identity advisory lock (second key is hashtext(identityId)). */
const SCAN_LOCK_NS = 4_201_976;

export const STALE_JOB_ERROR = 'Scan stopped responding and was closed. You can start a new one.';

export type BeginScanResult =
  | { kind: 'started'; jobId: string }
  | Exclude<ScanStartDecision, { kind: 'start' }>;

/**
 * Atomically decide whether a scan may start for this identity and, if so, create its
 * job row. The advisory lock serialises concurrent starts for the same identity so two
 * simultaneous requests cannot both pass the "nothing running" check. Orphaned jobs
 * found along the way are failed here, so the lock self-heals even if the startup
 * reaper never ran.
 */
export async function beginScanJob(input: {
  identityId: string;
  triggeredBy: 'user' | 'monitoring';
  initialStatus: 'queued' | 'running';
  dailyCap: number;
  staleAfterMs: number;
}): Promise<BeginScanResult> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${SCAN_LOCK_NS}, hashtext(${input.identityId}))`);
    const now = new Date();

    const active = await tx
      .select({
        id: schema.discoveryJobs.id,
        status: schema.discoveryJobs.status,
        updatedAt: schema.discoveryJobs.updatedAt,
      })
      .from(schema.discoveryJobs)
      .where(
        and(
          eq(schema.discoveryJobs.identityId, input.identityId),
          eq(schema.discoveryJobs.jobType, 'discovery'),
          inArray(schema.discoveryJobs.status, ACTIVE),
        ),
      );

    const counted = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.discoveryJobs)
      .where(
        and(
          eq(schema.discoveryJobs.identityId, input.identityId),
          eq(schema.discoveryJobs.jobType, 'discovery'),
          eq(schema.discoveryJobs.createdBy, 'user'),
          gte(schema.discoveryJobs.createdAt, new Date(now.getTime() - DAY_MS)),
        ),
      );

    const decision = decideScanStart({
      // updatedAt is the heartbeat: a live scan touches it on every progress write.
      activeJobs: active.map((j) => ({ id: j.id, status: j.status, since: j.updatedAt })),
      scansInWindow: Number(counted[0]?.n ?? 0),
      dailyCap: input.dailyCap,
      triggeredBy: input.triggeredBy,
      now,
      staleAfterMs: input.staleAfterMs,
    });

    if (decision.staleJobIds.length > 0) {
      await tx
        .update(schema.discoveryJobs)
        .set({ status: 'failed', errorMessage: STALE_JOB_ERROR, completedAt: now, updatedAt: now })
        .where(
          and(
            inArray(schema.discoveryJobs.id, decision.staleJobIds),
            inArray(schema.discoveryJobs.status, ACTIVE),
          ),
        );
    }
    if (decision.kind !== 'start') return decision;

    const rows = await tx
      .insert(schema.discoveryJobs)
      .values({
        identityId: input.identityId,
        jobType: 'discovery',
        status: input.initialStatus,
        startedAt: input.initialStatus === 'running' ? now : null,
        createdBy: input.triggeredBy,
      })
      .returning({ id: schema.discoveryJobs.id });
    return { kind: 'started', jobId: rows[0]!.id };
  });
}

/** queued → running (idempotent for an already-running job). False if no longer active. */
export async function markScanRunning(jobId: string): Promise<boolean> {
  const now = new Date();
  const rows = await db
    .update(schema.discoveryJobs)
    .set({
      status: 'running',
      startedAt: sql`coalesce(${schema.discoveryJobs.startedAt}, now())`,
      updatedAt: now,
    })
    .where(and(eq(schema.discoveryJobs.id, jobId), inArray(schema.discoveryJobs.status, ACTIVE)))
    .returning({ id: schema.discoveryJobs.id });
  return rows.length > 0;
}

/**
 * Persist a running job's progress document (also its liveness heartbeat). Returns
 * false when the job is no longer running — cancelled or reaped — which is the scan
 * loop's signal to stop.
 */
export async function writeJobProgress(jobId: string, resultJson: string): Promise<boolean> {
  const rows = await db
    .update(schema.discoveryJobs)
    .set({ resultJson, updatedAt: new Date() })
    .where(and(eq(schema.discoveryJobs.id, jobId), eq(schema.discoveryJobs.status, 'running')))
    .returning({ id: schema.discoveryJobs.id });
  return rows.length > 0;
}

/** Liveness heartbeat without a progress document (lookups). False if not running. */
export async function heartbeat(jobId: string): Promise<boolean> {
  const rows = await db
    .update(schema.discoveryJobs)
    .set({ updatedAt: new Date() })
    .where(and(eq(schema.discoveryJobs.id, jobId), eq(schema.discoveryJobs.status, 'running')))
    .returning({ id: schema.discoveryJobs.id });
  return rows.length > 0;
}

/**
 * Move a job to a terminal state — ONLY from an active one (canFinishFrom). Returns
 * false if it had already been cancelled/reaped, in which case nothing is written.
 */
export async function finishJob(
  jobId: string,
  status: 'completed' | 'failed',
  opts: { resultJson?: string; error?: string | null } = {},
): Promise<boolean> {
  const now = new Date();
  const rows = await db
    .update(schema.discoveryJobs)
    .set({
      status,
      completedAt: now,
      updatedAt: now,
      errorMessage: opts.error ?? null,
      ...(opts.resultJson !== undefined ? { resultJson: opts.resultJson } : {}),
    })
    .where(and(eq(schema.discoveryJobs.id, jobId), inArray(schema.discoveryJobs.status, ACTIVE)))
    .returning({ id: schema.discoveryJobs.id });
  return rows.length > 0;
}

/** Own-identity fetch of a full job row (status, timestamps, progress document). */
export async function getJob(identityId: string, jobId: string) {
  const rows = await db
    .select()
    .from(schema.discoveryJobs)
    .where(and(eq(schema.discoveryJobs.id, jobId), eq(schema.discoveryJobs.identityId, identityId)))
    .limit(1);
  return rows[0] ?? null;
}

/** Fail every active job (any type) whose heartbeat is older than `cutoff`. */
export async function failStaleJobs(cutoff: Date): Promise<string[]> {
  const now = new Date();
  const rows = await db
    .update(schema.discoveryJobs)
    .set({ status: 'failed', errorMessage: STALE_JOB_ERROR, completedAt: now, updatedAt: now })
    .where(and(inArray(schema.discoveryJobs.status, ACTIVE), lt(schema.discoveryJobs.updatedAt, cutoff)))
    .returning({ id: schema.discoveryJobs.id });
  return rows.map((r) => r.id);
}

/** Everything the in-memory dedup index needs about an identity's existing findings. */
export async function listDedupRows(identityId: string) {
  return db
    .select({
      id: schema.findings.id,
      sourceUrl: schema.findings.sourceUrl,
      contentType: schema.findings.contentType,
      contentHash: schema.findings.contentHash,
      findingStatus: schema.findings.findingStatus,
    })
    .from(schema.findings)
    .where(eq(schema.findings.identityId, identityId));
}

/**
 * removed → reappeared, only if it is still `removed` (a concurrent scan or the user
 * may have moved it on). Returns the finding's title/url for the alert, or null.
 */
export async function markReappeared(findingId: string) {
  const now = new Date();
  const rows = await db
    .update(schema.findings)
    .set({ findingStatus: 'reappeared', lastCheckedAt: now, updatedAt: now })
    .where(and(eq(schema.findings.id, findingId), eq(schema.findings.findingStatus, 'removed')))
    .returning({ id: schema.findings.id, title: schema.findings.title });
  return rows[0] ?? null;
}
