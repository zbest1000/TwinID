'use client';

import { Button } from './ui/button';
import { Card, CardContent } from './ui/card';

/**
 * Shown while a background lookup runs. It makes the key promise explicit — the scan
 * continues server-side if you navigate away — and offers the only thing that stops it.
 */
export function LookupRunning({ label, onCancel }: { label: string; onCancel: () => void }) {
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center gap-3 px-4 py-4">
        <span className="relative flex h-3 w-3 shrink-0">
          <span className="bg-primary/60 absolute inline-flex h-full w-full animate-ping rounded-full" />
          <span className="bg-primary relative inline-flex h-3 w-3 rounded-full" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{label}</p>
          <p className="text-muted-foreground text-xs">
            This keeps running even if you leave the page — come back any time. Only Cancel stops it.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </CardContent>
    </Card>
  );
}
