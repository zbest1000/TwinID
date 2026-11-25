import { z } from 'zod';

export const CONSENT_CATEGORIES = [
  'search_engines',
  'forums',
  'blogs',
  'breach',
  'data_brokers',
  'property_records',
  'business_records',
] as const;

export type ConsentCategory = (typeof CONSENT_CATEGORIES)[number];

/**
 * Plain-language description of what each category lets TwinID do, served with
 * GET /consent so the web app and any email show the same words. Every category
 * defaults to OFF and is enforced server-side before any query in it runs.
 */
export const CONSENT_DESCRIPTIONS: Record<ConsentCategory, { label: string; description: string }> = {
  search_engines: {
    label: 'Web search',
    description: 'Search the public web for pages that mention your name, email, username or phone.',
  },
  forums: {
    label: 'Web search (forum-related pages)',
    description: 'Re-run broad web searches with the word "forum" to surface forum pages. This is the same web search, not a separate forum index.',
  },
  blogs: {
    label: 'Web search (blog-related pages)',
    description: 'Re-run broad web searches with the word "blog" to surface blog pages. This is the same web search, not a separate blog index.',
  },
  breach: {
    label: 'Breach checks',
    description: 'Check your email addresses against known data breaches and public pastes. We see which kinds of data were exposed, never the data itself.',
  },
  data_brokers: {
    label: 'Data brokers',
    description: 'Look for listings about you on people-search and data-broker sites.',
  },
  property_records: {
    label: 'Property records',
    description:
      'Search for your own property addresses on county record sites and real-estate portals, and for public lien records under your name. County records usually cannot be removed; we show what they expose and which copies can be removed.',
  },
  business_records: {
    label: 'Business records',
    description:
      'Search for businesses you own or run on state business registries and business directories, including whether your home address appears on them. Official filings usually cannot be removed; we show what they expose and which copies can be removed.',
  },
};

// PATCH body: a partial map of category → granted. No pre-checked defaults (§3
// "no pre-checked consent boxes") — the client sends only what the user changed.
export const updateConsentSchema = z
  .object({
    search_engines: z.boolean().optional(),
    forums: z.boolean().optional(),
    blogs: z.boolean().optional(),
    breach: z.boolean().optional(),
    data_brokers: z.boolean().optional(),
    property_records: z.boolean().optional(),
    business_records: z.boolean().optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'Provide at least one consent category to change.',
  });

export type UpdateConsentInput = z.infer<typeof updateConsentSchema>;
