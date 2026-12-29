import type { EmailMessage, EmailProvider } from './interfaces.js';

/**
 * Real transactional-email adapters over HTTPS JSON APIs (no SDK, no SMTP client —
 * just fetch with a timeout). Selected with EMAIL_PROVIDER=postmark | resend.
 *
 * A failed send THROWS (non-2xx, timeout, network error): callers must never treat
 * an undelivered verification / reset / removal email as sent.
 */

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

interface HttpEmailOptions {
  defaultFrom: string;
  timeoutMs?: number;
  fetchImpl?: FetchLike; // injected in tests
}

const DEFAULT_TIMEOUT_MS = Number(process.env.PROVIDER_TIMEOUT_MS) || 10_000;

/** Header-injection guard: no CR/LF may reach an address or subject field. */
function assertHeaderSafe(field: string, value: string | undefined): void {
  if (value !== undefined && /[\r\n]/.test(value)) {
    throw new Error(`Email ${field} contains a line break.`);
  }
}

function validate(message: EmailMessage, from: string): void {
  assertHeaderSafe('to', message.to);
  assertHeaderSafe('from', from);
  assertHeaderSafe('cc', message.cc);
  assertHeaderSafe('replyTo', message.replyTo);
  assertHeaderSafe('subject', message.subject);
  if (!message.to.includes('@')) throw new Error('Email recipient is not an address.');
}

async function postJson(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number,
  vendor: string,
): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(`${vendor} email send failed: ${err instanceof Error ? err.message : 'network error'}`);
  }
  const raw = await res.text().catch(() => '');
  let json: Record<string, unknown> = {};
  try {
    json = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    /* non-JSON error body */
  }
  if (!res.ok) {
    // Vendor error text only — never echo the request (it carries the API key header).
    const detail = String(json.Message ?? json.message ?? '').slice(0, 200);
    throw new Error(`${vendor} email send failed: HTTP ${res.status}${detail ? ` — ${detail}` : ''}`);
  }
  return json;
}

/** Postmark (https://postmarkapp.com/developer/api/email-api). */
export class PostmarkEmailProvider implements EmailProvider {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(
    private readonly serverToken: string,
    private readonly opts: HttpEmailOptions & { messageStream?: string },
  ) {
    this.fetchImpl = opts.fetchImpl ?? ((url, init) => fetch(url, init));
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async send(message: EmailMessage): Promise<{ id: string }> {
    const from = message.from ?? this.opts.defaultFrom;
    validate(message, from);
    const json = await postJson(
      this.fetchImpl,
      'https://api.postmarkapp.com/email',
      { 'x-postmark-server-token': this.serverToken },
      {
        From: from,
        To: message.to,
        ...(message.cc ? { Cc: message.cc } : {}),
        ...(message.replyTo ? { ReplyTo: message.replyTo } : {}),
        Subject: message.subject,
        HtmlBody: message.html,
        TextBody: message.text,
        MessageStream: this.opts.messageStream ?? 'outbound',
      },
      this.timeoutMs,
      'Postmark',
    );
    // Postmark can answer 200 with a non-zero ErrorCode (e.g. inactive recipient).
    if (typeof json.ErrorCode === 'number' && json.ErrorCode !== 0) {
      throw new Error(`Postmark email send failed: ${String(json.Message ?? `error ${json.ErrorCode}`)}`);
    }
    const id = json.MessageID;
    if (typeof id !== 'string' || !id) throw new Error('Postmark email send failed: no MessageID returned.');
    return { id };
  }
}

/** Resend (https://resend.com/docs/api-reference/emails/send-email). */
export class ResendEmailProvider implements EmailProvider {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(
    private readonly apiKey: string,
    private readonly opts: HttpEmailOptions,
  ) {
    this.fetchImpl = opts.fetchImpl ?? ((url, init) => fetch(url, init));
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async send(message: EmailMessage): Promise<{ id: string }> {
    const from = message.from ?? this.opts.defaultFrom;
    validate(message, from);
    const json = await postJson(
      this.fetchImpl,
      'https://api.resend.com/emails',
      { authorization: `Bearer ${this.apiKey}` },
      {
        from,
        to: [message.to],
        ...(message.cc ? { cc: [message.cc] } : {}),
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        subject: message.subject,
        html: message.html,
        text: message.text,
      },
      this.timeoutMs,
      'Resend',
    );
    const id = json.id;
    if (typeof id !== 'string' || !id) throw new Error('Resend email send failed: no id returned.');
    return { id };
  }
}
