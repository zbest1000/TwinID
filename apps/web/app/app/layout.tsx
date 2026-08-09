'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Brand } from '../../components/brand';
import { Button } from '../../components/ui/button';
import { Alert } from '../../components/ui/alert';
import { AuthProvider, useAuth } from '../../lib/auth-context';
import { api, ApiError } from '../../lib/api';
import { cn } from '../../lib/utils';

type Item = { href: string; label: string; icon: keyof typeof ICONS };
type Group = { label: string; items: Item[] };

const ICONS = {
  dashboard: <path d="M3 3h7v7H3zM14 3h7v4h-7zM14 11h7v10h-7zM3 14h7v7H3z" />,
  identity: (
    <>
      <circle cx="12" cy="8" r="3.2" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </>
  ),
  consent: <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z M9 12l2 2 4-4" />,
  findings: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="M20 20l-3.5-3.5" />
    </>
  ),
  actions: <path d="M20 6L9 17l-5-5" />,
  alerts: <path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8M10.3 21a2 2 0 0 0 3.4 0" />,
  reports: <path d="M7 3h7l4 4v14H7zM14 3v4h4M9 13h6M9 17h6" />,
  billing: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 10h18" />
    </>
  ),
  security: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  phone: <path d="M4 4h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 14l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 4 6a2 2 0 0 1 0-2z" />,
  accounts: <path d="M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" />,
  graph: (
    <>
      <circle cx="6" cy="6" r="2" />
      <circle cx="18" cy="7" r="2" />
      <circle cx="12" cy="18" r="2" />
      <path d="M7.6 7.3l3 8.5M16.3 8.3l-3 8M8 6.3l8 .6" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="8" r="4" />
      <path d="M11 11l8 8M16 16l2-2M18 18l2-2" />
    </>
  ),
  labeling: <path d="M3 3h8l9 9-8 8-9-9zM7.5 7.5h.01" />,
  admin: <path d="M12 3v3M12 18v3M5 12H2M22 12h-3M6 6l-2-2M20 20l-2-2M18 6l2-2M4 20l2-2 M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" />,
} as const;

function NavIcon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {ICONS[name]}
    </svg>
  );
}

function groupsFor(role: string): Group[] {
  const groups: Group[] = [
    {
      label: 'Overview',
      items: [
        { href: '/app', label: 'Dashboard', icon: 'dashboard' },
        { href: '/app/footprint', label: 'Footprint', icon: 'graph' },
      ],
    },
    {
      label: 'My data',
      items: [
        { href: '/app/identity', label: 'Identity', icon: 'identity' },
        { href: '/app/consent', label: 'Consent', icon: 'consent' },
      ],
    },
    {
      label: 'Protection',
      items: [
        { href: '/app/findings', label: 'Findings', icon: 'findings' },
        { href: '/app/phone', label: 'Phone lookup', icon: 'phone' },
        { href: '/app/email-accounts', label: 'Email accounts', icon: 'accounts' },
        { href: '/app/password', label: 'Password checkup', icon: 'key' },
        { href: '/app/actions', label: 'Actions', icon: 'actions' },
        { href: '/app/alerts', label: 'Alerts', icon: 'alerts' },
        { href: '/app/reports', label: 'Reports', icon: 'reports' },
      ],
    },
    {
      label: 'Account',
      items: [
        { href: '/app/billing', label: 'Billing', icon: 'billing' },
        { href: '/app/security', label: 'Security', icon: 'security' },
      ],
    },
  ];
  const staff: Item[] = [];
  if (role === 'admin' || role === 'support_agent') staff.push({ href: '/app/labeling', label: 'Labeling', icon: 'labeling' });
  if (role === 'admin') staff.push({ href: '/app/admin', label: 'Admin', icon: 'admin' });
  if (staff.length) groups.push({ label: 'Staff', items: staff });
  return groups;
}

