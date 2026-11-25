'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  DATA_CHANGED_EVENT,
  api,
  scanApi,
  type ScanJobRow,
  type ScanJobView,
  type ScanProgress,
  type ScanResultSummary,
} from './api';

/**
 * The full-scan lifecycle against the async API, in one hook.
 *
 *   start   POST /discover/start → 202 { jobId }. 409 scan_in_progress → attach to
 *           error.details.jobId. 429 scan_quota_exceeded → a plain quota message.
 *   poll    GET /discover/jobs/:id every 1.5s while the tab is visible (5s when hidden),
 *           immediately on return to the tab; stops on completed / failed / cancelled.
 *           Gives up with a clear message when the job stops reporting progress.
 *   cancel  POST /discover/jobs/:id/cancel.
 *
 * The active job id is kept in localStorage, so leaving and coming back (or a reload)
 * resumes the progress view. With `discover` the hook also asks GET /discover/jobs once
 * on mount for a queued/running job started elsewhere (command palette, another tab).
 *
 * Progress is only ever the API's real counts — this hook never invents a percentage.
 */

export type ScanStatus = 'idle' | 'starting' | 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface ScanError {
  code: string;
  message: string;
}

const STORAGE_KEY = 'twinid:scan:active-job';
const POLL_VISIBLE_MS = 1500;
const POLL_HIDDEN_MS = 5000;
/** No change in the progress counts for this long → stop polling and say so. */
const STALL_MS = 3 * 60_000;
/** Consecutive network failures before we stop and offer a retry. */
const MAX_FAILURES = 5;

const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

function readStored(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
function writeStored(id: string | null) {
  try {
    if (id) window.localStorage.setItem(STORAGE_KEY, id);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage blocked: the scan still runs, we just can't resume after a reload */
  }
}

function toStatus(s: string): ScanStatus {
  return s === 'queued' || s === 'running' || s === 'completed' || s === 'failed' || s === 'cancelled' ? s : 'running';
}

function quotaMessage(details: unknown): string {
  const d = (details ?? {}) as { limit?: number; used?: number; windowHours?: number };
  if (typeof d.limit === 'number') {
    return `You have used all ${d.limit} scans allowed in ${d.windowHours ?? 24} hours. Your findings and monitoring are unaffected; you can start another scan later.`;
  }
  return 'You have reached the scan limit for now. Your findings and monitoring are unaffected; try again later.';
}

function notifyChanged(detail: string) {
  try {
    window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail }));
  } catch {
    /* non-browser */
  }
}

