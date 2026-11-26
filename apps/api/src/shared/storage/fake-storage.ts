import { createHash, randomUUID } from 'node:crypto';
import type { StorageService, StoredObject } from './storage.service.js';

/**
 * Test double for object storage (install with setStorageServiceForTests). Keeps
 * objects in memory like the mock backend, records every delete, and can be told to
 * fail deletes — so tests can prove that no object is left behind and that a storage
 * failure never drops the rows that hold the keys.
 */
export class FakeStorageService implements StorageService {
  readonly kind = 'fake' as const;
  readonly objects = new Map<string, Buffer>();
  readonly deleteCalls: string[] = [];
  /** When set, delete() throws for keys this returns true for. */
  failDelete: ((key: string) => boolean) | null = null;

  async put(prefix: string, body: Buffer, contentType: string): Promise<StoredObject> {
    const ext = contentType.includes('pdf') ? 'pdf' : contentType.includes('png') ? 'png' : 'bin';
    const key = `${prefix.replace(/^\/+|\/+$/g, '')}/${randomUUID()}.${ext}`;
    this.objects.set(key, body);
    return { key, url: `fake://${key}`, hash: createHash('sha256').update(body).digest('hex'), size: body.length };
  }

  async get(key: string): Promise<Buffer | null> {
    return this.objects.get(key) ?? null;
  }

  async delete(key: string): Promise<void> {
    this.deleteCalls.push(key);
    if (this.failDelete?.(key)) throw new Error('simulated storage outage');
    this.objects.delete(key); // idempotent: a missing key is fine
  }

  async stat(key: string): Promise<{ size: number } | null> {
    const b = this.objects.get(key);
    return b ? { size: b.length } : null;
  }
}
