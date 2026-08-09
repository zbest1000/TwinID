'use client';

import { useRef, useState } from 'react';
import { ApiError, uploadsApi } from '../lib/api';
import { Button } from './ui/button';
import { Alert } from './ui/alert';

/**
 * Upload a real binary evidence file (image/PDF) for a removal action. Bytes go to
 * object storage and are hashed for tamper-evidence (§2.1 #11).
 */
export function EvidenceUpload({ actionId, onUploaded }: { actionId: string; onUploaded?: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function onFile(file: File) {
    setError(null);
    setDone(false);
    setBusy(true);
    try {
      await uploadsApi.uploadEvidence(actionId, file, file.name);
      setDone(true);
      onUploaded?.();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Upload failed. Please try again.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className="space-y-2">
      {error && <Alert tone="error">{error}</Alert>}
      {done && <Alert tone="success">Evidence file uploaded and hashed.</Alert>}
      <input
        ref={inputRef}
        type="file"
        accept="image/*,application/pdf"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void onFile(file);
        }}
      />
      <Button variant="secondary" disabled={busy} onClick={() => inputRef.current?.click()}>
        {busy ? 'Uploading…' : 'Upload evidence file'}
      </Button>
    </div>
  );
}
