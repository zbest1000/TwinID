/**
 * Account deletion must remove the account's files from object storage, not just its
 * rows — and a storage failure must never leave an orphaned file (a stored object no
 * row points at any more). Also: user-initiated résumé delete removes the object,
 * downloads are owner-only, and nothing can sign in once the account is purged.
 *
 * Uses FakeStorageService (records deletes, can fail on demand) in place of S3/MinIO.
 */
import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, or } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { buildServer } from '../../main.js';
import { FakeStorageService } from '../../shared/storage/fake-storage.js';
import { setStorageServiceForTests } from '../../shared/storage/storage.service.js';
import * as accountService from './account.service.js';

const COOKIE = 'twinid_session';
const stamp = Date.now();
const password = 'purge-files horse battery staple';

let app: Awaited<ReturnType<typeof buildServer>>;
const storage = new FakeStorageService();
const created: string[] = [];

async function register(tag: string) {
  const email = `purge_files_${tag}_${stamp}@example.com`;
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password, countryCode: 'US', ageConfirmed: true },
  });
  expect(res.statusCode).toBe(201);
  const id = res.json().data.id as string;
  created.push(id);
  await db.update(schema.users).set({ emailVerifiedAt: new Date() }).where(eq(schema.users.id, id));
  const cookies = { [COOKIE]: res.cookies.find((c) => c.name === COOKIE)!.value };
  const ident = await db.insert(schema.identities).values({ userId: id, legalFirstName: 'Purge', legalLastName: 'Files' }).returning();
  const [finding] = await db
    .insert(schema.findings)
    .values({ identityId: ident[0]!.id, sourceUrl: `https://broker.example/p/${tag}`, contentHash: `purge-files-${tag}-${stamp}` })
    .returning();
  return { id, email, cookies, identityId: ident[0]!.id, findingId: finding!.id };
}

/** Seeds every kind of stored file + every non-file evidence value for one account. */
async function seedFiles(acct: Awaited<ReturnType<typeof register>>) {
  const resume = await storage.put(`resume/${acct.identityId}`, Buffer.from('%PDF resume'), 'application/pdf');
  const upload = await storage.put(`evidence/${acct.findingId}`, Buffer.from('png bytes'), 'image/png');
  const snapshot = await storage.put('snapshots', Buffer.from('<html>listing</html>'), 'text/html');
  const [doc] = await db
    .insert(schema.identityDocuments)
    .values({ identityId: acct.identityId, documentType: 'resume', fileUrl: resume.key, extractionStatus: 'parsed' })
    .returning();
  const ev = await db
    .insert(schema.evidence)
    .values([
      { findingId: acct.findingId, evidenceType: 'screenshot_after', storageUrl: upload.key, hash: upload.hash },
      { findingId: acct.findingId, evidenceType: 'screenshot_before', storageUrl: snapshot.key, hash: snapshot.hash },
      // Not files: must be ignored (never "deleted", never block the purge).
      { findingId: acct.findingId, evidenceType: 'request_copy', storageUrl: 'inline', hash: 'h1' },
      { findingId: acct.findingId, evidenceType: 'screenshot_after', storageUrl: 'user-note', hash: 'h2' },
      { findingId: acct.findingId, evidenceType: 'screenshot_after', storageUrl: 'https://broker.example/confirmation', hash: 'h3' },
      { findingId: acct.findingId, evidenceType: 'screenshot_before', storageUrl: 'not-captured', hash: 'h4' },
      { findingId: acct.findingId, evidenceType: 'screenshot_before', storageUrl: 'mock-s3://twinid-evidence/abc.png', hash: 'h5' },
    ])
    .returning();
  return { keys: [resume.key, upload.key, snapshot.key], docId: doc!.id, uploadEvidenceId: ev[0]!.id, inlineEvidenceId: ev[2]!.id };
}

