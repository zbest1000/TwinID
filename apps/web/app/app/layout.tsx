'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Brand } from '../../components/brand';
import { Alert } from '../../components/ui/alert';
import { Button } from '../../components/ui/button';
import { Kbd } from '../../components/ui/kbd';
import { CloseIcon } from '../../components/ui/drawer';
import { ThemeToggle } from '../../components/ui/theme-toggle';
import { useToast } from '../../components/ui/toast';
import { CommandPalette, type Command } from '../../components/shell/command-palette';
import { NavIcon, isNavActive, navGroupsFor } from '../../components/shell/nav';
import { AuthProvider, useAuth } from '../../lib/auth-context';
import { ApiError, authApi, monitoringApi, type MonitoringRule } from '../../lib/api';
import { setThemePreference, useTheme } from '../../lib/theme';
import { useDialog } from '../../lib/use-dialog';
import { cn } from '../../lib/utils';
import { useFeatures } from '../../lib/features';

function useSignOut() {
  const router = useRouter();
  const { toast } = useToast();
  const [signingOut, setSigningOut] = useState(false);
  const signOut = useCallback(async () => {
    setSigningOut(true);
    try {
      await authApi.logout();
      router.push('/login');
    } catch (e) {
      // Don't pretend the session ended: the cookie is still live server-side.
      toast({
        tone: 'error',
        title: 'You are still signed in',
        description: e instanceof ApiError ? e.message : 'We could not sign you out. Check your connection and try again.',
      });
      setSigningOut(false);
    }
  }, [router, toast]);
  return { signOut, signingOut };
}

function SearchIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden className="shrink-0">
      <circle cx="11" cy="11" r="6" />
      <path d="M20 20l-4-4" />
    </svg>
  );
}

