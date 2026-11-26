import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { encryptField, decryptField } from '../../shared/crypto/field-encryption.js';
import { hashToken } from '../../shared/auth/tokens.js';
import { matchTotpStep } from '../../shared/auth/totp.js';

/**
 * All DB access for the auth module. Per the repository rules, the [ENC] field
 * (users.mfa_secret) is encrypted on write and decrypted on read HERE — services
 * never see ciphertext and never log it.
 */

export interface UserRow {
  id: string;
  email: string;
  passwordHash: string | null;
  mfaEnabled: boolean;
  role: 'owner' | 'support_agent' | 'admin';
  accountStatus: 'active' | 'suspended' | 'deleted';
  emailVerifiedAt: Date | null;
  deletionScheduledAt: Date | null;
}

function toUserRow(u: typeof schema.users.$inferSelect): UserRow {
  return {
    id: u.id,
    email: u.email,
    passwordHash: u.passwordHash,
    mfaEnabled: u.mfaEnabled,
    role: u.role,
    accountStatus: u.accountStatus,
    emailVerifiedAt: u.emailVerifiedAt,
    deletionScheduledAt: u.deletionScheduledAt,
  };
}

export async function findUserByEmail(email: string): Promise<UserRow | null> {
  const rows = await db
    .select()
    .from(schema.users)
    .where(and(eq(schema.users.email, email.toLowerCase()), isNull(schema.users.deletedAt)))
    .limit(1);
  return rows[0] ? toUserRow(rows[0]) : null;
}

export async function findUserById(id: string): Promise<UserRow | null> {
  const rows = await db
    .select()
    .from(schema.users)
    .where(and(eq(schema.users.id, id), isNull(schema.users.deletedAt)))
    .limit(1);
  return rows[0] ? toUserRow(rows[0]) : null;
}

export async function createUser(input: {
  email: string;
  passwordHash: string;
  displayName?: string | null;
  /** When the user attested they are 18 or older (required at signup). */
  ageConfirmedAt: Date;
}): Promise<UserRow> {
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(schema.users)
      .values({
        email: input.email.toLowerCase(),
        passwordHash: input.passwordHash,
        ageConfirmedAt: input.ageConfirmedAt,
      })
      .returning();
    const user = inserted[0]!;
    await tx
      .insert(schema.userProfiles)
      .values({ userId: user.id, displayName: input.displayName ?? null });
    return toUserRow(user);
  });
}

export async function markEmailVerified(userId: string): Promise<void> {
  await db
    .update(schema.users)
    .set({ emailVerifiedAt: new Date(), updatedAt: new Date() })
    .where(eq(schema.users.id, userId));
}

export async function setPasswordHash(userId: string, passwordHash: string): Promise<void> {
  await db
    .update(schema.users)
    .set({ passwordHash, updatedAt: new Date() })
    .where(eq(schema.users.id, userId));
}

// ── MFA secret ([ENC]) ────────────────────────────────────────────────────────

export async function setMfaSecret(userId: string, plaintextSecret: string): Promise<void> {
  await db
    .update(schema.users)
    // A new secret starts a new code sequence: forget the last accepted step.
    .set({ mfaSecret: encryptField(plaintextSecret), mfaLastStep: null, updatedAt: new Date() })
    .where(eq(schema.users.id, userId));
}

export async function getMfaSecret(userId: string): Promise<string | null> {
  const rows = await db
    .select({ mfaSecret: schema.users.mfaSecret })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  const enc = rows[0]?.mfaSecret;
  return enc ? decryptField(enc) : null;
}

/**
 * Verify a TOTP code AND consume it, so the same code (or an older one) can never be
 * accepted again — closing the replay window (a code observed in transit or over a
 * shoulder stayed valid for up to ~90s and for any number of logins).
 *
 * The consume is one conditional UPDATE: it only succeeds if the matched time-step is
 * strictly newer than the last accepted one, so two concurrent requests presenting
 * the same code cannot both pass.
 */
export async function verifyAndConsumeTotp(userId: string, code: string): Promise<boolean> {
  const secret = await getMfaSecret(userId);
  if (!secret) return false;
  const step = matchTotpStep(secret, code);
  if (step === null) return false;
  const rows = await db
    .update(schema.users)
    .set({ mfaLastStep: step, updatedAt: new Date() })
    .where(
      and(
        eq(schema.users.id, userId),
        or(isNull(schema.users.mfaLastStep), lt(schema.users.mfaLastStep, step)),
      ),
    )
    .returning({ id: schema.users.id });
  return rows.length > 0;
}

