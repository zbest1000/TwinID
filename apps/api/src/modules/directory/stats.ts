import { sql } from 'drizzle-orm';
import { db } from '@twinid/db';

/**
 * What actually happened to removal requests, per broker. Computed on read from actions,
 * removal messages and verifications; returns counts and medians only, never whose they
 * were. Findings with any simulated (mock provider) verification are left out.
 */

export interface OutcomeStats {
  /** Requests that were sent, one per listing. */
  requests: number;
  brokerReplied: number;
  verifiedGone: number;
  /** 0–100, or null with no requests. */
  verifiedGonePct: number | null;
  medianDaysToRemoval: number | null;
  /** Of the listings verified gone, how many came back. */
  reappeared: number;
  reappearedPct: number | null;
  /** Sent more than 45 days ago and still there at the latest check. */
  stillPresentOverdue: number;
}

export const EMPTY_STATS: OutcomeStats = {
  requests: 0,
  brokerReplied: 0,
  verifiedGone: 0,
  verifiedGonePct: null,
  medianDaysToRemoval: null,
  reappeared: 0,
  reappearedPct: null,
  stillPresentOverdue: 0,
};

/** Below this many requests, users see no figures: too few to mean anything, or to stay anonymous. */
export const MIN_PUBLIC_REQUESTS = 5;

const pct = (n: number, of: number) => (of > 0 ? Math.round((100 * n) / of) : null);

export function toStats(r: {
  requests: number;
  replied: number;
  gone: number;
  reappeared: number;
  overdue: number;
  median_days: number | null;
}): OutcomeStats {
  return {
    requests: r.requests,
    brokerReplied: r.replied,
    verifiedGone: r.gone,
    verifiedGonePct: pct(r.gone, r.requests),
    medianDaysToRemoval: r.median_days === null ? null : Math.round(Number(r.median_days) * 10) / 10,
    reappeared: r.reappeared,
    reappearedPct: pct(r.reappeared, r.gone),
    stillPresentOverdue: r.overdue,
  };
}

export async function outcomeStats(sourceId?: string): Promise<Map<string, OutcomeStats>> {
  const rows = (await db.execute(sql`
    WITH sent AS (
      -- One row per listing: when its first request went out (mirrors removal-status.loader).
      SELECT f.source_id, f.id AS finding_id,
             min(COALESCE(m.sent_at, s.done_at, a.updated_at)) AS sent_at,
             bool_or(COALESCE(m.replied, false)) AS replied
      FROM actions a
      JOIN findings f ON f.id = a.finding_id
      LEFT JOIN LATERAL (
        SELECT min(received_at) FILTER (WHERE direction = 'outbound') AS sent_at,
               bool_or(direction = 'inbound') AS replied
        FROM removal_messages WHERE action_id = a.id
      ) m ON true
      LEFT JOIN LATERAL (SELECT max(completed_at) AS done_at FROM action_steps WHERE action_id = a.id) s ON true
      WHERE a.action_type = 'request_removal'
        AND a.action_status IN ('submitted','awaiting_response','responded','rejected','completed')
        AND f.source_id IS NOT NULL
        ${sourceId ? sql`AND f.source_id = ${sourceId}::uuid` : sql``}
        AND NOT EXISTS (
          SELECT 1 FROM evidence e
          WHERE e.finding_id = f.id AND e.evidence_type = 'verification_result' AND e.description LIKE '%SIMULATED%'
        )
      GROUP BY f.source_id, f.id
    ), outcome AS (
      SELECT sent.*, g.gone_at,
             EXISTS (SELECT 1 FROM verifications v
                     WHERE v.finding_id = sent.finding_id AND v.status = 'reappeared' AND v.checked_at > g.gone_at) AS came_back,
             l.status AS latest
      FROM sent
      LEFT JOIN LATERAL (SELECT min(checked_at) AS gone_at FROM verifications
                         WHERE finding_id = sent.finding_id AND status = 'verified_removed' AND checked_at >= sent.sent_at) g ON true
      LEFT JOIN LATERAL (SELECT status FROM verifications
                         WHERE finding_id = sent.finding_id ORDER BY checked_at DESC LIMIT 1) l ON true
    )
    SELECT source_id,
           count(*)::int AS requests,
           count(*) FILTER (WHERE replied)::int AS replied,
           count(gone_at)::int AS gone,
           count(*) FILTER (WHERE came_back)::int AS reappeared,
           count(*) FILTER (WHERE latest = 'still_present' AND sent_at < now() - interval '45 days')::int AS overdue,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (gone_at - sent_at)) / 86400) AS median_days
    FROM outcome GROUP BY source_id
  `)) as unknown as Array<Parameters<typeof toStats>[0] & { source_id: string }>;
  return new Map(rows.map((r) => [r.source_id, toStats(r)]));
}
