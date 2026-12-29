import { directory } from '@twinid/db';
import { randomUUID } from 'node:crypto';
import {
  FunnelEvent,
  bandFor,
  explainMatch,
  scoreConfidence,
  type MatchedSignal,
  type SignalType,
} from '@twinid/shared';
import { assertNoRemovalGuarantee, assertOwnIdentity } from '../../shared/guardrails.js';
import { AppError, notFound, badRequest } from '../../shared/http/errors.js';
import { writeAudit, type AuditInput } from '../../shared/audit/audit-service.js';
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
import * as monitoringRepo from '../monitoring/monitoring.repo.js';
import {
  buildProfile,
  classifyWebResult,
  generateQueries,
  phoneQueries,
  planBusinessSearches,
  planPropertySearches,
  planWebSearches,
  resultIsOnSite,
  type RecordSearch,
} from './queries.js';
import { hasIdentifyingSignal, maskAddress, normalizePhoneE164, safeHttpUrl, verifyResultSignals } from './normalize.js';
import { BUSINESS_RECORD, PROPERTY_RECORD, hostOf, matchRecordSource } from './public-records.js';
import { DedupIndex, dedupKeys } from './dedup.js';
import {
  isActiveStatus,
  parseScanDoc,
  safeErrorMessage,
  serializeScanDoc,
  storableText,
  summarizeScanErrors,
  type JobStatus,
  type ScanProgress,
} from './scan-jobs.js';
import { deriveRisk } from './risk.js';
import * as repo from './discovery.repo.js';
import * as jobsRepo from './scan-jobs.repo.js';

const RESULTS_PER_QUERY = config.discovery.resultsPerQuery;
/** Minimum gap between progress writes; each write is also the cancel check. */
const PROGRESS_WRITE_MS = 200;

/** Bound the broker fan-out to control paid-search-API cost (config.discovery). */
function capBrokers<T>(brokers: T[]): T[] {
  const cap = config.discovery.maxBrokersPerScan;
  return cap > 0 ? brokers.slice(0, cap) : brokers;
}

/** Looks up which directory broker (if any) a result URL belongs to, by domain. */
function brokerHostIndex<T extends { baseUrl: string | null; optOutUrl: string | null }>(brokers: T[]) {
  const byHost = new Map<string, T>();
  for (const b of brokers) {
    const host = directory.hostKey(b.baseUrl);
    if (host && !byHost.has(host)) byHost.set(host, b);
  }
  return {
    match(url: string): T | null {
      let host = directory.hostKey(url);
      // Walk up subdomains: "people.example.com" belongs to "example.com".
      while (host && host.includes('.')) {
        const hit = byHost.get(host);
        if (hit) return hit;
        host = host.slice(host.indexOf('.') + 1);
      }
      return null;
    },
  };
}

/** The host a broker's listings live on; its display name only when we know no host. */
function brokerSite(b: { sourceName: string; baseUrl: string | null; optOutUrl: string | null }): string {
  return directory.hostKey(b.baseUrl) ?? directory.hostKey(b.optOutUrl) ?? b.sourceName;
}

const staleAfterMs = () => config.discovery.staleJobMinutes * 60_000;

const SIGNAL_TO_ENTITY: Record<SignalType, string> = {
  email_exact: 'email',
  phone_exact: 'phone',
  username_unique: 'username',
  name_full: 'name',
  employer: 'employer',
  location_city: 'location',
  school: 'school',
  address_exact: 'address',
  business_name: 'business',
};

/** Source types whose records are permanent history: re-finding one is not a re-listing. */
const NEVER_REAPPEARS = new Set(['breach', 'paste']);

export interface ScanSummary {
  jobId: string;
  found: number;
  suppressed: number;
  deduped: number;
  /** Findings previously recorded as removed that this scan found again. */
  reappeared: number;
  byBand: Record<string, number>;
  exposureScore: number;
  /** True if one or more source categories failed but others succeeded (audit F06). */
  partial: boolean;
  errors: string[];
  /** True when the run stopped early because the job was cancelled (or reaped). */
  cancelled?: boolean;
}

function emptySummary(jobId: string): ScanSummary {
  return {
    jobId,
    found: 0,
    suppressed: 0,
    deduped: 0,
    reappeared: 0,
    byBand: { very_high: 0, high: 0, medium: 0, low: 0 },
    exposureScore: 0,
    partial: false,
    errors: [],
  };
}

/** Who asked for the scan. `monitoring` = the scheduler, acting as the system. */
export type ScanTrigger = 'user' | 'monitoring';

export interface ScanOptions {
  /** Defaults to 'user'. */
  triggeredBy?: ScanTrigger;
}

/** Payload the discovery worker receives (redis mode) or the API runs in-process. */
export interface DiscoveryJobPayload {
  jobId: string;
  userId: string;
  sessionId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  /** Defaults to 'user' (payloads enqueued before this field existed). */
  triggeredBy?: ScanTrigger;
}

/** What POST /discover/start returns, in every jobs mode. */
export interface ScanHandle {
  jobId: string;
  status: 'queued';
}

/**
 * User-initiated scan entrypoint. Validates, takes the per-identity scan lock, creates
 * the job row, and returns its handle IMMEDIATELY — the same shape in both jobs modes.
 * The scan itself runs off the request: in inline mode in this process (not awaited;
 * a failure is recorded on the job), in redis mode on the worker. Poll
 * GET /discover/jobs/:id for progress and the final summary.
 */
