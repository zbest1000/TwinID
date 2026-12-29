/**
 * Broker directory against a real Postgres: import idempotency, staff edits with history,
 * suggestions, verification, the monitor sweep, outcome stats and role gating.
 * Hermetic: every record uses a per-run name on an .example host; afterAll removes them.
 */
import 'dotenv/config';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq, inArray, like } from 'drizzle-orm';
import { db, directory, schema } from '@twinid/db';
import { buildServer } from '../../main.js';
import * as discoveryRepo from '../discovery/discovery.repo.js';
import { recordRemovalOutcome, runDirectorySweep, type PageFetcher } from './monitor.service.js';
import { outcomeStats } from './stats.js';

const COOKIE = 'twinid_session';
const stamp = Date.now().toString(36);
const T = `Dirtest${stamp}`;
const host = (n: string) => `https://${n}-${stamp}.example`;
const refUrl = `https://ref-${stamp}.example/workbook`;
const s = schema.sourceRegistry;

let app: Awaited<ReturnType<typeof buildServer>>;
const users: string[] = [];
let admin: { id: string; cookies: Record<string, string> };
let owner: { id: string; cookies: Record<string, string> };

async function register(tag: string) {
  const email = `dir_${tag}_${stamp}@example.com`;
  const res = await app.inject({ method: 'POST', url: '/auth/register', payload: { email, password: 'directory test staple battery', countryCode: 'US', ageConfirmed: true } });
  const id = res.json().data.id as string;
  users.push(id);
  await db.update(schema.users).set({ emailVerifiedAt: new Date() }).where(eq(schema.users.id, id));
  return { id, cookies: { [COOKIE]: res.cookies.find((c) => c.name === COOKIE)!.value } };
}

const entry = (n: string, over: Partial<Record<'site' | 'link' | 'contact' | 'req' | 'notes', string>> = {}) =>
  `Service: ${T} ${n}\nWebsite: ${over.site ?? host(n)}\nRemoval Link: ${over.link ?? `${host(n)}/optout`}\nPrivacy Policy: None\nContact: ${over.contact ?? `privacy@${n}-${stamp}.example`}\nRequirements: ${over.req ?? 'Online submission'}\nNotes: Private prose.\n\n`;
const book = (...entries: string[]) => directory.parseWorkbook(`(Updated May 2026)\n${entries.join('')}`, { sourceUrl: refUrl });
const get = async (n: string) => (await db.select().from(s).where(eq(s.sourceName, `${T} ${n}`)))[0]!;
const changes = (id: string) => db.select().from(schema.directoryChanges).where(eq(schema.directoryChanges.sourceId, id));
const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object, cookies = admin.cookies) => app.inject({ method, url, payload, cookies });

