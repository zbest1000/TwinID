'use client';

import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, type CurrentUser } from './api';

interface AuthValue {
  user: CurrentUser;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthValue | null>(null);

/** Guards the /app subtree: loads the current user, redirects to /login on 401. */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unauth'>('loading');

  const load = useCallback(async () => {
    try {
      const me = await api.get<CurrentUser>('/auth/me');
      setUser(me);
      setStatus('ready');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'unauthorized') {
        setStatus('unauth');
      } else {
        // Network/other — treat as unauth for routing but don't crash.
        setStatus('unauth');
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (status === 'unauth') router.replace('/login');
  }, [status, router]);

  if (status !== 'ready' || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground">
        <span
          aria-hidden
          className="mr-2 h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
        Loading…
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
