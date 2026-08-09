import { createHash } from 'node:crypto';

/**
 * Tamper-evident audit chain (§6, §12).
 * Each row's hash = sha256(prevHash + canonical(payload)). The audit table is
 * append-only: never UPDATE or DELETE rows. To verify integrity, recompute the
 * chain from the first row and compare row hashes.
 */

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
  return createHash('sha256')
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
