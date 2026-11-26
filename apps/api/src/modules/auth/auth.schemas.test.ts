import { describe, expect, it } from 'vitest';
import { parse } from '../../shared/http/validation.js';
import { registerSchema } from './auth.schemas.js';

const base = { email: 'a@example.com', password: 'twelve chars ok', countryCode: 'US' };
const AGE_MSG = 'Confirm that you are 18 or older to create an account.';

function fieldErrors(input: unknown): Array<{ field: string; message: string }> {
  try {
    parse(registerSchema, input);
    return [];
  } catch (e) {
    return (e as { details: Array<{ field: string; message: string }> }).details;
  }
}

describe('registerSchema: 18+ attestation', () => {
  it('requires ageConfirmed === true', () => {
    expect(parse(registerSchema, { ...base, ageConfirmed: true }).ageConfirmed).toBe(true);
  });

  it.each([
    ['missing', {}],
    ['false', { ageConfirmed: false }],
    ['the string "true"', { ageConfirmed: 'true' }],
    ['1', { ageConfirmed: 1 }],
  ])('rejects %s with a clear ageConfirmed field error', (_label, extra) => {
    expect(fieldErrors({ ...base, ...extra })).toEqual([{ field: 'ageConfirmed', message: AGE_MSG }]);
  });

  it('does not take a date of birth', () => {
    const parsed = parse(registerSchema, { ...base, ageConfirmed: true, dateOfBirth: '1990-01-01' });
    expect(parsed).not.toHaveProperty('dateOfBirth');
  });
});
