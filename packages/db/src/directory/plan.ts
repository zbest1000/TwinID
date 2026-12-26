import { createHash } from 'node:crypto';
import type { FactOrigin, FactProvenance } from '../schema/_shared.js';
import type { sourceRegistry } from '../schema/discovery.js';
import { FACT_FIELDS, isTierOne, type BrokerFact, type FactField, type FactSet } from './facts.js';
import { hostKey, nameKey, urlKey } from './normalize.js';

/**
 * Turns a set of facts into a plan: what to add, fill, update, and what to ask a person
 * about. Pure, so the same plan backs the CLI diff, the admin preview and the tests.
 *
 * Rules, in order, for each fact that differs from what we hold:
 *  - the record was verified by staff, or the field was edited by staff → suggestion;
 *  - the field is empty → fill it;
 *  - the field came from this same reference → update it (unless ours is newer);
 *  - otherwise two references disagree → suggestion, and the record needs review.
 * The curated seed never raises suggestions: it only fills gaps and refreshes its own.
 */

export type DirectoryRow = typeof sourceRegistry.$inferSelect;
export type ExistingRow = Pick<
  DirectoryRow,
  'id' | 'sourceName' | 'sourceType' | 'provenance' | 'importKeys' | 'verifiedBy' | 'verifiedByUserId' | 'directoryStatus' | FactField
>;

export interface ExistingSuggestion {
  sourceId: string;
  field: string;
  origin: FactOrigin;
  status: string;
  suggestedValue: unknown;
}

/** A parent that may not exist yet. Resolved to an id when the plan is applied. */
export type ParentRef = { id: string; label: string } | { newKey: string; label: string };

export interface FieldChange {
  field: FactField;
  from: unknown;
  to: unknown;
  /** Set for parentSourceId instead of a bare id. */
  parent?: ParentRef;
}
export interface PlannedSuggestion extends FieldChange {
  state: 'new' | 'pending' | 'dismissed';
}
export interface PlanItem {
  kind: 'add' | 'update' | 'conflict' | 'unchanged';
  id: string | null;
  name: string;
  factKeys: string[];
  changes: FieldChange[];
  suggestions: PlannedSuggestion[];
  /** Entry keys not yet recorded on the row (bookkeeping, not a change of facts). */
  newKeys: string[];
  onCreate?: BrokerFact['onCreate'];
}
export interface ImportPlan {
  origin: FactOrigin;
  sourceUrl: string | null;
  sourceLabel: string | null;
  retrievedAt: string;
  items: PlanItem[];
  /** Records that used to be in this reference and no longer are. Reported, never deleted. */
  removed: Array<{ id: string; name: string }>;
  families: Array<{ child: string; parent: string }>;
  counts: {
    entries: number;
    matched: number;
    added: number;
    updated: number;
    unchanged: number;
    conflicts: number;
    newSuggestions: number;
    pendingSuggestions: number;
    dismissedSuggestions: number;
    removedFromSource: number;
    families: number;
  };
  /** Identifies the content of the plan, so "apply" can prove it is what was previewed. */
  hash: string;
}

const RECORD_TYPES = new Set(['property_record', 'business_record']);
const DIRECTORY_TYPES = new Set(['broker', ...RECORD_TYPES]);
const URL_FIELDS = new Set<FactField>(['optOutUrl', 'contactUrl', 'privacyPolicyUrl']);

export const isEmptyValue = (v: unknown): boolean =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

export function sameValue(field: FactField, a: unknown, b: unknown): boolean {
  if (isEmptyValue(a) && isEmptyValue(b)) return true;
  if (field === 'baseUrl') return hostKey(a as string) === hostKey(b as string);
  if (URL_FIELDS.has(field)) return !!a && !!b && urlKey(a as string) === urlKey(b as string);
  if (Array.isArray(a) && Array.isArray(b)) return [...a].sort().join('\n') === [...b].sort().join('\n');
  return a === b;
}

/** Several entries of one reference can describe one record (four Epsilon divisions). */
function mergeFacts(facts: BrokerFact[]): BrokerFact {
  const [first, ...rest] = facts;
  const merged: BrokerFact = { ...first! };
  for (const f of rest) {
    merged.contactEmails = [...new Set([...(merged.contactEmails ?? []), ...(f.contactEmails ?? [])])];
    for (const k of Object.keys(f) as Array<keyof BrokerFact>) {
      if (isEmptyValue(merged[k]) && !isEmptyValue(f[k])) (merged as unknown as Record<string, unknown>)[k] = f[k];
    }
  }
  return merged;
}

type Target = { row: ExistingRow } | { newKey: string };

