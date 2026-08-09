import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { FunnelEvent, ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { emitEvent } from '../../shared/events/analytics.js';

/**
 * Public, anonymous top-of-funnel instrumentation (§2.2 / DoD #12). The landing page
 * fires `visited` on first load so the activation funnel has a real first step — it
 * was defined (FunnelEvent.VISITED) but never emitted (audit reality-check). No auth;
 * rate-limited so it can't be used to flood the events table.
 */
const visitedSchema = z.object({ sessionId: z.string().max(200).optional() });

export async function registerAnalyticsRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/analytics/visited',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req) => {
      const { sessionId } = parse(visitedSchema, req.body ?? {});
      await emitEvent(
        FunnelEvent.VISITED,
        { userId: null, sessionId: sessionId ?? req.id },
        { userAgent: req.headers['user-agent'] ?? null },
      );
      return ok({ recorded: true }, req.id);
    },
  );
}
