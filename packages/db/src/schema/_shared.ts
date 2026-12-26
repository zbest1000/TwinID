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

// ── Broker directory vocabulary ─────────────────────────────────────────────
// Text columns with CHECK constraints rather than pg enums, so adding a value is a
// one-line migration and never needs a type swap on a live table.

/** How a broker's opt-out works. `mail` covers post and fax. */
export const OPT_OUT_METHODS = [
  'online_form',
  'email',
  'online_and_email',
  'mail',
  'phone',
  'account_required',
  'parent_handles',
  'none_known',
] as const;
export type OptOutMethod = (typeof OPT_OUT_METHODS)[number];

/**
 * `verified` is only ever set by a staff member or by a real end-to-end removal —
 * never because a page loaded. "Stale" is derived (verified, but too long ago).
 */
export const DIRECTORY_STATUSES = ['unverified', 'verified', 'changed', 'broken'] as const;
export type DirectoryStatus = (typeof DIRECTORY_STATUSES)[number];

/** Outcome of one automated look at an opt-out page. */
export const DIRECTORY_CHECK_OUTCOMES = [
  'ok', // answered, same page as before (or the first look)
  'changed', // answered, but the redirect target or the text moved materially
  'http_error', // the site itself answered with an error (404, 500, …) or a dead certificate
  'refused', // the site is up but turns automated visitors away (401/403/429)
  'could_not_check', // no answer from the site: DNS, proxy, egress policy, timeout
] as const;
export type DirectoryCheckOutcome = (typeof DIRECTORY_CHECK_OUTCOMES)[number];

/** Where a fact came from. */
export type FactOrigin = 'curated' | 'workbook' | 'ca_registry' | 'staff';
export interface FactProvenance {
  origin: FactOrigin;
  sourceUrl?: string | null;
  retrievedAt?: string | null; // ISO
}

/** Who made a directory change. */
export type DirectoryActor = 'staff' | 'import' | 'seed' | 'monitor' | 'outcome';
