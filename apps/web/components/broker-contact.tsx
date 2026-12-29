import * as React from 'react';
import type { BrokerContact, BrokerFreshness } from '../lib/api';
import type { SeverityLevel } from '../lib/severity';
import { cn, safeHref } from '../lib/utils';
import { Badge } from './ui/badge';
import { SeverityGlyph } from './ui/severity-badge';

/**
 * "Who to contact" for one broker: the route, what they ask for, who else it covers and
 * how fresh the details are. Used by the finding drawer, the actions drawer and the
 * broker directory, so a broker always reads the same.
 */

export const FRESHNESS: Record<BrokerFreshness, { label: string; level: SeverityLevel }> = {
  verified: { label: 'Verified', level: 'resolved' },
  stale: { label: 'Needs re-checking', level: 'medium' },
  unverified: { label: 'Not yet verified', level: 'low' },
  changed: { label: 'May have changed', level: 'medium' },
  broken: { label: 'Link not working', level: 'high' },
};

const LINK =
  'font-medium text-primary underline decoration-transparent underline-offset-[3px] [overflow-wrap:anywhere] hover:decoration-current';

function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/$/, '')}`;
  } catch {
    return url;
  }
}

export function ExternalLink({ href, children }: { href: string; children?: React.ReactNode }) {
  return (
    <a href={safeHref(href)} target="_blank" rel="noopener noreferrer" className={LINK}>
      {children ?? shortUrl(href)}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 py-1.5">
      <dt className="text-13 text-subtle-foreground">{label}</dt>
      <dd className="min-w-0 text-13 text-foreground">{children}</dd>
    </div>
  );
}

export function FreshnessLine({ contact, className }: { contact: BrokerContact; className?: string }) {
  return (
    <p className={cn('flex items-start gap-1.5 text-xs text-muted-foreground', className)}>
      <SeverityGlyph level={FRESHNESS[contact.freshness.status].level} className="mt-0.5" />
      <span>{contact.freshness.text}</span>
    </p>
  );
}

const MAX_COVERED = 6;

export function BrokerContactBlock({ contact: c, showName = true, className }: { contact: BrokerContact; showName?: boolean; className?: string }) {
  const covered = c.alsoCovers.slice(0, MAX_COVERED).map((b) => b.name);
  const more = c.alsoCovers.length - covered.length;
  return (
    <div className={cn('rounded-lg border border-border bg-surface-1 px-4 py-3', className)}>
      <dl className="divide-y divide-border">
        {showName && (
          <Row label="Broker">
            <span className="font-medium">{c.name}</span>
            {c.handledBy && <span className="block text-muted-foreground">Opt-outs handled by {c.handledBy.name}</span>}
          </Row>
        )}
        <Row label="How">{c.methodLabel}</Row>
        {(c.optOutUrl || c.optOutOnListing) && (
          <Row label="Opt-out page">{c.optOutUrl ? <ExternalLink href={c.optOutUrl} /> : 'On the listing page itself'}</Row>
        )}
        {c.contactEmails.length > 0 && (
          <Row label="Email">
            <ul>
              {c.contactEmails.slice(0, 2).map((e) => (
                <li key={e}>
                  <a href={`mailto:${e}`} className={LINK}>
                    {e}
                  </a>
                </li>
              ))}
            </ul>
          </Row>
        )}
        {c.contactUrl && !(c.optOutUrl && c.contactEmails.length > 0) && (
          <Row label="Contact page">
            <ExternalLink href={c.contactUrl} />
          </Row>
        )}
        {c.privacyPolicyUrl && !c.optOutUrl && (
          <Row label="Privacy policy">
            <ExternalLink href={c.privacyPolicyUrl} />
          </Row>
        )}
        <Row label="They ask for">
          {c.requirements.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {c.requirements.map((r) => (
                <li key={r.key}>
                  <Badge glyph={false} className="border border-border bg-transparent">
                    {r.label}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <span className="text-muted-foreground">Nothing recorded beyond your details</span>
          )}
        </Row>
        {covered.length > 0 && (
          <Row label="Also covers">
            {covered.join(', ')}
            {more > 0 && ` and ${more} more`}
          </Row>
        )}
      </dl>
      <p className="mt-2 border-t border-border pt-2.5 text-13 text-muted-foreground [overflow-wrap:anywhere]">{c.instructions}</p>
      {c.idAdvice && <p className="mt-2 text-13 text-muted-foreground">{c.idAdvice}</p>}
      {(c.handledBy || covered.length > 0) && (
        <p className="mt-2 text-xs text-subtle-foreground">
          One request is meant to cover the whole group. We still re-check each listing on its own.
        </p>
      )}
      <FreshnessLine contact={c} className="mt-2.5" />
    </div>
  );
}
