import { describe, expect, it, vi } from 'vitest';
import { PostmarkEmailProvider, ResendEmailProvider } from './email-http.js';

const msg = {
  to: 'dana@example.com',
  subject: 'Verify your email',
  html: '<p>hi</p>',
  text: 'hi',
};

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async (_url: string, _init: RequestInit) =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  );
}

describe('PostmarkEmailProvider', () => {
  it('posts the message with the server token and returns the MessageID', async () => {
    const f = fakeFetch(200, { ErrorCode: 0, MessageID: 'pm-123' });
    const p = new PostmarkEmailProvider('tok', { defaultFrom: 'alerts@twinid.example', fetchImpl: f });
    const out = await p.send({ ...msg, cc: 'c@example.com', replyTo: 'removals+abc@reply.twinid.example' });
    expect(out).toEqual({ id: 'pm-123' });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://api.postmarkapp.com/email');
    expect((init.headers as Record<string, string>)['x-postmark-server-token']).toBe('tok');
    expect(init.signal).toBeInstanceOf(AbortSignal); // timeout is always set
    expect(JSON.parse(init.body as string)).toEqual({
      From: 'alerts@twinid.example',
      To: 'dana@example.com',
      Cc: 'c@example.com',
      ReplyTo: 'removals+abc@reply.twinid.example',
      Subject: 'Verify your email',
      HtmlBody: '<p>hi</p>',
      TextBody: 'hi',
      MessageStream: 'outbound',
    });
  });

  it('honours a per-message from override', async () => {
    const f = fakeFetch(200, { ErrorCode: 0, MessageID: 'x' });
    const p = new PostmarkEmailProvider('tok', { defaultFrom: 'alerts@twinid.example', fetchImpl: f });
    await p.send({ ...msg, from: 'agent@twinid.example' });
    expect(JSON.parse(f.mock.calls[0]![1].body as string).From).toBe('agent@twinid.example');
  });

  it('throws on a non-2xx response without leaking the token', async () => {
    const f = fakeFetch(422, { ErrorCode: 300, Message: 'Invalid email request' });
    const p = new PostmarkEmailProvider('secret-token', { defaultFrom: 'a@b.example', fetchImpl: f });
    const err = await p.send(msg).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/HTTP 422 — Invalid email request/);
    expect((err as Error).message).not.toContain('secret-token');
  });

  it('throws when Postmark answers 200 with a non-zero ErrorCode', async () => {
    const f = fakeFetch(200, { ErrorCode: 406, Message: 'Inactive recipient' });
    const p = new PostmarkEmailProvider('tok', { defaultFrom: 'a@b.example', fetchImpl: f });
    await expect(p.send(msg)).rejects.toThrow(/Inactive recipient/);
  });

  it('throws (never silently drops) on a network error / timeout', async () => {
    const f = vi.fn(async () => {
      throw new Error('The operation was aborted due to timeout');
    });
    const p = new PostmarkEmailProvider('tok', { defaultFrom: 'a@b.example', fetchImpl: f });
    await expect(p.send(msg)).rejects.toThrow(/Postmark email send failed: .*timeout/);
  });

  it('rejects header injection before any network call', async () => {
    const f = fakeFetch(200, { ErrorCode: 0, MessageID: 'x' });
    const p = new PostmarkEmailProvider('tok', { defaultFrom: 'a@b.example', fetchImpl: f });
    await expect(p.send({ ...msg, subject: 'hi\r\nBcc: evil@example.com' })).rejects.toThrow(/line break/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('ResendEmailProvider', () => {
  it('posts with a bearer key and returns the id', async () => {
    const f = fakeFetch(200, { id: 're-9' });
    const p = new ResendEmailProvider('key', { defaultFrom: 'alerts@twinid.example', fetchImpl: f });
    const out = await p.send({ ...msg, replyTo: 'r@reply.example' });
    expect(out).toEqual({ id: 're-9' });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer key');
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'alerts@twinid.example',
      to: ['dana@example.com'],
      reply_to: 'r@reply.example',
      subject: 'Verify your email',
      html: '<p>hi</p>',
      text: 'hi',
    });
  });

  it('throws on failure and on a missing id', async () => {
    const bad = new ResendEmailProvider('key', {
      defaultFrom: 'a@b.example',
      fetchImpl: fakeFetch(403, { message: 'domain not verified' }),
    });
    await expect(bad.send(msg)).rejects.toThrow(/HTTP 403 — domain not verified/);
    const noId = new ResendEmailProvider('key', { defaultFrom: 'a@b.example', fetchImpl: fakeFetch(200, {}) });
    await expect(noId.send(msg)).rejects.toThrow(/no id returned/);
  });
});
