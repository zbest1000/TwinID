import argon2 from 'argon2';
import { and, eq, isNotNull, lte } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import { revokeAllSessions } from '../../shared/auth/session-service.js';
import { verifyTotp } from '../../shared/auth/totp.js';
import { AppError, badRequest, notFound, unauthorized } from '../../shared/http/errors.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as authRepo from '../auth/auth.repo.js';
import { getMyIdentity } from '../identity/identity.service.js';
import { getConsent } from '../consent/consent.service.js';
import * as findingsService from '../discovery/findings.service.js';
import * as exposureService from '../exposure/exposure.service.js';
import * as discoveryRepo from '../discovery/discovery.repo.js';
import * as identityRepo from '../identity/identity.repo.js';

/**
 * Full account data export (§12: "export all account data (JSON)"). Assembles the
 * user's own data via the same services the UI uses, so encrypted fields are
 * decrypted exactly once and access is audited.
 */
export async function exportData(userId: string, ctx: ReqCtx) {
  const userRows = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  const profileRows = await db
    .select()
    .from(schema.userProfiles)
    .where(eq(schema.userProfiles.userId, userId))
    .limit(1);

  const identity = await getMyIdentity(userId);
  const consent = await getConsent(userId);

  let findings: Awaited<ReturnType<typeof findingsService.list>> = [];
  let exposure: Awaited<ReturnType<typeof exposureService.history>> = [];
  let jobs: Awaited<ReturnType<typeof discoveryRepo.listJobs>> = [];
  const identRow = await identityRepo.getByUserId(userId);
  if (identRow) {
    findings = await findingsService.list(userId, {});
    exposure = await exposureService.history(identRow.id);
    jobs = await discoveryRepo.listJobs(identRow.id);
  }

  await writeAudit({
    userId,
    actor: 'user',
    action: 'account.export',
    targetType: 'user',
    targetId: userId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  const u = userRows[0];
  return {
    exportedAt: new Date().toISOString(),
    format: 'twinid.account.v1',
    account: u
      ? {
          email: u.email,
          role: u.role,
          accountStatus: u.accountStatus,
          mfaEnabled: u.mfaEnabled,
          emailVerifiedAt: u.emailVerifiedAt,
          createdAt: u.createdAt,
        }
      : null,
    profile: profileRows[0]
      ? {
          displayName: profileRows[0].displayName,
          timezone: profileRows[0].timezone,
          planType: profileRows[0].planType,
          conciergePurchased: profileRows[0].conciergePurchased,
        }
      : null,
    identity,
    consent,
    findings,
    exposureHistory: exposure,
    discoveryJobs: jobs,
  };
}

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
    const secret = await authRepo.getMfaSecret(user.id);
    if (!secret || !verifyTotp(secret, input.totp)) {
      throw unauthorized('That one-time code is invalid.');
    }
  }

  return cancelDeletion(user.id, ctx);
}

/**
 * Hard-deletes every account whose grace period has lapsed. Returns how many
 * accounts were purged. Called by the background scheduler (wired elsewhere);
 * run it manually with:
 *
 *   pnpm --filter @twinid/api exec tsx --eval "import 'dotenv/config';
 *     import('./src/modules/account/account.service.ts')
 *       .then((m) => m.purgeExpiredAccounts())
 *       .then((n) => { console.log('purged:', n); process.exit(0); });"
 *
 * ERASURE vs. THE AUDIT CHAIN — deliberate decision: audit_logs rows are NEVER
 * deleted or mutated here, even though some reference the purged user. The audit
 * log is an append-only, HMAC-hash-chained tamper-evident security record —
 * deleting or rewriting ANY row breaks the chain for every row after it,
 * destroying exactly the property that makes it evidence. GDPR Art. 17(3)(b)/(e)
 * and CCPA §1798.105(d) permit retaining data required for legal obligations and
 * for security/integrity purposes (documented legitimate interest). After the
 * purge those rows are effectively pseudonymous: the user_id UUID no longer joins
 * to any stored identity, email, or profile data.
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
      await db.transaction(async (tx) => {
        // analytics_events carries user_id with no FK (append-only product
        // analytics), so it does NOT cascade — erase the user's rows explicitly.
        await tx.delete(schema.analyticsEvents).where(eq(schema.analyticsEvents.userId, id));
        // Every other personal table hangs off users → identities → findings with
        // onDelete:'cascade' (profiles, all identity_* signal tables, auth
        // sessions/tokens/webauthn, consent_grants, discovery jobs/queries,
        // findings + entities/risk_scores/labels, suppression_rules, graph
        // nodes/edges, actions/steps, evidence, verifications, monitoring_rules,
        // alerts, exposure_scores, removal authorizations/messages), so deleting
        // the users row erases the lot atomically.
        await tx.delete(schema.users).where(eq(schema.users.id, id));
      });
      // Record the erasure itself. writeAudit opens its own advisory-lock-serialized
      // transaction, so it cannot be nested inside the purge transaction above.
      await writeAudit({
        userId: id,
        actor: 'system',
        action: 'account.purged',
        targetType: 'user',
        targetId: id,
      });
      purged += 1;
    } catch (err) {
      // One bad account must not block the rest of the batch — log and continue;
      // the scheduler retries it on its next run. Never swallow silently.
      console.error(`account purge failed for user ${id}`, err);
    }
  }
  return purged;
}
