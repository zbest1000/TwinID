'use client';

import * as React from 'react';
import type { AdminEscalation } from '../../../../lib/api';
import { Card } from '../../../../components/ui/card';
import { SeverityBadge } from '../../../../components/ui/severity-badge';
import { ConfidenceMeter } from '../../../../components/ui/confidence-meter';
import { EmptyState } from '../../../../components/ui/empty-state';
import { LoadingRows } from '../../../../components/ui/skeleton';
import { Table, THead, TBody, TR, TH, TD } from '../../../../components/ui/table';
import { severityForRisk } from '../../../../lib/severity';
import { safeHref } from '../../../../lib/utils';
import { SectionError, UpdatedLine, formatDateTime, formatRelative, hostOf, humanize, useNow, type Resource } from './shared';

function SourceLink({ url }: { url: string }) {
  return (
    <a
      href={safeHref(url)}
      target="_blank"
      rel="noopener noreferrer"
      className="block truncate text-xs text-muted-foreground hover:text-primary hover:underline"
      title={url}
    >
      {hostOf(url) || url}
    </a>
  );
}

export function EscalationsTab({ escalations }: { escalations: Resource<AdminEscalation[]> }) {
  const now = useNow();
  const list = escalations.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-13 text-muted-foreground">Findings people escalated for manual review, newest first (latest 50).</p>
        <UpdatedLine
          loadedAt={escalations.loadedAt}
          refreshing={escalations.refreshing}
          onRefresh={() => void escalations.reload({ silent: !!escalations.data })}
          now={now}
        />
      </div>
      {escalations.error && !escalations.data ? (
        <SectionError what="escalations" message={escalations.error} onRetry={() => void escalations.reload()} />
      ) : (
        <Card>
          {escalations.loading || !escalations.data ? (
            <div className="p-4">
              <LoadingRows variant="table" rows={5} />
            </div>
          ) : list.length === 0 ? (
            <EmptyState
              bare
              title="No escalations waiting"
              description="When someone escalates a finding for manual review it shows up here with its risk and match confidence."
            />
          ) : (
            <>
              <ul className="divide-y divide-border md:hidden">
                {list.map((e) => (
                  <li key={e.id} className="space-y-1.5 px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">{e.title ?? 'Untitled finding'}</p>
                        <SourceLink url={e.sourceUrl} />
                      </div>
                      <SeverityBadge level={severityForRisk(e.riskScore)} />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <ConfidenceMeter score={e.confidenceScore} variant="inline" />
                      <span className="text-xs text-subtle-foreground">{formatRelative(e.discoveredAt, now)}</span>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden md:block">
                <Table>
                  <THead>
                    <TR>
                      <TH>Finding</TH>
                      <TH>Risk</TH>
                      <TH>Match</TH>
                      <TH>Ownership</TH>
                      <TH>Discovered</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {list.map((e) => (
                      <TR key={e.id} className="hover:bg-surface-2/50">
                        <TD className="max-w-[22rem] py-2">
                          <p className="truncate font-medium text-foreground">{e.title ?? 'Untitled finding'}</p>
                          <SourceLink url={e.sourceUrl} />
                        </TD>
                        <TD className="whitespace-nowrap">
                          <SeverityBadge level={severityForRisk(e.riskScore)} />
                          <span className="ml-1.5 font-mono text-xs text-subtle-foreground">{e.riskScore}</span>
                        </TD>
                        <TD>
                          <ConfidenceMeter score={e.confidenceScore} variant="inline" />
                        </TD>
                        <TD className="text-13 text-muted-foreground">{e.ownershipStatus ? humanize(e.ownershipStatus) : '—'}</TD>
                        <TD className="whitespace-nowrap text-xs text-muted-foreground" title={formatDateTime(e.discoveredAt)}>
                          {formatRelative(e.discoveredAt, now)}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
