/**
 * Self-service account deletion with a grace-period purge (§12 right-to-erasure).
 * Uses Fastify's in-process `inject` (like smoke.ts) against a migrated DB:
 *   register → schedule deletion (status flips, sessions revoked, auth'd calls 401)
 *   → cancel with credentials (restored, login works again)
 *   → purge past-due accounts (personal data hard-deleted, audit chain intact).
 *
 * Hermetic: uses a unique per-run account; the purge itself is the cleanup, and
 * afterAll sweeps any leftovers if an assertion failed midway. Audit rows are
 * intentionally NOT cleaned up — the chain is append-only.
 */
import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, gt, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { buildServer } from '../../main.js';
import { verifyChain, type AuditPayload } from '../../shared/audit/audit-chain.js';
import * as accountService from './account.service.js';
import * as identityRepo from '../identity/identity.repo.js';

const COOKIE = 'twinid_session';
const DAY_MS = 24 * 60 * 60 * 1000;

const email = `acct_delete_${Date.now()}@example.com`;
const password = 'delete-me horse battery staple';

let app: Awaited<ReturnType<typeof buildServer>>;
let cookies: Record<string, string>;
let userId: string;
let runStartSeq = 0;

async function userRow() {
  const rows = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  return rows[0] ?? null;
}

