'use client';

import * as React from 'react';
import { ApiError, brokersApi, type BrokerContact, type BrokerDetail } from '../../../lib/api';
import {
  Alert,
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  Input,
  LoadingRows,
  PageHeader,
  Segmented,
  SeverityGlyph,
  Skeleton,
} from '../../../components/ui';
import { BrokerContactBlock, ExternalLink, FRESHNESS } from '../../../components/broker-contact';

const PAGE = 50;
type Scope = 'all' | 'scanned' | 'info';
const SCANNED: Record<Scope, boolean | undefined> = { all: undefined, scanned: true, info: false };

const hostOf = (url: string | null) => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, '') : null;
  } catch {
    return null;
  }
};

export default function BrokersPage() {
  const [search, setSearch] = React.useState('');
  const [q, setQ] = React.useState('');
  const [scope, setScope] = React.useState<Scope>('all');
  const [items, setItems] = React.useState<BrokerContact[] | null>(null);
  const [total, setTotal] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [open, setOpen] = React.useState<BrokerContact | null>(null);
  const req = React.useRef(0);

  React.useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const load = React.useCallback(async () => {
    const id = ++req.current;
    setError(null);
    try {
      const page = await brokersApi.list({ q, scanned: SCANNED[scope], limit: PAGE });
      if (id !== req.current) return;
      setItems(page.items);
      setTotal(page.total);
    } catch (e) {
      if (id === req.current) setError(e instanceof ApiError ? e.message : 'We could not load the broker directory. Try again.');
    }
  }, [q, scope]);
  React.useEffect(() => void load(), [load]);

  async function more() {
    const id = req.current;
    setLoadingMore(true);
    try {
      const page = await brokersApi.list({ q, scanned: SCANNED[scope], limit: PAGE, offset: items?.length ?? 0 });
      if (id === req.current) setItems((cur) => [...(cur ?? []), ...page.items]);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'We could not load more brokers. Try again.');
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Brokers"
        description="The data brokers and people-search sites TwinID knows, and how to ask each one to remove you."
      />
      <p className="max-w-3xl text-13 text-muted-foreground">
        Your scans search the sites marked <span className="text-foreground">Scanned</span>. For the rest we list how to opt
        out, so you can check and contact them yourself. We cannot promise a broker complies.
      </p>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          type="search"
          aria-label="Search brokers"
          placeholder="Search by name or website"
          autoComplete="off"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="sm:max-w-xs"
        />
        <Segmented
          label="Which brokers"
          value={scope}
          onChange={setScope}
          items={[
            { value: 'all', label: 'All' },
            { value: 'scanned', label: 'Scanned' },
            { value: 'info', label: 'Opt-out info only' },
          ]}
        />
        {total !== null && !error && (
          <p className="text-xs text-subtle-foreground sm:ml-auto" aria-live="polite">
            <span className="font-mono tabular-nums">{total}</span> {total === 1 ? 'broker' : 'brokers'}
          </p>
        )}
      </div>

      {error && (
        <Alert tone="error" title="The directory did not load" action={<Button size="sm" variant="outline" onClick={() => void load()}>Try again</Button>}>
          {error}
        </Alert>
      )}
      {items === null ? (
        !error && <LoadingRows variant="list" rows={8} />
      ) : items.length === 0 ? (
        <EmptyState
          title={q ? `No broker matches “${q}”` : 'No brokers to show'}
          description="Try the site’s web address, or part of its name. If a site lists you and is not here, look for a privacy or opt-out link at the bottom of its pages."
        />
      ) : (
        <>
          <Card>
            <ul className="divide-y divide-border">
              {items.map((b) => (
                <li key={b.id}>
                  <button
                    type="button"
                    onClick={() => setOpen(b)}
                    className="row-hover grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-left max-sm:min-h-11 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_9rem_8.5rem]"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-foreground">{b.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {b.handledBy ? `Handled by ${b.handledBy.name}` : (hostOf(b.website) ?? 'No single website')}
                      </span>
                    </span>
                    <span className="truncate text-13 text-muted-foreground max-md:hidden">
                      {b.removalSupported ? b.methodLabel : 'Public record, usually not removed'}
                    </span>
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground max-md:hidden">
                      {b.removalSupported && (
                        <>
                          <SeverityGlyph level={FRESHNESS[b.freshness.status].level} />
                          {FRESHNESS[b.freshness.status].label}
                        </>
                      )}
                    </span>
                    <span className="justify-self-end">
                      <ScanBadge scanned={b.scanned} />
                    </span>
                    <span className="col-span-2 truncate text-xs text-subtle-foreground md:hidden">
                      {b.removalSupported ? `${b.methodLabel} · ${FRESHNESS[b.freshness.status].label}` : 'Public record, usually not removed'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {total !== null && items.length < total && (
            <div className="flex justify-center">
              <Button variant="outline" loading={loadingMore} onClick={() => void more()}>
                Show more
              </Button>
            </div>
          )}
        </>
      )}

      <BrokerDrawer broker={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function ScanBadge({ scanned }: { scanned: boolean }) {
  return scanned ? (
    <Badge tone="primary" glyph={false}>
      Scanned
    </Badge>
  ) : (
    <Badge glyph={false}>Opt-out info only</Badge>
  );
}

function BrokerDrawer({ broker, onClose }: { broker: BrokerContact | null; onClose: () => void }) {
  const [detail, setDetail] = React.useState<BrokerDetail | null>(null);
  const [failed, setFailed] = React.useState(false);
  const id = broker?.id;
  React.useEffect(() => {
    setDetail(null);
    setFailed(false);
    if (!id) return;
    let live = true;
    brokersApi.get(id).then(
      (d) => live && setDetail(d),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [id]);
  if (!broker) return null;
  const b = detail ?? broker;
  return (
    <Drawer open onClose={onClose} title={b.name} description={hostOf(b.website) ?? undefined}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <ScanBadge scanned={b.scanned} />
          <span className="text-xs text-muted-foreground">
            {b.scanned ? 'Your scans search this site.' : 'Your scans do not search this site.'}
          </span>
        </div>
        {b.removalSupported ? (
          <BrokerContactBlock contact={b} showName={!!b.handledBy} />
        ) : (
          <div className="rounded-lg border border-border bg-surface-1 px-4 py-3.5 text-13 text-muted-foreground">
            <p className="font-medium text-foreground">This source generally does not remove records</p>
            <p className="mt-1.5">{b.instructions}</p>
          </div>
        )}
        {b.website && (
          <p className="text-13">
            <ExternalLink href={b.website}>Open {hostOf(b.website)}</ExternalLink>
          </p>
        )}
        {!detail && !failed && <Skeleton className="h-4 w-2/3" />}
        {detail?.outcomes && (
          <p className="text-13 text-muted-foreground">
            Of <span className="font-mono text-foreground">{detail.outcomes.requests}</span> requests TwinID users sent here,{' '}
            <span className="font-mono text-foreground">{detail.outcomes.verifiedGonePct ?? 0}%</span> of the listings were gone
            when we re-checked
            {detail.outcomes.medianDaysToRemoval !== null && (
              <>
                , typically within <span className="font-mono text-foreground">{Math.ceil(detail.outcomes.medianDaysToRemoval)}</span> days
              </>
            )}
            . That is no promise for yours.
          </p>
        )}
      </div>
    </Drawer>
  );
}
