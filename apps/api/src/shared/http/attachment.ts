import type { FastifyReply } from 'fastify';

/**
 * Send stored bytes as a download. Always `attachment` + nosniff + a locked-down CSP,
 * so a stored HTML snapshot or an uploaded file can never execute in the API origin.
 */
export function sendAttachment(
  reply: FastifyReply,
  file: { body: Buffer; contentType: string; filename: string },
) {
  const safeName = file.filename.replace(/[^A-Za-z0-9._-]/g, '_');
  return reply
    .header('content-type', file.contentType)
    .header('content-disposition', `attachment; filename="${safeName}"`)
    .header('x-content-type-options', 'nosniff')
    .header('content-security-policy', "default-src 'none'; sandbox")
    .header('cache-control', 'private, no-store')
    .send(file.body);
}
