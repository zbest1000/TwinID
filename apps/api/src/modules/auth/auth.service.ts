import argon2 from 'argon2';
import { config } from '../../config.js';
import { assertUsSignup } from '../../shared/guardrails.js';
import { conflict, unauthorized, badRequest, AppError } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import { getEmailProvider } from '../../shared/providers/factory.js';
import { generateToken } from '../../shared/auth/tokens.js';
import {
  createSession,
  revokeAllSessions,
  revokeSession,
  type CreatedSession,
} from '../../shared/auth/session-service.js';
import { buildOtpAuthUri, generateTotpSecret } from '../../shared/auth/totp.js';
import * as repo from './auth.repo.js';
import { passwordResetEmail, verificationEmail } from './auth.emails.js';
import type { LoginInput, RegisterInput } from './auth.schemas.js';

/** Request-scoped context threaded into audit + analytics writes. */
export interface ReqCtx {
  ipAddress?: string | null;
  userAgent?: string | null;
  sessionId?: string | null;
  /** ISO country from a trusted CDN edge geo header, if present (audit §3 #8). */
  country?: string | null;
}

const ARGON2_OPTS: argon2.Options = { type: argon2.argon2id };

export interface PublicUser {
  id: string;
  email: string;
  emailVerified: boolean;
  mfaEnabled: boolean;
  role: string;
}

function toPublicUser(u: repo.UserRow): PublicUser {
  return {
    id: u.id,
    email: u.email,
    emailVerified: u.emailVerifiedAt !== null,
    mfaEnabled: u.mfaEnabled,
    role: u.role,
  };
}

