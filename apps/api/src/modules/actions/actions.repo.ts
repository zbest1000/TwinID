import { and, asc, desc, eq } from 'drizzle-orm';
import { db, schema } from '@twinid/db';

/** DB access for actions, action steps, evidence, and verification records. */

export async function createAction(findingId: string, actionType: string) {
  const rows = await db
    .insert(schema.actions)
    .values({ findingId, actionType: actionType as never, actionStatus: 'drafted' })
    .returning();
  return rows[0]!;
}

export async function insertSteps(
  actionId: string,
  steps: Array<{ title: string; instructions: string }>,
) {
  if (steps.length === 0) return;
  await db.insert(schema.actionSteps).values(
    steps.map((s, i) => ({ actionId, stepOrder: i + 1, title: s.title, instructions: s.instructions })),
  );
}

export async function listSteps(actionId: string) {
  return db
    .select()
    .from(schema.actionSteps)
    .where(eq(schema.actionSteps.actionId, actionId))
    .orderBy(asc(schema.actionSteps.stepOrder));
}

export async function getStep(stepId: string) {
  const rows = await db.select().from(schema.actionSteps).where(eq(schema.actionSteps.id, stepId)).limit(1);
  return rows[0] ?? null;
}

export async function completeStep(stepId: string) {
  await db
    .update(schema.actionSteps)
    .set({ status: 'done', completedAt: new Date(), updatedAt: new Date() })
    .where(eq(schema.actionSteps.id, stepId));
}

export async function getAction(id: string) {
  const rows = await db.select().from(schema.actions).where(eq(schema.actions.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function setActionStatus(id: string, status: string, approved?: boolean) {
  await db
    .update(schema.actions)
    .set({
      actionStatus: status,
      ...(approved === undefined ? {} : { userApproved: approved }),
      updatedAt: new Date(),
    })
    .where(eq(schema.actions.id, id));
}

/** Actions for an identity, joined to their finding (newest first). */
export async function listForIdentity(identityId: string) {
  return db
    .select({ action: schema.actions, finding: schema.findings })
    .from(schema.actions)
    .innerJoin(schema.findings, eq(schema.actions.findingId, schema.findings.id))
    .where(eq(schema.findings.identityId, identityId))
    .orderBy(desc(schema.actions.createdAt))
    .limit(100);
}

export async function actionForFinding(findingId: string) {
  const rows = await db
    .select()
    .from(schema.actions)
    .where(eq(schema.actions.findingId, findingId))
    .orderBy(desc(schema.actions.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

// ── Evidence ────────────────────────────────────────────────────────────────

export async function insertEvidence(input: {
  findingId: string;
  actionId: string | null;
  evidenceType: string;
  storageUrl: string;
  hash: string;
  description?: string | null;
}) {
  const rows = await db
    .insert(schema.evidence)
    .values({
      findingId: input.findingId,
      actionId: input.actionId,
      evidenceType: input.evidenceType as never,
      storageUrl: input.storageUrl,
      hash: input.hash,
      description: input.description ?? null,
    })
    .returning();
  return rows[0]!;
}

export async function listEvidenceForFinding(findingId: string) {
  return db
    .select()
    .from(schema.evidence)
    .where(eq(schema.evidence.findingId, findingId))
    .orderBy(desc(schema.evidence.capturedAt));
}

// ── Verification ──────────────────────────────────────────────────────────────

export async function insertVerification(input: {
  findingId: string;
  status: string;
  httpStatus: number | null;
  identifyingTextPresent: boolean | null;
  searchSnippetPresent: boolean | null;
}) {
  const rows = await db
    .insert(schema.verifications)
    .values({
      findingId: input.findingId,
      status: input.status as never,
      httpStatus: input.httpStatus,
      identifyingTextPresent: input.identifyingTextPresent,
      searchSnippetPresent: input.searchSnippetPresent,
    })
    .returning();
  return rows[0]!;
}

export async function latestVerification(findingId: string) {
  const rows = await db
    .select()
    .from(schema.verifications)
    .where(eq(schema.verifications.findingId, findingId))
    .orderBy(desc(schema.verifications.checkedAt))
    .limit(1);
  return rows[0] ?? null;
}

export async function evidenceForActions(identityId: string) {
  return db
    .select({ evidence: schema.evidence })
    .from(schema.evidence)
    .innerJoin(schema.findings, eq(schema.evidence.findingId, schema.findings.id))
    .where(and(eq(schema.findings.identityId, identityId)));
}