/** Every object in storage must be referenced by some row (no orphans). */
async function orphanedKeys(): Promise<string[]> {
  const keys = [...storage.objects.keys()];
  if (keys.length === 0) return [];
  const docRefs = await db.select({ k: schema.identityDocuments.fileUrl }).from(schema.identityDocuments).where(inArray(schema.identityDocuments.fileUrl, keys));
  const evRefs = await db.select({ k: schema.evidence.storageUrl }).from(schema.evidence).where(inArray(schema.evidence.storageUrl, keys));
  const referenced = new Set([...docRefs, ...evRefs].map((r) => r.k));
  return keys.filter((k) => !referenced.has(k));
}

/** Test cleanup the same way the purge does it: objects first, then rows. */
async function cleanup() {
  storage.failDelete = null;
  for (const id of created.splice(0)) {
    const k = await accountService.listStoredObjectKeys(id);
    for (const key of [...k.resume, ...k.evidence]) await storage.delete(key);
    await db.delete(schema.analyticsEvents).where(eq(schema.analyticsEvents.userId, id));
    await db.delete(schema.users).where(eq(schema.users.id, id));
  }
}

async function expire(userId: string) {
  await accountService.scheduleDeletion(userId, {});
  await db.update(schema.users).set({ deletionScheduledAt: new Date(Date.now() - 1000) }).where(eq(schema.users.id, userId));
}

describe('account purge removes stored files', () => {
  beforeAll(async () => {
    setStorageServiceForTests(storage);
    app = await buildServer();
  });
  afterAll(async () => {
    await cleanup();
    setStorageServiceForTests(undefined);
    await app.close();
  });

  it('finds every stored key of the account (résumé, uploads, snapshots) and nothing else', async () => {
    const a = await register('keys');
    const { keys } = await seedFiles(a);
    const found = await accountService.listStoredObjectKeys(a.id);
    expect([...found.resume, ...found.evidence].sort()).toEqual([...keys].sort());
  });

  it('a storage failure defers the purge: rows kept, no orphan; the retry deletes every object, then the rows', async () => {
    const a = await register('fail');
    const other = await register('bystander');
    const mine = await seedFiles(a);
    const theirs = await seedFiles(other);
    await expire(a.id);

    // One object cannot be deleted: the account must NOT be purged.
    storage.failDelete = (k) => k === mine.keys[1];
    await accountService.purgeExpiredAccounts();
    const still = await db.select().from(schema.users).where(eq(schema.users.id, a.id));
    expect(still).toHaveLength(1);
    expect(await accountService.listStoredObjectKeys(a.id)).toEqual({ resume: [mine.keys[0]], evidence: expect.arrayContaining([mine.keys[1], mine.keys[2]]) });
    expect(storage.objects.has(mine.keys[1]!)).toBe(true);
    expect(await orphanedKeys()).toEqual([]);

    // Storage is back: the retry finishes (already-deleted keys are fine).
    storage.failDelete = null;
    await accountService.purgeExpiredAccounts();
    expect(await db.select().from(schema.users).where(eq(schema.users.id, a.id))).toHaveLength(0);
    for (const k of mine.keys) expect(storage.objects.has(k)).toBe(false);
    expect(await orphanedKeys()).toEqual([]);
    // Non-file evidence values were never sent to storage.
    expect(storage.deleteCalls.some((k) => !k.includes('/'))).toBe(false);
    expect(storage.deleteCalls.some((k) => k.includes('://'))).toBe(false);
    // Another account's files are untouched.
    for (const k of theirs.keys) expect(storage.objects.has(k)).toBe(true);

    // Audit: counts only — no keys, no personal data.
    const purgedRows = await db
      .select()
      .from(schema.auditLogs)
      .where(eq(schema.auditLogs.userId, a.id));
    const purged = purgedRows.find((r) => r.action === 'account.purged');
    expect(purged?.justification).toMatch(/stored files deleted: 3 \(resume 1, evidence 2\)/);
    for (const k of mine.keys) expect(JSON.stringify(purged)).not.toContain(k.split('/').pop()!);
    expect(purged?.justification).not.toMatch(/resume\/|evidence\/|snapshots\//);
    expect(JSON.stringify(purgedRows)).not.toContain(a.email);
  });

  it('nothing can sign in or cancel after the purge', async () => {
    const a = await register('login');
    await expire(a.id);
    await accountService.purgeExpiredAccounts();
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: a.email, password } });
    expect(login.statusCode).toBe(401);
    const cancel = await app.inject({ method: 'POST', url: '/account/delete/cancel', payload: { email: a.email, password } });
    expect(cancel.statusCode).toBe(401);
    const me = await app.inject({ method: 'GET', url: '/auth/me', cookies: a.cookies });
    expect(me.statusCode).toBe(401);
    const sessions = await db.select().from(schema.authSessions).where(eq(schema.authSessions.userId, a.id));
    expect(sessions).toHaveLength(0);
  });
});

