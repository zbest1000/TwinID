'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, lookupsApi } from './api';

/**
 * `stalled` = we stopped polling after the ceiling. The server job may still finish:
 * the job id is kept, so `resume()` (or a return visit) picks it up again.
 */
export type LookupState = 'idle' | 'running' | 'stalled' | 'done' | 'cancelled' | 'error';

/** Poll every 2s for the first 30s, then every 5s. */
const FAST_MS = 2000;
const SLOW_MS = 5000;
const FAST_FOR_MS = 30_000;
/** Stop polling after this much VISIBLE time (hidden-tab time does not count). */
const POLL_CEILING_MS = 5 * 60_000;

interface Saved {
  id: string;
  startedAt: number;
}

function readSaved(key: string): Saved | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    // Older builds stored the bare job id.
    if (!raw.startsWith('{')) return { id: raw, startedAt: Date.now() };
    const v = JSON.parse(raw) as Partial<Saved>;
    return typeof v.id === 'string' ? { id: v.id, startedAt: Number(v.startedAt) || Date.now() } : null;
  } catch {
    return null;
  }
}

function writeSaved(key: string, saved: Saved | null) {
  try {
    if (saved) window.localStorage.setItem(key, JSON.stringify(saved));
    else window.localStorage.removeItem(key);
  } catch {
    /* storage blocked: the lookup still works, it just will not resume */
  }
}

/**
 * Drives a BACKGROUND lookup that keeps running server-side even if the user navigates
 * away — only Cancel stops it. The job id is persisted in localStorage, so returning to
 * the page resumes polling (and re-shows a finished result).
 *
 * Polling pauses while the tab is hidden and resumes (with an immediate check) when it
 * is visible again. After POLL_CEILING_MS of visible polling it stops and reports
 * `stalled` instead of polling forever. Unmount only stops the local poll.
 */
export function useBackgroundLookup<TResult>(opts: {
  storageKey: string;
  start: (input: string) => Promise<{ jobId: string }>;
}) {
  const [state, setState] = useState<LookupState>('idle');
  const [result, setResult] = useState<TResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeId = useRef<string | null>(null);
  /** Visible polling time spent on the current job (ms). */
  const spent = useRef(0);
  const startRef = useRef(opts.start);
  startRef.current = opts.start;
  const key = opts.storageKey;

  const stop = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const clearJob = useCallback(() => {
    writeSaved(key, null);
    activeId.current = null;
    setJobId(null);
  }, [key]);

  const poll = useCallback(
    async (id: string) => {
      timer.current = null;
      if (activeId.current !== id) return;
      try {
        const res = await lookupsApi.status(id);
        if (activeId.current !== id) return; // cancelled / replaced while in flight
        if (res.status === 'completed') {
          setResult((res.result as TResult) ?? null);
          setState('done');
          return; // keep the job id so a return visit re-shows the result
        }
        if (res.status === 'failed') {
          setError(res.error || 'The lookup did not finish. Nothing was saved. Try again.');
          setErrorCode('lookup_failed');
          setState('error');
          clearJob();
          return;
        }
        if (res.status === 'cancelled') {
          setState('cancelled');
          clearJob();
          return;
        }
        // queued / running → keep polling, unless we hit the ceiling.
        if (spent.current >= POLL_CEILING_MS) {
          setState('stalled');
          return;
        }
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return; // resumes on visible
        const wait = spent.current < FAST_FOR_MS ? FAST_MS : SLOW_MS;
        spent.current += wait;
        timer.current = setTimeout(() => void poll(id), wait);
      } catch (err) {
        if (activeId.current !== id) return;
        setError(err instanceof ApiError ? err.message : 'We lost track of this lookup. Start it again.');
        setErrorCode(err instanceof ApiError ? err.code : 'network_error');
        setState('error');
        clearJob();
      }
    },
    [clearJob],
  );

  const begin = useCallback(
    (saved: Saved) => {
      stop();
      activeId.current = saved.id;
      spent.current = 0;
      setJobId(saved.id);
      setStartedAt(saved.startedAt);
      setState('running');
      void poll(saved.id);
    },
    [poll, stop],
  );

  // Resume an in-flight (or finished) lookup after navigation / reload.
  useEffect(() => {
    const saved = typeof window !== 'undefined' ? readSaved(key) : null;
    if (saved) begin(saved);
    return () => {
      stop();
      activeId.current = null;
    };
  }, [key, begin, stop]);

  // Pause while hidden; check immediately when the tab comes back.
  useEffect(() => {
    function onVisibility() {
      if (document.visibilityState === 'hidden') {
        stop();
      } else if (activeId.current && state === 'running' && !timer.current) {
        void poll(activeId.current);
      }
    }
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [poll, state, stop]);

  const run = useCallback(
    async (input: string) => {
      stop();
      activeId.current = null;
      setError(null);
      setErrorCode(null);
      setResult(null);
      setState('running');
      setStartedAt(Date.now());
      try {
        const { jobId: id } = await startRef.current(input);
        const saved = { id, startedAt: Date.now() };
        writeSaved(key, saved);
        begin(saved);
      } catch (err) {
        setState('error');
        setErrorCode(err instanceof ApiError ? err.code : 'network_error');
        setError(err instanceof ApiError ? err.message : 'We could not start the lookup. Check your connection and try again.');
      }
    },
    [begin, key, stop],
  );

  /** Pick a stalled lookup back up (fresh polling budget). */
  const resume = useCallback(() => {
    const id = activeId.current ?? jobId;
    if (id) begin({ id, startedAt: startedAt ?? Date.now() });
  }, [begin, jobId, startedAt]);

  const cancel = useCallback(async () => {
    stop();
    const id = activeId.current ?? jobId;
    setState('cancelled');
    clearJob();
    if (id) {
      try {
        await lookupsApi.cancel(id);
      } catch {
        /* best effort — the server marks abandoned jobs stale on its own */
      }
    }
  }, [clearJob, jobId, stop]);

  const reset = useCallback(() => {
    stop();
    setState('idle');
    setResult(null);
    setError(null);
    setErrorCode(null);
    setStartedAt(null);
    clearJob();
  }, [clearJob, stop]);

  return {
    state,
    result,
    error,
    errorCode,
    jobId,
    startedAt,
    run,
    resume,
    cancel,
    reset,
    running: state === 'running',
  };
}
