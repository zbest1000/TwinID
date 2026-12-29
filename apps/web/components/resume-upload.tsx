'use client';

import { useRef, useState } from 'react';
import { ApiError, uploadsApi, type ResumeSuggestions } from '../lib/api';
import { cn } from '../lib/utils';
import { Button } from './ui/button';

const ACCEPT =
  '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MAX_MB = 8;

/**
 * Résumé/CV upload (PDF/DOCX, drag-and-drop or picker). Uploads the file and hands the
 * text-only extracted suggestions to the parent for review. It never saves anything to
 * the profile itself (§2.1 #3 / §3): the parent shows each suggestion with its own Add.
 */
export function ResumeUpload({
  onExtracted,
  disabled,
}: {
  onExtracted: (result: { documentId: string; suggestions: ResumeSuggestions; fileName: string }) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  async function onFile(file: File) {
    setError(null);
    if (!/\.(pdf|docx)$/i.test(file.name)) {
      setError('Choose a PDF or DOCX file.');
      return;
    }
    if (file.size > MAX_MB * 1024 * 1024) {
      setError(`That file is over ${MAX_MB} MB. Choose a smaller one.`);
      return;
    }
    setBusy(true);
    try {
      const result = await uploadsApi.uploadResume(file);
      onExtracted({ ...result, fileName: file.name });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Upload failed. Nothing was saved. Try again.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className="space-y-2">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy && !disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file && !busy && !disabled) void onFile(file);
        }}
        className={cn(
          'flex flex-col items-center gap-2 rounded-md border border-dashed px-4 py-5 text-center transition-colors duration-150',
          over ? 'border-primary bg-primary-soft' : 'border-control',
        )}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden className="text-muted-foreground">
          <path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" strokeLinejoin="round" />
          <path d="M14 3v5h5M12 17v-6M9.5 13.5L12 11l2.5 2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void onFile(file);
          }}
        />
        <Button variant="outline" size="sm" loading={busy} disabled={disabled} onClick={() => inputRef.current?.click()}>
          {busy ? 'Reading file…' : 'Choose a résumé'}
        </Button>
        <p className="text-xs text-subtle-foreground">PDF or DOCX, up to {MAX_MB} MB. Or drop it here.</p>
      </div>
      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-xs font-medium text-critical">
          <span aria-hidden className="text-[9px] leading-4">◆</span>
          {error}
        </p>
      )}
    </div>
  );
}
