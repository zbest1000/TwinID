import { boolean, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { primaryId, timestamps } from './_shared.js';
import { users } from './identity.js';

/**
 * Auth infrastructure tables.
 *
 * These are NOT part of the §6 domain model — they are the implementation detail
 * behind "session management with secure cookies", email verification, password
 * reset, and passkey (WebAuthn) support (brief §2.1 #1). Tokens are stored only as
 * SHA-256 hashes so a DB read cannot reconstruct a live credential.
 */

export const authSessions = pgTable('auth_sessions', {
  id: primaryId(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(), // sha256(cookie value)
  userAgent: text('user_agent'),
  ipAddress: text('ip_address'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  ...timestamps,
});

export const emailVerificationTokens = pgTable('email_verification_tokens', {
  id: primaryId(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  ...timestamps,
});

export const passwordResetTokens = pgTable('password_reset_tokens', {
  id: primaryId(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  ...timestamps,
});

export const webauthnCredentials = pgTable('webauthn_credentials', {
  id: primaryId(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  credentialId: text('credential_id').notNull().unique(), // base64url
  publicKey: text('public_key').notNull(), // base64url COSE key
  counter: integer('counter').default(0).notNull(),
  transports: text('transports'), // comma-separated
  deviceType: text('device_type'),
  backedUp: boolean('backed_up').default(false).notNull(),
  ...timestamps,
});

// Short-lived challenges for the WebAuthn ceremonies. userId is null for the
// usernameless authentication flow until the credential resolves to a user.
export const webauthnChallenges = pgTable('webauthn_challenges', {
  id: primaryId(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  challenge: text('challenge').notNull(),
  ceremony: text('ceremony').notNull(), // registration | authentication
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ...timestamps,
});
