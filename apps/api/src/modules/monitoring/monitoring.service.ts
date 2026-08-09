import { notFound } from '../../shared/http/errors.js';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as identityRepo from '../identity/identity.repo.js';
import * as discoveryService from '../discovery/discovery.service.js';
import * as repo from './monitoring.repo.js';

/**
 * Weekly monitoring (§ feature #13): re-runs discovery on a cadence and raises an
 * alert when NEW exposures surface. MVP supports a single weekly rule per identity.
 */

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

async function ownIdentity(userId: string) {
  const identity = await identityRepo.getByUserId(userId);
  if (!identity) throw notFound('Create your identity profile before monitoring.');
  return identity;
}

export interface MonitoringRuleView {
  id: string;
  ruleType: string;
  frequency: string;
  enabled: boolean;
  lastRunAt: Date | null;
  nextRunAt: Date | null;
}

function toRuleView(rule: {
  id: string;
  ruleType: string;
  frequency: string;
  enabled: boolean;
  lastRunAt: Date | null;
  nextRunAt: Date | null;
}): MonitoringRuleView {
  return {
    id: rule.id,
    ruleType: rule.ruleType,
    frequency: rule.frequency,
    enabled: rule.enabled,
    lastRunAt: rule.lastRunAt,
    nextRunAt: rule.nextRunAt,
  };
}

/** Ensure a weekly monitoring rule exists for the user's identity, creating it if missing. */
export async function getRule(userId: string): Promise<MonitoringRuleView> {
  const identity = await ownIdentity(userId);
  const existing = await repo.getRule(identity.id);
  const rule = existing ?? (await repo.createRule(identity.id));
  return toRuleView(rule);
}

export interface MonitoringRunResult {
  newFindings: number;
  alertCreated: boolean;
  nextRunAt: Date;
}

export async function runMonitoring(userId: string, ctx: ReqCtx): Promise<MonitoringRunResult> {
  const identity = await ownIdentity(userId);
  const existing = await repo.getRule(identity.id);
  const rule = existing ?? (await repo.createRule(identity.id));

  // Reuse the discovery pipeline synchronously; `found` is the count of NEW findings
  // this run. scanNow runs the scan in-process (we're already in a job/worker context).
  const summary = await discoveryService.scanNow(userId, ctx);
  const newFindings = summary.found;

  let alertCreated = false;
  if (newFindings > 0) {
    const noun = newFindings === 1 ? 'exposure' : 'exposures';
    const title = `${newFindings} new ${noun} found`;
    const message = `Your weekly check surfaced ${newFindings} new ${noun}. Review them to decide what to do next.`;
    // §3 guardrail: never promise removal in user-facing copy.
    assertNoRemovalGuarantee(title);
    assertNoRemovalGuarantee(message);
    await repo.insertAlert({
      identityId: identity.id,
      alertType: 'new_findings',
      severity: 'warning',
      title,
      message,
    });
    alertCreated = true;
  }

  const now = new Date();
  const nextRunAt = new Date(now.getTime() + WEEK_MS);
  await repo.updateRunTimes(rule.id, now, nextRunAt);

  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'monitoring.run',
    targetType: 'monitoring_rule',
    targetId: rule.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await emitEvent('monitoring_run', { userId, sessionId: ctx.sessionId }, {
    newFindings,
    alertCreated,
  });

  return { newFindings, alertCreated, nextRunAt };
}

/**
 * Scheduler entrypoint (audit F04): run every monitoring rule that is due. Called by
 * the worker's repeatable job. Per-user failures are isolated + collected so one bad
 * account can't stall the whole sweep. runMonitoring advances each rule's nextRunAt,
 * so a rule won't be picked up again until its next weekly window.
 */
export async function sweepDueMonitoring(): Promise<{ swept: number; alerts: number; errors: string[] }> {
  const now = new Date();
  const due = await repo.listDueRules(now);
  const systemCtx: ReqCtx = { sessionId: undefined, ipAddress: null, userAgent: 'scheduler' };
  let alerts = 0;
  const errors: string[] = [];
  for (const rule of due) {
    try {
      const result = await runMonitoring(rule.userId, systemCtx);
      if (result.alertCreated) alerts++;
    } catch (err) {
      errors.push(`${rule.userId}: ${err instanceof Error ? err.message : 'monitoring failed'}`);
    }
  }
  return { swept: due.length, alerts, errors };
}

export interface AlertView {
  id: string;
  alertType: string;
  severity: string;
  title: string;
  message: string | null;
  readAt: Date | null;
  createdAt: Date;
}

function toAlertView(alert: {
  id: string;
  alertType: string;
  severity: string;
  title: string;
  message: string | null;
  readAt: Date | null;
  createdAt: Date;
}): AlertView {
  return {
    id: alert.id,
    alertType: alert.alertType,
    severity: alert.severity,
    title: alert.title,
    message: alert.message,
    readAt: alert.readAt,
    createdAt: alert.createdAt,
  };
}

export async function listAlerts(userId: string): Promise<AlertView[]> {
  const identity = await ownIdentity(userId);
  const rows = await repo.listAlertsByIdentity(identity.id);
  return rows.map(toAlertView);
}

export async function markRead(userId: string, alertId: string, ctx: ReqCtx): Promise<AlertView> {
  const identity = await ownIdentity(userId);
  const alert = await repo.getAlert(identity.id, alertId);
  if (!alert) throw notFound('Alert not found.');

  // Idempotent: only write if not already read.
  const updated = alert.readAt ? alert : await repo.markAlertRead(alert.id);

  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'alert.read',
    targetType: 'alert',
    targetId: alert.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  return toAlertView(updated);
}
