import { eq } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { writeAudit } from '../../shared/audit/audit-service.js';
import type { ReqCtx } from '../auth/auth.service.js';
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
