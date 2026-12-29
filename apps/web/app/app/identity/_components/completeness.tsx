import { Card } from '../../../../components/ui/card';
import { ProgressBar } from '../../../../components/ui/progress-bar';
import { MIN_DETAILS_TO_SCAN, SIGNAL_KINDS } from './signal-kinds';
import type { IdentitySnapshot } from '../../../../lib/api';

/**
 * Summary before detail: how many details are on file and whether that is enough to scan.
 */
export function Completeness({ snap }: { snap: IdentitySnapshot }) {
  const count = snap.signalCount;
  const ready = count >= MIN_DETAILS_TO_SCAN;
  const missing = MIN_DETAILS_TO_SCAN - count;
  const hasName = !!(snap.identity?.legalFirstName && snap.identity?.legalLastName);
  const missingKinds = [
    ...(hasName ? [] : ['full name']),
    ...SIGNAL_KINDS.filter((k) => k.items(snap).length === 0).map((k) => k.label.toLowerCase()),
    ...(snap.identity?.dateOfBirth ? [] : ['date of birth']),
  ];

  return (
    <Card tone="raised" className="p-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="text-13 font-medium text-muted-foreground">Details on your profile</p>
          <p className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-display font-medium tabular-nums text-foreground">{count}</span>
            <span className="text-sm text-foreground">
              {ready ? (
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="text-resolved">✓</span> Enough to scan
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="text-high">▲</span>
                  Add {missing} more to run a scan
                </span>
              )}
            </span>
          </p>
          <p className="mt-0.5 text-13 text-muted-foreground">
            More details make matches more accurate.{' '}
            {hasName ? 'Your full name counts as one.' : 'Start with your full name; it counts as one.'}
          </p>
          {missingKinds.length > 0 && (
            <p className="mt-2 text-13 text-subtle-foreground">
              Not added yet: <span className="text-muted-foreground">{missingKinds.join(', ')}</span>
            </p>
          )}
        </div>
        {!ready && (
          <ProgressBar
            className="w-full sm:w-48"
            value={count}
            max={MIN_DETAILS_TO_SCAN}
            label="Details needed to scan"
            valueText={`${count} of ${MIN_DETAILS_TO_SCAN} details needed to scan`}
          />
        )}
      </div>
    </Card>
  );
}
