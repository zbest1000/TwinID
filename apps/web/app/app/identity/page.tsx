'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../../lib/auth-context';
import { api, ApiError, uploadsApi, type IdentityDocument, type IdentitySnapshot } from '../../../lib/api';
import { Alert } from '../../../components/ui/alert';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { Field } from '../../../components/ui/field';
import { PageHeader } from '../../../components/ui/page-header';
import { Skeleton } from '../../../components/ui/skeleton';
import { TabPanel, Tabs } from '../../../components/ui/tabs';
import { useToast } from '../../../components/ui/toast';
import { Completeness } from './_components/completeness';
import { DocumentsCard } from './_components/documents-card';
import { ExportButton, ImportButton } from './_components/import-export';
import { NameCard } from './_components/name-card';
import { ResumePanel } from './_components/resume-panel';
import { LockGlyph, SignalEditor } from './_components/signal-editor';
import { KIND_BY_KEY, SIGNAL_KINDS, type SignalKind } from './_components/signal-kinds';
import { BetaNote } from '../../../components/coming-soon';

/** Property and business record searches work, but their removal links are not yet verified. */
const BETA_KINDS = new Set<SignalKind>(['properties', 'businesses']);

const TITLE = 'Your details';
const DESCRIPTION = 'What we search for. These details find pages about you and tell you apart from people with the same name.';

export default function IdentityPage() {
  const { user } = useAuth();
  const [snap, setSnap] = useState<IdentitySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .get<IdentitySnapshot[]>('/identities')
      .then((list) => setSnap(list[0] ?? null))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'We could not load your details.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!user.emailVerified) {
      setLoading(false);
      return;
    }
    load();
  }, [user.emailVerified, load]);

  if (!user.emailVerified) {
    return (
      <div className="space-y-6">
        <PageHeader title={TITLE} description={DESCRIPTION} />
        <Alert tone="warning" title="Confirm your email first">
          You can add your details once your email address is confirmed. Check your inbox for the link.
        </Alert>
      </div>
    );
  }

  const hasProfile = !!snap?.identity;

  return (
    <div className="space-y-6">
      <PageHeader
        title={TITLE}
        description={DESCRIPTION}
        actions={
          !loading && !error ? (
            <>
              <ImportButton snap={snap} onImported={setSnap} />
              <ExportButton />
            </>
          ) : undefined
        }
      />
      {loading ? (
        <IdentitySkeleton />
      ) : error ? (
        <Alert tone="error" title="Your details did not load" action={<Button variant="outline" size="sm" onClick={load}>Retry</Button>}>
          {error}
        </Alert>
      ) : hasProfile && snap ? (
        <IdentityWorkspace snap={snap} onChange={setSnap} />
      ) : (
        <CreateIdentity onCreated={setSnap} />
      )}
    </div>
  );
}

function IdentitySkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <span className="sr-only">Loading your details…</span>
      <div className="space-y-6">
        <Skeleton className="h-28 w-full rounded-lg" />
        <Skeleton className="h-56 w-full rounded-lg" />
        <Skeleton className="h-72 w-full rounded-lg" />
      </div>
      <div className="space-y-6">
        <Skeleton className="h-52 w-full rounded-lg" />
        <Skeleton className="h-28 w-full rounded-lg" />
      </div>
    </div>
  );
}

