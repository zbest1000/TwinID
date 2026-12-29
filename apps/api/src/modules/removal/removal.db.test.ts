/**
 * DB-backed checks for the removal/verification honesty fixes (need a migrated
 * Postgres — run with `pnpm --filter @twinid/api test:db`):
 *   - reapStuckSubmissions(): interrupted 'submitting' claims are finalized when the
 *     provider had accepted the email, released (never re-sent) otherwise.
 *   - verification of breach findings returns `not_applicable` and stores nothing.
 *   - the derived displayStatus fields on the action detail / thread responses.
 *   - TOTP codes are single-use (auth.repo.verifyAndConsumeTotp).
 *   - system-triggered verification is audited as 'system' and emits no funnel event.
 * Hermetic: a unique per-run user; afterAll deletes it (cascades).
 */
import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { FunnelEvent } from '@twinid/shared';
import { generateTotp, generateTotpSecret } from '../../shared/auth/totp.js';
import * as authRepo from '../auth/auth.repo.js';
import * as actionsService from '../actions/actions.service.js';
import * as verificationService from '../verification/verification.service.js';
import * as repo from './removal.repo.js';
import { getThread, reapStuckSubmissions } from './removal.service.js';

const email = `removal_dbtest_${Date.now()}@example.com`;
let userId: string;
let identityId: string;

async function makeFinding(contentType: string) {
  const [f] = await db
    .insert(schema.findings)
    .values({
      identityId,
      sourceUrl: `https://broker.example/p/${contentType}-${Math.random().toString(36).slice(2)}`,
      title: 'Listing',
      contentType,
      contentHash: `${contentType}-${Math.random()}`,
    })
    .returning();
  return f!;
}

async function makeAction(findingId: string, status: string, ageMinutes: number) {
  const [a] = await db
    .insert(schema.actions)
    .values({
      findingId,
      actionType: 'request_removal',
      actionStatus: status,
      userApproved: true,
      updatedAt: new Date(Date.now() - ageMinutes * 60_000),
    })
    .returning();
  return a!;
}

const actionStatus = async (id: string) =>
  (await db.select().from(schema.actions).where(eq(schema.actions.id, id)))[0]!.actionStatus;

