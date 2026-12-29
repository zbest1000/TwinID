import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@twinid/db', () => ({ db: {}, schema: { analyticsEvents: {} } }));

import { emitEvent, setAnalyticsErrorReporter } from './analytics.js';

describe('emitEvent', () => {
  afterEach(() => setAnalyticsErrorReporter(() => undefined));

  it('writes the event row', async () => {
    const write = vi.fn(async () => undefined);
    await emitEvent('x', { userId: 'u1' }, { a: 1 }, write);
    expect(write).toHaveBeenCalledWith({ userId: 'u1', sessionId: null, eventName: 'x', properties: { a: 1 } });
  });

  it('never throws when the insert fails — the failure is reported instead', async () => {
    const reported: Array<[unknown, string]> = [];
    setAnalyticsErrorReporter((err, name) => reported.push([err, name]));
    const boom = new Error('db down');
    await expect(emitEvent('scan_done', {}, {}, async () => Promise.reject(boom))).resolves.toBeUndefined();
    await expect(
      emitEvent('scan_done', {}, {}, () => {
        throw boom;
      }),
    ).resolves.toBeUndefined();
    expect(reported).toEqual([
      [boom, 'scan_done'],
      [boom, 'scan_done'],
    ]);
  });

  it('survives a reporter that itself throws', async () => {
    setAnalyticsErrorReporter(() => {
      throw new Error('logger broken');
    });
    await expect(emitEvent('x', {}, {}, async () => Promise.reject(new Error('db')))).resolves.toBeUndefined();
  });
});
