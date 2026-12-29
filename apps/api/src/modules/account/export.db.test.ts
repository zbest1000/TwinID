/**
 * GET /account/export is a complete right-to-know answer: every kind of data TwinID
 * holds for an account appears in `sections`, credential secrets never do, stored
 * files are listed with a working owner-only download path, and the file can be
 * posted straight back to POST /identities/import (round trip).
 */
import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { buildServer } from '../../main.js';
import { FakeStorageService } from '../../shared/storage/fake-storage.js';
import { setStorageServiceForTests } from '../../shared/storage/storage.service.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { EXPORT_VERSION } from './export.service.js';

const COOKIE = 'twinid_session';
const stamp = Date.now();
const password = 'export-all horse battery staple';
const storage = new FakeStorageService();
let app: Awaited<ReturnType<typeof buildServer>>;
const created: string[] = [];

async function register(tag: string) {
  const email = `export_${tag}_${stamp}@example.com`;
  const res = await app.inject({ method: 'POST', url: '/auth/register', payload: { email, password, countryCode: 'US', ageConfirmed: true } });
  expect(res.statusCode).toBe(201);
  const id = res.json().data.id as string;
  created.push(id);
  await db.update(schema.users).set({ emailVerifiedAt: new Date() }).where(eq(schema.users.id, id));
  return { id, email, cookies: { [COOKIE]: res.cookies.find((c) => c.name === COOKIE)!.value } };
}

