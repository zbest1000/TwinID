import { and, eq, inArray, sql } from 'drizzle-orm';
import { db, directory, schema } from '@twinid/db';
import { config } from '../../config.js';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import { AppError, badRequest, conflict, notFound } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import type { ReqCtx } from '../auth/auth.service.js';
import { brokerContact, freshnessOf, type BrokerContact, type DirectoryRow } from './contact.js';
import type { AdminListFilter, CreateBrokerInput, PublicListFilter, UpdateBrokerInput } from './directory.schemas.js';
import { checkSource } from './monitor.service.js';
import * as repo from './directory.repo.js';
import { EMPTY_STATS, MIN_PUBLIC_REQUESTS, outcomeStats } from './stats.js';

/** Broker directory: the user-facing reads and everything staff do to maintain it. */

const { FIELD_LABEL } = directory;
type EditableField = Exclude<keyof UpdateBrokerInput, 'reason' | 'markVerified'>;

// ── Reads shared with findings / actions ──────────────────────────────────────

async function contactsFor(rows: DirectoryRow[]): Promise<BrokerContact[]> {
  const [parents, children] = await Promise.all([
    repo.byIds([...new Set(rows.map((r) => r.parentSourceId).filter((id): id is string => id !== null))]),
    repo.childrenOf(rows.map((r) => r.id)),
  ]);
  const parentById = new Map(parents.map((p) => [p.id, p]));
  return rows.map((r) =>
    brokerContact(r, {
      parent: r.parentSourceId ? parentById.get(r.parentSourceId) : null,
      children: children.filter((c) => c.parentSourceId === r.id),
    }),
  );
}

/**
 * "Who to contact" for a finding's source, or null when there is nobody to contact:
 * not a directory source, or a public record that is not removed on request.
 */
export async function contactForSource(row: DirectoryRow | null): Promise<BrokerContact | null> {
  if (!row || !repo.DIRECTORY_TYPES.includes(row.sourceType)) return null;
  if (row.sourceType !== 'broker' && !row.removalSupported) return null;
  return (await contactsFor([row]))[0]!;
}

// ── User directory ────────────────────────────────────────────────────────────

export async function listPublic(filter: PublicListFilter) {
  const { rows, total } = await repo.listPublic(filter);
  return { items: await contactsFor(rows), total };
}

export async function getPublic(id: string) {
  const row = await repo.get(id);
  if (!row) throw notFound('Broker not found.');
  const [[contact], stats] = await Promise.all([contactsFor([row]), outcomeStats(id)]);
  const s = stats.get(id);
  return {
    ...contact!,
    outcomes:
      s && s.requests >= MIN_PUBLIC_REQUESTS
        ? { requests: s.requests, verifiedGonePct: s.verifiedGonePct, medianDaysToRemoval: s.medianDaysToRemoval }
        : null,
  };
}

// ── Admin reads ───────────────────────────────────────────────────────────────

export async function summary() {
  const [counts, workbook, registry] = await Promise.all([
    repo.summary(),
    repo.lastImport('workbook'),
    repo.lastImport('ca_registry'),
  ]);
  const brief = (i: typeof workbook) =>
    i && { at: i.createdAt, retrievedAt: i.retrievedAt, sourceUrl: i.sourceUrl, sourceLabel: i.sourceLabel, counts: i.counts };
  return {
    ...counts,
    verifiedPct: counts.total > 0 ? Math.round((100 * counts.verified) / counts.total) : 0,
    staleDays: config.directory.staleDays,
    checkIntervalDays: config.directory.checkIntervalDays,
    lastImports: { workbook: brief(workbook), caRegistry: brief(registry) },
  };
}

