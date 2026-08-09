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
  consentCategoryEnum,
  findingStatusEnum,
  jobStatusEnum,
  ownershipStatusEnum,
  primaryId,
  timestamps,
} from './_shared.js';
import { identities, users } from './identity.js';

export const consentGrants = pgTable('consent_grants', {
  id: primaryId(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  category: consentCategoryEnum('category').notNull(),
  granted: boolean('granted').default(false).notNull(),
  grantedAt: timestamp('granted_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  ...timestamps,
});

export const sourceRegistry = pgTable('source_registry', {
  id: primaryId(),
  sourceName: text('source_name').notNull(),
  sourceType: text('source_type').notNull(), // search_engine | forum | blog | broker | breach
  baseUrl: text('base_url'),
  apiAvailable: boolean('api_available').default(false).notNull(),
  removalSupported: boolean('removal_supported').default(false).notNull(),
  optOutUrl: text('opt_out_url'),
  // Provenance for brokers sourced from an official state registry (e.g. the
  // California DELETE Act registry): the broker's registered privacy-contact email
  // and the jurisdiction whose registry lists it. Null for curated/non-registry rows.
  contactEmail: text('contact_email'),
  jurisdiction: text('jurisdiction'), // e.g. 'CA' | 'VT' | 'OR' | 'TX' — state registry of record
  // Removal knowledge (the actionable half of an opt-out). Methodology, not copied prose.
  optOutMethod: text('opt_out_method'), // email | form | phone | account | mail
  requiresId: boolean('requires_id'), // opt-out demands a gov/photo ID — itself a privacy cost
  removalNotes: text('removal_notes'), // short freeform opt-out guidance
  recheckIntervalDays: integer('recheck_interval_days').default(30).notNull(),
  riskCategory: text('risk_category'),
  healthStatus: text('health_status').default('healthy').notNull(), // healthy|degraded|down
  lastHealthCheckAt: timestamp('last_health_check_at', { withTimezone: true }),
  successRate: integer('success_rate').default(100).notNull(),
  ...timestamps,
});

export const discoveryJobs = pgTable('discovery_jobs', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  jobType: text('job_type').notNull(),
  status: jobStatusEnum('status').default('queued').notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  errorMessage: text('error_message'),
  // Serialized result for user-facing lookups (phone, email-accounts) so the outcome
  // survives the client navigating away and can be re-fetched when they return.
  resultJson: text('result_json'),
  createdBy: text('created_by').default('user').notNull(),
  ...timestamps,
});

export const discoveryQueries = pgTable('discovery_queries', {
  id: primaryId(),
  jobId: uuid('job_id')
    .notNull()
    .references(() => discoveryJobs.id, { onDelete: 'cascade' }),
  queryText: text('query_text').notNull(),
  sourceType: text('source_type').notNull(),
  status: jobStatusEnum('status').default('queued').notNull(),
  resultsCount: integer('results_count').default(0).notNull(),
  ...timestamps,
});

export const findings = pgTable('findings', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  sourceId: uuid('source_id').references(() => sourceRegistry.id),
  queryId: uuid('query_id').references(() => discoveryQueries.id),
  sourceUrl: text('source_url').notNull(),
  title: text('title'),
  snippet: text('snippet'),
  contentType: text('content_type'),
  confidenceScore: integer('confidence_score').default(0).notNull(), // 0-100
  riskScore: integer('risk_score').default(0).notNull(), // 0-100
  ownershipStatus: ownershipStatusEnum('ownership_status').default('unreviewed').notNull(),
  findingStatus: findingStatusEnum('finding_status').default('new').notNull(),
  contentHash: text('content_hash'), // for dedup + idempotent re-scans
  discoveredAt: timestamp('discovered_at', { withTimezone: true }).defaultNow().notNull(),
  lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
  ...timestamps,
}, (t) => ({
  // Race-safe dedup backstop for concurrent scans (audit F14): application-level
  // findingExists can't prevent two overlapping scans inserting the same finding.
  identityContentHashUnique: uniqueIndex('idx_findings_identity_content_hash')
    .on(t.identityId, t.contentHash),
}));

// The signals that produced a match. Drives explanations and Not-Mine suppression.
export const findingEntities = pgTable('finding_entities', {
  id: primaryId(),
  findingId: uuid('finding_id')
    .notNull()
    .references(() => findings.id, { onDelete: 'cascade' }),
  entityType: text('entity_type').notNull(), // name|email|username|phone|employer|school|location
  entityValue: text('entity_value').notNull(),
  confidence: integer('confidence').default(0).notNull(),
  ...timestamps,
});

export const riskScores = pgTable('risk_scores', {
  id: primaryId(),
  findingId: uuid('finding_id')
    .notNull()
    .references(() => findings.id, { onDelete: 'cascade' }),
  privacyRisk: integer('privacy_risk').default(0).notNull(),
  securityRisk: integer('security_risk').default(0).notNull(),
  reputationRisk: integer('reputation_risk').default(0).notNull(),
  employmentRisk: integer('employment_risk').default(0).notNull(),
  familyRisk: integer('family_risk').default(0).notNull(),
  executiveRisk: integer('executive_risk').default(0).notNull(),
  overallRisk: integer('overall_risk').default(0).notNull(),
  explanation: text('explanation'),
  ...timestamps,
});

// Suppression rules learned from repeated Not-Mine feedback (§7.4).
export const suppressionRules = pgTable('suppression_rules', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  signalType: text('signal_type').notNull(), // e.g. username, domain
  signalValue: text('signal_value').notNull(),
  notMineCount: integer('not_mine_count').default(0).notNull(),
  active: boolean('active').default(false).notNull(),
  ...timestamps,
});
