'use client';

import { useCallback, useEffect, useState } from 'react';
import { THEME_STORAGE_KEY } from './theme-script';

/**
 * Theming. The user's PREFERENCE is 'system' | 'light' | 'dark' (localStorage key
 * `twinid_theme`; absent = system). The RESOLVED theme is written to
 * <html data-theme="light|dark"> — by THEME_SCRIPT before first paint (no flash),
 * and by setThemePreference afterwards. CSS tokens and Tailwind's `dark:` variant
 * both key off that attribute. With JS off, CSS falls back to prefers-color-scheme.
 */
export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const EVENT = 'twinid:theme';

export function getThemePreference(): ThemePreference {
  try {
    const p = window.localStorage.getItem(THEME_STORAGE_KEY);
    return p === 'light' || p === 'dark' ? p : 'system';
  } catch {
    return 'system';
  }
}

function systemTheme(): ResolvedTheme {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches
    ? 'light'
    : 'dark';
}

export function resolveTheme(pref: ThemePreference): ResolvedTheme {
  return pref === 'system' ? systemTheme() : pref;
}

export function setThemePreference(pref: ThemePreference): void {
  try {
    if (pref === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    /* storage blocked — the choice still applies for this page view */
  }
  document.documentElement.setAttribute('data-theme', resolveTheme(pref));
  window.dispatchEvent(new CustomEvent(EVENT, { detail: pref }));
}

/** Current preference + resolved theme; stays in sync across components, tabs and OS changes. */
export function useTheme(): {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (p: ThemePreference) => void;
} {
  // Start from 'system'/'dark' on the server and first client render (hydration-safe).
  const [preference, setPref] = useState<ThemePreference>('system');
  const [resolved, setResolved] = useState<ResolvedTheme>('dark');

  useEffect(() => {
    const sync = () => {
      const p = getThemePreference();
      setPref(p);
      const r = resolveTheme(p);
      setResolved(r);
      if (document.documentElement.getAttribute('data-theme') !== r) {
        document.documentElement.setAttribute('data-theme', r);
      }
    };
    sync();
    const mq = window.matchMedia?.('(prefers-color-scheme: light)');
    mq?.addEventListener?.('change', sync);
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      mq?.removeEventListener?.('change', sync);
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const setPreference = useCallback((p: ThemePreference) => setThemePreference(p), []);
  return { preference, resolved, setPreference };
}