describe('removal honesty fixes (DB)', () => {
  beforeAll(async () => {
    const [u] = await db
      .insert(schema.users)
      .values({ email, emailVerifiedAt: new Date() })
      .returning();
    userId = u!.id;
    const [i] = await db.insert(schema.identities).values({ userId }).returning();
    identityId = i!.id;
  });

  afterAll(async () => {
    await db.delete(schema.users).where(eq(schema.users.id, userId));
  });

  it('reaper: finalizes a stuck claim whose email the provider accepted', async () => {
    const finding = await makeFinding('broker');
    const action = await makeAction(finding.id, 'submitting', 30);
    const msg = await repo.insertMessage({
      actionId: action.id,
      direction: 'outbound',
      replyToken: `tok-${Date.now()}-a`,
      toAddr: 'privacy@broker.example',
      subject: 's',
      body: 'b',
    });
    await repo.markMessageSent(msg.id, 'out:provider-1');

    const result = await reapStuckSubmissions(10 * 60_000);
    expect(result.finalized).toBeGreaterThanOrEqual(1);
    expect(await actionStatus(action.id)).toBe('submitted');

    const thread = await getThread(userId, action.id);
    expect(thread.displayStatus).toBe('awaiting_response');
    expect(thread.submittedAt).not.toBeNull();
    expect(thread.deadlineDays).toBe(45);
    expect(thread.dayOfDeadline).toBe(1);
    expect(new Date(thread.deadlineAt!).getTime() - new Date(thread.submittedAt!).getTime()).toBe(
      45 * 24 * 60 * 60 * 1000,
    );
  });

  it('reaper: releases (never re-sends) a stuck claim with no proof of send, and alerts the user', async () => {
    const finding = await makeFinding('broker');
    const action = await makeAction(finding.id, 'submitting', 30);
    await repo.insertMessage({
      actionId: action.id,
      direction: 'outbound',
      replyToken: `tok-${Date.now()}-b`,
      toAddr: 'privacy@broker.example',
      subject: 's',
      body: 'b',
    });

    const result = await reapStuckSubmissions(10 * 60_000);
    expect(result.released).toBeGreaterThanOrEqual(1);
    expect(await actionStatus(action.id)).toBe('approved');
    const alerts = await db.select().from(schema.alerts).where(eq(schema.alerts.identityId, identityId));
    expect(alerts.some((a) => a.alertType === 'removal_submission_interrupted')).toBe(true);

    // An unconfirmed outbound row must not be presented as "sent".
    const detail = await actionsService.detail(userId, action.id);
    expect(detail.displayStatus).toBe('not_submitted');
    expect(detail.submittedAt).toBeNull();
    expect(detail.deadlineAt).toBeNull();
  });

  it('reaper: leaves a fresh in-flight claim alone and is idempotent', async () => {
    const finding = await makeFinding('broker');
    const action = await makeAction(finding.id, 'submitting', 1);
    await reapStuckSubmissions(10 * 60_000);
    expect(await actionStatus(action.id)).toBe('submitting');
    expect((await actionsService.detail(userId, action.id)).displayStatus).toBe('submitting');
    const again = await reapStuckSubmissions(10 * 60_000);
    expect(again.errors).toEqual([]);
  });

  it('broker reply is shown as a CLAIM until we verify it ourselves', async () => {
    const finding = await makeFinding('broker');
    const action = await makeAction(finding.id, 'responded', 0);
    const out = await repo.insertMessage({ actionId: action.id, direction: 'outbound', replyToken: `tok-${Date.now()}-c` });
    await repo.markMessageSent(out.id, 'out:provider-2');
    await repo.insertMessage({
      actionId: action.id,
      direction: 'inbound',
      body: 'Your records have been removed from our database.',
    });
    const detail = await actionsService.detail(userId, action.id);
    expect(detail.displayStatus).toBe('broker_says_removed');
    expect(detail.brokerRespondedAt).not.toBeNull();
  });

  it('verification of a breach finding: not_applicable, nothing fetched or stored', async () => {
    const finding = await makeFinding('breach');
    const out = await verificationService.start(userId, finding.id, {});
    expect(out.status).toBe('not_applicable');
    expect(out.displayStatus).toBe('not_applicable');
    expect(out.simulated).toBe(false);
    expect(out.httpStatus).toBeNull();
    expect(out.displayDetail).toMatch(/change the password/i);
    const rows = await db.select().from(schema.verifications).where(eq(schema.verifications.findingId, finding.id));
    expect(rows).toHaveLength(0);
    const f = (await db.select().from(schema.findings).where(eq(schema.findings.id, finding.id)))[0]!;
    expect(f.findingStatus).toBe('new'); // never flipped to removed
  });

  it("verification triggeredBy 'system': audited as system, no funnel event", async () => {
    const finding = await makeFinding('broker');
    // action_pending → the simulated (mock-search) check records a removal, which is
    // exactly the path that used to emit VERIFIED_FIRST_REMOVAL on every scheduled run.
    await db.update(schema.findings).set({ findingStatus: 'action_pending' }).where(eq(schema.findings.id, finding.id));
    const out = await verificationService.start(
      userId,
      finding.id,
      { ipAddress: '203.0.113.9', userAgent: 'ignored-for-actor', sessionId: null },
      { triggeredBy: 'system' },
    );
    expect(out.status).not.toBe('not_applicable');
    const audits = await db
      .select()
      .from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.targetId, finding.id), eq(schema.auditLogs.userId, userId)));
    expect(audits.length).toBeGreaterThan(0);
    expect(audits.every((a) => a.actor === 'system')).toBe(true);
    const events = await db
      .select()
      .from(schema.analyticsEvents)
      .where(
        and(
          eq(schema.analyticsEvents.userId, userId),
          eq(schema.analyticsEvents.eventName, FunnelEvent.VERIFIED_FIRST_REMOVAL),
        ),
      );
    expect(events).toHaveLength(0);
  });

  it('TOTP codes are single-use; an older code is rejected after a newer one', async () => {
    const secret = generateTotpSecret();
    await authRepo.setMfaSecret(userId, secret);
    const now = Date.now();
    const previous = generateTotp(secret, { timestampMs: now - 30_000 });
    const current = generateTotp(secret, { timestampMs: now });

    expect(await authRepo.verifyAndConsumeTotp(userId, '000000' === current ? '000001' : '000000')).toBe(false);
    expect(await authRepo.verifyAndConsumeTotp(userId, current)).toBe(true);
    expect(await authRepo.verifyAndConsumeTotp(userId, current)).toBe(false); // replay
    expect(await authRepo.verifyAndConsumeTotp(userId, previous)).toBe(false); // older step

    // Concurrent presentations of one fresh code: exactly one wins.
    await authRepo.setMfaSecret(userId, secret); // resets the stored step
    const results = await Promise.all([1, 2, 3, 4].map(() => authRepo.verifyAndConsumeTotp(userId, current)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});
