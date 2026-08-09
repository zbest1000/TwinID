import { describe, expect, it } from 'vitest';
import {
  GuardrailViolation,
  assertNoRemovalGuarantee,
  assertNoThirdPartyCredentials,
  assertOwnIdentity,
  assertSelfProfile,
  assertTextOnlyExtraction,
  assertUsSignup,
} from './guardrails.js';

describe('guardrails (§3 hard prohibitions)', () => {
  it('blocks non-US signups', () => {
    expect(() => assertUsSignup('GB')).toThrow(GuardrailViolation);
    expect(() => assertUsSignup(undefined)).toThrow(GuardrailViolation);
    expect(() => assertUsSignup('US')).not.toThrow();
  });

  it('allows only self profiles', () => {
    expect(() => assertSelfProfile('self')).not.toThrow();
    for (const t of ['child', 'spouse', 'parent', 'executive', 'employee']) {
      expect(() => assertSelfProfile(t)).toThrow(GuardrailViolation);
    }
  });

  it('blocks discovery against another user', () => {
    expect(() => assertOwnIdentity('u1', 'u2')).toThrow(GuardrailViolation);
    expect(() => assertOwnIdentity('u1', 'u1')).not.toThrow();
  });

  it('blocks non-text extraction', () => {
    expect(() => assertTextOnlyExtraction('image')).toThrow(GuardrailViolation);
    expect(() => assertTextOnlyExtraction('text')).not.toThrow();
  });

  it('rejects third-party platform credentials', () => {
    expect(() => assertNoThirdPartyCredentials(['email', 'platformPassword'])).toThrow(
      GuardrailViolation,
    );
    expect(() => assertNoThirdPartyCredentials(['email', 'password'])).not.toThrow();
  });

  it('rejects removal-guarantee copy', () => {
    expect(() => assertNoRemovalGuarantee('We guarantee removal of your data')).toThrow(
      GuardrailViolation,
    );
    expect(() => assertNoRemovalGuarantee('We help you request removal')).not.toThrow();
  });
});