export async function startDiscovery(userId: string, ctx: ReqCtx): Promise<ScanHandle> {
  const { jobId } = await prepareScan(userId, ctx, 'user', 'queued');
  await emitEvent(FunnelEvent.STARTED_SCAN, { userId, sessionId: ctx.sessionId });

  const payload: DiscoveryJobPayload = {
    jobId,
    userId,
    sessionId: ctx.sessionId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
    triggeredBy: 'user',
  };

  if (config.jobs.mode === 'inline') {
    // Not awaited. runScan records any failure on the job row before rejecting, so
    // the rejection itself carries nothing more to do than be logged.
    setImmediate(() => {
      runScan(payload).catch((err) => {
        // eslint-disable-next-line no-console
        console.error(`[discovery] background scan ${jobId} failed:`, err);
      });
    });
  } else {
    try {
      await dispatcher.dispatch(QUEUE.discovery, payload);
    } catch (err) {
      // Could not enqueue — don't leave a queued job holding the identity's scan lock.
      await jobsRepo.finishJob(jobId, 'failed', { error: 'The scan could not be queued.' }).catch(() => {});
      throw err;
    }
  }
  return { jobId, status: 'queued' };
}

/**
 * Run a scan to completion in the caller's context and return its summary. For
 * callers already inside a job/worker (monitoring, seed scripts) — NOT for request
 * handlers. Pass `{ triggeredBy: 'monitoring' }` for scheduler-initiated rescans: the
 * job is then audited with a system actor, is exempt from the user's daily cap, and
 * does not re-emit the started_scan / completed_initial_scan funnel events.
 */
export async function scanNow(userId: string, ctx: ReqCtx, opts: ScanOptions = {}): Promise<ScanSummary> {
  const triggeredBy = opts.triggeredBy ?? 'user';
  const { jobId } = await prepareScan(userId, ctx, triggeredBy, 'running');
  return runScan({
    jobId,
    userId,
    sessionId: ctx.sessionId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
    triggeredBy,
  });
}

/** Validate ownership + consent, take the scan lock / quota, and create the job row. */
async function prepareScan(
  userId: string,
  ctx: ReqCtx,
  triggeredBy: ScanTrigger,
  initialStatus: 'queued' | 'running',
): Promise<{ identity: { id: string }; jobId: string }> {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('Create your identity profile before scanning.');
  assertOwnIdentity(userId, identity.userId); // §3: own identity only

  const consents = await consentRepo.listForUser(userId);
  const granted = consents.filter((c) => c.granted);
  if (granted.length === 0) {
    throw badRequest('Grant consent for at least one category before scanning.');
  }

  const begun = await jobsRepo.beginScanJob({
    identityId: identity.id,
    triggeredBy,
    initialStatus,
    dailyCap: config.discovery.maxScansPerDay,
    staleAfterMs: staleAfterMs(),
  });
  if (begun.kind === 'conflict') {
    // One scan per identity at a time. The id lets the client attach to the running
    // scan (poll GET /discover/jobs/:id) instead of starting a second paid one.
    throw new AppError(409, 'scan_in_progress', 'A scan is already in progress for your profile.', {
      jobId: begun.jobId,
      status: begun.status,
    });
  }
  if (begun.kind === 'quota') {
    throw new AppError(
      429,
      'scan_quota_exceeded',
      `You have reached the limit of ${begun.limit} scans in 24 hours. Try again later.`,
      { limit: begun.limit, used: begun.used, windowHours: 24 },
    );
  }

  await writeAudit({
    userId,
    identityId: identity.id,
    // A scheduler-initiated rescan is the system acting, not the user.
    actor: triggeredBy === 'user' ? 'user' : 'system',
    action: 'discovery.start',
    targetType: 'discovery_job',
    targetId: begun.jobId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
    justification: triggeredBy === 'user' ? undefined : 'Scheduled monitoring rescan',
  });
  return { identity: { id: identity.id }, jobId: begun.jobId };
}

/** Thrown inside the scan loop when the job is no longer running (cancelled/reaped). */
class ScanStopped extends Error {
  constructor() {
    super('scan stopped');
    this.name = 'ScanStopped';
  }
}

/**
 * Execute a prepared discovery job: the function the BullMQ worker calls (redis) and
 * that the API runs in-process (inline). Moves the job queued → running, runs it, and
 * guarantees the job row ends in a terminal state: any thrown error is recorded as
 * `failed` (never overwriting `cancelled`) before being rethrown. A job that is no
 * longer active when this starts (cancelled while queued, or a queue retry of a job
 * that already finished) is a no-op.
 */
export async function runScan(payload: DiscoveryJobPayload): Promise<ScanSummary> {
  const { jobId } = payload;
  if (!(await jobsRepo.markScanRunning(jobId))) {
    return { ...emptySummary(jobId), cancelled: true };
  }
  try {
    return await executeScan(payload);
  } catch (err) {
    // The job row MUST reach a terminal state. Use a message that is always storable,
    // and if even that write fails, retry once with a fixed sentence.
    const message = safeErrorMessage(err, 'Scan failed.');
    await jobsRepo
      .finishJob(jobId, 'failed', { error: message })
      .catch(() => jobsRepo.finishJob(jobId, 'failed', { error: 'Scan failed.' }).catch(() => {}));
    throw err;
  }
}

/**
 * The scan itself. Runs per-consented-category with failure ISOLATION (audit F06): a
 * provider error in one category is recorded and the scan continues with the others,
 * the job completes as 'partial', and exposure is ALWAYS recomputed so the score never
 * drifts from the findings that did land.
 *
 * Progress is real: `total` is the number of provider calls planned before the first
 * one is made, `checked` is incremented after each call returns (or fails).
 */