describe('user-initiated deletes and downloads', () => {
  beforeAll(async () => {
    setStorageServiceForTests(storage);
    app = await buildServer();
  });
  afterAll(async () => {
    await cleanup();
    setStorageServiceForTests(undefined);
    await app.close();
  });

  it('deleting a résumé removes the stored object; a storage failure keeps the row and the file (503)', async () => {
    const a = await register('resume');
    const s = await seedFiles(a);
    const resumeKey = s.keys[0]!;

    storage.failDelete = (k) => k === resumeKey;
    let res = await app.inject({ method: 'POST', url: `/identities/document/delete?id=${s.docId}`, cookies: a.cookies });
    expect(res.statusCode).toBe(503);
    expect(await db.select().from(schema.identityDocuments).where(eq(schema.identityDocuments.id, s.docId))).toHaveLength(1);
    expect(storage.objects.has(resumeKey)).toBe(true);

    storage.failDelete = null;
    res = await app.inject({ method: 'POST', url: `/identities/document/delete?id=${s.docId}`, cookies: a.cookies });
    expect(res.statusCode).toBe(200);
    expect(await db.select().from(schema.identityDocuments).where(eq(schema.identityDocuments.id, s.docId))).toHaveLength(0);
    expect(storage.objects.has(resumeKey)).toBe(false);
    expect(await orphanedKeys()).toEqual([]);
  });

  it('evidence and résumé files download for their owner only, as attachments', async () => {
    const a = await register('dl_owner');
    const b = await register('dl_other');
    const s = await seedFiles(a);

    let res = await app.inject({ method: 'GET', url: `/evidence/${s.uploadEvidenceId}/file`, cookies: a.cookies });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('png bytes');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="twinid-evidence-/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');

    res = await app.inject({ method: 'GET', url: `/identities/documents/${s.docId}/file`, cookies: a.cookies });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');

    // Another account, a non-file evidence row, and anonymous callers get nothing.
    res = await app.inject({ method: 'GET', url: `/evidence/${s.uploadEvidenceId}/file`, cookies: b.cookies });
    expect(res.statusCode).toBe(404);
    res = await app.inject({ method: 'GET', url: `/identities/documents/${s.docId}/file`, cookies: b.cookies });
    expect(res.statusCode).toBe(404);
    res = await app.inject({ method: 'GET', url: `/evidence/${s.inlineEvidenceId}/file`, cookies: a.cookies });
    expect(res.statusCode).toBe(404);
    res = await app.inject({ method: 'GET', url: `/evidence/${s.uploadEvidenceId}/file` });
    expect(res.statusCode).toBe(401);

    const audit = await db
      .select({ action: schema.auditLogs.action })
      .from(schema.auditLogs)
      .where(or(eq(schema.auditLogs.targetId, s.uploadEvidenceId), eq(schema.auditLogs.targetId, s.docId)));
    expect(audit.map((r) => r.action)).toEqual(expect.arrayContaining(['evidence.download', 'identity.document.download']));
  });
});
