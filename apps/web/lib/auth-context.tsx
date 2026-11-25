'use client';

import { createContext, useContext, useEffect, useState, useCallback } from 'react';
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
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const me = await api.get<CurrentUser>('/auth/me');
      setUser(me);
      setStatus('ready');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'unauthorized') {
        setStatus('unauth');
        return;
      }
      setMessage(err instanceof ApiError ? err.message : null);
      // A failed background refresh keeps the signed-in UI; only the first load blocks.
      setStatus((s) => (s === 'ready' ? 'ready' : 'error'));
    }
  }, []);

  useEffect(() => {
    void load();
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
            {message ?? 'We could not reach TwinID. Check your connection.'} You are still signed in. Nothing
            was lost.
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