function IdentityWorkspace({ snap, onChange }: { snap: IdentitySnapshot; onChange: (s: IdentitySnapshot) => void }) {
  const id = snap.identity!.id;
  const [tab, setTab] = useState<SignalKind>('emails');
  const [docs, setDocs] = useState<IdentityDocument[] | null>(null);
  const [docsError, setDocsError] = useState<string | null>(null);

  const loadDocs = useCallback(() => {
    setDocsError(null);
    uploadsApi
      .listDocuments()
      .then((d) => setDocs([...d].sort((a, b) => b.createdAt.localeCompare(a.createdAt))))
      .catch((e) => setDocsError(e instanceof ApiError ? e.message : 'Could not load files.'));
  }, []);
  useEffect(loadDocs, [loadDocs]);

  const add = useCallback(
    async (kind: SignalKind, body: Record<string, unknown>) => {
      onChange(await api.post<IdentitySnapshot>(`/identities/${id}/${kind}`, body));
    },
    [id, onChange],
  );
  const remove = useCallback(
    async (kind: SignalKind, itemId: string) => {
      onChange(await api.del<IdentitySnapshot>(`/identities/${id}/${kind}/${itemId}`));
    },
    [id, onChange],
  );

  const kind = KIND_BY_KEY[tab];

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-6">
        <Completeness snap={snap} />
        <NameCard snap={snap} onChange={onChange} />

        <Card>
          <CardHeader>
            <CardTitle>Other details we match on</CardTitle>
            <CardDescription>Each one is searched for and used to score whether a result is really you.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Tabs<SignalKind>
              id="signals"
              label="Kinds of detail"
              variant="pills"
              value={tab}
              onChange={setTab}
              items={SIGNAL_KINDS.map((k) => ({ value: k.key, label: k.label, count: k.items(snap).length }))}
              // Eight tabs: on phones the row scrolls inside itself instead of wrapping into three lines.
              className="max-sm:-mx-1 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:p-1"
            />
            <TabPanel id="signals" value={tab} active={tab} className="space-y-3 outline-none">
              {BETA_KINDS.has(kind.key) && <BetaNote />}
              <SignalEditor
                key={kind.key}
                kind={kind}
                items={kind.items(snap)}
                onAdd={(body) => add(kind.key, body)}
                onRemove={(itemId) => remove(kind.key, itemId)}
              />
            </TabPanel>
          </CardContent>
        </Card>
      </div>

      <aside className="min-w-0 space-y-6" aria-label="Import and files">
        <ResumePanel snap={snap} onAdd={add} onUploaded={loadDocs} />
        <DocumentsCard
          docs={docs}
          error={docsError}
          onRetry={loadDocs}
          onDeleted={(docId) => setDocs((d) => (d ? d.filter((x) => x.id !== docId) : d))}
        />
        <PrivacyNote />
      </aside>
    </div>
  );
}

function PrivacyNote() {
  const link = 'text-primary underline decoration-transparent underline-offset-[3px] hover:decoration-current';
  return (
    <section aria-labelledby="privacy-title" className="rounded-lg border border-border px-4 py-3.5">
      <h2 id="privacy-title" className="text-13 font-medium text-foreground">
        How we handle these details
      </h2>
      <ul className="mt-2 space-y-2 text-13 text-muted-foreground">
        <li className="flex items-start gap-2">
          <LockGlyph className="mt-1 text-subtle-foreground" />
          <span>Phone numbers, property addresses and your date of birth are stored encrypted.</span>
        </li>
        <li className="flex items-start gap-2">
          <Dot />
          <span>We never ask for your Social Security number or any other government ID number.</span>
        </li>
        <li className="flex items-start gap-2">
          <Dot />
          <span>
            We only search the kinds of sources you allow in{' '}
            <Link href="/app/consent" className={link}>
              What we scan
            </Link>
            .
          </span>
        </li>
        <li className="flex items-start gap-2">
          <Dot />
          <span>
            Export downloads everything TwinID holds about your account as one JSON file, with links to download each
            stored file. Account deletion is in{' '}
            <Link href="/app/security" className={link}>
              Security
            </Link>
            .
          </span>
        </li>
      </ul>
    </section>
  );
}

function Dot() {
  return <span aria-hidden className="mt-[7px] h-1 w-1 shrink-0 translate-x-1 rounded-full bg-subtle-foreground mr-2" />;
}

function CreateIdentity({ onCreated }: { onCreated: (s: IdentitySnapshot) => void }) {
  const { toast } = useToast();
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!first.trim() || !last.trim()) {
      setError('Enter your first and last name.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await api.post<IdentitySnapshot>('/identities', {
        legalFirstName: first.trim(),
        legalLastName: last.trim(),
      });
      onCreated(result);
      toast({ tone: 'success', title: 'Profile started', description: 'Add two more details to run your first scan.' });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create your profile. Try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card tone="raised" className="max-w-2xl">
      <CardHeader>
        <CardTitle>Start with your legal name</CardTitle>
        <CardDescription>
          It is the core of every search. Next you can add emails, phones, places and more; three details are enough
          for a first scan. Or use Import above to bring in a TwinID file.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="first" label="Legal first name" autoComplete="given-name" value={first} onChange={(e) => setFirst(e.target.value)} />
            <Field id="last" label="Legal last name" autoComplete="family-name" value={last} onChange={(e) => setLast(e.target.value)} />
          </div>
          {error && (
            <p role="alert" className="flex items-start gap-1.5 text-xs font-medium text-critical">
              <span aria-hidden className="text-[9px] leading-4">◆</span>
              {error}
            </p>
          )}
          <Button type="submit" loading={loading}>
            Create profile
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
