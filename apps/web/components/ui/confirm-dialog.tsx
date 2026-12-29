'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';
import { useDialog } from '../../lib/use-dialog';
import { Button } from './button';
import { Portal } from './drawer';

/**
 * Confirmation for consequential actions (send a removal request, delete data,
 * revoke consent, cancel a plan…). It always answers four questions before the user
 * commits: WHAT is affected, what it DOES, whether it can be UNDONE, and what
 * happens NEXT. All four props are required so no dialog ships without them.
 *
 * `onConfirm` may be async: the confirm button shows a spinner, the dialog stays
 * open on a thrown error and shows its message, and closes on success.
 */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  item,
  consequence,
  reversibility,
  next,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'default',
  children,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  /** A question or plain statement: "Send a removal request to Spokeo?" */
  title: string;
  /** The thing being acted on (name, URL, count). */
  item: React.ReactNode;
  /** What this does, in one or two plain sentences. */
  consequence: React.ReactNode;
  /** Can it be undone, and how. `reversible` picks the wording of the row label. */
  reversibility: { reversible: boolean; text: React.ReactNode };
  /** What happens after confirming (what we do, when they will hear back). */
  next: React.ReactNode;
  /** A verb phrase naming the action: "Send request", "Delete 3 files". Never "OK". */
  confirmLabel: string;
  cancelLabel?: string;
  /** `destructive` only for irreversible data loss. */
  tone?: 'default' | 'destructive';
  /** Extra content under the summary (e.g. a checkbox or a typed confirmation). */
  children?: React.ReactNode;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const close = React.useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);
  const ref = useDialog<HTMLDivElement>(open, close);
  const id = React.useId();

  React.useEffect(() => {
    if (open) {
      setError(null);
      setBusy(false);
    }
  }, [open]);

  if (!open) return null;

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      setBusy(false);
      onClose();
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error && e.message ? e.message : 'That did not go through. Nothing was changed. Try again.');
    }
  }

  const rows: Array<[string, React.ReactNode]> = [
    ['What', item],
    ['What this does', consequence],
    [reversibility.reversible ? 'Can be undone' : 'Cannot be undone', reversibility.text],
    ['What happens next', next],
  ];

  return (
    <Portal>
      <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-4">
        <div className="absolute inset-0 animate-fade-in bg-overlay/60" onClick={close} aria-hidden />
        <div
          ref={ref}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-body`}
          tabIndex={-1}
          className={cn(
            'relative flex max-h-[92dvh] w-full flex-col border border-border bg-surface-2 shadow-overlay outline-none',
            'animate-slide-in-up rounded-t-xl sm:max-w-[460px] sm:animate-pop-in sm:rounded-xl',
          )}
        >
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 pt-5">
            <h2 id={`${id}-title`} className="text-base font-semibold text-foreground">
              {title}
            </h2>
            <dl id={`${id}-body`} className="mt-4 grid gap-3">
              {rows.map(([k, v]) => (
                <div key={k} className="grid gap-0.5 sm:grid-cols-[132px_minmax(0,1fr)] sm:gap-3">
                  <dt className="text-13 text-subtle-foreground">{k}</dt>
                  <dd className="text-13 text-foreground [overflow-wrap:anywhere]">{v}</dd>
                </div>
              ))}
            </dl>
            {children && <div className="mt-4">{children}</div>}
            {error && (
              <p role="alert" className="mt-4 flex items-start gap-2 text-13 text-critical">
                <span aria-hidden className="text-[10px] leading-5">◆</span>
                {error}
              </p>
            )}
          </div>
          <div className="flex flex-col-reverse gap-2 border-t border-border px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:flex-row sm:justify-end">
            {/* Cancel takes initial focus: the safe choice is the default. */}
            <Button variant="outline" onClick={close} disabled={busy} data-autofocus>
              {cancelLabel}
            </Button>
            <Button variant={tone === 'destructive' ? 'destructive' : 'primary'} onClick={confirm} loading={busy}>
              {confirmLabel}
            </Button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
