'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, lookupsApi } from './api';

export type LookupState = 'idle' | 'running' | 'done' | 'cancelled' | 'error';

/**
 * Drives a BACKGROUND lookup that keeps running server-side even if the user navigates
 * away — only Cancel stops it. The job id is persisted in localStorage, so returning to
 * the page resumes polling (and re-shows a finished result). Poll → status/result;
 * cancel → stop. Unmount just stops the local poll; the server job is untouched.
 */
export function useBackgroundLookup<TResult>(opts: {
  storageKey: string;
  start: (input: string) => Promise<{ jobId: string }>;
}) {
  const [state, setState] = useState<LookupState>('idle');
  const [result, setResult] = useState<TResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startRef = useRef(opts.start);
  startRef.current = opts.start;
  const key = opts.storageKey;

  const stop = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const poll = useCallback(
    async (id: string) => {
      try {
        const res = await lookupsApi.status(id);
        if (res.status === 'completed') {
          setResult((res.result as TResult) ?? null);
          setState('done');
          return; // keep jobId in storage so a return visit re-shows the result
        }
        if (res.status === 'failed') {
          setError(res.error || 'Lookup failed. Please try again.');
          setState('error');
          localStorage.removeItem(key);
          setJobId(null);
          return;
        }
        if (res.status === 'cancelled') {
          setState('cancelled');
          localStorage.removeItem(key);
          setJobId(null);
          return;
        }
        timer.current = setTimeout(() => poll(id), 2000); // queued/running → keep polling
      } catch (err) {
        // Job gone or not ours → clear and surface.
        setError(err instanceof ApiError ? err.message : 'Lost connection to the lookup.');
        setState('error');
        localStorage.removeItem(key);
        setJobId(null);
      }
    },
    [key],
  );

  // Resume an in-flight (or finished) lookup after navigation / reload.
  useEffect(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem(key) : null;
    if (saved) {
      setJobId(saved);
      setState('running');
      void poll(saved);
    }
    return stop;
  }, [key, poll, stop]);

  const run = useCallback(
    async (input: string) => {
      stop();
      setError(null);
      setResult(null);
      setState('running');
      try {
        const { jobId: id } = await startRef.current(input);
        localStorage.setItem(key, id);
        setJobId(id);
        void poll(id);
      } catch (err) {
        setState('error');
        setError(err instanceof ApiError ? err.message : 'Could not start the lookup.');
      }
    },
    [key, poll, stop],
  );

  const cancel = useCallback(async () => {
    stop();
    const id = jobId;
    setState('cancelled');
    localStorage.removeItem(key);
    setJobId(null);
    if (id) {
      try {
        await lookupsApi.cancel(id);
      } catch {
        /* best effort — the poll would have cleared it anyway */
      }
    }
  }, [jobId, key, stop]);

  const reset = useCallback(() => {
    stop();
    setState('idle');
    setResult(null);
    setError(null);
    localStorage.removeItem(key);
    setJobId(null);
  }, [key, stop]);

  return { state, result, error, jobId, run, cancel, reset, running: state === 'running' };
}
