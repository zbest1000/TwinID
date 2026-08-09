import { createHash } from 'node:crypto';
import {
  FunnelEvent,
  bandFor,
  explainMatch,
  scoreConfidence,
  type MatchedSignal,
  type SignalType,
} from '@twinid/shared';
import { assertOwnIdentity } from '../../shared/guardrails.js';
import { notFound, badRequest } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import {
  getAccountDiscoveryProvider,
  getBreachCatalogProvider,
  getBreachProvider,
  getPasteProvider,
  getSearchProvider,
} from '../../shared/providers/factory.js';
import type { AccountHit } from '../../shared/providers/interfaces.js';
import { enrichBreach } from './breach-enrich.js';
import { dispatcher, QUEUE } from '../../shared/jobs/dispatcher.js';
import { config } from '../../config.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as identityRepo from '../identity/identity.repo.js';
import * as consentRepo from '../consent/consent.repo.js';
import * as exposureService from '../exposure/exposure.service.js';
import { buildProfile, generateQueries, phoneQueries, type QuerySpec } from './queries.js';
import { normalizePhoneE164, normalizeUrl, safeHttpUrl, verifyResultSignals } from './normalize.js';
import { deriveRisk } from './risk.js';
import * as repo from './discovery.repo.js';

const RESULTS_PER_QUERY = 3;

/** Bound the broker fan-out to control paid-search-API cost (config.discovery). */
function capBrokers<T>(brokers: T[]): T[] {
  const cap = config.discovery.maxBrokersPerScan;
  return cap > 0 ? brokers.slice(0, cap) : brokers;
}

const SIGNAL_TO_ENTITY: Record<SignalType, string> = {
  email_exact: 'email',
  phone_exact: 'phone',
  username_unique: 'username',
  name_full: 'name',
  employer: 'employer',
  location_city: 'location',
  school: 'school',
};

export interface ScanSummary {
  jobId: string;
  found: number;
  suppressed: number;
  deduped: number;
  byBand: Record<string, number>;
  exposureScore: number;
  /** True if one or more source categories failed but others succeeded (audit F06). */
  partial: boolean;
  errors: string[];
}