async function executeScan(payload: DiscoveryJobPayload): Promise<ScanSummary> {
  const { jobId, userId } = payload;
  const triggeredBy: ScanTrigger = payload.triggeredBy ?? 'user';
  const ctx: ReqCtx = {
    sessionId: payload.sessionId,
    ipAddress: payload.ipAddress ?? null,
    userAgent: payload.userAgent ?? null,
  };

  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('Identity vanished mid-scan.');

  const [emails, aliases, locations, employers, schools, phones, properties, businesses, consents] = await Promise.all([
    identityRepo.listEmails(identity.id),
    identityRepo.listAliases(identity.id),
    identityRepo.listLocations(identity.id),
    identityRepo.listEmployers(identity.id),
    identityRepo.listSchools(identity.id),
    identityRepo.listPhones(identity.id),
    identityRepo.listProperties(identity.id),
    identityRepo.listBusinesses(identity.id),
    consentRepo.listForUser(userId),
  ]);

  const granted = new Set<string>(consents.filter((c) => c.granted).map((c) => c.category));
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
  const knownPhones = phones.map((p) => p.phoneNumber);
  const fullName = profile.fullName;
  // The user's own street lines (decrypted in memory only). Used for match-verification
  // and risk; never logged and never written to a query row (see RecordSearch.logText).
  const knownAddresses = properties.map((p) => p.addressLine1);
  const homeAddresses = properties
    .filter((p) => p.relationship !== 'previously_owned')
    .sort((a, b) => Number(b.isPrimaryResidence) - Number(a.isPrimaryResidence))
    .map((p) => p.addressLine1);

  const suppressions = await repo.activeSuppressions(identity.id);
  const suppressed = new Set(suppressions.map((s) => `${s.signalType}:${s.signalValue}`));
  const known = new DedupIndex(await jobsRepo.listDedupRows(identity.id));

  const summary = emptySummary(jobId);
  const search = getSearchProvider();
  const breach = getBreachProvider();

  // ── Plan: every provider call this scan will make, known before the first one. ──
  const webPlan = planWebSearches(generateQueries(profile), granted);
  const breachEmails = granted.has('breach') ? profile.emails : [];
  const brokers = granted.has('data_brokers') && fullName ? capBrokers(await repo.listBrokers({ all: config.discovery.brokerScope === 'all' })) : [];
  // Property / business records — each consent-gated inside the planners (default OFF).
  const ownProperties = properties.map((p) => ({ id: p.id, addressLine1: p.addressLine1, city: p.city, state: p.state }));
  const propertyPlan = planPropertySearches(ownProperties, fullName, granted);
  const businessPlan = planBusinessSearches(
    businesses.map((b) => ({
      id: b.id,
      legalName: b.legalName,
      dbaName: b.dbaName,
      state: b.state,
      usesHomeAddress: b.usesHomeAddress,
    })),
    fullName,
    homeAddresses,
    granted,
  );
  const recordSources = propertyPlan.length + businessPlan.length > 0 ? await repo.listRecordSources() : [];
  // One site-scoped search per known record site (with a website) per property/business.
  const propertyCount = propertyPlan.filter((q) => q.kind === 'property').length;
  const businessCount = businessPlan.filter((q) => q.kind === 'business_agent').length;
  const sitesFor = (type: string, n: number) =>
    n === 0
      ? []
      : capBrokers(
          recordSources.filter(
            (r) => r.sourceType === type && r.scanEnabled && r.healthStatus !== 'down' && r.baseUrl && hostOf(r.baseUrl),
          ),
        );
  const propertySites = sitesFor(PROPERTY_RECORD, propertyCount);
  const businessSites = sitesFor(BUSINESS_RECORD, businessCount);
  const progress: ScanProgress = {
    checked: 0,
    // web searches + one breach lookup and one paste lookup per email + one search per broker
    // + record searches + one site-scoped search per record site per property/business
    total:
      webPlan.length +
      breachEmails.length * 2 +
      brokers.length +
      propertyPlan.length +
      businessPlan.length +
      propertySites.length * propertyCount +
      businessSites.length * businessCount,
    currentSource: null,
    found: 0,
  };

  let lastWrite = 0;
  const flushProgress = async (force = false): Promise<void> => {
    const now = Date.now();
    if (!force && now - lastWrite < PROGRESS_WRITE_MS) return;
    lastWrite = now;
    progress.found = summary.found;
    const alive = await jobsRepo.writeJobProgress(jobId, serializeScanDoc({ progress, summary: null }));
    if (!alive) throw new ScanStopped(); // cancelled or reaped — stop making calls
  };
  /** Announce the next provider call (and check for cancellation). */
  const beginCall = async (source: string) => {
    progress.currentSource = source;
    await flushProgress();
  };
  const endCall = () => {
    progress.checked++;
  };

  // Each category is isolated: a failure is recorded and the scan continues.
  const runCategory = async (label: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      if (err instanceof ScanStopped) throw err;
      summary.partial = true;
      summary.errors.push(`${label}: ${safeErrorMessage(err, 'failed')}`);
    }
  };

  let stopped = false;
  try {
    await flushProgress(true); // publish the real total before the first call

    // General web search. "forums"/"blogs" are the same search with a topical hint
    // word in the query (see queries.ts WEB_TOPICS) — not separate indexes.
    if (webPlan.length > 0) {
      await runCategory('web_search', async () => {
        const sourceIds = {
          search_engine: await repo.sourceIdByType('search_engine'),
          forum: await repo.sourceIdByType('forum'),
          blog: await repo.sourceIdByType('blog'),
        };
        // Recognise a broker's page when an ordinary search returns one: the whole
        // directory is matched by domain, so brokers get covered without a search each.
        const directoryBrokers = brokerHostIndex(await repo.listDirectoryBrokers());
        for (const q of webPlan) {
          await beginCall(q.label);
          // Per-QUERY isolation: one slow/timed-out search must not abort the rest. A
          // real full scan bursts many queries; under load one can spike past the timeout.
          let results: Awaited<ReturnType<typeof search.search>> = [];
          try {
            results = await search.search(q.text, { limit: RESULTS_PER_QUERY });
          } catch (err) {
            summary.partial = true;
            summary.errors.push(`${q.category}: ${safeErrorMessage(err, 'search failed')}`);
          }
          endCall();
          // The query row records what was actually asked: a web search, verbatim text.
          const dq = await repo.createQuery(jobId, q.text, 'search_engine');
          let persisted = 0;
          for (const r of results) {
            // A hinted query's result is only called a forum/blog page if its URL
            // really is one; otherwise it is what it is — a web search result.
            const sourceType = q.hint ? classifyWebResult(r.url) : 'search_engine';
            const onBroker = directoryBrokers.match(r.url);
            const ok = await persistFinding({
              identity: identity.id,
              userId,
              queryId: dq.id,
              sourceId: onBroker ? onBroker.id : sourceIds[sourceType],
              sourceType: onBroker ? 'broker' : sourceType,
              url: r.url,
              title: onBroker ? `${onBroker.sourceName} listing` : r.title,
              snippet: r.snippet,
              signals: q.signals,
              hasPhone,
              knownPhones,
              knownAddresses,
              suppressed,
              known,
              summary,
            });
            if (ok) persisted++;
          }
          await repo.setQueryResults(dq.id, persisted);
        }
      });
    }

    // Breach: one lookup per email.
    if (breachEmails.length > 0) {
      await runCategory('breach', async () => {
        const sourceId = await repo.sourceIdByType('breach');
        for (const email of breachEmails) {
          await beginCall('Breach databases');
          let records;
          try {
            records = await breach.lookupEmail(email);
          } catch (err) {
            // Per-email isolation: a rate-limit/timeout on one email must not drop the rest.
            endCall();
            summary.partial = true;
            summary.errors.push(`breach ${email}: ${safeErrorMessage(err, 'failed')}`);
            continue;
          }
          endCall();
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
              userId,
              queryId: dq.id,
              sourceId,
              sourceType: 'breach',
              url: breachUrl,
              title: `${displayName} breach${domain ? ` (${domain})` : ''}`,
              snippet,
              signals: [{ type: 'email_exact', value: email }],
              hasPhone,
              knownPhones,
              knownAddresses,
              breachDataClasses: dataClasses,
              // HIBP is authoritative for the email→breach link; don't require the email
              // string to appear in our own generated snippet. Dedup on breach identity.
              skipContentMatch: true,
              hashSeed: `breach:${email}:${rec.breachName}`,
              suppressed,
              known,
              summary,
            });
            if (ok) persisted++;
          }
          await repo.setQueryResults(dq.id, persisted);
        }
      });

      // Pastes: public dump-site (Pastebin, …) exposure per email. Rides on the same 'breach'
      // consent. No-op unless a real HIBP key is configured (test key 401s on pasteAccount).
      await runCategory('paste', async () => {
        const paste = getPasteProvider();
        const pasteSourceId = await repo.sourceIdByType('paste');
        for (const email of breachEmails) {
          await beginCall('Public paste sites');
          let pastes;
          try {
            pastes = await paste.lookupEmail(email);
          } catch (err) {
            // Per-email isolation, like the breach loop.
            endCall();
            summary.partial = true;
            summary.errors.push(`paste ${email}: ${safeErrorMessage(err, 'failed')}`);
            continue;
          }
          endCall();
          if (pastes.length === 0) continue;
          const pq = await repo.createQuery(jobId, `paste:${email}`, 'paste');
          let persisted = 0;
          for (const p of pastes) {
            const alongside = p.emailCount > 0 ? ` alongside ${p.emailCount.toLocaleString()} other addresses` : '';
            const posted = p.date ? `, posted ${p.date.slice(0, 10)}` : '';
            const ok = await persistFinding({
              identity: identity.id,
              userId,
              queryId: pq.id,
              sourceId: pasteSourceId,
              sourceType: 'paste',
              url: p.url ?? 'https://haveibeenpwned.com/',
              title: p.title ? `Paste "${p.title}" on ${p.source}` : `Public paste on ${p.source}`,
              snippet: `Your email appeared in a public paste${alongside}${posted}.`,
              signals: [{ type: 'email_exact', value: email }],
              hasPhone,
              knownPhones,
              knownAddresses,
              // HIBP is authoritative for the email→paste link; nothing to content-match.
              skipContentMatch: true,
              hashSeed: `paste:${email}:${p.source}:${p.id}`,
              suppressed,
              known,
              summary,
            });
            if (ok) persisted++;
          }
          await repo.setQueryResults(pq.id, persisted);
        }
      });
    }

    // Data brokers: a listing per broker, attributed to that broker source.
    if (brokers.length > 0 && fullName) {
      await runCategory('data_brokers', async () => {
        for (const broker of brokers) {
          await beginCall(broker.sourceName);
          // siteFilter should scope the search to the broker's DOMAIN, not its display
          // name (audit F38) — a real search API's site: filter needs a hostname.
          const siteFilter = brokerSite(broker);
          let results: Awaited<ReturnType<typeof search.search>> = [];
          try {
            // No broker name in the query: the site: filter already scopes it, and an
            // extra word only shrinks the result set.
            results = await search.search(`"${fullName}"`, {
              siteFilter,
              limit: config.discovery.resultsPerBroker,
            });
          } catch (err) {
            summary.partial = true;
            summary.errors.push(
              `broker:${broker.sourceName}: ${safeErrorMessage(err, 'search failed')}`,
            );
          }
          endCall();
          const dq = await repo.createQuery(jobId, `broker:${broker.sourceName}`, 'broker');
          let persisted = 0;
          for (const r of results) {
            const signals: MatchedSignal[] = [{ type: 'name_full', value: fullName }];
            if (profile.cities[0]) signals.push({ type: 'location_city', value: profile.cities[0] });
            const ok = await persistFinding({
              identity: identity.id,
              userId,
              queryId: dq.id,
              // A site-scoped search can still return a page from another site. Only call
              // it this broker's listing when the page really is on the broker's domain.
              ...(resultIsOnSite(r.url, siteFilter)
                ? { sourceId: broker.id, sourceType: 'broker', title: `${broker.sourceName} listing` }
                : { sourceId: null, sourceType: 'search_engine', title: r.title || 'Web result' }),
              url: r.url,
              snippet: r.snippet,
              signals,
              hasPhone,
              knownPhones,
              knownAddresses,
              suppressed,
              known,
              summary,
            });
            if (ok) persisted++;
          }
          await repo.setQueryResults(dq.id, persisted);
        }
      });
    }

    // Property / business records. Results are attributed to the registry source they
    // came from (a known record site by host, a government host → the generic county /
    // state-registry entry), otherwise to the web-search source. The finding's
    // content_type is always property_record / business_record.
    const webSourceId = propertyPlan.length + businessPlan.length > 0 ? await repo.sourceIdByType('search_engine') : null;
    const persistRecord = async (
      q: Pick<RecordSearch, 'sourceType' | 'signals'>,
      queryId: string,
      r: { url: string; title: string | null; snippet: string | null },
      forcedSourceId?: string,
    ) => {
      const src = forcedSourceId ? null : matchRecordSource(r.url, q.sourceType, recordSources);
      return persistFinding({
        identity: identity.id,
        userId,
        queryId,
        sourceId: forcedSourceId ?? src?.id ?? webSourceId,
        sourceType: q.sourceType,
        url: r.url,
        title: r.title,
        snippet: r.snippet,
        signals: q.signals,
        hasPhone,
        knownPhones,
        knownAddresses,
        suppressed,
        known,
        summary,
      });
    };
    const runRecordPlan = async (plan: RecordSearch[]) => {
      for (const q of plan) {
        await beginCall(q.label);
        let results: Awaited<ReturnType<typeof search.search>> = [];
        try {
          results = await search.search(q.text, { limit: RESULTS_PER_QUERY, kind: q.kind });
        } catch (err) {
          summary.partial = true;
          // Never echo the query: it may contain the street address.
          summary.errors.push(`${q.category}: ${safeErrorMessage(err, 'search failed')}`);
        }
        endCall();
        const dq = await repo.createQuery(jobId, q.logText, q.sourceType);
        let persisted = 0;
        for (const r of results) if (await persistRecord(q, dq.id, r)) persisted++;
        await repo.setQueryResults(dq.id, persisted);
      }
    };
    /** One site-scoped search per known record site, like the broker loop. */
    const runRecordSites = async (
      sites: typeof recordSources,
      items: Array<{ text: string; logText: string; signals: MatchedSignal[]; kind: RecordSearch['kind'] }>,
      sourceType: RecordSearch['sourceType'],
      category: RecordSearch['category'],
    ) => {
      for (const site of sites) {
        const siteFilter = hostOf(site.baseUrl ?? '')!;
        for (const item of items) {
          await beginCall(site.sourceName);
          let results: Awaited<ReturnType<typeof search.search>> = [];
          try {
            results = await search.search(item.text, { siteFilter, limit: 1, kind: item.kind });
          } catch (err) {
            summary.partial = true;
            summary.errors.push(`${category}:${site.sourceName}: ${safeErrorMessage(err, 'search failed')}`);
          }
          endCall();
          const dq = await repo.createQuery(jobId, `${item.logText}:site:${site.sourceName}`, sourceType);
          let persisted = 0;
          for (const r of results) {
            // Only a result actually on that site is attributed to it.
            const onSite = hostOf(r.url) === siteFilter || (hostOf(r.url) ?? '').endsWith(`.${siteFilter}`);
            if (await persistRecord({ sourceType, signals: item.signals }, dq.id, r, onSite ? site.id : undefined)) persisted++;
          }
          await repo.setQueryResults(dq.id, persisted);
        }
      }
    };

    if (propertyPlan.length > 0) {
      await runCategory('property_records', async () => {
        await runRecordPlan(propertyPlan);
        const items = propertyPlan
          .filter((q) => q.kind === 'property')
          .map((q) => ({ text: q.text, logText: q.logText, signals: q.signals, kind: q.kind }));
        await runRecordSites(propertySites, items, PROPERTY_RECORD, 'property_records');
      });
    }
    if (businessPlan.length > 0) {
      await runCategory('business_records', async () => {
        await runRecordPlan(businessPlan);
        // Site searches reuse the registered-agent search (legal name + state), scoped to each site.
        const items = businessPlan
          .filter((q) => q.kind === 'business_agent')
          .map((q) => ({ text: q.text, logText: q.logText, signals: q.signals, kind: q.kind }));
        await runRecordSites(businessSites, items, BUSINESS_RECORD, 'business_records');
      });
    }
  } catch (err) {
    if (!(err instanceof ScanStopped)) throw err;
    stopped = true;
  }

  // Whatever landed before a stop is real: keep the alert and the exposure score in
  // step with the findings table (audit F06) even for a cancelled or partial run.
  await raiseReappearanceAlert(identity.id, summary.reappeared);
  const exposure = await exposureService.recompute(identity.id);
  summary.exposureScore = exposure.score;

  if (!stopped) {
    // A scan that produced findings OR hit no errors is 'completed' (partial failures
    // are noted in the error message + summary.partial); only a scan where every
    // category threw and nothing landed is 'failed'.
    // Results that were re-seen (deduped / reappeared) also prove part of the scan worked.
    const landed = summary.found + summary.deduped + summary.reappeared > 0;
    const status = landed || summary.errors.length === 0 ? 'completed' : 'failed';
    progress.currentSource = null;
    progress.found = summary.found;
    const finished = await jobsRepo.finishJob(jobId, status, {
      resultJson: serializeScanDoc({ progress, summary }),
      error: summarizeScanErrors(summary.errors),
    });
    // false → cancelled between the last call and here; `cancelled` stands.
    stopped = !finished;
  }
  if (stopped) return { ...summary, cancelled: true };

  // Funnel events describe what the USER did. A scheduler rescan must not re-emit them.
  if (triggeredBy === 'user') {
    await emitEvent(FunnelEvent.COMPLETED_INITIAL_SCAN, { userId, sessionId: ctx.sessionId }, {
      found: summary.found,
    });
  }
  return summary;
}

