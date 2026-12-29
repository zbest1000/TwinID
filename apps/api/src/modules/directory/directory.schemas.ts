import { z } from 'zod';
import { schema } from '@twinid/db';

const httpUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    try {
      const u = new URL(v);
      return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && u.hostname.includes('.');
    } catch {
      return false;
    }
  }, 'Enter a full web address, starting with https://');
const flag = z.boolean().nullable();
const reason = z.string().trim().min(5, 'Say why in a few words (at least 5 characters).').max(300);

export const idSchema = z.uuid();
const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

/** The fields staff can edit. */
const fields = {
  sourceName: z.string().trim().min(2).max(120),
  baseUrl: httpUrl.nullable(),
  optOutUrl: httpUrl.nullable(),
  optOutMethod: z.enum(schema.OPT_OUT_METHODS).nullable(),
  parentSourceId: z.uuid().nullable(),
  contactEmails: z.array(z.email().max(254).transform((e) => e.toLowerCase())).max(5),
  contactUrl: httpUrl.nullable(),
  privacyPolicyUrl: httpUrl.nullable(),
  requiresEmailVerification: flag,
  requiresPhoneVerification: flag,
  requiresId: flag,
  requiresAccount: flag,
  requiresListingUrl: flag,
  optOutOnListing: z.boolean(),
  jurisdiction: z.string().trim().max(20).nullable(),
  removalNotes: z.string().trim().max(600).nullable(),
  removalSupported: z.boolean(),
  priorityTier: z.number().int().min(1).max(3),
  scanEnabled: z.boolean(),
};

export const updateBrokerSchema = z
  .strictObject({ ...z.object(fields).partial().shape, reason, markVerified: z.boolean().optional() })
  .refine((v) => Object.keys(v).some((k) => k in fields), { message: 'Change at least one field.' });
export type UpdateBrokerInput = z.infer<typeof updateBrokerSchema>;

export const createBrokerSchema = z.strictObject({
  ...z.object(fields).partial().shape,
  sourceName: fields.sourceName,
  baseUrl: httpUrl,
  reason,
});
export type CreateBrokerInput = z.infer<typeof createBrokerSchema>;

export const verifyBrokerSchema = z.strictObject({ note: z.string().trim().max(300).optional() });
export const decideSuggestionSchema = z.strictObject({
  decision: z.enum(['accept', 'reject']),
  reason: z.string().trim().max(300).optional(),
});
export const applyImportSchema = z.strictObject({ hash: z.string().regex(/^[0-9a-f]{32}$/) });

const paging = {
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
};

export const STATUS_FILTERS = ['attention', 'verified', 'stale', 'unverified', 'changed', 'broken', 'unreachable', 'suggestions'] as const;
export const adminListSchema = z.object({
  ...paging,
  status: z.enum(STATUS_FILTERS).optional(),
  method: z.enum([...schema.OPT_OUT_METHODS, 'not_recorded']).optional(),
  tier: z.coerce.number().int().min(1).max(3).optional(),
  hasEmail: bool.optional(),
  scanned: bool.optional(),
  /** Records that cover, or are covered by, another record. */
  family: bool.optional(),
  type: z.enum(['broker', 'property_record', 'business_record']).optional(),
});
export type AdminListFilter = z.infer<typeof adminListSchema>;

export const publicListSchema = z.object({ ...paging, scanned: bool.optional(), method: z.enum(schema.OPT_OUT_METHODS).optional() });
export type PublicListFilter = z.infer<typeof publicListSchema>;

export const exportSchema = z.object({ format: z.enum(['csv', 'json']).default('csv') });
