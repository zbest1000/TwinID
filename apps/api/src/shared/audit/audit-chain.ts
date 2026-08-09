import { createHmac } from 'node:crypto';

/**
 * Tamper-evident audit chain (§6, §12).
 *
 * Each row's hash = HMAC-SHA256(key, prevHash + canonical(payload)). The key is
 * held by the application process (AUDIT_HMAC_KEY) and NOT by the database role,
 * so an actor who can only write the DB cannot recompute valid hashes to forge or
 * rewrite history (audit F18) — an unkeyed SHA-256 could be trivially recomputed.
 * The audit table is append-only: never UPDATE or DELETE rows.
 *
 * NOTE (residual): tail-truncation (deleting the most-recent rows) still verifies
 * over the surviving prefix. Detecting it needs an external high-water-mark anchor
 * (highest seq + rowHash written to an append-only store); tracked for the ops layer.
 */

// Read once at import. A dev default keeps local/CI deterministic; production
// requires a real value (enforced by config.ts fail-fast).
const AUDIT_HMAC_KEY = process.env.AUDIT_HMAC_KEY ?? 'dev-only-audit-hmac-key';

export interface AuditPayload {
  userId?: string | null;
  identityId?: string | null;
  actor: 'user' | 'admin' | 'system';
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  justification?: string | null; // required for admin break-glass
  createdAt: string; // ISO
}

function canonical(p: AuditPayload): string {
  // Stable key order so the hash is deterministic.
  return JSON.stringify({
    userId: p.userId ?? null,
    identityId: p.identityId ?? null,
    actor: p.actor,
    action: p.action,
    targetType: p.targetType ?? null,
    targetId: p.targetId ?? null,
    ipAddress: p.ipAddress ?? null,
    userAgent: p.userAgent ?? null,
    justification: p.justification ?? null,
    createdAt: p.createdAt,
  });
}

export function computeRowHash(prevHash: string | null, payload: AuditPayload): string {
  return createHmac('sha256', AUDIT_HMAC_KEY)
    .update((prevHash ?? '') + canonical(payload))
    .digest('hex');
}

/** Verify a contiguous, ordered slice of the audit chain. */
export function verifyChain(
  rows: Array<{ prevHash: string | null; rowHash: string; payload: AuditPayload }>,
): { valid: boolean; brokenAtIndex?: number } {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const expected = computeRowHash(row.prevHash, row.payload);
    if (expected !== row.rowHash) return { valid: false, brokenAtIndex: i };
    if (i > 0 && row.prevHash !== rows[i - 1]!.rowHash) {
      return { valid: false, brokenAtIndex: i };
    }
  }
  return { valid: true };
}
