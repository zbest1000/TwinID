import * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * Accessible toggle. The <button> itself is a 44×44 hit target (WCAG 2.5.5); the
 * pill is purely visual (aria-hidden). `role="switch"` + `aria-checked` give screen
 * readers the on/off state. Pass `aria-label` for the control's name.
 * On/off is not colour-only: the knob position changes and the "on" track shows a tick.
 */
export function Switch({
  checked,
  onCheckedChange,
  disabled,
  className,
  ...props
}: {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  disabled?: boolean;
  className?: string;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'onClick' | 'type'>) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-md disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <span
        aria-hidden
        className={cn(
          'relative inline-flex h-5 w-9 items-center rounded-full border transition-colors duration-150 ease-out',
          checked ? 'border-primary bg-primary' : 'border-control bg-surface-3',
        )}
      >
        <span
          className={cn(
            'inline-block h-3.5 w-3.5 rounded-full transition-transform duration-150 ease-out',
            checked ? 'translate-x-[18px] bg-primary-foreground' : 'translate-x-[2px] bg-muted-foreground',
          )}
        />
      </span>
    </button>
  );
}