/** Account menu: a disclosure popover (email, quick links, theme, sign out). */
function AccountMenu({ placement }: { placement: 'top' | 'bottom' }) {
  const { user } = useAuth();
  const { signOut, signingOut } = useSignOut();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const initials = user.email.slice(0, 2).toUpperCase();
  const menuId = `account-menu-${placement}`;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const linkCls =
    'flex min-h-9 items-center rounded-md px-2.5 text-sm text-muted-foreground hover:bg-surface-3 hover:text-foreground max-lg:min-h-11';

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={btnRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Account menu for ${user.email}`}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'flex items-center gap-2 rounded-md text-left hover:bg-surface-2',
          placement === 'top' ? 'w-full px-2 py-1.5' : 'hit-44 p-0.5',
        )}
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-3 font-mono text-2xs font-medium text-foreground">
          {initials}
        </span>
        {placement === 'top' && (
          <>
            <span className="min-w-0 flex-1 truncate text-13 text-muted-foreground">{user.email}</span>
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-subtle-foreground">
              <path d="M3.5 7.5L6 10l2.5-2.5M3.5 4.5L6 2l2.5 2.5" />
            </svg>
          </>
        )}
      </button>
      {open && (
        <div
          id={menuId}
          className={cn(
            'absolute z-40 animate-pop-in rounded-lg border border-border bg-surface-2 p-1.5 shadow-overlay',
            placement === 'top' ? 'inset-x-0 bottom-full mb-1.5' : 'right-0 top-full mt-1.5 w-60',
          )}
        >
          <p className="truncate px-2.5 pb-1.5 pt-1 text-13 text-foreground">{user.email}</p>
          <Link href="/app/security" className={linkCls} onClick={() => setOpen(false)}>
            Security settings
          </Link>
          <Link href="/app/billing" className={linkCls} onClick={() => setOpen(false)}>
            Plan and billing
          </Link>
          <div className="my-1.5 flex items-center justify-between gap-2 border-y border-border px-2.5 py-2">
            <span className="text-13 text-muted-foreground">Theme</span>
            <ThemeToggle />
          </div>
          <button type="button" className={cn(linkCls, 'w-full')} onClick={signOut} disabled={signingOut} aria-busy={signingOut || undefined}>
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      )}
    </div>
  );
}

function SidebarNav({
  onNavigate,
  onOpenPalette,
  onClose,
  keyHint,
}: {
  onNavigate?: () => void;
  onOpenPalette: () => void;
  /** Mobile drawer only: renders a Close button next to the brand. */
  onClose?: () => void;
  keyHint: string;
}) {
  const { user } = useAuth();
  const pathname = usePathname();
  const groups = navGroupsFor(user.role);
  const { features, ready } = useFeatures();
  // "Soon" only once we know: a marker must never flash on for a capability that exists.
  const soon = (f?: 'phoneLookup' | 'accountLookup') => Boolean(f && ready && !features[f]);

  return (
    <div className="flex h-full flex-col gap-3 px-2.5 py-3.5">
      <div className="flex min-h-8 items-center justify-between gap-2 px-2">
        <Brand href="/app" />
        {/* As in the mockup: the ⌘K hint next to the brand opens search + commands. */}
        <button
          type="button"
          onClick={onOpenPalette}
          aria-label="Search and commands"
          title={`Search and commands (${keyHint})`}
          className={cn(
            'hit-44 ml-auto flex h-7 items-center gap-1.5 rounded-md px-1.5 text-subtle-foreground hover:bg-surface-2 hover:text-foreground',
            onClose && 'hidden',
          )}
        >
          <SearchIcon size={13} />
          <Kbd aria-hidden>{keyHint}</Kbd>
        </button>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="-mr-2 flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
          >
            <CloseIcon />
          </button>
        )}
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onOpenPalette}
          className="flex h-11 w-full items-center gap-2 rounded-md border border-border px-2.5 text-13 text-subtle-foreground hover:bg-surface-2 hover:text-foreground"
        >
          <SearchIcon size={14} />
          <span className="flex-1 text-left">Search or jump to…</span>
        </button>
      )}
      <nav aria-label="Main" className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        {groups.map((g, gi) => (
          <div key={g.label}>
            <p id={`nav-g-${gi}`} className="label-caps px-2 pb-1 pt-2.5">
              {g.label}
            </p>
            <ul aria-labelledby={`nav-g-${gi}`} className="space-y-0.5">
              {g.items.map((item) => {
                const active = isNavActive(pathname, item.href);
                const isSoon = soon(item.feature);
                const soonId = `nav-soon-${item.href.replace(/\W+/g, '-')}${onClose ? '-m' : ''}`;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      aria-describedby={isSoon ? soonId : undefined}
                      className={cn(
                        'flex h-[30px] items-center gap-2.5 whitespace-nowrap rounded-md px-2 text-sm transition-colors duration-150 ease-out max-lg:h-11',
                        active
                          ? 'bg-surface-2 font-medium text-foreground'
                          : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground',
                      )}
                    >
                      <span className={active ? 'text-primary' : undefined}>
                        <NavIcon name={item.icon} />
                      </span>
                      {item.label}
                      {isSoon && (
                        <>
                          <span aria-hidden className="ml-auto rounded-full border border-border px-1.5 text-2xs leading-4 text-subtle-foreground">
                            Soon
                          </span>
                          <span id={soonId} className="sr-only">
                            Coming soon
                          </span>
                        </>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <MonitoringStatus />
      <div className="border-t border-border pt-2">
        <AccountMenu placement="top" />
      </div>
    </div>
  );
}

const shortDate = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

/**
 * Sidebar footer: is weekly monitoring on, and when is the next automatic scan.
 * Reads GET /monitoring once per mount; renders nothing if it fails (unverified
 * users get a 403 there) — chrome must never show an error for a nice-to-have.
 */
function MonitoringStatus() {
  const [rule, setRule] = useState<MonitoringRule | null>(null);
  useEffect(() => {
    let alive = true;
    monitoringApi
      .rule()
      .then((r) => alive && setRule(r))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  if (!rule) return null;
  const next = rule.nextRunAt ? new Date(rule.nextRunAt) : null;
  const cadence = rule.frequency === 'daily' ? 'Daily' : rule.frequency === 'monthly' ? 'Monthly' : 'Weekly';
  return (
    <Link
      href="/app/alerts"
      className="block rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground transition-colors duration-150 ease-out hover:border-control"
    >
      <span className="flex items-center gap-1.5 text-13 font-medium text-foreground">
        <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', rule.enabled ? 'bg-resolved' : 'bg-subtle-foreground')} />
        {cadence} monitoring is {rule.enabled ? 'on' : 'off'}
      </span>
      {rule.enabled && next && !Number.isNaN(next.getTime()) ? (
        <span className="mt-0.5 block">
          Next automatic scan{' '}
          <time dateTime={rule.nextRunAt!} className="font-mono text-foreground">
            {shortDate.format(next)}
          </time>
        </span>
      ) : (
        <span className="mt-0.5 block">{rule.enabled ? 'The next scan is being scheduled.' : 'Turn it on to hear when something new appears.'}</span>
      )}
    </Link>
  );
}

const DEMO_DISMISS_KEY = 'twinid.demoBanner.dismissed';

/**
 * Demo mode: GET /features says results come from example data providers (dev/demo
 * deployments only — production refuses to start on them). Dismissible per session.
 */
function DemoBanner() {
  const { features, ready } = useFeatures();
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    try {
      setDismissed(window.sessionStorage.getItem(DEMO_DISMISS_KEY) === '1');
    } catch {
      setDismissed(false);
    }
  }, []);
  if (!ready || !features.demoData || dismissed) return null;
  return (
    <div role="note" className="mb-5 flex items-center justify-between gap-3 rounded-md border border-border bg-surface-2 px-3 py-1.5 text-13 text-muted-foreground">
      <p className="min-w-0">
        <span className="font-medium text-foreground">Demo mode:</span> results are examples, not real searches.
      </p>
      <button
        type="button"
        aria-label="Dismiss demo mode notice"
        onClick={() => {
          setDismissed(true);
          try {
            window.sessionStorage.setItem(DEMO_DISMISS_KEY, '1');
          } catch {
            /* storage blocked: hidden for this page view only */
          }
        }}
        className="hit-44 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-subtle-foreground hover:bg-surface-3 hover:text-foreground"
      >
        <CloseIcon />
      </button>
    </div>
  );
}

/** Unverified-email banner with a real resend action and honest feedback. */
function VerifyEmailBanner() {
  const { user, refresh } = useAuth();
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  async function resend() {
    setState('sending');
    setMessage(null);
    try {
      await authApi.resendVerification();
      setState('sent');
    } catch (e) {
      setState('failed');
      setMessage(
        e instanceof ApiError && e.code !== 'not_found' && e.code !== 'request_failed'
          ? e.message
          : 'We could not send the email just now. Try again in a minute.',
      );
    }
  }

  return (
    <Alert
      tone="warning"
      label="Action needed"
      title="Confirm your email to start scanning"
      className="mb-5"
      action={
        <>
          <Button variant="outline" size="sm" onClick={resend} loading={state === 'sending'}>
            {state === 'sent' ? 'Send again' : 'Resend email'}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void refresh()}>
            I have confirmed
          </Button>
        </>
      }
    >
      We sent a link to <span className="font-medium text-foreground">{user.email}</span>. You can fill in your
      profile now; scans start once the address is confirmed.
      <span aria-live="polite" className="block">
        {state === 'sent' && 'Sent. It can take a minute to arrive; check spam too.'}
        {state === 'failed' && message}
      </span>
    </Alert>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const { preference } = useTheme();
  const { signOut } = useSignOut();
  const { features, ready: featuresReady } = useFeatures();
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [keyHint, setKeyHint] = useState('⌘K');
  const closeDrawer = useCallback(() => setDrawer(false), []);
  const drawerRef = useDialog<HTMLDivElement>(drawer, closeDrawer);

  // ⌘K / Ctrl+K toggles the command palette from anywhere in the app.
  useEffect(() => {
    if (!/Mac|iPhone|iPad/i.test(navigator.platform ?? '')) setKeyHint('Ctrl K');
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setDrawer(false);
        setPalette((v) => !v);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Navigating closes the mobile drawer.
  useEffect(() => {
    setDrawer(false);
  }, [pathname]);

  const openPalette = useCallback(() => {
    setDrawer(false);
    setPalette(true);
  }, []);

  const commands = useMemo<Command[]>(() => {
    const nav: Command[] = navGroupsFor(user.role).flatMap((g) =>
      g.items.map((item) => ({
        id: `nav:${item.href}`,
        group: 'Go to',
        label: item.label,
        keywords: `${item.keywords ?? ''} ${g.label}`,
        icon: <NavIcon name={item.icon} />,
        hint: isNavActive(pathname, item.href)
          ? 'You are here'
          : item.feature && featuresReady && !features[item.feature]
            ? 'Coming soon'
            : undefined,
        run: () => router.push(item.href),
      })),
    );
    const themes = (['system', 'light', 'dark'] as const).map<Command>((t) => ({
      id: `theme:${t}`,
      group: 'Theme',
      label: t === 'system' ? 'Use system theme' : t === 'light' ? 'Switch to light theme' : 'Switch to dark theme',
      keywords: 'appearance mode colour color',
      hint: preference === t ? 'Current' : undefined,
      run: () => setThemePreference(t),
    }));
    return [
      ...nav,
      // The scan page owns starting, attaching to a running job and showing real progress.
      { id: 'act:scan', group: 'Actions', label: 'Run a scan', keywords: 'start discover check sources rescan', icon: <NavIcon name="footprint" />, run: () => router.push('/app/scan') },
      ...themes,
      { id: 'act:signout', group: 'Account', label: 'Sign out', keywords: 'log out logout', run: () => void signOut() },
    ];
  }, [user.role, pathname, preference, router, signOut, features, featuresReady]);

  const dynamicCommands = useCallback(
    (q: string): Command[] => [
      {
        id: 'search:findings',
        group: 'Search',
        label: `Search findings for “${q}”`,
        icon: <SearchIcon />,
        run: () => router.push(`/app/findings?q=${encodeURIComponent(q)}`),
      },
    ],
    [router],
  );

  return (
    <div className="min-h-screen bg-surface-1 lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[80] focus:rounded-md focus:bg-surface-3 focus:px-3 focus:py-2 focus:text-sm focus:text-foreground"
      >
        Skip to content
      </a>

      {/* Desktop sidebar — one step dimmer than the content surface. */}
      <aside className="sticky top-0 hidden h-screen border-r border-border bg-background lg:block">
        <SidebarNav onOpenPalette={openPalette} keyHint={keyHint} />
      </aside>

      <div className="flex min-h-screen min-w-0 flex-col">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-1 border-b border-border bg-background px-2 lg:hidden">
          <button
            type="button"
            aria-label="Open menu"
            aria-expanded={drawer}
            onClick={() => setDrawer(true)}
            className="flex h-11 w-11 items-center justify-center rounded-md text-foreground hover:bg-surface-2"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <Brand href="/app" />
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              aria-label="Search and commands"
              onClick={openPalette}
              className="flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-foreground"
            >
              <SearchIcon size={18} />
            </button>
            <div className="flex h-11 w-11 items-center justify-center">
              <AccountMenu placement="bottom" />
            </div>
          </div>
        </header>

        {/* Mobile navigation drawer */}
        {drawer && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <div className="absolute inset-0 animate-fade-in bg-overlay/60" onClick={closeDrawer} aria-hidden />
            <div
              ref={drawerRef}
              role="dialog"
              aria-modal="true"
              aria-label="Navigation"
              tabIndex={-1}
              className="absolute inset-y-0 left-0 w-[min(288px,86vw)] animate-slide-in-left border-r border-border bg-background outline-none"
            >
              <aside className="h-full">
                <SidebarNav onNavigate={closeDrawer} onClose={closeDrawer} onOpenPalette={openPalette} keyHint={keyHint} />
              </aside>
            </div>
          </div>
        )}

        <main id="main" tabIndex={-1} className="flex-1 outline-none">
          <div className="mx-auto w-full max-w-[1240px] px-4 py-5 sm:px-6 lg:py-6">
            <DemoBanner />
            {!user.emailVerified && <VerifyEmailBanner />}
            {children}
          </div>
        </main>
      </div>

      <CommandPalette open={palette} onClose={() => setPalette(false)} commands={commands} dynamic={dynamicCommands} />
    </div>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <Shell>{children}</Shell>
    </AuthProvider>
  );
}
