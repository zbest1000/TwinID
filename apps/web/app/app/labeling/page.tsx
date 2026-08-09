'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../../lib/auth-context';
import { api, ApiError } from '../../../lib/api';
import { Alert } from '../../../components/ui/alert';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { EmptyState } from '../../../components/ui/empty-state';
import { LoadingRows } from '../../../components/ui/skeleton';
import { cn, safeHref } from '../../../lib/utils';

// Local types — mirror the labeling API responses (camelCase end-to-end).
type Label = 'true_positive' | 'false_positive' | 'ambiguous';
type ConfidenceBand = 'very_high' | 'high' | 'medium' | 'low';

interface QueueSignal {
  entityType: string;
  entityValue: string;
  confidence: number;
}

interface QueueItem {
  findingId: string;
  title: string | null;
  sourceUrl: string;
  confidenceScore: number;
  confidenceBand: ConfidenceBand;
  riskScore: number;
  ownershipStatus: string;
  discoveredAt: string;
  signals: QueueSignal[];
}

interface LabelMetrics {
  totalLabeled: number;
  counts: { truePositive: number; falsePositive: number; ambiguous: number };
  highConfidence: { truePositive: number; falsePositive: number; precision: number | null };
}

const STAFF_ROLES = ['admin', 'support_agent'];

type ScoreTone = 'success' | 'warning' | 'danger' | 'neutral';

// Confidence: higher is better. Risk: higher is worse — same scale, inverted meaning.
function confidenceTone(score: number): ScoreTone {
  if (score >= 80) return 'success';
  if (score >= 50) return 'warning';
  return 'danger';
}

function riskTone(score: number): ScoreTone {
  if (score >= 70) return 'danger';
  if (score >= 40) return 'warning';
  return 'neutral';
}

export default function LabelingPage() {
  const { user } = useAuth();
  const isStaff = STAFF_ROLES.includes(user.role);

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [metrics, setMetrics] = useState<LabelMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const [q, m] = await Promise.all([
        api.get<QueueItem[]>('/labeling/queue'),
        api.get<LabelMetrics>('/labeling/metrics'),
      ]);
      setQueue(q ?? []);
      setMetrics(m ?? null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load the labeling queue.');
      setQueue([]);
      setMetrics(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isStaff) {
      setLoading(false);
      return;
    }
    void refresh();
  }, [isStaff, refresh]);

  async function applyLabel(findingId: string, label: Label) {
    setPending(findingId);
    setError(null);
    try {
      await api.post(`/labeling/${findingId}/label`, { label });
      await refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the label.');
    } finally {
      setPending(null);
    }
  }

  if (!isStaff) {
    return (
      <Alert tone="warning" title="Internal tool">
        The labeling tool is available to TwinID staff only.
      </Alert>
    );
  }

  const precision = metrics?.highConfidence.precision;
  const precisionPct =
    precision === null || precision === undefined ? null : Math.round(precision * 100);
  const precisionLabel = precisionPct === null ? '—' : `${precisionPct}%`;
  const precisionTone: ScoreTone =
    precisionPct === null ? 'neutral' : precisionPct >= 80 ? 'success' : precisionPct >= 50 ? 'warning' : 'danger';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Labeling</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Review matching-engine output and tag each finding. Labels feed the evaluation harness
          that tracks matcher precision over time.
        </p>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Total labeled" value={metrics?.totalLabeled ?? 0} />
        <Kpi label="True positive" value={metrics?.counts.truePositive ?? 0} accent="success" />
        <Kpi label="False positive" value={metrics?.counts.falsePositive ?? 0} accent="danger" />
        <Kpi label="Ambiguous" value={metrics?.counts.ambiguous ?? 0} />
      </div>

      {/* Precision track */}
      <Card>
        <CardHeader>
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <CardTitle>Precision @ high confidence</CardTitle>
              <CardDescription>
                True positives ÷ (true + false positives) among labeled findings scoring 80 or higher.
              </CardDescription>
            </div>
            <p className={cn('shrink-0 text-2xl font-bold tabular-nums tracking-tight', toneText(precisionTone))}>
              {precisionLabel}
            </p>
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={precisionPct ?? 0}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Precision at high confidence"
          >
            <div
              className={cn('h-full transition-all', toneBar(precisionTone))}
              style={{ width: `${precisionPct ?? 0}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {metrics
              ? `${metrics.highConfidence.truePositive} TP / ${metrics.highConfidence.falsePositive} FP at high confidence`
              : 'No high-confidence labels yet.'}
          </p>
        </CardContent>
      </Card>

      {/* Triage queue */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Unlabeled queue</CardTitle>
            {!loading && queue.length > 0 && (
              <Badge tone="primary" glyph={false}>
                {queue.length}
              </Badge>
            )}
          </div>
          <CardDescription>Findings that have not been labeled yet, newest first.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-4">
              <LoadingRows variant="list" />
            </div>
          ) : queue.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="Nothing left to label"
                description="The triage queue is empty. New matcher output will show up here as scans complete."
              />
            </div>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {queue.map((item) => (
                <li key={item.findingId} className="px-4 py-3 hover:bg-muted/60">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{item.title ?? 'Untitled finding'}</p>
                      <a
                        href={safeHref(item.sourceUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block truncate text-xs text-primary hover:underline"
                      >
                        {item.sourceUrl}
                      </a>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Badge tone={confidenceTone(item.confidenceScore)} glyph={false}>
                        Conf {item.confidenceScore}
                      </Badge>
                      <Badge tone={riskTone(item.riskScore)} glyph={false}>
                        Risk {item.riskScore}
                      </Badge>
                    </div>
                  </div>

                  {item.signals.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-muted-foreground">Matched signals</span>
                      {item.signals.map((s, i) => (
                        <Badge key={`${item.findingId}-${i}`} tone="neutral" glyph={false}>
                          {s.entityType}: {s.entityValue}
                        </Badge>
                      ))}
                    </div>
                  )}

                  {/* Segmented True | Ambiguous | False — one dense row */}
                  <div className="mt-3 inline-flex overflow-hidden rounded-md border border-border">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="rounded-none text-success hover:bg-success/10 hover:text-success"
                      disabled={pending === item.findingId}
                      loading={pending === item.findingId}
                      onClick={() => applyLabel(item.findingId, 'true_positive')}
                    >
                      True
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="rounded-none border-x border-border"
                      disabled={pending === item.findingId}
                      onClick={() => applyLabel(item.findingId, 'ambiguous')}
                    >
                      Ambiguous
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="rounded-none text-destructive hover:bg-destructive/10 hover:text-destructive"
                      disabled={pending === item.findingId}
                      onClick={() => applyLabel(item.findingId, 'false_positive')}
                    >
                      False
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Kpi({
  label,
  value,
  accent,
}: {
  label: string;
  value: number | string;
  accent?: 'danger' | 'success';
}) {
  const accentColor = accent === 'danger' ? 'text-destructive' : accent === 'success' ? 'text-success' : '';
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn('mt-1 text-2xl font-bold tabular-nums tracking-tight', accentColor)}>{value}</p>
    </div>
  );
}

function toneText(tone: ScoreTone): string {
  switch (tone) {
    case 'success':
      return 'text-success';
    case 'warning':
      return 'text-warning-foreground';
    case 'danger':
      return 'text-destructive';
    default:
      return 'text-foreground';
  }
}

function toneBar(tone: ScoreTone): string {
  switch (tone) {
    case 'success':
      return 'bg-success';
    case 'warning':
      return 'bg-warning';
    case 'danger':
      return 'bg-destructive';
    default:
      return 'bg-primary';
  }
}
