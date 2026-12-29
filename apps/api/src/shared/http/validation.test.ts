import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { fail } from '@twinid/shared';
import { parse } from './validation.js';
import { AppError } from './errors.js';
import { registerSchema } from '../../modules/auth/auth.schemas.js';
import { aliasSchema, importIdentitySchema, propertySchema } from '../../modules/identity/identity.schemas.js';
import { breakGlassSchema } from '../../modules/admin/admin.schemas.js';
import { updateConsentSchema } from '../../modules/consent/consent.schemas.js';

/** Run parse() and return the `error` part of the envelope the API would send. */
function envelopeError(schema: z.ZodTypeAny, data: unknown) {
  try {
    parse(schema, data);
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    const e = err as AppError;
    expect(e.statusCode).toBe(400);
    return fail({ code: e.code, message: e.message, details: e.details }, 'req-1').error;
  }
  throw new Error('expected validation to fail');
}

const envelope = (details: Array<{ field: string; message: string }>) => ({
  code: 'bad_request',
  message: 'Validation failed',
  details,
});

describe('parse() validation envelope', () => {
  it('returns parsed data (with defaults) on success', () => {
    expect(parse(registerSchema, { email: 'a@example.com', password: 'correct horse battery', ageConfirmed: true })).toEqual({
      email: 'a@example.com',
      password: 'correct horse battery',
      countryCode: 'US',
      ageConfirmed: true,
    });
  });

  it('missing required fields', () => {
    expect(envelopeError(registerSchema, {})).toEqual(
      envelope([
        { field: 'email', message: 'Required' },
        { field: 'password', message: 'Required' },
        { field: 'ageConfirmed', message: 'Confirm that you are 18 or older to create an account.' },
      ]),
    );
  });

  it('wrong type', () => {
    expect(envelopeError(updateConsentSchema, { breach: 'yes' })).toEqual(
      envelope([{ field: 'breach', message: 'Expected boolean, received string' }]),
    );
    expect(envelopeError(registerSchema, 'nope')).toEqual(
      envelope([{ field: '(root)', message: 'Expected object, received string' }]),
    );
  });

  it('invalid email keeps the schema message; short password keeps its message', () => {
    expect(envelopeError(registerSchema, { email: 'not-an-email', password: 'short', ageConfirmed: true })).toEqual(
      envelope([
        { field: 'email', message: 'Enter a valid email' },
        { field: 'password', message: 'Use at least 12 characters' },
      ]),
    );
  });

  it('invalid email with the default message', () => {
    expect(envelopeError(importIdentitySchema, { emails: ['ok@example.com', 'bad'] })).toEqual(
      envelope([{ field: 'emails.1', message: 'Invalid email' }]),
    );
  });

  it('invalid uuid', () => {
    expect(envelopeError(breakGlassSchema, { targetUserId: 'not-a-uuid', justification: 'audit' })).toEqual(
      envelope([{ field: 'targetUserId', message: 'targetUserId must be a valid user id.' }]),
    );
    expect(envelopeError(z.object({ id: z.string().uuid() }), { id: '123' })).toEqual(
      envelope([{ field: 'id', message: 'Invalid uuid' }]),
    );
  });

  it('enum mismatch', () => {
    expect(envelopeError(aliasSchema, { aliasType: 'x', value: 'a' })).toEqual(
      envelope([
        {
          field: 'aliasType',
          message: "Invalid enum value. Expected 'nickname' | 'previous_name' | 'username' | 'handle', received 'x'",
        },
      ]),
    );
  });

  it('too-long string', () => {
    expect(envelopeError(aliasSchema, { aliasType: 'handle', value: 'a'.repeat(201) })).toEqual(
      envelope([{ field: 'value', message: 'String must contain at most 200 character(s)' }]),
    );
  });

  it('nested paths and custom regex messages', () => {
    expect(
      envelopeError(importIdentitySchema, {
        cities: [{ city: '' }],
        properties: [{ addressLine1: '1 Main St', city: 'Austin', relationship: 'own', postalCode: '7870' }],
      }),
    ).toEqual(
      envelope([
        { field: 'cities.0.city', message: 'String must contain at least 1 character(s)' },
        { field: 'properties.0.postalCode', message: 'Use a 5-digit ZIP (or ZIP+4)' },
      ]),
    );
    expect(envelopeError(propertySchema, { addressLine1: '1 Main St', city: 'Austin', relationship: 'mine' })).toEqual(
      envelope([
        { field: 'relationship', message: "Invalid enum value. Expected 'own' | 'rent' | 'previously_owned', received 'mine'" },
      ]),
    );
  });

  it('object-level refinement reports at (root)', () => {
    expect(envelopeError(updateConsentSchema, {})).toEqual(
      envelope([{ field: '(root)', message: 'Provide at least one consent category to change.' }]),
    );
  });
});

// GHSA-mrhx-c7xc-m3w5 / CVE-2023-54404: zod 3 kept validating (and collecting an issue
// for) every element after an array's length check had already failed.
describe('oversized arrays fail fast (GHSA-mrhx-c7xc-m3w5)', () => {
  function countingArray(max: number) {
    const seen = { count: 0 };
    const schema = z.array(
      z.string().refine(() => {
        seen.count++;
        return false; // every element would fail, so zod 3 produced one issue per element
      }),
    ).max(max);
    return { schema, seen };
  }

  it('rejects without validating any element', () => {
    const { schema, seen } = countingArray(50);
    const result = schema.safeParse(Array.from({ length: 100_000 }, () => 'x'));
    expect(result.success).toBe(false);
    expect(seen.count).toBe(0);
    expect(result.error!.issues).toHaveLength(1);
    expect(result.error!.issues[0]!.code).toBe('too_big');
  });

  it('still validates every element of an in-range array', () => {
    const { schema, seen } = countingArray(50);
    const result = schema.safeParse(Array.from({ length: 50 }, () => 'x'));
    expect(result.success).toBe(false);
    expect(seen.count).toBe(50);
    expect(result.error!.issues).toHaveLength(50);
  });

  it('a real route schema answers with a single size error', () => {
    const emails = Array.from({ length: 10_000 }, () => 'not-an-email');
    expect(envelopeError(importIdentitySchema, { emails })).toEqual(
      envelope([{ field: 'emails', message: 'Array must contain at most 50 element(s)' }]),
    );
  });
});
