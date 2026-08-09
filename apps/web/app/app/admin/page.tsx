'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../../../lib/auth-context';
import { api, ApiError } from '../../../lib/api';
import { Alert } from '../../../components/ui/alert';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { Field } from '../../../components/ui/field';
import { Textarea } from '../../../components/ui/textarea';
import { Table, THead, TBody, TR, TH, TD } from '../../../components/ui/table';
import { LoadingRows } from '../../../components/ui/skeleton';
import { cn, safeHref } from '../../../lib/utils';

// ── Local types (mirror the admin API responses; do not edit lib/api.ts) ──────────

interface AdminMetrics {
  users: number;
  identities: number;
  findings: number;
  jobs: number;
  funnel: Array<{ eventName: string; count: number }>;
}

interface AdminSource {
  id: string;
  sourceName: string;
  sourceType: string;
  healthStatus: string;
  recheckIntervalDays: number;
  removalSupported: boolean;
  successRate: number;
}

interface AdminJob {
  id: string;
  identityId: string;
  jobType: string;
  status: string;
  startedAt: string | null;
  completedAt: string | null;
  errorMessage: string | null;
  createdBy: string;
  createdAt: string;
}

interface AdminEscalation {
  id: string;
  sourceUrl: string;
  title: string | null;
  riskScore: number;
  confidenceScore: number;
  findingStatus: string;
  discoveredAt: string;
}

const HEALTH_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  healthy: 'success',
  degraded: 'warning',
  down: 'danger',
};

const JOB_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  completed: 'success',
  running: 'warning',
  queued: 'neutral',
  failed: 'danger',
};

function fmt(ts: string | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString();
}