function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const { user } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const groups = groupsFor(user.role);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  async function signOut() {
    setSigningOut(true);
    setSignOutError(null);
    try {
      await api.post('/auth/logout');
      router.push('/login');
    } catch (e) {
      // Don't pretend the session ended (F62): the cookie is still live server-side.
      setSignOutError(
        e instanceof ApiError ? e.message : 'Could not sign you out — check your connection and try again.',
      );
      setSigningOut(false);
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 shrink-0 items-center border-b border-border px-4">
        <Brand href="/app" />
      </div>
      <nav className="flex-1 space-y-4 overflow-y-auto px-2 py-3">
        {groups.map((g) => (
          <div key={g.label}>
            <p className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              {g.label}
            </p>
            <ul className="space-y-px">
              {g.items.map((item) => {
                const active = pathname === item.href;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'group relative flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors',
                        active
                          ? 'bg-primary-soft text-primary'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      {active && (
                        <span className="absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-r-full bg-primary" />
                      )}
                      <span className={active ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground'}>
                        <NavIcon name={item.icon} />
                      </span>
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-border p-2">
        <div className="flex items-center gap-2 px-1.5 py-1">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-secondary-foreground">
            {user.email.slice(0, 2).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{user.email}</span>
        </div>
        {signOutError && (
          <p role="alert" className="mt-1.5 px-1.5 text-xs text-destructive">
            {signOutError}
          </p>
        )}
        <Button variant="outline" size="sm" className="mt-1.5 w-full" loading={signingOut} onClick={signOut}>
          Sign out
        </Button>
      </div>
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const router = useRouter();
  const [drawer, setDrawer] = useState(false);
  const [query, setQuery] = useState('');
  const [searchKeyHint, setSearchKeyHint] = useState('⌘K');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);

  // Real ⌘K / Ctrl+K: focus the top-bar search (F53 — the hint used to be fake).
  useEffect(() => {
    if (!/Mac|iPhone|iPad/i.test(navigator.platform ?? '')) setSearchKeyHint('Ctrl K');
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    router.push(q ? `/app/findings?q=${encodeURIComponent(q)}` : '/app/findings');
  }

  // Mobile drawer keyboard + focus management (WCAG 2.1.2 / 2.4.3).
  // On open: trap entry by moving focus into the drawer + close on Escape.
  // On close: return focus to the trigger that opened it.
  useEffect(() => {
    if (drawer) {
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setDrawer(false);
      };
      document.addEventListener('keydown', onKey);
      drawerRef.current?.focus();
      wasOpen.current = true;
      return () => document.removeEventListener('keydown', onKey);
    }
    if (wasOpen.current) {
      triggerRef.current?.focus();
      wasOpen.current = false;
    }
  }, [drawer]);

  // Real focus trap (WCAG 2.1.2): keep Tab / Shift+Tab cycling inside the open
  // drawer instead of escaping to the page behind it.
  function trapTab(e: React.KeyboardEvent) {
    if (e.key !== 'Tab') return;
    const root = drawerRef.current;
    if (!root) return;
    const focusables = Array.from(
      root.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null);
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === root)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || active === root)) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="lg:grid lg:grid-cols-[14rem_1fr]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen border-r border-border bg-card lg:flex lg:flex-col">
        <SidebarNav />
      </aside>

      <div className="flex min-h-screen flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-3 border-b border-border bg-card/80 px-4 backdrop-blur lg:px-6">
          <button
            ref={triggerRef}
            type="button"
            aria-label="Open menu"
            aria-expanded={drawer}
            onClick={() => setDrawer(true)}
            className="-ml-1 rounded-md p-1.5 text-foreground hover:bg-muted lg:hidden"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
          <div className="lg:hidden">
            <Brand href="/app" />
          </div>
          <form onSubmit={submitSearch} role="search" className="relative hidden max-w-sm flex-1 sm:block">
            <svg
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden
            >
              <circle cx="11" cy="11" r="7" />
              <path d="M21 21l-3.6-3.6" />
            </svg>
            <input
              ref={searchRef}
              type="search"
              aria-label="Search findings"
              placeholder="Search findings…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-8 w-full rounded-md border border-input bg-muted/60 pl-8 pr-12 text-sm text-foreground placeholder:text-muted-foreground focus:bg-card"
            />
            <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-border bg-card px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground md:block">
              {searchKeyHint}
            </kbd>
          </form>
          <Link
            href="/app/security"
            aria-label="Account settings"
            className="ml-auto flex h-7 w-7 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-secondary-foreground"
          >
            {user.email.slice(0, 2).toUpperCase()}
          </Link>
        </header>

        {/* Mobile drawer */}
        {drawer && (
          <div
            className="fixed inset-0 z-50 lg:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            onKeyDown={trapTab}
          >
            <div className="absolute inset-0 bg-foreground/40 backdrop-blur-sm" onClick={() => setDrawer(false)} />
            <div
              ref={drawerRef}
              tabIndex={-1}
              className="absolute left-0 top-0 h-full w-64 border-r border-border bg-card shadow-lg outline-none"
            >
              <SidebarNav onNavigate={() => setDrawer(false)} />
            </div>
          </div>
        )}

        {/* Content */}
        <main className="flex-1">
          <div className="mx-auto w-full max-w-[96rem] px-4 py-6 lg:px-6">
            {!user.emailVerified && (
              <Alert tone="warning" title="Verify your email" className="mb-5">
                Check your inbox for a verification link. You can build your profile and run scans once
                your email is confirmed.
              </Alert>
            )}
            {children}
          </div>
        </main>
      </div>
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
