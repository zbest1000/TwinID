'use client';

import * as React from 'react';
import { api, ApiError } from '../../../../lib/api';
import { Button } from '../../../../components/ui/button';
import { useToast } from '../../../../components/ui/toast';

interface AssistPlan {
  version: 1;
  entries: Array<{ broker: string }>;
  skipped: Array<{ broker: string; reason: string }>;
}

const COMMAND = 'node scripts/optout-assist.mjs twinid-optout-plan.json';

/**
 * Assisted opt-out: downloads the plan for the local helper (scripts/optout-assist.mjs).
 * The helper opens each broker's opt-out form on the user's own computer and fills in the
 * fields it recognises; the user solves any CAPTCHA and presses Submit. Nothing is sent
 * from here, and the plan is built on request and not stored by the server.
 */
export function AssistPanel({ approvedCount }: { approvedCount: number }) {
  const { toast } = useToast();
  const [busy, setBusy] = React.useState(false);
  const [summary, setSummary] = React.useState<string | null>(null);

  async function download() {
    setBusy(true);
    try {
      const plan = await api.get<AssistPlan>('/actions/assist-plan');
      if (plan.entries.length === 0) {
        setSummary(
          plan.skipped.length
            ? 'None of your approved requests has an opt-out web form on file. Follow the steps in each request.'
            : 'Approve a removal request first, then come back here.',
        );
        return;
      }
      const blob = new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'twinid-optout-plan.json';
      a.click();
      URL.revokeObjectURL(url);
      const names = plan.entries.map((e) => e.broker).join(', ');
      setSummary(
        `Plan saved for ${plan.entries.length} ${plan.entries.length === 1 ? 'site' : 'sites'}: ${names}.` +
          (plan.skipped.length ? ` Not included (no web form on file): ${plan.skipped.map((s) => s.broker).join(', ')}.` : ''),
      );
    } catch (e) {
      toast({ tone: 'error', title: e instanceof ApiError ? e.message : 'Could not prepare the plan.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="assist-title" className="rounded-lg border border-border bg-surface-1">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id="assist-title" className="text-sm font-semibold text-foreground">
            Assisted opt-out
          </h2>
          <p className="mt-0.5 text-13 text-muted-foreground">
            Most people-search sites only take requests through a web form. A helper on your computer opens each form and
            fills in your details. You solve any CAPTCHA, check the form and press Submit.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={download} disabled={busy || approvedCount === 0}>
          {busy ? 'Preparing…' : 'Download the plan'}
        </Button>
      </div>
      <div className="space-y-2 border-t border-border px-4 py-3 text-13 text-muted-foreground">
        {approvedCount === 0 ? (
          <p>You have no approved requests waiting to be sent.</p>
        ) : (
          <>
            <p>
              Save the file into your TwinID folder, then run this in a terminal there:
            </p>
            <pre className="overflow-x-auto rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-xs text-foreground">{COMMAND}</pre>
            <p>
              The file holds your name, email, city and listing links. Delete it when you are done. When a request is sent,
              mark it here so we start checking the listing.
            </p>
          </>
        )}
        {summary && (
          <p role="status" className="text-foreground">
            {summary}
          </p>
        )}
      </div>
    </section>
  );
}