export default function AdminPage() {
  const { user } = useAuth();
  const [metrics, setMetrics] = useState<AdminMetrics | null>(null);
  const [sources, setSources] = useState<AdminSource[]>([]);
  const [jobs, setJobs] = useState<AdminJob[]>([]);
  const [escalations, setEscalations] = useState<AdminEscalation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isAdmin = user.role === 'admin';

  const load = useCallback(async () => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    try {
      const [m, s, j, e] = await Promise.all([
        api.get<AdminMetrics>('/admin/metrics'),
        api.get<AdminSource[]>('/admin/source-registry'),
        api.get<AdminJob[]>('/admin/jobs'),
        api.get<AdminEscalation[]>('/admin/escalations'),
      ]);
      setMetrics(m ?? null);
      setSources(s ?? []);
      setJobs(j ?? []);
      setEscalations(e ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load admin data.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!isAdmin) {
    return (
      <Alert tone="warning" title="Admin only">
        This area is restricted to TwinID administrators.
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Admin</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Operational console — anonymized metrics, source health, recent jobs, escalations, and
          audited break-glass access.
        </p>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      {loading ? (
        <LoadingRows variant="stats" />
      ) : (
        <>
          <MetricsSection metrics={metrics} sourceCount={sources.length} escalationCount={escalations.length} />
          <SourceRegistrySection sources={sources} onChange={load} />
          <div className="grid gap-4 xl:grid-cols-2">
            <JobsSection jobs={jobs} />
            <EscalationsSection escalations={escalations} />
          </div>
          <BreakGlassSection />
        </>
      )}
    </div>
  );
}

function MetricsSection({
  metrics,
  sourceCount,
  escalationCount,
}: {
  metrics: AdminMetrics | null;
  sourceCount: number;
  escalationCount: number;
}) {
  if (!metrics) return null;
  const cards = [
    { label: 'Users', value: metrics.users, context: 'Registered accounts' },
    { label: 'Identities', value: metrics.identities, context: 'Profiles being monitored' },
    { label: 'Findings', value: metrics.findings, context: `${escalationCount.toLocaleString()} escalated` },
    { label: 'Jobs', value: metrics.jobs, context: `${sourceCount.toLocaleString()} sources registered` },
  ];
  const totalFunnel = metrics.funnel.reduce((a, f) => a + f.count, 0);
  return (
    <section className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((c) => (
          <Stat key={c.label} label={c.label} value={c.value} context={c.context} />
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Activation funnel</CardTitle>
          <CardDescription>Anonymized event counts. No personal content.</CardDescription>
        </CardHeader>
        <CardContent>
          {metrics.funnel.length === 0 ? (
            <p className="text-sm text-muted-foreground">No events recorded yet.</p>
          ) : (
            <>
              <ul className="grid sm:grid-cols-2 sm:divide-x sm:divide-border">
                {metrics.funnel.map((f, i) => (
                  <li
                    key={f.eventName}
                    className={cn(
                      'flex items-center justify-between gap-3 border-b border-border py-2 text-sm last:border-b-0 sm:last:border-b',
                      // even index → left column, gets right padding; odd → right column, left padding
                      i % 2 === 0 ? 'sm:pr-6' : 'sm:pl-6',
                    )}
                  >
                    <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{f.eventName}</span>
                    <span className="font-semibold tabular-nums">{f.count.toLocaleString()}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">
                {totalFunnel.toLocaleString()} total events across {metrics.funnel.length} stages.
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

function Stat({ label, value, context }: { label: string; value: number; context: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums tracking-tight">{value.toLocaleString()}</p>
      <p className="mt-0.5 truncate text-xs text-muted-foreground">{context}</p>
    </div>
  );
}

function SourceRegistrySection({
  sources,
  onChange,
}: {
  sources: AdminSource[];
  onChange: () => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Source registry</CardTitle>
        <CardDescription>Health and recheck cadence per source. Click a state to set health.</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        {sources.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted-foreground">No sources registered.</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Source</TH>
                <TH>Type</TH>
                <TH className="text-right">Recheck</TH>
                <TH className="text-right">Success</TH>
                <TH>Health</TH>
              </TR>
            </THead>
            <TBody>
              {sources.map((s) => (
                <SourceRow key={s.id} source={s} onChange={onChange} />
              ))}
            </TBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function SourceRow({ source, onChange }: { source: AdminSource; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);

  async function patch(body: { healthStatus?: string; recheckIntervalDays?: number }) {
    setBusy(true);
    setRowError(null);
    try {
      await api.patch(`/admin/source-registry/${source.id}`, body);
      onChange();
    } catch (err) {
      setRowError(err instanceof ApiError ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <TR className="hover:bg-muted/60">
      <TD className="min-w-0 font-medium">
        <span className="block truncate">{source.sourceName}</span>
        {rowError && <span className="mt-0.5 block text-xs text-destructive">{rowError}</span>}
      </TD>
      <TD className="text-muted-foreground">{source.sourceType}</TD>
      <TD className="text-right tabular-nums text-muted-foreground">{source.recheckIntervalDays}d</TD>
      <TD className="text-right tabular-nums text-muted-foreground">{source.successRate}%</TD>
      <TD>
        {/* Single source of truth: the segmented control IS the health indicator —
            the active segment carries the status tone, so no separate badge is needed. */}
        <div className="flex flex-wrap gap-1" role="group" aria-label={`Health for ${source.sourceName}`}>
          {(['healthy', 'degraded', 'down'] as const).map((h) => {
            const active = source.healthStatus === h;
            const tone = HEALTH_TONE[h] ?? 'neutral';
            return (
              <button
                key={h}
                type="button"
                disabled={busy || active}
                onClick={() => patch({ healthStatus: h })}
                aria-pressed={active}
                className={cn(
                  'rounded-md px-2 py-0.5 text-xs font-medium transition-colors disabled:cursor-default',
                  active
                    ? tone === 'success'
                      ? 'bg-success/15 text-success'
                      : tone === 'warning'
                        ? 'bg-warning/15 text-warning-foreground'
                        : 'bg-destructive/10 text-destructive'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50',
                )}
              >
                {active && tone === 'success' && <span aria-hidden>✓ </span>}
                {active && tone !== 'success' && <span aria-hidden>! </span>}
                {h}
              </button>
            );
          })}
        </div>
      </TD>
    </TR>
  );
}

function JobsSection({ jobs }: { jobs: AdminJob[] }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Recent jobs</CardTitle>
        <CardDescription>Latest discovery jobs across all users.</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        {jobs.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted-foreground">No jobs yet.</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Type</TH>
                <TH>Status</TH>
                <TH>Started</TH>
                <TH>By</TH>
              </TR>
            </THead>
            <TBody>
              {jobs.map((j) => (
                <TR key={j.id} className="hover:bg-muted/60">
                  <TD className="min-w-0 font-medium">
                    <span className="block truncate">{j.jobType}</span>
                  </TD>
                  <TD>
                    <Badge tone={JOB_TONE[j.status] ?? 'neutral'}>{j.status}</Badge>
                    {j.errorMessage && (
                      <span className="mt-0.5 block max-w-[12rem] truncate text-xs text-destructive">
                        {j.errorMessage}
                      </span>
                    )}
                  </TD>
                  <TD className="whitespace-nowrap text-xs text-muted-foreground">{fmt(j.startedAt)}</TD>
                  <TD className="text-xs text-muted-foreground">{j.createdBy}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function EscalationsSection({ escalations }: { escalations: AdminEscalation[] }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Escalations</CardTitle>
        <CardDescription>Findings escalated for manual review.</CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        {escalations.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted-foreground">No escalations.</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Finding</TH>
                <TH className="text-right">Risk</TH>
                <TH className="text-right">Conf</TH>
                <TH>Discovered</TH>
              </TR>
            </THead>
            <TBody>
              {escalations.map((e) => (
                <TR key={e.id} className="hover:bg-muted/60">
                  <TD className="min-w-0">
                    <span className="block truncate font-medium">{e.title ?? 'Untitled finding'}</span>
                    <a
                      href={safeHref(e.sourceUrl)}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="block max-w-[14rem] truncate text-xs text-muted-foreground underline decoration-dotted"
                    >
                      {e.sourceUrl}
                    </a>
                  </TD>
                  <TD className="text-right">
                    <Badge tone="danger">{e.riskScore}</Badge>
                  </TD>
                  <TD className="text-right">
                    <Badge tone="neutral" glyph={false}>
                      {e.confidenceScore}
                    </Badge>
                  </TD>
                  <TD className="whitespace-nowrap text-xs text-muted-foreground">{fmt(e.discoveredAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function BreakGlassSection() {
  const [targetUserId, setTargetUserId] = useState('');
  const [justification, setJustification] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    setResult(null);
    if (!targetUserId.trim() || !justification.trim()) {
      setError('Both a target user id and a justification are required.');
      return;
    }
    setBusy(true);
    try {
      await api.post('/admin/break-glass', {
        targetUserId: targetUserId.trim(),
        justification: justification.trim(),
      });
      setResult('Break-glass access logged. The user has been notified.');
      setTargetUserId('');
      setJustification('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Break-glass request failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Break-glass access</CardTitle>
        <CardDescription>
          Justification is required and recorded in the tamper-evident audit log. The affected user
          is notified automatically.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="max-w-xl space-y-4" onSubmit={submit}>
          <Field
            id="break-glass-target"
            label="Target user id"
            placeholder="00000000-0000-0000-0000-000000000000"
            value={targetUserId}
            onChange={(e) => setTargetUserId(e.target.value)}
            required
          />
          <div className="space-y-1.5">
            <label htmlFor="break-glass-justification" className="block text-sm font-medium text-foreground">
              Justification
            </label>
            <Textarea
              id="break-glass-justification"
              placeholder="Why is this access necessary?"
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
              required
            />
          </div>
          {error && <Alert tone="error">{error}</Alert>}
          {result && <Alert tone="success">{result}</Alert>}
          <Button
            type="submit"
            variant="destructive"
            loading={busy}
            disabled={!targetUserId.trim() || !justification.trim()}
          >
            Log break-glass access
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
