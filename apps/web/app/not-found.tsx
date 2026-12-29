import type { Metadata } from 'next';
import Link from 'next/link';
import { buttonClasses } from '../components/ui/button';
import { PublicFooter, PublicHeader } from '../components/legal-page';

export const metadata: Metadata = {
  title: 'Page not found — TwinID',
};

/** Calm 404: say what happened, offer the two places people usually want. */
export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <PublicHeader />
      <main id="main" className="flex flex-1 items-center">
        <div className="mx-auto w-full max-w-xl px-4 py-20 sm:px-6">
          <p className="font-mono text-xs text-subtle-foreground">404</p>
          <h1 className="mt-2 text-[28px] font-semibold leading-[34px] tracking-[-0.02em] text-foreground">
            We could not find that page
          </h1>
          <p className="mt-3 text-base leading-7 text-muted-foreground">
            The link may be old or mistyped. Nothing about your account has changed.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/" className={buttonClasses('primary', 'lg')}>
              Go to the home page
            </Link>
            <Link href="/login" className={buttonClasses('outline', 'lg')}>
              Sign in
            </Link>
          </div>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
