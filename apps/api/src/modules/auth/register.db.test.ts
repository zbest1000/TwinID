/**
 * Signup requires the 18+ attestation: refused without it (no account created), and
 * recorded (users.age_confirmed_at + an auth.age_attested audit entry) with it.
 */
import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { buildServer } from '../../main.js';

const stamp = Date.now();
let app: Awaited<ReturnType<typeof buildServer>>;
const created: string[] = [];

describe('POST /auth/register — age attestation', () => {
  beforeAll(async () => {
    app = await buildServer();
  });
  afterAll(async () => {
    if (created.length) {
      await db.delete(schema.analyticsEvents).where(inArray(schema.analyticsEvents.userId, created));
      await db.delete(schema.users).where(inArray(schema.users.id, created));
    }
    await app.close();
  });

  it('refuses signup without ageConfirmed: true and creates no account', async () => {
    for (const extra of [{}, { ageConfirmed: false }]) {
      const email = `age_no_${stamp}_${Object.keys(extra).length}@example.com`;
      const res = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email, password: 'age-check horse battery', countryCode: 'US', ...extra },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details).toEqual([
        { field: 'ageConfirmed', message: 'Confirm that you are 18 or older to create an account.' },
      ]);
      expect(await db.select().from(schema.users).where(eq(schema.users.email, email))).toHaveLength(0);
    }
  });

  it('records the attestation time and audits it (no date of birth stored)', async () => {
    const email = `age_yes_${stamp}@example.com`;
    const before = Date.now();
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'age-check horse battery', countryCode: 'US', ageConfirmed: true },
    });
    expect(res.statusCode).toBe(201);
    const id = res.json().data.id as string;
    created.push(id);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, id));
    expect(u!.ageConfirmedAt).not.toBeNull();
    expect(u!.ageConfirmedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    const audit = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.userId, id));
    const attested = audit.find((r) => r.action === 'auth.age_attested');
    expect(attested).toMatchObject({ actor: 'user', targetType: 'user', targetId: id, justification: null });
    expect(await db.select().from(schema.identities).where(eq(schema.identities.userId, id))).toHaveLength(0);
  });
});
