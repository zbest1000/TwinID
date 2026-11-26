import argon2 from 'argon2';
import { and, eq, isNotNull, lte, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import { revokeAllSessions } from '../../shared/auth/session-service.js';
import { getStorageService, isStoredObjectKey } from '../../shared/storage/storage.service.js';
import { AppError, badRequest, notFound, unauthorized } from '../../shared/http/errors.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as authRepo from '../auth/auth.repo.js';

// Full right-to-know export lives in export.service.ts (GET /account/export).
export { exportData } from './export.service.js';

// ── Account deletion (§12 right-to-erasure, §15 DoD) ─────────────────────────

/**
 * Grace period between "delete my account" and the irreversible purge. The user
 * can change their mind (cancel) at any point inside this window.
 */
export const DELETION_GRACE_PERIOD_DAYS = 7;
const DELETION_GRACE_PERIOD_MS = DELETION_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000;

export interface DeletionSchedule {
  purgeAt: Date;
  graceDays: number;
  alreadyScheduled: boolean;
}

/**
 * Marks the account for deletion: account_status → 'deleted', deletion_scheduled_at
 * → now + grace period, every session revoked. Idempotent — a repeat request keeps
 * the ORIGINAL purge date (re-requesting must never extend the window).
 */
export async function scheduleDeletion(userId: string, ctx: ReqCtx): Promise<DeletionSchedule> {
  const rows = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  const user = rows[0];
  if (!user) throw notFound('Account not found.');

  if (user.accountStatus === 'deleted' && user.deletionScheduledAt) {
    // Already scheduled: revoke again defensively (cheap no-op when none are live)
    // but don't duplicate the audit/analytics trail.
    await revokeAllSessions(userId);
    return {
      purgeAt: user.deletionScheduledAt,
      graceDays: DELETION_GRACE_PERIOD_DAYS,
      alreadyScheduled: true,
    };
  }

  const purgeAt = new Date(Date.now() + DELETION_GRACE_PERIOD_MS);
  await db
    .update(schema.users)
    .set({ accountStatus: 'deleted', deletionScheduledAt: purgeAt, updatedAt: new Date() })
    .where(eq(schema.users.id, userId));

  // Sign the user out everywhere. Ordered for safety, not atomicity: once
  // account_status is 'deleted', resolveSession refuses the account even if a
  // revoke were to fail mid-way — no session survives either way.
  await revokeAllSessions(userId);

  await writeAudit({
    userId,
    actor: 'user',
    action: 'account.delete_requested',
    targetType: 'user',
    targetId: userId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await emitEvent(
    'account_delete_requested',
    { userId, sessionId: ctx.sessionId },
    { purgeAt: purgeAt.toISOString() },
  );

  return { purgeAt, graceDays: DELETION_GRACE_PERIOD_DAYS, alreadyScheduled: false };
}

/**
 * Reverses a scheduled deletion. Only valid while the grace period is still
 * running (status 'deleted' + deletion_scheduled_at in the future) — once the
 * purge has run there is nothing left to restore.
 */
export async function cancelDeletion(
  userId: string,
  ctx: ReqCtx,
): Promise<{ accountStatus: 'active' }> {
  const rows = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  const user = rows[0];
  if (!user) throw notFound('Account not found.');

  const cancellable =
    user.accountStatus === 'deleted' &&
    user.deletionScheduledAt !== null &&
    user.deletionScheduledAt.getTime() > Date.now();
  if (!cancellable) {
    throw badRequest('No deletion is scheduled for this account, or the grace period has ended.');
  }

  await db
    .update(schema.users)
    .set({ accountStatus: 'active', deletionScheduledAt: null, updatedAt: new Date() })
    .where(eq(schema.users.id, userId));

  await writeAudit({
    userId,
    actor: 'user',
    action: 'account.delete_cancelled',
    targetType: 'user',
    targetId: userId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  return { accountStatus: 'active' };
}

/**
 * Credential-authenticated cancel. Scheduling a deletion revokes every session AND
 * resolveSession/login refuse non-active accounts, so a scheduled-for-deletion user
 * cannot hold a session cookie — the cancel endpoint therefore re-authenticates
 * with the account password (plus TOTP when MFA is enabled), mirroring auth.login's
 * checks including its uniform anti-enumeration failure message.
 */
export async function cancelDeletionWithCredentials(
  input: { email: string; password: string; totp?: string },
  ctx: ReqCtx,
): Promise<{ accountStatus: 'active' }> {
  const user = await authRepo.findUserByEmail(input.email);
  if (!user || !user.passwordHash) throw unauthorized('Invalid email or password.');

  const valid = await argon2.verify(user.passwordHash, input.password);
  if (!valid) throw unauthorized('Invalid email or password.');

  if (user.mfaEnabled) {
    if (!input.totp) throw new AppError(401, 'mfa_required', 'A one-time code is required.');
    if (!(await authRepo.verifyAndConsumeTotp(user.id, input.totp))) {
      throw unauthorized('That one-time code is invalid.');
    }
  }

  return cancelDeletion(user.id, ctx);
}

/**
 * Every object-storage key that belongs to an account, found through the rows that
 * hold them. These are ALL the tables that reference storage (see the prefixes listed
 * on isStoredObjectKey in storage.service.ts):
 *   - identity_documents.file_url  → résumé originals         resume/<identityId>/…
 *   - evidence.storage_url         → uploaded evidence files   evidence/<findingId>/…
 *                                    and before-state page snapshots  snapshots/…
 * (verifications, removal_messages and alerts store no files.) evidence.storage_url
 * also holds sentinels/URLs ('inline', 'user-note', 'not-captured', https://…), which
 * isStoredObjectKey filters out.
 */
export async function listStoredObjectKeys(
  userId: string,
  conn: Pick<typeof db, 'select'> = db,
): Promise<{ resume: string[]; evidence: string[] }> {
  const docs = await conn
    .select({ key: schema.identityDocuments.fileUrl })
    .from(schema.identityDocuments)
    .innerJoin(schema.identities, eq(schema.identityDocuments.identityId, schema.identities.id))
    .where(eq(schema.identities.userId, userId));
  const ev = await conn
    .select({ key: schema.evidence.storageUrl })
    .from(schema.evidence)
    .innerJoin(schema.findings, eq(schema.evidence.findingId, schema.findings.id))
    .innerJoin(schema.identities, eq(schema.findings.identityId, schema.identities.id))
    .where(eq(schema.identities.userId, userId));
  const keys = (rows: Array<{ key: string | null }>) =>
    Array.from(new Set(rows.map((r) => r.key).filter(isStoredObjectKey)));
  return { resume: keys(docs), evidence: keys(ev) };
}

/** Thrown when an account's stored files could not all be deleted; the purge retries. */
export class StorageCleanupError extends Error {
  constructor(
    readonly failed: number,
    readonly total: number,
  ) {
    super(`${failed} of ${total} stored files could not be deleted`);
    this.name = 'StorageCleanupError';
  }
}

/**
 * Hard-deletes every account whose grace period has lapsed, INCLUDING its files in
 * object storage. Returns how many accounts were purged. Called by the background
 * scheduler (wired elsewhere); run it manually with:
 *
 *   pnpm --filter @twinid/api exec tsx --eval "import 'dotenv/config';
 *     import('./src/modules/account/account.service.ts')
 *       .then((m) => m.purgeExpiredAccounts())
 *       .then((n) => { console.log('purged:', n); process.exit(0); });"
 *
 * STORED FILES — design: delete the objects BEFORE the rows, and keep the rows until
 * every object is gone. The rows are the only record of the keys, so:
 *   1. enumerate the account's keys (listStoredObjectKeys);
 *   2. delete each from storage — delete is idempotent, so a key already gone (a
 *      previous partial run, a user delete) is fine;
 *   3. if ANY delete fails, stop: the account's rows stay, nothing is half-deleted,
 *      and the next scheduler run retries the whole account (the keys are still
 *      findable). A persistent storage outage therefore delays the purge (logged with
 *      counts every run) rather than silently leaving orphaned files;
 *   4. inside the row-deleting transaction, re-enumerate the keys and abort if a new
 *      one appeared since step 1 (it would otherwise be orphaned); the retry picks it up.
 * This was chosen over a storage_deletions outbox table: it needs no new table or
 * sweep, and "account rows still exist" is itself the durable to-do record.
 *
 * ERASURE vs. THE AUDIT CHAIN — deliberate decision: audit_logs rows are NEVER
 * deleted or mutated here, even though some reference the purged user. The audit
 * log is an append-only, HMAC-hash-chained tamper-evident security record —
 * deleting or rewriting ANY row breaks the chain for every row after it,
 * destroying exactly the property that makes it evidence. GDPR Art. 17(3)(b)/(e)
 * and CCPA §1798.105(d) permit retaining data required for legal obligations and
 * for security/integrity purposes (documented legitimate interest). After the
 * purge those rows are effectively pseudonymous: the user_id UUID no longer joins
 * to any stored identity, email, or profile data. The purge entry itself records
 * counts only — never keys, names or other personal data.
 */
export async function purgeExpiredAccounts(): Promise<number> {
  const expired = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(
      and(
        eq(schema.users.accountStatus, 'deleted'),
        isNotNull(schema.users.deletionScheduledAt),
        lte(schema.users.deletionScheduledAt, new Date()),
      ),
    );

  let purged = 0;
  for (const { id } of expired) {
    try {
      // 1–3. Stored files first. Rows are untouched if any delete fails.
      const keys = await listStoredObjectKeys(id);
      const all = [...keys.resume, ...keys.evidence];
      const storage = getStorageService();
      const results = await Promise.allSettled(all.map((k) => storage.delete(k)));
      const failed = results.filter((r) => r.status === 'rejected').length;
      if (failed > 0) throw new StorageCleanupError(failed, all.length);

      let rowCounts = { findings: 0 };
      await db.transaction(async (tx) => {
        // 4. Nothing new may have been stored since we enumerated.
        const again = await listStoredObjectKeys(id, tx);
        const known = new Set(all);
        if ([...again.resume, ...again.evidence].some((k) => !known.has(k))) {
          throw new Error('new stored files appeared during the purge; retrying next run');
        }
        const f = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(schema.findings)
          .innerJoin(schema.identities, eq(schema.findings.identityId, schema.identities.id))
          .where(eq(schema.identities.userId, id));
        rowCounts = { findings: Number(f[0]?.n ?? 0) };
        // analytics_events carries user_id with no FK (append-only product
        // analytics), so it does NOT cascade — erase the user's rows explicitly.
        await tx.delete(schema.analyticsEvents).where(eq(schema.analyticsEvents.userId, id));
        // Every other personal table hangs off users → identities → findings with
        // onDelete:'cascade' (profiles, all identity_* signal tables incl. documents,
        // auth sessions/tokens/webauthn, consent_grants, discovery jobs/queries,
        // findings + entities/risk_scores/labels, suppression_rules, graph
        // nodes/edges, actions/steps, evidence, verifications, monitoring_rules,
        // alerts, exposure_scores, removal authorizations/messages), so deleting
        // the users row erases the lot atomically.
        await tx.delete(schema.users).where(eq(schema.users.id, id));
      });
      // Record the erasure itself — counts only. writeAudit opens its own
      // advisory-lock-serialized transaction, so it cannot nest in the one above.
      await writeAudit({
        userId: id,
        actor: 'system',
        action: 'account.purged',
        targetType: 'user',
        targetId: id,
        justification: `Grace period ended; stored files deleted: ${all.length} (resume ${keys.resume.length}, evidence ${keys.evidence.length}); findings deleted: ${rowCounts.findings}`,
      });
      purged += 1;
    } catch (err) {
      // One bad account must not block the rest of the batch — log and continue;
      // the scheduler retries it on its next run. Never swallow silently. The log
      // line carries the account id and counts only (no keys, no personal data).
      if (err instanceof StorageCleanupError) {
        console.error(`account purge deferred for user ${id}: ${err.message}; rows kept, will retry`);
      } else {
        console.error(`account purge failed for user ${id}`, err);
      }
    }
  }
  return purged;
}
