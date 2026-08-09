import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * TOTP (RFC 6238) + base32 (RFC 4648), implemented on node:crypto to avoid a
 * runtime dependency for the second auth factor. This is NOT password hashing —
 * that stays in the vetted argon2 library per §4.
 *
 * Defaults match what authenticator apps (Google Authenticator, 1Password, etc.)
 * expect: SHA-1, 6 digits, 30-second step.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(byteLength = 20): string {
  return base32Encode(randomBytes(byteLength));
}

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer {
  const clean = input.replace(/=+$/, '').toUpperCase().replace(/\s/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) throw new Error('Invalid base32 character');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

interface TotpOptions {
  digits?: number;
  stepSeconds?: number;
  timestampMs?: number;
}

export function generateTotp(secretBase32: string, opts: TotpOptions = {}): string {
  const digits = opts.digits ?? 6;
  const step = opts.stepSeconds ?? 30;
  // Counters are non-negative by definition; clamp so a negative drift window near
  // the epoch can't underflow the 64-bit counter encoding.
  const counter = Math.max(0, Math.floor((opts.timestampMs ?? Date.now()) / 1000 / step));
  return hotp(secretBase32, counter, digits);
}

function hotp(secretBase32: string, counter: number, digits: number): string {
  const key = base32Decode(secretBase32);
  const buf = Buffer.alloc(8);
  // 64-bit big-endian counter (high word is 0 for any realistic time).
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1]! & 0xf;
  const code =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return (code % 10 ** digits).toString().padStart(digits, '0');
}

/**
 * Verify a user-supplied code with a ±`window` step tolerance for clock drift.
 * Constant-time compare per candidate to avoid timing leaks.
 */
export function verifyTotp(
  secretBase32: string,
  token: string,
  opts: TotpOptions & { window?: number } = {},
): boolean {
  const digits = opts.digits ?? 6;
  const step = opts.stepSeconds ?? 30;
  const window = opts.window ?? 1;
  const cleaned = token.replace(/\s/g, '');
  if (cleaned.length !== digits) return false;
  const now = opts.timestampMs ?? Date.now();
  for (let w = -window; w <= window; w++) {
    const candidate = generateTotp(secretBase32, {
      digits,
      stepSeconds: step,
      timestampMs: now + w * step * 1000,
    });
    const a = Buffer.from(candidate);
    const b = Buffer.from(cleaned);
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  return false;
}

/** otpauth:// URI for QR provisioning in authenticator apps. */
export function buildOtpAuthUri(params: {
  secretBase32: string;
  accountName: string;
  issuer: string;
}): string {
  const label = encodeURIComponent(`${params.issuer}:${params.accountName}`);
  const query = new URLSearchParams({
    secret: params.secretBase32,
    issuer: params.issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}
