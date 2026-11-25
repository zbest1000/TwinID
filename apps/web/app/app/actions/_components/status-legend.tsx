'use client';

import * as React from 'react';
import { StatusPill, type RemovalStatus } from '../../../../components/ui/status-pill';
import { cn } from '../../../../lib/utils';

const ITEMS: Array<{ status: RemovalStatus; text: string }> = [
  { status: 'verified_gone', text: 'We re-checked the page ourselves and your details are no longer there.' },
  { status: 'broker_says_removed', text: 'The broker replied that it is removed. We have not confirmed it yet.' },
  { status: 'broker_says_no_record', text: 'The broker says it holds nothing on you. We re-check the listing to be sure.' },
  { status: 'awaiting_response', text: 'Request sent. Brokers have 45 days to respond; we show which day it is.' },
  { status: 'still_present', text: 'We re-checked and your details are still on the page.' },
  { status: 'reappeared', text: 'It was gone and came back. The history is kept and you can send it again.' },
  { status: 'unverifiable', text: 'We could not load the page to check, so we cannot say either way yet.' },
  { status: 'not_applicable', text: 'Breach data has no page to take down, and public records generally stay public. Securing the account, or the protection plan, is what helps.' },
];

const KEY = 'twinid_removals_legend';

/** Compact, collapsible glossary of the removal states. Open by default; remembers the choice. */
export function StatusLegend() {
  const [open, setOpen] = React.useState(true);
  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(KEY);
      if (saved === 'closed') setOpen(false);
      // Phones start collapsed so the list is visible without scrolling past eight cards.
      else if (saved !== 'open' && window.matchMedia('(max-width: 639px)').matches) setOpen(false);
    } catch {
      /* storage blocked: keep the default */
    }
  }, []);
  function toggle() {
    const next = !open;
    setOpen(next);
    try {
      window.localStorage.setItem(KEY, next ? 'open' : 'closed');
    } catch {
      /* ignore */
    }
  }
  const id = React.useId();
  return (
    <section aria-label="Status meanings" className="rounded-lg border border-border bg-surface-1">
      <h2 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={toggle}
          className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-4 py-2 text-left text-13 font-medium text-foreground hover:bg-surface-2 sm:min-h-10"
        >
          <span>What each status means</span>
          <svg
            aria-hidden
            width="14"
            height="14"
            viewBox="0 0 16 16"
            className={cn('shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-180')}
          >
            <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </h2>
      {open && (
        <ul id={id} className="grid gap-2 px-3 pb-3 sm:grid-cols-2 lg:grid-cols-4">
          {ITEMS.map((it) => (
            <li key={it.status} className="rounded-md border border-border px-3 py-2">
              <StatusPill status={it.status} />
              <p className="mt-0.5 text-xs text-muted-foreground">{it.text}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
