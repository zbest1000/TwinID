'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';

export interface TabItem<V extends string = string> {
  value: V;
  label: React.ReactNode;
  /** Optional count shown in mono after the label. */
  count?: number;
  disabled?: boolean;
}

interface CommonProps<V extends string> {
  items: Array<TabItem<V>>;
  value: V;
  onChange: (value: V) => void;
  /** Accessible name of the group, e.g. "Filter findings". */
  label: string;
  /** `segmented` = joined control; `pills` = separate rounded chips (filters). */
  variant?: 'segmented' | 'pills';
  className?: string;
}

function useRoving<V extends string>(items: Array<TabItem<V>>, value: V, onChange: (v: V) => void) {
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  function onKeyDown(e: React.KeyboardEvent) {
    const enabled = items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i >= 0);
    const cur = enabled.indexOf(items.findIndex((it) => it.value === value));
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = enabled[(cur + 1) % enabled.length] ?? -1;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = enabled[(cur - 1 + enabled.length) % enabled.length] ?? -1;
    else if (e.key === 'Home') next = enabled[0] ?? -1;
    else if (e.key === 'End') next = enabled[enabled.length - 1] ?? -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(items[next]!.value);
    refs.current[next]?.focus();
  }
  return { refs, onKeyDown };
}

function itemClasses(variant: 'segmented' | 'pills', selected: boolean) {
  // ≥44px tall on phones / touch; compact on desktop.
  const touch = 'max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11';
  if (variant === 'pills') {
    return cn(
      'inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-[3px] text-13 transition-colors duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-50',
      touch,
      selected
        ? 'border-surface-3 bg-surface-3 font-medium text-foreground'
        : 'border-border text-muted-foreground hover:bg-surface-2 hover:text-foreground',
    );
  }
  return cn(
    'inline-flex flex-1 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[5px] px-3 py-1 text-13 transition-colors duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none',
    touch,
    selected ? 'bg-surface-3 font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
  );
}

function groupClasses(variant: 'segmented' | 'pills', className?: string) {
  return cn(
    variant === 'pills'
      ? 'flex flex-wrap gap-1.5'
      : 'inline-flex max-w-full gap-0.5 overflow-x-auto rounded-md border border-border bg-surface-1 p-0.5 max-sm:flex',
    className,
  );
}

function Inner<V extends string>({ item, selected }: { item: TabItem<V>; selected: boolean }) {
  return (
    <>
      {item.label}
      {typeof item.count === 'number' && (
        <span className={cn('font-mono text-xs', selected ? 'text-muted-foreground' : 'text-subtle-foreground')}>
          {item.count}
        </span>
      )}
    </>
  );
}

/**
 * Tabs: switches which PANEL is shown. Arrow keys move, Home/End jump.
 * Pair with <TabPanel> (same `id` prefix) for the content.
 */
export function Tabs<V extends string>({
  items,
  value,
  onChange,
  label,
  variant = 'segmented',
  id,
  className,
}: CommonProps<V> & {
  /** Prefix that links tabs to panels: tab id = `${id}-tab-${value}`. */
  id: string;
}) {
  const { refs, onKeyDown } = useRoving(items, value, onChange);
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className={groupClasses(variant, className)}>
      {items.map((item, i) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${id}-tab-${item.value}`}
            aria-controls={`${id}-panel-${item.value}`}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled}
            onClick={() => onChange(item.value)}
            className={itemClasses(variant, selected)}
          >
            <Inner item={item} selected={selected} />
          </button>
        );
      })}
    </div>
  );
}

export function TabPanel({
  id,
  value,
  active,
  children,
  className,
}: {
  id: string;
  value: string;
  /** The currently selected tab value. The panel renders only when it matches. */
  active: string;
  children: React.ReactNode;
  className?: string;
}) {
  if (active !== value) return null;
  return (
    <div role="tabpanel" id={`${id}-panel-${value}`} aria-labelledby={`${id}-tab-${value}`} tabIndex={0} className={className}>
      {children}
    </div>
  );
}

/**
 * Segmented control: picks ONE option that filters or re-sorts the same view
 * (All / Needs your call / Yours / Not you). Radio semantics, same keyboard model.
 */
export function Segmented<V extends string>({
  items,
  value,
  onChange,
  label,
  variant = 'pills',
  className,
}: CommonProps<V>) {
  const { refs, onKeyDown } = useRoving(items, value, onChange);
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={groupClasses(variant, className)}>
      {items.map((item, i) => {
        const selected = item.value === value;
        return (
          <button
            key={item.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            disabled={item.disabled}
            onClick={() => onChange(item.value)}
            className={itemClasses(variant, selected)}
          >
            <Inner item={item} selected={selected} />
          </button>
        );
      })}
    </div>
  );
}
