/**
 * Property + business identity signals against a migrated DB: [ENC] street line,
 * snapshot + signal count, export, import (re-import is de-duplicated), ownership.
 */
import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { buildServer } from '../../main.js';

const COOKIE = 'twinid_session';
const stamp = Date.now();
let app: Awaited<ReturnType<typeof buildServer>>;
const users: Array<{ email: string; cookies: Record<string, string>; id: string }> = [];

async function register(email: string) {
  const res = await app.inject({ method: 'POST', url: '/auth/register', payload: { email, password: 'records horse battery staple', countryCode: 'US', ageConfirmed: true } });
  expect(res.statusCode).toBe(201);
  const id = res.json().data.id as string;
  await db.update(schema.users).set({ emailVerifiedAt: new Date() }).where(eq(schema.users.id, id));
  const cookies = { [COOKIE]: res.cookies.find((c) => c.name === COOKIE)!.value };
  users.push({ email, cookies, id });
  return { id, cookies };
}

describe('identity: businesses + properties', () => {
  beforeAll(async () => {
    app = await buildServer();
  });
  afterAll(async () => {
    for (const u of users) {
      await db.delete(schema.analyticsEvents).where(eq(schema.analyticsEvents.userId, u.id));
      await db.delete(schema.users).where(eq(schema.users.id, u.id));
    }
    await app.close();
  });

  it('adds, lists, exports, re-imports and deletes own records; street line encrypted; other users blocked', async () => {
    const a = await register(`records_a_${stamp}@example.com`);
    let res = await app.inject({ method: 'POST', url: '/identities', cookies: a.cookies, payload: { legalFirstName: 'Dana', legalLastName: 'Rivera' } });
    expect(res.statusCode).toBe(201);
    const identityId = res.json().data.identity.id as string;

    res = await app.inject({
      method: 'POST',
      url: `/identities/${identityId}/properties`,
      cookies: a.cookies,
      payload: { addressLine1: '412 Oak Hollow Dr', city: 'Austin', state: 'TX', postalCode: '78704', relationship: 'own' },
    });
    expect(res.statusCode).toBe(201);
    res = await app.inject({
      method: 'POST',
      url: `/identities/${identityId}/businesses`,
      cookies: a.cookies,
      payload: { legalName: 'Rivera Analytics LLC', dbaName: 'Rivera Data', state: 'tx', entityType: 'llc', role: 'owner', usesHomeAddress: true, website: 'https://rivera.example' },
    });
    expect(res.statusCode).toBe(201);
    const snap = res.json().data;
    expect(snap.properties[0]).toMatchObject({ addressLine1: '412 Oak Hollow Dr', city: 'Austin', relationship: 'own', isPrimaryResidence: false });
    expect(snap.businesses[0]).toMatchObject({ legalName: 'Rivera Analytics LLC', state: 'TX', usesHomeAddress: true });
    // name (1) + property (1) + business (1)
    expect(snap.signalCount).toBe(3);

    const raw = await db.select().from(schema.identityProperties).where(eq(schema.identityProperties.identityId, identityId));
    expect(raw[0]!.addressLine1).not.toContain('Oak');

    // Validation: bad enum / state.
    res = await app.inject({ method: 'POST', url: `/identities/${identityId}/businesses`, cookies: a.cookies, payload: { legalName: 'X Y', role: 'ceo' } });
    expect(res.statusCode).toBe(400);
    res = await app.inject({ method: 'POST', url: `/identities/${identityId}/properties`, cookies: a.cookies, payload: { addressLine1: '1 Main St', city: 'Austin', relationship: 'squat' } });
    expect(res.statusCode).toBe(400);

    // Export carries them (decrypted, the user's own data).
    res = await app.inject({ method: 'GET', url: '/account/export', cookies: a.cookies });
    const exportFile = res.json().data;
    expect(exportFile.exportVersion).toBe(2);
    const exported = exportFile.sections.identity;
    expect(exported.properties[0].addressLine1).toBe('412 Oak Hollow Dr');
    expect(exported.businesses[0].legalName).toBe('Rivera Analytics LLC');

    // Round trip: the export file as downloaded imports into a fresh account with the
    // same records (all business/property fields preserved, server fields dropped).
    const c = await register(`records_c_${stamp}@example.com`);
    res = await app.inject({ method: 'POST', url: '/identities/import', cookies: c.cookies, payload: exportFile });
    expect(res.statusCode).toBe(201);
    const roundTrip = res.json().data;
    expect(roundTrip.identity).toMatchObject({ legalFirstName: 'Dana', legalLastName: 'Rivera' });
    expect(roundTrip.properties[0]).toMatchObject({ addressLine1: '412 Oak Hollow Dr', city: 'Austin', state: 'TX', postalCode: '78704', relationship: 'own' });
    expect(roundTrip.businesses[0]).toMatchObject({ legalName: 'Rivera Analytics LLC', dbaName: 'Rivera Data', state: 'TX', entityType: 'llc', role: 'owner', usesHomeAddress: true, website: 'https://rivera.example' });
    expect(roundTrip.signalCount).toBe(3);

    // Import: re-importing the same records is a no-op; a new one is added.
    res = await app.inject({
      method: 'POST',
      url: '/identities/import',
      cookies: a.cookies,
      payload: {
        properties: [
          { addressLine1: '412 Oak Hollow Dr', city: 'Austin', relationship: 'own' },
          { addressLine1: '9 Elm St', city: 'Dallas', relationship: 'previously_owned' },
        ],
        businesses: [{ legalName: 'Rivera Analytics LLC', state: 'TX' }],
      },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.properties).toHaveLength(2);
    expect(res.json().data.businesses).toHaveLength(1);

    // Another user cannot add to or delete from this identity.
    const b = await register(`records_b_${stamp}@example.com`);
    res = await app.inject({ method: 'POST', url: `/identities/${identityId}/businesses`, cookies: b.cookies, payload: { legalName: 'Intruder LLC' } });
    expect(res.statusCode).toBe(404);
    const propId = snap.properties[0].id as string;
    res = await app.inject({ method: 'DELETE', url: `/identities/${identityId}/properties/${propId}`, cookies: b.cookies });
    expect(res.statusCode).toBe(404);

    // Owner deletes; audit entries recorded without the address.
    res = await app.inject({ method: 'DELETE', url: `/identities/${identityId}/properties/${propId}`, cookies: a.cookies });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.properties).toHaveLength(1);
    const audit = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.userId, a.id));
    const actions = audit.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['identity.add_property', 'identity.add_business', 'identity.delete_properties']));
    expect(JSON.stringify(audit)).not.toContain('Oak Hollow');
  });
});
