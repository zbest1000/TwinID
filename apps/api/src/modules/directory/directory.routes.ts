import type { FastifyInstance } from 'fastify';
import { ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { notFound } from '../../shared/http/errors.js';
import { sendAttachment } from '../../shared/http/attachment.js';
import { requestContext } from '../../shared/http/request-context.js';
import { requireRole, requireUser } from '../../shared/authz/plugin.js';
import {
  adminListSchema,
  applyImportSchema,
  createBrokerSchema,
  decideSuggestionSchema,
  exportSchema,
  idSchema,
  publicListSchema,
  updateBrokerSchema,
  verifyBrokerSchema,
} from './directory.schemas.js';
import * as service from './directory.service.js';

const TOTAL = 'x-total-count';

/** A malformed id can't name a record: 404 rather than letting Postgres reject it. */
function idParam(params: unknown, key = 'id'): string {
  const parsed = idSchema.safeParse((params as Record<string, unknown>)[key]);
  if (!parsed.success) throw notFound('Broker not found.');
  return parsed.data;
}

// These reach out to other sites, so they are tighter than the global limit.
const outbound = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });

export async function registerDirectoryRoutes(app: FastifyInstance): Promise<void> {
  // ── Signed-in users: read-only ──
  app.get('/brokers', async (req, reply) => {
    requireUser(req);
    const { items, total } = await service.listPublic(parse(publicListSchema, req.query));
    reply.header(TOTAL, String(total));
    return ok(items, req.id);
  });
  app.get('/brokers/:id', async (req) => {
    requireUser(req);
    return ok(await service.getPublic(idParam(req.params)), req.id);
  });

  // ── Staff (admin role) ──
  app.get('/admin/brokers/summary', async (req) => {
    requireRole(req, 'admin');
    return ok(await service.summary(), req.id);
  });
  app.get('/admin/brokers', async (req, reply) => {
    requireRole(req, 'admin');
    const { items, total } = await service.listAdmin(parse(adminListSchema, req.query));
    reply.header(TOTAL, String(total));
    return ok(items, req.id);
  });
  app.get('/admin/brokers/export', async (req, reply) => {
    const admin = requireRole(req, 'admin');
    const { format } = parse(exportSchema, req.query);
    return sendAttachment(reply, await service.exportDirectory(admin.id, format, requestContext(req)));
  });
  app.get('/admin/brokers/:id', async (req) => {
    requireRole(req, 'admin');
    return ok(await service.adminDetail(idParam(req.params)), req.id);
  });
  app.post('/admin/brokers', async (req, reply) => {
    const admin = requireRole(req, 'admin');
    const input = parse(createBrokerSchema, req.body);
    reply.code(201);
    return ok(await service.create(admin.id, input, requestContext(req)), req.id);
  });
  app.patch('/admin/brokers/:id', async (req) => {
    const admin = requireRole(req, 'admin');
    const input = parse(updateBrokerSchema, req.body);
    return ok(await service.update(admin.id, idParam(req.params), input, requestContext(req)), req.id);
  });
  app.post('/admin/brokers/:id/verify', async (req) => {
    const admin = requireRole(req, 'admin');
    const { note } = parse(verifyBrokerSchema, req.body ?? {});
    return ok(await service.verify(admin.id, idParam(req.params), note, requestContext(req)), req.id);
  });
  app.post('/admin/brokers/:id/check', outbound(20), async (req) => {
    const admin = requireRole(req, 'admin');
    return ok(await service.checkNow(admin.id, idParam(req.params), requestContext(req)), req.id);
  });
  app.post('/admin/brokers/:id/suggestions/:suggestionId', async (req) => {
    const admin = requireRole(req, 'admin');
    const input = parse(decideSuggestionSchema, req.body);
    return ok(
      await service.decideSuggestion(admin.id, idParam(req.params), idParam(req.params, 'suggestionId'), input, requestContext(req)),
      req.id,
    );
  });
  app.post('/admin/brokers/import/preview', outbound(6), async (req) => {
    requireRole(req, 'admin');
    return ok(await service.previewWorkbook(), req.id);
  });
  app.post('/admin/brokers/import/apply', outbound(6), async (req) => {
    const admin = requireRole(req, 'admin');
    const { hash } = parse(applyImportSchema, req.body);
    return ok(await service.applyWorkbook(admin.id, hash, requestContext(req)), req.id);
  });
}
