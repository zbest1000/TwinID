'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';
import { useTheme, type ThemePreference } from '../../lib/theme';

const OPTIONS: Array<{ value: ThemePreference; label: string; icon: React.ReactNode }> = [
  {
    value: 'system',
    label: 'System',
    icon: (
      <>
        <rect x="2.5" y="3.5" width="11" height="7.5" rx="1.2" />
        <path d="M6 13.5h4" />
      </>
    ),
  },
  {
    value: 'light',
    label: 'Light',
    icon: (
      <>
        <circle cx="8" cy="8" r="2.6" />
        <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1" />
      </>
    ),
  },
  {
    value: 'dark',
    label: 'Dark',
    icon: <path d="M13 9.4A5.4 5.4 0 0 1 6.6 3 5.4 5.4 0 1 0 13 9.4z" />,
  },
];

/**
 * System / Light / Dark. The choice is stored in localStorage (`twinid_theme`;
 * System removes the key) and applied to <html data-theme>. See lib/theme.ts.
 * `showLabels` renders the words next to the icons (settings pages); the compact
 * icon-only form is for the sidebar and menus.
 */
export function ThemeToggle({ showLabels, className }: { showLabels?: boolean; className?: string }) {
  const { preference, setPreference } = useTheme();
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);

  function onKeyDown(e: React.KeyboardEvent) {
    const cur = OPTIONS.findIndex((o) => o.value === preference);
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (cur + 1) % OPTIONS.length;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (cur - 1 + OPTIONS.length) % OPTIONS.length;
    if (next < 0) return;
    e.preventDefault();
    setPreference(OPTIONS[next]!.value);
    refs.current[next]?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      onKeyDown={onKeyDown}
      className={cn('inline-flex gap-0.5 rounded-md border border-border bg-surface-1 p-0.5', className)}
    >
      {OPTIONS.map((o, i) => {
        const selected = o.value === preference;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={showLabels ? undefined : o.label}
            title={showLabels ? undefined : o.label}
            tabIndex={selected ? 0 : -1}
            onClick={() => setPreference(o.value)}
            className={cn(
              'hit-44 inline-flex h-6 cursor-pointer items-center justify-center gap-1.5 rounded-[4px] text-13 transition-colors duration-150 ease-out',
              showLabels ? 'px-2.5' : 'w-7',
              selected ? 'bg-surface-3 text-foreground' : 'text-subtle-foreground hover:text-foreground',
            )}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {o.icon}
            </svg>
            {showLabels && o.label}
          </button>
        );
      })}
    </div>
  );
}
