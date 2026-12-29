import { config } from '../../config.js';
import { notFound } from '../../shared/http/errors.js';
import { assertNoRemovalGuarantee } from '../../shared/guardrails.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import { dispatcher, QUEUE } from '../../shared/jobs/dispatcher.js';
import { getEmailProvider } from '../../shared/providers/factory.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as identityRepo from '../identity/identity.repo.js';
import * as discoveryService from '../discovery/discovery.service.js';
import * as repo from './monitoring.repo.js';
import { renderAlertEmail, type AlertEmailItem } from './alert-email.js';
import { describeError, runOutcome } from './schedule.js';

/**
 * Weekly monitoring (§ feature #13): re-runs discovery on a cadence and raises an
 * alert (in-app row + one email per run) when NEW exposures surface. MVP supports a
 * single weekly rule per identity.
 */

/** Who started a run. Scheduled runs are audited as actor 'system', not 'user'. */
export type RunTrigger = 'user' | 'monitoring';

/**
 * Request context for scheduler-initiated work: no session, no client IP and no user
 * agent. (Verification takes the actor from its explicit `triggeredBy` option, not
 * from this context.)
 */
export const SYSTEM_CTX: ReqCtx = { sessionId: undefined, ipAddress: null, userAgent: null };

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
  /** Why the last automatic run failed, if it did (cleared by the next success). */
  lastError: string | null;
  consecutiveFailures: number;
}

function toRuleView(rule: {
  id: string;
  ruleType: string;
  frequency: string;
  enabled: boolean;
  lastRunAt: Date | null;
  nextRunAt: Date | null;
  lastError?: string | null;
  consecutiveFailures?: number | null;
}): MonitoringRuleView {
  return {
    id: rule.id,
    ruleType: rule.ruleType,
    frequency: rule.frequency,
    enabled: rule.enabled,
    lastRunAt: rule.lastRunAt,
    nextRunAt: rule.nextRunAt,
    lastError: rule.lastError ?? null,
    consecutiveFailures: rule.consecutiveFailures ?? 0,
  };
}

/** Ensure a weekly monitoring rule exists for the user's identity, creating it if missing. */
export async function getRule(userId: string): Promise<MonitoringRuleView> {
  const identity = await ownIdentity(userId);
  return toRuleView(await repo.ensureRuleForIdentity(identity.id));
}

/**
 * Email the user about alerts raised by ONE run (batched into a single message).
 * Best-effort: the alert rows are the source of truth, so a failed send (ESP down,
 * guardrail trip) is reported to the caller as `false` and never fails the run.
 */
export async function sendAlertEmail(userId: string, items: AlertEmailItem[]): Promise<boolean> {
  if (items.length === 0) return false;
  try {
    const contact = await repo.getUserContact(userId);
    if (!contact || contact.accountStatus !== 'active' || contact.deletedAt) return false;
    await getEmailProvider().send(renderAlertEmail(contact.email, items, config.webBaseUrl));
    await emitEvent('alert_email_sent', { userId }, { alerts: items.length });
    return true;
  } catch {
    return false;
  }
}

export interface MonitoringRunResult {
  newFindings: number;
  alertCreated: boolean;
  alertEmailSent: boolean;
  nextRunAt: Date;
}

/**
 * Run monitoring for one user: re-scan, raise an alert + email if anything new
 * surfaced, and ALWAYS record the outcome on the rule — a run that throws (consent
 * revoked, provider outage) still advances nextRunAt and records lastError /
 * consecutiveFailures, so a failing rule waits for its next window instead of being
 * retried on every sweep tick. The original error is rethrown for the caller.
 */
export async function runMonitoring(
  userId: string,
  ctx: ReqCtx,
  trigger: RunTrigger = 'user',
): Promise<MonitoringRunResult> {
  const identity = await ownIdentity(userId);
  const rule = await repo.ensureRuleForIdentity(identity.id);
  const actor = trigger === 'monitoring' ? 'system' : 'user';

  let failed = false;
  let failure: unknown;
  let newFindings = 0;
  let alertCreated = false;
  let alertEmailSent = false;
  // DB clock skew margin: alerts are stamped by Postgres, `startedAt` by this process.
  const startedAt = new Date(Date.now() - 5_000);
  try {
    // Reuse the discovery pipeline synchronously; `found` is the count of NEW findings
    // this run. scanNow runs the scan in-process (we're already in a job/worker context).
    // triggeredBy tells discovery to audit a scheduled rescan as the system and to keep
    // it out of the user activation funnel.
    const summary = await discoveryService.scanNow(userId, ctx, { triggeredBy: trigger });
    newFindings = summary.found;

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

    // ONE email for everything this run raised: the new-findings alert above plus
    // any alert the scan itself created (e.g. a removed listing found again).
    const raised = await repo.listAlertsSince(identity.id, startedAt);
    if (raised.length > 0) alertEmailSent = await sendAlertEmail(userId, raised);
  } catch (err) {
    failed = true;
    failure = err ?? new Error('monitoring failed');
  }

  // Always reached (the catch above swallows nothing it doesn't rethrow below): this
  // is the `finally` that keeps a failing rule from staying due forever.
  const outcome = runOutcome(
    new Date(),
    rule.frequency,
    rule.consecutiveFailures,
    failed ? failure : undefined,
  );
  await repo.recordRunOutcome(rule.id, outcome);

  await writeAudit({
    userId,
    identityId: identity.id,
    actor,
    action: failed ? 'monitoring.run_failed' : 'monitoring.run',
    targetType: 'monitoring_rule',
    targetId: rule.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
    // Error detail lives on the rule (lastError), not in the unerasable audit chain.
  });
  await emitEvent('monitoring_run', { userId, sessionId: ctx.sessionId }, {
    trigger,
    failed,
    newFindings,
    alertCreated,
    alertEmailSent,
  });

  if (failed) throw failure;
  return { newFindings, alertCreated, alertEmailSent, nextRunAt: outcome.nextRunAt };
}

