import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { db, schema } from '@twinid/db';

/** DB access for agent-assisted removal: authorizations + correspondence thread. */

export async function getActiveAuthorization(userId: string) {
  const rows = await db
    .select()
    .from(schema.removalAuthorizations)
    .where(
      and(
        eq(schema.removalAuthorizations.userId, userId),
        isNull(schema.removalAuthorizations.revokedAt),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function upsertAuthorization(
  userId: string,
  input: { authorizedName: string; ccClient: boolean },
) {
  const existing = await getActiveAuthorization(userId);
  if (existing) {
    const rows = await db
      .update(schema.removalAuthorizations)
      .set({ authorizedName: input.authorizedName, ccClient: input.ccClient, updatedAt: new Date() })
      .where(eq(schema.removalAuthorizations.id, existing.id))
      .returning();
    return rows[0]!;
  }
  const rows = await db
    .insert(schema.removalAuthorizations)
    .values({ userId, authorizedName: input.authorizedName, ccClient: input.ccClient })
    .returning();
  return rows[0]!;
}

export async function revokeAuthorization(userId: string): Promise<boolean> {
  const existing = await getActiveAuthorization(userId);
  if (!existing) return false;
  await db
    .update(schema.removalAuthorizations)
    .set({ revokedAt: new Date(), updatedAt: new Date() })
    .where(eq(schema.removalAuthorizations.id, existing.id));
  return true;
}

export async function insertMessage(input: {
  actionId: string;
  direction: 'outbound' | 'inbound';
  replyToken?: string | null;
  fromAddr?: string | null;
  toAddr?: string | null;
  ccAddr?: string | null;
  subject?: string | null;
  body?: string | null;
  externalId?: string | null;
}) {
  const rows = await db
    .insert(schema.removalMessages)
    .values({
      actionId: input.actionId,
      direction: input.direction,
      replyToken: input.replyToken ?? null,
      fromAddr: input.fromAddr ?? null,
      toAddr: input.toAddr ?? null,
      ccAddr: input.ccAddr ?? null,
      subject: input.subject ?? null,
      body: input.body ?? null,
      externalId: input.externalId ?? null,
    })
    .returning();
  return rows[0]!;
}

/**
 * Stamp an outbound message with the provider's message id once the provider has
 * ACCEPTED it. A non-null external id on an outbound row is the proof-of-send.
 */
export async function markMessageSent(messageId: string, externalId: string): Promise<void> {
  await db
    .update(schema.removalMessages)
    .set({ externalId, updatedAt: new Date() })
    .where(eq(schema.removalMessages.id, messageId));
}

export async function listMessages(actionId: string) {
  return db
    .select()
    .from(schema.removalMessages)
    .where(eq(schema.removalMessages.actionId, actionId))
    .orderBy(asc(schema.removalMessages.receivedAt));
}

/** Idempotency: has this provider message id already been recorded? (at-least-once delivery) */
export async function messageByExternalId(externalId: string) {
  const rows = await db
    .select({ id: schema.removalMessages.id })
    .from(schema.removalMessages)
    .where(eq(schema.removalMessages.externalId, externalId))
    .limit(1);
  return rows[0] ?? null;
}

/** Route an inbound broker reply back to its action via the outbound reply token. */
export async function actionIdByReplyToken(replyToken: string): Promise<string | null> {
  const rows = await db
    .select({ actionId: schema.removalMessages.actionId })
    .from(schema.removalMessages)
    .where(
      and(
        eq(schema.removalMessages.replyToken, replyToken),
        eq(schema.removalMessages.direction, 'outbound'),
      ),
    )
    .orderBy(desc(schema.removalMessages.receivedAt))
    .limit(1);
  return rows[0]?.actionId ?? null;
}
