import { createHash, randomBytes } from 'node:crypto';

/**
 * Opaque bearer tokens (sessions, email-verify, password-reset). We hand the raw
 * token to the user (cookie / email link) and persist only its SHA-256 hash, so a
 * database read can never reconstruct a live credential.
 */

export function generateToken(byteLength = 32): string {
  return randomBytes(byteLength).toString('base64url');
}

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}
