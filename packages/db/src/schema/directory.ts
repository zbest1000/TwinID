import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import {
  type DirectoryActor,
  type DirectoryCheckOutcome,
  type FactOrigin,
  primaryId,
  timestamps,
} from './_shared.js';
import { sourceRegistry } from './discovery.js';
import { users } from './identity.js';

/**
 * Broker directory companions to `source_registry`: what changed and why, what an
 * import suggests but a person must decide, every automated check, and every import.
 * None of these hold personal data — they describe companies, not users.
 */

/** Append-only: one row per field per change. */
export const directoryChanges = pgTable('directory_changes', {
  id: primaryId(),
  sourceId: uuid('source_id')
    .notNull()
    .references(() => sourceRegistry.id, { onDelete: 'cascade' }),
  field: text('field').notNull(),
  oldValue: jsonb('old_value'),
  newValue: jsonb('new_value'),
  actor: text('actor').$type<DirectoryActor>().notNull(),
  actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  reason: text('reason').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  sourceIdx: index('idx_directory_changes_source').on(t.sourceId, t.createdAt),
}));

/** A reference disagrees with a value we hold. Both are kept until a person picks one. */
export const directorySuggestions = pgTable('directory_suggestions', {
  id: primaryId(),
  sourceId: uuid('source_id')
    .notNull()
    .references(() => sourceRegistry.id, { onDelete: 'cascade' }),
  field: text('field').notNull(),
  currentValue: jsonb('current_value'), // our value when the difference was found
  suggestedValue: jsonb('suggested_value').notNull(),
  origin: text('origin').$type<FactOrigin>().notNull(),
  sourceUrl: text('source_url'),
  retrievedAt: timestamp('retrieved_at', { withTimezone: true }),
  status: text('status').$type<'pending' | 'accepted' | 'rejected' | 'superseded'>().default('pending').notNull(),
  resolvedByUserId: uuid('resolved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  ...timestamps,
}, (t) => ({
  // One open suggestion per field per reference; re-imports replace it, never pile up.
  onePending: uniqueIndex('idx_directory_suggestions_pending')
    .on(t.sourceId, t.field, t.origin)
    .where(sql`${t.status} = 'pending'`),
}));

/** One row per automated look at an opt-out page. */
export const directoryChecks = pgTable('directory_checks', {
  id: primaryId(),
  sourceId: uuid('source_id')
    .notNull()
    .references(() => sourceRegistry.id, { onDelete: 'cascade' }),
  outcome: text('outcome').$type<DirectoryCheckOutcome>().notNull(),
  url: text('url').notNull(),
  httpStatus: integer('http_status'),
  finalUrl: text('final_url'),
  fingerprint: text('fingerprint'),
  detail: text('detail'),
  checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  sourceIdx: index('idx_directory_checks_source').on(t.sourceId, t.checkedAt),
}));

/** One row per applied import that changed something. */
export const directoryImports = pgTable('directory_imports', {
  id: primaryId(),
  origin: text('origin').$type<FactOrigin>().notNull(),
  sourceUrl: text('source_url'),
  sourceLabel: text('source_label'), // the reference's own "updated" date, when it states one
  retrievedAt: timestamp('retrieved_at', { withTimezone: true }).notNull(),
  counts: jsonb('counts').$type<Record<string, number>>().notNull(),
  actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
