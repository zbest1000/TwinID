import * as React from 'react';
import { cn } from '../../lib/utils';

/*
 * Mirrors the API's password policy (apps/api/src/modules/auth/auth.schemas.ts):
 * 12 to 200 characters. Shown before submit so nobody learns the rule from an error.
 */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 200;

export function passwordProblem(pw: string): string | null {
  if (!pw) return 'Choose a password.';
  if (pw.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters (${pw.length} so far).`;
  if (pw.length > PASSWORD_MAX) return `Use ${PASSWORD_MAX} characters or fewer.`;
  return null;
}

export function PasswordRequirements({ id, password }: { id: string; password: string }) {
  const long = password.length >= PASSWORD_MIN && password.length <= PASSWORD_MAX;
  return (
    <div id={id} className="rounded-md border border-border bg-surface-1 px-3 py-2.5 text-xs">
      <ul className="space-y-1">
        <li className={cn('flex items-center gap-2', long ? 'text-resolved' : 'text-muted-foreground')}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="shrink-0">
            {long ? (
              <path d="M1.6 6.4 4.6 9.4 10.4 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            ) : (
              <circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" strokeWidth="1.4" />
            )}
          </svg>
          <span>
            At least {PASSWORD_MIN} characters
            <span className="sr-only">{long ? ': met' : ': not met yet'}</span>
          </span>
          <span className="ml-auto font-mono tabular-nums text-subtle-foreground" aria-hidden>
            {password.length}/{PASSWORD_MIN}
          </span>
        </li>
        <li className="flex items-center gap-2 text-muted-foreground">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="shrink-0">
            <path d="M2.5 6h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          A short phrase is easier to remember than symbols. Avoid one you use elsewhere.
        </li>
      </ul>
    </div>
  );
}
