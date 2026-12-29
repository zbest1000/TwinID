import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { CONFIDENCE_BANDS, confidenceBandRange, ok, riskBandRange, type ConfidenceBandKey, type RiskBand } from '@twinid/shared';
import { parse } from '../../shared/http/validation.js';
import { requestContext } from '../../shared/http/request-context.js';
import { requireVerified } from '../../shared/authz/plugin.js';
import * as discoveryService from './discovery.service.js';
import * as findingsService from './findings.service.js';
import * as exposureService from '../exposure/exposure.service.js';
import * as repo from './discovery.repo.js';
import * as identityRepo from '../identity/identity.repo.js';
import { badRequest, notFound } from '../../shared/http/errors.js';
import { requireFeature } from '../features/features.service.js';

const ownershipSchema = z.object({ ownership: z.enum(['mine', 'not_mine', 'unsure', 'unreviewed']) });
const phoneLookupSchema = z.object({
  phone: z.string().min(7).max(20),
  // "This is my number" — required (true) only when the number is not on the profile yet.
  attestOwnership: z.boolean().optional(),
});
const jobIdSchema = z.string().uuid();

/** A malformed id can't name a job: answer 404 rather than letting Postgres reject it. */
function jobIdParam(params: unknown): string {
  const raw = (params as { jobId?: string; id?: string }).jobId ?? (params as { id?: string }).id;
  const parsed = jobIdSchema.safeParse(raw);
  if (!parsed.success) throw notFound('Job not found.');
  return parsed.data;
}
const emailAccountsSchema = z.object({ email: z.string().email().max(254) });
// `removed` is NOT user-settable: it is reached only through the verification flow.
// The action_* / failed states are driven by the actions flow.
const statusSchema = z.object({ status: z.enum(findingsService.USER_SETTABLE_STATUSES) });

const CONFIDENCE_BAND_KEYS = new Set<string>(CONFIDENCE_BANDS.map((b) => b.band));

const RISK_BANDS = new Set<RiskBand>(['high', 'moderate', 'low']);

const OWNERSHIP_VALUES = new Set<string>(['unreviewed', 'mine', 'not_mine', 'unsure']);
const STATUS_VALUES = new Set<string>([
  'new',
  'monitoring',
  'action_pending',
  'action_in_progress',
  'removed',
  'failed',
  'ignored',
  'escalated',
  'reappeared',
]);

const findingIdSchema = z.string().uuid();

/** A malformed id can't name a finding: answer 404 rather than letting Postgres reject it. */
function findingIdParam(params: unknown): string {
  const parsed = findingIdSchema.safeParse((params as { id?: string }).id);
  if (!parsed.success) throw notFound('Finding not found.');
  return parsed.data;
}

/** Response header carrying the total number of findings matching the filter. */
export const TOTAL_COUNT_HEADER = 'x-total-count';

/**
 * Parse the GET /findings query string. Unknown / malformed values are ignored rather
 * than rejected, so an old client or a hand-edited URL still gets a sensible list.
 */
export function parseFindingsQuery(q: Record<string, string | undefined>): repo.FindingFilter {
  const filter: repo.FindingFilter = {
    // Enum-typed columns: an unknown value would make Postgres reject the query.
    ownership: q.ownership && OWNERSHIP_VALUES.has(q.ownership) ? q.ownership : undefined,
    status: q.status && STATUS_VALUES.has(q.status) ? q.status : undefined,
    sourceType: q.sourceType ? q.sourceType.slice(0, 40) : undefined,
  };
  if (q.band && CONFIDENCE_BAND_KEYS.has(q.band)) {
    const range = confidenceBandRange(q.band as ConfidenceBandKey);
    filter.minConfidence = range.min;
    filter.maxConfidence = range.max;
  }
  if (q.riskBand && RISK_BANDS.has(q.riskBand as RiskBand)) {
    const range = riskBandRange(q.riskBand as RiskBand);
    filter.minRisk = range.min;
    filter.maxRisk = range.max;
  }
  const search = q.q?.trim().slice(0, 200);
  if (search) filter.q = search;
  if (q.sort && (repo.FINDING_SORTS as readonly string[]).includes(q.sort)) {
    filter.sort = q.sort as repo.FindingSort;
  }
  const limit = Number.parseInt(q.limit ?? '', 10);
  filter.limit = Number.isFinite(limit)
    ? Math.min(Math.max(limit, 1), repo.FINDINGS_MAX_LIMIT)
    : repo.FINDINGS_DEFAULT_LIMIT;
  const offset = Number.parseInt(q.offset ?? '', 10);
  filter.offset = Number.isFinite(offset) ? Math.max(offset, 0) : 0;
  return filter;
}

function withTotal(reply: FastifyReply, total: number): void {
  void reply.header(TOTAL_COUNT_HEADER, String(total));
}

