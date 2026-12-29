import { eq, sql } from 'drizzle-orm';
import type { Db } from '../index.js';
import type { DirectoryActor, FactOrigin, FactProvenance } from '../schema/_shared.js';
import { directoryChanges, directoryImports, directorySuggestions } from '../schema/directory.js';
import { sourceRegistry } from '../schema/discovery.js';
import type { FactField, FactSet } from './facts.js';
import { planImport, type FieldChange, type ImportPlan, type ParentRef } from './plan.js';

/** The database, or a transaction on it. */
export type DirectoryDb = Db | Parameters<Parameters<Db['transaction']>[0]>[0];

export const ORIGIN_LABEL: Record<FactOrigin, string> = {
  curated: 'TwinID curated list',
  workbook: 'IntelTechniques Data Removal Workbook',
  ca_registry: 'California data broker registry',
  staff: 'TwinID staff',
};

export const FIELD_LABEL: Record<FactField, string> = {
  baseUrl: 'website',
  optOutUrl: 'opt-out link',
  optOutMethod: 'opt-out method',
  parentSourceId: 'parent site',
  contactEmails: 'contact email',
  contactUrl: 'contact page',
  privacyPolicyUrl: 'privacy policy link',
  requiresEmailVerification: 'email verification',
  requiresPhoneVerification: 'phone verification',
  requiresId: 'ID requirement',
  requiresAccount: 'account requirement',
  requiresListingUrl: 'listing link requirement',
  optOutOnListing: 'opt-out on the listing',
  jurisdiction: 'jurisdiction',
  removalNotes: 'instructions',
  removalSupported: 'removal support',
  priorityTier: 'priority tier',
};

type RegistryUpdate = Partial<typeof sourceRegistry.$inferInsert>;

/**
 * The one way directory fields are written: updates the row and its provenance, and
 * records one history row per field. Changing the opt-out link also restarts monitoring,
 * because the old page's baseline says nothing about the new one.
 */
export async function writeFieldChanges(
  db: DirectoryDb,
  sourceId: string,
  changes: FieldChange[],
  by: { actor: DirectoryActor; actorUserId?: string | null; reason: string; provenance?: FactProvenance },
  extra: RegistryUpdate = {},
): Promise<void> {
  const set: Record<string, unknown> = { ...extra, updatedAt: new Date() };
  for (const c of changes) set[c.field] = c.to ?? (c.field === 'contactEmails' ? [] : null);
  if (changes.some((c) => c.field === 'optOutUrl')) {
    Object.assign(set, {
      baselineUrl: null,
      baselineFingerprint: null,
      observedUrl: null,
      observedFingerprint: null,
      consecutiveFailures: 0,
      consecutiveUnchecked: 0,
      nextCheckAt: null,
    });
  }
  if (by.provenance && changes.length > 0) {
    const patch = Object.fromEntries(changes.map((c) => [c.field, by.provenance]));
    set.provenance = sql`${sourceRegistry.provenance} || ${JSON.stringify(patch)}::jsonb`;
  }
  await db.update(sourceRegistry).set(set as RegistryUpdate).where(eq(sourceRegistry.id, sourceId));
  if (changes.length > 0) {
    await db.insert(directoryChanges).values(
      changes.map((c) => ({
        sourceId,
        field: c.field,
        oldValue: c.from ?? null,
        newValue: c.to ?? null,
        actor: by.actor,
        actorUserId: by.actorUserId ?? null,
        reason: by.reason,
      })),
    );
  }
}

/** Move a record to another directory status, with the reason, in its history. */
export async function writeStatus(
  db: DirectoryDb,
  row: { id: string; directoryStatus: string },
  status: NonNullable<RegistryUpdate['directoryStatus']>,
  by: { actor: DirectoryActor; actorUserId?: string | null; reason: string },
  extra: RegistryUpdate = {},
): Promise<void> {
  await db
    .update(sourceRegistry)
    .set({ ...extra, directoryStatus: status, statusReason: by.reason, updatedAt: new Date() })
    .where(eq(sourceRegistry.id, row.id));
  await db.insert(directoryChanges).values({
    sourceId: row.id,
    field: 'directoryStatus',
    oldValue: row.directoryStatus,
    newValue: status,
    actor: by.actor,
    actorUserId: by.actorUserId ?? null,
    reason: by.reason,
  });
}

