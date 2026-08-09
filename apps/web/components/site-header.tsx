'use client';

import * as React from 'react';
import Link from 'next/link';
import { Brand } from './brand';
import { buttonClasses } from './ui/button';
import { cn } from '../lib/utils';

/**
 * Sticky site header that rides over the dark hero. While the `#twin-hero` stage
 * is in view it's transparent with light-on-dark text; once scrolled past it
 * flips to the solid light bar used on the rest of the (near-white) page.
 */
export function SiteHeader() {
  const [overHero, setOverHero] = React.useState(true);

  React.useEffect(() => {
    const hero = document.getElementById('twin-hero');
    let raf = 0;

    const measure = () => {
      raf = 0;
      if (!hero) {
        setOverHero(false);
        return;
      }
      // Still "over" the hero until its bottom passes under the header band.
      setOverHero(hero.getBoundingClientRect().bottom > 96);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-50 transition-colors duration-300',
        overHero ? 'border-b border-transparent bg-transparent' : 'border-b border-border bg-card/80 backdrop-blur',
      )}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-3">
        <Brand className={cn('transition-colors', overHero && 'text-white')} />
        <nav className="flex items-center gap-2">
          <Link
            href="/login"
            className={
              overHero
                ? 'inline-flex h-8 items-center rounded-md px-3 text-[13px] font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white'
                : buttonClasses('ghost', 'sm')
            }
          >
            Sign in
          </Link>
          <Link href="/register" className={buttonClasses('primary', 'sm')}>
            Get started
          </Link>
        </nav>
      </div>
    </header>
  );
}
