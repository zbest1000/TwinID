'use client';

import { useState } from 'react';
import { api, ApiError, type IdentitySnapshot } from '../../../../lib/api';
import { Button } from '../../../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../components/ui/card';
import { Segmented } from '../../../../components/ui/tabs';
import { Textarea } from '../../../../components/ui/textarea';
import { ResumeUpload } from '../../../../components/resume-upload';
import type { SignalKind } from './signal-kinds';
import { SuggestionReview, type Extracted } from './suggestion-review';

type Mode = 'file' | 'text';

/** Résumé file upload or pasted text → reviewable suggestions, each added with one click. */
export function ResumePanel({
  snap,
  onAdd,
  onUploaded,
}: {
  snap: IdentitySnapshot;
  onAdd: (kind: SignalKind, body: Record<string, unknown>) => Promise<void>;
  onUploaded: () => void;
}) {
  const [mode, setMode] = useState<Mode>('file');
  const [text, setText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<{ source: string; data: Extracted } | null>(null);

  async function extract(e: React.FormEvent) {
    e.preventDefault();
    setParsing(true);
    setError(null);
    try {
      const data = await api.post<{ emails: string[]; phones: string[] }>('/identities/parse-text', { text });
      setReview({ source: 'the pasted text', data });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not read that text. Try again.');
    } finally {
      setParsing(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add from a résumé</CardTitle>
        <CardDescription>
          We read the text only, never images, and show what we find. You choose what to add.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {review ? (
          <SuggestionReview
            source={review.source}
            extracted={review.data}
            snap={snap}
            onAdd={onAdd}
            onDismiss={() => {
              setReview(null);
              setText('');
            }}
          />
        ) : (
          <>
            <Segmented<Mode>
              label="How to add your résumé"
              variant="segmented"
              className="w-full"
              value={mode}
              onChange={setMode}
              items={[
                { value: 'file', label: 'Upload file' },
                { value: 'text', label: 'Paste text' },
              ]}
            />
            {mode === 'file' ? (
              <ResumeUpload
                onExtracted={({ suggestions, fileName }) => {
                  setReview({ source: fileName, data: suggestions });
                  onUploaded();
                }}
              />
            ) : (
              <form onSubmit={extract} className="space-y-2">
                <label htmlFor="resume-text" className="block text-13 font-medium text-foreground">
                  Résumé or profile text
                </label>
                <Textarea
                  id="resume-text"
                  className="h-28 py-2"
                  placeholder="Paste text that includes your email addresses and phone numbers"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                <p className="text-xs text-subtle-foreground">Finds emails and phone numbers. The text itself is not stored.</p>
                {error && (
                  <p role="alert" className="flex items-start gap-1.5 text-xs font-medium text-critical">
                    <span aria-hidden className="text-[9px] leading-4">◆</span>
                    {error}
                  </p>
                )}
                <Button type="submit" variant="outline" size="sm" loading={parsing} disabled={!text.trim()}>
                  Find details
                </Button>
              </form>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
