import mammoth from 'mammoth';
import pdf from 'pdf-parse/lib/pdf-parse.js';
import { assertSelfProfile } from '../../shared/guardrails.js';
import { AppError, badRequest, notFound } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { contentTypeForKey, getStorageService, isStoredObjectKey } from '../../shared/storage/storage.service.js';
import type { ReqCtx } from '../auth/auth.service.js';
import * as repo from './identity.repo.js';
import { parseResumeText, type ResumeSuggestions } from './import.service.js';

/**
 * Résumé upload + TEXT-ONLY extraction (brief §2.1 #3 / DoD #2). Accepts PDF/DOCX,
 * stores the original in object storage, extracts text, and returns SUGGESTIONS for
 * the user to approve — nothing is auto-saved. Image content is never processed (§3).
 */

const MAX_BYTES = 8 * 1024 * 1024; // 8 MB
const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function extractText(buffer: Buffer, contentType: string): Promise<string> {
  if (contentType === PDF || contentType.includes('pdf')) {
    const parsed = await pdf(buffer);
    return parsed.text ?? '';
  }
  if (contentType === DOCX || contentType.includes('word') || contentType.includes('officedocument')) {
    const result = await mammoth.extractRawText({ buffer });
    return result.value ?? '';
  }
  throw badRequest('Unsupported file type. Upload a PDF or DOCX résumé.');
}

/**
 * Insert the document row for a just-stored file; if the insert fails, remove the file
 * again so no object exists without a row pointing at it (account deletion finds files
 * through these rows).
 */
async function addDocumentOrDiscardFile(
  identityId: string,
  key: string,
  row: Parameters<typeof repo.addDocument>[1],
) {
  try {
    return await repo.addDocument(identityId, row);
  } catch (err) {
    await getStorageService()
      .delete(key)
      .catch(() => console.error('résumé upload: could not discard a stored file after a failed insert'));
    throw err;
  }
}

export interface ResumeUploadResult {
  documentId: string;
  suggestions: ResumeSuggestions;
}

export async function processResumeUpload(
  userId: string,
  file: { buffer: Buffer; filename: string; contentType: string },
  ctx: ReqCtx,
): Promise<ResumeUploadResult> {
  assertSelfProfile('self');
  if (file.buffer.length === 0) throw badRequest('Empty file.');
  if (file.buffer.length > MAX_BYTES) throw badRequest('File too large (max 8 MB).');

  const identity = await repo.getByUserId(userId);
  if (!identity) throw badRequest('Create your identity profile before uploading a résumé.');

  // Store the original file (user-deletable), then extract text.
  const stored = await getStorageService().put(`resume/${identity.id}`, file.buffer, file.contentType);

  let suggestions: ResumeSuggestions;
  let text: string;
  try {
    text = await extractText(file.buffer, file.contentType);
    suggestions = parseResumeText(text);
  } catch (err) {
    // Keep the stored file + a failed row so the user can retry/delete it.
    const failed = await addDocumentOrDiscardFile(identity.id, stored.key, {
      documentType: 'resume',
      fileUrl: stored.key,
      parsedText: null,
      extractionStatus: 'failed',
    });
    await writeAudit({
      userId,
      identityId: identity.id,
      actor: 'user',
      action: 'identity.document.upload_failed',
      targetType: 'identity_document',
      targetId: failed.id,
      ipAddress: ctx.ipAddress,
      userAgent: ctx.userAgent,
    });
    throw err instanceof Error && 'statusCode' in err
      ? err
      : badRequest('Could not extract text from that file.');
  }

  const doc = await addDocumentOrDiscardFile(identity.id, stored.key, {
    documentType: 'resume',
    fileUrl: stored.key,
    parsedText: text.slice(0, 100_000), // encrypted in the repo
    extractionStatus: 'parsed',
  });

  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'identity.document.upload',
    targetType: 'identity_document',
    targetId: doc.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });

  return { documentId: doc.id, suggestions };
}

export async function listResumes(userId: string) {
  const identity = await repo.getByUserId(userId);
  if (!identity) return [];
  return repo.listDocuments(identity.id);
}

/** Delete the original file + its record (brief §2.1 #3: "original file deletable"). */
export async function deleteResume(userId: string, documentId: string, ctx: ReqCtx): Promise<void> {
  const identity = await repo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile.');
  const doc = await repo.getDocument(identity.id, documentId);
  if (!doc) throw notFound('Document not found.');

  if (doc.fileUrl) {
    // Remove the stored file FIRST and only drop the row once that succeeded: the row
    // is the only record of the key, so dropping it after a failed delete would leave
    // an unfindable file behind. A missing object is fine (delete is idempotent), so a
    // retry after a partial failure completes cleanly.
    try {
      await getStorageService().delete(doc.fileUrl);
    } catch {
      throw new AppError(
        503,
        'storage_unavailable',
        'We could not delete the stored file just now. Nothing was removed. Try again in a moment.',
      );
    }
  }
  await repo.deleteDocument(identity.id, documentId);

  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'identity.document.delete',
    targetType: 'identity_document',
    targetId: documentId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
}

/** The original résumé file, for its owner only (audited). */
export async function documentFile(userId: string, documentId: string, ctx: ReqCtx) {
  const identity = await repo.getByUserId(userId);
  if (!identity) throw notFound('No identity profile.');
  const doc = await repo.getDocument(identity.id, documentId);
  if (!doc || !isStoredObjectKey(doc.fileUrl)) throw notFound('Document not found.');
  const body = await getStorageService().get(doc.fileUrl);
  if (!body) throw notFound('That file is no longer in storage.');
  await writeAudit({
    userId,
    identityId: identity.id,
    actor: 'user',
    action: 'identity.document.download',
    targetType: 'identity_document',
    targetId: doc.id,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
  });
  const ext = doc.fileUrl.split('.').pop() ?? 'bin';
  return { body, contentType: contentTypeForKey(doc.fileUrl), filename: `twinid-resume-${doc.id.slice(0, 8)}.${ext}` };
}
