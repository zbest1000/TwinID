import type { FastifyInstance } from 'fastify';
import { ok } from '@twinid/shared';
import { currentFeatures } from './features.service.js';

/**
 * GET /features — public, no auth. Which optional capabilities this deployment really
 * has, so the web can show what is not ready as "Coming soon" instead of offering it.
 * Nothing user-specific; cacheable for a minute.
 */
export async function registerFeatureRoutes(app: FastifyInstance): Promise<void> {
  app.get('/features', async (req, reply) => {
    void reply.header('cache-control', 'public, max-age=60');
    return ok(currentFeatures(), req.id);
  });
}
