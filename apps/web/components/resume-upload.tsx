'use client';

import { useRef, useState } from 'react';
import { ApiError, uploadsApi, type ResumeSuggestions } from '../lib/api';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Alert } from './ui/alert';

/**
 * Résumé/CV upload (PDF/DOCX). Uploads the file, shows the text-only extracted
 * signals for the user to review, and never auto-saves anything (§2.1 #3 / §3).
 */
export function ResumeUpload() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<ResumeSuggestions | null>(null);

  async function onFile(file: File) {
    setError(null);
    setBusy(true);
    try {
      const result = await uploadsApi.uploadResume(file);
      setSuggestions(result.suggestions);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Upload failed. Please try again.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  const groups: Array<[string, string[]]> = suggestions
    ? [
        ['Names', suggestions.names],
        ['Emails', suggestions.emails],
        ['Phones', suggestions.phones],
        ['Employers', suggestions.employers],
        ['Schools', suggestions.schools],
        ['Years', suggestions.years],
      ]
    : [];

  return (
    <Card className="space-y-4 p-5">
      <div>
        <h3 className="text-sm font-semibold">Import from résumé</h3>
        <p className="text-muted-foreground mt-1 text-xs">
          Upload a PDF or DOCX. We extract text only — no images — and show you what we found
          before anything is saved.
        </p>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void onFile(file);
        }}
      />
      <Button variant="secondary" disabled={busy} onClick={() => inputRef.current?.click()}>
        {busy ? 'Extracting…' : 'Choose résumé file'}
      </Button>

      {suggestions && (
        <div className="space-y-3 border-t pt-4">
          <p className="text-xs font-medium">Extracted signals (review, then add the ones that are yours):</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {groups.map(([label, values]) => (
              <div key={label}>
                <p className="text-muted-foreground text-[11px] uppercase tracking-wide">{label}</p>
                {values.length === 0 ? (
                  <p className="text-muted-foreground text-xs">—</p>
                ) : (
                  <ul className="mt-1 space-y-0.5">
                    {values.map((v) => (
                      <li key={v} className="text-xs">
                        {v}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
