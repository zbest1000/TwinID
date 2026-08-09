import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ok, riskBandRange, type RiskBand } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { requestContext } from '../../shared/http/request-context.js';
import { requireVerified } from '../../shared/authz/plugin.js';
import * as discoveryService from './discovery.service.js';
import * as findingsService from './findings.service.js';
import * as exposureService from '../exposure/exposure.service.js';
import * as repo from './discovery.repo.js';
import * as identityRepo from '../identity/identity.repo.js';
import { notFound } from '../../shared/http/errors.js';

const ownershipSchema = z.object({ ownership: z.enum(['mine', 'not_mine', 'unsure']) });
const phoneLookupSchema = z.object({ phone: z.string().min(7).max(20) });
const emailAccountsSchema = z.object({ email: z.string().email().max(254) });
const statusSchema = z.object({
  status: z.enum([
    'new',
    'monitoring',
    'action_pending',
    'action_in_progress',
    'removed',
    'failed',
    'ignored',
    'escalated',
  ]),
});

const bandRange: Record<string, { min: number; max: number }> = {
  very_high: { min: 95, max: 100 },
  high: { min: 80, max: 94 },
  medium: { min: 60, max: 79 },
  low: { min: 0, max: 59 },
};

const RISK_BANDS = new Set<RiskBand>(['high', 'moderate', 'low']);

export async function registerDiscoveryRoutes(app: FastifyInstance): Promise<void> {
  // Tighter rate limit on the expensive scan endpoint (§10).
  app.post('/discover/start', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const user = requireVerified(req);
    // inline mode → full summary; redis mode → { jobId, status: 'queued' } to poll.
    const result = await discoveryService.startDiscovery(user.id, requestContext(req));
    return ok(result, req.id);
  });

  // "Which brokers/agencies have my phone number?" — a focused phone-scoped scan.
  app.post(
    '/discover/phone',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const user = requireVerified(req);
      const { phone } = parse(phoneLookupSchema, req.body);
      // Returns a job handle immediately; the scan runs in the background (poll /lookups/:id).
      const handle = await discoveryService.startPhoneLookup(user.id, phone, requestContext(req));
      return ok(handle, req.id);
    },
  );

  // Poll a background lookup's status + result; cancel a running one. Both own-identity.
  app.get('/lookups/:jobId', async (req) => {
    const user = requireVerified(req);
    const { jobId } = req.params as { jobId: string };
    return ok(await discoveryService.lookupStatus(user.id, jobId), req.id);
  });

  app.post('/lookups/:jobId/cancel', async (req) => {
    const user = requireVerified(req);
    const { jobId } = req.params as { jobId: string };
    return ok(await discoveryService.cancelLookup(user.id, jobId, requestContext(req)), req.id);
  });

  // "Which online services is my email registered on?" — OSINT account footprint.
  app.post(
    '/discover/email-accounts',
    { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } },
    async (req) => {
      const user = requireVerified(req);
      const { email } = parse(emailAccountsSchema, req.body);
      const handle = await discoveryService.startEmailAccountLookup(user.id, email, requestContext(req));
      return ok(handle, req.id);
    },
  );

  app.get('/discover/jobs', async (req) => {
    const user = requireVerified(req);
    const identity = await identityRepo.getByUserId(user.id);
    if (!identity) throw notFound('No identity profile yet.');
    return ok(await repo.listJobs(identity.id), req.id);
  });

  app.get('/findings', async (req) => {
    const user = requireVerified(req);
    const q = req.query as Record<string, string | undefined>;
    const filter: repo.FindingFilter = {
      ownership: q.ownership,
      status: q.status,
      sourceType: q.sourceType,
    };
    if (q.band && bandRange[q.band]) {
      filter.minConfidence = bandRange[q.band]!.min;
      filter.maxConfidence = bandRange[q.band]!.max;
    }
    if (q.riskBand && RISK_BANDS.has(q.riskBand as RiskBand)) {
      const range = riskBandRange(q.riskBand as RiskBand);
      filter.minRisk = range.min;
      filter.maxRisk = range.max;
    }
    return ok(await findingsService.list(user.id, filter), req.id);
  });

  app.get('/findings/:id', async (req) => {
    const user = requireVerified(req);
    const { id } = req.params as { id: string };
    return ok(await findingsService.detail(user.id, id, requestContext(req)), req.id);
  });

  app.get('/findings/:id/graph', async (req) => {
    const user = requireVerified(req);
    const { id } = req.params as { id: string };
    return ok(await findingsService.graph(user.id, id), req.id);
  });

  app.patch('/findings/:id/ownership', async (req) => {
    const user = requireVerified(req);
    const { id } = req.params as { id: string };
    const { ownership } = parse(ownershipSchema, req.body);
    return ok(await findingsService.setOwnership(user.id, id, ownership, requestContext(req)), req.id);
  });

  app.patch('/findings/:id/status', async (req) => {
    const user = requireVerified(req);
    const { id } = req.params as { id: string };
    const { status } = parse(statusSchema, req.body);
    return ok(await findingsService.setStatus(user.id, id, status, requestContext(req)), req.id);
  });

  // The whole-footprint knowledge graph: YOU → signals → sources that expose them.
  app.get('/footprint/graph', async (req) => {
    const user = requireVerified(req);
    return ok(await findingsService.footprint(user.id), req.id);
  });

  app.get('/exposure/score', async (req) => {
    const user = requireVerified(req);
    const identity = await identityRepo.getByUserId(user.id);
    if (!identity) throw notFound('No identity profile yet.');
    return ok(await exposureService.current(identity.id), req.id);
  });

  app.get('/exposure/history', async (req) => {
    const user = requireVerified(req);
    const identity = await identityRepo.getByUserId(user.id);
    if (!identity) throw notFound('No identity profile yet.');
    return ok(await exposureService.history(identity.id), req.id);
  });
}