/** Payload the discovery worker receives (redis mode) or runs inline. */
export interface DiscoveryJobPayload {
  jobId: string;
  userId: string;
  sessionId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/**
 * User-initiated scan entrypoint. Validates + creates the job synchronously (so a
 * bad request fails fast), then dispatches execution. In inline mode this runs the
 * scan and returns the full summary; in redis mode it enqueues and returns the job
 * id so the client can poll /discover/jobs (audit F02 — off the request thread).
 */
export async function startDiscovery(
  userId: string,
  ctx: ReqCtx,
): Promise<ScanSummary | { jobId: string; status: 'queued' }> {
  const { identity, jobId } = await prepareScan(userId, ctx);
  await emitEvent(FunnelEvent.STARTED_SCAN, { userId, sessionId: ctx.sessionId });

  const result = await dispatcher.dispatch<ScanSummary>(QUEUE.discovery, {
    jobId,
    userId,
    sessionId: ctx.sessionId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  } satisfies DiscoveryJobPayload);

  if (typeof result === 'object' && result !== null && 'enqueued' in result) {
    return { jobId, status: 'queued' };
  }
  return result;
}

/** Synchronous scan used by monitoring (already inside a job/worker context). */
export async function scanNow(userId: string, ctx: ReqCtx): Promise<ScanSummary> {
  const { jobId } = await prepareScan(userId, ctx);
  return runScan({
    jobId,
    userId,
    sessionId: ctx.sessionId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
}

/** Validate ownership + consent and create the queued job row. */
async function prepareScan(userId: string, ctx: ReqCtx): Promise<{ identity: { id: string }; jobId: string }> {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('Create your identity profile before scanning.');
  assertOwnIdentity(userId, identity.userId); // §3: own identity only

  const consents = await consentRepo.listForUser(userId);
  const granted = consents.filter((c) => c.granted);
  if (granted.length === 0) {
    throw badRequest('Grant consent for at least one category before scanning.');
  }

  const job = await repo.createJob(identity.id, 'discovery', 'user');
  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'discovery.start',
    targetType: 'discovery_job',
    targetId: job.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return { identity: { id: identity.id }, jobId: job.id };
}

/**
 * Execute a prepared discovery job. Runs per-consented-category with failure
 * ISOLATION (audit F06): a provider error in one category is recorded and the scan
 * continues with the others, the job completes as 'partial', and exposure is ALWAYS
 * recomputed so the score never drifts from the findings that did land. This is the
 * function the BullMQ worker calls (redis) and that inline dispatch calls directly.
 */
export async function runScan(payload: DiscoveryJobPayload): Promise<ScanSummary> {
  const { jobId, userId } = payload;
  const ctx: ReqCtx = {
    sessionId: payload.sessionId,
    ipAddress: payload.ipAddress ?? null,
    userAgent: payload.userAgent ?? null,
  };

  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('Identity vanished mid-scan.');

  const [emails, aliases, locations, employers, schools, phones, consents] = await Promise.all([
    identityRepo.listEmails(identity.id),
    identityRepo.listAliases(identity.id),
    identityRepo.listLocations(identity.id),
    identityRepo.listEmployers(identity.id),
    identityRepo.listSchools(identity.id),
    identityRepo.listPhones(identity.id),
    consentRepo.listForUser(userId),
  ]);

  const granted = new Set(consents.filter((c) => c.granted).map((c) => c.category));
  const profile = buildProfile({
    firstName: identity.legalFirstName,
    lastName: identity.legalLastName,
    emails: emails.map((e) => e.email),
    usernames: aliases.filter((a) => a.aliasType === 'username' || a.aliasType === 'handle').map((a) => a.value),
    phones: phones.map((p) => p.phoneNumber),
    cities: locations.map((l) => l.city ?? '').filter(Boolean),
    employers: employers.map((e) => e.employerName),
    schools: schools.map((s) => s.schoolName),
  });
  const hasPhone = phones.length > 0;
  const queries = generateQueries(profile);

  const suppressions = await repo.activeSuppressions(identity.id);
  const suppressed = new Set(suppressions.map((s) => `${s.signalType}:${s.signalValue}`));

  const summary: ScanSummary = {
    jobId,
    found: 0,
    suppressed: 0,
    deduped: 0,
    byBand: { very_high: 0, high: 0, medium: 0, low: 0 },
    exposureScore: 0,
    partial: false,
    errors: [],
  };

  const search = getSearchProvider();
  const breach = getBreachProvider();

  // Per-QUERY isolation: a single slow/timed-out search must not abort the rest of its
  // category. A real full scan bursts many queries at the search API; under load one can
  // spike past the timeout — without this, that one failure lost the whole category's
  // coverage (found live: search_engines/forums/blogs all "failed" on one timeout).
  const safeSearch = async (query: string, opts: { siteFilter?: string; limit?: number }, label: string) => {
    try {
      return await search.search(query, opts);
    } catch (err) {
      summary.partial = true;
      summary.errors.push(`${label}: ${err instanceof Error ? err.message : 'search failed'}`);
      return [];
    }
  };

  // Each category is isolated: a failure is recorded and the scan continues.
  const runCategory = async (label: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      summary.partial = true;
      summary.errors.push(`${label}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  };

  // Search engines / forums / blogs share the name/email/username queries.
  const webCategories: Array<{ category: string; sourceType: string; siteFilter?: string }> = [];
  if (granted.has('search_engines')) webCategories.push({ category: 'search_engines', sourceType: 'search_engine' });
  if (granted.has('forums')) webCategories.push({ category: 'forums', sourceType: 'forum', siteFilter: 'forum' });
  if (granted.has('blogs')) webCategories.push({ category: 'blogs', sourceType: 'blog', siteFilter: 'blog' });

  for (const cat of webCategories) {
    await runCategory(cat.category, async () => {
      const sourceId = await repo.sourceIdByType(cat.sourceType);
      for (const q of queries) {
        const results = await safeSearch(
          q.text,
          { siteFilter: cat.siteFilter, limit: RESULTS_PER_QUERY },
          cat.category,
        );
        const dq = await repo.createQuery(jobId, q.text, cat.sourceType);
        let persisted = 0;
        for (const r of results) {
          const ok = await persistFinding({
            identity: identity.id,
            queryId: dq.id,
            sourceId,
            sourceType: cat.sourceType,
            url: r.url,
            title: r.title,
            snippet: r.snippet,
            signals: q.signals,
            hasPhone,
            suppressed,
            summary,
          });
          if (ok) persisted++;
        }
        await repo.setQueryResults(dq.id, persisted);
      }
    });
  }

  // Breach: one lookup per email.
  if (granted.has('breach')) {
    await runCategory('breach', async () => {
      const sourceId = await repo.sourceIdByType('breach');
      for (const email of profile.emails) {
        let records;
        try {
          records = await breach.lookupEmail(email);
        } catch (err) {
          // Per-email isolation: a rate-limit/timeout on one email must not drop the rest.
          summary.partial = true;
          summary.errors.push(`breach ${email}: ${err instanceof Error ? err.message : 'failed'}`);
          continue;
        }
        const dq = await repo.createQuery(jobId, `breach:${email}`, 'breach');
        let persisted = 0;
        for (const rec of records) {
          // Enrich the bare breach record with HIBP's KEYLESS public catalogue: authoritative
          // per-breach data classes + malware/stealer-log/sensitive flags + prevalence. Purely
          // additive and best-effort — a catalogue miss or hiccup must never drop the finding.
          const meta = await getBreachCatalogProvider()
            .getBreach(rec.breachName)
            .catch(() => null);
          const { displayName, domain, dataClasses, snippet } = enrichBreach(rec, meta);

          // Link to the REAL breached site, not HIBP (HIBP is the backend provider).
          // Keep the breach name in the PATH (not a #fragment, which dedup strips) so
          // multiple domain-less breaches for one email stay distinct (audit F12).
          const breachSlug = encodeURIComponent(rec.breachName);
          const breachUrl = domain
            ? `https://${domain}`
            : `https://haveibeenpwned.com/account/${encodeURIComponent(email)}/${breachSlug}`;
          const ok = await persistFinding({
            identity: identity.id,
            queryId: dq.id,
            sourceId,
            sourceType: 'breach',
            url: breachUrl,
            title: `${displayName} breach${domain ? ` (${domain})` : ''}`,
            snippet,
            signals: [{ type: 'email_exact', value: email }],
            hasPhone,
            breachDataClasses: dataClasses,
            // HIBP is authoritative for the email→breach link; don't require the email
            // string to appear in our own generated snippet. Dedup on breach identity.
            skipContentMatch: true,
            hashSeed: `breach:${email}:${rec.breachName}`,
            suppressed,
            summary,
          });
          if (ok) persisted++;
        }
        await repo.setQueryResults(dq.id, persisted);
      }
    });
  }

