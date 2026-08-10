'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '../../../lib/auth-context';
import {
  api,
  ApiError,
  type ConfidenceBand,
  type Finding,
  type OwnershipStatus,
  type RiskBand,
} from '../../../lib/api';
import { Button, buttonClasses } from '../../../components/ui/button';
import { Badge } from '../../../components/ui/badge';
import { Alert } from '../../../components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { Select } from '../../../components/ui/select';
import { Input } from '../../../components/ui/input';
import { Checkbox } from '../../../components/ui/checkbox';
import { EmptyState } from '../../../components/ui/empty-state';
import { LoadingRows } from '../../../components/ui/skeleton';
import { cn, safeHref } from '../../../lib/utils';

const bandTone = (b: ConfidenceBand) =>
  b === 'very_high' || b === 'high' ? 'success' : b === 'medium' ? 'primary' : 'neutral';

// Risk band comes from the API (single source of truth for §8 thresholds); the
// client only maps it to a label + badge tone.
const RISK_LABEL: Record<RiskBand, { label: string; tone: 'danger' | 'warning' | 'neutral' }> = {
  high: { label: 'High risk', tone: 'danger' },
  moderate: { label: 'Moderate risk', tone: 'warning' },
  low: { label: 'Low risk', tone: 'neutral' },
};

const SOURCE_LABEL: Record<string, string> = {
  search_engine: 'Search engine',
  forum: 'Forum',
  blog: 'Blog',
  broker: 'Data broker',
  breach: 'Data breach',
};

// The top-bar search (layout) navigates here with ?q=…; useSearchParams needs a
// Suspense boundary to keep the static build happy.
export default function FindingsPage() {
  return (
    <Suspense fallback={<LoadingRows variant="list" />}>
      <FindingsContent />
    </Suspense>
  );
}

