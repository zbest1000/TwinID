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

export const updateIdentitySchema = createIdentitySchema;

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
});

export const parseTextSchema = z.object({
  text: z.string().min(1).max(50_000),
});

export type ImportIdentityInput = z.infer<typeof importIdentitySchema>;
