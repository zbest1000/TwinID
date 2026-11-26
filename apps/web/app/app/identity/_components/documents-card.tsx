'use client';

import { useState } from 'react';
import { apiUrl, ApiError, uploadsApi, type IdentityDocument } from '../../../../lib/api';
import { Badge } from '../../../../components/ui/badge';
import { Button, buttonClasses } from '../../../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../components/ui/card';
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog';
import { Skeleton } from '../../../../components/ui/skeleton';
import { useToast } from '../../../../components/ui/toast';

const fmt = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));

const TYPE_LABEL: Record<string, string> = { resume: 'Résumé' };

/** Uploaded originals (GET /identities/documents) with delete (POST /identities/document/delete). */
export function DocumentsCard({
  docs,
  error,
  onRetry,
  onDeleted,
}: {
  docs: IdentityDocument[] | null;
  error: string | null;
  onRetry: () => void;
  onDeleted: (id: string) => void;
}) {
  const { toast } = useToast();
  const [target, setTarget] = useState<IdentityDocument | null>(null);

  return (
    <Card>
      <CardHeader action={docs && docs.length > 0 ? <span className="font-mono text-xs text-subtle-foreground">{docs.length}</span> : undefined}>
        <CardTitle>Uploaded files</CardTitle>
        <CardDescription>The original files you uploaded. Download or delete them any time.</CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-13">
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <span aria-hidden className="text-[9px] text-critical">◆</span>
              Could not load your files.
            </p>
            <Button size="sm" variant="outline" onClick={onRetry}>
              Retry
            </Button>
          </div>
        ) : docs === null ? (
          <div className="space-y-2" aria-hidden>
            <Skeleton className="h-9 w-full" />
          </div>
        ) : docs.length === 0 ? (
          <p className="text-13 text-muted-foreground">No files uploaded. Résumés you upload above appear here.</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {docs.map((d) => (
              <li key={d.id} className="flex min-h-11 items-center justify-between gap-2 py-1.5 pl-3 pr-1.5">
                <div className="min-w-0">
                  <p className="text-13 text-foreground">{TYPE_LABEL[d.documentType] ?? d.documentType}</p>
                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <span className="font-mono tabular-nums">{fmt(d.createdAt)}</span>
                    {d.extractionStatus === 'failed' ? (
                      <Badge tone="warning">Couldn’t read text</Badge>
                    ) : (
                      <span>Text read</span>
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                <a
                  href={apiUrl(`/identities/documents/${d.id}/file`)}
                  download
                  className={buttonClasses('ghost', 'sm', 'text-muted-foreground hover:text-foreground max-sm:min-h-11')}
                  aria-label={`Download ${TYPE_LABEL[d.documentType] ?? 'file'} uploaded ${fmt(d.createdAt)}`}
                >
                  Download
                </a>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-foreground max-sm:min-h-11"
                  onClick={() => setTarget(d)}
                  aria-label={`Delete ${TYPE_LABEL[d.documentType] ?? 'file'} uploaded ${fmt(d.createdAt)}`}
                >
                  Delete
                </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <ConfirmDialog
        open={target !== null}
        onClose={() => setTarget(null)}
        tone="destructive"
        title="Delete this uploaded file?"
        item={target ? `${TYPE_LABEL[target.documentType] ?? 'File'} uploaded ${fmt(target.createdAt)}` : ''}
        consequence="Deletes the original file from storage and the text we read from it. Details you already added to your profile stay."
        reversibility={{ reversible: false, text: 'The file cannot be recovered here. You can upload it again.' }}
        next="It is deleted from your account right away."
        confirmLabel="Delete file"
        onConfirm={async () => {
          if (!target) return;
          try {
            await uploadsApi.deleteDocument(target.id);
          } catch (e) {
            throw new Error(e instanceof ApiError ? e.message : 'Could not delete the file. Nothing was changed.');
          }
          onDeleted(target.id);
          toast({ tone: 'success', title: 'Uploaded file deleted' });
        }}
      />
    </Card>
  );
}
