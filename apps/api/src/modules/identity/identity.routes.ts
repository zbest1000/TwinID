import type { FastifyInstance } from 'fastify';
import type { z, ZodTypeAny } from 'zod';
import { importPayloadFromFile, isAccountExport, ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { badRequest } from '../../shared/http/errors.js';
import { requestContext } from '../../shared/http/request-context.js';
import { sendAttachment } from '../../shared/http/attachment.js';
import { requireVerified } from '../../shared/authz/plugin.js';
import * as identityService from './identity.service.js';
import * as importService from './import.service.js';
import * as resumeService from './resume.service.js';
import {
  aliasSchema,
  businessSchema,
  propertySchema,
  createIdentitySchema,
  emailSchema,
  employerSchema,
  importIdentitySchema,
  locationSchema,
  parseTextSchema,
  phoneSchema,
  schoolSchema,
  updateIdentitySchema,
} from './identity.schemas.js';

/**
 * Identity routes. All require a verified email (requireVerified) — building a
 * profile is a sensitive flow. Ownership is enforced inside the service for every
 * mutation, so a user can only ever touch their own identity (third-party
 * discovery guardrail, §3).
 */
export async function registerIdentityRoutes(app: FastifyInstance): Promise<void> {
  app.get('/identities', async (req) => {
    const user = requireVerified(req);
    const identity = await identityService.getMyIdentity(user.id);
    return ok(identity ? [identity] : [], req.id);
  });

  app.post('/identities', async (req, reply) => {
    const user = requireVerified(req);
    const input = parse(createIdentitySchema, req.body);
    const result = await identityService.createIdentity(user.id, input, requestContext(req));
    reply.code(201);
    return ok(result, req.id);
  });

  // Résumé upload (multipart, PDF/DOCX) → text-only extraction → suggestions the user
  // approves (brief §2.1 #3). Rate-limited; the file is stored, never auto-applied.
  app.post(
    '/identities/resume',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const user = requireVerified(req);
      const data = await req.file();
      if (!data) throw badRequest('No file uploaded.');
      const buffer = await data.toBuffer();
      const result = await resumeService.processResumeUpload(
        user.id,
        { buffer, filename: data.filename, contentType: data.mimetype },
        requestContext(req),
      );
      return ok(result, req.id);
    },
  );

  app.get('/identities/documents', async (req) => {
    const user = requireVerified(req);
    return ok(await resumeService.listResumes(user.id), req.id);
  });

  // Download the original résumé file (owner only, always as an attachment).
  app.get('/identities/documents/:id/file', async (req, reply) => {
    const user = requireVerified(req);
    const { id } = req.params as { id: string };
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw badRequest('Invalid document id.');
    const file = await resumeService.documentFile(user.id, id, requestContext(req));
    return sendAttachment(reply, file);
  });

  app.post('/identities/document/delete', async (req) => {
    const user = requireVerified(req);
    const id = (req.query as { id?: string }).id;
    if (!id) throw badRequest('Missing document id.');
    await resumeService.deleteResume(user.id, id, requestContext(req));
    return ok({ deleted: true }, req.id);
  });

  app.patch('/identities/:id', async (req) => {
    const user = requireVerified(req);
    const { id } = req.params as { id: string };
    const input = parse(updateIdentitySchema, req.body);
    const result = await identityService.updateIdentity(user.id, id, input, requestContext(req));
    return ok(result, req.id);
  });

  // Accepts a raw import body OR a TwinID file as downloaded: the account export
  // (v2 `sections.identity`, legacy v1 `identity`) or an identity snapshot — only the
  // identity part is read (importPayloadFromFile). A whole export can exceed the global
  // 128 KB body limit, so this route allows up to 8 MB and is throttled.
  app.post('/identities/import', { bodyLimit: 8 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const user = requireVerified(req);
    const body = req.body as unknown;
    const isFile =
      isAccountExport(body) ||
      (!!body && typeof body === 'object' && 'identity' in (body as object) && 'signalCount' in (body as object));
    const input = parse(importIdentitySchema, isFile ? importPayloadFromFile(body) : body);
    const result = await importService.importSignals(user.id, input, requestContext(req));
    reply.code(201);
    return ok(result, req.id);
  });

  // Text-only resume/CV parse → returns suggestions to approve (never auto-saves).
  app.post('/identities/parse-text', async (req) => {
    requireVerified(req);
    const { text } = parse(parseTextSchema, req.body);
    return ok(importService.parseText(text), req.id);
  });

  // ── Sub-resources ─────────────────────────────────────────────────────────
  const sub = <T extends ZodTypeAny>(
    path: string,
    schema: T,
    handler: (
      userId: string,
      identityId: string,
      value: z.infer<T>,
      ctx: ReturnType<typeof requestContext>,
    ) => Promise<unknown>,
  ) => {
    app.post(`/identities/:id/${path}`, async (req, reply) => {
      const user = requireVerified(req);
      const { id } = req.params as { id: string };
      const value = parse(schema, req.body);
      const result = await handler(user.id, id, value, requestContext(req));
      reply.code(201);
      return ok(result, req.id);
    });
  };

  sub('aliases', aliasSchema, (u, i, v, c) => identityService.addAlias(u, i, v, c));
  sub('emails', emailSchema, (u, i, v, c) => identityService.addEmail(u, i, v, c));
  sub('phones', phoneSchema, (u, i, v, c) => identityService.addPhone(u, i, v, c));
  sub('locations', locationSchema, (u, i, v, c) => identityService.addLocation(u, i, v, c));
  sub('employers', employerSchema, (u, i, v, c) => identityService.addEmployer(u, i, v, c));
  sub('schools', schoolSchema, (u, i, v, c) => identityService.addSchool(u, i, v, c));
  sub('businesses', businessSchema, (u, i, v, c) => identityService.addBusiness(u, i, v, c));
  sub('properties', propertySchema, (u, i, v, c) => identityService.addProperty(u, i, v, c));

  app.delete('/identities/:id/:table/:itemId', async (req) => {
    const user = requireVerified(req);
    const { id, table, itemId } = req.params as {
      id: string;
      table: string;
      itemId: string;
    };
    const allowed = [
      'aliases',
      'emails',
      'phones',
      'locations',
      'employers',
      'schools',
      'businesses',
      'properties',
    ] as const;
    if (!(allowed as readonly string[]).includes(table)) {
      return ok({ deleted: false }, req.id);
    }
    const result = await identityService.deleteSubResource(
      user.id,
      id,
      table as (typeof allowed)[number],
      itemId,
      requestContext(req),
    );
    return ok(result, req.id);
  });
}
