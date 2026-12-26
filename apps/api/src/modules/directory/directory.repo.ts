import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { config } from '../../config.js';
import type { AdminListFilter, PublicListFilter } from './directory.schemas.js';

/** DB reads for the broker directory. Writes go through @twinid/db's directory helpers. */

const s = schema.sourceRegistry;
export const DIRECTORY_TYPES = ['broker', 'property_record', 'business_record'];
const inDirectory = inArray(s.sourceType, DIRECTORY_TYPES);

/** Looks without an answer in a row before staff should look themselves. */
export const UNREACHABLE_STREAK = 4;

const staleBefore = () => sql`now() - make_interval(days => ${config.directory.staleDays}::int)`;
const isStale = () => sql`(${s.directoryStatus} = 'verified' AND ${s.lastVerifiedAt} < ${staleBefore()})`;
const isFresh = () => sql`(${s.directoryStatus} = 'verified' AND ${s.lastVerifiedAt} >= ${staleBefore()})`;
const pendingCount = sql<number>`(SELECT count(*)::int FROM directory_suggestions d WHERE d.source_id = "source_registry"."id" AND d.status = 'pending')`;
const unreachable = sql`${s.consecutiveUnchecked} >= ${UNREACHABLE_STREAK}`;
const needsAttention = () =>
  sql`(${s.directoryStatus} IN ('changed','broken') OR ${isStale()} OR ${unreachable} OR ${pendingCount} > 0)`;

const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
function search(q: string | undefined): SQL | undefined {
  if (!q) return undefined;
  const p = like(q);
  // "white pages" should find Whitepages.
  const squashed = like(q.toLowerCase().replace(/[^a-z0-9]+/g, '') || q);
  return or(
    ilike(s.sourceName, p),
    ilike(s.baseUrl, p),
    ilike(s.optOutUrl, p),
    sql`regexp_replace(lower(${s.sourceName}), '[^a-z0-9]+', '', 'g') LIKE ${squashed}`,
    sql`array_to_string(${s.contactEmails}, ' ') ILIKE ${p}`,
  );
}

function adminConds(f: AdminListFilter): SQL[] {
  const status: Record<NonNullable<AdminListFilter['status']>, () => SQL> = {
    attention: needsAttention,
    verified: isFresh,
    stale: isStale,
    unverified: () => eq(s.directoryStatus, 'unverified'),
    changed: () => eq(s.directoryStatus, 'changed'),
    broken: () => eq(s.directoryStatus, 'broken'),
    unreachable: () => unreachable,
    suggestions: () => sql`${pendingCount} > 0`,
  };
  const isParent = sql`EXISTS (SELECT 1 FROM source_registry c WHERE c.parent_source_id = "source_registry"."id")`;
  return [
    inDirectory,
    search(f.q),
    f.status && status[f.status](),
    f.method && (f.method === 'not_recorded' ? isNull(s.optOutMethod) : eq(s.optOutMethod, f.method)),
    f.tier && eq(s.priorityTier, f.tier),
    f.type && eq(s.sourceType, f.type),
    f.scanned !== undefined ? eq(s.scanEnabled, f.scanned) : undefined,
    f.hasEmail !== undefined ? (f.hasEmail ? sql`cardinality(${s.contactEmails}) > 0` : sql`cardinality(${s.contactEmails}) = 0`) : undefined,
    f.family !== undefined
      ? f.family
        ? sql`(${s.parentSourceId} IS NOT NULL OR ${isParent})`
        : sql`(${s.parentSourceId} IS NULL AND NOT ${isParent})`
      : undefined,
  ].filter((c): c is SQL => Boolean(c));
}

export async function listAdmin(f: AdminListFilter) {
  const where = and(...adminConds(f));
  const [rows, total] = await Promise.all([
    db
      .select({ row: s, pendingSuggestions: pendingCount })
      .from(s)
      .where(where)
      .orderBy(asc(s.priorityTier), asc(sql`lower(${s.sourceName})`), asc(s.id))
      .limit(f.limit)
      .offset(f.offset),
    db.select({ n: sql<number>`count(*)::int` }).from(s).where(where),
  ]);
  return { rows, total: total[0]?.n ?? 0 };
}