function matchFacts(facts: BrokerFact[], rows: ExistingRow[], origin: FactOrigin): Map<string, Target> {
  const usable = rows.filter((r) => DIRECTORY_TYPES.has(r.sourceType));
  const byImportKey = new Map<string, ExistingRow>();
  const byName = new Map<string, ExistingRow>();
  const byHost = new Map<string, ExistingRow>();
  for (const r of usable) {
    for (const k of r.importKeys[origin] ?? []) byImportKey.set(k, r);
    const n = nameKey(r.sourceName);
    if (!byName.has(n)) byName.set(n, r);
    const h = hostKey(r.baseUrl);
    if (h && !byHost.has(h)) byHost.set(h, r);
  }

  const targets = new Map<string, Target>();
  const claimed = new Set<string>();
  for (const f of facts) {
    const row = byImportKey.get(f.key) ?? byName.get(nameKey(f.name));
    if (row) {
      targets.set(f.key, { row });
      claimed.add(row.id);
    }
  }
  const newByHost = new Map<string, string>();
  for (const f of facts) {
    if (targets.has(f.key)) continue;
    const h = hostKey(f.baseUrl);
    const row = h ? byHost.get(h) : undefined;
    // A second entry for a site we already matched is the same record only if it brings
    // no opt-out link of its own; with one it is a separate opt-out and a separate record.
    if (row && (!claimed.has(row.id) || !f.optOutUrl)) {
      targets.set(f.key, { row });
      claimed.add(row.id);
      continue;
    }
    const sibling = h && !row ? newByHost.get(h) : undefined;
    if (sibling && !f.optOutUrl) {
      targets.set(f.key, { newKey: sibling });
      continue;
    }
    targets.set(f.key, { newKey: f.key });
    if (h && !newByHost.has(h)) newByHost.set(h, f.key);
  }
  return targets;
}

