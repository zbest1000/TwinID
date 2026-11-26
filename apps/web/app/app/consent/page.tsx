'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import { api, ApiError, type ConsentState } from '../../../lib/api';
import { cn } from '../../../lib/utils';
import { Alert } from '../../../components/ui/alert';
import { Button, Spinner } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { PageHeader } from '../../../components/ui/page-header';
import { Skeleton } from '../../../components/ui/skeleton';
import { Switch } from '../../../components/ui/switch';
import { useToast } from '../../../components/ui/toast';
import { BetaBadge, BETA_RECORDS_LINE } from '../../../components/coming-soon';

type Category = ConsentState['category'];

/**
 * Plain, exact copy for each category: what a scan does when it is on, and what it
 * never does. "Forums" and "Blogs" are the same web search with one topical word
 * added (apps/api discovery/queries.ts WEB_TOPICS) — there is no separate index.
 */
const META: Partial<Record<Category, { title?: string; tag?: string; beta?: boolean; checks: React.ReactNode; never: string }>> = {
  search_engines: {
    title: 'Web search',
    checks:
      'We run web searches for your name (alone and with your city, employer or school), your email addresses and your usernames, and read the public results.',
    never: 'We never sign in to sites, post anything, or search for anyone but you.',
  },
  forums: {
    title: 'Forum pages',
    tag: 'Web search',
    checks: (
      <>
        Repeats some of the same web searches with the word &ldquo;forum&rdquo; added, so threads on sites like Reddit or
        Quora rank higher. It is not a separate forum index, so members-only posts are not found.
      </>
    ),
    never: 'We never join forums, create accounts or post.',
  },
  blogs: {
    title: 'Blogs and comments',
    tag: 'Web search',
    checks: (
      <>
        Repeats some of the same web searches with the word &ldquo;blog&rdquo; added, so posts on sites like Medium or
        Substack rank higher. It is not a separate blog index.
      </>
    ),
    never: 'We never comment, subscribe or contact authors.',
  },
  breach: {
    title: 'Data breaches',
    checks:
      'Each email address on your profile is checked against Have I Been Pwned’s records of known breaches and, where available, public paste sites.',
    never: 'We never see, store or show any password from a breach.',
  },
  data_brokers: {
    title: 'People-search sites',
    checks:
      'We look for listings with your full name on people-search and data-broker sites such as Spokeo and Whitepages, one site at a time.',
    never: 'We never contact a site or send a removal request without your approval.',
  },
  // New categories take their title from the API's label; the lines below say exactly what runs.
  property_records: {
    beta: true,
    checks: (
      <>
        We look for the addresses you added under{' '}
        <Link href="/app/identity" className="text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current">
          Properties
        </Link>{' '}
        on county assessor and recorder sites and real-estate portals, and for public lien records under your name.
        County records usually cannot be removed; we show what they expose and which copies can be removed.
      </>
    ),
    never: 'We never look up other owners or neighbours, and never promise a public record can be removed.',
  },
  business_records: {
    beta: true,
    checks: (
      <>
        We look for the businesses you added under{' '}
        <Link href="/app/identity" className="text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current">
          Businesses
        </Link>{' '}
        on state business registries and business directories, including whether your home address appears on them.
        Official filings usually cannot be removed; we show what they expose and which copies can be removed.
      </>
    ),
    never: 'We never look up other owners or officers, and never promise a public record can be removed.',
  },
};

const ORDER: Category[] = ['search_engines', 'forums', 'blogs', 'breach', 'data_brokers', 'property_records', 'business_records'];

/** Title for a category: the page's own wording, else the API's label, else a readable key. */
function titleOf(c: { category: Category; label?: string }): string {
  return META[c.category]?.title ?? c.label ?? c.category.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase());
}

type RowState = { phase: 'idle' | 'saving' | 'saved' | 'failed' };

