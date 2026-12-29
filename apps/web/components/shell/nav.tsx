import * as React from 'react';

/** App navigation — the one list the sidebar, the mobile drawer and the command
 *  palette all read. Labels are load-bearing (QA scripts click them by name). */

export const NAV_ICONS = {
  dashboard: <path d="M4 13a8 8 0 1 1 16 0M12 13l4-5" />,
  findings: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="M20 20l-4-4" />
    </>
  ),
  footprint: (
    <>
      <circle cx="12" cy="12" r="2.5" />
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3v6.5M12 14.5V21" />
    </>
  ),
  scan: <path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4" />,
  actions: <path d="M5 12l4.5 4.5L19 7" />,
  protect: (
    <>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4V3h6v1M8.5 11l1.8 1.8 3.4-3.4M8.5 16.5h7" />
    </>
  ),
  alerts: <path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7.5-2.5 7.5h17S18 15 18 9M10.3 20a2 2 0 0 0 3.4 0" />,
  reports: <path d="M7 3h7l4 4v14H7zM14 3v4h4M10 13h5M10 17h5" />,
  phone: <path d="M5 4h3.5l1.7 4.5-2.2 1.4a11 11 0 0 0 6.1 6.1l1.4-2.2L20 15.5V19a2 2 0 0 1-2 2A14 14 0 0 1 4 6a2 2 0 0 1 1-2z" />,
  accounts: <path d="M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM16 8v5a3 3 0 0 0 5.5 0V12a9.5 9.5 0 1 0-4 7.7" />,
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l8-8M16 7l2.5 2.5" />
    </>
  ),
  identity: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </>
  ),
  consent: <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6zM9 12l2 2 4-4" />,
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
  labeling: <path d="M3 4h8l9 9-7 7-9-9zM7.5 8.5h.01" />,
  brokers: (
    <>
      <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H19v13H5.5A1.5 1.5 0 0 0 4 18.5z" />
      <path d="M4 18.5A1.5 1.5 0 0 0 5.5 20H19v-3M8 8.5h7M8 12h4" />
    </>
  ),
  admin: (
    <>
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="8" cy="17" r="2" />
    </>
  ),
} as const;

export type NavIconName = keyof typeof NAV_ICONS;

export function NavIcon({ name, size = 15 }: { name: NavIconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className="shrink-0"
    >
      {NAV_ICONS[name]}
    </svg>
  );
}

export interface NavItem {
  href: string;
  label: string;
  icon: NavIconName;
  /** Extra words the command palette matches on. */
  keywords?: string;
  /** Capability (GET /features) the page needs; when it is off the item shows a "Soon" marker. */
  feature?: 'phoneLookup' | 'accountLookup';
}
export interface NavGroup {
  label: string;
  items: NavItem[];
}

export function navGroupsFor(role: string): NavGroup[] {
  const groups: NavGroup[] = [
    {
      label: 'Your footprint',
      items: [
        { href: '/app', label: 'Dashboard', icon: 'dashboard', keywords: 'overview home score' },
        { href: '/app/findings', label: 'Findings', icon: 'findings', keywords: 'matches results exposures' },
        { href: '/app/footprint', label: 'Footprint', icon: 'footprint', keywords: 'graph map' },
        { href: '/app/scan', label: 'Scan', icon: 'scan', keywords: 'run scan check progress history' },
      ],
    },
    {
      label: 'Take action',
      items: [
        { href: '/app/actions', label: 'Actions', icon: 'actions', keywords: 'removals requests opt out' },
        {
          href: '/app/protect',
          label: 'Protection plans',
          icon: 'protect',
          keywords: 'ssn social security tax irs identity theft government id property business credit freeze guidance',
        },
        {
          href: '/app/brokers',
          label: 'Brokers',
          icon: 'brokers',
          keywords: 'data broker directory opt out contact who to contact people search removal link',
        },
        { href: '/app/alerts', label: 'Alerts', icon: 'alerts', keywords: 'monitoring notifications' },
        { href: '/app/reports', label: 'Reports', icon: 'reports', keywords: 'export pdf summary' },
      ],
    },
    {
      label: 'Check',
      items: [
        { href: '/app/phone', label: 'Phone lookup', icon: 'phone', keywords: 'number brokers', feature: 'phoneLookup' },
        { href: '/app/email-accounts', label: 'Email accounts', icon: 'accounts', keywords: 'registered sites', feature: 'accountLookup' },
        { href: '/app/password', label: 'Password checkup', icon: 'key', keywords: 'breach pwned' },
      ],
    },
    {
      label: 'Your data',
      items: [
        { href: '/app/identity', label: 'Identity', icon: 'identity', keywords: 'profile name email phone signals' },
        { href: '/app/consent', label: 'Consent', icon: 'consent', keywords: 'permissions sources privacy' },
      ],
    },
    {
      label: 'Account',
      items: [
        { href: '/app/billing', label: 'Billing', icon: 'billing', keywords: 'plan subscription payment' },
        { href: '/app/security', label: 'Security', icon: 'security', keywords: 'password mfa passkey sessions delete account' },
      ],
    },
  ];
  const staff: NavItem[] = [];
  if (role === 'admin' || role === 'support_agent') {
    staff.push({ href: '/app/labeling', label: 'Labeling', icon: 'labeling', keywords: 'benchmark review' });
  }
  if (role === 'admin') staff.push({ href: '/app/admin', label: 'Admin', icon: 'admin', keywords: 'ops users' });
  if (staff.length) groups.push({ label: 'Staff', items: staff });
  return groups;
}

/** Active for the route itself and anything nested under it (Dashboard: exact only). */
export function isNavActive(pathname: string, href: string): boolean {
  if (href === '/app') return pathname === '/app';
  return pathname === href || pathname.startsWith(`${href}/`);
}
