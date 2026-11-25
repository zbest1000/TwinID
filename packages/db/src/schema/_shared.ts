import { pgEnum, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Standard columns present on (nearly) every table.
 * Spread into table definitions: ...timestamps
 */
export const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
};

export const softDelete = {
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
};

export const primaryId = () => uuid('id').primaryKey().defaultRandom();

// ── Enums ───────────────────────────────────────────────────────────────────

export const accountStatusEnum = pgEnum('account_status', [
  'active',
  'suspended',
  'deleted',
]);

export const planTypeEnum = pgEnum('plan_type', ['free', 'paid']);

// MVP guardrail: the application layer must reject any value other than 'self'.
// The enum supports future profile types but they are PROHIBITED in MVP.
export const profileTypeEnum = pgEnum('profile_type', [
  'self',
  'child',
  'spouse',
  'parent',
  'executive',
  'employee',
]);

export const aliasTypeEnum = pgEnum('alias_type', [
  'nickname',
  'previous_name',
  'username',
  'handle',
]);

export const consentCategoryEnum = pgEnum('consent_category', [
  'search_engines',
  'forums',
  'blogs',
  'breach',
  'data_brokers',
  // Property and business record searches (default OFF, like every category).
  'property_records',
  'business_records',
]);

export const jobStatusEnum = pgEnum('job_status', [
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
]);

export const ownershipStatusEnum = pgEnum('ownership_status', [
  'unreviewed',
  'mine',
  'not_mine',
  'unsure',
]);

export const findingStatusEnum = pgEnum('finding_status', [
  'new',
  'monitoring',
  'action_pending',
  'action_in_progress',
  'removed',
  'failed',
  'ignored',
  'escalated',
  // A finding recorded as removed that a later rescan found again (re-listing).
  'reappeared',
]);

// MVP action types only. No automated third-party submission.
export const actionTypeEnum = pgEnum('action_type', [
  'keep',
  'monitor',
  'make_private',
  'request_removal',
]);

export const evidenceTypeEnum = pgEnum('evidence_type', [
  'screenshot_before',
  'screenshot_after',
  'html_snapshot',
  'request_copy',
  'verification_result',
]);

export const verificationStatusEnum = pgEnum('verification_status', [
  'verified_removed',
  'unverifiable',
  'reappeared',
  'still_present',
]);

export const nodeTypeEnum = pgEnum('node_type', [
  'person',
  'email',
  'phone',
  'username',
  'employer',
  'school',
  'domain',
  'account',
  'post',
  'comment',
  'mention',
  'breach_record',
  'broker_record',
  'finding',
]);

export const edgeTypeEnum = pgEnum('edge_type', [
  'owns',
  'uses',
  'posted',
  'commented',
  'appears_in',
  'mentions',
  'worked_for',
  'attended',
  'found_on',
  'removed_by',
  'verified_by',
]);

export const auditActorEnum = pgEnum('audit_actor', ['user', 'admin', 'system']);

export const roleEnum = pgEnum('role', ['owner', 'support_agent', 'admin']);

export const labelEnum = pgEnum('label', ['true_positive', 'false_positive', 'ambiguous']);