export function planImport(set: FactSet, rows: ExistingRow[], suggestions: ExistingSuggestion[] = []): ImportPlan {
  const { origin } = set;
  const targets = matchFacts(set.facts, rows, origin);
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const factByKey = new Map(set.facts.map((f) => [f.key, f]));

  const groups = new Map<string, { row: ExistingRow | null; facts: BrokerFact[] }>();
  for (const f of set.facts) {
    const t = targets.get(f.key)!;
    const gid = 'row' in t ? t.row.id : `new:${t.newKey}`;
    const g = groups.get(gid) ?? { row: 'row' in t ? t.row : null, facts: [] };
    g.facts.push(f);
    groups.set(gid, g);
  }

  const parentRef = (f: BrokerFact, self: string | null): ParentRef | null => {
    const t = f.parentKey ? targets.get(f.parentKey) : undefined;
    if (!t) return null;
    if ('newKey' in t) return { newKey: t.newKey, label: factByKey.get(t.newKey)!.name };
    if (t.row.id === self) return null;
    // Never close a loop through links that already exist.
    const seen = new Set<string>();
    for (let p: ExistingRow | undefined = t.row; p?.parentSourceId && !seen.has(p.id); p = rowById.get(p.parentSourceId)) {
      if (p.parentSourceId === self) return null;
      seen.add(p.id);
    }
    return { id: t.row.id, label: t.row.sourceName };
  };
  const parentKeys = new Set(set.facts.map((f) => f.parentKey).filter(Boolean));

  const items: PlanItem[] = [];
  for (const { row, facts } of groups.values()) {
    const fact = mergeFacts(facts);
    const factKeys = facts.map((f) => f.key);
    const parent = parentRef(fact, row?.id ?? null);
    const incoming = { ...fact, parentSourceId: undefined as unknown } as Record<string, unknown>;
    if (fact.parentKey !== undefined) {
      incoming.parentSourceId = parent ? ('id' in parent ? parent.id : `new:${parent.newKey}`) : null;
    }

    if (!row) {
      const tier = fact.priorityTier ?? (isTierOne(fact.name) ? 1 : factKeys.some((k) => parentKeys.has(k)) ? 2 : 3);
      const values = { ...incoming, priorityTier: tier, removalSupported: fact.removalSupported ?? fact.optOutMethod !== 'none_known' };
      items.push({
        kind: 'add',
        id: null,
        name: fact.name,
        factKeys,
        newKeys: factKeys,
        suggestions: [],
        changes: FACT_FIELDS.filter((k) => !isEmptyValue(values[k as keyof typeof values])).map((field) => ({
          field,
          from: null,
          to: values[field as keyof typeof values],
          ...(field === 'parentSourceId' && parent ? { parent } : {}),
        })),
        onCreate: { scanEnabled: tier === 1, ...fact.onCreate },
      });
      continue;
    }

    const changes: FieldChange[] = [];
    const planned: PlannedSuggestion[] = [];
    // Stays true after a later automated verification: a person has vouched for this record.
    const staffVerified = row.verifiedByUserId !== null || row.verifiedBy === 'staff';
    const isRecord = RECORD_TYPES.has(row.sourceType);
    for (const field of FACT_FIELDS) {
      const to = incoming[field];
      if (to === undefined) continue;
      const from = row[field];
      if (sameValue(field, from, to)) continue;
      const change: FieldChange = { field, from, to, ...(field === 'parentSourceId' && parent ? { parent } : {}) };
      const prov: FactProvenance | undefined = row.provenance[field];
      const owner: FactOrigin = prov?.origin ?? 'curated';
      const mine = owner === origin && !staffVerified;
      // "Handled by X" only makes sense together with X's link and method: if a person has
      // to decide those, the parent waits for the same decision.
      const undecided = field === 'parentSourceId' && planned.some((p) => p.field === 'optOutUrl' || p.field === 'optOutMethod');
      const vacant = isEmptyValue(from) || (field === 'optOutOnListing' && from === false);

      if (isEmptyValue(to)) {
        // The reference stopped listing it: withdraw only what it gave us.
        if (prov && mine && field !== 'removalSupported' && field !== 'priorityTier') changes.push(change);
        continue;
      }
      if (field === 'optOutOnListing' && to === false) {
        if (prov && mine) changes.push(change);
        continue;
      }
      if (origin === 'curated') {
        if (mine || (vacant && owner !== 'staff' && !staffVerified)) changes.push(change);
        continue;
      }
      // Property / business sources: whether anything can be removed is a judgement we
      // publish, so outside facts there always go through a person.
      if (vacant && owner !== 'staff' && !staffVerified && !isRecord && !undecided) {
        changes.push(change);
        continue;
      }
      if (mine) {
        if (!prov?.retrievedAt || prov.retrievedAt <= set.retrievedAt) changes.push(change);
        continue;
      }
      const prior = suggestions.filter((s) => s.sourceId === row.id && s.field === field && s.origin === origin);
      const same = (s: ExistingSuggestion) => sameValue(field, s.suggestedValue, to);
      const state = prior.some((s) => s.status === 'pending' && same(s))
        ? 'pending'
        : prior.some((s) => s.status === 'rejected' && same(s))
          ? 'dismissed'
          : 'new';
      planned.push({ ...change, state });
    }
    const known = new Set(row.importKeys[origin] ?? []);
    items.push({
      kind: planned.some((s) => s.state === 'new') ? 'conflict' : changes.length ? 'update' : 'unchanged',
      id: row.id,
      name: row.sourceName,
      factKeys,
      newKeys: factKeys.filter((k) => !known.has(k)),
      changes,
      suggestions: planned,
    });
  }

  const present = new Set(set.facts.map((f) => f.key));
  const removed = rows
    .filter((r) => (r.importKeys[origin]?.length ?? 0) > 0 && !r.importKeys[origin]!.some((k) => present.has(k)))
    .map((r) => ({ id: r.id, name: r.sourceName }));
  const label = (key: string) => {
    const t = targets.get(key)!;
    return 'row' in t ? t.row.sourceName : factByKey.get(t.newKey)!.name;
  };
  const families = set.facts
    .filter((f) => f.parentKey && targets.has(f.parentKey))
    .map((f) => ({ child: label(f.key), parent: label(f.parentKey!) }))
    .filter((f) => f.child !== f.parent);

  const state = (s: PlannedSuggestion['state']) =>
    items.reduce((n, i) => n + i.suggestions.filter((x) => x.state === s).length, 0);
  const of = (k: PlanItem['kind']) => items.filter((i) => i.kind === k).length;
  const counts = {
    entries: set.facts.length,
    matched: items.filter((i) => i.id).length,
    added: of('add'),
    updated: items.filter((i) => i.id && i.changes.length > 0).length,
    unchanged: of('unchanged'),
    conflicts: of('conflict'),
    newSuggestions: state('new'),
    pendingSuggestions: state('pending'),
    dismissedSuggestions: state('dismissed'),
    removedFromSource: removed.length,
    families: families.length,
  };
  const hash = createHash('sha256')
    .update(JSON.stringify(items.filter((i) => i.kind !== 'unchanged').map((i) => [i.id, i.factKeys, i.changes, i.suggestions])))
    .digest('hex')
    .slice(0, 32);
  return {
    origin,
    sourceUrl: set.sourceUrl,
    sourceLabel: set.sourceLabel,
    retrievedAt: set.retrievedAt,
    items,
    removed,
    families,
    counts,
    hash,
  };
}
