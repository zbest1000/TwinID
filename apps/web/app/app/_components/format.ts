/** Small date/number formatters shared by the dashboard and the scan page. */

const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const dayMonthYear = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

function toDate(v: string | Date | null | undefined): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function fmtDay(v: string | Date | null | undefined): string {
  const d = toDate(v);
  if (!d) return '—';
  return d.getFullYear() === new Date().getFullYear() ? dayMonth.format(d) : dayMonthYear.format(d);
}

export function fmtTime(v: string | Date | null | undefined): string {
  const d = toDate(v);
  return d ? time.format(d) : '—';
}

/** "just now", "12 minutes ago", "3 hours ago", "yesterday", "4 days ago", else a date. */
export function fmtAgo(v: string | Date | null | undefined, now = Date.now()): string {
  const d = toDate(v);
  if (!d) return '—';
  const s = Math.max(0, Math.round((now - d.getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const days = Math.round(h / 24);
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return `on ${fmtDay(d)}`;
}

/** Compact age for list rows: "now", "5m", "3h", "2d", "12 Nov". */
export function fmtAgeShort(v: string | Date | null | undefined, now = Date.now()): string {
  const d = toDate(v);
  if (!d) return '';
  const m = Math.max(0, Math.round((now - d.getTime()) / 60000));
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const days = Math.round(h / 24);
  if (days < 30) return `${days}d`;
  return fmtDay(d);
}

/** Seconds between two timestamps, as "0.4s" / "48s" / "3 min". */
export function fmtDuration(from: string | null | undefined, to: string | null | undefined): string {
  const a = toDate(from);
  const b = toDate(to);
  if (!a || !b) return '—';
  const s = Math.max(0, (b.getTime() - a.getTime()) / 1000);
  if (s < 10) return `${s.toFixed(1)}s`;
  if (s < 90) return `${Math.round(s)}s`;
  return `${Math.round(s / 60)} min`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function signed(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `−${Math.abs(n)}`;
  return '0';
}