export async function register(
  input: RegisterInput,
  ctx: ReqCtx,
): Promise<{ user: PublicUser; session: CreatedSession }> {
  // §3 guardrail: US-only signups in MVP. Prefer the trusted CDN geo header over the
  // client-declared country — the client hardcodes 'US', so it alone can't block a
  // real EU visitor (audit §3 #8). Falls back to the declared country in local dev.
  assertUsSignup(ctx.country ?? input.countryCode);

  const existing = await repo.findUserByEmail(input.email);
  if (existing) throw conflict('An account with that email already exists.');

  // Defence in depth: the route schema already requires ageConfirmed === true, but
  // any other caller of register() must not be able to skip the 18+ attestation.
  if ((input as { ageConfirmed?: unknown }).ageConfirmed !== true) {
    throw badRequest('Validation failed', [
      { field: 'ageConfirmed', message: 'Confirm that you are 18 or older to create an account.' },
    ]);
  }
  const ageConfirmedAt = new Date();

  const passwordHash = await argon2.hash(input.password, ARGON2_OPTS);
  const user = await repo.createUser({
    email: input.email,
    passwordHash,
    displayName: input.displayName ?? null,
    ageConfirmedAt,
  });

  // Email verification link (consumed by verifyEmail).
  const rawToken = generateToken();
  const expiresAt = new Date(Date.now() + config.tokenTtl.emailVerificationSeconds * 1000);
  await repo.createEmailVerificationToken(user.id, rawToken, expiresAt);
  await getEmailProvider().send(verificationEmail(user.email, rawToken));

  // Local test stacks have no real mail delivery, so nobody could click the link.
  // Never honoured in production: there the flag is ignored.
  if (!config.isProd && process.env.LOCAL_AUTO_VERIFY_EMAIL === 'true') {
    await repo.markEmailVerified(user.id);
  }

  const session = await createSession(user.id, ctx);

  await writeAudit({
    userId: user.id,
    actor: 'user',
    action: 'auth.register',
    targetType: 'user',
    targetId: user.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  // The 18+ attestation gets its own entry (no date of birth, no age — just the fact).
  await writeAudit({
    userId: user.id,
    actor: 'user',
    action: 'auth.age_attested',
    targetType: 'user',
    targetId: user.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await emitEvent('account_registered', { userId: user.id, sessionId: ctx.sessionId });

  return { user: toPublicUser(user), session };
}

/** Sends a fresh verification link to a signed-in user who has not verified yet. */
export async function resendVerification(userId: string, ctx: ReqCtx): Promise<{ sent: boolean }> {
  const user = await repo.findUserById(userId);
  if (!user) throw badRequest('Sign in again to request a new link.');
  // Already verified: nothing to send, and not an error from the user's point of view.
  if (user.emailVerifiedAt !== null) return { sent: false };
  const rawToken = generateToken();
  const expiresAt = new Date(Date.now() + config.tokenTtl.emailVerificationSeconds * 1000);
  await repo.createEmailVerificationToken(user.id, rawToken, expiresAt);
  await getEmailProvider().send(verificationEmail(user.email, rawToken));
  await writeAudit({
    userId: user.id,
    actor: 'user',
    action: 'auth.email_verification_resent',
    targetType: 'user',
    targetId: user.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return { sent: true };
}

export async function verifyEmail(token: string, ctx: ReqCtx): Promise<PublicUser> {
  const userId = await repo.consumeEmailVerificationToken(token);
  if (!userId) throw badRequest('This verification link is invalid or has expired.');
  await repo.markEmailVerified(userId);
  await writeAudit({
    userId,
    actor: 'user',
    action: 'auth.email_verified',
    targetType: 'user',
    targetId: userId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await emitEvent('email_verified', { userId, sessionId: ctx.sessionId });
  const user = await repo.findUserById(userId);
  if (!user) throw badRequest('Account not found.');
  return toPublicUser(user);
}

export async function login(
  input: LoginInput,
  ctx: ReqCtx,
): Promise<{ user: PublicUser; session: CreatedSession }> {
  const user = await repo.findUserByEmail(input.email);
  // Uniform failure to avoid account enumeration.
  if (!user || !user.passwordHash) throw unauthorized('Invalid email or password.');

  const valid = await argon2.verify(user.passwordHash, input.password);
  if (!valid) throw unauthorized('Invalid email or password.');

  // Account state is only revealed to someone who knows the password.
  if (user.accountStatus !== 'active') {
    // Deletion scheduled and the grace period still running: no session, but tell the
    // owner so they can cancel (POST /account/delete/cancel re-checks the password and
    // the one-time code itself, so none is consumed here).
    if (
      user.accountStatus === 'deleted' &&
      user.deletionScheduledAt &&
      user.deletionScheduledAt.getTime() > Date.now()
    ) {
      throw new AppError(
        403,
        'deletion_scheduled',
        'This account is scheduled for deletion. Cancel the deletion to keep it and sign in.',
        { purgeAt: user.deletionScheduledAt.toISOString(), mfaRequired: user.mfaEnabled },
      );
    }
    throw unauthorized('This account is not active.');
  }

  if (user.mfaEnabled) {
    if (!input.totp) {
      // Signal to the client that a second factor is needed.
      throw new AppError(401, 'mfa_required', 'A one-time code is required.');
    }
    // Single-use: a code (or any older one) is rejected once accepted (replay guard).
    if (!(await repo.verifyAndConsumeTotp(user.id, input.totp))) {
      throw unauthorized('That one-time code is invalid.');
    }
  }

  const session = await createSession(user.id, ctx);
  await writeAudit({
    userId: user.id,
    actor: 'user',
    action: 'auth.login',
    targetType: 'user',
    targetId: user.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await emitEvent('login', { userId: user.id, sessionId: ctx.sessionId });
  return { user: toPublicUser(user), session };
}

export async function logout(rawToken: string | null, userId: string | null, ctx: ReqCtx) {
  if (rawToken) await revokeSession(rawToken);
  if (userId) {
    await writeAudit({
      userId,
      actor: 'user',
      action: 'auth.logout',
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
  }
}

export async function requestPasswordReset(email: string, ctx: ReqCtx): Promise<void> {
  const user = await repo.findUserByEmail(email);
  // Always behave the same way regardless of whether the email exists.
  if (user) {
    const rawToken = generateToken();
    const expiresAt = new Date(Date.now() + config.tokenTtl.passwordResetSeconds * 1000);
    await repo.createPasswordResetToken(user.id, rawToken, expiresAt);
    await getEmailProvider().send(passwordResetEmail(user.email, rawToken));
    await writeAudit({
      userId: user.id,
      actor: 'user',
      action: 'auth.password_reset_requested',
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
  }
}

export async function confirmPasswordReset(
  token: string,
  newPassword: string,
  ctx: ReqCtx,
): Promise<void> {
  const userId = await repo.consumePasswordResetToken(token);
  if (!userId) throw badRequest('This reset link is invalid or has expired.');
  const passwordHash = await argon2.hash(newPassword, ARGON2_OPTS);
  await repo.setPasswordHash(userId, passwordHash);
  // Invalidate every existing session after a password change.
  await revokeAllSessions(userId);
  await writeAudit({
    userId,
    actor: 'user',
    action: 'auth.password_reset_completed',
    targetType: 'user',
    targetId: userId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
}

export async function startMfaSetup(
  userId: string,
  email: string,
  ctx: ReqCtx,
): Promise<{ secret: string; otpauthUri: string }> {
  const secret = generateTotpSecret();
  await repo.setMfaSecret(userId, secret); // encrypted at rest; not enabled yet
  await writeAudit({
    userId,
    actor: 'user',
    action: 'auth.mfa_setup_started',
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return {
    secret,
    otpauthUri: buildOtpAuthUri({ secretBase32: secret, accountName: email, issuer: 'TwinID' }),
  };
}

export async function confirmMfa(userId: string, code: string, ctx: ReqCtx): Promise<void> {
  const secret = await repo.getMfaSecret(userId);
  if (!secret) throw badRequest('Start MFA setup before verifying.');
  // Consumes the enrolment code too, so it cannot be replayed as a login code.
  if (!(await repo.verifyAndConsumeTotp(userId, code))) {
    throw badRequest('That one-time code is invalid.');
  }
  await repo.enableMfa(userId);
  await writeAudit({
    userId,
    actor: 'user',
    action: 'auth.mfa_enabled',
    targetType: 'user',
    targetId: userId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
}

export { toPublicUser };
