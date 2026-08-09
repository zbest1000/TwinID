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
import { getBreachProvider, getSearchProvider } from '../../shared/providers/factory.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as identityRepo from '../identity/identity.repo.js';
import * as consentRepo from '../consent/consent.repo.js';
import * as exposureService from '../exposure/exposure.service.js';
import { buildProfile, generateQueries, type QuerySpec } from './queries.js';
import { normalizeUrl, safeHttpUrl, verifyResultSignals } from './normalize.js';
import { deriveRisk } from './risk.js';
import * as repo from './discovery.repo.js';

const RESULTS_PER_QUERY = 3;

const SIGNAL_TO_ENTITY: Record<SignalType, string> = {
  email_exact: 'email',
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
}

export async function runDiscovery(
  userId: string,
  ctx: ReqCtx,
): Promise<ScanSummary> {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('Create your identity profile before scanning.');
  assertOwnIdentity(userId, identity.userId); // §3: own identity only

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
  if (granted.size === 0) {
    throw badRequest('Grant consent for at least one category before scanning.');
  }

  const profile = buildProfile({
    firstName: identity.legalFirstName,
    lastName: identity.legalLastName,
    emails: emails.map((e) => e.email),
    usernames: aliases.filter((a) => a.aliasType === 'username' || a.aliasType === 'handle').map((a) => a.value),
    cities: locations.map((l) => l.city ?? '').filter(Boolean),
    employers: employers.map((e) => e.employerName),
    schools: schools.map((s) => s.schoolName),
  });
  const hasPhone = phones.length > 0;
  const queries = generateQueries(profile);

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
  await emitEvent(FunnelEvent.STARTED_SCAN, { userId, sessionId: ctx.sessionId });

  const suppressions = await repo.activeSuppressions(identity.id);
  const suppressed = new Set(suppressions.map((s) => `${s.signalType}:${s.signalValue}`));

  const summary: ScanSummary = {
    jobId: job.id,
    found: 0,
    suppressed: 0,
    deduped: 0,
    byBand: { very_high: 0, high: 0, medium: 0, low: 0 },
    exposureScore: 0,
  };

  try {
    const search = getSearchProvider();
    const breach = getBreachProvider();

    // Search engines / forums / blogs share the name/email/username queries.
    const webCategories: Array<{ category: string; sourceType: string; siteFilter?: string }> = [];
    if (granted.has('search_engines')) webCategories.push({ category: 'search_engines', sourceType: 'search_engine' });
    if (granted.has('forums')) webCategories.push({ category: 'forums', sourceType: 'forum', siteFilter: 'forum' });
    if (granted.has('blogs')) webCategories.push({ category: 'blogs', sourceType: 'blog', siteFilter: 'blog' });

    for (const cat of webCategories) {
      const sourceId = await repo.sourceIdByType(cat.sourceType);
      for (const q of queries) {
        const results = await search.search(q.text, {
          siteFilter: cat.siteFilter,
          limit: RESULTS_PER_QUERY,
        });
        const dq = await repo.createQuery(job.id, q.text, cat.sourceType);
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
    }

    // Breach: one lookup per email.
    if (granted.has('breach')) {
      const sourceId = await repo.sourceIdByType('breach');
      for (const email of profile.emails) {
        const records = await breach.lookupEmail(email);
        const dq = await repo.createQuery(job.id, `breach:${email}`, 'breach');
        let persisted = 0;
        for (const rec of records) {
          // Link to the REAL breached site, not HIBP (HIBP is the backend provider).
          // Keep the breach name in the PATH (not a #fragment, which dedup strips) so
          // multiple domain-less breaches for one email stay distinct (audit F12).
          const breachSlug = encodeURIComponent(rec.breachName);
          const breachUrl = rec.domain
            ? `https://${rec.domain}`
            : `https://haveibeenpwned.com/account/${encodeURIComponent(email)}/${breachSlug}`;
          const ok = await persistFinding({
            identity: identity.id,
            queryId: dq.id,
            sourceId,
            sourceType: 'breach',
            url: breachUrl,
            title: `${rec.breachName} breach${rec.domain ? ` (${rec.domain})` : ''}`,
            snippet: `Exposed data: ${rec.dataClasses.join(', ')}.`,
            signals: [{ type: 'email_exact', value: email }],
            hasPhone,
            breachDataClasses: rec.dataClasses,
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
    }

    // Data brokers: a listing per broker, attributed to that broker source.
    if (granted.has('data_brokers') && profile.fullName) {
      const brokers = await repo.listBrokers();
      for (const broker of brokers) {
        const results = await search.search(`"${profile.fullName}" ${broker.sourceName}`, {
          siteFilter: broker.sourceName,
          limit: 1,
        });
        const dq = await repo.createQuery(job.id, `broker:${broker.sourceName}`, 'broker');
        let persisted = 0;
        for (const r of results) {
          const signals: MatchedSignal[] = [{ type: 'name_full', value: profile.fullName }];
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
    }

    await repo.completeJob(job.id, 'completed');
  } catch (err) {
    await repo.completeJob(job.id, 'failed', err instanceof Error ? err.message : 'scan failed');
    throw err;
  }

  const exposure = await exposureService.recompute(identity.id);
  summary.exposureScore = exposure.score;
  await emitEvent(FunnelEvent.COMPLETED_INITIAL_SCAN, { userId, sessionId: ctx.sessionId }, {
    found: summary.found,
  });
  return summary;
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
