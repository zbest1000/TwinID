import * as React from 'react';
import { cn } from '../../../../lib/utils';

/** A settings row: label + one-line description on the left, state/actions on the right. */
export function SettingRow({
  title,
  description,
  status,
  actions,
  children,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  status?: React.ReactNode;
  actions?: React.ReactNode;
  /** Expanded content under the row (setup steps, lists). */
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('px-4 py-3.5', className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-sm font-medium text-foreground">{title}</h3>
            {status}
          </div>
          {description && <p className="mt-0.5 text-13 text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

/** On/off in words with a glyph — never colour alone. */
export function OnOff({ on, onLabel = 'On', offLabel = 'Off' }: { on: boolean; onLabel?: string; offLabel?: string }) {
  return on ? (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-resolved">
      <span aria-hidden>✓</span>
      {onLabel}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <span aria-hidden className="inline-block h-2 w-2 rounded-full border border-current" />
      {offLabel}
    </span>
  );
}

export function SectionHeading({ id, title, description }: { id: string; title: string; description?: string }) {
  return (
    <div className="mb-2.5">
      <h2 id={id} className="text-base font-semibold text-foreground">
        {title}
      </h2>
      {description && <p className="mt-0.5 text-13 text-muted-foreground">{description}</p>}
    </div>
  );
}
