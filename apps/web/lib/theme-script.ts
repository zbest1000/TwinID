/**
 * No-flash theme bootstrap. Server-safe (no 'use client') so app/layout.tsx can
 * inline it in <head>. See lib/theme.ts for the client-side API.
 */
export const THEME_STORAGE_KEY = 'twinid_theme';

export const THEME_SCRIPT = `(function(){try{var p=null;try{p=localStorage.getItem('${THEME_STORAGE_KEY}')}catch(e){}var d=p==='dark'||p==='light'?p:(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');document.documentElement.setAttribute('data-theme',d)}catch(e){}})();`;
