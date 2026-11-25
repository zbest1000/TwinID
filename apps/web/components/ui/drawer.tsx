'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/utils';
import { useDialog } from '../../lib/use-dialog';

export function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
      <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
    </svg>
  );
}

const noopSubscribe = () => () => {};

/**
 * Renders children into <body> (dialogs must escape overflow/stacking).
 * On the client it portals in the SAME render (no mount-then-render pass), so a
 * dialog's ref is attached by the time useDialog's effect runs and focus moves in.
 * During SSR / hydration it renders nothing.
 */
export function Portal({ children }: { children: React.ReactNode }) {
  const isClient = React.useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  return isClient ? createPortal(children, document.body) : null;
}

/**
 * Detail panel. Right-side panel from `sm` up; a bottom sheet (up to full height) on
 * phones. Modal: focus is trapped, Escape and the scrim close it, focus returns to the
 * element that opened it. Use for "look closer without losing my place" (finding
 * detail, evidence trail). For decisions with consequences use <ConfirmDialog>.
 */
export function Drawer({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  className,
}: {
  open: boolean;
  onClose: () => void;
  /** Visible heading; also names the dialog. */
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  /** Sticky action row at the bottom (primary action first). */
  footer?: React.ReactNode;
  size?: 'md' | 'lg';
  className?: string;
}) {
  const ref = useDialog<HTMLDivElement>(open, onClose);
  const id = React.useId();
  if (!open) return null;
  return (
    <Portal>
      <div className="fixed inset-0 z-50">
        <div className="absolute inset-0 animate-fade-in bg-overlay/60" onClick={onClose} aria-hidden />
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          aria-describedby={description ? `${id}-desc` : undefined}
          tabIndex={-1}
          className={cn(
            'absolute flex flex-col bg-surface-2 shadow-overlay outline-none',
            // phone: bottom sheet
            'inset-x-0 bottom-0 max-h-[92dvh] animate-slide-in-up rounded-t-xl border-t border-border',
            // sm+: right panel
            'sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-full sm:animate-slide-in-right sm:rounded-none sm:border-l sm:border-t-0',
            size === 'lg' ? 'sm:max-w-[560px]' : 'sm:max-w-[420px]',
            className,
          )}
        >
          <div className="flex items-start gap-3 border-b border-border px-4 py-3">
            <div className="min-w-0 flex-1">
              <h2 id={`${id}-title`} className="text-base font-semibold text-foreground">
                {title}
              </h2>
              {description && (
                <p id={`${id}-desc`} className="mt-0.5 text-13 text-muted-foreground">
                  {description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="hit-44 -mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-3 hover:text-foreground"
            >
              <CloseIcon />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">{children}</div>
          {footer && (
            <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              {footer}
            </div>
          )}
        </div>
      </div>
    </Portal>
  );
}
