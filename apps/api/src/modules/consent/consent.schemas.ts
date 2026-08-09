import { z } from 'zod';

export const CONSENT_CATEGORIES = [
  'search_engines',
  'forums',
  'blogs',
  'breach',
  'data_brokers',
] as const;

export type ConsentCategory = (typeof CONSENT_CATEGORIES)[number];

// PATCH body: a partial map of category → granted. No pre-checked defaults (§3
// "no pre-checked consent boxes") — the client sends only what the user changed.
export const updateConsentSchema = z
  .object({
    search_engines: z.boolean().optional(),
    forums: z.boolean().optional(),
    blogs: z.boolean().optional(),
    breach: z.boolean().optional(),
    data_brokers: z.boolean().optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'Provide at least one consent category to change.',
  });

export type UpdateConsentInput = z.infer<typeof updateConsentSchema>;