function FindingsContent() {
  const { user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlQuery = searchParams.get('q') ?? '';
  const [findings, setFindings] = useState<Finding[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState({ ownership: '', band: '', sourceType: '', highOnly: false });
  const [query, setQuery] = useState(urlQuery);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Follow the top-bar search when it (re)navigates with a new ?q=.
  useEffect(() => {
    setQuery(urlQuery);
  }, [urlQuery]);

  const load = useCallback(async () => {
    if (!user.emailVerified) {
      setLoading(false);
      return;
    }
    const params = new URLSearchParams();
    if (filters.ownership) params.set('ownership', filters.ownership);
    if (filters.band) params.set('band', filters.band);
    if (filters.sourceType) params.set('sourceType', filters.sourceType);
    if (filters.highOnly) params.set('riskBand', 'high');
    try {
      const data = await api.get<Finding[]>(`/findings?${params.toString()}`);
      setFindings(data);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to load findings.');
    } finally {
      setLoading(false);
    }
  }, [user.emailVerified, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  async function setOwnership(id: string, ownership: OwnershipStatus) {
    setBusyId(id);
    try {
      const updated = await api.patch<Finding[]>(`/findings/${id}/ownership`, { ownership });
      setFindings(updated);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not update.');
    } finally {
      setBusyId(null);
    }
  }

  if (!user.emailVerified) {
    return (
      <Alert tone="warning" title="Verify your email first">
        Findings appear here after your email is verified and you run a scan.
      </Alert>
    );
  }

  // Client-side text search over title/snippet (fed by the top-bar ⌘K search).
  const q = query.trim().toLowerCase();
  const visible = q
    ? findings.filter(
        (f) =>
          (f.title ?? '').toLowerCase().includes(q) || (f.snippet ?? '').toLowerCase().includes(q),
      )
    : findings;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Findings</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Everywhere you show up. Confirm what&rsquo;s really you — &ldquo;Not mine&rdquo; teaches
            TwinID to hide similar matches.
          </p>
        </div>
        <Link href="/app" className={buttonClasses('primary', 'sm')}>
          Run a scan
        </Link>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      <Card className="min-w-0">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>All findings</CardTitle>
            {!loading && (
              <Badge tone="neutral" glyph={false}>
                {visible.length} {visible.length === 1 ? 'finding' : 'findings'}
              </Badge>
            )}
          </div>
          <CardDescription>Highest-risk first. Confirm ownership to unlock actions.</CardDescription>
        </CardHeader>

        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 pb-3">
          <Input
            type="search"
            aria-label="Search findings"
            placeholder="Search title or snippet…"
            className="min-w-[10rem] flex-1 sm:max-w-[14rem]"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Select
            aria-label="Ownership"
            value={filters.ownership}
            onChange={(e) => setFilters((f) => ({ ...f, ownership: e.target.value }))}
          >
            <option value="">All ownership</option>
            <option value="unreviewed">Unreviewed</option>
            <option value="mine">Mine</option>
            <option value="not_mine">Not mine</option>
            <option value="unsure">Unsure</option>
          </Select>
          <Select
            aria-label="Confidence"
            value={filters.band}
            onChange={(e) => setFilters((f) => ({ ...f, band: e.target.value }))}
          >
            <option value="">All confidence</option>
            <option value="very_high">Very high</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </Select>
          <Select
            aria-label="Source"
            value={filters.sourceType}
            onChange={(e) => setFilters((f) => ({ ...f, sourceType: e.target.value }))}
          >
            <option value="">All sources</option>
            <option value="search_engine">Search engine</option>
            <option value="forum">Forum</option>
            <option value="blog">Blog</option>
            <option value="broker">Data broker</option>
            <option value="breach">Data breach</option>
          </Select>
          <label className="flex min-h-[36px] items-center gap-2 text-sm">
            <Checkbox
              checked={filters.highOnly}
              onChange={(e) => setFilters((f) => ({ ...f, highOnly: e.target.checked }))}
            />
            High risk only
          </label>
        </div>

        <CardContent className="p-0">
          {loading ? (
            <div className="p-4">
              <LoadingRows variant="list" />
            </div>
          ) : visible.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title="No findings match"
                description="Run a scan from the dashboard to see where you appear, or clear the search and filters above. Make sure you've added a few identity signals and granted consent first."
                action={
                  <Link href="/app" className={buttonClasses('primary', 'sm')}>
                    Go to dashboard
                  </Link>
                }
              />
            </div>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {visible.map((f) => {
                const risk = RISK_LABEL[f.riskBand];
                const busy = busyId === f.id;
                return (
                  <li key={f.id} className="px-4 py-3 hover:bg-muted/60">
                    {/* Line 1 — title + source/view-source, confidence + risk right-aligned */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{f.title ?? 'Public mention'}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {f.sourceName ?? SOURCE_LABEL[f.sourceType ?? ''] ?? f.sourceType} ·{' '}
                          <a
                            href={safeHref(f.sourceUrl)}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="underline decoration-dotted hover:text-foreground"
                          >
                            view source
                          </a>
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Badge tone={bandTone(f.confidenceBand)} glyph={false}>
                          {f.confidenceScore}%
                        </Badge>
                        <Badge tone={risk.tone}>{risk.label}</Badge>
                      </div>
                    </div>

                    {/* Preview so you can confirm it's you: which of your signals matched
                        (account masked), then a snippet of the exposed data itself. */}
                    {f.matchedSignals && f.matchedSignals.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {f.matchedSignals.map((s, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[11px]"
                          >
                            <span className="capitalize text-muted-foreground">{s.type}</span>
                            <span className="font-medium">{s.value}</span>
                          </span>
                        ))}
                      </div>
                    )}
                    {f.snippet && (
                      <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">{f.snippet}</p>
                    )}

                    {/* Line 2 — why matched (truncate) + ownership control + actions */}
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                      <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">Why:</span> {f.matchExplanation}
                        {f.riskExplanation ? ` · ${f.riskExplanation}` : ''}
                      </p>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <div className="flex items-center gap-1">
                          {(['mine', 'not_mine', 'unsure'] as const).map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              disabled={busy}
                              onClick={() => setOwnership(f.id, opt)}
                              aria-pressed={f.ownershipStatus === opt}
                              className={cn(
                                'rounded-md border px-2 py-0.5 text-xs font-medium transition-colors disabled:opacity-50',
                                f.ownershipStatus === opt
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-input bg-card hover:bg-muted',
                              )}
                            >
                              {opt === 'mine' ? 'Mine' : opt === 'not_mine' ? 'Not mine' : 'Unsure'}
                            </button>
                          ))}
                        </div>
                        {f.ownershipStatus === 'mine' && (
                          <div className="flex items-center gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={async () => {
                                setBusyId(f.id);
                                try {
                                  await api.post('/actions', { findingId: f.id, actionType: 'monitor' });
                                  await load();
                                } catch (e) {
                                  setError(e instanceof ApiError ? e.message : 'Could not start monitoring.');
                                } finally {
                                  setBusyId(null);
                                }
                              }}
                            >
                              Monitor
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={busy}
                              onClick={async () => {
                                setBusyId(f.id);
                                try {
                                  await api.post('/actions', { findingId: f.id, actionType: 'request_removal' });
                                  router.push('/app/actions');
                                } catch (e) {
                                  setError(e instanceof ApiError ? e.message : 'Could not start the removal.');
                                } finally {
                                  setBusyId(null);
                                }
                              }}
                            >
                              Start removal
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