describe('broker directory (DB)', () => {
  beforeAll(async () => {
    app = await buildServer();
    admin = await register('admin');
    await db.update(schema.users).set({ role: 'admin' }).where(eq(schema.users.id, admin.id));
    owner = await register('owner');
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await db.delete(schema.directoryImports).where(eq(schema.directoryImports.sourceUrl, refUrl));
    if (users.length) {
      await db.delete(schema.analyticsEvents).where(inArray(schema.analyticsEvents.userId, users));
      await db.delete(schema.users).where(inArray(schema.users.id, users));
    }
    await db.delete(s).where(like(s.sourceName, `${T}%`));
    await app.close();
  });

  const first = () => book(entry('head'), entry('kid', { link: `${host('head')}/optout` }), entry('mail', { link: 'None', req: 'Email submission' }));

  it('imports, links the family, and a second run changes nothing', async () => {
    const plan = await directory.applyImport(db, first());
    expect(plan.counts).toMatchObject({ added: 3, updated: 0, families: 1 });
    const [head, kid, mail] = await Promise.all([get('head'), get('kid'), get('mail')]);
    expect(kid.parentSourceId).toBe(head.id);
    expect(kid).toMatchObject({ optOutMethod: 'parent_handles', scanEnabled: false, priorityTier: 3, directoryStatus: 'unverified' });
    expect(head).toMatchObject({ priorityTier: 2, provenance: { optOutUrl: { origin: 'workbook', sourceUrl: refUrl } } });
    expect(mail).toMatchObject({ optOutMethod: 'email', optOutUrl: null });
    expect(JSON.stringify([head, kid, mail, await changes(head.id)])).not.toContain('Private prose');

    const again = await directory.applyImport(db, first());
    expect(again.counts).toMatchObject({ added: 0, updated: 0, newSuggestions: 0, unchanged: 3 });
    expect((await get('head')).updatedAt).toEqual(head.updatedAt);
    expect((await db.select().from(schema.directoryImports).where(eq(schema.directoryImports.sourceUrl, refUrl)))).toHaveLength(1);
  });

  it('a long-tail import does not add search calls to a scan', async () => {
    expect((await discoveryRepo.listBrokers()).some((b) => b.sourceName.startsWith(T))).toBe(false);
  });

  it('admin only: users read the directory, not the console', async () => {
    const { id } = await get('head');
    for (const [m, u] of [['GET', '/admin/brokers'], ['GET', '/admin/brokers/summary'], ['GET', `/admin/brokers/${id}`], ['GET', '/admin/brokers/export'], ['POST', '/admin/brokers/import/preview'], ['POST', `/admin/brokers/${id}/verify`]] as const) {
      expect((await call(m, u, m === 'POST' ? {} : undefined, owner.cookies)).statusCode).toBe(403);
    }
    expect((await call('GET', '/brokers', undefined, {})).statusCode).toBe(401);
    const list = await call('GET', `/brokers?q=${T}`, undefined, owner.cookies);
    expect(list.headers['x-total-count']).toBe('3');
    const kid = list.json().data.find((b: { name: string }) => b.name === `${T} kid`);
    expect(kid).toMatchObject({ handledBy: { name: `${T} head` }, scanned: false, method: 'online_form', freshness: { status: 'unverified' } });
    const one = (await call('GET', `/brokers/${id}`, undefined, owner.cookies)).json().data;
    expect(one).toMatchObject({ alsoCovers: [{ name: `${T} kid` }], outcomes: null });
    expect(one).not.toHaveProperty('provenance');
    expect((await call('GET', '/brokers/not-an-id', undefined, owner.cookies)).statusCode).toBe(404);
  });

  it('an edit needs a reason, writes history and audit, and is never overwritten by an import', async () => {
    const { id } = await get('head');
    const newUrl = `${host('head')}/new-optout`;
    expect((await call('PATCH', `/admin/brokers/${id}`, { optOutUrl: newUrl })).statusCode).toBe(400);
    expect((await call('PATCH', `/admin/brokers/${id}`, { optOutUrl: 'javascript:alert(1)', reason: 'testing it' })).statusCode).toBe(400);
    expect((await call('PATCH', `/admin/brokers/${id}`, { parentSourceId: (await get('kid')).id, reason: 'make a loop' })).statusCode).toBe(400);
    expect((await call('PATCH', `/admin/brokers/${id}`, { removalNotes: 'Upload a random photo if asked for ID.', reason: 'bad advice' })).statusCode).toBe(400);

    const res = await call('PATCH', `/admin/brokers/${id}`, { optOutUrl: newUrl, reason: 'The form moved' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.record.provenance.optOutUrl.origin).toBe('staff');
    const change = (await changes(id)).find((c) => c.field === 'optOutUrl')!;
    expect(change).toMatchObject({ oldValue: `${host('head')}/optout`, newValue: newUrl, actor: 'staff', actorUserId: admin.id, reason: 'The form moved' });
    const audit = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.targetId, id));
    expect(audit.some((a) => a.action === 'admin.broker_update' && a.justification === 'The form moved')).toBe(true);

    const plan = await directory.applyImport(db, first());
    expect(plan.counts).toMatchObject({ updated: 0, newSuggestions: 1 });
    expect(await get('head')).toMatchObject({ optOutUrl: newUrl, directoryStatus: 'changed' });
    expect((await directory.applyImport(db, first())).counts).toMatchObject({ newSuggestions: 0, pendingSuggestions: 1 });
  });

  it('suggestions are decided once; verifying waits for them; a rejected one does not come back', async () => {
    const { id } = await get('head');
    expect((await call('POST', `/admin/brokers/${id}/verify`, {})).statusCode).toBe(409);
    // "Save and verify" is all or nothing.
    expect((await call('PATCH', `/admin/brokers/${id}`, { jurisdiction: 'TX', reason: 'with verify', markVerified: true })).statusCode).toBe(409);
    expect((await get('head')).jurisdiction).toBeNull();
    const detail = (await call('GET', `/admin/brokers/${id}`)).json().data;
    expect(detail.suggestions).toMatchObject([{ field: 'optOutUrl', suggested: `${host('head')}/optout`, originLabel: directory.WORKBOOK_CREDIT }]);
    const url = `/admin/brokers/${id}/suggestions/${detail.suggestions[0].id}`;
    expect((await call('POST', url, { decision: 'reject', reason: 'Old link is a 404' })).json().data.record.directoryStatus).toBe('unverified');
    expect((await call('POST', url, { decision: 'accept' })).statusCode).toBe(404);
    expect((await directory.applyImport(db, first())).counts).toMatchObject({ newSuggestions: 0, dismissedSuggestions: 1 });

    const v = (await call('POST', `/admin/brokers/${id}/verify`, { note: 'Opened the form' })).json().data;
    expect(v.record).toMatchObject({ directoryStatus: 'verified', verifiedBy: 'staff', verifiedByUserId: admin.id });
    expect(v.freshness).toBe('verified');
  });

  it('accepting a suggestion applies it', async () => {
    const { id } = await get('mail');
    await call('PATCH', `/admin/brokers/${id}`, { contactEmails: [`old@mail-${stamp}.example`], reason: 'Set by hand' });
    await directory.applyImport(db, first());
    const sugg = (await call('GET', `/admin/brokers/${id}`)).json().data.suggestions[0];
    const res = await call('POST', `/admin/brokers/${id}/suggestions/${sugg.id}`, { decision: 'accept' });
    expect(res.json().data.record.contactEmails).toEqual([`privacy@mail-${stamp}.example`]);
  });

  it('the sweep: one request per shared page, baseline, then broken only after repeated real errors', async () => {
    const [head, kid] = await Promise.all([get('head'), get('kid')]);
    await db.update(s).set({ optOutUrl: head.optOutUrl, nextCheckAt: null }).where(eq(s.id, kid.id));
    const ids = [head.id, kid.id];
    let hits = 0;
    let mode: 'ok' | 404 | 'dns' = 'ok';
    const fetcher: PageFetcher = async () => {
      hits++;
      if (mode === 'dns') throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
      return { status: mode === 'ok' ? 200 : mode, headers: {}, body: Buffer.from('<p>Opt out</p>') };
    };
    const day = 86_400_000;
    const sweep = (at: number) => runDirectorySweep({ fetcher, onlyIds: ids, now: new Date(Date.now() + at * day), sleep: async () => {} });

    expect(await sweep(0)).toMatchObject({ checked: 2, ok: 2, flagged: [] });
    expect(hits).toBe(1);
    expect((await sweep(0)).checked).toBe(0); // not due again yet
    expect(await get('head')).toMatchObject({ directoryStatus: 'verified', baselineUrl: head.optOutUrl, lastHttpStatus: 200 });
    expect((await get('kid')).directoryStatus).toBe('unverified'); // loading never verifies

    mode = 'dns';
    expect(await sweep(10)).toMatchObject({ couldNotCheck: 2, flagged: [] });
    expect(await get('head')).toMatchObject({ directoryStatus: 'verified', consecutiveFailures: 0, consecutiveUnchecked: 1, lastCheckOutcome: 'could_not_check' });

    mode = 404;
    await sweep(20);
    await sweep(30);
    expect((await get('head')).directoryStatus).toBe('verified');
    expect((await sweep(40)).flagged).toHaveLength(2);
    expect(await get('head')).toMatchObject({ directoryStatus: 'broken', consecutiveFailures: 3 });
    const attention = (await call('GET', `/admin/brokers?status=attention&q=${T}`)).json().data.map((b: { name: string }) => b.name);
    expect(attention).toEqual(expect.arrayContaining([`${T} head`, `${T} kid`]));
  });

  it('outcomes: counts what was sent and confirmed, and a confirmed removal verifies the record', async () => {
    const { id: sourceId } = await get('mail');
    const [identity] = await db.insert(schema.identities).values({ userId: owner.id }).returning();
    const at = (d: number) => new Date(Date.now() + d * 86_400_000);
    const listing = async (n: number, checks: Array<[string, number]>, simulated = false) => {
      const [f] = await db.insert(schema.findings).values({ identityId: identity!.id, sourceId, sourceUrl: `${host('mail')}/${n}`, contentType: 'broker', contentHash: `${stamp}-${n}` }).returning();
      const [a] = await db.insert(schema.actions).values({ findingId: f!.id, actionType: 'request_removal', actionStatus: 'completed', userApproved: true }).returning();
      await db.insert(schema.actionSteps).values({ actionId: a!.id, stepOrder: 1, title: 'Send', status: 'done', completedAt: at(-60) });
      for (const [status, d] of checks) await db.insert(schema.verifications).values({ findingId: f!.id, status: status as never, checkedAt: at(d) });
      if (simulated) await db.insert(schema.evidence).values({ findingId: f!.id, evidenceType: 'verification_result', storageUrl: 'inline', hash: 'h', description: 'Verification: x; SIMULATED — mock' });
    };
    await listing(1, [['verified_removed', -50]]);
    await listing(2, [['verified_removed', -40], ['reappeared', -10]]);
    await listing(3, [['still_present', -5]]);
    await listing(4, [['verified_removed', -50]], true);
    expect((await outcomeStats(sourceId)).get(sourceId)).toEqual({
      requests: 3, brokerReplied: 0, verifiedGone: 2, verifiedGonePct: 67, medianDaysToRemoval: 15, reappeared: 1, reappearedPct: 50, stillPresentOverdue: 1,
    });

    // The address was edited after that request went out, so it proves nothing about today's.
    expect(await recordRemovalOutcome(sourceId, at(-60))).toBe(false);
    expect(await recordRemovalOutcome(sourceId, at(1))).toBe(true);
    expect(await get('mail')).toMatchObject({ directoryStatus: 'verified', verifiedBy: 'automated' });
    // A record that needs a person is never auto-verified.
    expect(await recordRemovalOutcome((await get('head')).id, at(1))).toBe(false);
  });

  it('re-import: preview writes nothing, apply needs the same plan', async () => {
    const text = (extra = '') => `(Updated May 2026)\n${entry('head')}${entry('kid', { link: `${host('head')}/optout` })}${entry('mail', { link: 'None', req: 'Email submission' })}${entry('fresh')}${extra}`;
    let served = text();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(served, { status: 200 })));
    const preview = (await call('POST', '/admin/brokers/import/preview')).json().data;
    expect(preview.added.map((a: { name: string }) => a.name)).toEqual([`${T} fresh`]);
    expect(await get('fresh')).toBeUndefined();
    served = text(entry('late'));
    expect((await call('POST', '/admin/brokers/import/apply', { hash: preview.hash })).statusCode).toBe(409);
    served = text();
    const applied = await call('POST', '/admin/brokers/import/apply', { hash: preview.hash });
    expect(applied.json().data.counts.added).toBe(1);
    expect((await get('fresh')).optOutMethod).toBe('online_form');
    vi.unstubAllGlobals();
    // The live-page runs above carry the default reference URL, not this file's marker.
    await db.delete(schema.directoryImports).where(eq(schema.directoryImports.actorUserId, admin.id));
  });

  it('staff can add a broker and export the directory', async () => {
    const res = await call('POST', '/admin/brokers', { sourceName: `${T} added`, baseUrl: host('added'), optOutMethod: 'email', contactEmails: [`Privacy@added-${stamp}.example`], reason: 'Users asked for it' });
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ record: { contactEmails: [`privacy@added-${stamp}.example`], scanEnabled: false }, freshness: 'unverified' });
    expect((await call('POST', '/admin/brokers', { sourceName: `${T} ADDED`, baseUrl: host('x'), reason: 'duplicate name' })).statusCode).toBe(409);
    const csv = await call('GET', '/admin/brokers/export?format=csv');
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain(`"${T} added"`);
    const json = JSON.parse((await call('GET', '/admin/brokers/export?format=json')).body);
    expect(json.records.length).toBe(json.count);
  });
});
