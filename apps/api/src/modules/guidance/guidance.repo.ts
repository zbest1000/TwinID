import { and, eq } from 'drizzle-orm';
import { db, schema } from '@twinid/db';

/** Per-identity completion of guidance-plan steps (guidance_step_completions). */

export async function completedSteps(identityId: string, topic: string): Promise<string[]> {
  const rows = await db
    .select({ stepId: schema.guidanceStepCompletions.stepId })
    .from(schema.guidanceStepCompletions)
    .where(
      and(
        eq(schema.guidanceStepCompletions.identityId, identityId),
        eq(schema.guidanceStepCompletions.topic, topic),
      ),
    );
  return rows.map((r) => r.stepId);
}

/** Idempotent: completing an already-completed step is a no-op. Returns true if a row was added. */
export async function markComplete(identityId: string, topic: string, stepId: string): Promise<boolean> {
  const rows = await db
    .insert(schema.guidanceStepCompletions)
    .values({ identityId, topic, stepId })
    .onConflictDoNothing()
    .returning({ id: schema.guidanceStepCompletions.id });
  return rows.length > 0;
}

/** Returns true if a completion was removed. */
export async function unmarkComplete(identityId: string, topic: string, stepId: string): Promise<boolean> {
  const rows = await db
    .delete(schema.guidanceStepCompletions)
    .where(
      and(
        eq(schema.guidanceStepCompletions.identityId, identityId),
        eq(schema.guidanceStepCompletions.topic, topic),
        eq(schema.guidanceStepCompletions.stepId, stepId),
      ),
    )
    .returning({ id: schema.guidanceStepCompletions.id });
  return rows.length > 0;
}
