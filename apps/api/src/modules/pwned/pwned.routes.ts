import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { requireVerified } from '../../shared/authz/plugin.js';
import { PwnedPasswordsProvider } from '../../shared/providers/pwned-passwords.js';

const rangeSchema = z.object({
  prefix: z.string().regex(/^[0-9a-fA-F]{5}$/, 'prefix must be exactly 5 hex characters'),
});

const provider = new PwnedPasswordsProvider();

export async function registerPwnedRoutes(app: FastifyInstance): Promise<void> {
  // k-anonymity password check: the browser SHA-1-hashes the password and sends ONLY the
  // first 5 hex chars. We proxy that prefix to HIBP and return the raw suffix:count lines;
  // the browser matches its own suffix locally. The password/full hash never reach us and
  // nothing is stored — so this stays inside the "never handle password material" guardrail.
  app.post(
    '/pwned-password/range',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req) => {
      requireVerified(req); // gate the proxy to signed-in, verified users
      const { prefix } = parse(rangeSchema, req.body);
      const results = await provider.range(prefix);
      return ok({ prefix: prefix.toUpperCase(), results }, req.id);
    },
  );
}
