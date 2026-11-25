import {
  boolean,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  actionTypeEnum,
  edgeTypeEnum,
  evidenceTypeEnum,
  nodeTypeEnum,
  primaryId,
  timestamps,
  verificationStatusEnum,
} from './_shared.js';
import { identities } from './identity.js';
import { findings } from './discovery.js';

// ── Identity graph (Postgres adjacency tables; no separate graph DB in MVP) ──

export const graphNodes = pgTable('graph_nodes', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  nodeType: nodeTypeEnum('node_type').notNull(),
  nodeRefId: uuid('node_ref_id'), // polymorphic FK to the source row
  label: text('label'),
  ...timestamps,
});

export const graphEdges = pgTable('graph_edges', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  fromNodeId: uuid('from_node_id')
    .notNull()
    .references(() => graphNodes.id, { onDelete: 'cascade' }),
  toNodeId: uuid('to_node_id')
    .notNull()
    .references(() => graphNodes.id, { onDelete: 'cascade' }),
  edgeType: edgeTypeEnum('edge_type').notNull(),
  weight: integer('weight').default(1).notNull(),
  ...timestamps,
});

// ── Actions and steps ────────────────────────────────────────────────────────

export const actions = pgTable('actions', {
  id: primaryId(),
  findingId: uuid('finding_id')
    .notNull()
    .references(() => findings.id, { onDelete: 'cascade' }),
  actionType: actionTypeEnum('action_type').notNull(),
  actionStatus: text('action_status').default('drafted').notNull(),
  userApproved: boolean('user_approved').default(false).notNull(),
  ...timestamps,
});

export const actionSteps = pgTable('action_steps', {
  id: primaryId(),
  actionId: uuid('action_id')
    .notNull()
    .references(() => actions.id, { onDelete: 'cascade' }),
  stepOrder: integer('step_order').notNull(),
  title: text('title').notNull(),
  instructions: text('instructions'),
  status: text('status').default('pending').notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  ...timestamps,
});

// ── Evidence (tamper-resistant: hash + timestamp + encrypted storage) ────────

export const evidence = pgTable('evidence', {
  id: primaryId(),
  findingId: uuid('finding_id')
    .notNull()
    .references(() => findings.id, { onDelete: 'cascade' }),
  actionId: uuid('action_id').references(() => actions.id, { onDelete: 'set null' }),
  evidenceType: evidenceTypeEnum('evidence_type').notNull(),
  storageUrl: text('storage_url').notNull(),
  hash: text('hash').notNull(),
  capturedAt: timestamp('captured_at', { withTimezone: true }).defaultNow().notNull(),
  description: text('description'),
  ...timestamps,
});

// ── Verification ─────────────────────────────────────────────────────────────

export const verifications = pgTable('verifications', {
  id: primaryId(),
  findingId: uuid('finding_id')
    .notNull()
    .references(() => findings.id, { onDelete: 'cascade' }),
  status: verificationStatusEnum('status').notNull(),
  httpStatus: integer('http_status'),
  identifyingTextPresent: boolean('identifying_text_present'),
  searchSnippetPresent: boolean('search_snippet_present'),
  checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
  ...timestamps,
});

// ── Monitoring + alerts ──────────────────────────────────────────────────────

export const monitoringRules = pgTable('monitoring_rules', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  ruleType: text('rule_type').default('weekly_rescan').notNull(),
  frequency: text('frequency').default('weekly').notNull(), // MVP: weekly only
  enabled: boolean('enabled').default(true).notNull(),
  lastRunAt: timestamp('last_run_at', { withTimezone: true }),
  nextRunAt: timestamp('next_run_at', { withTimezone: true }),
  // Outcome of the most recent run: null error + 0 failures when it succeeded.
  lastError: text('last_error'),
  consecutiveFailures: integer('consecutive_failures').default(0).notNull(),
  // Weekly-digest idempotency: the digest sweep claims a user by stamping this, so
  // at most one digest goes out per user per week even with several schedulers.
  lastDigestSentAt: timestamp('last_digest_sent_at', { withTimezone: true }),
  ...timestamps,
}, (t) => ({
  // One rule per identity — makes rule creation race-safe (ON CONFLICT DO NOTHING).
  identityUnique: uniqueIndex('idx_monitoring_rules_identity').on(t.identityId),
}));

export const alerts = pgTable('alerts', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  alertType: text('alert_type').notNull(),
  severity: text('severity').default('info').notNull(),
  title: text('title').notNull(),
  message: text('message'),
  readAt: timestamp('read_at', { withTimezone: true }),
  ...timestamps,
});

// ── Exposure score history (0-100, higher = safer) ──────────────────────────

export const exposureScores = pgTable('exposure_scores', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  score: integer('score').notNull(),
  privacyComponent: integer('privacy_component').default(0).notNull(),
  securityComponent: integer('security_component').default(0).notNull(),
  reputationComponent: integer('reputation_component').default(0).notNull(),
  computedAt: timestamp('computed_at', { withTimezone: true }).defaultNow().notNull(),
  ...timestamps,
});
