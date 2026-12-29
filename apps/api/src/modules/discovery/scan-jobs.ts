/**
 * Pure rules for discovery-job lifecycle: which transitions are allowed, whether a new
 * scan may start, and the progress document stored on the job. No I/O — the repo
 * applies these inside its queries/transactions, and the unit tests pin them down.
 */

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

/** A job that is still doing (or waiting to do) work. */
export const ACTIVE_JOB_STATUSES = ['queued', 'running'] as const;

export function isActiveStatus(status: string): boolean {
  return (ACTIVE_JOB_STATUSES as readonly string[]).includes(status);
}

/**
 * Cancel-safe completion rule: a job may only be moved to a terminal state from an
 * active one. A scan that finishes after the user cancelled it must NOT overwrite
 * `cancelled` (nor resurrect a job the reaper already failed).
 */
export function canFinishFrom(current: string): boolean {
  return isActiveStatus(current);
}

export interface ScanProgress {
  /** Provider calls made so far (a real count, incremented per call). */
  checked: number;
  /** Provider calls this scan will make in total, computed before the first call. */
  total: number;
  /** Human label of the source being queried right now; null before/after the scan. */
  currentSource: string | null;
  /** New findings saved so far. */
  found: number;
}

export const EMPTY_PROGRESS: ScanProgress = { checked: 0, total: 0, currentSource: null, found: 0 };

/** What a discovery job keeps in `discovery_jobs.result_json`. */
export interface ScanJobDoc<S = unknown> {
  progress: ScanProgress;
  summary: S | null;
}

export function serializeScanDoc<S>(doc: ScanJobDoc<S>): string {
  return JSON.stringify(doc);
}

/** Tolerant read: older discovery rows have no result_json at all. */
export function parseScanDoc<S = unknown>(raw: string | null | undefined): ScanJobDoc<S> {
  if (!raw) return { progress: { ...EMPTY_PROGRESS }, summary: null };
  try {
    const v = JSON.parse(raw) as Partial<ScanJobDoc<S>> | null;
    const p = (v?.progress ?? {}) as Partial<ScanProgress>;
    return {
      progress: {
        checked: Number(p.checked) || 0,
        total: Number(p.total) || 0,
        currentSource: typeof p.currentSource === 'string' ? p.currentSource : null,
        found: Number(p.found) || 0,
      },
      summary: (v?.summary ?? null) as S | null,
    };
  } catch {
    return { progress: { ...EMPTY_PROGRESS }, summary: null };
  }
}

export interface ActiveJobRef {
  id: string;
  status: string;
  /** When it started running, or was created if it never started. */
  since: Date;
}

export type ScanStartDecision =
  | { kind: 'start'; staleJobIds: string[] }
  | { kind: 'conflict'; jobId: string; status: string; staleJobIds: string[] }
  | { kind: 'quota'; limit: number; used: number; staleJobIds: string[] };

/**
 * Per-identity scan lock + daily quota.
 *
 *  - An active job younger than `staleAfterMs` blocks a new scan (→ 409 with its id,
 *    so the client attaches to it instead of starting a second paid scan).
 *  - An active job OLDER than that is a crashed/orphaned run: it is reported in
 *    `staleJobIds` for the caller to fail, and does not block.
 *  - The quota applies to user-triggered scans only (`dailyCap` 0 = unlimited);
 *    scheduled monitoring rescans are not the user's to be throttled on.
 */
export function decideScanStart(input: {
  activeJobs: ActiveJobRef[];
  scansInWindow: number;
  dailyCap: number;
  triggeredBy: 'user' | 'monitoring';
  now: Date;
  staleAfterMs: number;
}): ScanStartDecision {
  const staleJobIds: string[] = [];
  let blocking: ActiveJobRef | null = null;
  for (const job of input.activeJobs) {
    if (!isActiveStatus(job.status)) continue;
    if (input.now.getTime() - job.since.getTime() > input.staleAfterMs) {
      staleJobIds.push(job.id);
    } else if (!blocking || job.since > blocking.since) {
      blocking = job;
    }
  }
  if (blocking) {
    return { kind: 'conflict', jobId: blocking.id, status: blocking.status, staleJobIds };
  }
  if (input.triggeredBy === 'user' && input.dailyCap > 0 && input.scansInWindow >= input.dailyCap) {
    return { kind: 'quota', limit: input.dailyCap, used: input.scansInWindow, staleJobIds };
  }
  return { kind: 'start', staleJobIds };
}

/**
 * Turns anything thrown during a scan into a short message that is safe to store and
 * show. Database driver errors embed the full SQL and its parameters (the person's
 * details and scraped page text), and scraped text can contain characters the store
 * rejects, so those are replaced by a fixed sentence; other messages are stripped of
 * control characters and capped.
 */
export function safeErrorMessage(err: unknown, fallback = 'failed'): string {
  if (!(err instanceof Error) || !err.message) return fallback;
  const e = err as Error & { query?: unknown; code?: unknown; cause?: unknown };
  const fromDatabase =
    /^Failed query:/i.test(e.message) ||
    typeof e.query === 'string' ||
    (e.cause instanceof Error && /Postgres/i.test(e.cause.name ?? ''));
  if (fromDatabase) return 'A result could not be saved (database error).';
  // eslint-disable-next-line no-control-regex
  const clean = e.message.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > 200 ? `${clean.slice(0, 197)}...` : clean || fallback;
}

/** Text scraped from the web can carry NUL bytes, which Postgres text columns reject. */
export function storableText<T extends string | null | undefined>(value: T): T {
  // eslint-disable-next-line no-control-regex
  return (typeof value === 'string' ? value.replace(/\u0000/g, '') : value) as T;
}

/**
 * One short line for a scan's error column. A blocked search provider produces the same
 * message for every source, so group identical messages and count them instead of
 * repeating one sentence dozens of times. Per-source detail stays in `summary.errors`.
 */
export function summarizeScanErrors(errors: string[], max = 4): string | null {
  if (errors.length === 0) return null;
  const counts = new Map<string, number>();
  for (const e of errors) {
    const i = e.lastIndexOf(': ');
    const message = i >= 0 ? e.slice(i + 2) : e;
    counts.set(message, (counts.get(message) ?? 0) + 1);
  }
  const parts = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([message, n]) => (n > 1 ? `${n} checks: ${message}` : message));
  if (counts.size > max) parts.push(`and ${counts.size - max} other kinds of error`);
  return parts.join(' | ');
}