export async function registerDiscoveryRoutes(app: FastifyInstance): Promise<void> {
  // Tighter rate limit on the expensive scan endpoint (§10).
  // ALWAYS 202 { jobId, status: 'queued' } — same shape in inline and redis jobs modes.
  // The scan runs off the request; poll GET /discover/jobs/:id. 409 scan_in_progress
  // (details.jobId) when one is already queued/running for this identity.
  app.post(
    '/discover/start',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const user = requireVerified(req);
      const handle = await discoveryService.startDiscovery(user.id, requestContext(req));
      reply.code(202);
      return ok(handle, req.id);
    },
  );

  // Poll a full scan: status + real progress counts + (when done) the summary.
  app.get('/discover/jobs/:id', async (req) => {
    const user = requireVerified(req);
    return ok(await discoveryService.scanJobStatus(user.id, jobIdParam(req.params)), req.id);
  });

  // Cooperatively cancel a queued/running scan. Findings already saved are kept.
  app.post('/discover/jobs/:id/cancel', async (req) => {
    const user = requireVerified(req);
    return ok(
      await discoveryService.cancelScan(user.id, jobIdParam(req.params), requestContext(req)),
      req.id,
    );
  });

  // "Which brokers/agencies have my phone number?" — a focused phone-scoped scan.
  app.post(
    '/discover/phone',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      // Needs a real search provider (or the demo mock outside production).
      requireFeature('phoneLookup');
      const user = requireVerified(req);
      const { phone, attestOwnership } = parse(phoneLookupSchema, req.body);
      // Matching only understands US numbers — say so up front rather than run a
      // lookup that cannot match anything.
      if (!discoveryService.usPhoneE164(phone)) {
        throw badRequest(discoveryService.US_ONLY_PHONE_MESSAGE);
      }
      // Returns a job handle immediately; the scan runs in the background (poll /lookups/:id).
      const handle = await discoveryService.startPhoneLookup(user.id, phone, requestContext(req), {
        attestOwnership,
      });
      return ok(handle, req.id);
    },
  );

  // Poll a background lookup's status + result; cancel a running one. Both own-identity.
  app.get('/lookups/:jobId', async (req) => {
    const user = requireVerified(req);
    return ok(await discoveryService.lookupStatus(user.id, jobIdParam(req.params)), req.id);
  });

  app.post('/lookups/:jobId/cancel', async (req) => {
    const user = requireVerified(req);
    return ok(
      await discoveryService.cancelLookup(user.id, jobIdParam(req.params), requestContext(req)),
      req.id,
    );
  });

  // "Which online services is my email registered on?" — OSINT account footprint.
  app.post(
    '/discover/email-accounts',
    { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } },
    async (req) => {
      // ACCOUNT_PROVIDER=none (allowed in production) returns nothing at all, which would
      // read as "no accounts found". Refuse plainly instead.
      requireFeature('accountLookup');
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

  // Query: ownership, status, sourceType, band, riskBand, q, sort, limit (default 50,
  // max 200), offset. The body stays a plain array; the total matching the filter is
  // returned in the `x-total-count` response header.
  app.get('/findings', async (req, reply) => {
    const user = requireVerified(req);
    const filter = parseFindingsQuery(req.query as Record<string, string | undefined>);
    const page = await findingsService.listPage(user.id, filter);
    withTotal(reply, page.total);
    return ok(page.items, req.id);
  });

  app.get('/findings/:id', async (req) => {
    const user = requireVerified(req);
    const id = findingIdParam(req.params);
    return ok(await findingsService.detail(user.id, id, requestContext(req)), req.id);
  });

  app.get('/findings/:id/graph', async (req) => {
    const user = requireVerified(req);
    const id = findingIdParam(req.params);
    return ok(await findingsService.graph(user.id, id), req.id);
  });

  // Returns the refreshed findings page (same query params + header as GET /findings),
  // so a client can pass its current filters and stay on the page it was showing.
  app.patch('/findings/:id/ownership', async (req, reply) => {
    const user = requireVerified(req);
    const id = findingIdParam(req.params);
    const { ownership } = parse(ownershipSchema, req.body);
    const filter = parseFindingsQuery(req.query as Record<string, string | undefined>);
    const page = await findingsService.setOwnership(user.id, id, ownership, requestContext(req), filter);
    withTotal(reply, page.total);
    return ok(page.items, req.id);
  });

  app.patch('/findings/:id/status', async (req) => {
    const user = requireVerified(req);
    const id = findingIdParam(req.params);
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

  // Dashboard summary: score, band, 7-day delta, what drives the score, totals, scan
  // coverage, the next best action and the 90-day trend — one own-identity call.
  app.get('/exposure/summary', async (req) => {
    const user = requireVerified(req);
    const identity = await identityRepo.getByUserId(user.id);
    if (!identity) throw notFound('No identity profile yet.');
    return ok(await exposureService.summary(identity.id), req.id);
  });

  app.get('/exposure/history', async (req) => {
    const user = requireVerified(req);
    const identity = await identityRepo.getByUserId(user.id);
    if (!identity) throw notFound('No identity profile yet.');
    return ok(await exposureService.history(identity.id), req.id);
  });
}