export async function listPublic(f: PublicListFilter) {
  const where = and(
    ...[
      inDirectory,
      search(f.q),
      f.scanned !== undefined ? eq(s.scanEnabled, f.scanned) : undefined,
      f.method && eq(s.optOutMethod, f.method),
    ].filter((c): c is SQL => Boolean(c)),
  );
  const [rows, total] = await Promise.all([
    db
      .select()
      .from(s)
      .where(where)
      .orderBy(asc(s.priorityTier), asc(sql`lower(${s.sourceName})`), asc(s.id))
      .limit(f.limit)
      .offset(f.offset),
    db.select({ n: sql<number>`count(*)::int` }).from(s).where(where),
  ]);
  return { rows, total: total[0]?.n ?? 0 };
}

export const all = () => db.select().from(s).where(inDirectory).orderBy(asc(sql`lower(${s.sourceName})`), asc(s.id));

/** A directory record. Provider rows (search engines, breach data) are not in the directory. */
export async function get(id: string) {
  const rows = await db.select().from(s).where(and(eq(s.id, id), inDirectory)).limit(1);
  return rows[0] ?? null;
}

export const byIds = (ids: string[]) => (ids.length ? db.select().from(s).where(inArray(s.id, ids)) : Promise.resolve([]));
export const childrenOf = (ids: string[]) =>
  ids.length ? db.select().from(s).where(inArray(s.parentSourceId, ids)) : Promise.resolve([]);

export async function nameTaken(name: string, exceptId?: string): Promise<boolean> {
  const rows = await db
    .select({ id: s.id })
    .from(s)
    .where(and(inDirectory, sql`lower(${s.sourceName}) = lower(${name})`));
  return rows.some((r) => r.id !== exceptId);
}

export async function summary() {
  const count = (cond: SQL) => sql<number>`(count(*) FILTER (WHERE ${cond}))::int`;
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      verified: count(isFresh()),
      stale: count(isStale()),
      unverified: count(sql`${s.directoryStatus} = 'unverified'`),
      changed: count(sql`${s.directoryStatus} = 'changed'`),
      broken: count(sql`${s.directoryStatus} = 'broken'`),
      unreachable: count(unreachable),
      withSuggestions: count(sql`${pendingCount} > 0`),
      needsAttention: count(needsAttention()),
      scanned: count(sql`${s.scanEnabled}`),
      lastCheckedAt: sql<string | null>`max(${s.lastCheckedAt})`,
    })
    .from(s)
    .where(inDirectory);
  return row!;
}

export async function lastImport(origin: 'workbook' | 'ca_registry') {
  const rows = await db
    .select()
    .from(schema.directoryImports)
    .where(eq(schema.directoryImports.origin, origin))
    .orderBy(desc(schema.directoryImports.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

export const checksFor = (id: string, limit = 20) =>
  db.select().from(schema.directoryChecks).where(eq(schema.directoryChecks.sourceId, id)).orderBy(desc(schema.directoryChecks.checkedAt)).limit(limit);

export const changesFor = (id: string, limit = 60) =>
  db
    .select({ change: schema.directoryChanges, actorEmail: schema.users.email })
    .from(schema.directoryChanges)
    .leftJoin(schema.users, eq(schema.directoryChanges.actorUserId, schema.users.id))
    .where(eq(schema.directoryChanges.sourceId, id))
    .orderBy(desc(schema.directoryChanges.createdAt))
    .limit(limit);

export const pendingSuggestions = (id: string) =>
  db
    .select()
    .from(schema.directorySuggestions)
    .where(and(eq(schema.directorySuggestions.sourceId, id), eq(schema.directorySuggestions.status, 'pending')))
    .orderBy(asc(schema.directorySuggestions.createdAt), asc(schema.directorySuggestions.field));

export async function userEmail(id: string | null): Promise<string | null> {
  if (!id) return null;
  const rows = await db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, id)).limit(1);
  return rows[0]?.email ?? null;
}