/** One alert per scan for findings that were recorded as removed and are listed again. */
async function raiseReappearanceAlert(identityId: string, count: number): Promise<void> {
  if (count <= 0) return;
  const title = count === 1 ? 'A removed listing is back' : `${count} removed listings are back`;
  const message =
    count === 1
      ? 'A new scan found an exposure you had recorded as removed. It is marked "reappeared" — review it to decide what to do next.'
      : `A new scan found ${count} exposures you had recorded as removed. They are marked "reappeared" — review them to decide what to do next.`;
  // §3 guardrail: never promise removal in user-facing copy.
  assertNoRemovalGuarantee(title);
  assertNoRemovalGuarantee(message);
  await monitoringRepo.insertAlert({
    identityId,
    alertType: 'finding_reappeared',
    severity: 'warning',
    title,
    message,
  });
}

export interface ScanJobView {
  id: string;
  status: JobStatus;
  progress: ScanProgress;
  /** The scan's summary once it has completed (or failed after running); else null. */
  summary: ScanSummary | null;
  /** Why the job failed; null unless status is 'failed'. */
  error: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
}

/** If an active job's heartbeat has gone stale, fail it and return the fresh row. */
async function failIfStale<T extends { id: string; identityId: string; status: string; updatedAt: Date }>(
  job: T,
): Promise<T> {
  if (!isActiveStatus(job.status)) return job;
  if (Date.now() - job.updatedAt.getTime() <= staleAfterMs()) return job;
  await jobsRepo.finishJob(job.id, 'failed', { error: jobsRepo.STALE_JOB_ERROR });
  return ((await jobsRepo.getJob(job.identityId, job.id)) as T | null) ?? job;
}