  // Pastes: public dump-site (Pastebin, …) exposure per email. Rides on the same 'breach'
  // consent. No-op unless a real HIBP key is configured (test key 401s on pasteAccount).
  if (granted.has('breach')) {
    await runCategory('paste', async () => {
      const paste = getPasteProvider();
      const pasteSourceId = await repo.sourceIdByType('paste');
      for (const email of profile.emails) {
        let pastes;
        try {
          pastes = await paste.lookupEmail(email);
        } catch (err) {
          // Per-email isolation, like the breach loop.
          summary.partial = true;
          summary.errors.push(`paste ${email}: ${err instanceof Error ? err.message : 'failed'}`);
          continue;
        }
        if (pastes.length === 0) continue;
        const pq = await repo.createQuery(jobId, `paste:${email}`, 'paste');
        let persisted = 0;
        for (const p of pastes) {
          const alongside = p.emailCount > 0 ? ` alongside ${p.emailCount.toLocaleString()} other addresses` : '';
          const posted = p.date ? `, posted ${p.date.slice(0, 10)}` : '';
          const ok = await persistFinding({
            identity: identity.id,
            queryId: pq.id,
            sourceId: pasteSourceId,
            sourceType: 'paste',
            url: p.url ?? 'https://haveibeenpwned.com/',
            title: p.title ? `Paste "${p.title}" on ${p.source}` : `Public paste on ${p.source}`,
            snippet: `Your email appeared in a public paste${alongside}${posted}.`,
            signals: [{ type: 'email_exact', value: email }],
            hasPhone,
            // HIBP is authoritative for the email→paste link; nothing to content-match.
            skipContentMatch: true,
            hashSeed: `paste:${email}:${p.source}:${p.id}`,
            suppressed,
            summary,
          });
          if (ok) persisted++;
        }
        await repo.setQueryResults(pq.id, persisted);
      }
    });
  }

