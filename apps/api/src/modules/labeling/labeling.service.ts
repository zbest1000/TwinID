import { notFound } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { emitEvent } from '../../shared/events/analytics.js';
import { bandFor } from '@twinid/shared';
import type { ReqCtx } from '../auth/auth.service.js';
import * as repo from './labeling.repo.js';
import type { LabelFindingInput } from './labeling.schemas.js';

/**
 * Internal labeling tool + light eval harness (§9). Lets an admin / support agent
 * tag matching-engine output as true/false/ambiguous, then reports precision in the
 * HIGH confidence band so we can track matcher quality over time.
 */

const QUEUE_LIMIT = 50;

export interface QueueSignal {
  entityType: string;
  entityValue: string;
  confidence: number;
}

export interface QueueItem {
  findingId: string;
  title: string | null;
  sourceUrl: string;
  confidenceScore: number;
  confidenceBand: ReturnType<typeof bandFor>;
  riskScore: number;
  ownershipStatus: string;
  discoveredAt: Date;
  signals: QueueSignal[];
}

/** Findings awaiting a label, newest first, with their matched signals for context. */
export async function queue(limit = QUEUE_LIMIT): Promise<QueueItem[]> {
  const findings = await repo.unlabeledFindings(limit);
  const ids = findings.map((f) => f.id);
  const entities = await repo.entitiesForFindings(ids);

  const byFinding = new Map<string, QueueSignal[]>();
  for (const e of entities) {
    const list = byFinding.get(e.findingId) ?? [];
    list.push({ entityType: e.entityType, entityValue: e.entityValue, confidence: e.confidence });
    byFinding.set(e.findingId, list);
  }

  return findings.map((f) => ({
    findingId: f.id,
    title: f.title,
    sourceUrl: f.sourceUrl,
    confidenceScore: f.confidenceScore,
    confidenceBand: bandFor(f.confidenceScore),
    riskScore: f.riskScore,
    ownershipStatus: f.ownershipStatus,
    discoveredAt: f.discoveredAt,
    signals: byFinding.get(f.id) ?? [],
  }));
}

export async function label(
  userId: string,
  findingId: string,
  input: LabelFindingInput,
  ctx: ReqCtx,
): Promise<{ ok: true }> {
  const exists = await repo.findingExists(findingId);
  if (!exists) throw notFound('Finding not found.');

  await repo.insertLabel(findingId, userId, input);

  await writeAudit({
    userId,
    actor: 'admin',
    action: 'labeling.label',
    targetType: 'finding',
    targetId: findingId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  await emitEvent('finding_labeled', { userId, sessionId: ctx.sessionId }, {
    findingId,
    label: input.label,
  });

  return { ok: true };
}

export interface LabelMetrics {
  totalLabeled: number;
  counts: {
    truePositive: number;
    falsePositive: number;
    ambiguous: number;
  };
  highConfidence: {
    truePositive: number;
    falsePositive: number;
    precision: number | null;
  };
}

/** Light eval harness (§9): precision@high-confidence plus per-label counts. */
export async function metrics(): Promise<LabelMetrics> {
  const counts = await repo.labelCounts();
  const high = await repo.highConfidenceLabelCounts();

  const denominator = high.truePositive + high.falsePositive;
  const precision = denominator === 0
    ? null
    : Math.round((high.truePositive / denominator) * 100) / 100;

  return {
    totalLabeled: counts.total,
    counts: {
      truePositive: counts.truePositive,
      falsePositive: counts.falsePositive,
      ambiguous: counts.ambiguous,
    },
    highConfidence: {
      truePositive: high.truePositive,
      falsePositive: high.falsePositive,
      precision,
    },
  };
}
