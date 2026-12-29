'use client';

import { useState } from 'react';
import type { ExposureSummary } from '../../../lib/api';
import { SEVERITY } from '../../../lib/severity';
import { Button, Card, CardHeader, CardTitle, Drawer, ProgressBar, ScoreRing, SeverityGlyph, Skeleton } from '../../../components/ui';
import { cn } from '../../../lib/utils';
import { signed } from './format';
import { TileError, type Resource } from './tiles';

function bandLabel(s: ExposureSummary): string | null {
  if (s.score === null) return null;
  return s.bands.find((b) => b.band === s.band)?.label ?? null;
}

function Delta({ value }: { value: number }) {
  if (value === 0) {
    return <span className="font-mono text-13 text-muted-foreground">no change this week</span>;
  }
  const up = value > 0;
  return (
    <span className={cn('font-mono text-13 font-medium', up ? 'text-resolved' : 'text-high')}>
      <span aria-hidden>{up ? '▲' : '▼'} </span>
      <span className="sr-only">{up ? 'up' : 'down'} </span>
      {Math.abs(value)} this week
    </span>
  );
}

export function ScoreHero({ res }: { res: Resource<ExposureSummary> }) {
  const [open, setOpen] = useState(false);
  const s = res.data;
  const label = s ? bandLabel(s) : null;
  const maxImpact = Math.max(1, ...(s?.contributors ?? []).map((c) => Math.abs(c.impact)));
  const unreached = s?.coverage ? Math.max(0, s.coverage.sourcesTotal - s.coverage.sourcesChecked) : 0;

  return (
    <Card tone="raised" className="flex h-full flex-col">
      <CardHeader
        action={
          s ? (
            <Button variant="link" onClick={() => setOpen(true)} aria-haspopup="dialog">
              How this is calculated
            </Button>
          ) : undefined
        }
      >
        <CardTitle variant="label">Protection score</CardTitle>
      </CardHeader>
      <div className="flex-1 px-4 pb-4">
        {res.loading && !s ? (
          <div role="status" aria-busy="true" className="grid items-center gap-5 sm:grid-cols-[148px_minmax(0,1fr)]">
            <span className="sr-only">Loading your score…</span>
            <Skeleton className="mx-auto h-[148px] w-[148px] rounded-full" />
            <div className="space-y-3">
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          </div>
        ) : !s ? (
          <TileError message={res.error ?? 'Your score did not load.'} onRetry={() => void res.reload()} />
        ) : (
          <>
            <div className="grid items-center gap-x-6 gap-y-4 sm:grid-cols-[148px_minmax(0,1fr)]">
              <ScoreRing
                score={s.score}
                band={label ?? undefined}
                detail={s.delta7d !== null && s.delta7d !== 0 ? `${s.delta7d > 0 ? 'up' : 'down'} ${Math.abs(s.delta7d)} this week` : undefined}
                className="max-sm:mx-0"
              />
              <div className="min-w-0">
                {s.score === null ? (
                  <>
                    <p className="text-base font-semibold text-foreground">No score yet</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      After your first scan we calculate it from what we find. Higher is better.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="flex flex-wrap items-baseline gap-x-2.5">
                      <span className="text-base font-semibold text-foreground">{label}</span>
                      {s.delta7d !== null && <Delta value={s.delta7d} />}
                    </p>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      Higher is better.{' '}
                      {s.contributors.some((c) => c.impact < 0) ? 'What is holding it down:' : 'Nothing is holding it down right now.'}
                    </p>
                    {s.contributors.length > 0 && (
                      <ul className="mt-3 grid gap-2">
                        {s.contributors.map((c) => (
                          <li
                            key={c.key}
                            className="grid grid-cols-[minmax(0,1fr)_56px_36px] items-center gap-x-3 text-13 sm:grid-cols-[minmax(0,1fr)_84px_36px]"
                          >
                            <span className="flex min-w-0 items-start gap-2 text-muted-foreground">
                              <SeverityGlyph level={c.severity} className="mt-1" />
                              <span className="min-w-0">
                                <span className="sr-only">{SEVERITY[c.severity].label}: </span>
                                {c.label}
                              </span>
                            </span>
                            <ProgressBar
                              value={Math.abs(c.impact)}
                              max={maxImpact}
                              size="sm"
                              tone={c.severity}
                              label={`${c.label}: ${signed(c.impact)} points`}
                            />
                            <span
                              className={cn(
                                'text-right font-mono text-xs tabular-nums',
                                c.impact > 0 ? 'text-resolved' : 'text-foreground',
                              )}
                            >
                              {signed(c.impact)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </div>
            </div>
            <p className="mt-4 text-xs text-subtle-foreground">
              The score counts only findings matched to you; matches you have not reviewed count less than ones you confirmed. It is one
              signal
              {unreached > 0
                ? `, and it cannot see the ${unreached} source${unreached === 1 ? '' : 's'} that did not answer last time.`
                : ', and it cannot see sources we could not reach.'}
            </p>
            {res.error && (
              <p role="alert" className="mt-2 text-xs text-muted-foreground">
                Showing the last score we loaded. {res.error}
              </p>
            )}
          </>
        )}
      </div>
      {s && <HowCalculated open={open} onClose={() => setOpen(false)} summary={s} />}
    </Card>
  );
}

const AREAS: Array<{ key: keyof NonNullable<ExposureSummary['components']>; label: string; detail: string }> = [
  { key: 'privacy', label: 'Privacy', detail: 'Home address, phone, relatives and other personal details on people-search sites and the open web.' },
  { key: 'security', label: 'Security', detail: 'Your email or passwords in known breaches and paste dumps.' },
  { key: 'reputation', label: 'Reputation', detail: 'Public posts, mentions and profiles that others can find under your name.' },
  { key: 'employment', label: 'Employment', detail: 'Work history and employer details that are easy to look up.' },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <div className="space-y-2 text-13 text-muted-foreground">{children}</div>
    </section>
  );
}

function HowCalculated({ open, onClose, summary: s }: { open: boolean; onClose: () => void; summary: ExposureSummary }) {
  const bands = [...s.bands].sort((a, b) => b.min - a.min);
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="How your protection score works"
      description="0 to 100. Higher means less of you is exposed."
      footer={
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-6">
        <Section title="Only what we found counts">
          <p>
            We start from 100 and take points off for each finding matched to you, weighted by how risky it is. Sources we could not check
            are not counted either way, so the score can only reflect what a scan actually saw.
          </p>
        </Section>
        <Section title="Unreviewed matches count less">
          <p>
            A finding you confirmed as yours counts in full. A possible match you have not reviewed yet counts for less, and anything you mark
            as not you stops counting. Reviewing your matches makes the score more accurate.
          </p>
          <p className="font-mono text-xs tabular-nums text-subtle-foreground">
            {s.totals.confirmedMine} confirmed · {s.totals.needsReview} waiting for review
          </p>
        </Section>
        <Section title="Four areas">
          <p>Each area has its own 0 to 100 reading. Lower readings pull the overall score down more.</p>
          {s.components ? (
            <dl className="mt-1 grid gap-3">
              {AREAS.map((a) => {
                const v = s.components![a.key];
                return (
                  <div key={a.key} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-13 font-medium text-foreground">{a.label}</dt>
                      <dd className="font-mono text-xs tabular-nums text-foreground">{v}</dd>
                    </div>
                    <ProgressBar value={v} size="sm" tone="neutral" label={`${a.label} ${v} of 100`} />
                    <p className="text-xs text-subtle-foreground">{a.detail}</p>
                  </div>
                );
              })}
            </dl>
          ) : (
            <p className="text-xs text-subtle-foreground">Area readings appear after your first scan.</p>
          )}
        </Section>
        <Section title="Verified removals add back">
          <p>
            When we re-check a page ourselves and your details are gone, those points come back. A broker saying it removed something does
            not count until we have checked.
          </p>
          <p className="font-mono text-xs tabular-nums text-subtle-foreground">{s.totals.removedVerified} verified so far</p>
        </Section>
        <Section title="It is one signal">
          <p>
            The score is a summary to help you decide what to do first, not a guarantee of safety. It cannot see private databases or sources
            that did not answer.
          </p>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1 pt-1 text-xs">
            {bands.map((b, i) => {
              const upper = i === 0 ? 100 : bands[i - 1]!.min - 1;
              return (
                <li key={b.band} className="flex justify-between gap-2">
                  <span className={b.band === s.band ? 'font-medium text-foreground' : undefined}>
                    {b.label}
                    {b.band === s.band && <span className="sr-only"> (your band)</span>}
                  </span>
                  <span className="font-mono tabular-nums">
                    {b.min}–{upper}
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>
      </div>
    </Drawer>
  );
}
