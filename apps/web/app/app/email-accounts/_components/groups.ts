import type { AccountHit } from '../../../../lib/api';

/** How we group account hits ("what was found") and the next step for each group. */
export interface AccountGroup {
  key: string;
  title: string;
  /** Why this group matters, one sentence. */
  why: string;
  /** The next step for every account in the group. */
  step: string;
  order: number;
}

const GROUPS: Record<string, AccountGroup> = {
  security: {
    key: 'security',
    title: 'Security and money',
    why: 'Accounts that protect other accounts or hold payment details are the most worth securing.',
    step: 'Sign in, turn on two-factor, and make sure the password is not used anywhere else.',
    order: 0,
  },
  social: {
    key: 'social',
    title: 'Social and messaging',
    why: 'Public profiles often show your name, photo and connections to anyone who searches.',
    step: 'Check what the profile shows publicly, or close the account if you no longer use it.',
    order: 1,
  },
  content: {
    key: 'content',
    title: 'Publishing and media',
    why: 'Posts, uploads and blogs can stay searchable long after you stop using a site.',
    step: 'Review what is public. Delete old posts or the account if you are done with it.',
    order: 2,
  },
  dev: {
    key: 'dev',
    title: 'Developer and work tools',
    why: 'These can expose your email in public commits, profiles or project pages.',
    step: 'Hide your email in the profile settings and turn on two-factor.',
    order: 3,
  },
  commerce: {
    key: 'commerce',
    title: 'Shopping, travel and events',
    why: 'These usually keep your address and order history.',
    step: 'Remove saved cards and addresses, or close the account if you no longer shop there.',
    order: 4,
  },
  other: {
    key: 'other',
    title: 'Other accounts',
    why: 'Old, forgotten accounts are a common way details leak in breaches.',
    step: 'If you do not recognise or use it, sign in and close it. Use password reset if needed.',
    order: 5,
  },
};

const CATEGORY_TO_GROUP: Record<string, keyof typeof GROUPS> = {
  security: 'security',
  finance: 'security',
  social: 'social',
  dating: 'social',
  adult: 'social',
  media: 'content',
  blog: 'content',
  dev: 'dev',
  shopping: 'commerce',
  travel: 'commerce',
  events: 'commerce',
};

export function groupAccounts(accounts: AccountHit[]): Array<{ group: AccountGroup; items: AccountHit[] }> {
  const map = new Map<string, { group: AccountGroup; items: AccountHit[] }>();
  for (const a of accounts) {
    const g = GROUPS[CATEGORY_TO_GROUP[a.category ?? ''] ?? 'other']!;
    if (!map.has(g.key)) map.set(g.key, { group: g, items: [] });
    map.get(g.key)!.items.push(a);
  }
  return [...map.values()]
    .sort((x, y) => x.group.order - y.group.order)
    .map((x) => ({ ...x, items: [...x.items].sort((a, b) => a.site.localeCompare(b.site)) }));
}

export function categoryLabel(category: string | null): string {
  if (!category) return 'Account';
  return category.charAt(0).toUpperCase() + category.slice(1);
}
