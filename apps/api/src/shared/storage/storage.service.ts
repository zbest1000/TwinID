import { createHash, randomUUID } from 'node:crypto';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { config } from '../../config.js';

/**
 * Object storage (§4: "S3-compatible for screenshots and evidence, behind an internal
 * interface so it can be swapped"). Two implementations behind one interface:
 *   - S3StorageService: AWS S3 / MinIO (endpoint + path-style), used when configured.
 *   - MockStorageService: in-memory, used in dev/CI/tests when S3 isn't configured.
 *
 * Every stored object's SHA-256 is returned so evidence stays hash-verifiable (§2.1
 * feature 11) exactly as before — we just now hold the bytes instead of only a URL.
 */

export interface StoredObject {
  key: string;
  url: string; // s3://bucket/key or mock://key — an internal locator, not a public URL
  hash: string; // sha256 of the bytes
  size: number;
}

export interface StorageService {
  readonly kind: 's3' | 'mock';
  put(prefix: string, body: Buffer, contentType: string): Promise<StoredObject>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
}

function hashOf(body: Buffer): string {
  return createHash('sha256').update(body).digest('hex');
}

function objectKey(prefix: string, contentType: string): string {
  const ext = contentType.includes('pdf')
    ? 'pdf'
    : contentType.includes('word') || contentType.includes('docx')
      ? 'docx'
      : contentType.includes('png')
        ? 'png'
        : 'bin';
  return `${prefix.replace(/^\/+|\/+$/g, '')}/${randomUUID()}.${ext}`;
}

export class S3StorageService implements StorageService {
  readonly kind = 's3' as const;
  private readonly client: S3Client;

  constructor(private readonly bucket: string) {
    this.client = new S3Client({
      region: config.storage.region,
      endpoint: config.storage.endpoint,
      // MinIO and most S3-compatible stores need path-style addressing.
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.storage.accessKeyId,
        secretAccessKey: config.storage.secretAccessKey,
      },
    });
  }

  private ensured = false;

  /** Create the bucket on first use if it doesn't exist (dev/MinIO convenience). */
  private async ensureBucket(): Promise<void> {
    if (this.ensured) return;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      try {
        await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      } catch {
        /* already exists / created concurrently — proceed */
      }
    }
    this.ensured = true;
  }

  async put(prefix: string, body: Buffer, contentType: string): Promise<StoredObject> {
    await this.ensureBucket();
    const key = objectKey(prefix, contentType);
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }),
    );
    return { key, url: `s3://${this.bucket}/${key}`, hash: hashOf(body), size: body.length };
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      const bytes = await res.Body?.transformToByteArray();
      return bytes ? Buffer.from(bytes) : null;
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

export class MockStorageService implements StorageService {
  readonly kind = 'mock' as const;
  private readonly store = new Map<string, Buffer>();

  async put(prefix: string, body: Buffer, contentType: string): Promise<StoredObject> {
    const key = objectKey(prefix, contentType);
    this.store.set(key, body);
    return { key, url: `mock://${key}`, hash: hashOf(body), size: body.length };
  }

  async get(key: string): Promise<Buffer | null> {
    return this.store.get(key) ?? null;
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }
}

let storage: StorageService | undefined;

/** Resolve the storage backend: S3/MinIO when an endpoint is configured, else mock. */
export function getStorageService(): StorageService {
  if (!storage) {
    storage = config.storage.endpoint
      ? new S3StorageService(config.storage.bucket)
      : new MockStorageService();
  }
  return storage;
}
