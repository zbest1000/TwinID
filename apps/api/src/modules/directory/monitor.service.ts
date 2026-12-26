import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { db, directory, schema } from '@twinid/db';
import { config } from '../../config.js';
import { getEmailProvider } from '../../shared/providers/factory.js';
import { safeFetch, UnsafeUrlError, type CappedResponse } from '../../shared/providers/safe-fetch.js';
import { classifyFailure, fingerprint, judge, nextCheckAt, type MonitorVerdict, type Observation } from './monitor.js';

/**
 * Broker-directory monitor (the I/O half; the judgement is monitor.ts). Each hourly tick
 * takes the pages that are due — every opt-out page about once a week — fetches them
 * through the SSRF-safe fetcher, and records what it saw.
 */

export type PageFetcher = (url: string) => Promise<Pick<CappedResponse, 'status' | 'headers' | 'body'>>;

const MAX_REDIRECTS = 5;
const MAX_BYTES = 1_000_000;

const defaultFetcher: PageFetcher = (url) =>
  safeFetch(url, {
    maxBytes: MAX_BYTES,
    timeoutMs: config.directory.timeoutMs,
    headers: { 'user-agent': 'TwinID-Directory/1.0 (+opt-out link check)' },
  });

const DIRECTORY_TYPES = ['broker', 'property_record', 'business_record'];
const CHALLENGE = /<title>\s*(?:just a moment|attention required|access denied|verify you are human)/i;

/** Fetch a page, following redirects by hand so every hop is vetted like the first. */
export async function observe(url: string, fetcher: PageFetcher = defaultFetcher): Promise<Observation> {
  let current = url;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await fetcher(current);
      const location = res.headers.location;
      if (res.status >= 300 && res.status < 400 && location) {
        current = new URL(location, current).href;
        continue;
      }
      const html = res.body.toString('utf8');
      return {
        kind: 'response',
        httpStatus: res.status,
        finalUrl: current,
        fingerprint: res.status >= 200 && res.status < 300 ? fingerprint(html) : null,
        challenged: res.headers['cf-mitigated'] === 'challenge' || CHALLENGE.test(html.slice(0, 4000)),
      };
    }
    return { kind: 'site_error', detail: 'Too many redirects' };
  } catch (err) {
    if (err instanceof UnsafeUrlError) return { kind: 'could_not_check', detail: `Address not allowed (${err.message})` };
    return classifyFailure(err);
  }
}

async function record(row: directory.DirectoryRow, seen: Observation, now: Date): Promise<MonitorVerdict> {
  const verdict = judge(row, seen, config.directory);
  const extra = {
    ...verdict.set,
    lastCheckedAt: now,
    lastCheckOutcome: verdict.outcome,
    nextCheckAt: nextCheckAt(verdict, config.directory.checkIntervalDays, now),
  };
  await db.transaction(async (tx) => {
    await tx.insert(schema.directoryChecks).values({
      sourceId: row.id,
      outcome: verdict.outcome,
      url: row.optOutUrl!,
      httpStatus: verdict.set.lastHttpStatus ?? null,
      finalUrl: verdict.set.observedUrl ?? null,
      fingerprint: verdict.set.observedFingerprint ?? null,
      detail: verdict.detail,
      checkedAt: now,
    });
    if (verdict.status) {
      await directory.writeStatus(tx, row, verdict.status.to, { actor: 'monitor', reason: verdict.status.reason }, extra);
    } else {
      await tx.update(schema.sourceRegistry).set(extra).where(eq(schema.sourceRegistry.id, row.id));
    }
  });
  return verdict;
}

/** One record, on demand ("Run check now"). Null when it has no opt-out link to check. */
export async function checkSource(id: string, fetcher?: PageFetcher): Promise<MonitorVerdict | null> {
  const [row] = await db.select().from(schema.sourceRegistry).where(eq(schema.sourceRegistry.id, id)).limit(1);
  if (!row?.optOutUrl) return null;
  return record(row, await observe(row.optOutUrl, fetcher), new Date());
}

export interface DirectorySweepResult {
  checked: number;
  ok: number;
  changed: number;
  httpErrors: number;
  refused: number;
  couldNotCheck: number;
  /** Records whose status this sweep moved to changed or broken. */
  flagged: string[];
}

