import { eq } from 'drizzle-orm';
import { db, schema } from '@twinid/db';

/** DB access for billing. Reads/writes the single user_profiles row per user. */

export async function getProfile(userId: string) {
  const rows = await db
    .select()
    .from(schema.userProfiles)
    .where(eq(schema.userProfiles.userId, userId))
    .limit(1);
  return rows[0] ?? null;
}

export async function setPlan(userId: string, planType: 'free' | 'paid') {
  const rows = await db
    .update(schema.userProfiles)
    .set({ planType, updatedAt: new Date() })
    .where(eq(schema.userProfiles.userId, userId))
    .returning();
  return rows[0] ?? null;
}

export async function setConcierge(userId: string, purchased: boolean) {
  const rows = await db
    .update(schema.userProfiles)
    .set({ conciergePurchased: purchased, updatedAt: new Date() })
    .where(eq(schema.userProfiles.userId, userId))
    .returning();
  return rows[0] ?? null;
}