export class PlanChangedError extends Error {
  constructor() {
    super('The import no longer matches the preview: the source or the directory changed. Preview it again.');
    this.name = 'PlanChangedError';
  }
}

async function loadPlan(db: DirectoryDb, set: FactSet): Promise<ImportPlan> {
  const rows = await db.select().from(sourceRegistry).orderBy(sourceRegistry.createdAt, sourceRegistry.id);
  const suggestions = await db
    .select({
      sourceId: directorySuggestions.sourceId,
      field: directorySuggestions.field,
      origin: directorySuggestions.origin,
      status: directorySuggestions.status,
      suggestedValue: directorySuggestions.suggestedValue,
    })
    .from(directorySuggestions)
    .where(eq(directorySuggestions.origin, set.origin));
  return planImport(set, rows, suggestions);
}

/** What an import would do. Writes nothing. */
export const previewImport = (db: DirectoryDb, set: FactSet): Promise<ImportPlan> => loadPlan(db, set);

const IMPORT_LOCK_KEY = 4_201_976; // one directory import at a time

export interface ApplyOptions {
  actorUserId?: string | null;
  /** The previewed plan's hash; applying refuses if the plan is no longer the same. */
  expectedHash?: string;
}

/** Apply a set of facts. Idempotent: applying the same facts again changes nothing. */
export async function applyImport(db: Db, set: FactSet, opts: ApplyOptions = {}): Promise<ImportPlan> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${IMPORT_LOCK_KEY})`);
    const plan = await loadPlan(tx, set);
    if (opts.expectedHash && opts.expectedHash !== plan.hash) throw new PlanChangedError();

    const actor: DirectoryActor = set.origin === 'curated' ? 'seed' : 'import';
    const reason =
      set.origin === 'curated'
        ? 'Loaded from the TwinID curated list'
        : `Imported from the ${ORIGIN_LABEL[set.origin]}`;
    const provenance: FactProvenance = { origin: set.origin, sourceUrl: set.sourceUrl, retrievedAt: set.retrievedAt };
    const by = { actor, actorUserId: opts.actorUserId ?? null, reason, provenance };

    // 1. New records first, so a parent created by this import has an id.
    const newIds = new Map<string, string>();
    for (const item of plan.items) {
      if (item.id) continue;
      const facts = item.changes.filter((c) => c.field !== 'parentSourceId');
      const [row] = await tx
        .insert(sourceRegistry)
        .values({
          sourceName: item.name,
          sourceType: 'broker',
          riskCategory: 'privacy',
          ...item.onCreate,
          ...(Object.fromEntries(facts.map((c) => [c.field, c.to])) as RegistryUpdate),
          provenance: Object.fromEntries(facts.map((c) => [c.field, provenance])),
          importKeys: { [set.origin]: item.factKeys },
        })
        .returning({ id: sourceRegistry.id });
      newIds.set(item.factKeys[0]!, row!.id);
      await tx.insert(directoryChanges).values({
        sourceId: row!.id,
        field: 'record',
        oldValue: null,
        newValue: item.name,
        actor,
        actorUserId: by.actorUserId,
        reason,
      });
    }
    const idOf = (p: ParentRef | undefined) => (!p ? null : 'id' in p ? p.id : (newIds.get(p.newKey) ?? null));

    // 2. Field updates, parents and suggestions.
    for (const item of plan.items) {
      const id = item.id ?? newIds.get(item.factKeys[0]!)!;
      const changes = item.changes
        .filter((c) => item.id || c.field === 'parentSourceId')
        .map((c) => (c.field === 'parentSourceId' ? { ...c, to: idOf(c.parent) } : c));
      const extra: RegistryUpdate = {};
      if (item.id && item.newKeys.length > 0) {
        extra.importKeys = sql`${sourceRegistry.importKeys} || jsonb_build_object(${set.origin}::text, COALESCE(${sourceRegistry.importKeys} -> ${set.origin}, '[]'::jsonb) || ${JSON.stringify(item.newKeys)}::jsonb)` as never;
      }
      if (changes.length > 0 || extra.importKeys) await writeFieldChanges(tx, id, changes, by, extra);

      const fresh = item.suggestions.filter((s) => s.state === 'new');
      for (const s of fresh) {
        const suggestedValue = s.field === 'parentSourceId' ? idOf(s.parent) : s.to;
        await tx
          .insert(directorySuggestions)
          .values({
            sourceId: id,
            field: s.field,
            currentValue: s.from ?? null,
            suggestedValue,
            origin: set.origin,
            sourceUrl: set.sourceUrl,
            retrievedAt: new Date(set.retrievedAt),
          })
          .onConflictDoUpdate({
            target: [directorySuggestions.sourceId, directorySuggestions.field, directorySuggestions.origin],
            targetWhere: sql`${directorySuggestions.status} = 'pending'`,
            set: {
              currentValue: s.from ?? null,
              suggestedValue,
              sourceUrl: set.sourceUrl,
              retrievedAt: new Date(set.retrievedAt),
              updatedAt: new Date(),
            },
          });
      }
      if (fresh.length > 0) {
        const [row] = await tx.select().from(sourceRegistry).where(eq(sourceRegistry.id, id));
        // A person's verification outranks a reference; the open suggestion is the flag there.
        if (row && row.directoryStatus === 'unverified') {
          const fields = fresh.map((s) => FIELD_LABEL[s.field]).join(', ');
          await writeStatus(tx, row, 'changed', {
            actor,
            actorUserId: by.actorUserId,
            reason: `The ${ORIGIN_LABEL[set.origin]} lists other details (${fields}). A person needs to check which are right.`,
          });
        }
      }
    }

    if (plan.counts.added + plan.counts.updated + plan.counts.newSuggestions > 0) {
      await tx.insert(directoryImports).values({
        origin: set.origin,
        sourceUrl: set.sourceUrl,
        sourceLabel: set.sourceLabel,
        retrievedAt: new Date(set.retrievedAt),
        counts: plan.counts,
        actorUserId: by.actorUserId,
      });
    }
    return plan;
  });
}

/** The plan as a short console report. */
export function formatPlan(plan: ImportPlan): string {
  const c = plan.counts;
  const show = (v: unknown) => (v === null || v === undefined || v === '' ? '(none)' : Array.isArray(v) ? v.join(', ') || '(none)' : String(v));
  const lines = [
    `${ORIGIN_LABEL[plan.origin]}${plan.sourceLabel ? ` (its own date: ${plan.sourceLabel})` : ''}: ${c.entries} entries`,
    `  added ${c.added} · matched ${c.matched} (updated ${c.updated}, unchanged ${c.unchanged}, conflicts ${c.conflicts}) · family links ${c.families}`,
    `  suggestions: ${c.newSuggestions} new, ${c.pendingSuggestions} already pending, ${c.dismissedSuggestions} dismissed earlier · no longer listed: ${c.removedFromSource}`,
  ];
  for (const i of plan.items.filter((x) => x.kind === 'add')) lines.push(`  + ${i.name}`);
  for (const i of plan.items) {
    if (i.id) for (const ch of i.changes) lines.push(`  ~ ${i.name}: ${FIELD_LABEL[ch.field]} ${show(ch.from)} → ${ch.parent?.label ?? show(ch.to)}`);
    for (const s of i.suggestions.filter((x) => x.state === 'new'))
      lines.push(`  ? ${i.name}: ${FIELD_LABEL[s.field]} ours ${show(s.from)} / theirs ${s.parent?.label ?? show(s.to)}`);
  }
  for (const r of plan.removed) lines.push(`  - no longer listed: ${r.name}`);
  return lines.join('\n');
}
