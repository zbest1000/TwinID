'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '../../../lib/auth-context';
import { api, ApiError, type ConsentState } from '../../../lib/api';
import { Alert } from '../../../components/ui/alert';
import { Badge } from '../../../components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { LoadingRows } from '../../../components/ui/skeleton';
import { Switch } from '../../../components/ui/switch';
import { cn } from '../../../lib/utils';

const META: Record<ConsentState['category'], { title: string; body: string }> = {
  search_engines: {
    title: 'Search engines',
    body: 'Public search results for your name, email, and other details.',
  },
  forums: { title: 'Forums', body: 'Public forum profiles and posts that mention you.' },
  blogs: { title: 'Blogs & comments', body: 'Blog posts and public comments tied to you.' },
  breach: {
    title: 'Data breaches',
    body: 'Known breaches via Have I Been Pwned. We never show or store passwords.',
  },
  data_brokers: {
    title: 'Data brokers',
    body: 'People-search and data-broker listings (Spokeo, Whitepages, and similar).',
  },
};

const ORDER: ConsentState['category'][] = [
  'search_engines',
  'forums',
  'blogs',
  'breach',
  'data_brokers',
];

export default function ConsentPage() {
  const { user } = useAuth();
  const [consent, setConsent] = useState<ConsentState[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    if (!user.emailVerified) {
      setLoading(false);
      return;
    }
    api
      .get<ConsentState[]>('/consent')
      .then(setConsent)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Failed to load consent.'))
      .finally(() => setLoading(false));
  }, [user.emailVerified]);

  async function toggle(category: ConsentState['category'], next: boolean) {
    setPending(category);
    setError(null);
    try {
      const updated = await api.patch<ConsentState[]>('/consent', { [category]: next });
      setConsent(updated);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not update consent.');
    } finally {
      setPending(null);
    }
  }

  if (!user.emailVerified) {
    return (
      <Alert tone="warning" title="Verify your email first">
        Consent controls unlock once your email is confirmed.
      </Alert>
    );
  }

  const granted = consent.filter((c) => c.granted);
  const grantedCount = granted.length;
  const total = consent.length;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Consent</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          You decide what TwinID may scan. Nothing runs without your consent, and you can revoke any
          category at any time.
        </p>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Kpi label="Categories enabled" value={loading ? '—' : `${grantedCount}/${total || 5}`} />
        <Kpi
          label="Scan coverage"
          value={loading || total === 0 ? '—' : `${Math.round((grantedCount / total) * 100)}%`}
        />
        <Kpi
          label="Status"
          value={loading ? '—' : grantedCount > 0 ? 'Active' : 'Paused'}
          accent={!loading && grantedCount === 0 ? 'warning' : 'success'}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        {/* Toggle list */}
        <Card className="min-w-0 xl:col-span-2">
          <CardHeader>
            <CardTitle>Scan categories</CardTitle>
            <CardDescription>Every change is recorded in your audit log.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="px-4 pb-4">
                <LoadingRows />
              </div>
            ) : (
              <ul className="divide-y divide-border border-t border-border">
                {consent.map((c) => {
                  const meta = META[c.category];
                  return (
                    <li
                      key={c.category}
                      className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-muted/60"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{meta.title}</p>
                        <p className="text-xs text-muted-foreground">{meta.body}</p>
                      </div>
                      <Switch
                        checked={c.granted}
                        disabled={pending === c.category}
                        onCheckedChange={(next) => toggle(c.category, next)}
                        aria-label={`${meta.title}: ${c.granted ? 'granted' : 'not granted'}`}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
              Changes save automatically and are recorded in your audit log.
            </p>
          </CardContent>
        </Card>

        {/* Summary side panel */}
        <Card className="min-w-0">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Active categories</CardTitle>
              <Badge tone={grantedCount > 0 ? 'primary' : 'neutral'} glyph={false}>
                {loading ? '—' : `${grantedCount}/${total || 5}`}
              </Badge>
            </div>
            <CardDescription>What TwinID is allowed to scan right now.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="px-4 pb-4">
                <LoadingRows />
              </div>
            ) : grantedCount === 0 ? (
              <p className="px-4 pb-4 text-sm text-muted-foreground">
                Nothing is enabled. Turn on a category to start scanning.
              </p>
            ) : (
              <ul className="divide-y divide-border border-t border-border">
                {ORDER.filter((cat) => granted.some((g) => g.category === cat)).map((cat) => (
                  <li
                    key={cat}
                    className="flex items-center justify-between gap-3 px-4 py-2 hover:bg-muted/60"
                  >
                    <span className="min-w-0 truncate text-sm">{META[cat].title}</span>
                    <Badge tone="success">On</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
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
  accent?: 'warning' | 'success';
}) {
  const accentColor =
    accent === 'warning' ? 'text-warning-foreground' : accent === 'success' ? 'text-success' : '';
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn('mt-1 text-2xl font-bold tabular-nums tracking-tight', accentColor)}>
        {value}
      </p>
    </div>
  );
}