export interface ScheduledRunPayload {
  ruleId: string;
}

export type ScheduledRunResult =
  | { status: 'skipped'; reason: 'rule_missing' | 'rule_disabled' | 'account_inactive' }
  | ({ status: 'completed' } & MonitoringRunResult);

/**
 * One scheduled run for one (already claimed) rule — the per-rule job the sweep fans
 * out in redis mode, and what the inline sweep calls directly. Skips rules whose
 * account is no longer active (suspended / deletion pending) without counting it as
 * a failure. Throws when the run itself fails, so BullMQ keeps a failed-job record.
 */
export async function runScheduledRule(payload: ScheduledRunPayload): Promise<ScheduledRunResult> {
  const owner = await repo.getRuleOwner(payload.ruleId);
  if (!owner) return { status: 'skipped', reason: 'rule_missing' };
  if (!owner.enabled) return { status: 'skipped', reason: 'rule_disabled' };
  if (owner.accountStatus !== 'active' || owner.deletedAt) {
    return { status: 'skipped', reason: 'account_inactive' };
  }
  const result = await runMonitoring(owner.userId, SYSTEM_CTX, 'monitoring');
  return { status: 'completed', ...result };
}

export interface MonitoringSweepResult {
  /** Rules claimed this tick. */
  swept: number;
  /** Rules handed to per-rule jobs (redis mode). */
  enqueued: number;
  /** Runs completed in-process (inline mode). */
  completed: number;
  skipped: number;
  alerts: number;
  /** Rules auto-created for identities that had a completed scan but no rule. */
  backfilled: number;
  errors: string[];
}

/**
 * Scheduler entrypoint: claim every due rule and run it.
 *   - redis mode: FAN OUT one `monitoring-run` job per rule (single attempt, deduped
 *     by rule + due time) so one slow or failing scan can't hold up the others and a
 *     scan is never repeated by a queue retry.
 *   - inline mode: run sequentially in-process, capped per tick (INLINE_SWEEP_BATCH)
 *     so the API isn't tied up; the remainder is picked up on the next tick.
 * claimDueRules advances nextRunAt BEFORE anything runs and skips inactive accounts,
 * so a rule whose run throws is not picked up again until its next window.
 */
export async function sweepDueMonitoring(now: Date = new Date()): Promise<MonitoringSweepResult> {
  const fanOut = config.jobs.mode === 'redis';
  const result: MonitoringSweepResult = {
    swept: 0,
    enqueued: 0,
    completed: 0,
    skipped: 0,
    alerts: 0,
    backfilled: 0,
    errors: [],
  };

  try {
    result.backfilled = await repo.ensureRulesForScannedIdentities();
  } catch (err) {
    result.errors.push(`backfill: ${describeError(err)}`);
  }

  const due = await repo.claimDueRules(
    now,
    fanOut ? config.jobs.redisSweepBatch : config.jobs.inlineSweepBatch,
  );
  result.swept = due.length;

  for (const rule of due) {
    try {
      if (fanOut) {
        await dispatcher.dispatch(
          QUEUE.monitoringRun,
          { ruleId: rule.ruleId } satisfies ScheduledRunPayload,
          { jobId: `monitoring-run_${rule.ruleId}_${rule.dueAt.getTime()}` },
        );
        result.enqueued++;
        continue;
      }
      const run = await runScheduledRule({ ruleId: rule.ruleId });
      if (run.status === 'skipped') {
        result.skipped++;
      } else {
        result.completed++;
        if (run.alertCreated) result.alerts++;
      }
    } catch (err) {
      result.errors.push(`${rule.ruleId}: ${describeError(err)}`);
      // An enqueue failure means the run never started: give the claim back.
      if (fanOut) await repo.releaseClaim(rule.ruleId, rule.dueAt).catch(() => undefined);
    }
  }
  return result;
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
