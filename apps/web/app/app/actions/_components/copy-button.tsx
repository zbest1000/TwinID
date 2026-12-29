'use client';

import * as React from 'react';
import { Button } from '../../../../components/ui/button';
import { useToast } from '../../../../components/ui/toast';
import { cn } from '../../../../lib/utils';

/** Copies text; confirms inline ("Copied") and with a toast. Falls back to an error toast. */
export function CopyButton({
  text,
  label,
  what,
  compact,
  className,
}: {
  text: string;
  /** Visible label (default "Copy"). */
  label?: string;
  /** What is copied, for the accessible name and the toast: "full hash", "request". */
  what: string;
  /** Icon-sized button for inline hash rows. */
  compact?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = React.useState(false);
  const { toast } = useToast();
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      toast({ tone: 'success', title: `Copied ${what}`, duration: 2500 });
    } catch {
      toast({ tone: 'error', title: 'Could not copy', description: 'Select the text and copy it manually.' });
    }
  }
  if (compact) {
    return (
      <button
        type="button"
        onClick={copy}
        aria-label={`Copy ${what}`}
        className={cn(
          'hit-44 inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-xs text-muted-foreground hover:bg-surface-3 hover:text-foreground',
          className,
        )}
      >
        <svg aria-hidden width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          {copied ? (
            <path d="M3 8.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" />
          ) : (
            <>
              <rect x="5" y="5" width="8.5" height="8.5" rx="1.5" />
              <path d="M10.5 5V3.5A1.5 1.5 0 009 2H3.5A1.5 1.5 0 002 3.5V9a1.5 1.5 0 001.5 1.5H5" />
            </>
          )}
        </svg>
        <span aria-live="polite">{copied ? 'Copied' : ''}</span>
      </button>
    );
  }
  return (
    <Button size="sm" variant="outline" onClick={copy} aria-label={label ? undefined : `Copy ${what}`} className={className}>
      {copied ? 'Copied' : (label ?? 'Copy')}
    </Button>
  );
}
