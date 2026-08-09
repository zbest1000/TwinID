import clsx, { type ClassValue } from 'clsx';

/** Tailwind class combiner. (No tailwind-merge dep; we avoid conflicting classes.) */
export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}

/**
 * Finding source URLs are scraped from hostile pages. The API already drops
 * non-http(s) URLs at ingest, but render every such href through this as
 * defense-in-depth so a `javascript:`/`data:` URL can never execute if one ever
 * slips through (audit F43/F59). Returns '#' for anything that isn't a web URL.
 */
export function safeHref(url: string | null | undefined): string {
  if (!url) return '#';
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? url : '#';
  } catch {
    return '#';
  }
}