/** Poll a full scan's status, progress and (when done) summary. Own-identity only. */
export async function scanJobStatus(userId: string, jobId: string): Promise<ScanJobView> {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile yet.');
  assertOwnIdentity(userId, identity.userId);
  const found = await jobsRepo.getJob(identity.id, jobId);
  if (!found || found.jobType !== 'discovery') throw notFound('Scan not found.');
  const job = await failIfStale(found);
  const doc = parseScanDoc<ScanSummary>(job.resultJson);
  return {
    id: job.id,
    status: job.status,
    progress: doc.progress,
    summary: doc.summary,
    error: job.status === 'failed' ? (job.errorMessage ?? 'The scan failed.') : null,
    startedAt: job.startedAt,
    finishedAt: job.completedAt,
  };
}

/** Cooperatively cancel a queued/running scan the user owns. */
export async function cancelScan(
  userId: string,
  jobId: string,
  ctx: ReqCtx,
): Promise<{ cancelled: boolean; status: JobStatus }> {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile yet.');
  assertOwnIdentity(userId, identity.userId);
  const job = await jobsRepo.getJob(identity.id, jobId);
  if (!job || job.jobType !== 'discovery') throw notFound('Scan not found.');
  const { cancelled } = await cancelLookup(userId, jobId, ctx);
  const after = await jobsRepo.getJob(identity.id, jobId);
  return { cancelled, status: after?.status ?? job.status };
}

