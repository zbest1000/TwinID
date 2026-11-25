'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';
import { CloseIcon } from './drawer';

type ToastTone = 'success' | 'error' | 'info';

export interface ToastOptions {
  /** What happened, past tense and specific: "Removal request sent to Spokeo". */
  title: string;
  description?: string;
  tone?: ToastTone;
  /** One optional follow-up, usually Undo or View. */
  action?: { label: string; onClick: () => void };
  /** ms before auto-dismiss. Default 5000 (errors 8000). 0 = stays until dismissed. */
  duration?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
}

interface ToastApi {
  toast: (opts: ToastOptions) => number;
  dismiss: (id: number) => void;
}

const Ctx = React.createContext<ToastApi | null>(null);
const NOOP: ToastApi = { toast: () => 0, dismiss: () => {} };

const GLYPH: Record<ToastTone, { node: React.ReactNode; color: string; word: string }> = {
  success: {
    color: 'text-resolved',
    word: 'Done',
    node: <path d="M2.6 8.4l3.4 3.4 7.4-7.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />,
  },
  error: { color: 'text-critical', word: 'Problem', node: <path d="M8 1.2L14.8 8 8 14.8 1.2 8z" fill="currentColor" /> },
  info: {
    color: 'text-muted-foreground',
    word: 'Note',
    node: (
      <>
        <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 7.2v3.6M8 4.9v.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </>
    ),
  },
};

/**
 * Action feedback. Mounted once in app/layout.tsx. Use for the RESULT of something
 * the user just did (saved, sent, failed). Not for validation errors (inline) and
 * not for anything they must read to continue (Alert / ConfirmDialog).
 *
 *   const { toast } = useToast();
 *   toast({ title: 'Marked as not you', tone: 'success', action: { label: 'Undo', onClick: undo } });
 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = React.useState<ToastItem[]>([]);
  const nextId = React.useRef(1);
  const timers = React.useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = React.useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
    setItems((list) => list.filter((x) => x.id !== id));
  }, []);

  const toast = React.useCallback(
    (opts: ToastOptions) => {
      const id = nextId.current++;
      setItems((list) => [...list.slice(-3), { ...opts, id }]);
      const duration = opts.duration ?? (opts.tone === 'error' ? 8000 : 5000);
      if (duration > 0) timers.current.set(id, setTimeout(() => dismiss(id), duration));
      return id;
    },
    [dismiss],
  );

  React.useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => clearTimeout(t));
  }, []);

  const api = React.useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <Ctx.Provider value={api}>
      {children}
      <div
        aria-label="Notifications"
        role="region"
        // The region is always mounted so screen readers pick up toasts added later.
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-[70] flex flex-col items-center gap-2 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-end"
      >
        {items.map((t) => {
          const tone = t.tone ?? 'info';
          const g = GLYPH[tone];
          return (
            <div
              key={t.id}
              role={tone === 'error' ? 'alert' : undefined}
              className="pointer-events-auto flex w-full max-w-sm animate-toast-in items-start gap-3 rounded-lg border border-border bg-surface-3 px-3.5 py-3 shadow-overlay"
            >
              <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" className={cn('mt-0.5 shrink-0', g.color)}>
                {g.node}
              </svg>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">
                  <span className="sr-only">{g.word}: </span>
                  {t.title}
                </p>
                {t.description && <p className="mt-0.5 text-13 text-muted-foreground">{t.description}</p>}
                {t.action && (
                  <button
                    type="button"
                    onClick={() => {
                      t.action!.onClick();
                      dismiss(t.id);
                    }}
                    className="hit-44 mt-1.5 text-13 font-medium text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current"
                  >
                    {t.action.label}
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss"
                className="hit-44 -mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              >
                <CloseIcon />
              </button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}

export function useToast(): ToastApi {
  return React.useContext(Ctx) ?? NOOP;
}
