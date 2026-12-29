import * as React from 'react';
import { StatusPill } from '../../components/ui/status-pill';
import { cn } from '../../lib/utils';

/**
 * Before/after evidence illustration for "Proof, not promises". Two page captures
 * of the same (fictional) listing, each timestamped and hashed, as the product's
 * evidence trail shows them. Static.
 */

function Capture({
  when,
  hash,
  url,
  children,
  label,
}: {
  when: string;
  hash: string;
  url: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <figure className="min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-surface-1">
      <div className="flex items-center gap-2 border-b border-border bg-surface-2 px-3 py-2">
        <span className="flex gap-1" aria-hidden>
          <span className="h-1.5 w-1.5 rounded-full bg-control/50" />
          <span className="h-1.5 w-1.5 rounded-full bg-control/50" />
          <span className="h-1.5 w-1.5 rounded-full bg-control/50" />
        </span>
        <span className="min-w-0 truncate font-mono text-[11px] text-subtle-foreground">{url}</span>
      </div>
      <div className="h-[168px] px-3.5 py-3">{children}</div>
      <figcaption className="border-t border-border px-3.5 py-2.5">
        <p className="text-xs font-medium text-foreground">{label}</p>
        <p className="mt-0.5 font-mono text-[11px] leading-4 text-subtle-foreground">
          {when}
          <br />
          sha256 {hash}
        </p>
      </figcaption>
    </figure>
  );
}

function Line({ w, className }: { w: string; className?: string }) {
  return <span aria-hidden className={cn('block h-2 rounded-sm bg-surface-3', className)} style={{ width: w }} />;
}

function Match({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-sm bg-high-soft px-1.5 py-px font-mono text-[11px] text-high ring-1 ring-inset ring-high/40">
      {children}
    </span>
  );
}

export function EvidenceIllustration({ className }: { className?: string }) {
  return (
    <div className={cn('rounded-xl border border-border bg-background p-3 sm:p-4', className)}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="text-13 font-medium text-foreground">Evidence trail · people-search listing</p>
        <StatusPill status="verified_gone" variant="soft" />
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <Capture
          label="Before: your details on the page"
          when="2026-11-04 09:12 UTC"
          hash="9f2c…41ab"
          url="people-search.example/p/dana-r"
        >
          <div className="space-y-2.5">
            <Line w="45%" className="h-2.5 bg-control/40" />
            <div className="flex flex-wrap gap-1.5">
              <Match>Dana R•••••</Match>
              <Match>Portland, OR</Match>
            </div>
            <Match>(503) •••-••12</Match>
            <Line w="80%" />
            <Line w="64%" />
            <Line w="72%" />
            <div className="flex items-center gap-1.5 pt-0.5 text-[11px] text-high">
              <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden>
                <path d="M6 1.2 11.4 10.6H.6z" fill="currentColor" />
              </svg>
              3 details match your profile
            </div>
          </div>
        </Capture>

        <div className="flex items-center justify-center text-subtle-foreground" aria-hidden>
          <svg width="20" height="20" viewBox="0 0 20 20" className="rotate-90 sm:rotate-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 10h12M11 5l5 5-5 5" />
          </svg>
        </div>

        <Capture
          label="After: we fetched it again ourselves"
          when="2026-11-21 08:03 UTC"
          hash="03de…7c10"
          url="people-search.example/p/dana-r"
        >
          <div className="space-y-2.5">
            <Line w="45%" className="h-2.5 bg-control/40" />
            <p className="pt-1 text-13 font-medium text-foreground">No matching record</p>
            <Line w="70%" />
            <Line w="52%" />
            <Line w="60%" />
            <div className="flex items-center gap-1.5 pt-2 text-[11px] text-resolved">
              <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden>
                <path d="M1.6 6.4 4.6 9.4 10.4 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              None of your details found
            </div>
          </div>
        </Capture>
      </div>
    </div>
  );
}
