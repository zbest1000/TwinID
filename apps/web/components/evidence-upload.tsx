'use client';

import { useId, useRef, useState } from 'react';
import { ApiError, uploadsApi } from '../lib/api';
import { buttonClasses, Spinner } from './ui/button';
import { useToast } from './ui/toast';
import { cn } from '../lib/utils';

/**
 * Upload a real binary evidence file (image/PDF) for a removal action. Bytes go to
 * object storage and are hashed for tamper-evidence (§2.1 #11). The file input is
 * real and labelled (visually it is the button), so it works with keyboard and AT.
 */
export function EvidenceUpload({
  actionId,
  description,
  onUploaded,
  className,
}: {
  actionId: string;
  /** Optional note stored with the file. */
  description?: string;
  onUploaded?: () => void | Promise<void>;
  className?: string;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { toast } = useToast();

  async function onFile(file: File) {
    setError(null);
    setBusy(true);
    try {
      await uploadsApi.uploadEvidence(actionId, file, description?.trim() || file.name);
      toast({ tone: 'success', title: 'Evidence file added', description: `${file.name} was stored and hashed.` });
      await onUploaded?.();
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'Upload failed. Please try again.';
      setError(msg);
      toast({ tone: 'error', title: 'Upload failed', description: msg });
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className={cn('space-y-1.5', className)}>
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept="image/*,application/pdf"
        disabled={busy}
        aria-describedby={`${id}-hint${error ? ` ${id}-err` : ''}`}
        className="peer sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void onFile(file);
        }}
      />
      <label
        htmlFor={id}
        className={cn(
          buttonClasses('outline', 'sm'),
          'peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary',
          busy && 'pointer-events-none opacity-60',
        )}
      >
        {busy && <Spinner />}
        {busy ? 'Uploading…' : 'Upload evidence file'}
      </label>
      <p id={`${id}-hint`} className="text-xs text-subtle-foreground">
        Image or PDF, such as a confirmation email or a screenshot. We store it and record its hash.
      </p>
      {error && (
        <p id={`${id}-err`} role="alert" className="flex items-start gap-1.5 text-xs font-medium text-critical">
          <span aria-hidden className="text-[9px] leading-4">◆</span>
          {error}
        </p>
      )}
    </div>
  );
}
