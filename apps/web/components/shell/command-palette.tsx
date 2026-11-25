'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';
import { useDialog } from '../../lib/use-dialog';
import { Portal } from '../ui/drawer';
import { Kbd } from '../ui/kbd';

export interface Command {
  id: string;
  group: string;
  label: string;
  keywords?: string;
  icon?: React.ReactNode;
  /** Right-aligned hint, e.g. "Current". */
  hint?: string;
  run: () => void;
}

function matches(cmd: Command, q: string): boolean {
  const hay = `${cmd.label} ${cmd.keywords ?? ''} ${cmd.group}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((tok) => hay.includes(tok));
}

/**
 * ⌘K / Ctrl+K palette: an ARIA combobox (input) driving a listbox (results) inside
 * a modal dialog. ↑/↓ move, Enter runs, Escape closes, focus returns to the opener.
 * `commands` are static; `dynamic(query)` adds query-dependent entries
 * (e.g. "Search findings for …").
 */
export function CommandPalette({
  open,
  onClose,
  commands,
  dynamic,
}: {
  open: boolean;
  onClose: () => void;
  commands: Command[];
  dynamic?: (query: string) => Command[];
}) {
  const ref = useDialog<HTMLDivElement>(open, onClose);
  const id = React.useId();
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState(0);
  const listRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
    }
  }, [open]);

  const q = query.trim();
  const results = React.useMemo(() => {
    const base = q ? commands.filter((c) => matches(c, q)) : commands;
    return [...base, ...(q && dynamic ? dynamic(q) : [])];
  }, [commands, dynamic, q]);

  React.useEffect(() => {
    setActive(0);
  }, [q]);

  React.useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  function run(cmd: Command | undefined) {
    if (!cmd) return;
    onClose();
    cmd.run();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(Math.max(0, results.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(results[active]);
    }
  }

  let lastGroup = '';

  return (
    <Portal>
      <div className="fixed inset-0 z-[60] flex items-start justify-center sm:p-4 sm:pt-[12vh]">
        <div className="absolute inset-0 animate-fade-in bg-overlay/60" onClick={onClose} aria-hidden />
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label="Command palette"
          tabIndex={-1}
          className="relative flex max-h-[100dvh] w-full animate-pop-in flex-col overflow-hidden border-border bg-surface-2 shadow-overlay outline-none max-sm:h-[100dvh] sm:max-h-[min(480px,70vh)] sm:max-w-[560px] sm:rounded-xl sm:border"
        >
          <div className="flex items-center gap-2.5 border-b border-border px-4">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden className="shrink-0 text-subtle-foreground">
              <circle cx="11" cy="11" r="6" />
              <path d="M20 20l-4-4" />
            </svg>
            <input
              data-autofocus
              type="text"
              role="combobox"
              aria-expanded="true"
              aria-controls={`${id}-list`}
              aria-activedescendant={results[active] ? `${id}-opt-${active}` : undefined}
              aria-autocomplete="list"
              aria-label="Search pages, actions and findings"
              placeholder="Go to a page, run an action, or search findings…"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKeyDown}
              className="h-12 min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-subtle-foreground sm:text-sm"
              style={{ outline: 'none' }}
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="hit-44 shrink-0 rounded-md text-13 text-muted-foreground hover:text-foreground"
            >
              <span aria-hidden className="sm:hidden">
                Close
              </span>
              <Kbd className="hidden sm:inline-flex">Esc</Kbd>
            </button>
          </div>

          <div
            ref={listRef}
            id={`${id}-list`}
            role="listbox"
            aria-label="Results"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5"
          >
            {results.length === 0 && (
              <p className="px-3 py-6 text-center text-13 text-muted-foreground">
                Nothing matches. Try a page name like “Findings” or “Security”.
              </p>
            )}
            {results.map((cmd, i) => {
              const heading = cmd.group !== lastGroup ? cmd.group : null;
              lastGroup = cmd.group;
              const selected = i === active;
              return (
                <React.Fragment key={cmd.id}>
                  {heading && (
                    <div role="presentation" className="label-caps px-2.5 pb-1 pt-2.5">
                      {heading}
                    </div>
                  )}
                  <div
                    id={`${id}-opt-${i}`}
                    role="option"
                    aria-selected={selected}
                    onMouseMove={() => setActive(i)}
                    onClick={() => run(cmd)}
                    className={cn(
                      'flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm max-sm:min-h-11',
                      selected ? 'bg-surface-3 text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    <span className={cn('flex w-4 justify-center', selected && 'text-primary')}>{cmd.icon}</span>
                    <span className="min-w-0 flex-1 truncate">{cmd.label}</span>
                    {cmd.hint && <span className="shrink-0 text-xs text-subtle-foreground">{cmd.hint}</span>}
                    {selected && <Kbd className="hidden sm:inline-flex">↵</Kbd>}
                  </div>
                </React.Fragment>
              );
            })}
          </div>

          <div className="hidden items-center gap-3 border-t border-border px-4 py-2 text-xs text-subtle-foreground sm:flex">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> to move
            </span>
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd> to select
            </span>
            <span className="flex items-center gap-1">
              <Kbd>Esc</Kbd> to close
            </span>
          </div>
        </div>
      </div>
    </Portal>
  );
}
