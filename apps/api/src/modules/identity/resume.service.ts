import mammoth from 'mammoth';
import pdf from 'pdf-parse/lib/pdf-parse.js';
import { assertSelfProfile } from '../../shared/guardrails.js';
import { badRequest, notFound } from '../../shared/http/errors.js';
import { writeAudit } from '../../shared/audit/audit-service.js';
import { getStorageService } from '../../shared/storage/storage.service.js';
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
    const failed = await repo.addDocument(identity.id, {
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

  const doc = await repo.addDocument(identity.id, {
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
    // Best-effort object removal; the DB row is the source of truth for deletion.
    await getStorageService().delete(doc.fileUrl).catch(() => undefined);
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
