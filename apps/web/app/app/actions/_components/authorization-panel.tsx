'use client';

import * as React from 'react';
import { api, ApiError, type RemovalAuthorization } from '../../../../lib/api';
import { Button } from '../../../../components/ui/button';
import { Badge } from '../../../../components/ui/badge';
import { Field } from '../../../../components/ui/field';
import { Checkbox } from '../../../../components/ui/checkbox';
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog';
import { useToast } from '../../../../components/ui/toast';
import { SoonBadge } from '../../../../components/coming-soon';
import { fmtDay } from './model';

/** Shown when GET /features says agentSubmission is false. */
export const AGENT_SOON_LINE = 'For now, you send each request yourself; we prepare it and track the reply.';

const errMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/**
 * Authorized-agent grant / revoke. Granting lets TwinID send APPROVED removal
 * requests in the user's name; both directions go through a ConfirmDialog.
 */
export const AuthorizationPanel = React.forwardRef<HTMLElement, {
  auth: RemovalAuthorization;
  onChange: () => void | Promise<void>;
  /** Agent sending is not available in this deployment: show "Coming soon", offer no set-up.
   *  An authorization granted earlier can still be revoked. */
  comingSoon?: boolean;
}>(function AuthorizationPanel({ auth, onChange, comingSoon = false }, ref) {
  const { toast } = useToast();
  const [name, setName] = React.useState(auth.authorizedName ?? '');
  const [cc, setCc] = React.useState(auth.ccClient);
  const [editing, setEditing] = React.useState(false);
  const [confirmGrant, setConfirmGrant] = React.useState(false);
  const [confirmRevoke, setConfirmRevoke] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);

  React.useEffect(() => {
    setName(auth.authorizedName ?? '');
    setCc(auth.ccClient);
  }, [auth.authorizedName, auth.ccClient]);

  async function grant() {
    try {
      await api.post('/removal/authorization', { authorizedName: name.trim(), ccClient: cc });
    } catch (e) {
      throw new Error(errMsg(e, 'Could not save your authorization. Nothing was changed.'));
    }
    setEditing(false);
    setExpanded(false);
    toast({ tone: 'success', title: `TwinID can now send approved requests as ${name.trim()}` });
    await onChange();
  }

  async function revoke() {
    try {
      await api.del('/removal/authorization');
    } catch (e) {
      throw new Error(errMsg(e, 'Could not revoke the authorization. Nothing was changed.'));
    }
    toast({ tone: 'success', title: 'Authorization revoked', description: 'Requests already sent stay sent; we keep tracking replies.' });
    await onChange();
  }

  const showForm = !comingSoon && (!auth.authorized || editing);

  return (
    <section ref={ref} tabIndex={-1} aria-labelledby="agent-auth-title" className="rounded-lg border border-border bg-surface-1 outline-none">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="agent-auth-title" className="text-sm font-semibold text-foreground">
              Send on my behalf
            </h2>
            {comingSoon ? (
              <SoonBadge />
            ) : auth.authorized ? (
              <Badge tone="success">Authorized</Badge>
            ) : (
              <Badge tone="neutral" glyph={false}>
                Off
              </Badge>
            )}
            {!comingSoon && auth.authorized && auth.ccClient && (
              <Badge tone="neutral" glyph={false}>
                You are CC&rsquo;d
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-13 text-muted-foreground">
            {comingSoon ? (
              <>
                {AGENT_SOON_LINE}
                {auth.authorized && ' The authorization you gave earlier is not used; you can revoke it.'}
              </>
            ) : auth.authorized ? (
              <>
                TwinID may send the requests you approve as authorized agent for{' '}
                <span className="font-medium text-foreground">{auth.authorizedName}</span>
                {auth.authorizedAt && <> since <span className="font-mono tabular-nums">{fmtDay(auth.authorizedAt)}</span></>}. You
                can revoke this at any time.
              </>
            ) : (
              'Optional. Lets TwinID email brokers for requests you approve. You can always send them yourself.'
            )}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          {comingSoon && auth.authorized && (
            <Button size="sm" variant="outline" onClick={() => setConfirmRevoke(true)}>
              Revoke
            </Button>
          )}
          {!comingSoon && auth.authorized && !editing && (
            <>
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                Edit
              </Button>
              <Button size="sm" variant="outline" onClick={() => setConfirmRevoke(true)}>
                Revoke
              </Button>
            </>
          )}
          {!comingSoon && !auth.authorized && !expanded && (
            <Button size="sm" variant="outline" onClick={() => setExpanded(true)}>
              Set up
            </Button>
          )}
        </div>
      </div>

      {showForm && (expanded || editing) && (
        <form
          className="space-y-3 border-t border-border px-4 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) setConfirmGrant(true);
          }}
        >
          <Field
            id="authName"
            label="Name to authorize (your legal name)"
            hint="Brokers see this name in the request. Use the name on your ID."
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="max-w-md"
          />
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-13 text-foreground sm:min-h-0">
            <Checkbox checked={cc} onChange={(e) => setCc(e.target.checked)} />
            CC me on every request so I see all correspondence
          </label>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={!name.trim()}>
              {editing ? 'Save authorization' : 'Authorize TwinID'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditing(false);
                setExpanded(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      <ConfirmDialog
        open={confirmGrant}
        onClose={() => setConfirmGrant(false)}
        onConfirm={grant}
        title={editing ? 'Update your authorization?' : 'Authorize TwinID to act as your agent?'}
        item={
          <>
            Authorized agent for <span className="font-medium">{name.trim()}</span>
            {cc ? ', with you CC’d on every email' : ''}
          </>
        }
        consequence="TwinID may email brokers the removal requests you approve, in this name. Nothing is sent for a request until you approve it and choose Send."
        reversibility={{ reversible: true, text: 'Revoke at any time from this page. Requests already sent stay sent.' }}
        next="Each approved request gets a Send on my behalf option. Broker replies appear in that request’s evidence trail."
        confirmLabel={editing ? 'Save authorization' : 'Authorize TwinID'}
      />
      <ConfirmDialog
        open={confirmRevoke}
        onClose={() => setConfirmRevoke(false)}
        onConfirm={revoke}
        title={`Revoke authorization for ${auth.authorizedName ?? 'your name'}?`}
        item="TwinID as your authorized agent"
        consequence="TwinID stops sending new removal requests on your behalf."
        reversibility={{ reversible: true, text: 'You can authorize again at any time.' }}
        next="Requests already sent stay sent, and we keep tracking their replies and re-checking the pages."
        confirmLabel="Revoke authorization"
        cancelLabel="Keep it"
      />
    </section>
  );
});
