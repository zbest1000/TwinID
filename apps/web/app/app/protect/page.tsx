'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import {
  ApiError,
  findingsApi,
  guidanceApi,
  reportsApi,
  type GuidancePlan,
  type GuidanceSummary,
  type GuidanceTopic,
} from '../../../lib/api';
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
} from '../../../components/ui';
import { VerifyGate } from '../alerts/_components/verify-gate';
import { TOPIC_META, stepsDoneText } from './_components/topics';
import { BetaBadge, BETA_RECORDS_LINE, ComingSoon } from '../../../components/coming-soon';

/** Property and business record sources: working, but removal links are not yet verified. */
const BETA_TOPICS = new Set<GuidanceTopic>(['property-records', 'business-records']);

const TITLE = 'Protection plans';
const DESCRIPTION =
  'Step-by-step plans for what TwinID can find but cannot remove: an exposed government ID number, your tax identity, and public property and business records.';

interface IndexData {
  plans: GuidanceSummary[];
  /** Per-plan progress; missing when that plan did not load (the card then shows no bar). */
  progress: Partial<Record<GuidanceTopic, { done: number; total: number; complete: boolean }>>;
  /** Why a plan fits this person, from their own exposure summary and findings. */
  reasons: Partial<Record<GuidanceTopic, string>>;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function loadIndex(): Promise<IndexData> {
  const plans = await guidanceApi.list();
  // Progress and recommendations are extras: each fails on its own without hiding the plans.
  const [details, summary, propertyCount, businessCount] = await Promise.all([
    Promise.allSettled(plans.map((p) => guidanceApi.get(p.topic))),
    reportsApi.summary().catch(() => null),
    findingsApi.count({ sourceType: 'property_record' }).catch(() => null),
    findingsApi.count({ sourceType: 'business_record' }).catch(() => null),
  ]);
  const progress: IndexData['progress'] = {};
  details.forEach((r) => {
    if (r.status !== 'fulfilled') return;
    const plan: GuidancePlan = r.value;
    const ids = new Set(plan.steps.map((s) => s.id));
    progress[plan.topic] = {
      done: plan.completed.filter((id) => ids.has(id)).length,
      total: plan.steps.length,
      complete: plan.planComplete,
    };
  });
  const reasons: IndexData['reasons'] = {};
  const govId = summary?.contributors.find((c) => c.key === 'government_id' && c.count > 0);
  if (govId) reasons['government-id'] = govId.count === 1 ? 'A breach included a government ID number.' : `${govId.count} breaches included a government ID number.`;
  if (propertyCount) reasons['property-records'] = `We found ${plural(propertyCount, 'property record')} that may be about you.`;
  if (businessCount) reasons['business-records'] = `We found ${plural(businessCount, 'business record')} that may be about you.`;
  return { plans, progress, reasons };
}

export default function ProtectPage() {
  const { user } = useAuth();
  const [data, setData] = useState<IndexData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await loadIndex());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'We could not load your protection plans.');
    }
  }, []);

  useEffect(() => {
    if (user.emailVerified) void load();
  }, [user.emailVerified, load]);

  if (!user.emailVerified) {
    return (
      <div className="space-y-5">
        <PageHeader title={TITLE} description={DESCRIPTION} />
        <VerifyGate feature="protection plans" reason="Plans keep track of the steps you complete, which needs a confirmed email." />
      </div>
    );
  }

  // Recommended plans first, then the rest in the API's order.
  const ordered = data ? [...data.plans].sort((a, b) => Number(!!data.reasons[b.topic]) - Number(!!data.reasons[a.topic])) : [];

  return (
    <div className="space-y-5">
      <PageHeader title={TITLE} description={DESCRIPTION} />

      <p className="flex max-w-3xl items-start gap-2 text-13 text-muted-foreground">
        <LockGlyph />
        <span>
          TwinID never asks for or stores your Social Security number. Public records usually cannot be removed: we find
          them, show what they expose, and help you remove the copies that can be removed.
        </span>
      </p>

      {error ? (
        <Alert
          tone="error"
          title="Protection plans did not load"
          action={
            <Button size="sm" variant="outline" onClick={() => void load()}>
              Try again
            </Button>
          }
        >
          {error}
        </Alert>
      ) : data === null ? (
        <LoadingRows variant="cards" rows={4} />
      ) : ordered.length === 0 ? (
        <EmptyState
          title="No plans available right now"
          description="Plans for government ID, tax identity, property and business records appear here. Try again later."
        />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {ordered.map((p) => (
            <li key={p.topic} className="min-w-0">
              <PlanCard plan={p} progress={data.progress[p.topic]} reason={data.reasons[p.topic]} />
            </li>
          ))}
        </ul>
      )}

      {/* Not built: no sign-up form, no SSN input. */}
      <ComingSoon
        title="Social Security number exposure matching"
        action={
          <Link href="/app/protect/government-id" className={buttonClasses('outline', 'sm')}>
            Open the government ID plan
          </Link>
        }
      >
        It will check whether your Social Security number appears in breach data, without TwinID storing the number.
        Today, TwinID flags breaches that reported including government ID numbers, and the government ID plan shows
        what you can do.
      </ComingSoon>
    </div>
  );
}

function PlanCard({
  plan,
  progress,
  reason,
}: {
  plan: GuidanceSummary;
  progress?: { done: number; total: number; complete: boolean };
  reason?: string;
}) {
  const href = `/app/protect/${plan.topic}`;
  const titleId = `plan-${plan.topic}`;
  const total = progress?.total ?? plan.stepCount;
  return (
    <Card className="flex h-full flex-col p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="label-caps">{TOPIC_META[plan.topic]?.short ?? 'Plan'}</span>
        {BETA_TOPICS.has(plan.topic) && <BetaBadge />}
        {reason && (
          <Badge tone="primary" glyph={false}>
            <span aria-hidden className="mr-1">●</span>
            Recommended for you
          </Badge>
        )}
      </div>
      <h2 id={titleId} className="mt-2 text-base font-semibold text-foreground">
        <Link href={href} className="hover:underline hover:decoration-subtle-foreground hover:underline-offset-[3px]">
          {plan.title}
        </Link>
      </h2>
      {reason && <p className="mt-1 text-13 font-medium text-foreground">{reason}</p>}
      {BETA_TOPICS.has(plan.topic) && <p className="mt-1 text-xs text-subtle-foreground">{BETA_RECORDS_LINE}</p>}
      <p className="mt-1.5 line-clamp-4 text-13 text-muted-foreground">{plan.summary}</p>
      <div className="mt-auto space-y-3 pt-4">
        {progress ? (
          <div>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {progress.complete && (
                <span aria-hidden className="text-resolved">
                  ✓
                </span>
              )}
              <span className="font-mono tabular-nums">{stepsDoneText(progress.done, total)}</span>
              {progress.complete && <span>· plan complete</span>}
            </p>
            <ProgressBar
              className="mt-1.5"
              size="sm"
              value={progress.done}
              max={total}
              label={`${plan.title}: progress`}
              valueText={stepsDoneText(progress.done, total)}
            />
          </div>
        ) : (
          <p className="font-mono text-xs tabular-nums text-subtle-foreground">{plural(total, 'step')}</p>
        )}
        <Link href={href} className={buttonClasses('outline', 'sm')} aria-describedby={titleId}>
          {progress && progress.done > 0 ? 'Continue the plan' : 'Open the plan'}
        </Link>
      </div>
    </Card>
  );
}

function LockGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden className="mt-0.5 shrink-0 text-subtle-foreground">
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 015 0v2" strokeLinecap="round" />
    </svg>
  );
}
