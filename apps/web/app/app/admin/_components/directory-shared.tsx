import * as React from 'react';
import type { DirectoryCheckOutcome, OptOutMethod } from '../../../../lib/api';
import type { SeverityLevel } from '../../../../lib/severity';
import { SeverityGlyph } from '../../../../components/ui/severity-badge';

export const METHOD_LABEL: Record<OptOutMethod, string> = {
  online_form: 'Online form',
  email: 'Email',
  online_and_email: 'Form or email',
  mail: 'Post or fax',
  phone: 'Phone',
  account_required: 'Account needed',
  parent_handles: 'Parent handles it',
  none_known: 'None known',
};

export const OUTCOME: Record<DirectoryCheckOutcome, { label: string; level: SeverityLevel }> = {
  ok: { label: 'Page answered', level: 'resolved' },
  changed: { label: 'Page changed', level: 'medium' },
  http_error: { label: 'Page failed', level: 'high' },
  refused: { label: 'Refuses robots', level: 'low' },
  could_not_check: { label: 'Could not check', level: 'low' },
};

export const TIER_LABEL: Record<number, string> = { 1: 'First', 2: 'Standard', 3: 'Long tail' };

const FIELD_NAME: Record<string, string> = {
  record: 'Record created',
  suggestion: 'Suggestion rejected',
  directoryStatus: 'Status',
  sourceName: 'Name',
  baseUrl: 'Website',
  optOutUrl: 'Opt-out link',
  optOutMethod: 'Method',
  parentSourceId: 'Parent site',
  contactEmails: 'Contact emails',
  contactUrl: 'Contact page',
  privacyPolicyUrl: 'Privacy policy',
  requiresEmailVerification: 'Email verification',
  requiresPhoneVerification: 'Phone verification',
  requiresId: 'ID',
  requiresAccount: 'Account',
  requiresListingUrl: 'Listing link',
  optOutOnListing: 'Opt-out on the listing',
  jurisdiction: 'Jurisdiction',
  removalNotes: 'Instructions',
  removalSupported: 'Removal supported',
  priorityTier: 'Priority',
  scanEnabled: 'In scans',
};
export const fieldName = (f: string) => FIELD_NAME[f] ?? f;

/** Any stored value as short text. */
export function showValue(field: string, v: unknown): string {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) return 'none';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (field === 'optOutMethod') return METHOD_LABEL[v as OptOutMethod] ?? String(v);
  if (field === 'priorityTier') return TIER_LABEL[Number(v)] ?? String(v);
  return String(v);
}

export function ChangeValue({ field, from, to }: { field: string; from: unknown; to: unknown }) {
  return (
    <span className="[overflow-wrap:anywhere]">
      <span className="text-muted-foreground">{showValue(field, from)}</span>
      <span aria-hidden> → </span>
      <span className="sr-only"> changed to </span>
      <span className="text-foreground">{showValue(field, to)}</span>
    </span>
  );
}

export function GlyphLabel({ level, children }: { level: SeverityLevel; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-13 text-foreground">
      <SeverityGlyph level={level} />
      {children}
    </span>
  );
}
