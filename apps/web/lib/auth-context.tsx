'use client';

import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, type CurrentUser } from './api';
import { Button } from '../components/ui/button';

interface AuthValue {
  user: CurrentUser;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthValue | null>(null);

type Status = 'loading' | 'ready' | 'unauth' | 'error';

/**
 * Guards the /app subtree: loads the current user.
 *  - 401 (`unauthorized`) → redirect to /login.
 *  - anything else (network down, API restarting, 5xx, rate limit) → a retry screen.
 *    A flaky connection must never look like being signed out.
 *  - 429 (`rate_limited`) on the first load → retried automatically a few times with
 *    backoff before the retry screen appears.
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [message, setMessage] = useState<string | null>(null);
  const attempts = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const me = await api.get<CurrentUser>('/auth/me');
      attempts.current = 0;
      setUser(me);
      setStatus('ready');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'unauthorized') {
        setStatus('unauth');
        return;
      }
      if (err instanceof ApiError && err.code === 'rate_limited' && attempts.current < 3) {
        attempts.current += 1;
        retryTimer.current = setTimeout(() => void load(), 1500 * 2 ** (attempts.current - 1));
        return;
      }
      attempts.current = 0;
      setMessage(
        err instanceof ApiError
          ? err.code === 'rate_limited'
            ? 'TwinID is getting a lot of requests from this network. Wait a few seconds and try again.'
            : err.message
          : null,
      );
      // A failed background refresh keeps the signed-in UI; only the first load blocks.
      setStatus((s) => (s === 'ready' ? 'ready' : 'error'));
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      if (retryTimer.current) clearTimeout(retryTimer.current);
    };
  }, [load]);

  useEffect(() => {
    if (status === 'unauth') router.replace('/login');
  }, [status, router]);

  if (status === 'error') {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <div role="alert" className="w-full max-w-sm rounded-xl border border-border bg-surface-1 p-6 text-center">
          <h1 className="text-base font-semibold text-foreground">We could not load your account</h1>
          <p className="mt-1.5 text-13 text-muted-foreground">
            {message ? message.replace(/[.\s]*$/, '.') : 'We could not reach TwinID. Check your connection.'} You
            are still signed in. Nothing was lost.
          </p>
          <Button
            className="mt-4"
            onClick={() => {
              setStatus('loading');
              void load();
            }}
          >
            Try again
          </Button>
        </div>
      </main>
    );
  }

  if (status !== 'ready' || !user) {
    return (
      <div role="status" className="flex min-h-screen items-center justify-center text-13 text-muted-foreground">
        Loading your account…
      </div>
    );
  }

  return <Ctx.Provider value={{ user, refresh: load }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
