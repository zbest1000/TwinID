import { z } from 'zod';

// Strong but humane password policy for a privacy-conscious audience.
const password = z
  .string()
  .min(12, 'Use at least 12 characters')
  .max(200, 'Password is too long');

export const registerSchema = z.object({
  email: z.string().email('Enter a valid email').max(320),
  password,
  displayName: z.string().min(1).max(120).optional(),
  // ISO-3166 alpha-2; enforced against the US-only guardrail server-side.
  countryCode: z.string().length(2).default('US'),
  // Terms §2: users must be 18 or older. A required attestation (true only) — no date
  // of birth is collected for it. Missing, false or any other value → field error.
  ageConfirmed: z.literal(true, { error: 'Confirm that you are 18 or older to create an account.' }),
});

export const loginSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(1).max(200),
  totp: z.string().min(6).max(10).optional(),
});

export const verifyEmailSchema = z.object({
  token: z.string().min(10).max(200),
});

export const requestPasswordResetSchema = z.object({
  email: z.string().email().max(320),
});

export const confirmPasswordResetSchema = z.object({
  token: z.string().min(10).max(200),
  password,
});

export const mfaVerifySchema = z.object({
  token: z.string().min(6).max(10), // the 6-digit TOTP code
});

export const passkeyRegisterVerifySchema = z.object({
  response: z.unknown(), // RegistrationResponseJSON from @simplewebauthn/browser
});

export const passkeyAuthVerifySchema = z.object({
  response: z.unknown(), // AuthenticationResponseJSON
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
