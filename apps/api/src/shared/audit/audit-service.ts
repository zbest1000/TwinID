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
//
// WHY THIS IS STILL ONE GLOBAL LOCK (reviewed; deliberately not changed):
// the chain's tamper evidence comes from there being exactly ONE total order in which
// every row commits to its predecessor. Each alternative considered trades that away
// or is not provably safe:
//   - Per-user / sharded chains: removes cross-user ordering, so whole users' histories
//     (or a shard) can be dropped or reordered without breaking any other chain, and
//     multiplies the tail-truncation problem (one external anchor per chain).
//   - Folding the lock and the tail read into one statement: under READ COMMITTED the
//     statement snapshot is taken BEFORE the lock is granted, so a waiter would read a
//     stale tail and fork the chain.
//   - Optimistic insert with a UNIQUE(prev_hash) retry loop: needs a schema change and
//     turns contention into retries rather than removing it.
//   - In-process batching (one lock + one multi-row INSERT per batch): relies on
//     sequence values being assigned in VALUES order, which Postgres does not
//     guarantee, and makes one bad row fail every writer batched with it.
// The critical section is already minimal — lock, one indexed tail read, one insert,
// commit (the HMAC is computed in-process; the key never reaches the DB) — and audit
// writes are a few per user action. If audit throughput ever becomes the bottleneck,
// the safe fix is a single dedicated writer (queue consumer) appending in order, not
// a finer-grained lock.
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
