import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Field-level encryption for the [ENC] columns (§6, §12).
 * AES-256-GCM. Key is 32 raw bytes provided base64 via FIELD_ENCRYPTION_KEY.
 *
 * Stored format (string): base64(iv).base64(authTag).base64(ciphertext)
 *
 * Rules:
 *  - Never log plaintext or ciphertext of [ENC] fields.
 *  - Encrypt on write, decrypt on read, in the repository layer only.
 *  - Rotate keys via a versioned key map in production (not shown in MVP scaffold).
 */

function getKey(): Buffer {
  const b64 = process.env.FIELD_ENCRYPTION_KEY;
  if (!b64 || b64 === 'CHANGE_ME_32_BYTE_BASE64_KEY') {
    throw new Error('FIELD_ENCRYPTION_KEY is not set. Generate with: openssl rand -base64 32');
  }
  const key = Buffer.from(b64, 'base64');
  if (key.length !== 32) {
    throw new Error('FIELD_ENCRYPTION_KEY must decode to exactly 32 bytes.');
  }
  return key;
}

export function encryptField(plaintext: string): string {
  const key = getKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [iv.toString('base64'), authTag.toString('base64'), ciphertext.toString('base64')].join(
    '.',
  );
}

export function decryptField(stored: string): string {
  const key = getKey();
  const [ivB64, tagB64, dataB64] = stored.split('.');
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Malformed encrypted field.');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return plaintext.toString('utf8');
}
