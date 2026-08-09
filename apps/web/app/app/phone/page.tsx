'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import {
  ApiError,
  phoneApi,
  type PhoneLookupResult,
  type PhoneLookupSource,
} from '../../../lib/api';
import { safeHref } from '../../../lib/utils';
import { Button } from '../../../components/ui/button';
import { Field } from '../../../components/ui/field';
import { Alert } from '../../../components/ui/alert';
import { Badge } from '../../../components/ui/badge';
import { EmptyState } from '../../../components/ui/empty-state';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../../components/ui/card';

function riskBadge(score: number) {
  if (score >= 60) return <Badge tone="danger">High risk</Badge>;
  if (score >= 40) return <Badge tone="warning">Moderate</Badge>;
  return <Badge tone="neutral">Low</Badge>;
}

export default function PhoneLookupPage() {
  const { user } = useAuth();
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PhoneLookupResult | null>(null);
  // findingId → 'pending' | 'requested' | error message
  const [removal, setRemoval] = useState<Record<string, string>>({});

  if (!user.emailVerified) {
    return (
      <EmptyState
        title="Verify your email first"
        description="Phone lookup is a sensitive search, so it needs a verified account."
      />
    );
  }

  async function onLookup(e: React.FormEvent) {
    e.preventDefault();
    if (!phone.trim()) return;
    setError(null);
    setLoading(true);
    setResult(null);
    try {
      setResult(await phoneApi.lookup(phone.trim()));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Lookup failed. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  async function onRequestRemoval(source: PhoneLookupSource) {
    setRemoval((r) => ({ ...r, [source.findingId]: 'pending' }));
    try {
      await phoneApi.requestRemoval(source.findingId);
      setRemoval((r) => ({ ...r, [source.findingId]: 'requested' }));
    } catch (err) {
      setRemoval((r) => ({
        ...r,
        [source.findingId]: err instanceof ApiError ? err.message : 'Could not start removal.',
      }));
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Phone lookup</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Enter your phone number to see which data brokers and people-search sites list it — then
          request its removal. We only search your own number, and this needs data-broker consent.
        </p>
      </div>

      <Card>
        <CardContent className="pt-6">
          <form onSubmit={onLookup} className="flex flex-wrap items-end gap-3">
            <Field
              label="Your phone number"
              id="phone"
              type="tel"
              inputMode="tel"
              placeholder="(512) 555-0199"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              autoComplete="tel"
              className="min-w-[16rem] flex-1"
            />
            <Button type="submit" loading={loading} disabled={!phone.trim()}>
              Check my number
            </Button>
          </form>
          {error && (
            <div className="mt-3">
              <Alert tone="error">{error}</Alert>
            </div>
          )}
        </CardContent>
      </Card>

      {result && (
        <Card>
          <CardHeader>
            <CardTitle>
              {result.sources.length === 0
                ? `No listings found for ${result.phoneMasked}`
                : `${result.sources.length} source${result.sources.length === 1 ? '' : 's'} list ${result.phoneMasked}`}
            </CardTitle>
            <CardDescription>
              Scanned {result.scannedSources} data brokers. Request removal to start a guided opt-out
              for each listing.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {result.sources.length === 0 ? (
              <EmptyState
                title="Nothing found"
                description="No consented source currently lists this number. We'll keep monitoring."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] text-sm">
                  <thead>
                    <tr className="text-muted-foreground border-b border-border text-left text-xs uppercase tracking-wide">
                      <th className="py-2 pr-3 font-medium">Source</th>
                      <th className="py-2 pr-3 font-medium">Type</th>
                      <th className="py-2 pr-3 font-medium">Risk</th>
                      <th className="py-2 pr-3 font-medium">Details</th>
                      <th className="py-2 font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.sources.map((s) => {
                      const state = removal[s.findingId];
                      return (
                        <tr key={s.findingId} className="border-b border-border/60 align-top">
                          <td className="py-3 pr-3 font-medium">{s.sourceName ?? 'Unknown source'}</td>
                          <td className="text-muted-foreground py-3 pr-3">{s.sourceType ?? '—'}</td>
                          <td className="py-3 pr-3">{riskBadge(s.riskScore)}</td>
                          <td className="text-muted-foreground min-w-0 max-w-[16rem] py-3 pr-3">
                            <p className="truncate">{s.snippet ?? '—'}</p>
                            <a
                              href={safeHref(s.url)}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="text-primary text-xs underline underline-offset-2"
                            >
                              View listing
                            </a>
                          </td>
                          <td className="py-3">
                            {state === 'requested' ? (
                              <Link href="/app/actions" className="text-success text-xs underline">
                                Removal started →
                              </Link>
                            ) : state && state !== 'pending' ? (
                              <span className="text-danger text-xs">{state}</span>
                            ) : (
                              <Button
                                size="sm"
                                variant="secondary"
                                loading={state === 'pending'}
                                onClick={() => onRequestRemoval(s)}
                              >
                                Request removal
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
