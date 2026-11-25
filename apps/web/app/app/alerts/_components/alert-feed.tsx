'use client';

import * as React from 'react';
import Link from 'next/link';
import type { AlertItem } from '../../../../lib/api';
import type { SeverityLevel } from '../../../../lib/severity';
import { SeverityBadge } from '../../../../components/ui/severity-badge';
import { buttonClasses } from '../../../../components/ui/button';
import { cn } from '../../../../lib/utils';

/** API alert severity → the severity scale (glyph + word, never colour alone). */
const SEVERITY_MAP: Record<string, { level: SeverityLevel; word: string }> = {
  critical: { level: 'critical', word: 'Critical' },
  warning: { level: 'high', word: 'Needs a look' },
  info: { level: 'low', word: 'For your info' },
};

function severityOf(a: AlertItem) {
  return SEVERITY_MAP[a.severity] ?? SEVERITY_MAP.info!;
}

/** The ONE next step for each alert type. */
export function actionFor(a: AlertItem): { label: string; href: string } | null {
  switch (a.alertType) {
    case 'new_findings':
      return { label: 'Review new results', href: '/app/findings?ownership=unreviewed&sort=newest' };
    case 'finding_reappeared':
      return a.findingId
        ? { label: 'Open the finding', href: `/app/findings?finding=${encodeURIComponent(a.findingId)}` }
        : { label: 'Open reappeared findings', href: '/app/findings?status=reappeared' };
    case 'removal_response':
      return { label: 'See the response', href: '/app/actions' };
    case 'admin_access':
      return { label: 'Review account security', href: '/app/security' };
    default:
      return null;
  }
}

/** A plain-language fallback when an alert arrives without a message. */
function sentenceFor(a: AlertItem): string | null {
  if (a.message) return a.message;
  switch (a.alertType) {
    case 'finding_reappeared':
      return 'We re-checked the page and your details appear to be listed again.';
    case 'new_findings':
      return 'Review them to decide which are you and what to do next.';
    default:
      return null;
  }
}

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function dayKey(d: Date) {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(d: Date): string {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (dayKey(d) === dayKey(today)) return 'Today';
  if (dayKey(d) === dayKey(yesterday)) return 'Yesterday';
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  }).format(d);
}

export function groupByDay(alerts: AlertItem[]): Array<{ key: string; label: string; items: AlertItem[] }> {
  const sorted = [...alerts].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  const groups: Array<{ key: string; label: string; items: AlertItem[] }> = [];
  for (const a of sorted) {
    const d = new Date(a.createdAt);
    const key = Number.isNaN(d.getTime()) ? 'unknown' : dayKey(d);
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) {
      g = { key, label: Number.isNaN(d.getTime()) ? 'Earlier' : dayLabel(d), items: [] };
      groups.push(g);
    }
    g.items.push(a);
  }
  return groups;
}

export function AlertRow({
  alert,
  busy,
  onMarkRead,
  onOpen,
}: {
  alert: AlertItem;
  busy: boolean;
  onMarkRead: (a: AlertItem) => void;
  onOpen: (a: AlertItem) => void;
}) {
  const unread = !alert.readAt;
  const sev = severityOf(alert);
  const action = actionFor(alert);
  const sentence = sentenceFor(alert);
  const created = new Date(alert.createdAt);
  return (
    <li
      className={cn(
        'relative grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-2 px-4 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto]',
        unread && 'bg-surface-2/50',
      )}
    >
      {/* Unread: a left rule + the visible word "New" + a heavier title — not colour alone. */}
      {unread && <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-primary" />}
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <SeverityBadge level={sev.level}>{sev.word}</SeverityBadge>
          {unread && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-primary" />
              New
            </span>
          )}
          <time
            dateTime={alert.createdAt}
            className="font-mono text-xs tabular-nums text-subtle-foreground"
          >
            {Number.isNaN(created.getTime()) ? '' : timeFmt.format(created)}
          </time>
        </div>
        <p className={cn('mt-1 text-sm text-foreground', unread ? 'font-semibold' : 'font-normal')}>
          {alert.title}
        </p>
        {sentence && <p className="mt-0.5 text-13 text-muted-foreground">{sentence}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-end sm:self-center">
        {action && (
          <Link
            href={action.href}
            onClick={() => onOpen(alert)}
            className={buttonClasses(unread ? 'outline' : 'ghost', 'sm')}
          >
            {action.label}
          </Link>
        )}
        {unread && (
          <button
            type="button"
            onClick={() => onMarkRead(alert)}
            disabled={busy}
            className="hit-44 rounded-md px-2 text-13 text-muted-foreground underline-offset-[3px] hover:text-foreground hover:underline disabled:opacity-50"
          >
            {busy ? 'Marking…' : 'Mark read'}
            <span className="sr-only">: {alert.title}</span>
          </button>
        )}
      </div>
    </li>
  );
}
