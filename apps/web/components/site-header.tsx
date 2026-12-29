import Link from 'next/link';
import { Brand } from './brand';
import { buttonClasses } from './ui/button';
import { ThemeToggle } from './ui/theme-toggle';

const NAV: Array<[string, string]> = [
  ['How it works', '#how-it-works'],
  ['Proof', '#proof'],
  ['Principles', '#principles'],
  ['Pricing', '#pricing'],
];

/** Public site header: wordmark, section links, theme, Sign in and the one primary CTA. */
export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-8">
          <Brand />
          <nav aria-label="Sections" className="hidden md:block">
            <ul className="flex items-center gap-1">
              {NAV.map(([label, href]) => (
                <li key={href}>
                  <a
                    href={href}
                    className="inline-flex h-8 items-center rounded-md px-2.5 text-13 text-muted-foreground transition-colors duration-150 hover:text-foreground"
                  >
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle className="hidden sm:inline-flex" />
          <Link href="/login" className={buttonClasses('ghost', 'md')}>
            Sign in
          </Link>
          <Link href="/register" className={buttonClasses('primary', 'md')}>
            Get started
          </Link>
        </div>
      </div>
    </header>
  );
}
