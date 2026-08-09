import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { config } from '../../config.js';
import { generateToken, hashToken } from './tokens.js';

/**
 * DB-backed sessions (brief §2.1 #1: "session management with secure cookies").
 * We store only the token hash; the raw token lives only in the user's cookie.
 * DB backing (vs stateless JWT) gives us real server-side logout + revoke-all.
 */

export interface SessionUser {
  id: string;
  email: string;
  role: 'owner' | 'support_agent' | 'admin';
  emailVerifiedAt: Date | null;
  mfaEnabled: boolean;
  accountStatus: 'active' | 'suspended' | 'deleted';
}

export interface CreatedSession {
  rawToken: string;
  expiresAt: Date;
}

export async function createSession(
  userId: string,
  meta: { ipAddress?: string | null; userAgent?: string | null } = {},
): Promise<CreatedSession> {
  const rawToken = generateToken();
  const expiresAt = new Date(Date.now() + config.cookie.sampleMaxAgeSeconds * 1000);
  await db.insert(schema.authSessions).values({
    userId,
    tokenHash: hashToken(rawToken),
    ipAddress: meta.ipAddress ?? null,
    userAgent: meta.userAgent ?? null,
    expiresAt,
  });
  return { rawToken, expiresAt };
}

export async function resolveSession(rawToken: string): Promise<SessionUser | null> {
  const tokenHash = hashToken(rawToken);
  const rows = await db
    .select({
      user: schema.users,
    })
    .from(schema.authSessions)
    .innerJoin(schema.users, eq(schema.authSessions.userId, schema.users.id))
    .where(
      and(
        eq(schema.authSessions.tokenHash, tokenHash),
        isNull(schema.authSessions.revokedAt),
        gt(schema.authSessions.expiresAt, sql`now()`),
        isNull(schema.users.deletedAt),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  const u = row.user;
  if (u.accountStatus !== 'active') return null;
  return {
    id: u.id,
    email: u.email,
    role: u.role,
    emailVerifiedAt: u.emailVerifiedAt,
    mfaEnabled: u.mfaEnabled,
    accountStatus: u.accountStatus,
  };
}

export async function revokeSession(rawToken: string): Promise<void> {
  await db
    .update(schema.authSessions)
    .set({ revokedAt: new Date() })
    .where(eq(schema.authSessions.tokenHash, hashToken(rawToken)));
}

export async function revokeAllSessions(userId: string): Promise<void> {
  await db
    .update(schema.authSessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(schema.authSessions.userId, userId), isNull(schema.authSessions.revokedAt)));
}
