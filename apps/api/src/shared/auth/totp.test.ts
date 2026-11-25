import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  buildOtpAuthUri,
  generateTotp,
  generateTotpSecret,
  verifyTotp,
  matchTotpStep,
} from './totp.js';

describe('base32', () => {
  it('round-trips arbitrary bytes', () => {
    const buf = Buffer.from('TwinID rocks 12345', 'utf8');
    expect(base32Decode(base32Encode(buf)).equals(buf)).toBe(true);
  });

  it('matches a known RFC 4648 vector', () => {
    // "foobar" → MZXW6YTBOI
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
  });
});

describe('TOTP (RFC 6238)', () => {
  const secret = generateTotpSecret();

  it('generates a 6-digit code', () => {
    expect(generateTotp(secret)).toMatch(/^\d{6}$/);
  });

  it('verifies a freshly generated code', () => {
    const at = 1_700_000_000_000;
    const code = generateTotp(secret, { timestampMs: at });
    expect(verifyTotp(secret, code, { timestampMs: at })).toBe(true);
  });

  it('accepts a code from the previous step (drift tolerance)', () => {
    const at = 1_700_000_000_000;
    const prev = generateTotp(secret, { timestampMs: at - 30_000 });
    expect(verifyTotp(secret, prev, { timestampMs: at, window: 1 })).toBe(true);
  });

  it('rejects a wrong code', () => {
    const at = 1_700_000_000_000;
    const correct = generateTotp(secret, { timestampMs: at });
    const wrong = correct === '000000' ? '111111' : '000000';
    expect(verifyTotp(secret, wrong, { timestampMs: at })).toBe(false);
  });

  it('rejects a code outside the window', () => {
    const at = 1_700_000_000_000;
    const old = generateTotp(secret, { timestampMs: at - 5 * 60_000 });
    expect(verifyTotp(secret, old, { timestampMs: at, window: 1 })).toBe(false);
  });

  it('builds an otpauth URI an authenticator can read', () => {
    const uri = buildOtpAuthUri({ secretBase32: secret, accountName: 'a@b.com', issuer: 'TwinID' });
    expect(uri).toContain('otpauth://totp/');
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain('issuer=TwinID');
  });
});

describe('matchTotpStep (basis of single-use enforcement)', () => {
  const secret = generateTotpSecret();
  const at = 1_800_000_000_000;
  const step = Math.floor(at / 1000 / 30);

  it('returns the exact time-step the code belongs to', () => {
    expect(matchTotpStep(secret, generateTotp(secret, { timestampMs: at }), { timestampMs: at })).toBe(step);
    expect(matchTotpStep(secret, generateTotp(secret, { timestampMs: at - 30_000 }), { timestampMs: at })).toBe(step - 1);
    expect(matchTotpStep(secret, generateTotp(secret, { timestampMs: at + 30_000 }), { timestampMs: at })).toBe(step + 1);
  });

  it('returns null for a wrong, malformed or out-of-window code', () => {
    const good = generateTotp(secret, { timestampMs: at });
    const wrong = good === '000000' ? '000001' : '000000';
    expect(matchTotpStep(secret, wrong, { timestampMs: at })).toBeNull();
    expect(matchTotpStep(secret, '12345', { timestampMs: at })).toBeNull();
    expect(matchTotpStep(secret, generateTotp(secret, { timestampMs: at - 120_000 }), { timestampMs: at })).toBeNull();
  });

  it('lets a caller reject replays: the same code maps to the same step, a later code to a higher one', () => {
    const code = generateTotp(secret, { timestampMs: at });
    const first = matchTotpStep(secret, code, { timestampMs: at })!;
    const replay = matchTotpStep(secret, code, { timestampMs: at + 20_000 })!;
    expect(replay).toBe(first); // not strictly newer → a stored-step check refuses it
    const next = matchTotpStep(secret, generateTotp(secret, { timestampMs: at + 30_000 }), { timestampMs: at + 30_000 })!;
    expect(next).toBeGreaterThan(first);
  });
});
