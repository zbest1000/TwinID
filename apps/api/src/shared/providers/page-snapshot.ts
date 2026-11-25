import { createHash } from 'node:crypto';
import type { ScreenshotProvider, ScreenshotResult } from './interfaces.js';
import { safeFetch } from './safe-fetch.js';
import { getStorageService } from '../storage/storage.service.js';

/**
 * Real "before/after" capture without a headless browser: fetches the public page
 * through the SSRF-safe, size-capped fetcher and stores the raw HTML bytes in object
 * storage. The hash is over the stored bytes, so the capture is tamper-verifiable.
 *
 * It is an HTML snapshot, not a rendered image — honest about that in `kind`. When
 * the page cannot be fetched the result says so (`captured: false`) instead of
 * inventing an artefact.
 */
export class HtmlSnapshotProvider implements ScreenshotProvider {
  constructor(
    private readonly maxBytes = 2_000_000,
    private readonly timeoutMs = Number(process.env.PROVIDER_TIMEOUT_MS) || 10_000,
  ) {}

  async capture(url: string): Promise<ScreenshotResult> {
    const capturedAt = new Date().toISOString();
    try {
      const res = await safeFetch(url, { maxBytes: this.maxBytes, timeoutMs: this.timeoutMs });
      const stored = await getStorageService().put('snapshots', res.body, 'text/html');
      return { storageUrl: stored.key, hash: stored.hash, capturedAt, captured: true, kind: 'html_snapshot' };
    } catch {
      return notCaptured(capturedAt);
    }
  }
}

/** SCREENSHOT_PROVIDER=none — captures nothing and says so. */
export class DisabledScreenshotProvider implements ScreenshotProvider {
  async capture(): Promise<ScreenshotResult> {
    return notCaptured(new Date().toISOString());
  }
}

function notCaptured(capturedAt: string): ScreenshotResult {
  return {
    storageUrl: 'not-captured',
    hash: createHash('sha256').update('').digest('hex'), // hash of zero bytes
    capturedAt,
    captured: false,
    kind: 'none',
  };
}