export async function runDirectorySweep(
  opts: { fetcher?: PageFetcher; now?: Date; sleep?: (ms: number) => Promise<void>; onlyIds?: string[] } = {},
): Promise<DirectorySweepResult> {
  const now = opts.now ?? new Date();
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const s = schema.sourceRegistry;

  // Claim due rows by pushing their next check out, so parallel sweepers never overlap
  // and a crash mid-sweep cannot livelock on one page.
  const due = db
    .select({ id: s.id })
    .from(s)
    .where(
      and(
        inArray(s.sourceType, DIRECTORY_TYPES),
        isNotNull(s.optOutUrl),
        sql`(${s.nextCheckAt} IS NULL OR ${s.nextCheckAt} <= ${now.toISOString()}::timestamptz)`,
        ...(opts.onlyIds ? [inArray(s.id, opts.onlyIds)] : []),
      ),
    )
    .orderBy(sql`${s.nextCheckAt} ASC NULLS FIRST`, s.priorityTier)
    .limit(config.directory.sweepBatch)
    .for('update', { skipLocked: true });
  const rows = await db
    .update(s)
    .set({ nextCheckAt: new Date(now.getTime() + 24 * 3_600_000) })
    .where(inArray(s.id, due))
    .returning();

  const result: DirectorySweepResult = { checked: 0, ok: 0, changed: 0, httpErrors: 0, refused: 0, couldNotCheck: 0, flagged: [] };
  const flagged: Array<{ name: string; reason: string }> = [];
  const seenPages = new Map<string, Observation>(); // one family, one shared page, one request
  const lastHit = new Map<string, number>();
  for (const row of rows) {
    const url = row.optOutUrl!;
    let seen = seenPages.get(url);
    if (!seen) {
      const host = directory.hostKey(url) ?? url;
      const wait = (lastHit.get(host) ?? 0) + config.directory.hostDelayMs - Date.now();
      if (wait > 0) await sleep(wait);
      seen = await observe(url, opts.fetcher);
      lastHit.set(host, Date.now());
      seenPages.set(url, seen);
    }
    const verdict = await record(row, seen, new Date(Math.max(now.getTime(), Date.now())));
    result.checked++;
    if (verdict.outcome === 'ok') result.ok++;
    else if (verdict.outcome === 'changed') result.changed++;
    else if (verdict.outcome === 'http_error') result.httpErrors++;
    else if (verdict.outcome === 'refused') result.refused++;
    else result.couldNotCheck++;
    if (verdict.status && verdict.status.to !== 'unverified') {
      flagged.push({ name: row.sourceName, reason: verdict.status.reason });
    }
  }
  result.flagged = flagged.map((f) => f.name);
  if (flagged.length > 0) await alertStaff(flagged);
  return result;
}

/**
 * Staff alert: the admin badge always shows flagged records; DIRECTORY_ALERT_EMAIL adds
 * one email per sweep. A failed email must not fail the sweep — the badge is the record.
 */
async function alertStaff(flagged: Array<{ name: string; reason: string }>): Promise<void> {
  console.warn(`broker directory: ${flagged.length} record(s) need review: ${flagged.map((f) => f.name).join(', ')}`);
  const to = config.directory.alertEmail;
  if (!to) return;
  const text = [
    'These broker opt-out details need a person to look at them:',
    '',
    ...flagged.map((f) => `- ${f.name}: ${f.reason}`),
    '',
    `Review: ${config.webBaseUrl}/app/admin#directory`,
  ].join('\n');
  const escape = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  await getEmailProvider()
    .send({
      to,
      from: config.providers.emailFrom,
      subject: `Broker directory: ${flagged.length} opt-out ${flagged.length === 1 ? 'link needs' : 'links need'} review`,
      text,
      html: `<pre style="font-family:inherit;white-space:pre-wrap">${escape(text)}</pre>`,
    })
    .catch((err) => console.error('broker directory: alert email failed', err instanceof Error ? err.message : err));
}

/**
 * A user's own request to this broker was confirmed gone by our re-check: the best
 * evidence there is that the details work. Marks the record verified ("automated"),
 * unless a person still has to look at it or the details changed after the request went out.
 */
export async function recordRemovalOutcome(sourceId: string, sentAt: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(schema.sourceRegistry).where(eq(schema.sourceRegistry.id, sourceId)).for('update');
    if (!row || !DIRECTORY_TYPES.includes(row.sourceType)) return false;
    if (row.directoryStatus === 'changed' || row.directoryStatus === 'broken') return false;
    if (row.lastVerifiedAt && row.lastVerifiedAt > sentAt && row.directoryStatus === 'verified') return false;
    const [pending] = await tx
      .select({ id: schema.directorySuggestions.id })
      .from(schema.directorySuggestions)
      .where(and(eq(schema.directorySuggestions.sourceId, sourceId), eq(schema.directorySuggestions.status, 'pending')))
      .limit(1);
    if (pending) return false;
    const [edited] = await tx
      .select({ at: schema.directoryChanges.createdAt })
      .from(schema.directoryChanges)
      .where(
        and(
          eq(schema.directoryChanges.sourceId, sourceId),
          inArray(schema.directoryChanges.field, ['optOutUrl', 'optOutMethod', 'contactEmails', 'parentSourceId']),
        ),
      )
      .orderBy(desc(schema.directoryChanges.createdAt))
      .limit(1);
    if (edited && edited.at > sentAt) return false;
    await directory.writeStatus(
      tx,
      row,
      'verified',
      { actor: 'outcome', reason: 'A removal request sent with these details was confirmed gone by a re-check.' },
      { lastVerifiedAt: new Date(), verifiedBy: 'automated' },
    );
    return true;
  });
}
