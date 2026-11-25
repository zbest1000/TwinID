'use client';

import * as React from 'react';
import type { LabelMetrics } from '../../../../lib/api';
import { CONFIDENCE_BANDS } from '../../../../lib/severity';
import { Alert } from '../../../../components/ui/alert';
import { Badge } from '../../../../components/ui/badge';
import { Button } from '../../../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../components/ui/card';
import { ProgressBar } from '../../../../components/ui/progress-bar';
import { Skeleton } from '../../../../components/ui/skeleton';

/** "High confidence" = the shared High band's lower bound (80), same cut the API uses. */
export const HIGH_CONFIDENCE_MIN = CONFIDENCE_BANDS.find((b) => b.band === 'high')?.min ?? 80;
/** §9 target: precision ≥ 0.92 at confidence ≥ 80 (packages/shared/src/benchmark.ts). */
export const PRECISION_TARGET = 0.92;
/** Below this many true+false labels a percentage would mislead. */
export const MIN_SAMPLE = 30;

/** Wilson score interval (95%) for a binomial proportion. */
function wilson(successes: number, n: number): [number, number] {
  if (n === 0) return [0, 1];
  const z = 1.96;
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

const pct = (v: number) => `${(v * 100).toFixed(v >= 0.995 || v < 0.1 ? 0 : 1)}%`;

export function PrecisionPanel({
  metrics,
  loading,
  error,
  onRetry,
}: {
  metrics: LabelMetrics | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Precision at high confidence</CardTitle>
        <CardDescription>
          Of labeled findings scoring {HIGH_CONFIDENCE_MIN}+, the share that were the same person. Target ≥ {Math.round(PRECISION_TARGET * 100)}%.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && !metrics ? (
          <Alert
            tone="error"
            title="Could not load metrics"
            action={
              <Button size="sm" variant="outline" onClick={onRetry}>
                Try again
              </Button>
            }
          >
            {error}
          </Alert>
        ) : loading || !metrics ? (
          <div className="space-y-2" role="status" aria-label="Loading metrics">
            <Skeleton className="h-8 w-24" />
            <Skeleton className="h-1.5 w-full" />
            <Skeleton className="h-3 w-40" />
          </div>
        ) : (
          <Body m={metrics} stale={error} />
        )}
      </CardContent>
    </Card>
  );
}

function Body({ m, stale }: { m: LabelMetrics; stale: string | null }) {
  const tp = m.highConfidence.truePositive;
  const fp = m.highConfidence.falsePositive;
  const n = tp + fp;
  const enough = n >= MIN_SAMPLE;
  const precision = n ? tp / n : null;
  const [lo, hi] = wilson(tp, n);
  const pass = precision !== null && precision >= PRECISION_TARGET;
  const conclusive = enough && (lo >= PRECISION_TARGET || hi < PRECISION_TARGET);

  return (
    <>
      {stale && (
        <p role="alert" className="text-xs text-critical">
          Refresh failed: {stale} Showing the last loaded numbers.
        </p>
      )}
      {!enough ? (
        <div className="space-y-2">
          <p className="text-base font-semibold text-foreground">Not enough labels yet</p>
          <p className="text-13 text-muted-foreground">
            <span className="font-mono text-foreground">{n}</span> of <span className="font-mono text-foreground">{MIN_SAMPLE}</span> high-confidence
            same/different labels needed before precision means anything. “Can&apos;t tell” labels don&apos;t count.
          </p>
          <ProgressBar value={n} max={MIN_SAMPLE} tone="neutral" label="High-confidence labels collected" valueText={`${n} of ${MIN_SAMPLE}`} />
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-end justify-between gap-3">
            <p className="font-mono text-display font-medium text-foreground">{pct(precision!)}</p>
            {pass ? <Badge tone="success">Meets target</Badge> : <Badge tone="danger">Below target</Badge>}
          </div>
          <PrecisionScale value={precision!} lo={lo} hi={hi} />
          <p className="text-xs text-muted-foreground">
            95% range <span className="font-mono text-foreground">{pct(lo)}–{pct(hi)}</span> from <span className="font-mono text-foreground">{n}</span> labels.
            {!conclusive && ' Not yet conclusive: the range crosses the target, so keep labeling.'}
          </p>
        </div>
      )}

      <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-md border border-border bg-border text-center">
        {[
          ['Same', tp],
          ['Different', fp],
          ['Sample', n],
        ].map(([k, v]) => (
          <div key={k as string} className="bg-surface-1 px-2 py-2">
            <dt className="text-2xs text-subtle-foreground">{k} ({HIGH_CONFIDENCE_MIN}+)</dt>
            <dd className="font-mono text-sm text-foreground">{v as number}</dd>
          </div>
        ))}
      </dl>

      <div className="border-t border-border pt-3">
        <p className="label-caps mb-1.5">All labels, every confidence</p>
        <dl className="grid grid-cols-2 gap-y-1 text-13">
          <dt className="text-muted-foreground">Total labeled</dt>
          <dd className="text-right font-mono text-foreground">{m.totalLabeled}</dd>
          <dt className="text-muted-foreground">Same person</dt>
          <dd className="text-right font-mono text-foreground">{m.counts.truePositive}</dd>
          <dt className="text-muted-foreground">Different person</dt>
          <dd className="text-right font-mono text-foreground">{m.counts.falsePositive}</dd>
          <dt className="text-muted-foreground">Can&apos;t tell</dt>
          <dd className="text-right font-mono text-foreground">{m.counts.ambiguous}</dd>
        </dl>
        <p className="mt-2 text-xs text-subtle-foreground">Includes labels from all staff.</p>
      </div>
    </>
  );
}

/** 0–100% track with the target marked and the 95% range shaded. Decorative: numbers are in text. */
function PrecisionScale({ value, lo, hi }: { value: number; lo: number; hi: number }) {
  return (
    <div aria-hidden className="relative h-3">
      <div className="absolute inset-x-0 top-1 h-1 rounded-full bg-surface-3" />
      <div className="absolute top-1 h-1 rounded-full bg-subtle-foreground/50" style={{ left: `${lo * 100}%`, width: `${(hi - lo) * 100}%` }} />
      <div className="absolute top-0 h-3 w-0.5 -translate-x-1/2 rounded bg-foreground" style={{ left: `${value * 100}%` }} />
      <div className="absolute -top-0.5 h-4 border-l border-dashed border-muted-foreground" style={{ left: `${PRECISION_TARGET * 100}%` }} />
    </div>
  );
}
