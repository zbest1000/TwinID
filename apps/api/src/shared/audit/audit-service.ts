import { sql } from 'drizzle-orm';
import { db, schema } from '@twinid/db';
import { computeRowHash, type AuditPayload } from './audit-chain.js';

/**
 * Persists tamper-evident audit rows (§6, §12). Each write:
 *   1. takes a transaction-scoped advisory lock so the chain can't fork under
 *      concurrent writers,
 *   2. reads the current chain tail (highest seq),
 *   3. computes row_hash = sha256(prev_hash + canonical(payload)),
 *   4. appends the row.
 *
 * The audit table is append-only: this module only INSERTs. Never UPDATE/DELETE.
 */

// Arbitrary fixed key; all audit writers contend on the same lock.
const AUDIT_LOCK_KEY = 4_201_975;

export type AuditInput = Omit<AuditPayload, 'createdAt'> & { createdAt?: string };

export async function writeAudit(input: AuditInput): Promise<void> {
  const payload: AuditPayload = {
    ...input,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };

  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${AUDIT_LOCK_KEY})`);

    const tail = await tx
      .select({ rowHash: schema.auditLogs.rowHash })
      .from(schema.auditLogs)
      .orderBy(sql`${schema.auditLogs.seq} DESC`)
      .limit(1);

    const prevHash = tail[0]?.rowHash ?? null;
    const rowHash = computeRowHash(prevHash, payload);

    await tx.insert(schema.auditLogs).values({
      userId: payload.userId ?? null,
      identityId: payload.identityId ?? null,
      actor: payload.actor,
      action: payload.action,
      targetType: payload.targetType ?? null,
      targetId: payload.targetId ?? null,
      ipAddress: payload.ipAddress ?? null,
      userAgent: payload.userAgent ?? null,
      justification: payload.justification ?? null,
      prevHash,
      rowHash,
      createdAt: new Date(payload.createdAt),
    });
  });
}