export async function listAdmin(filter: AdminListFilter) {
  const { rows, total } = await repo.listAdmin(filter);
  const contacts = await contactsFor(rows.map((r) => r.row));
  return {
    total,
    items: rows.map(({ row, pendingSuggestions }, i) => ({
      id: row.id,
      name: row.sourceName,
      type: row.sourceType,
      website: row.baseUrl,
      optOutUrl: row.optOutUrl,
      optOutMethod: row.optOutMethod,
      contactEmails: row.contactEmails,
      priorityTier: row.priorityTier,
      scanEnabled: row.scanEnabled,
      freshness: freshnessOf(row),
      statusReason: row.statusReason,
      lastVerifiedAt: row.lastVerifiedAt,
      lastCheckedAt: row.lastCheckedAt,
      lastCheckOutcome: row.lastCheckOutcome,
      consecutiveUnchecked: row.consecutiveUnchecked,
      pendingSuggestions,
      handledBy: contacts[i]!.handledBy,
      covers: contacts[i]!.alsoCovers.length,
    })),
  };
}

export async function adminDetail(id: string) {
  const row = await repo.get(id);
  if (!row) throw notFound('Broker not found.');
  const [[contact], suggestions, checks, changes, stats, verifiedByEmail] = await Promise.all([
    contactsFor([row]),
    repo.pendingSuggestions(id),
    repo.checksFor(id),
    repo.changesFor(id),
    outcomeStats(id),
    repo.userEmail(row.verifiedByUserId),
  ]);
  // Parent ids in history and suggestions read as names.
  const refIds = new Set<string>();
  const collect = (field: string, ...values: unknown[]) => {
    if (field === 'parentSourceId') for (const v of values) if (typeof v === 'string') refIds.add(v);
  };
  for (const s of suggestions) collect(s.field, s.currentValue, s.suggestedValue);
  for (const { change } of changes) collect(change.field, change.oldValue, change.newValue);
  const names = new Map((await repo.byIds([...refIds])).map((r) => [r.id, r.sourceName]));
  const named = (field: string, v: unknown) =>
    field === 'parentSourceId' && typeof v === 'string' ? (names.get(v) ?? 'a removed record') : v;

  const { importKeys: _keys, ...record } = row;
  return {
    record: { ...record, verifiedByEmail },
    freshness: freshnessOf(row),
    contact: contact!,
    suggestions: suggestions.map((s) => ({
      id: s.id,
      field: s.field,
      label: FIELD_LABEL[s.field as directory.FactField] ?? s.field,
      current: named(s.field, row[s.field as directory.FactField]),
      suggested: named(s.field, s.suggestedValue),
      origin: s.origin,
      originLabel: directory.ORIGIN_LABEL[s.origin],
      sourceUrl: s.sourceUrl,
      retrievedAt: s.retrievedAt,
    })),
    checks,
    changes: changes.map(({ change, actorEmail }) => ({
      id: change.id,
      field: change.field,
      oldValue: named(change.field, change.oldValue),
      newValue: named(change.field, change.newValue),
      actor: change.actor,
      actorEmail,
      reason: change.reason,
      createdAt: change.createdAt,
    })),
    stats: stats.get(id) ?? EMPTY_STATS,
  };
}

// ── Admin writes ──────────────────────────────────────────────────────────────

