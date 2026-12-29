import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  type DirectoryCheckOutcome,
  type DirectoryStatus,
  type FactProvenance,
  type OptOutMethod,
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
  // Addresses that take privacy / removal requests, best first.
  contactEmails: text('contact_emails').array().default(sql`'{}'::text[]`).notNull(),
  contactUrl: text('contact_url'), // contact page, when there is no usable address
  privacyPolicyUrl: text('privacy_policy_url'),
  jurisdiction: text('jurisdiction'), // e.g. 'CA' | 'VT' | 'OR' | 'TX' — state registry of record
  // Removal knowledge (the actionable half of an opt-out).
  optOutMethod: text('opt_out_method').$type<OptOutMethod>(),
  // What the broker asks for. NULL means "we do not know", never "no".
  requiresEmailVerification: boolean('requires_email_verification'),
  requiresPhoneVerification: boolean('requires_phone_verification'),
  requiresId: boolean('requires_id'), // opt-out demands a gov/photo ID — itself a privacy cost
  requiresAccount: boolean('requires_account'),
  requiresListingUrl: boolean('requires_listing_url'),
  // The opt-out control sits on the listing itself, so there is no single opt-out URL.
  optOutOnListing: boolean('opt_out_on_listing').default(false).notNull(),
  // TwinID's own instructions. NULL → generated from the structured fields above
  // (directory/instructions.ts). Never third-party prose.
  removalNotes: text('removal_notes'),
  // The record whose opt-out also covers this site ("removing Whitepages covers 411").
  parentSourceId: uuid('parent_source_id').references((): AnyPgColumn => sourceRegistry.id, {
    onDelete: 'set null',
  }),
  priorityTier: integer('priority_tier').default(3).notNull(), // 1 = do first … 3 = long tail
  // Scans make one paid search per broker, so being in the directory is not enough.
  scanEnabled: boolean('scan_enabled').default(false).notNull(),
  // Per-field provenance: { optOutUrl: { origin, sourceUrl, retrievedAt }, … }.
  provenance: jsonb('provenance').$type<Record<string, FactProvenance>>().default({}).notNull(),
  // Which entries of each reference map to this record: { workbook: ['411'] }. Lets a
  // re-import find the record again and notice when the reference dropped it.
  importKeys: jsonb('import_keys').$type<Record<string, string[]>>().default({}).notNull(),
  // Verification (a person, or a real removal) and automated monitoring.
  directoryStatus: text('directory_status').$type<DirectoryStatus>().default('unverified').notNull(),
  statusReason: text('status_reason'),
  lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
  verifiedBy: text('verified_by').$type<'staff' | 'automated'>(),
  verifiedByUserId: uuid('verified_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
  lastCheckOutcome: text('last_check_outcome').$type<DirectoryCheckOutcome>(),
  lastHttpStatus: integer('last_http_status'),
  consecutiveFailures: integer('consecutive_failures').default(0).notNull(), // real HTTP failures
  consecutiveUnchecked: integer('consecutive_unchecked').default(0).notNull(), // never got an answer
  nextCheckAt: timestamp('next_check_at', { withTimezone: true }),
  // What a person last accepted (baseline) vs. what the monitor last saw.
  baselineUrl: text('baseline_url'),
  baselineFingerprint: text('baseline_fingerprint'),
  observedUrl: text('observed_url'),
  observedFingerprint: text('observed_fingerprint'),
  recheckIntervalDays: integer('recheck_interval_days').default(30).notNull(),
  riskCategory: text('risk_category'),
  healthStatus: text('health_status').default('healthy').notNull(), // healthy|degraded|down
  lastHealthCheckAt: timestamp('last_health_check_at', { withTimezone: true }),
  successRate: integer('success_rate').default(100).notNull(),
  ...timestamps,
}, (t) => ({
  nextCheckIdx: index('idx_source_registry_next_check').on(t.nextCheckAt),
  parentIdx: index('idx_source_registry_parent').on(t.parentSourceId),
  methodCheck: check(
    'source_registry_opt_out_method_check',
    sql`${t.optOutMethod} IS NULL OR ${t.optOutMethod} IN ('online_form','email','online_and_email','mail','phone','account_required','parent_handles','none_known')`,
  ),
  statusCheck: check(
    'source_registry_directory_status_check',
    sql`${t.directoryStatus} IN ('unverified','verified','changed','broken')`,
  ),
  tierCheck: check('source_registry_priority_tier_check', sql`${t.priorityTier} BETWEEN 1 AND 3`),
  notOwnParent: check('source_registry_not_own_parent_check', sql`${t.parentSourceId} IS DISTINCT FROM ${t.id}`),
}));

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
