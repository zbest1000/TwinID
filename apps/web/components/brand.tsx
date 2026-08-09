import Link from 'next/link';
import { cn } from '../lib/utils';

/** TwinID wordmark with a simple "linked nodes" glyph — evokes an identity graph. */
export function Brand({ className, href = '/' }: { className?: string; href?: string }) {
  return (
    <Link href={href} className={cn('inline-flex items-center gap-2 font-semibold', className)}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
        <circle cx="6" cy="12" r="3" className="fill-primary" />
        <circle cx="18" cy="6" r="2.5" className="fill-secondary" />
        <circle cx="18" cy="18" r="2.5" className="fill-secondary" />
        <path d="M8.5 10.5 16 7M8.5 13.5 16 17" stroke="hsl(var(--border))" strokeWidth="1.5" />
      </svg>
      <span className="text-lg tracking-tight">
        Twin<span className="text-primary">ID</span>
      </span>
    </Link>
  );
}