async function audit(adminId: string, action: string, targetId: string | null, justification: string, ctx: ReqCtx) {
  await writeAudit({
    userId: adminId,
    actor: 'admin',
    action,
    targetType: 'source_registry',
    targetId,
    justification,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
}

/** A parent must be another directory record, and links must not form a loop. */
async function assertParent(parentId: string, childId: string | null): Promise<void> {
  if (parentId === childId) throw badRequest('A record cannot be its own parent.');
  const seen = new Set<string>();
  for (let id: string | null = parentId; id && !seen.has(id); ) {
    seen.add(id);
    const row = await repo.get(id);
    if (!row) throw badRequest('That parent record does not exist.');
    if (row.parentSourceId === childId && childId) {
      throw badRequest(`${row.sourceName} is already handled by this record, so it cannot be its parent.`);
    }
    id = row.parentSourceId;
  }
}

/** Checks that only make sense on the whole record, after the edit. */
function assertConsistent(r: Partial<Pick<DirectoryRow, 'optOutMethod' | 'parentSourceId' | 'removalNotes'>>): void {
  if (r.optOutMethod === 'parent_handles' && !r.parentSourceId) {
    throw badRequest('Choose the site that handles this one, or pick another method.', [
      { field: 'parentSourceId', message: 'Needed when another site handles the opt-out.' },
    ]);
  }
  if (r.removalNotes) {
    assertNoRemovalGuarantee(r.removalNotes); // users read these
    if (/\b(?:fake|random|made[- ]up|someone else['’]?s|stock)\b[^.]*\b(?:id|photo|picture|document|licen[cs]e)\b/i.test(r.removalNotes)) {
      throw badRequest('Instructions must never suggest sending a false ID or photo.', [
        { field: 'removalNotes', message: 'Remove the advice about a false ID or photo.' },
      ]);
    }
  }
}

const OPEN_SUGGESTIONS = (n: number) => `Decide the ${n} open suggestion${n === 1 ? '' : 's'} first, then mark it verified.`;

/** Editing any of these puts the contact route back to "needs a person to confirm it". */
const ROUTE_FIELDS = new Set<string>(['optOutUrl', 'optOutMethod', 'parentSourceId', 'contactEmails', 'contactUrl', 'optOutOnListing']);

function changesFrom(row: DirectoryRow | null, input: Partial<UpdateBrokerInput>): directory.FieldChange[] {
  const out: directory.FieldChange[] = [];
  for (const [key, raw] of Object.entries(input)) {
    if (key === 'reason' || key === 'markVerified' || raw === undefined) continue;
    const field = key as EditableField;
    const to = raw === '' ? null : raw;
    const from = row ? row[field] : null;
    // Exact comparison: staff may want to change http → https, which imports ignore.
    if (JSON.stringify(from ?? null) === JSON.stringify(to ?? null)) continue;
    out.push({ field: field as directory.FactField, from: from ?? null, to });
  }
  return out;
}

const staffFact = (): schema.FactProvenance => ({ origin: 'staff', sourceUrl: null, retrievedAt: new Date().toISOString() });

export async function update(adminId: string, id: string, input: UpdateBrokerInput, ctx: ReqCtx) {
  const row = await repo.get(id);
  if (!row) throw notFound('Broker not found.');
  const changes = changesFrom(row, input);
  if (changes.length === 0 && !input.markVerified) throw badRequest('Nothing changed.');
  if (input.parentSourceId) await assertParent(input.parentSourceId, id);
  if (input.sourceName && (await repo.nameTaken(input.sourceName, id))) throw conflict('Another record already has that name.');
  assertConsistent({ ...row, ...Object.fromEntries(changes.map((c) => [c.field, c.to])) } as DirectoryRow);

  if (input.markVerified) {
    // Refuse before writing anything: a half-applied "save and verify" is worse than none.
    const settled = new Set(changes.map((c) => c.field as string));
    const open = (await repo.pendingSuggestions(id)).filter((s) => !settled.has(s.field));
    if (open.length > 0) throw conflict(OPEN_SUGGESTIONS(open.length));
  }

  await db.transaction(async (tx) => {
    const by = { actor: 'staff' as const, actorUserId: adminId, reason: input.reason };
    await directory.writeFieldChanges(tx, id, changes, { ...by, provenance: staffFact() });
    const settled = changes.map((c) => c.field as string);
    // The person has just decided these fields; older suggestions for them are answered.
    if (settled.length > 0) {
      await tx
        .update(schema.directorySuggestions)
        .set({ status: 'superseded', resolvedByUserId: adminId, resolvedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(schema.directorySuggestions.sourceId, id),
            eq(schema.directorySuggestions.status, 'pending'),
            inArray(schema.directorySuggestions.field, settled),
          ),
        );
    }
    if (!input.markVerified && settled.some((f) => ROUTE_FIELDS.has(f)) && row.directoryStatus !== 'unverified') {
      await directory.writeStatus(tx, row, 'unverified', { ...by, reason: `Contact details were edited: ${input.reason}` });
    }
  });
  await audit(adminId, 'admin.broker_update', id, input.reason, ctx);
  if (input.markVerified) return verify(adminId, id, input.reason, ctx);
  return adminDetail(id);
}

export async function create(adminId: string, input: CreateBrokerInput, ctx: ReqCtx) {
  if (await repo.nameTaken(input.sourceName)) throw conflict('A record with that name already exists.');
  if (input.parentSourceId) await assertParent(input.parentSourceId, null);
  const changes = changesFrom(null, input);
  assertConsistent(input);
  const id = await db.transaction(async (tx) => {
    const values = Object.fromEntries(changes.map((c) => [c.field, c.to]));
    const [row] = await tx
      .insert(schema.sourceRegistry)
      .values({
        sourceType: 'broker',
        riskCategory: 'privacy',
        removalSupported: input.optOutMethod !== 'none_known',
        ...values,
        sourceName: input.sourceName,
        provenance: Object.fromEntries(changes.map((c) => [c.field, staffFact()])),
      })
      .returning({ id: schema.sourceRegistry.id });
    await tx.insert(schema.directoryChanges).values({
      sourceId: row!.id,
      field: 'record',
      newValue: input.sourceName,
      actor: 'staff',
      actorUserId: adminId,
      reason: input.reason,
    });
    return row!.id;
  });
  await audit(adminId, 'admin.broker_create', id, input.reason, ctx);
  return adminDetail(id);
}

/**
 * A person opened the opt-out page and confirmed the details. Accepts what the monitor
 * last saw as the new baseline.
 */
export async function verify(adminId: string, id: string, note: string | undefined, ctx: ReqCtx) {
  const row = await repo.get(id);
  if (!row) throw notFound('Broker not found.');
  const open = await repo.pendingSuggestions(id);
  if (open.length > 0) throw conflict(OPEN_SUGGESTIONS(open.length));
  const reason = note?.trim() || 'Checked by a person: the opt-out details work.';
  await db.transaction(async (tx) => {
    await directory.writeStatus(tx, row, 'verified', { actor: 'staff', actorUserId: adminId, reason }, {
      lastVerifiedAt: new Date(),
      verifiedBy: 'staff',
      verifiedByUserId: adminId,
      baselineUrl: row.observedUrl,
      baselineFingerprint: row.observedFingerprint,
      consecutiveFailures: 0,
      consecutiveUnchecked: 0,
    });
  });
  await audit(adminId, 'admin.broker_verify', id, reason, ctx);
  return adminDetail(id);
}

export async function decideSuggestion(
  adminId: string,
  id: string,
  suggestionId: string,
  input: { decision: 'accept' | 'reject'; reason?: string },
  ctx: ReqCtx,
) {
  const row = await repo.get(id);
  if (!row) throw notFound('Broker not found.');
  const accept = input.decision === 'accept';
  const field = await db.transaction(async (tx) => {
    // Claim it first: two people deciding at once must not both write.
    const [s] = await tx
      .update(schema.directorySuggestions)
      .set({ status: accept ? 'accepted' : 'rejected', resolvedByUserId: adminId, resolvedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(schema.directorySuggestions.id, suggestionId),
          eq(schema.directorySuggestions.sourceId, id),
          eq(schema.directorySuggestions.status, 'pending'),
        ),
      )
      .returning();
    if (!s) throw notFound('That suggestion was already decided.');
    const f = s.field as directory.FactField;
    const label = directory.ORIGIN_LABEL[s.origin];
    if (accept) {
      if (f === 'parentSourceId') await assertParent(s.suggestedValue as string, id);
      await directory.writeFieldChanges(tx, id, [{ field: f, from: row[f], to: s.suggestedValue }], {
        actor: 'staff',
        actorUserId: adminId,
        reason: input.reason || `Accepted the suggestion from the ${label}`,
        provenance: { origin: 'staff', sourceUrl: s.sourceUrl, retrievedAt: s.retrievedAt?.toISOString() ?? null },
      });
    } else {
      await tx.insert(schema.directoryChanges).values({
        sourceId: id,
        field: 'suggestion',
        oldValue: null,
        newValue: `Kept our ${FIELD_LABEL[f] ?? f}`,
        actor: 'staff',
        actorUserId: adminId,
        reason: input.reason || `Rejected the suggestion from the ${label}`,
      });
    }
    // Once nothing is open, the disagreement is settled; the details still need verifying.
    const [open] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.directorySuggestions)
      .where(and(eq(schema.directorySuggestions.sourceId, id), eq(schema.directorySuggestions.status, 'pending')));
    if (open!.n === 0 && row.directoryStatus === 'changed' && row.lastCheckOutcome !== 'changed') {
      await directory.writeStatus(tx, row, 'unverified', {
        actor: 'staff',
        actorUserId: adminId,
        reason: 'All suggestions decided. Open the opt-out page and mark it verified.',
      });
    } else if (accept && row.directoryStatus === 'verified' && ROUTE_FIELDS.has(f)) {
      await directory.writeStatus(tx, row, 'unverified', { actor: 'staff', actorUserId: adminId, reason: `The ${FIELD_LABEL[f]} was replaced by a suggestion.` });
    }
    return f;
  });
  await audit(adminId, `admin.broker_suggestion_${input.decision}`, id, `${FIELD_LABEL[field] ?? field}: ${input.reason || input.decision}`, ctx);
  return adminDetail(id);
}

export async function checkNow(adminId: string, id: string, ctx: ReqCtx) {
  const row = await repo.get(id);
  if (!row) throw notFound('Broker not found.');
  const verdict = await checkSource(id);
  if (!verdict) throw badRequest('This record has no opt-out link to check.');
  await audit(adminId, 'admin.broker_check', id, `Outcome: ${verdict.outcome}`, ctx);
  return { outcome: verdict.outcome, detail: verdict.detail, broker: await adminDetail(id) };
}

// ── Re-import from the workbook ───────────────────────────────────────────────

async function readWorkbook(): Promise<directory.FactSet> {
  try {
    return await directory.fetchWorkbook(config.directory.workbookUrl);
  } catch (err) {
    throw new AppError(502, 'reference_unavailable', `The workbook could not be read. ${err instanceof Error ? err.message : ''}`.trim());
  }
}

function planView(plan: directory.ImportPlan) {
  const line = (c: directory.FieldChange) => ({
    field: c.field,
    label: FIELD_LABEL[c.field],
    from: c.field === 'parentSourceId' && c.from ? 'another site' : c.from,
    to: c.parent?.label ?? c.to,
  });
  return {
    hash: plan.hash,
    sourceUrl: plan.sourceUrl,
    sourceLabel: plan.sourceLabel,
    retrievedAt: plan.retrievedAt,
    counts: plan.counts,
    added: plan.items
      .filter((i) => i.kind === 'add')
      .map((i) => ({ name: i.name, method: i.changes.find((c) => c.field === 'optOutMethod')?.to ?? null, optOutUrl: i.changes.find((c) => c.field === 'optOutUrl')?.to ?? null })),
    updated: plan.items.filter((i) => i.id && i.changes.length > 0).map((i) => ({ id: i.id, name: i.name, changes: i.changes.map(line) })),
    conflicts: plan.items
      .filter((i) => i.suggestions.some((s) => s.state === 'new'))
      .map((i) => ({ id: i.id, name: i.name, suggestions: i.suggestions.filter((s) => s.state === 'new').map(line) })),
    removed: plan.removed,
  };
}

export async function previewWorkbook() {
  return planView(await directory.previewImport(db, await readWorkbook()));
}

export async function applyWorkbook(adminId: string, hash: string, ctx: ReqCtx) {
  const set = await readWorkbook();
  let plan: directory.ImportPlan;
  try {
    plan = await directory.applyImport(db, set, { actorUserId: adminId, expectedHash: hash });
  } catch (err) {
    if (err instanceof directory.PlanChangedError) throw conflict(err.message);
    throw err;
  }
  const c = plan.counts;
  await audit(adminId, 'admin.broker_import', null, `Workbook import: ${c.added} added, ${c.updated} updated, ${c.newSuggestions} suggestions`, ctx);
  return { counts: plan.counts };
}

// ── Export ────────────────────────────────────────────────────────────────────

const EXPORT_COLUMNS = [
  'name', 'type', 'website', 'optOutUrl', 'optOutMethod', 'contactEmails', 'contactUrl', 'privacyPolicyUrl',
  'handledBy', 'requiresListingUrl', 'requiresEmailVerification', 'requiresPhoneVerification', 'requiresAccount',
  'requiresId', 'removalSupported', 'jurisdiction', 'priorityTier', 'scanEnabled', 'status', 'lastVerifiedAt',
  'verifiedBy', 'lastCheckedAt', 'lastCheckOutcome', 'lastHttpStatus', 'instructions', 'provenance',
] as const;

/** Quotes every cell; a leading = + - @ is neutralised so a spreadsheet never runs it. */
export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : Array.isArray(v) ? v.join('; ') : v instanceof Date ? v.toISOString() : String(v);
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
}

export async function exportDirectory(adminId: string, format: 'csv' | 'json', ctx: ReqCtx) {
  const rows = await repo.all();
  const contacts = await contactsFor(rows);
  const records = rows.map((r, i) => ({
    name: r.sourceName,
    type: r.sourceType,
    website: r.baseUrl,
    optOutUrl: r.optOutUrl,
    optOutMethod: r.optOutMethod,
    contactEmails: r.contactEmails,
    contactUrl: r.contactUrl,
    privacyPolicyUrl: r.privacyPolicyUrl,
    handledBy: contacts[i]!.handledBy?.name ?? null,
    requiresListingUrl: r.requiresListingUrl,
    requiresEmailVerification: r.requiresEmailVerification,
    requiresPhoneVerification: r.requiresPhoneVerification,
    requiresAccount: r.requiresAccount,
    requiresId: r.requiresId,
    removalSupported: r.removalSupported,
    jurisdiction: r.jurisdiction,
    priorityTier: r.priorityTier,
    scanEnabled: r.scanEnabled,
    status: freshnessOf(r),
    lastVerifiedAt: r.lastVerifiedAt,
    verifiedBy: r.verifiedBy,
    lastCheckedAt: r.lastCheckedAt,
    lastCheckOutcome: r.lastCheckOutcome,
    lastHttpStatus: r.lastHttpStatus,
    instructions: contacts[i]!.instructions,
    provenance: r.provenance,
  }));
  await audit(adminId, 'admin.broker_export', null, `Exported ${records.length} records as ${format}`, ctx);
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'json') {
    const body = JSON.stringify(
      { exportedAt: new Date().toISOString(), reference: directory.WORKBOOK_CREDIT, count: records.length, records },
      null,
      2,
    );
    return { body: Buffer.from(body), contentType: 'application/json; charset=utf-8', filename: `twinid-broker-directory-${stamp}.json` };
  }
  const lines = records.map((r) =>
    EXPORT_COLUMNS.map((c) =>
      csvCell(
        c === 'provenance'
          ? Object.entries(r.provenance).map(([f, p]) => `${f}: ${p.origin}`)
          : r[c],
      ),
    ).join(','),
  );
  const csv = `\uFEFF${[EXPORT_COLUMNS.map(csvCell).join(','), ...lines].join('\r\n')}\r\n`;
  return { body: Buffer.from(csv), contentType: 'text/csv; charset=utf-8', filename: `twinid-broker-directory-${stamp}.csv` };
}
