import { badRequest, notFound } from '../../shared/http/errors.js';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as repo from './admin.repo.js';
import type { BreakGlassInput, UpdateSourceInput } from './admin.schemas.js';

/**
 * Admin module (§17). Every entry point is gated by requireRole(req, 'admin') in
 * the routes. The metrics endpoint returns anonymized counts only — no personal
 * content. Break-glass access is logged with a required justification AND surfaced
 * to the affected user via an alert (§12 transparency).
 */

export async function listJobs() {
  return repo.listJobs();
}

export async function listSources() {
  return repo.listSources();
}

export async function updateSource(id: string, input: UpdateSourceInput, ctx: ReqCtx) {
  const existing = await repo.getSource(id);
  if (!existing) throw notFound('Source not found.');

  const updated = await repo.updateSource(id, {
    healthStatus: input.healthStatus,
    recheckIntervalDays: input.recheckIntervalDays,
  });
  if (!updated) throw notFound('Source not found.');

  await writeAudit({
    actor: 'admin',
    action: 'admin.source_update',
    targetType: 'source_registry',
    targetId: id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  return updated;
}

export async function listEscalations() {
  return repo.listEscalations();
}

export interface AdminMetrics {
  users: number;
  identities: number;
  findings: number;
  jobs: number;
  funnel: Array<{ eventName: string; count: number }>;
}

export async function metrics(): Promise<AdminMetrics> {
  const [users, identities, findings, jobs, funnel] = await Promise.all([
    repo.userCount(),
    repo.identityCount(),
    repo.findingCount(),
    repo.jobCount(),
    repo.funnelCounts(),
  ]);
  return { users, identities, findings, jobs, funnel };
}

export async function breakGlass(
  adminUserId: string,
  input: BreakGlassInput,
  ctx: ReqCtx,
): Promise<{ ok: true }> {
  const justification = input.justification.trim();
  if (!justification) {
    throw badRequest('A justification is required for break-glass access.');
  }

  // §12: log the privileged access with its justification on the tamper-evident chain.
  await writeAudit({
    userId: adminUserId,
    actor: 'admin',
    action: 'admin.break_glass',
    targetType: 'user',
    targetId: input.targetUserId,
    justification,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  // §12: notify the affected user that a support agent accessed their account.
  const title = 'A support agent accessed your account';
  const message = `A TwinID support agent accessed your account. Reason: ${justification}`;
  assertNoRemovalGuarantee(title);
  assertNoRemovalGuarantee(message);
  await repo.notifyTargetOfAccess(input.targetUserId, title, message);

  await emitEvent('admin_break_glass', { userId: adminUserId, sessionId: ctx.sessionId }, {
    targetUserId: input.targetUserId,
  });

  return { ok: true };
}
