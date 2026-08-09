import { and, eq } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import type { ConsentCategory } from './consent.schemas.js';

/** DB access for consent grants. One row per (user, category); we upsert manually. */

export async function listForUser(userId: string) {
  return db.select().from(schema.consentGrants).where(eq(schema.consentGrants.userId, userId));
}

export async function getGrant(userId: string, category: ConsentCategory) {
  const rows = await db
    .select()
    .from(schema.consentGrants)
    .where(
      and(eq(schema.consentGrants.userId, userId), eq(schema.consentGrants.category, category)),
    )
    .limit(1);
  return rows[0] ?? null;
}

/** Returns the new granted state if it actually changed, otherwise null. */
export async function setGrant(
  userId: string,
  category: ConsentCategory,
  granted: boolean,
): Promise<{ changed: boolean }> {
  const existing = await getGrant(userId, category);
  const now = new Date();
  if (!existing) {
    await db.insert(schema.consentGrants).values({
      userId,
      category,
      granted,
      grantedAt: granted ? now : null,
      revokedAt: granted ? null : now,
    });
    return { changed: true };
  }
  if (existing.granted === granted) return { changed: false };
  await db
    .update(schema.consentGrants)
    .set({
      granted,
      grantedAt: granted ? now : existing.grantedAt,
      revokedAt: granted ? null : now,
      updatedAt: now,
    })
    .where(eq(schema.consentGrants.id, existing.id));
  return { changed: true };
}

export async function hasConsent(userId: string, category: ConsentCategory): Promise<boolean> {
  const grant = await getGrant(userId, category);
  return grant?.granted === true;
}
