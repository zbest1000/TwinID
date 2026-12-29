import * as React from 'react';
import { Badge, StatusPill } from '../../../../components/ui';
import type { OwnershipStatus } from '../../../../lib/api';
import { OWNERSHIP_WORD } from './format';

/**
 * Small state marker for a finding's lifecycle. Removal states use the shared
 * StatusPill vocabulary (glyph + word); the rest are neutral chips. `new` shows nothing.
 */
export function FindingStatusMark({ status }: { status: string }) {
  switch (status) {
    case 'reappeared':
      return <StatusPill status="reappeared" />;
    case 'removed':
      return <StatusPill status="verified_gone" />;
    case 'action_in_progress':
      return <StatusPill status="awaiting_response" />;
    case 'action_pending':
      return <Chip>Removal drafted</Chip>;
    case 'monitoring':
      return <Chip>Monitoring</Chip>;
    case 'ignored':
      return <Chip>Ignored</Chip>;
    case 'escalated':
      return <Chip>Escalated</Chip>;
    case 'failed':
      return <Chip>Removal failed</Chip>;
    default:
      return null;
  }
}

export function OwnershipMark({ ownership }: { ownership: OwnershipStatus }) {
  if (ownership === 'unreviewed') return null;
  return <Chip>{OWNERSHIP_WORD[ownership]}</Chip>;
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <Badge tone="neutral" glyph={false} className="font-normal">
      {children}
    </Badge>
  );
}
