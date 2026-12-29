'use client';

import * as React from 'react';
import { adminApi, type InfrastructureLookup } from '../../../../lib/api';
import { Alert } from '../../../../components/ui/alert';
import { Badge } from '../../../../components/ui/badge';
import { Button } from '../../../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../components/ui/card';
import { Field } from '../../../../components/ui/field';
import { EmptyState } from '../../../../components/ui/empty-state';
import { Table, THead, TBody, TR, TH, TD } from '../../../../components/ui/table';
import { useToast } from '../../../../components/ui/toast';
import { errorMessage } from './shared';

/** Same rule as the API (apps/api/src/modules/osint/osint.routes.ts): a bare hostname only. */
const DOMAIN_RE = /^[a-zA-Z0-9][a-zA-Z0-9.-]*[a-zA-Z0-9]$/;

/**
 * Shodan lookup (POST /osint/infrastructure). There is no "is Shodan configured"
 * endpoint and every call writes an audit entry, so we never probe on load: the first
 * lookup tells us (`live: false`), and from then on the tab shows "not configured".
 */
export function InfrastructureTab({
  configured,
  onConfigured,
}: {
  configured: boolean | null;
  onConfigured: (live: boolean | null) => void;
}) {
  const { toast } = useToast();
  const [domain, setDomain] = React.useState('');
  const [touched, setTouched] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<InfrastructureLookup | null>(null);

  const d = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const fieldError = !d ? 'Enter a domain.' : d.length < 3 || d.length > 253 || !DOMAIN_RE.test(d) ? 'Enter a bare domain, e.g. example.com.' : undefined;

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setTouched(true);
    if (fieldError) return;
    setBusy(true);
    setError(null);
    try {
      const r = await adminApi.infrastructure(d);
      onConfigured(r.live);
      if (r.live) {
        setResult(r);
        toast({ tone: 'success', title: `Lookup for ${r.query} finished`, description: `${r.count} exposed service${r.count === 1 ? '' : 's'} found.` });
      } else {
        setResult(null);
      }
    } catch (e) {
      setError(errorMessage(e, 'The lookup did not complete. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {configured === false && (
        <Alert
          tone="warning"
          title="Shodan is not configured"
          action={
            <Button size="sm" variant="outline" onClick={() => onConfigured(null)}>
              Check again
            </Button>
          }
        >
          This server has no <code className="font-mono text-xs">SHODAN_API_KEY</code>, so lookups return nothing. Add the key to the API environment and
          restart it to enable live infrastructure lookups.
        </Alert>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Infrastructure lookup</CardTitle>
          <CardDescription>
            Internet-exposed services that reference a domain, from Shodan. Use only for a domain tied to a support case. Each lookup is recorded in the
            audit log.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <Field
              id="infra-domain"
              label="Domain"
              placeholder="example.com"
              autoComplete="off"
              spellCheck={false}
              inputMode="url"
              className="sm:w-80"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              error={touched ? fieldError : undefined}
              hint="Hostname only: no paths or Shodan filters."
              disabled={configured === false}
            />
            <Button type="submit" variant="outline" loading={busy} disabled={configured === false} className="sm:mt-[26px]">
              Look up
            </Button>
          </form>
          {error && (
            <Alert tone="error" className="mt-4" title="Lookup failed">
              {error}
            </Alert>
          )}
        </CardContent>
      </Card>

      {result && (
        <Card>
          <CardHeader action={<Badge tone="neutral" glyph={false}>{result.count} found</Badge>}>
            <CardTitle>
              Results for <span className="font-mono">{result.query}</span>
            </CardTitle>
            <CardDescription>Service metadata only. Raw banners are never stored.</CardDescription>
          </CardHeader>
          {result.results.length === 0 ? (
            <EmptyState bare title="No exposed services found" description="Shodan has nothing indexed for this hostname right now." />
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Host</TH>
                  <TH numeric>Port</TH>
                  <TH>Service</TH>
                  <TH>Organisation</TH>
                  <TH>Summary</TH>
                </TR>
              </THead>
              <TBody>
                {result.results.map((s, i) => (
                  <TR key={`${s.ip}:${s.port}:${i}`}>
                    <TD>
                      <p className="font-mono text-13 text-foreground">{s.ip}</p>
                      {s.hostnames.length > 0 && <p className="max-w-[14rem] truncate text-xs text-muted-foreground">{s.hostnames.join(', ')}</p>}
                    </TD>
                    <TD numeric>
                      {s.port}/{s.transport}
                    </TD>
                    <TD className="text-13">{s.product ?? '—'}</TD>
                    <TD className="text-13 text-muted-foreground">{s.org ?? '—'}</TD>
                    <TD className="max-w-[18rem] truncate text-13 text-muted-foreground" title={s.summary}>
                      {s.summary}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Card>
      )}
    </div>
  );
}
