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

/** Where a failed analytics write is reported. Swappable so the server can route it to its logger. */
let reportFailure: (err: unknown, eventName: string) => void = (err, eventName) => {
  console.warn(`[analytics] failed to record "${eventName}":`, err instanceof Error ? err.message : err);
};

export function setAnalyticsErrorReporter(fn: (err: unknown, eventName: string) => void): void {
  reportFailure = fn;
}

/** Insert one analytics row. Split out so tests can substitute the write. */
export type AnalyticsWriter = (row: {
  userId: string | null;
  sessionId: string | null;
  eventName: string;
  properties: Record<string, unknown>;
}) => Promise<unknown>;

const dbWriter: AnalyticsWriter = (row) => db.insert(schema.analyticsEvents).values(row);

/**
 * Record a funnel / product event. NEVER throws and never rejects: analytics is
 * best-effort telemetry, so a failed insert (DB blip, bad payload, logger failure) is
 * logged and swallowed instead of failing the user's request. Callers may `await` it
 * (ordering is preserved) without needing their own try/catch.
 */
export async function emitEvent(
  eventName: FunnelEventName | (string & {}),
  ctx: AnalyticsContext = {},
  properties: Record<string, unknown> = {},
  write: AnalyticsWriter = dbWriter,
): Promise<void> {
  try {
    await write({
      userId: ctx.userId ?? null,
      sessionId: ctx.sessionId ?? null,
      eventName,
      properties,
    });
  } catch (err) {
    try {
      reportFailure(err, eventName);
    } catch {
      /* a broken reporter must not turn telemetry into a request failure either */
    }
  }
}
