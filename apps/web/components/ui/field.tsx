import * as React from 'react';
import { Input } from './input';
import { cn } from '../../lib/utils';

interface FieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  id: string;
  error?: string;
  hint?: string;
}

/** Labeled input with accessible error wiring (aria-invalid + aria-describedby). */
export const Field = React.forwardRef<HTMLInputElement, FieldProps>(
  ({ label, id, error, hint, className, ...props }, ref) => {
    const describedBy = [error ? `${id}-error` : null, hint ? `${id}-hint` : null]
      .filter(Boolean)
      .join(' ');
    return (
      <div className={cn('space-y-1.5', className)}>
        <label htmlFor={id} className="block text-13 font-medium text-foreground">
          {label}
        </label>
        <Input
          id={id}
          ref={ref}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          {...props}
        />
        {hint && !error && (
          <p id={`${id}-hint`} className="text-xs text-subtle-foreground">
            {hint}
          </p>
        )}
        {error && (
          <p id={`${id}-error`} className="flex items-start gap-1.5 text-xs font-medium text-critical">
            <span aria-hidden className="text-[9px] leading-4">◆</span>
            {error}
          </p>
        )}
      </div>
    );
  },
);
Field.displayName = 'Field';

/** Label + hint/error wrapper for controls that are not a plain <Input> (Select, Textarea…). */
export function FieldGroup({
  label,
  htmlFor,
  hint,
  error,
  className,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  error?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={htmlFor} className="block text-13 font-medium text-foreground">
        {label}
      </label>
      {children}
      {hint && !error && <p className="text-xs text-subtle-foreground">{hint}</p>}
      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-xs font-medium text-critical">
          <span aria-hidden className="text-[9px] leading-4">◆</span>
          {error}
        </p>
      )}
    </div>
  );
}