  // Data brokers: a listing per broker, attributed to that broker source.
  const fullName = profile.fullName;
  if (granted.has('data_brokers') && fullName) {
    await runCategory('data_brokers', async () => {
      const brokers = capBrokers(await repo.listBrokers());
      for (const broker of brokers) {
        // siteFilter should scope the search to the broker's DOMAIN, not its display
        // name (audit F38) — a real search API's site: filter needs a hostname.
        let siteFilter = broker.sourceName;
        try {
          if (broker.baseUrl) siteFilter = new URL(broker.baseUrl).hostname;
        } catch {
          /* keep the display name as a fallback */
        }
        const results = await safeSearch(
          `"${fullName}" ${broker.sourceName}`,
          { siteFilter, limit: 1 },
          `broker:${broker.sourceName}`,
        );
        const dq = await repo.createQuery(jobId, `broker:${broker.sourceName}`, 'broker');
        let persisted = 0;
        for (const r of results) {
          const signals: MatchedSignal[] = [{ type: 'name_full', value: fullName }];
          if (profile.cities[0]) signals.push({ type: 'location_city', value: profile.cities[0] });
          const ok = await persistFinding({
            identity: identity.id,
            queryId: dq.id,
            sourceId: broker.id,
            sourceType: 'broker',
            url: r.url,
            title: `${broker.sourceName} listing`,
            snippet: r.snippet,
            signals,
            hasPhone,
            suppressed,
            summary,
          });
          if (ok) persisted++;
        }
        await repo.setQueryResults(dq.id, persisted);
      }
    });
  }

  // Complete the job. A scan that produced findings OR hit no errors is 'completed'
  // (partial failures are noted in the error message + summary.partial); only a scan
  // where every category threw and nothing landed is 'failed'. Exposure is ALWAYS
  // recomputed so the score never drifts from the findings that did land (audit F06).
  const status = summary.found > 0 || summary.errors.length === 0 ? 'completed' : 'failed';
  await repo.completeJob(jobId, status, summary.errors.join('; ') || undefined);

  const exposure = await exposureService.recompute(identity.id);
  summary.exposureScore = exposure.score;
  await emitEvent(FunnelEvent.COMPLETED_INITIAL_SCAN, { userId, sessionId: ctx.sessionId }, {
    found: summary.found,
  });
  return summary;
}

export interface PhoneLookupSource {
  findingId: string;
  sourceName: string | null;
  sourceType: string | null;
  url: string;
  confidenceScore: number;
  riskScore: number;
  snippet: string | null;
  status: string;
  optOutUrl: string | null;
}

export interface PhoneLookupResult {
  phoneMasked: string;
  scannedSources: number;
  sources: PhoneLookupSource[];
}

/**
 * "Which brokers/agencies have my number?" — a focused, phone-scoped scan across the
 * data-broker registry (and consented search engines) that returns every source
 * listing the number. Each result feeds the existing removal workflow (POST /actions
 * request_removal). Own-identity only (§3); consent-gated; the number is added to the
 * user's own identity (encrypted) so it's treated as theirs, never a third party's.
 */
