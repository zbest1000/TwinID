'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useAuth } from '../../../../lib/auth-context';
import { ApiError, guidanceApi, isGuidanceTopic, type GuidancePlan, type GuidanceStep, type GuidanceTopic } from '../../../../lib/api';
import { safeHref } from '../../../../lib/utils';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  LoadingRows,
  PageHeader,
  ProgressBar,
  buttonClasses,
  useToast,
} from '../../../../components/ui';
import { VerifyGate } from '../../alerts/_components/verify-gate';
import { TOPIC_META, stepsDoneText } from '../_components/topics';

const linkCls = 'text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current';

function BackLink() {
  return (
    <Link href="/app/protect" className={`${linkCls} inline-flex items-center gap-1`}>
      <span aria-hidden>←</span> Protection plans
    </Link>
  );
}

function UnknownPlan() {
  return (
    <div className="space-y-5">
      <PageHeader title="Plan not found" eyebrow={<BackLink />} />
      <EmptyState
        title="We do not have a plan with that name"
        description="The link may be out of date. Every plan TwinID offers is listed on the protection plans page."
        action={
          <Link href="/app/protect" className={buttonClasses('primary')}>
            See all protection plans
          </Link>
        }
      />
    </div>
  );
}

export default function ProtectionPlanPage() {
  const params = useParams<{ topic: string }>();
  const raw = typeof params?.topic === 'string' ? decodeURIComponent(params.topic) : '';
  const { user } = useAuth();
  if (!isGuidanceTopic(raw)) return <UnknownPlan />;
  if (!user.emailVerified) {
    return (
      <div className="space-y-5">
        <PageHeader title="Protection plan" eyebrow={<BackLink />} />
        <VerifyGate feature="protection plans" reason="Plans keep track of the steps you complete, which needs a confirmed email." />
      </div>
    );
  }
  return <Plan topic={raw} />;
}

