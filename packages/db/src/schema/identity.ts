import {
  boolean,
  date,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  accountStatusEnum,
  aliasTypeEnum,
  planTypeEnum,
  primaryId,
  profileTypeEnum,
  roleEnum,
  softDelete,
  timestamps,
} from './_shared.js';

// NOTE on encryption: fields marked "[ENC]" in TwinID_BUILD_BRIEF.md §6 are stored
// as ciphertext produced by shared/crypto (AES-256-GCM). They are typed as text here;
// the repository layer encrypts on write and decrypts on read. Never log these.

export const users = pgTable('users', {
  id: primaryId(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'), // null if passkey-only
  mfaEnabled: boolean('mfa_enabled').default(false).notNull(),
  mfaSecret: text('mfa_secret'), // [ENC]
  // Last accepted TOTP time-step (RFC 6238 §5.2): a code is single-use — any code at
  // or before this step is rejected, so an observed code can't be replayed in-window.
  mfaLastStep: integer('mfa_last_step'),
  role: roleEnum('role').default('owner').notNull(),
  accountStatus: accountStatusEnum('account_status').default('active').notNull(),
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  // Right-to-erasure grace period (§12): set when the user requests deletion
  // (account_status flips to 'deleted'); the purge job hard-deletes once this
  // moment passes. Cleared if the user cancels within the window.
  deletionScheduledAt: timestamp('deletion_scheduled_at', { withTimezone: true }),
  // When the user attested at signup that they are 18 or older (Terms §2). An
  // attestation only — no date of birth is collected for it. Null for accounts
  // created before the attestation existed (pre-launch environments only).
  ageConfirmedAt: timestamp('age_confirmed_at', { withTimezone: true }),
  ...timestamps,
  ...softDelete,
});

export const userProfiles = pgTable('user_profiles', {
  id: primaryId(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  displayName: text('display_name'),
  timezone: text('timezone').default('America/Denver').notNull(),
  planType: planTypeEnum('plan_type').default('free').notNull(),
  conciergePurchased: boolean('concierge_purchased').default(false).notNull(),
  onboardingStatus: text('onboarding_status').default('started').notNull(),
  stripeCustomerId: text('stripe_customer_id'),
  ...timestamps,
});

// MVP: exactly one identity per user, profile_type always 'self'.
// The repository layer MUST reject profileType !== 'self'.
export const identities = pgTable('identities', {
  id: primaryId(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  profileType: profileTypeEnum('profile_type').default('self').notNull(),
  legalFirstName: text('legal_first_name'),
  legalMiddleName: text('legal_middle_name'),
  legalLastName: text('legal_last_name'),
  preferredName: text('preferred_name'),
  dateOfBirth: text('date_of_birth'), // [ENC], optional
  ...timestamps,
});

export const identityAliases = pgTable('identity_aliases', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  aliasType: aliasTypeEnum('alias_type').notNull(),
  value: text('value').notNull(),
  confidence: integer('confidence').default(100).notNull(),
  userVerified: boolean('user_verified').default(true).notNull(),
  ...timestamps,
});

export const identityEmails = pgTable('identity_emails', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  isPrimary: boolean('is_primary').default(false).notNull(),
  verified: boolean('verified').default(false).notNull(),
  historical: boolean('historical').default(false).notNull(),
  ...timestamps,
});

export const identityPhones = pgTable('identity_phones', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  phoneNumber: text('phone_number').notNull(), // [ENC]
  countryCode: text('country_code').default('US').notNull(),
  isPrimary: boolean('is_primary').default(false).notNull(),
  historical: boolean('historical').default(false).notNull(),
  verified: boolean('verified').default(false).notNull(),
  ...timestamps,
});

export const identityLocations = pgTable('identity_locations', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  city: text('city'),
  state: text('state'),
  country: text('country').default('US').notNull(), // MVP: US only
  startDate: date('start_date'),
  endDate: date('end_date'),
  current: boolean('current').default(false).notNull(),
  confidence: integer('confidence').default(100).notNull(),
  ...timestamps,
});

export const identityEmployers = pgTable('identity_employers', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  employerName: text('employer_name').notNull(),
  title: text('title'),
  startDate: date('start_date'),
  endDate: date('end_date'),
  current: boolean('current').default(false).notNull(),
  source: text('source').default('user').notNull(),
  ...timestamps,
});

export const identitySchools = pgTable('identity_schools', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  schoolName: text('school_name').notNull(),
  degree: text('degree'),
  startDate: date('start_date'),
  endDate: date('end_date'),
  source: text('source').default('user').notNull(),
  ...timestamps,
});

// A business the USER owns, runs or is an officer / registered agent of. Own identity
// only: co-owners, other officers and agents are never stored. Values are validated
// in the API (identity.schemas.ts); kept as text to avoid enum churn.
export const identityBusinesses = pgTable('identity_businesses', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  legalName: text('legal_name').notNull(),
  dbaName: text('dba_name'),
  state: text('state'), // 2-letter US state of registration
  entityType: text('entity_type'), // llc | corporation | sole_proprietorship | partnership | nonprofit | other
  role: text('role'), // owner | officer | registered_agent | other
  usesHomeAddress: boolean('uses_home_address'), // null = the user didn't say
  website: text('website'),
  ...timestamps,
});

// A property the USER owns, rents or previously owned. The street line is personal
// data on its own, so it is [ENC] like phone/DOB; city/state/ZIP are coarse and are
// stored in the clear so they can drive queries without decrypting.
export const identityProperties = pgTable('identity_properties', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  addressLine1: text('address_line1').notNull(), // [ENC] — never log
  city: text('city').notNull(),
  state: text('state'),
  postalCode: text('postal_code'),
  relationship: text('relationship').notNull(), // own | rent | previously_owned
  isPrimaryResidence: boolean('is_primary_residence').default(false).notNull(),
  ...timestamps,
});

// Per-identity completion of guidance-plan steps (GET/POST /guidance/:topic/...).
// One row per completed (topic, step); deleting the row undoes it.
export const guidanceStepCompletions = pgTable(
  'guidance_step_completions',
  {
    id: primaryId(),
    identityId: uuid('identity_id')
      .notNull()
      .references(() => identities.id, { onDelete: 'cascade' }),
    topic: text('topic').notNull(),
    stepId: text('step_id').notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }).defaultNow().notNull(),
    ...timestamps,
  },
  (t) => ({
    identityTopicStepUnique: uniqueIndex('idx_guidance_steps_identity_topic_step').on(
      t.identityId,
      t.topic,
      t.stepId,
    ),
  }),
);

export const identityDocuments = pgTable('identity_documents', {
  id: primaryId(),
  identityId: uuid('identity_id')
    .notNull()
    .references(() => identities.id, { onDelete: 'cascade' }),
  documentType: text('document_type').default('resume').notNull(),
  fileUrl: text('file_url'), // original file; user-deletable
  parsedText: text('parsed_text'), // [ENC]; text-only extraction (no images)
  extractionStatus: text('extraction_status').default('pending').notNull(),
  ...timestamps,
});
