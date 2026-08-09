import { db, schema } from '@twinid/db';
import type { FunnelEventName } from '@twinid/shared';

/**
 * Activation funnel + product analytics (§2.2). Instrumented from the first commit.
 * Events are append-only rows we can later aggregate into a funnel report.
 *
 * `eventName` accepts the typed funnel events plus any free-form product event.
 */
export interface AnalyticsContext {
  userId?: string | null;
  sessionId?: string | null;
}

export async function emitEvent(
  eventName: FunnelEventName | (string & {}),
  ctx: AnalyticsContext = {},
  properties: Record<string, unknown> = {},
): Promise<void> {
  await db.insert(schema.analyticsEvents).values({
    userId: ctx.userId ?? null,
    sessionId: ctx.sessionId ?? null,
    eventName,
    properties,
  });
}