function Plan({ topic }: { topic: GuidanceTopic }) {
  const { toast } = useToast();
  const [plan, setPlan] = useState<GuidancePlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const meta = TOPIC_META[topic];

  const load = useCallback(async () => {
    setError(null);
    try {
      setPlan(await guidanceApi.get(topic));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'not_found') setNotFound(true);
      else setError(e instanceof ApiError ? e.message : 'We could not load this plan.');
    }
  }, [topic]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = useCallback(
    async (step: GuidanceStep, done: boolean, isUndo = false) => {
      if (pendingRef.current.has(step.id)) return;
      const flip = (p: GuidancePlan | null, to: boolean): GuidancePlan | null =>
        p && {
          ...p,
          completed: to ? [...new Set([...p.completed, step.id])] : p.completed.filter((id) => id !== step.id),
        };
      // Optimistic: tick it now, put it back if the server says no.
      setPlan((p) => flip(p, done));
      setPending((s) => new Set(s).add(step.id));
      try {
        const next = done ? await guidanceApi.complete(topic, step.id) : await guidanceApi.undo(topic, step.id);
        setPlan(next);
        if (done) {
          toast({
            tone: 'success',
            title: 'Step marked done',
            description: next.planComplete ? `${step.title}. Every required step is now done.` : step.title,
            action: isUndo ? undefined : { label: 'Undo', onClick: () => void toggle(step, false, true) },
          });
        } else {
          toast({ tone: 'info', title: 'Step marked not done', description: step.title });
        }
      } catch (e) {
        setPlan((p) => flip(p, !done));
        toast({
          tone: 'error',
          title: done ? 'That step was not marked done' : 'That step was not changed',
          description: e instanceof ApiError ? e.message : 'We could not save that. Try again.',
        });
      } finally {
        setPending((s) => {
          const n = new Set(s);
          n.delete(step.id);
          return n;
        });
      }
    },
    [topic, toast],
  );

  if (notFound) return <UnknownPlan />;

  if (error) {
    return (
      <div className="space-y-5">
        <PageHeader title={meta.short} eyebrow={<BackLink />} />
        <Alert
          tone="error"
          title="This plan did not load"
          action={
            <Button size="sm" variant="outline" onClick={() => void load()}>
              Try again
            </Button>
          }
        >
          {error}
        </Alert>
      </div>
    );
  }

  if (!plan) {
    return (
      <div className="space-y-5">
        <PageHeader title={meta.short} eyebrow={<BackLink />} />
        <LoadingRows variant="list" rows={6} />
      </div>
    );
  }

  const done = new Set(plan.completed);
  const doneCount = plan.steps.filter((s) => done.has(s.id)).length;
  const total = plan.steps.length;
  const optionalCount = plan.steps.filter((s) => s.optional).length;

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader title={plan.title} description={plan.summary} eyebrow={<BackLink />} />

      <section aria-label="About this plan" className="rounded-lg border border-border px-4 py-3">
        <ul className="space-y-1.5 text-13 text-muted-foreground">
          {meta.notes.map((n) => (
            <li key={n} className="flex items-start gap-2">
              <InfoGlyph />
              <span>{n}</span>
            </li>
          ))}
        </ul>
        {meta.findings && (
          <p className="mt-2 text-13">
            <Link href={meta.findings.href} className={linkCls}>
              {meta.findings.label}
            </Link>
          </p>
        )}
      </section>

      <Card tone="raised" className="p-4">
        <h2 className="text-13 font-medium text-muted-foreground">Your progress</h2>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2" aria-live="polite">
          <span className="font-mono text-display font-medium tabular-nums text-foreground">
            {doneCount}
            <span className="text-muted-foreground">/{total}</span>
          </span>
          <span className="text-sm text-foreground">
            {plan.planComplete ? (
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="text-resolved">
                  ✓
                </span>
                Plan complete
              </span>
            ) : (
              stepsDoneText(doneCount, total)
            )}
          </span>
        </p>
        <ProgressBar
          className="mt-3"
          value={doneCount}
          max={total}
          label="Plan progress"
          valueText={stepsDoneText(doneCount, total)}
        />
        <p className="mt-2 text-13 text-muted-foreground">
          {plan.planComplete
            ? `You have done every step that applies to everyone.${optionalCount ? ' Optional steps stay here in case you need them.' : ''}`
            : 'Tick each step once you have done it. Your progress is saved to your account; nothing is sent anywhere.'}
        </p>
      </Card>

      <section aria-labelledby="steps-title" className="space-y-3">
        <h2 id="steps-title" className="text-base font-semibold text-foreground">
          Steps
        </h2>
        <ol className="divide-y divide-border rounded-lg border border-border bg-surface-1">
          {plan.steps.map((s, i) => (
            <StepRow
              key={s.id}
              step={s}
              index={i}
              done={done.has(s.id)}
              busy={pending.has(s.id)}
              onToggle={(next) => void toggle(s, next)}
            />
          ))}
        </ol>
      </section>

      {plan.limits.length > 0 && (
        <section aria-labelledby="limits-title" className="rounded-lg border border-border px-4 py-3.5">
          <h2 id="limits-title" className="text-sm font-semibold text-foreground">
            What this cannot do
          </h2>
          <ul className="mt-2 space-y-1.5 text-13 text-muted-foreground">
            {plan.limits.map((l) => (
              <li key={l} className="flex items-start gap-2">
                <span aria-hidden className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-subtle-foreground" />
                <span>{l}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function StepRow({
  step,
  index,
  done,
  busy,
  onToggle,
}: {
  step: GuidanceStep;
  index: number;
  done: boolean;
  busy: boolean;
  onToggle: (done: boolean) => void;
}) {
  const titleId = `step-${step.id}`;
  const href = step.link ? safeHref(step.link.url) : '#';
  // "Mark done" and "Undo" swap places; keep keyboard focus on whichever is showing.
  const controlRef = useRef<HTMLButtonElement>(null);
  const keepFocus = useRef(false);
  useEffect(() => {
    // Wait until the request settles: the button is disabled while it is in flight.
    if (keepFocus.current && !busy) {
      controlRef.current?.focus();
      keepFocus.current = false;
    }
  }, [done, busy]);
  const press = (next: boolean) => {
    keepFocus.current = true;
    onToggle(next);
  };
  return (
    <li className="grid grid-cols-[24px_minmax(0,1fr)] gap-x-3 px-4 py-4">
      <span
        aria-hidden
        className={
          done
            ? 'mt-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-resolved-soft text-xs text-resolved'
            : 'mt-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-control font-mono text-2xs text-muted-foreground'
        }
      >
        {done ? '✓' : index + 1}
      </span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 id={titleId} className="text-sm font-medium text-foreground">
            {step.title}
          </h3>
          {step.optional && (
            <Badge tone="neutral" glyph={false}>
              Optional
            </Badge>
          )}
        </div>
        <p className="mt-1 text-13 text-muted-foreground">{step.detail}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-subtle-foreground">
          <span className="inline-flex items-center gap-1.5">
            <ClockGlyph />
            {step.effort}
          </span>
          {step.link && href !== '#' && (
            <a href={href} target="_blank" rel="noopener noreferrer" className={`${linkCls} hit-44 inline-flex items-center gap-1 text-13`}>
              {step.link.label}
              <ExternalGlyph />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {done ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-13 font-medium text-resolved">
                <span aria-hidden>✓</span> Done
              </span>
              <Button
                ref={controlRef}
                variant="ghost"
                size="sm"
                loading={busy}
                onClick={() => press(false)}
                aria-describedby={titleId}
                className="text-muted-foreground hover:text-foreground"
              >
                Undo
              </Button>
            </>
          ) : (
            <Button ref={controlRef} variant="outline" size="sm" loading={busy} onClick={() => press(true)} aria-describedby={titleId}>
              Mark done
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}

function InfoGlyph() {
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 16 16" className="mt-0.5 shrink-0 text-subtle-foreground">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 7.2v3.6M8 4.9v.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function ClockGlyph() {
  return (
    <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" className="shrink-0">
      <circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M6 3.4V6l1.8 1.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ExternalGlyph() {
  return (
    <svg aria-hidden width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d="M9 3h4v4M13 3L7.5 8.5M12 9.5V13H3V4h3.5" />
    </svg>
  );
}