export async function enableMfa(userId: string): Promise<void> {
  await db
    .update(schema.users)
    .set({ mfaEnabled: true, updatedAt: new Date() })
    .where(eq(schema.users.id, userId));
}

// ── One-time tokens (stored as hashes) ────────────────────────────────────────

export async function createEmailVerificationToken(
  userId: string,
  rawToken: string,
  expiresAt: Date,
): Promise<void> {
  await db.insert(schema.emailVerificationTokens).values({
    userId,
    tokenHash: hashToken(rawToken),
    expiresAt,
  });
}

export async function consumeEmailVerificationToken(rawToken: string): Promise<string | null> {
  const tokenHash = hashToken(rawToken);
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(schema.emailVerificationTokens)
      .where(
        and(
          eq(schema.emailVerificationTokens.tokenHash, tokenHash),
          isNull(schema.emailVerificationTokens.consumedAt),
          gt(schema.emailVerificationTokens.expiresAt, sql`now()`),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    await tx
      .update(schema.emailVerificationTokens)
      .set({ consumedAt: new Date() })
      .where(eq(schema.emailVerificationTokens.id, row.id));
    return row.userId;
  });
}

export async function createPasswordResetToken(
  userId: string,
  rawToken: string,
  expiresAt: Date,
): Promise<void> {
  await db.insert(schema.passwordResetTokens).values({
    userId,
    tokenHash: hashToken(rawToken),
    expiresAt,
  });
}

export async function consumePasswordResetToken(rawToken: string): Promise<string | null> {
  const tokenHash = hashToken(rawToken);
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(schema.passwordResetTokens)
      .where(
        and(
          eq(schema.passwordResetTokens.tokenHash, tokenHash),
          isNull(schema.passwordResetTokens.consumedAt),
          gt(schema.passwordResetTokens.expiresAt, sql`now()`),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    await tx
      .update(schema.passwordResetTokens)
      .set({ consumedAt: new Date() })
      .where(eq(schema.passwordResetTokens.id, row.id));
    return row.userId;
  });
}

// ── WebAuthn ──────────────────────────────────────────────────────────────────

export async function saveChallenge(input: {
  userId: string | null;
  challenge: string;
  ceremony: 'registration' | 'authentication';
  expiresAt: Date;
}): Promise<void> {
  await db.insert(schema.webauthnChallenges).values(input);
}

export async function takeChallenge(
  challenge: string,
  ceremony: 'registration' | 'authentication',
): Promise<{ userId: string | null } | null> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(schema.webauthnChallenges)
      .where(
        and(
          eq(schema.webauthnChallenges.challenge, challenge),
          eq(schema.webauthnChallenges.ceremony, ceremony),
          gt(schema.webauthnChallenges.expiresAt, sql`now()`),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    await tx.delete(schema.webauthnChallenges).where(eq(schema.webauthnChallenges.id, row.id));
    return { userId: row.userId };
  });
}

export async function saveCredential(input: {
  userId: string;
  credentialId: string;
  publicKey: string;
  counter: number;
  transports: string | null;
  deviceType: string | null;
  backedUp: boolean;
}): Promise<void> {
  await db.insert(schema.webauthnCredentials).values(input);
}

export async function listCredentials(
  userId: string,
): Promise<Array<typeof schema.webauthnCredentials.$inferSelect>> {
  return db
    .select()
    .from(schema.webauthnCredentials)
    .where(eq(schema.webauthnCredentials.userId, userId));
}

export async function getCredentialByCredentialId(
  credentialId: string,
): Promise<typeof schema.webauthnCredentials.$inferSelect | null> {
  const rows = await db
    .select()
    .from(schema.webauthnCredentials)
    .where(eq(schema.webauthnCredentials.credentialId, credentialId))
    .limit(1);
  return rows[0] ?? null;
}

export async function updateCredentialCounter(
  credentialId: string,
  counter: number,
): Promise<void> {
  await db
    .update(schema.webauthnCredentials)
    .set({ counter, updatedAt: new Date() })
    .where(eq(schema.webauthnCredentials.credentialId, credentialId));
}
