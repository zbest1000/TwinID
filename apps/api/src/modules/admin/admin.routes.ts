import type { FastifyInstance } from 'fastify';
import { ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { requestContext } from '../../shared/http/request-context.js';
import { requireRole } from '../../shared/authz/plugin.js';
import * as adminService from './admin.service.js';
import { breakGlassSchema, updateSourceSchema } from './admin.schemas.js';

export async function registerAdminRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/jobs', async (req) => {
    requireRole(req, 'admin');
    return ok(await adminService.listJobs(), req.id);
  });

  app.get('/admin/source-registry', async (req) => {
    requireRole(req, 'admin');
    return ok(await adminService.listSources(), req.id);
  });

  app.patch('/admin/source-registry/:id', async (req) => {
    requireRole(req, 'admin');
    const { id } = req.params as { id: string };
    const input = parse(updateSourceSchema, req.body);
    return ok(await adminService.updateSource(id, input, requestContext(req)), req.id);
  });

  app.get('/admin/escalations', async (req) => {
    requireRole(req, 'admin');
    return ok(await adminService.listEscalations(), req.id);
  });

  app.get('/admin/metrics', async (req) => {
    requireRole(req, 'admin');
    return ok(await adminService.metrics(), req.id);
  });

  app.post('/admin/break-glass', async (req) => {
    const admin = requireRole(req, 'admin');
    const input = parse(breakGlassSchema, req.body);
    return ok(await adminService.breakGlass(admin.id, input, requestContext(req)), req.id);
  });
}