export interface LookupHandle {
  jobId: string;
  type: string;
  status: 'running';
}

/**
 * Start a phone lookup as a BACKGROUND job and return its handle immediately. The scan
 * then runs server-side independent of the client — navigating away doesn't stop it, only
 * an explicit cancel does. Poll GET /lookups/:jobId for status + result. Own-identity only
 * (§3); consent-gated; the number is added to the user's own identity (encrypted).
 */
export async function startPhoneLookup(
  userId: string,
  rawPhone: string,
  ctx: ReqCtx,
): Promise<LookupHandle> {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('Create your identity profile before checking a number.');
  assertOwnIdentity(userId, identity.userId);

  const e164 = normalizePhoneE164(rawPhone);
  if (!e164) throw badRequest('Enter a valid phone number — a country code like +44 is allowed.');

  const consents = await consentRepo.listForUser(userId);
  const granted = new Set(consents.filter((c) => c.granted).map((c) => c.category));
  if (!granted.has('data_brokers')) {
    throw badRequest('Grant consent for data brokers before checking your number.');
  }

  // Ensure the number belongs to the user's own identity (add if new, encrypted).
  const existingPhones = await identityRepo.listPhones(identity.id);
  if (!existingPhones.some((p) => normalizePhoneE164(p.phoneNumber) === e164)) {
    await identityRepo.addPhone(identity.id, {
      phoneNumber: e164,
      countryCode: 'US',
      isPrimary: false,
      historical: false,
    });
  }

  const job = await repo.createJob(identity.id, 'phone_lookup', 'user');
  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'discovery.phone_lookup',
    targetType: 'discovery_job',
    targetId: job.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  // Fire-and-forget: the scan keeps running in the API process regardless of the client.
  void executePhoneLookup(job.id, identity.id, e164, granted).catch(async (err) => {
    await repo.completeJob(job.id, 'failed', (err as Error).message).catch(() => {});
  });

  return { jobId: job.id, type: 'phone_lookup', status: 'running' };
}

async function executePhoneLookup(
  jobId: string,
  identityId: string,
  e164: string,
  granted: Set<string>,
): Promise<void> {
  const cancelled = async () => (await repo.jobStatus(jobId)) === 'cancelled';
  const suppressions = await repo.activeSuppressions(identityId);
  const suppressed = new Set(suppressions.map((s) => `${s.signalType}:${s.signalValue}`));
  const summary: ScanSummary = {
    jobId,
    found: 0,
    suppressed: 0,
    deduped: 0,
    byBand: { very_high: 0, high: 0, medium: 0, low: 0 },
    exposureScore: 0,
    partial: false,
    errors: [],
  };

  const search = getSearchProvider();
  const qs = phoneQueries(e164);

  const brokers = capBrokers(await repo.listBrokers());
  for (const broker of brokers) {
    if (await cancelled()) return; // cooperative cancel between brokers
    // Per-broker isolation: one provider timeout/error must not fail the whole lookup.
    try {
      let siteFilter = broker.sourceName;
      try {
        if (broker.baseUrl) siteFilter = new URL(broker.baseUrl).hostname;
      } catch {
        /* keep display name */
      }
      for (const q of qs) {
        const results = await search.search(`${q.text} ${broker.sourceName}`, { siteFilter, limit: 1 });
        const dq = await repo.createQuery(jobId, `phone-broker:${broker.sourceName}`, 'broker');
        let persisted = 0;
        for (const r of results) {
          const ok = await persistFinding({
            identity: identityId,
            queryId: dq.id,
            sourceId: broker.id,
            sourceType: 'broker',
            url: r.url,
            title: `${broker.sourceName} listing`,
            snippet: r.snippet,
            signals: q.signals,
            hasPhone: true,
            suppressed,
            summary,
          });
          if (ok) persisted++;
        }
        await repo.setQueryResults(dq.id, persisted);
      }
    } catch (err) {
      summary.partial = true;
      summary.errors.push(`${broker.sourceName}: ${(err as Error).message}`);
    }
  }

  // Public web pages exposing the number, if search consent is also granted.
  if (granted.has('search_engines') && !(await cancelled())) {
    try {
      const sourceId = await repo.sourceIdByType('search_engine');
      for (const q of qs) {
        const results = await search.search(q.text, { limit: RESULTS_PER_QUERY });
        const dq = await repo.createQuery(jobId, `phone-web:${q.text}`, 'search_engine');
        let persisted = 0;
        for (const r of results) {
          const ok = await persistFinding({
            identity: identityId,
            queryId: dq.id,
            sourceId,
            sourceType: 'search_engine',
            url: r.url,
            title: r.title,
            snippet: r.snippet,
            signals: q.signals,
            hasPhone: true,
            suppressed,
            summary,
          });
          if (ok) persisted++;
        }
        await repo.setQueryResults(dq.id, persisted);
      }
    } catch (err) {
      summary.partial = true;
      summary.errors.push(`web: ${(err as Error).message}`);
    }
  }

  if (await cancelled()) return;
  await exposureService.recompute(identityId);
  const sources = await repo.findingsWithEntity(identityId, 'phone', e164);
  const last4 = e164.replace(/\D/g, '').slice(-4);
  const result: PhoneLookupResult = {
    phoneMasked: `***-${last4}`,
    scannedSources: brokers.length,
    sources,
  };
  await repo.setJobResult(jobId, JSON.stringify(result));
}

