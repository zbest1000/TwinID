'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../lib/api';
import { Button, Skeleton } from '../../../components/ui';
import { cn } from '../../../lib/utils';

export interface Resource<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => Promise<void>;
}

/**
 * One request per tile, failing on its own: a failed request leaves `data` as the last
 * good value (or null) and sets `error` — never a fake zero.
 */
export function useResource<T>(fetcher: () => Promise<T>, enabled = true, fallbackMessage = 'This did not load.'): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const ref = useRef(fetcher);
  ref.current = fetcher;

  const reload = useCallback(async () => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    try {
      const v = await ref.current();
      setData(v);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : fallbackMessage);
    } finally {
      setLoading(false);
    }
  }, [enabled, fallbackMessage]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reload };
}

/** Compact in-tile error with a retry. Keeps the tile's shape so the bento does not jump. */
export function TileError({ message, onRetry, className }: { message: string; onRetry: () => void; className?: string }) {
  return (
    <div role="alert" className={cn('flex flex-col items-start gap-2 py-2', className)}>
      <p className="flex items-start gap-2 text-13 text-muted-foreground">
        <svg aria-hidden width="14" height="14" viewBox="0 0 16 16" className="mt-0.5 shrink-0 text-critical">
          <path d="M8 1.2L14.8 8 8 14.8 1.2 8z" fill="currentColor" />
        </svg>
        <span>
          <span className="sr-only">Error: </span>
          {message}
        </span>
      </p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

export function RowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-busy="true" className="space-y-3 py-1">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 w-14" />
        </div>
      ))}
    </div>
  );
}