describe('account export (right to know)', () => {
  beforeAll(async () => {
    setStorageServiceForTests(storage);
    app = await buildServer();
  });
  afterAll(async () => {
    if (created.length) {
      await db.delete(schema.analyticsEvents).where(inArray(schema.analyticsEvents.userId, created));
      await db.delete(schema.users).where(inArray(schema.users.id, created));
    }
    setStorageServiceForTests(undefined);
    await app.close();
  });

  it('covers every section, omits secrets, lists files with download paths, and round-trips through import', async () => {
    const a = await register('full');
    const c = a.cookies;

    // Identity with signals via the API (encryption + audit paths as in the app).
    let res = await app.inject({ method: 'POST', url: '/identities', cookies: c, payload: { legalFirstName: 'Dana', legalLastName: 'Rivera' } });
    expect(res.statusCode).toBe(201);
    const identityId = res.json().data.identity.id as string;
    await app.inject({ method: 'POST', url: `/identities/${identityId}/emails`, cookies: c, payload: { email: 'dana.export@work.example' } });
    await app.inject({ method: 'POST', url: `/identities/${identityId}/phones`, cookies: c, payload: { phoneNumber: '+15125550177' } });
    await app.inject({ method: 'POST', url: `/identities/${identityId}/locations`, cookies: c, payload: { city: 'Austin', state: 'TX', current: true } });
    await app.inject({ method: 'POST', url: `/identities/${identityId}/properties`, cookies: c, payload: { addressLine1: '412 Oak Hollow Dr', city: 'Austin', state: 'TX', relationship: 'own' } });
    await app.inject({ method: 'POST', url: `/identities/${identityId}/businesses`, cookies: c, payload: { legalName: 'Rivera Analytics LLC', state: 'TX' } });
    await app.inject({ method: 'PATCH', url: '/consent', cookies: c, payload: { search_engines: true } });
    await app.inject({ method: 'PATCH', url: '/consent', cookies: c, payload: { search_engines: false } });

    // Everything else seeded directly (one row per table is enough to prove coverage).
    const [job] = await db.insert(schema.discoveryJobs).values({ identityId, jobType: 'phone_lookup', status: 'completed', resultJson: JSON.stringify({ phoneMasked: '(•••) •••-0177', sources: [] }) }).returning();
    const [query] = await db.insert(schema.discoveryQueries).values({ jobId: job!.id, queryText: '"Dana Rivera" Austin', sourceType: 'broker', status: 'completed', resultsCount: 1 }).returning();
    const [finding] = await db.insert(schema.findings).values({ identityId, queryId: query!.id, sourceUrl: 'https://broker.example/dana', title: 'Dana Rivera, Austin', snippet: 'Dana Rivera lives in Austin', contentType: 'broker', confidenceScore: 88, riskScore: 61, contentHash: `export-${stamp}` }).returning();
    await db.insert(schema.findingEntities).values({ findingId: finding!.id, entityType: 'name', entityValue: 'Dana Rivera', confidence: 80 });
    await db.insert(schema.riskScores).values({ findingId: finding!.id, privacyRisk: 70, overallRisk: 61, explanation: 'Home city listed with full name' });
    await db.insert(schema.suppressionRules).values({ identityId, signalType: 'username', signalValue: 'not-dana', notMineCount: 2 });
    const [action] = await db.insert(schema.actions).values({ findingId: finding!.id, actionType: 'request_removal', actionStatus: 'submitted', userApproved: true }).returning();
    await db.insert(schema.actionSteps).values({ actionId: action!.id, stepOrder: 1, title: 'Open the opt-out page', status: 'completed', completedAt: new Date() });
    const file = await storage.put(`evidence/${finding!.id}`, Buffer.from('after-evidence bytes'), 'image/png');
    const [evFile] = await db.insert(schema.evidence).values({ findingId: finding!.id, actionId: action!.id, evidenceType: 'screenshot_after', storageUrl: file.key, hash: file.hash, description: 'Confirmation page' }).returning();
    await db.insert(schema.evidence).values({ findingId: finding!.id, actionId: action!.id, evidenceType: 'request_copy', storageUrl: 'inline', hash: 'h', description: 'Dear broker…' });
    await db.insert(schema.verifications).values({ findingId: finding!.id, status: 'verified_removed', httpStatus: 404, identifyingTextPresent: false });
    await db.insert(schema.removalAuthorizations).values({ userId: a.id, authorizedName: 'Dana Rivera', ccClient: true });
    await db.insert(schema.removalMessages).values([
      { actionId: action!.id, direction: 'outbound', replyToken: 'secret-reply-token', fromAddr: 'agent@twinid.example', toAddr: 'privacy@broker.example', subject: 'Removal request', body: 'Please remove', externalId: 'provider-id-1' },
      { actionId: action!.id, direction: 'inbound', fromAddr: 'privacy@broker.example', subject: 'Re: Removal request', body: 'Removed.' },
    ]);
    await db.insert(schema.monitoringRules).values({ identityId, enabled: true });
    await db.insert(schema.alerts).values({ identityId, alertType: 'finding_reappeared', title: 'A listing came back' });
    await db.insert(schema.guidanceStepCompletions).values({ identityId, topic: 'government-id', stepId: 'credit-freeze' });
    await db.insert(schema.exposureScores).values({ identityId, score: 72, privacyComponent: 60 });
    const [node] = await db.insert(schema.graphNodes).values({ identityId, nodeType: 'email', label: 'dana.export@work.example' }).returning();
    await db.insert(schema.graphEdges).values({ identityId, fromNodeId: node!.id, toNodeId: node!.id, edgeType: 'uses' });
    const resume = await storage.put(`resume/${identityId}`, Buffer.from('%PDF'), 'application/pdf');
    await db.insert(schema.identityDocuments).values({ identityId, documentType: 'resume', fileUrl: resume.key, extractionStatus: 'parsed' });
    await db.insert(schema.passwordResetTokens).values({ userId: a.id, tokenHash: `reset-hash-${stamp}`, expiresAt: new Date(Date.now() + 3600_000) });
    // A staff break-glass on this account: shown with its reason, staff identity redacted.
    await writeAudit({ userId: '00000000-0000-4000-8000-000000000001', actor: 'admin', action: 'admin.break_glass', targetType: 'user', targetId: a.id, justification: 'Support ticket 123', ipAddress: '10.9.9.9' });

    res = await app.inject({ method: 'GET', url: '/account/export', cookies: c });
    expect(res.statusCode).toBe(200);
    const doc = res.json().data;
    const s = doc.sections;

    expect(doc.exportVersion).toBe(EXPORT_VERSION);
    expect(typeof doc.generatedAt).toBe('string');
    expect(Object.keys(s).sort()).toEqual(
      [
        'account', 'profile', 'billing', 'signIn', 'identity', 'documents', 'consent', 'findings', 'suppressionRules',
        'connections', 'actions', 'evidence', 'verifications', 'removalAuthorizations', 'removalMessages', 'monitoring',
        'alerts', 'guidanceProgress', 'exposureHistory', 'scansAndLookups', 'usageEvents', 'auditLog',
      ].sort(),
    );

    // Account (with the age attestation) — and no secrets anywhere in the document.
    expect(s.account.email).toBe(a.email);
    expect(s.account.ageConfirmedAt).toBeTruthy();
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, a.id));
    const sessions = await db.select().from(schema.authSessions).where(eq(schema.authSessions.userId, a.id));
    const whole = JSON.stringify(doc);
    expect(whole).not.toContain(u!.passwordHash!);
    for (const sess of sessions) expect(whole).not.toContain(sess.tokenHash);
    expect(whole).not.toContain(`reset-hash-${stamp}`);
    expect(whole).not.toContain('secret-reply-token');
    expect(whole).not.toContain('provider-id-1');
    expect(whole).not.toMatch(/passwordHash|mfaSecret|tokenHash|rowHash|prevHash/);
    expect(whole).not.toContain('10.9.9.9'); // staff IP redacted

    // Identity decrypted for the owner, incl. businesses + properties.
    expect(s.identity.phones[0].phoneNumber).toBe('+15125550177');
    expect(s.identity.properties[0].addressLine1).toBe('412 Oak Hollow Dr');
    expect(s.identity.businesses[0].legalName).toBe('Rivera Analytics LLC');

    // Consent current state + change history.
    expect(s.consent.history.map((h: { change: string }) => h.change)).toEqual(['granted', 'revoked']);

    // Findings with entities, risk components and explanations.
    expect(s.findings[0]).toMatchObject({ title: 'Dana Rivera, Austin', matchExplanation: expect.stringContaining('Matched on'), risk: { privacy: 70, explanation: 'Home city listed with full name' } });
    expect(s.findings[0].matchedDetails[0]).toMatchObject({ type: 'name', value: 'Dana Rivera' });

    // Actions + steps, evidence with file metadata, verification, removal thread.
    expect(s.actions[0].steps[0].title).toBe('Open the opt-out page');
    const fileEv = s.evidence.find((e: { id: string }) => e.id === evFile!.id);
    expect(fileEv).toMatchObject({ sha256: file.hash, type: 'screenshot_after', file: { contentType: 'image/png', sizeBytes: 20, available: true, downloadPath: `/evidence/${evFile!.id}/file` } });
    expect(s.evidence.find((e: { reference: string }) => e.reference === 'inline')).toBeTruthy();
    expect(s.verifications[0].status).toBe('verified_removed');
    expect(s.removalAuthorizations[0].authorizedName).toBe('Dana Rivera');
    expect(s.removalMessages.map((m: { direction: string }) => m.direction)).toEqual(['outbound', 'inbound']);
    expect(s.documents[0].file.downloadPath).toMatch(/^\/identities\/documents\/.+\/file$/);

    // Monitoring, alerts, guidance, score history, jobs with their searches.
    expect(s.monitoring.enabled).toBe(true);
    expect(s.alerts[0].title).toBe('A listing came back');
    expect(s.guidanceProgress[0]).toMatchObject({ topic: 'government-id', stepId: 'credit-freeze' });
    expect(s.exposureHistory[0].score).toBe(72);
    expect(s.scansAndLookups[0]).toMatchObject({ jobType: 'phone_lookup', result: { phoneMasked: '(•••) •••-0177' } });
    expect(s.scansAndLookups[0].searches[0].query).toBe('"Dana Rivera" Austin');
    expect(s.connections.nodes).toHaveLength(1);
    expect(s.suppressionRules[0].signalValue).toBe('not-dana');

    // Sessions (metadata only), usage events, own audit entries, staff access.
    expect(s.signIn.sessions[0]).toEqual({ createdAt: expect.any(String), expiresAt: expect.any(String), revokedAt: null, ipAddress: expect.any(String), userAgent: expect.anything() });
    expect(s.signIn.passwordResetRequests).toHaveLength(1);
    expect(s.usageEvents.map((e: { eventName: string }) => e.eventName)).toContain('account_registered');
    const actions = s.auditLog.map((r: { action: string }) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['auth.register', 'auth.age_attested', 'identity.create', 'consent.grant', 'admin.break_glass']));
    expect(s.auditLog.find((r: { action: string }) => r.action === 'admin.break_glass')).toEqual({ at: expect.any(String), actor: 'admin', action: 'admin.break_glass', target: 'your account', reason: 'Support ticket 123' });
    expect(Object.values(doc.meta.sections).every((m) => !(m as { truncated: boolean }).truncated)).toBe(true);

    // The listed download path works for the owner.
    res = await app.inject({ method: 'GET', url: fileEv.file.downloadPath, cookies: c });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('after-evidence bytes');

    // Round trip: post the export file AS DOWNLOADED to another account's import.
    const b = await register('import');
    res = await app.inject({ method: 'POST', url: '/identities/import', cookies: b.cookies, payload: doc });
    expect(res.statusCode).toBe(201);
    const imported = res.json().data;
    expect(imported.identity).toMatchObject({ legalFirstName: 'Dana', legalLastName: 'Rivera' });
    expect(imported.emails.map((e: { email: string }) => e.email)).toEqual(['dana.export@work.example']);
    expect(imported.phones.map((p: { phoneNumber: string }) => p.phoneNumber)).toEqual(['+15125550177']);
    expect(imported.locations[0]).toMatchObject({ city: 'Austin', state: 'TX' });
    expect(imported.properties[0]).toMatchObject({ addressLine1: '412 Oak Hollow Dr', city: 'Austin', relationship: 'own' });
    expect(imported.businesses[0]).toMatchObject({ legalName: 'Rivera Analytics LLC', state: 'TX' });
    // Re-importing the same file adds nothing new for businesses/properties/emails.
    res = await app.inject({ method: 'POST', url: '/identities/import', cookies: b.cookies, payload: doc });
    expect(res.statusCode).toBe(201);
    expect(res.json().data.properties).toHaveLength(1);
    expect(res.json().data.emails).toHaveLength(1);

    // The export is audited.
    const audit = await db.select({ action: schema.auditLogs.action }).from(schema.auditLogs).where(eq(schema.auditLogs.userId, a.id));
    expect(audit.map((r) => r.action)).toContain('account.export');
  });

  it('an account with no identity profile still exports (identity sections empty)', async () => {
    const a = await register('empty');
    const res = await app.inject({ method: 'GET', url: '/account/export', cookies: a.cookies });
    expect(res.statusCode).toBe(200);
    const s = res.json().data.sections;
    expect(s.identity).toBeNull();
    expect(s.findings).toEqual([]);
    expect(s.account.email).toBe(a.email);
  });
});
