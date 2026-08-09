import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { requestContext } from '../../shared/http/request-context.js';
import { requireRole } from '../../shared/authz/plugin.js';
import * as osintService from './osint.service.js';

// A bare hostname only — prevents injecting Shodan filter keywords (e.g. "net:…").
const lookupSchema = z.object({
  domain: z
    .string()
    .min(3)
    .max(253)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9.-]*[a-zA-Z0-9]$/, 'Enter a bare domain (e.g. example.com)'),
});

export async function registerOsintRoutes(app: FastifyInstance): Promise<void> {
  // Staff-only: infrastructure exposure recon via Shodan (no-op until SHODAN_API_KEY set).
  app.post('/osint/infrastructure', async (req) => {
    const admin = requireRole(req, 'admin');
    const { domain } = parse(lookupSchema, req.body);
    return ok(
      await osintService.infrastructureExposure(admin.id, domain, requestContext(req)),
      req.id,
    );
  });
}
