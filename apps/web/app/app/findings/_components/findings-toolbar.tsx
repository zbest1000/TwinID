'use client';

import * as React from 'react';
import { Input, Segmented, Select } from '../../../../components/ui';
import { CONFIDENCE_BANDS } from '../../../../lib/severity';
import { cn } from '../../../../lib/utils';
import { SOURCE_TYPES, type Filters, type OwnershipTab } from './format';

export type OwnershipCounts = Partial<Record<OwnershipTab, number | null>>;

const TABS: Array<{ value: OwnershipTab; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'unreviewed', label: 'Needs your call' },
  { value: 'mine', label: 'Yours' },
  { value: 'not_mine', label: 'Not you' },
];

export function OwnershipTabs({
  value,
  counts,
  onChange,
  className,
}: {
  value: OwnershipTab;
  counts: OwnershipCounts;
  onChange: (v: OwnershipTab) => void;
  className?: string;
}) {
  return (
    <Segmented
      label="Show findings"
      variant="pills"
      value={value}
      onChange={onChange}
      className={className}
      items={TABS.map((t) => ({
        value: t.value,
        label: t.label,
        // A failed count shows nothing rather than a misleading zero.
        count: typeof counts[t.value] === 'number' ? (counts[t.value] as number) : undefined,
      }))}
    />
  );
}

/**
 * Search + filter selects. Every control is labelled (visually hidden labels; the
 * first option names the filter). Changes are applied immediately; search is
 * debounced by the parent.
 */
export function FilterBar({
  filters,
  search,
  onSearch,
  onChange,
  onClear,
  searchRef,
}: {
  filters: Filters;
  search: string;
  onSearch: (v: string) => void;
  onChange: (patch: Partial<Filters>) => void;
  onClear: (() => void) | null;
  searchRef: React.RefObject<HTMLInputElement | null>;
}) {
  const id = React.useId();
  return (
    <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
      <div className="relative col-span-2 sm:min-w-[14rem] sm:flex-1 lg:max-w-[20rem]">
        <label htmlFor={`${id}-q`} className="sr-only">
          Search findings
        </label>
        <svg
          aria-hidden
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle-foreground"
        >
          <circle cx="11" cy="11" r="6.5" />
          <path d="M20 20l-4-4" strokeLinecap="round" />
        </svg>
        <Input
          ref={searchRef}
          id={`${id}-q`}
          type="search"
          placeholder="Search titles, sources, URLs"
          autoComplete="off"
          spellCheck={false}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          className="pl-8"
        />
      </div>
      <FilterSelect id={`${id}-src`} label="Source" value={filters.sourceType} onChange={(v) => onChange({ sourceType: v })}>
        <option value="">All sources</option>
        {SOURCE_TYPES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </FilterSelect>
      <FilterSelect
        id={`${id}-risk`}
        label="Risk"
        value={filters.riskBand}
        onChange={(v) => onChange({ riskBand: v as Filters['riskBand'] })}
      >
        <option value="">Any risk</option>
        <option value="high">High risk</option>
        <option value="moderate">Medium risk</option>
        <option value="low">Low risk</option>
      </FilterSelect>
      <FilterSelect
        id={`${id}-conf`}
        label="Match confidence"
        value={filters.band}
        onChange={(v) => onChange({ band: v as Filters['band'] })}
      >
        <option value="">Any match</option>
        {CONFIDENCE_BANDS.slice()
          .sort((a, b) => b.min - a.min)
          .map((b) => (
            <option key={b.band} value={b.band}>
              {b.label}
            </option>
          ))}
      </FilterSelect>
      <FilterSelect
        id={`${id}-sort`}
        label="Sort by"
        value={filters.sort}
        onChange={(v) => onChange({ sort: v as Filters['sort'] })}
      >
        <option value="risk">Highest risk first</option>
        <option value="confidence">Best match first</option>
        <option value="newest">Newest first</option>
        <option value="oldest">Oldest first</option>
      </FilterSelect>
      {onClear && (
        <button
          type="button"
          onClick={onClear}
          className="hit-44 col-span-2 justify-self-start px-1 text-13 text-muted-foreground underline decoration-transparent underline-offset-[3px] hover:text-foreground hover:decoration-current sm:col-span-1"
        >
          Clear filters
        </button>
      )}
    </div>
  );
}

function FilterSelect({
  id,
  label,
  value,
  onChange,
  children,
  className,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="w-full sm:w-auto">
        {children}
      </Select>
    </div>
  );
}
