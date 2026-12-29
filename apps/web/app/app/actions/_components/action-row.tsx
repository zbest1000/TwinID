'use client';

import * as React from 'react';
import { ProgressBar } from '../../../../components/ui/progress-bar';
import type { ActionWithStatus, MonitoringRule } from '../../../../lib/api';
import { ActionStatus } from './action-status';
import { PUBLIC_RECORD_LABEL, actionTypeLabel, displayStatusOf, fmtDay, isPublicRecordNotApplicable, needsApproval, nextLine } from './model';

/** "Day N of 45" with a determinate bar (real elapsed days, never a timer). */
export function DeadlineClock({ action, className }: { action: ActionWithStatus; className?: string }) {
  const day = action.dayOfDeadline;
  const total = action.deadlineDays;
  if (!day || !total) return null;
  const over = action.overdue || day > total;
  return (
    <div className={className}>
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="font-mono tabular-nums text-muted-foreground">
          {over ? (
            <>
              <span className="text-high">day {day}</span> of {total}, past deadline
            </>
          ) : (
            <>
              day {day} of {total}
            </>
          )}
        </span>
        {action.deadlineAt && (
          <span className="font-mono tabular-nums text-subtle-foreground">deadline {fmtDay(action.deadlineAt)}</span>
        )}
      </div>
      <ProgressBar
        value={Math.min(day, total)}
        max={total}
        size="sm"
        tone={over ? 'high' : 'medium'}
        label="Broker response window"
        valueText={`Day ${day} of ${total}${over ? ', past the deadline' : ''}`}
        className="mt-1.5"
      />
    </div>
  );
}

export function ActionRow({
  action,
  monitoring,
  agentAuthorized,
  onOpen,
}: {
  action: ActionWithStatus;
  monitoring: MonitoringRule | null;
  agentAuthorized: boolean;
  onOpen: (id: string) => void;
}) {
  const status = displayStatusOf(action);
  const title = action.finding.title ?? action.finding.sourceUrl;
  return (
    <li className="border-t border-border first:border-t-0">
      <button
        type="button"
        onClick={() => onOpen(action.id)}
        aria-haspopup="dialog"
        className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-left transition-colors duration-150 hover:bg-surface-2 focus-visible:bg-surface-2"
      >
        <span className="min-w-0 truncate text-sm font-medium text-foreground">{title}</span>
        <span className="justify-self-end">
          {needsApproval(action) ? (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-primary">
              <svg aria-hidden width="12" height="12" viewBox="0 0 12 12">
                <circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" strokeWidth="1.5" />
                <circle cx="6" cy="6" r="1.6" fill="currentColor" />
              </svg>
              Needs your approval
            </span>
          ) : (
            <ActionStatus status={status} label={isPublicRecordNotApplicable(action) ? PUBLIC_RECORD_LABEL : undefined} />
          )}
        </span>
        <span className="col-span-2 min-w-0 text-xs text-muted-foreground">
          <span className="text-subtle-foreground">{actionTypeLabel(action)}</span>
          <span aria-hidden className="mx-1.5 text-subtle-foreground">
            ·
          </span>
          {nextLine(action, monitoring, agentAuthorized)}
        </span>
        {status === 'awaiting_response' && <DeadlineClock action={action} className="col-span-2 mt-1" />}
      </button>
    </li>
  );
}
