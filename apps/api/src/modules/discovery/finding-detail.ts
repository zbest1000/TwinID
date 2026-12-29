import { desc, eq } from 'drizzle-orm';
import { db, schema } from '@twinid/db';

/**
 * Finding detail drawer: the extra reads it needs (risk breakdown, actions, verification
 * history) plus the pure helpers that shape matched / not-matched signals and mask the
 * snippet. Read-only.
 */

// ── Reads ────────────────────────────────────────────────────────────────────

export async function riskRowFor(findingId: string) {
  const rows = await db
    .select()
    .from(schema.riskScores)
    .where(eq(schema.riskScores.findingId, findingId))
    .orderBy(desc(schema.riskScores.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

export async function actionsFor(findingId: string) {
  return db
    .select()
    .from(schema.actions)
    .where(eq(schema.actions.findingId, findingId))
    .orderBy(desc(schema.actions.createdAt));
}

export async function verificationsFor(findingId: string) {
  return db
    .select()
    .from(schema.verifications)
    .where(eq(schema.verifications.findingId, findingId))
    .orderBy(desc(schema.verifications.checkedAt))
    .limit(50);
}

// ── Pure helpers ─────────────────────────────────────────────────────────────

export const CLOSED_ACTION_STATUSES = new Set(['completed', 'failed', 'cancelled']);

export const ENTITY_LABEL: Record<string, string> = {
  email: 'email',
  username: 'username',
  name: 'name',
  employer: 'employer',
  location: 'city',
  school: 'school',
  phone: 'phone',
  address: 'street address',
  business: 'business',
};

/**
 * Partially mask a matched identifier for display — enough for the user to recognise which of
 * their accounts a finding is about, without fully revealing it. Names/cities aren't secret and
 * help confirm ownership, so they pass through; emails/phones/usernames are masked.
 */
export function maskSignal(type: string, value: string): string {
  const v = (value ?? '').trim();
  if (!v) return v;
  if (type === 'email') {
    const [local, domain] = v.split('@');
    if (!local || !domain) return v;
    if (local.length <= 2) return `***@${domain}`;
    if (local.length <= 5) return `${local.slice(0, 2)}***@${domain}`;
    // Reveal the first AND last two chars of the local part for recognition (e.g.
    // "aguochabismark" -> "ag***rk"), keeping the middle hidden.
    return `${local.slice(0, 2)}***${local.slice(-2)}@${domain}`;
  }
  if (type === 'phone') {
    const d = v.replace(/\D/g, '');
    return d.length >= 4 ? `***-${d.slice(-4)}` : v;
  }
  if (type === 'username') return v.length > 2 ? `${v.slice(0, 2)}***` : v;
  // 'address' entities are stored already masked (house number hidden) — see maskAddress.
  return v;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Mask the user's own emails / phones inside a snippet. Phones are matched in any
 * formatting (the stored signal is E.164; the page may show "(512) 555-0199").
 * Usernames and names are left alone — they are what lets the user recognise the page.
 */
export function maskSnippet(
  snippet: string | null,
  entities: Array<{ entityType: string; entityValue: string }>,
): string | null {
  if (!snippet) return snippet;
  let out = snippet;
  for (const e of entities) {
    const value = (e.entityValue ?? '').trim();
    if (!value) continue;
    if (e.entityType === 'email') {
      out = out.replace(new RegExp(escapeRe(value), 'gi'), maskSignal('email', value));
    } else if (e.entityType === 'phone') {
      const digits = value.replace(/\D/g, '');
      if (digits.length < 7) continue;
      // National number = last 10 digits (or all of them when shorter); allow an optional
      // country prefix and any separators between digits.
      const national = digits.slice(-Math.min(10, digits.length));
      const prefix = digits.slice(0, digits.length - national.length);
      const body = national.split('').join('[\\s.\\-()]*');
      const lead = prefix ? `(?:\\+?${prefix.split('').join('[\\s.\\-()]*')}[\\s.\\-()]*)?` : '';
      out = out.replace(new RegExp(`${lead}\\(?${body}`, 'g'), maskSignal('phone', value));
    }
  }
  return out;
}

export interface SignalView {
  type: string;
  label: string;
  /** Masked for emails / phones / usernames. */
  value: string;
}

/** The distinct (masked) signals that matched a finding — so the user can confirm it's theirs. */
export function matchedSignalsFor(
  entities: Array<{ entityType: string; entityValue: string }>,
  max = Infinity,
): SignalView[] {
  const seen = new Set<string>();
  const out: SignalView[] = [];
  for (const e of entities) {
    const value = maskSignal(e.entityType, e.entityValue);
    const key = `${e.entityType}:${value}`;
    if (!value || seen.has(key)) continue;
    seen.add(key);
    out.push({ type: e.entityType, label: ENTITY_LABEL[e.entityType] ?? e.entityType, value });
  }
  return out.slice(0, max);
}

/** Which kinds of detail the user has on their profile. */
export interface ProfileSignalTypes {
  name: boolean;
  email: boolean;
  phone: boolean;
  username: boolean;
  employer: boolean;
  location: boolean;
  school: boolean;
  /** Only passed for property / business record findings (noise on ordinary web pages). */
  address?: boolean;
  business?: boolean;
}

const UNMATCHED_ORDER: Array<keyof ProfileSignalTypes> = [
  'email',
  'phone',
  'username',
  'name',
  'address',
  'business',
  'employer',
  'location',
  'school',
];

/**
 * Details the user HAS on their profile that did NOT appear in this result. This is
 * absence of evidence, not a contradiction: the page simply doesn't show them. It is the
 * honest counterweight to `matchedSignals` ("matched on name — but not your email,
 * employer or city").
 */
export function unmatchedSignalsFor(
  entities: Array<{ entityType: string }>,
  profile: ProfileSignalTypes,
): Array<{ type: string; label: string; detail: string }> {
  const matched = new Set(entities.map((e) => e.entityType));
  return UNMATCHED_ORDER.filter((t) => profile[t] && !matched.has(t)).map((t) => {
    const label = ENTITY_LABEL[t] ?? t;
    return { type: t, label, detail: `Your ${label} does not appear in this result.` };
  });
}

export function explainEntities(entities: Array<{ entityType: string }>): string {
  const parts = Array.from(new Set(entities.map((e) => ENTITY_LABEL[e.entityType] ?? e.entityType)));
  return parts.length ? `Matched on ${parts.join(' + ')}` : 'Matched on weak signals';
}