export default function ConsentPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [consent, setConsent] = useState<ConsentState[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rows, setRows] = useState<Partial<Record<Category, RowState>>>({});
  const timers = useRef(new Map<Category, ReturnType<typeof setTimeout>>());

  const load = useCallback(() => {
    setLoadError(null);
    setConsent(null);
    api
      .get<ConsentState[]>('/consent')
      .then(setConsent)
      .catch((e) => setLoadError(e instanceof ApiError ? e.message : 'We could not load your scan settings.'));
  }, []);

  useEffect(() => {
    if (user.emailVerified) load();
  }, [user.emailVerified, load]);

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => clearTimeout(t));
  }, []);

  const setRow = (c: Category, phase: RowState['phase']) => {
    const t = timers.current.get(c);
    if (t) clearTimeout(t);
    setRows((r) => ({ ...r, [c]: { phase } }));
    if (phase === 'saved') {
      timers.current.set(
        c,
        setTimeout(() => setRows((r) => ({ ...r, [c]: { phase: 'idle' } })), 2500),
      );
    }
  };

  async function toggle(category: Category, next: boolean, isUndo = false) {
    // Optimistic: flip now, revert if the server says no.
    setConsent((list) => list?.map((c) => (c.category === category ? { ...c, granted: next } : c)) ?? list);
    setRow(category, 'saving');
    try {
      const updated = await api.patch<ConsentState[]>('/consent', { [category]: next });
      setConsent(updated);
      setRow(category, 'saved');
      const title = titleOf(updated.find((c) => c.category === category) ?? { category });
      toast({
        tone: 'success',
        title: next ? `${title} turned on` : `${title} turned off`,
        description: next ? 'Included from your next scan.' : 'Left out of future scans. Findings you already have stay.',
        action: isUndo ? undefined : { label: 'Undo', onClick: () => void toggle(category, !next, true) },
      });
    } catch (e) {
      setConsent((list) => list?.map((c) => (c.category === category ? { ...c, granted: !next } : c)) ?? list);
      setRow(category, 'failed');
      toast({
        tone: 'error',
        title: `${titleOf(consent?.find((c) => c.category === category) ?? { category })} was not changed`,
        description: e instanceof ApiError ? e.message : 'We could not save that. Try again.',
      });
    }
  }

  const header = (
    <PageHeader
      title="What we scan"
      description="Choose which kinds of public sources TwinID may check for you. Nothing is scanned without your say-so, and changes save as you go."
    />
  );

  if (!user.emailVerified) {
    return (
      <div className="space-y-6">
        {header}
        <Alert tone="warning" title="Confirm your email first">
          You can choose what we scan once your email address is confirmed. Check your inbox for the link.
        </Alert>
      </div>
    );
  }

  // Known categories in our order, then anything new the API adds (shown with its own label and description).
  const ordered = consent
    ? [
        ...ORDER.map((c) => consent.find((x) => x.category === c)).filter((x): x is ConsentState => !!x),
        ...consent.filter((x) => !ORDER.includes(x.category)),
      ]
    : [];
  const onCount = ordered.filter((c) => c.granted).length;

  return (
    <div className="max-w-3xl space-y-6">
      {header}

      {loadError ? (
        <Alert
          tone="error"
          title="Your scan settings did not load"
          action={
            <Button size="sm" variant="outline" onClick={load}>
              Retry
            </Button>
          }
        >
          {loadError} Nothing has been changed.
        </Alert>
      ) : (
        <Card>
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold text-foreground">Sources</h2>
            <p className="text-13 text-muted-foreground" aria-live="polite">
              {consent ? (
                <>
                  <span className="font-mono tabular-nums text-foreground">{onCount}</span> of{' '}
                  <span className="font-mono tabular-nums">{ordered.length}</span> on
                </>
              ) : (
                'Loading…'
              )}
            </p>
          </div>

          {!consent ? (
            <ul role="status" aria-busy="true" aria-label="Loading scan settings" className="divide-y divide-border">
              {ORDER.map((c) => (
                <li key={c} className="flex items-start justify-between gap-4 px-4 py-4">
                  <div className="w-full space-y-2">
                    <Skeleton className="h-4 w-40" />
                    <Skeleton className="h-3 w-full max-w-md" />
                    <Skeleton className="h-3 w-2/3 max-w-sm" />
                  </div>
                  <Skeleton className="h-5 w-9 rounded-full" />
                </li>
              ))}
            </ul>
          ) : (
            <ul className="divide-y divide-border">
              {ordered.map((c) => {
                const meta = META[c.category];
                const title = titleOf(c);
                const phase = rows[c.category]?.phase ?? 'idle';
                const titleId = `consent-${c.category}`;
                return (
                  <li key={c.category} className="flex items-start justify-between gap-3 py-3.5 pl-4 pr-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 id={titleId} className="text-sm font-medium text-foreground">
                          {title}
                        </h3>
                        {meta?.tag && (
                          <span className="rounded-full border border-border px-1.5 text-xs leading-[18px] text-muted-foreground">
                            {meta.tag}
                          </span>
                        )}
                        {meta?.beta && <BetaBadge />}
                      </div>
                      {meta?.beta && <p className="mt-1 text-13 text-muted-foreground">{BETA_RECORDS_LINE}</p>}
                      {meta ? (
                        <dl className="mt-1.5 grid gap-1 text-13 sm:grid-cols-[96px_minmax(0,1fr)] sm:gap-x-3">
                          <dt className="text-subtle-foreground">What we check</dt>
                          <dd className="text-muted-foreground">{meta.checks}</dd>
                          <dt className="mt-1 text-subtle-foreground sm:mt-0">Never</dt>
                          <dd className="text-muted-foreground">{meta.never}</dd>
                        </dl>
                      ) : (
                        c.description && <p className="mt-1.5 text-13 text-muted-foreground">{c.description}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-col items-end">
                      <Switch
                        checked={c.granted}
                        disabled={phase === 'saving'}
                        onCheckedChange={(next) => void toggle(c.category, next)}
                        aria-labelledby={titleId}
                        aria-describedby={`${titleId}-state`}
                      />
                      <SaveState id={`${titleId}-state`} granted={c.granted} phase={phase} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="border-t border-border px-4 py-3 text-13 text-muted-foreground">
            Turning a source off stops future scans of it; findings you already have stay until you deal with them.
            Every change is recorded in your account history. What we search for comes from{' '}
            <Link
              href="/app/identity"
              className="text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current"
            >
              your details
            </Link>
            .
          </p>
        </Card>
      )}
    </div>
  );
}

/** Inline state under each switch: On/Off in words, then Saving… / Saved / Not saved. */
function SaveState({ id, granted, phase }: { id: string; granted: boolean; phase: RowState['phase'] }) {
  return (
    <span id={id} aria-live="polite" className={cn('-mt-1 flex h-4 items-center gap-1 pr-2 text-xs', phase === 'failed' ? 'text-critical' : 'text-muted-foreground')}>
      {phase === 'saving' ? (
        <>
          <Spinner className="h-2.5 w-2.5 border" /> Saving
        </>
      ) : phase === 'saved' ? (
        <>
          <span aria-hidden className="text-resolved">✓</span> Saved
        </>
      ) : phase === 'failed' ? (
        <>
          <span aria-hidden className="text-[8px]">◆</span> Not saved
        </>
      ) : granted ? (
        'On'
      ) : (
        'Off'
      )}
    </span>
  );
}
