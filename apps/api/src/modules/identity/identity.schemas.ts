import { z } from 'zod';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .optional();

export const createIdentitySchema = z.object({
  // profileType is intentionally absent: MVP is always 'self' (enforced server-side).
  legalFirstName: z.string().min(1).max(120).optional(),
  legalMiddleName: z.string().max(120).optional(),
  legalLastName: z.string().min(1).max(120).optional(),
  preferredName: z.string().max(120).optional(),
  dateOfBirth: isoDate, // [ENC]
});

// PATCH is partial: omit a field to leave it alone, send null (or '') to clear it.
const clearable = (max: number) => z.string().max(max).nullable().optional();
export const updateIdentitySchema = z.object({
  legalFirstName: clearable(120),
  legalMiddleName: clearable(120),
  legalLastName: clearable(120),
  preferredName: clearable(120),
  dateOfBirth: z
    .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'), z.literal(''), z.null()])
    .optional(), // [ENC]
});

export const aliasSchema = z.object({
  aliasType: z.enum(['nickname', 'previous_name', 'username', 'handle']),
  value: z.string().min(1).max(200),
});

export const emailSchema = z.object({
  email: z.string().email().max(320),
  isPrimary: z.boolean().default(false),
  historical: z.boolean().default(false),
});

export const phoneSchema = z.object({
  phoneNumber: z.string().min(7).max(20), // [ENC]
  countryCode: z.string().length(2).default('US'),
  isPrimary: z.boolean().default(false),
  historical: z.boolean().default(false),
});

export const locationSchema = z.object({
  city: z.string().min(1).max(120),
  state: z.string().max(2).optional(),
  // MVP guardrail: US-only. Default + reject anything else at the schema layer.
  country: z.literal('US').default('US'),
  current: z.boolean().default(false),
  startDate: isoDate,
  endDate: isoDate,
});

export const employerSchema = z.object({
  employerName: z.string().min(1).max(200),
  title: z.string().max(200).optional(),
  current: z.boolean().default(false),
  startDate: isoDate,
  endDate: isoDate,
});

export const schoolSchema = z.object({
  schoolName: z.string().min(1).max(200),
  degree: z.string().max(200).optional(),
  startDate: isoDate,
  endDate: isoDate,
});

// Own identity only (§3): a business the USER owns / runs / is an officer of. Other
// owners, officers or agents are never accepted as input.
export const BUSINESS_ENTITY_TYPES = ['llc', 'corporation', 'sole_proprietorship', 'partnership', 'nonprofit', 'other'] as const;
export const BUSINESS_ROLES = ['owner', 'officer', 'registered_agent', 'other'] as const;
const usState = z
  .string()
  .regex(/^[A-Za-z]{2}$/, 'Use the 2-letter state code')
  .transform((s) => s.toUpperCase());

export const businessSchema = z.object({
  legalName: z.string().trim().min(2).max(200),
  dbaName: z.string().trim().min(1).max(200).optional(),
  state: usState.optional(),
  entityType: z.enum(BUSINESS_ENTITY_TYPES).optional(),
  role: z.enum(BUSINESS_ROLES).optional(),
  // "Is your home address on the registration?"
  usesHomeAddress: z.boolean().optional(),
  website: z
    .string()
    .trim()
    .max(300)
    .url()
    .refine((u) => /^https?:\/\//i.test(u), 'Use an http(s) URL')
    .optional(),
});

// A property the USER owns, rents or previously owned. addressLine1 is [ENC].
export const PROPERTY_RELATIONSHIPS = ['own', 'rent', 'previously_owned'] as const;
export const propertySchema = z.object({
  addressLine1: z
    .string()
    .trim()
    .min(3)
    .max(200)
    .refine((v) => /\d/.test(v) && /[A-Za-z]/.test(v), 'Enter the street address, e.g. "123 Main St"'),
  city: z.string().trim().min(1).max(120),
  state: usState.optional(),
  postalCode: z
    .string()
    .trim()
    .regex(/^\d{5}(?:-\d{4})?$/, 'Use a 5-digit ZIP (or ZIP+4)')
    .optional(),
  relationship: z.enum(PROPERTY_RELATIONSHIPS),
  isPrimaryResidence: z.boolean().default(false),
});

export type BusinessInput = z.infer<typeof businessSchema>;
export type PropertyInput = z.infer<typeof propertySchema>;

export type CreateIdentityInput = z.infer<typeof createIdentitySchema>;

// Bulk import of identity signals (from JSON or approved text-parse results).
export const importIdentitySchema = z.object({
  legalFirstName: z.string().max(120).optional(),
  legalLastName: z.string().max(120).optional(),
  preferredName: z.string().max(120).optional(),
  emails: z.array(z.string().email()).max(50).optional(),
  usernames: z.array(z.string().min(1).max(200)).max(50).optional(),
  phones: z.array(z.string().min(7).max(20)).max(50).optional(),
  cities: z.array(z.object({ city: z.string().min(1).max(120), state: z.string().max(2).optional() })).max(50).optional(),
  employers: z.array(z.object({ employerName: z.string().min(1).max(200), title: z.string().max(200).optional() })).max(50).optional(),
  schools: z.array(z.object({ schoolName: z.string().min(1).max(200), degree: z.string().max(200).optional() })).max(50).optional(),
  businesses: z.array(businessSchema).max(20).optional(),
  properties: z.array(propertySchema).max(20).optional(),
});

export const parseTextSchema = z.object({
  text: z.string().min(1).max(50_000),
});

export type ImportIdentityInput = z.infer<typeof importIdentitySchema>;
