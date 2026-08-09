import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { requestContext } from '../../shared/http/request-context.js';
import { requireUser, requireVerified } from '../../shared/authz/plugin.js';
import * as accountService from './account.service.js';

// Credentials for cancelling a scheduled deletion. Scheduling revokes every
// session (and resolveSession refuses non-active accounts), so this endpoint
// cannot rely on a cookie — see cancelDeletionWithCredentials.
const cancelDeletionSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(1).max(200),
  totp: z.string().min(6).max(10).optional(),
});

// Sensitive account-lifecycle endpoints share the export throttle (§10).
const accountThrottle = { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } };

export async function registerAccountRoutes(app: FastifyInstance): Promise<void> {
  // Export is sensitive + potentially large → tighter rate limit (§10).
  app.get('/account/export', accountThrottle, async (req) => {
    const user = requireVerified(req);
    return ok(await accountService.exportData(user.id, requestContext(req)), req.id);
  });

  // requireUser (not requireVerified): the right to erasure applies to accounts
  // that never verified their email, too.
  app.post('/account/delete', accountThrottle, async (req) => {
    const user = requireUser(req);
    return ok(await accountService.scheduleDeletion(user.id, requestContext(req)), req.id);
  });

  // Credential-authenticated (no session can exist once deletion is scheduled).
  app.post('/account/delete/cancel', accountThrottle, async (req) => {
    const input = parse(cancelDeletionSchema, req.body);
    return ok(await accountService.cancelDeletionWithCredentials(input, requestContext(req)), req.id);
  });
}