/**
 * Fail jobs (scans AND lookups) left `queued`/`running` by a crashed or restarted
 * process: any active job whose heartbeat is older than `olderThanMs` (default
 * DISCOVERY_STALE_JOB_MINUTES). Call once at API/worker startup. Pass
 * `{ olderThanMs: 0 }` only where this process is the sole job runner (single
 * instance, JOBS_MODE=inline) — there every active job at boot is an orphan.
 */
export async function reapStaleJobs(opts: { olderThanMs?: number } = {}): Promise<{ reaped: number }> {
  const olderThanMs = opts.olderThanMs ?? staleAfterMs();
  const ids = await jobsRepo.failStaleJobs(new Date(Date.now() - olderThanMs));
  return { reaped: ids.length };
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

/** Phone matching (query renderings + result verification) only understands US numbers. */
export const US_ONLY_PHONE_MESSAGE =
  'Only US phone numbers (+1) are supported for now. Enter a 10-digit US number.';

/** E.164 for a US (+1, 10 national digits) number, or null for anything else. */
export function usPhoneE164(raw: string): string | null {
  const e164 = normalizePhoneE164(raw);
  return e164 && /^\+1\d{10}$/.test(e164) ? e164 : null;
}

/**
 * Audit entry for "this phone number is mine". Deliberately contains no digits of the
 * number (not even the last four): audit rows are retained after account deletion, so
 * the only reference is the phone row id, which joins to nothing once the account is
 * purged. Exported for the unit test that pins this.
 */
export function phoneAttestationAudit(a: {
  userId: string;
  identityId: string;
  phoneId: string;
  ctx: ReqCtx;
}): AuditInput {
  return {
    userId: a.userId,
    identityId: a.identityId,
    actor: 'user',
    action: 'identity.phone_ownership_attested',
    targetType: 'identity_phone',
    targetId: a.phoneId,
    ipAddress: a.ctx.ipAddress,
    userAgent: a.ctx.userAgent,
    justification: 'User attested that a phone number is theirs to run a phone lookup',
  };
}

/**
 * Start a phone lookup as a BACKGROUND job and return its handle immediately. The scan
 * then runs server-side independent of the client — navigating away doesn't stop it, only
 * an explicit cancel does. Poll GET /lookups/:jobId for status + result.
 *
 * Own-identity only (§3: never scan someone else's identifiers). The number must
 * ALREADY be on the user's profile. A number that is not is refused unless the request
 * carries an explicit attestation ("this is my number"); the attestation is written to
 * the audit log BEFORE the number is added to the identity (encrypted) and scanned.
 */
export async function startPhoneLookup(
  userId: string,
  rawPhone: string,
  ctx: ReqCtx,
  opts: { attestOwnership?: boolean } = {},
): Promise<LookupHandle> {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('Create your identity profile before checking a number.');
  assertOwnIdentity(userId, identity.userId);

  const e164 = usPhoneE164(rawPhone);
  if (!e164) throw badRequest(US_ONLY_PHONE_MESSAGE);

  const consents = await consentRepo.listForUser(userId);
  const granted = new Set(consents.filter((c) => c.granted).map((c) => c.category));
  if (!granted.has('data_brokers')) {
    throw badRequest('Grant consent for data brokers before checking your number.');
  }

  // The number must be the user's own: already on their profile, or explicitly attested.
  const existingPhones = await identityRepo.listPhones(identity.id);
  if (!existingPhones.some((p) => normalizePhoneE164(p.phoneNumber) === e164)) {
    if (opts.attestOwnership !== true) {
      throw new AppError(
        400,
        'phone_attestation_required',
        'That number is not on your profile. You can only check your own number — confirm it is yours to add it to your profile and check it.',
      );
    }
    // Record the attestation first, so there is never an added number without one.
    // The entry carries NO part of the number: audit rows outlive account deletion
    // (tamper-evident chain), so they must hold no personal data. The stable reference
    // is the identity_phones row id, allocated here and used for the insert below; once
    // the account is purged that id joins to nothing.
    const phoneId = randomUUID();
    await writeAudit(phoneAttestationAudit({ userId, identityId: identity.id, phoneId, ctx }));
    await identityRepo.addPhone(
      identity.id,
      { phoneNumber: e164, countryCode: 'US', isPrimary: false, historical: false },
      { id: phoneId },
    );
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
  void executePhoneLookup(job.id, userId, identity.id, e164, granted).catch(async (err) => {
    await repo.completeJob(job.id, 'failed', (err as Error).message).catch(() => {});
  });

  return { jobId: job.id, type: 'phone_lookup', status: 'running' };
}

async function executePhoneLookup(
  jobId: string,
  userId: string,
  identityId: string,
  e164: string,
  granted: Set<string>,
): Promise<void> {
  // Heartbeat + cooperative cancel in one write: false once the job is no longer running.
  const cancelled = async () => !(await jobsRepo.heartbeat(jobId));
  const suppressions = await repo.activeSuppressions(identityId);
  const suppressed = new Set(suppressions.map((s) => `${s.signalType}:${s.signalValue}`));
  const known = new DedupIndex(await jobsRepo.listDedupRows(identityId));
  const summary = emptySummary(jobId);

  const search = getSearchProvider();
  const qs = phoneQueries(e164);

  const brokers = capBrokers(await repo.listBrokers());
  for (const broker of brokers) {
    if (await cancelled()) return; // cooperative cancel between brokers
    // Per-broker isolation: one provider timeout/error must not fail the whole lookup.
    try {
      const siteFilter = brokerSite(broker);
      for (const q of qs) {
        const results = await search.search(`${q.text} ${broker.sourceName}`, { siteFilter, limit: 1 });
        const dq = await repo.createQuery(jobId, `phone-broker:${broker.sourceName}`, 'broker');
        let persisted = 0;
        for (const r of results) {
          const ok = await persistFinding({
            identity: identityId,
            userId,
            queryId: dq.id,
            ...(resultIsOnSite(r.url, siteFilter)
              ? { sourceId: broker.id, sourceType: 'broker', title: `${broker.sourceName} listing` }
              : { sourceId: null, sourceType: 'search_engine', title: r.title || 'Web result' }),
            url: r.url,
            snippet: r.snippet,
            signals: q.signals,
            hasPhone: true,
            suppressed,
            known,
            summary,
          });
          if (ok) persisted++;
        }
        await repo.setQueryResults(dq.id, persisted);
      }
    } catch (err) {
      summary.partial = true;
      summary.errors.push(`${broker.sourceName}: ${safeErrorMessage(err)}`);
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
            userId,
            queryId: dq.id,
            sourceId,
            sourceType: 'search_engine',
            url: r.url,
            title: r.title,
            snippet: r.snippet,
            signals: q.signals,
            hasPhone: true,
            suppressed,
            known,
            summary,
          });
          if (ok) persisted++;
        }
        await repo.setQueryResults(dq.id, persisted);
      }
    } catch (err) {
      summary.partial = true;
      summary.errors.push(`web: ${safeErrorMessage(err)}`);
    }
  }

  await raiseReappearanceAlert(identityId, summary.reappeared);
  await exposureService.recompute(identityId);
  if (await cancelled()) return;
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
  const found = await jobsRepo.getJob(identity.id, jobId);
  if (!found) throw notFound('Lookup not found.');
  const job = await failIfStale(found);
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
  /** Owner of the identity, for the reappearance audit entry. */
  userId?: string;
  queryId: string;
  sourceId: string | null;
  sourceType: string;
  url: string;
  title: string | null;
  snippet: string | null;
  signals: MatchedSignal[];
  hasPhone: boolean;
  /** The profile's own numbers, so risk only flags a phone that is really the user's. */
  knownPhones?: string[];
  /** The profile's own street lines (decrypted, in memory only) for risk detection. */
  knownAddresses?: string[];
  breachDataClasses?: string[];
  /** Skip content match-verification: the signal is provider-authoritative (breach). */
  skipContentMatch?: boolean;
  /** Explicit dedup key; overrides the URL-derived hash (breaches use breach name). */
  hashSeed?: string;
  suppressed: Set<string>;
  /** The identity's existing findings, indexed for dedup (built once per scan). */
  known: DedupIndex;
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
  // Only the user's city, employer or school matched: the page is not about them.
  if (!args.skipContentMatch && !hasIdentifyingSignal(signals)) return false;

  // §7.4 suppression: hide findings carrying a signal the user repeatedly rejected.
  if (signals.some((s) => args.suppressed.has(`${SIGNAL_TO_ENTITY[s.type]}:${s.value}`))) {
    args.summary.suppressed++;
    return false;
  }

  // Dedup on the canonical URL (tracking params, fragment, trailing slash stripped),
  // while still matching rows stored under the legacy URL hash — see dedup.ts.
  const keys = dedupKeys(args.url, args.hashSeed);
  const existing = args.known.find(keys);
  if (existing) {
    args.summary.deduped++;
    // Re-found something the user had recorded as removed → it has been re-listed.
    // (Breach/paste records are permanent history, so re-finding one proves nothing.)
    if (existing.findingStatus === 'removed' && !NEVER_REAPPEARS.has(args.sourceType)) {
      const flipped = await jobsRepo.markReappeared(existing.id);
      if (flipped) {
        existing.findingStatus = 'reappeared';
        args.summary.reappeared++;
        await writeAudit({
          userId: args.userId ?? null,
          identityId: args.identity,
          actor: 'system',
          action: 'finding.reappeared',
          targetType: 'finding',
          targetId: existing.id,
          justification: 'A rescan found a finding that was recorded as removed',
        });
      }
    }
    return false;
  }

  const confidence = scoreConfidence(signals);
  const risk = deriveRisk({
    sourceType: args.sourceType,
    signals,
    breachDataClasses: args.breachDataClasses,
    hasPhone: args.hasPhone && args.sourceType === 'broker',
    knownPhones: args.knownPhones,
    knownAddresses: args.knownAddresses,
    text: `${args.title ?? ''} ${args.snippet ?? ''}`,
  });

  const inserted = await repo.insertFinding({
    identityId: args.identity,
    sourceId: args.sourceId,
    queryId: args.queryId,
    sourceUrl: args.url,
    title: storableText(args.title),
    snippet: storableText(args.snippet ? `${args.snippet} (${explainMatch(signals)})` : explainMatch(signals)),
    contentType: args.sourceType,
    confidenceScore: confidence.score,
    riskScore: risk.overall,
    contentHash: keys.primary,
    entities: signals.map((s) => ({
      entityType: SIGNAL_TO_ENTITY[s.type],
      // The street line is [ENC] on the identity — store only its masked form here.
      entityValue: s.type === 'address_exact' ? maskAddress(s.value) : s.value,
      confidence: confidence.score,
    })),
    risk,
  });
  // Lost a race to a concurrent scan (unique content_hash) — count as dedup, not new.
  if (!inserted) {
    args.summary.deduped++;
    return false;
  }
  args.known.add(keys, { id: inserted.id, findingStatus: inserted.findingStatus });

  args.summary.found++;
  const band = bandFor(confidence.score);
  args.summary.byBand[band] = (args.summary.byBand[band] ?? 0) + 1;
  return true;
}