/** Poll a background lookup's status + (when done) its result. Own-identity only. */
export async function lookupStatus(
  userId: string,
  jobId: string,
): Promise<{ status: string; type: string; result: unknown | null; error: string | null }> {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile yet.');
  assertOwnIdentity(userId, identity.userId);
  const job = await repo.getLookupJob(identity.id, jobId);
  if (!job) throw notFound('Lookup not found.');
  return {
    status: job.status,
    type: job.jobType,
    result: job.resultJson ? JSON.parse(job.resultJson) : null,
    error: job.errorMessage,
  };
}

/** Cooperatively cancel a running lookup the user owns. */
export async function cancelLookup(
  userId: string,
  jobId: string,
  ctx: ReqCtx,
): Promise<{ cancelled: boolean }> {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile yet.');
  assertOwnIdentity(userId, identity.userId);
  const cancelled = await repo.cancelJob(identity.id, jobId);
  if (cancelled) {
    await writeAudit({
      userId,
      identityId: identity.id,
      actor: 'user',
      action: 'discovery.lookup_cancel',
      targetType: 'discovery_job',
      targetId: jobId,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
  }
  return { cancelled };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface EmailAccountLookupResult {
  emailMasked: string;
  live: boolean; // true when a real OSINT backend (holehe) ran, false for the mock
  provider: string;
  accounts: AccountHit[];
}

/**
 * "Which online services is my email registered on?" — the account-footprint companion
 * to the phone lookup. Delegates to the AccountDiscoveryProvider (holehe when configured,
 * else the deterministic mock). GUARDRAILS (§3): own-identity only, and the email must
 * already belong to this identity — you can only scan your OWN addresses. The provider
 * only ever learns whether a registration exists, never any credential or account content.
 */
export async function startEmailAccountLookup(
  userId: string,
  rawEmail: string,
  ctx: ReqCtx,
): Promise<LookupHandle> {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('Create your identity profile before checking an email.');
  assertOwnIdentity(userId, identity.userId);

  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address.');

  const emails = await identityRepo.listEmails(identity.id);
  if (!emails.some((e) => e.email.trim().toLowerCase() === email)) {
    throw badRequest('You can only check an email address that is on your own profile.');
  }

  const consents = await consentRepo.listForUser(userId);
  const granted = new Set(consents.filter((c) => c.granted).map((c) => c.category));
  if (!granted.has('breach')) {
    throw badRequest('Grant consent for breach & exposure checks before scanning an email.');
  }

  const job = await repo.createJob(identity.id, 'email_account_lookup', 'user');
  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'discovery.email_account_lookup',
    targetType: 'discovery_job',
    targetId: job.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  void executeEmailAccountLookup(job.id, email).catch(async (err) => {
    await repo.completeJob(job.id, 'failed', (err as Error).message).catch(() => {});
  });

  return { jobId: job.id, type: 'email_account_lookup', status: 'running' };
}

async function executeEmailAccountLookup(jobId: string, email: string): Promise<void> {
  const provider = getAccountDiscoveryProvider();
  const accounts: AccountHit[] = await provider.discoverAccounts(email);
  if ((await repo.jobStatus(jobId)) === 'cancelled') return;
  const [local, domain] = email.split('@');
  const result: EmailAccountLookupResult = {
    emailMasked: `${(local ?? '').slice(0, 2)}***@${domain ?? ''}`,
    live: provider.live,
    provider: config.providers.account,
    accounts,
  };
  await repo.setJobResult(jobId, JSON.stringify(result));
}

async function persistFinding(args: {
  identity: string;
  queryId: string;
  sourceId: string | null;
  sourceType: string;
  url: string;
  title: string | null;
  snippet: string | null;
  signals: MatchedSignal[];
  hasPhone: boolean;
  breachDataClasses?: string[];
  /** Skip content match-verification: the signal is provider-authoritative (breach). */
  skipContentMatch?: boolean;
  /** Explicit dedup key; overrides the URL-derived hash (breaches use breach name). */
  hashSeed?: string;
  suppressed: Set<string>;
  summary: ScanSummary;
}): Promise<boolean> {
  // Drop hostile/non-web URLs at ingest so a javascript:/data: URL from a scraped
  // page can never reach a rendered href or an email template (audit F44).
  if (!safeHttpUrl(args.url)) return false;

  // §7.1 step 6 — match verification (audit F01): keep only the signals whose value
  // actually appears in the result content. Breach records are provider-authoritative
  // (HIBP confirmed the email), so they skip this. A web/broker result that mentions
  // none of the identity's signals is not a match and is dropped.
  const signals = args.skipContentMatch
    ? args.signals
    : verifyResultSignals(args.signals, `${args.title ?? ''} ${args.snippet ?? ''}`);
  if (signals.length === 0) return false;

  // §7.4 suppression: hide findings carrying a signal the user repeatedly rejected.
  if (signals.some((s) => args.suppressed.has(`${SIGNAL_TO_ENTITY[s.type]}:${s.value}`))) {
    args.summary.suppressed++;
    return false;
  }

  const contentHash = createHash('sha256')
    .update(args.hashSeed ?? normalizeUrl(args.url))
    .digest('hex');
  if (await repo.findingExists(args.identity, contentHash)) {
    args.summary.deduped++;
    return false;
  }

  const confidence = scoreConfidence(signals);
  const risk = deriveRisk({
    sourceType: args.sourceType,
    signals,
    breachDataClasses: args.breachDataClasses,
    hasPhone: args.hasPhone && args.sourceType === 'broker',
    text: `${args.title ?? ''} ${args.snippet ?? ''}`,
  });

  const inserted = await repo.insertFinding({
    identityId: args.identity,
    sourceId: args.sourceId,
    queryId: args.queryId,
    sourceUrl: args.url,
    title: args.title,
    snippet: args.snippet ? `${args.snippet} (${explainMatch(signals)})` : explainMatch(signals),
    contentType: args.sourceType,
    confidenceScore: confidence.score,
    riskScore: risk.overall,
    contentHash,
    entities: signals.map((s) => ({
      entityType: SIGNAL_TO_ENTITY[s.type],
      entityValue: s.value,
      confidence: confidence.score,
    })),
    risk,
  });
  // Lost a race to a concurrent scan (unique content_hash) — count as dedup, not new.
  if (!inserted) {
    args.summary.deduped++;
    return false;
  }

  args.summary.found++;
  const band = bandFor(confidence.score);
  args.summary.byBand[band] = (args.summary.byBand[band] ?? 0) + 1;
  return true;
}
