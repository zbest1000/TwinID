import * as React from 'react';
import { cn } from '../../lib/utils';
import { controlClasses } from './input';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea ref={ref} className={cn('flex min-h-[5rem] py-2', controlClasses, className)} {...props} />
  ),
);
Textarea.displayName = 'Textarea';
