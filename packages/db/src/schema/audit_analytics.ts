import { bigserial, index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { auditActorEnum, labelEnum, primaryId, timestamps } from './_shared.js';
import { findings } from './discovery.js';

/**
 * Append-only, tamper-evident audit log.
 * Each row hashes (prev_hash + canonical row payload) into row_hash, forming a chain.
 * The repository layer computes row_hash; the table must never be UPDATEd or DELETEd.
 * Records: login, identity changes, discovery start, finding review, action approval,
 * evidence access, report export, admin access (break-glass w/ justification),
 * account deletion, consent changes.
 */
export const auditLogs = pgTable('audit_logs', {
  id: primaryId(),
  // Monotonic ordering for deterministic chain verification (ties on created_at
  // are otherwise unorderable). Append-only; never reset.
  seq: bigserial('seq', { mode: 'number' }).notNull(),
  userId: uuid('user_id'),
  identityId: uuid('identity_id'),
  actor: auditActorEnum('actor').notNull(),
  action: text('action').notNull(),
  targetType: text('target_type'),
  targetId: text('target_id'),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  justification: text('justification'), // required for admin break-glass
  prevHash: text('prev_hash'),
  rowHash: text('row_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  // Per-account reads (the account export's security-log section). An index does not
  // touch row contents, so the hash chain is unaffected.
  userIdx: index('idx_audit_logs_user_id').on(t.userId),
}));

// Activation funnel + product analytics. Instrumented from the first commit (§2.2).
export const analyticsEvents = pgTable('analytics_events', {
  id: primaryId(),
  userId: uuid('user_id'),
  sessionId: text('session_id'),
  eventName: text('event_name').notNull(),
  properties: jsonb('properties'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  // Per-account reads/deletes (account export, account purge).
  userIdx: index('idx_analytics_events_user_id').on(t.userId),
}));

// Internal labeling tool output → feeds matching-engine evaluation (§9).
export const findingLabels = pgTable('finding_labels', {
  id: primaryId(),
  findingId: uuid('finding_id')
    .notNull()
    .references(() => findings.id, { onDelete: 'cascade' }),
  label: labelEnum('label').notNull(),
  failureMode: text('failure_mode'), // e.g. "name collision with celebrity"
  inBenchmarkSet: text('in_benchmark_set'), // benchmark | disambiguation | null
  labeledBy: uuid('labeled_by').notNull(),
  ...timestamps,
});