describe('account deletion (grace-period erasure)', () => {
  beforeAll(async () => {
    app = await buildServer();

    // High-water mark so the audit-chain verification at the end only covers
    // rows appended by THIS run (same bounded-window approach as smoke.ts).
    const seqSnapshot = await db
      .select({ maxSeq: sql<number>`coalesce(max(${schema.auditLogs.seq}), 0)` })
      .from(schema.auditLogs);
    runStartSeq = Number(seqSnapshot[0]?.maxSeq ?? 0);

    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password, countryCode: 'US', ageConfirmed: true },
    });
    expect(res.statusCode).toBe(201);
    const sessionCookie = res.cookies.find((c) => c.name === COOKIE)?.value;
    expect(sessionCookie).toBeTruthy();
    cookies = { [COOKIE]: sessionCookie! };
    userId = res.json().data.id as string;
  });

  afterAll(async () => {
    // Sweep leftovers if an assertion failed before the purge ran. Audit rows are
    // append-only and deliberately left alone.
    const leftover = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email));
    if (leftover[0]) {
      await db.delete(schema.analyticsEvents).where(eq(schema.analyticsEvents.userId, leftover[0].id));
      await db.delete(schema.users).where(eq(schema.users.id, leftover[0].id));
    }
    await app.close();
  });

  it('schedules deletion: status flips, purge date is grace period out, all sessions revoked', async () => {
    const res = await app.inject({ method: 'POST', url: '/account/delete', cookies });
    expect(res.statusCode).toBe(200);
    const data = res.json().data as { purgeAt: string; graceDays: number; alreadyScheduled: boolean };

    expect(data.graceDays).toBe(accountService.DELETION_GRACE_PERIOD_DAYS);
    expect(data.alreadyScheduled).toBe(false);
    const deltaMs = new Date(data.purgeAt).getTime() - Date.now();
    expect(deltaMs).toBeGreaterThan((accountService.DELETION_GRACE_PERIOD_DAYS - 0.1) * DAY_MS);
    expect(deltaMs).toBeLessThanOrEqual(accountService.DELETION_GRACE_PERIOD_DAYS * DAY_MS);

    const u = await userRow();
    expect(u?.accountStatus).toBe('deleted');
    expect(u?.deletionScheduledAt).not.toBeNull();

    const sessions = await db
      .select()
      .from(schema.authSessions)
      .where(eq(schema.authSessions.userId, userId));
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.every((s) => s.revokedAt !== null)).toBe(true);

    // The revoked session (and the non-active account) must fail auth'd calls.
    const me = await app.inject({ method: 'GET', url: '/auth/me', cookies });
    expect(me.statusCode).toBe(401);

    // And no new session can be started while the deletion is pending. With the right
    // password, sign-in answers deletion_scheduled (so the login page can offer to
    // cancel) and sets no cookie; with a wrong one it is the usual uniform 401.
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password } });
    expect(login.statusCode).toBe(403);
    expect(login.json().error.code).toBe('deletion_scheduled');
    expect(login.json().error.details).toEqual({ purgeAt: data.purgeAt, mfaRequired: false });
    expect(login.cookies.find((c) => c.name === COOKIE)).toBeUndefined();
    const wrong = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: 'not-the-password-at-all' } });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error.code).not.toBe('deletion_scheduled');
    const live = await db.select().from(schema.authSessions).where(eq(schema.authSessions.userId, userId));
    expect(live.every((s) => s.revokedAt !== null)).toBe(true);
  });

  it('is idempotent: a repeat request keeps the original purge date and audits once', async () => {
    const before = await userRow();
    const again = await accountService.scheduleDeletion(userId, {});
    expect(again.alreadyScheduled).toBe(true);
    expect(again.purgeAt.getTime()).toBe(before!.deletionScheduledAt!.getTime());

    const auditRows = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.userId, userId));
    const requested = auditRows.filter((r) => r.action === 'account.delete_requested');
    expect(requested).toHaveLength(1);
  });

  it('rejects cancellation with bad credentials', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/account/delete/cancel',
      payload: { email, password: 'completely-wrong-password' },
    });
    expect(res.statusCode).toBe(401);
    const u = await userRow();
    expect(u?.accountStatus).toBe('deleted');
  });

  it('cancels within the grace period: account restored, login works again', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/account/delete/cancel',
      payload: { email, password },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.accountStatus).toBe('active');

    const u = await userRow();
    expect(u?.accountStatus).toBe('active');
    expect(u?.deletionScheduledAt).toBeNull();

    const auditRows = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.userId, userId));
    expect(auditRows.some((r) => r.action === 'account.delete_cancelled')).toBe(true);

    // End-to-end restore proof: a fresh login succeeds.
    const login = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email, password },
    });
    expect(login.statusCode).toBe(200);
  });

  it('rejects cancellation when no deletion is scheduled', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/account/delete/cancel',
      payload: { email, password },
    });
    expect(res.statusCode).toBe(400);
  });

  it('purges past-due accounts: personal data hard-deleted, audit chain survives and verifies', async () => {
    // Seed personal data so the cascade is observable.
    const identity = await db
      .insert(schema.identities)
      .values({ userId, legalFirstName: 'Purge', legalLastName: 'Target' })
      .returning();
    const identityId = identity[0]!.id;
    await db.insert(schema.findings).values({
      identityId,
      sourceUrl: 'https://broker.example/profile/purge-target',
      title: 'Purge Target — people search listing',
      contentHash: `purge-test-${Date.now()}`,
    });
    // Property / business signals + guidance progress must be erased too.
    await identityRepo.addProperty(identityId, {
      addressLine1: '412 Oak Hollow Dr',
      city: 'Austin',
      relationship: 'own',
      isPrimaryResidence: true,
    });
    await identityRepo.addBusiness(identityId, { legalName: 'Purge Target LLC', state: 'TX' });
    await db.insert(schema.guidanceStepCompletions).values({ identityId, topic: 'government-id', stepId: 'credit-freeze' });

    // Schedule, then force the grace period to be over.
    await accountService.scheduleDeletion(userId, {});
    await db
      .update(schema.users)
      .set({ deletionScheduledAt: new Date(Date.now() - 1000) })
      .where(eq(schema.users.id, userId));

    const purged = await accountService.purgeExpiredAccounts();
    expect(purged).toBeGreaterThanOrEqual(1);

    // Personal data is gone (users row + cascades + explicit analytics delete).
    expect(await userRow()).toBeNull();
    // Nothing can sign in or cancel any more.
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password } });
    expect(login.statusCode).toBe(401);
    const cancel = await app.inject({ method: 'POST', url: '/account/delete/cancel', payload: { email, password } });
    expect(cancel.statusCode).toBe(401);
    const identities = await db
      .select()
      .from(schema.identities)
      .where(eq(schema.identities.userId, userId));
    expect(identities).toHaveLength(0);
    const findings = await db
      .select()
      .from(schema.findings)
      .where(eq(schema.findings.identityId, identityId));
    expect(findings).toHaveLength(0);
    for (const t of [schema.identityProperties, schema.identityBusinesses, schema.guidanceStepCompletions]) {
      expect(await db.select().from(t).where(eq(t.identityId, identityId))).toHaveLength(0);
    }
    const events = await db
      .select()
      .from(schema.analyticsEvents)
      .where(eq(schema.analyticsEvents.userId, userId));
    expect(events).toHaveLength(0);

    // The audit trail is retained (append-only, hash-chained) and includes the purge.
    const auditRows = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.userId, userId));
    expect(auditRows.length).toBeGreaterThan(0);
    expect(auditRows.some((r) => r.action === 'account.delete_requested')).toBe(true);
    expect(auditRows.some((r) => r.action === 'account.purged')).toBe(true);

    // Verify the hash chain over everything this run appended (contiguous window).
    const windowRows = await db
      .select()
      .from(schema.auditLogs)
      .where(gt(schema.auditLogs.seq, runStartSeq))
      .orderBy(schema.auditLogs.seq);
    const chain = windowRows.map((r) => ({
      prevHash: r.prevHash,
      rowHash: r.rowHash,
      payload: {
        userId: r.userId,
        identityId: r.identityId,
        actor: r.actor,
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        ipAddress: r.ipAddress,
        userAgent: r.userAgent,
        justification: r.justification,
        createdAt: r.createdAt.toISOString(),
      } as AuditPayload,
    }));
    const result = verifyChain(chain);
    expect(result).toEqual({ valid: true });
  });
});
