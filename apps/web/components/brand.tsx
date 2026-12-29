import Link from 'next/link';
import { cn } from '../lib/utils';

/** The twin mark: two overlapping rings in the accent. */
export function BrandMark({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden
      className={cn('shrink-0 text-primary', className)}
    >
      <circle cx="9" cy="12" r="5.5" />
      <circle cx="15" cy="12" r="5.5" />
    </svg>
  );
}

/** TwinID wordmark. */
export function Brand({ className, href = '/' }: { className?: string; href?: string }) {
  return (
    <Link
      href={href}
      className={cn('inline-flex items-center gap-2 text-sm font-semibold tracking-[-0.01em]', className)}
    >
      <BrandMark />
      TwinID
    </Link>
  );
}
