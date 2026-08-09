import { describe, expect, it } from 'vitest';
import { computeRowHash, verifyChain, type AuditPayload } from './audit-chain.js';

function payload(action: string, createdAt: string): AuditPayload {
  return { actor: 'user', action, userId: 'u1', createdAt };
}

describe('audit chain', () => {
  it('is deterministic for the same input', () => {
    const p = payload('auth.login', '2026-01-01T00:00:00.000Z');
    expect(computeRowHash('abc', p)).toBe(computeRowHash('abc', p));
  });

  it('changes when the previous hash changes', () => {
    const p = payload('auth.login', '2026-01-01T00:00:00.000Z');
    expect(computeRowHash('abc', p)).not.toBe(computeRowHash('xyz', p));
  });

  it('verifies a well-formed chain', () => {
    const p0 = payload('auth.register', '2026-01-01T00:00:00.000Z');
    const h0 = computeRowHash(null, p0);
    const p1 = payload('auth.login', '2026-01-01T00:01:00.000Z');
    const h1 = computeRowHash(h0, p1);
    const result = verifyChain([
      { prevHash: null, rowHash: h0, payload: p0 },
      { prevHash: h0, rowHash: h1, payload: p1 },
    ]);
    expect(result.valid).toBe(true);
  });

  it('detects a tampered row', () => {
    const p0 = payload('auth.register', '2026-01-01T00:00:00.000Z');
    const h0 = computeRowHash(null, p0);
    const tampered = payload('auth.login', '2026-01-01T00:01:00.000Z');
    const h1 = computeRowHash(h0, tampered);
    // Someone edits the action after the fact but keeps the stored hash.
    const result = verifyChain([
      { prevHash: null, rowHash: h0, payload: p0 },
      { prevHash: h0, rowHash: h1, payload: payload('auth.logout', '2026-01-01T00:01:00.000Z') },
    ]);
    expect(result.valid).toBe(false);
    expect(result.brokenAtIndex).toBe(1);
  });
});