export function useScan(opts: { discover?: boolean } = {}) {
  const { discover = false } = opts;
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<ScanJobView | null>(null);
  const [status, setStatus] = useState<ScanStatus>('idle');
  const [error, setError] = useState<ScanError | null>(null);
  /** True when we stopped polling (stall / repeated network failure) but the job may still be running. */
  const [stalled, setStalled] = useState(false);
  /** True until the first resume/discover check has finished, so pages can avoid a flash of "idle". */
  const [resolving, setResolving] = useState(true);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeId = useRef<string | null>(null);
  const failures = useRef(0);
  const lastChange = useRef({ key: '', at: 0 });
  const alive = useRef(true);

  const clearTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const schedule = useCallback(
    (fn: () => void) => {
      clearTimer();
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      timer.current = setTimeout(fn, hidden ? POLL_HIDDEN_MS : POLL_VISIBLE_MS);
    },
    [clearTimer],
  );

  const poll = useCallback(
    async (id: string): Promise<void> => {
      if (!alive.current || activeId.current !== id) return;
      let view: ScanJobView;
      try {
        view = await scanApi.status(id);
      } catch (e) {
        if (!alive.current || activeId.current !== id) return;
        if (e instanceof ApiError && (e.code === 'not_found' || e.code === 'forbidden')) {
          // Job is gone or not ours: forget it quietly.
          writeStored(null);
          activeId.current = null;
          setJobId(null);
          setJob(null);
          setStatus('idle');
          return;
        }
        failures.current += 1;
        if (failures.current >= MAX_FAILURES) {
          setStalled(true);
          setError({
            code: 'poll_failed',
            message:
              'We lost touch with the scan. It keeps running on our side; check your connection and refresh the progress.',
          });
          return;
        }
        schedule(() => void poll(id));
        return;
      }
      if (!alive.current || activeId.current !== id) return;
      failures.current = 0;
      setJob(view);
      const s = toStatus(view.status);
      setStatus(s);

      if (TERMINAL.has(view.status)) {
        writeStored(null);
        activeId.current = null;
        if (s === 'failed') setError({ code: 'scan_failed', message: view.error || 'The scan failed. Findings saved before the failure are kept.' });
        notifyChanged(`scan-${s}`);
        return;
      }

      // Stall detection on the real counts only.
      const p = view.progress;
      const key = `${view.status}:${p?.checked ?? 0}:${p?.total ?? 0}:${p?.found ?? 0}`;
      const now = Date.now();
      if (key !== lastChange.current.key) lastChange.current = { key, at: now };
      else if (now - lastChange.current.at > STALL_MS) {
        setStalled(true);
        setError({
          code: 'stalled',
          message:
            'This scan has not reported progress for a few minutes. It may still finish on its own. Check again, or cancel it and start a new one.',
        });
        return;
      }
      schedule(() => void poll(id));
    },
    [schedule],
  );

  const attach = useCallback(
    (id: string, initial: ScanStatus = 'queued') => {
      clearTimer();
      activeId.current = id;
      failures.current = 0;
      lastChange.current = { key: '', at: Date.now() };
      writeStored(id);
      setJobId(id);
      setStalled(false);
      setError(null);
      setStatus(initial);
      void poll(id);
    },
    [clearTimer, poll],
  );

  // Resume after navigation / reload; optionally discover a job started elsewhere.
  useEffect(() => {
    alive.current = true;
    const saved = readStored();
    if (saved) {
      setJob(null);
      attach(saved, 'running');
      setResolving(false);
    } else if (discover) {
      api
        .get<ScanJobRow[]>('/discover/jobs')
        .then((rows) => {
          if (!alive.current || activeId.current) return;
          const active = Array.isArray(rows)
            ? rows.find((r) => r.jobType === 'discovery' && (r.status === 'queued' || r.status === 'running'))
            : undefined;
          if (active) attach(active.id, toStatus(active.status));
        })
        .catch(() => {
          /* history is optional here */
        })
        .finally(() => alive.current && setResolving(false));
    } else {
      setResolving(false);
    }
    return () => {
      alive.current = false;
      clearTimer();
    };
  }, [attach, clearTimer, discover]);

  // Poll right away when the tab becomes visible again; the hidden cadence is slower.
  useEffect(() => {
    const onVis = () => {
      const id = activeId.current;
      if (id && document.visibilityState === 'visible' && !stalled) {
        clearTimer();
        void poll(id);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [clearTimer, poll, stalled]);

  // A scan started from the command palette (same tab) or another tab.
  useEffect(() => {
    const onChanged = (e: Event) => {
      if ((e as CustomEvent).detail !== 'scan-started' || activeId.current) return;
      api
        .get<ScanJobRow[]>('/discover/jobs')
        .then((rows) => {
          const active = rows.find((r) => r.jobType === 'discovery' && (r.status === 'queued' || r.status === 'running'));
          if (active && !activeId.current) attach(active.id, toStatus(active.status));
        })
        .catch(() => {});
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue && e.newValue !== activeId.current) attach(e.newValue, 'running');
    };
    window.addEventListener(DATA_CHANGED_EVENT, onChanged);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(DATA_CHANGED_EVENT, onChanged);
      window.removeEventListener('storage', onStorage);
    };
  }, [attach]);

  const start = useCallback(async () => {
    setError(null);
    setStalled(false);
    setJob(null);
    setStatus('starting');
    try {
      const handle = await scanApi.start();
      attach(handle.jobId, 'queued');
      notifyChanged('scan-started-here');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'scan_in_progress') {
        const id = (e.details as { jobId?: string } | undefined)?.jobId;
        if (id) {
          attach(id, 'running');
          return;
        }
      }
      setStatus('idle');
      if (e instanceof ApiError && e.code === 'scan_quota_exceeded') {
        setError({ code: e.code, message: quotaMessage(e.details) });
      } else {
        setError({
          code: e instanceof ApiError ? e.code : 'start_failed',
          message: e instanceof ApiError ? e.message : 'The scan did not start. Please try again.',
        });
      }
    }
  }, [attach]);

  /** Throws on failure so a ConfirmDialog can show the message. */
  const cancel = useCallback(async () => {
    const id = jobId;
    if (!id) return;
    const res = await scanApi.cancel(id);
    if (res.cancelled || res.status === 'cancelled') {
      clearTimer();
      writeStored(null);
      activeId.current = null;
      setStatus('cancelled');
      setStalled(false);
      setError(null);
      setJob((j) => (j ? { ...j, status: 'cancelled' } : j));
      notifyChanged('scan-cancelled');
      return;
    }
    // It finished (or failed) before the cancel landed: fetch the real outcome.
    activeId.current = id;
    await poll(id);
  }, [clearTimer, jobId, poll]);

  /** After a stall / lost connection: check again and keep following the job. */
  const resume = useCallback(() => {
    if (jobId) attach(jobId, status === 'queued' ? 'queued' : 'running');
  }, [attach, jobId, status]);

  /** Back to idle (e.g. "Done" on the completed summary). */
  const reset = useCallback(() => {
    clearTimer();
    writeStored(null);
    activeId.current = null;
    setJobId(null);
    setJob(null);
    setError(null);
    setStalled(false);
    setStatus('idle');
  }, [clearTimer]);

  const progress: ScanProgress | null = job?.progress ?? null;
  const summary = (job?.summary as unknown as ScanResultSummary | null) ?? null;
  const isActive = status === 'starting' || status === 'queued' || status === 'running';

  return { jobId, job, status, progress, summary, error, stalled, resolving, isActive, start, cancel, resume, reset };
}

export type UseScan = ReturnType<typeof useScan>;
