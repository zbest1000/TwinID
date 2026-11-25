/**
 * Typed API client. The TwinID backend is camelCase end-to-end (only the response
 * envelope uses snake_case meta keys), so no body case-conversion is needed. We
 * always send cookies (session) and always surface the backend's structured error
 * message (error.message), never a raw fetch/HTTP string.
 */

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export interface ApiErrorShape {
  code: string;
  message: string;
  details?: Array<{ field: string; message: string }> | unknown;
}

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details?: ApiErrorShape['details'],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface Envelope<T> {
  data: T | null;
  error: ApiErrorShape | null;
  request_id: string;
  timestamp: string;
}

/** Stable anonymous session id for funnel attribution before login. */
function sessionId(): string {
  if (typeof window === 'undefined') return 'ssr';
  const KEY = 'twinid_sid';
  let id = window.localStorage.getItem(KEY);
  if (!id) {
    id = crypto.randomUUID();
    window.localStorage.setItem(KEY, id);
  }
  return id;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  const hasBody = body !== undefined;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      credentials: 'include',
      headers: {
        // Only advertise a JSON body when we actually send one. A bodyless POST (e.g. cancel
        // lookup, resend email, delete) with content-type: application/json makes Fastify
        // reject it as FST_ERR_CTP_EMPTY_JSON_BODY ("Body cannot be empty when content-type
        // is set to 'application/json'").
        ...(hasBody ? { 'content-type': 'application/json' } : {}),
        'x-session-id': sessionId(),
      },
      body: hasBody ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('network_error', 'We could not reach TwinID. Check your connection.');
  }

  let envelope: Envelope<T> | null = null;
  try {
    envelope = (await res.json()) as Envelope<T>;
  } catch {
    // Non-JSON response (e.g. proxy error page).
  }

  if (!res.ok || !envelope || envelope.error) {
    const err = envelope?.error;
    throw new ApiError(
      err?.code ?? 'request_failed',
      err?.message ?? 'Something went wrong. Please try again.',
      err?.details,
    );
  }
  return envelope.data as T;
}

/** Multipart upload — same envelope + error handling, but the browser sets the
 *  multipart content-type (with boundary), so we must NOT set it ourselves. */
async function upload<T>(path: string, form: FormData): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'x-session-id': sessionId() },
      body: form,
    });
  } catch {
    throw new ApiError('network_error', 'We could not reach TwinID. Check your connection.');
  }
  let envelope: Envelope<T> | null = null;
  try {
    envelope = (await res.json()) as Envelope<T>;
  } catch {
    /* non-JSON */
  }
  if (!res.ok || !envelope || envelope.error) {
    const err = envelope?.error;
    throw new ApiError(
      err?.code ?? 'request_failed',
      err?.message ?? 'Upload failed. Please try again.',
      err?.details,
    );
  }
  return envelope.data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
  upload: <T>(path: string, form: FormData) => upload<T>(path, form),
};

// ── File upload helpers (résumé §2.1 #3, evidence §2.1 #11) ───────────────────

export interface ResumeSuggestions {
  names: string[];
  emails: string[];
  phones: string[];
  employers: string[];
  schools: string[];
  years: string[];
}

export const uploadsApi = {
  uploadResume(file: File): Promise<{ documentId: string; suggestions: ResumeSuggestions }> {
    const form = new FormData();
    form.append('file', file);
    return api.upload('/identities/resume', form);
  },
  listDocuments(): Promise<
    Array<{ id: string; documentType: string; fileUrl: string | null; extractionStatus: string; createdAt: string }>
  > {
    return api.get('/identities/documents');
  },
  deleteDocument(id: string): Promise<{ deleted: boolean }> {
    return api.post(`/identities/document/delete?id=${encodeURIComponent(id)}`);
  },
  uploadEvidence(actionId: string, file: File, description: string): Promise<unknown> {
    const form = new FormData();
    form.append('file', file);
    if (description) form.append('description', description);
    return api.upload(`/actions/${actionId}/evidence/upload`, form);
  },
};

// ── Phone lookup — "which brokers/agencies have my number?" ────────────────────

export interface PhoneLookupSource {
  findingId: string;
  sourceName: string | null;
  sourceType: string | null;
  url: string;
  confidenceScore: number;
  riskScore: number;
  snippet: string | null;
  status: string;
  optOutUrl: string | null;
}

export interface PhoneLookupResult {
  phoneMasked: string;
  scannedSources: number;
  sources: PhoneLookupSource[];
}

// A background lookup returns a job handle immediately; poll lookupsApi for the result.
export interface LookupHandle {
  jobId: string;
  type: string;
  status: string;
}

export interface LookupStatusResponse {
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  type: string;
  result: unknown | null;
  error: string | null;
}

export const lookupsApi = {
  status(jobId: string): Promise<LookupStatusResponse> {
    return api.get<LookupStatusResponse>(`/lookups/${jobId}`);
  },
  cancel(jobId: string): Promise<{ cancelled: boolean }> {
    return api.post<{ cancelled: boolean }>(`/lookups/${jobId}/cancel`);
  },
};

export const phoneApi = {
  lookup(phone: string): Promise<LookupHandle> {
    return api.post<LookupHandle>('/discover/phone', { phone });
  },
  requestRemoval(findingId: string): Promise<unknown> {
    return api.post('/actions', { findingId, actionType: 'request_removal' });
  },
};

// ── Email-account lookup — "which sites is my email registered on?" ────────────

export interface AccountHit {
  site: string;
  category: string | null;
  url: string | null;
}

export interface EmailAccountLookupResult {
  emailMasked: string;
  live: boolean; // true when a real OSINT backend ran; false for the offline mock
  provider: string;
  accounts: AccountHit[];
}

export const emailAccountsApi = {
  lookup(email: string): Promise<LookupHandle> {
    return api.post<LookupHandle>('/discover/email-accounts', { email });
  },
};

// ── Footprint knowledge graph — "how you're moving across the internet" ─────────

export interface FootprintNode {
  id: string;
  type: 'identity' | 'signal' | 'source' | 'attribute';
  label: string;
  signalType?: string;
  sourceType?: string;
  attrKind?: string;
  severity?: 'high' | 'medium';
  risk?: number;
  count?: number;
  url?: string | null;
  title?: string | null;
  detail?: string | null;
}

export interface FootprintEdge {
  from: string;
  to: string;
}

export interface FootprintGraph {
  nodes: FootprintNode[];
  edges: FootprintEdge[];
  stats: {
    signals: number;
    sources: number;
    findings: number;
    attributes: number;
    credentialLeaks: number;
    byType: Record<string, number>;
    topRiskSource: string | null;
  };
}

export const footprintApi = {
  graph(): Promise<FootprintGraph> {
    return api.get<FootprintGraph>('/footprint/graph');
  },
};

// ── Pwned-password check (k-anonymity) — the browser sends only a 5-char SHA-1 prefix ──
export const pwnedApi = {
  checkRange(prefix: string): Promise<{ prefix: string; results: string }> {
    return api.post<{ prefix: string; results: string }>('/pwned-password/range', { prefix });
  },
};

// ── Domain types (mirror the API responses) ──────────────────────────────────

export interface CurrentUser {
  id: string;
  email: string;
  emailVerified: boolean;
  mfaEnabled: boolean;
  role: string;
}

export interface IdentitySnapshot {
  identity: {
    id: string;
    legalFirstName: string | null;
    legalMiddleName: string | null;
    legalLastName: string | null;
    preferredName: string | null;
    dateOfBirth: string | null;
  } | null;
  aliases: Array<{ id: string; aliasType: string; value: string }>;
  emails: Array<{ id: string; email: string; isPrimary: boolean }>;
  phones: Array<{ id: string; phoneNumber: string; countryCode: string }>;
  locations: Array<{ id: string; city: string | null; state: string | null; current: boolean }>;
  employers: Array<{ id: string; employerName: string; title: string | null }>;
  schools: Array<{ id: string; schoolName: string; degree: string | null }>;
  signalCount: number;
}

export interface ConsentState {
  category: 'search_engines' | 'forums' | 'blogs' | 'breach' | 'data_brokers';
  granted: boolean;
}

export type ConfidenceBand = 'very_high' | 'high' | 'medium' | 'low';
export type RiskBand = 'high' | 'moderate' | 'low';
export type OwnershipStatus = 'unreviewed' | 'mine' | 'not_mine' | 'unsure';

export interface Finding {
  id: string;
  sourceUrl: string;
  title: string | null;
  snippet: string | null;
  sourceType: string | null;
  sourceName: string | null;
  confidenceScore: number;
  confidenceBand: ConfidenceBand;
  riskScore: number;
  riskBand: RiskBand;
  riskExplanation: string | null;
  matchExplanation: string;
  matchedSignals?: Array<{ type: string; value: string }>;
  ownershipStatus: OwnershipStatus;
  findingStatus: string;
  discoveredAt: string;
}

export interface ScanSummary {
  jobId: string;
  found: number;
  suppressed: number;
  deduped: number;
  byBand: Record<string, number>;
  exposureScore: number;
}

export interface ActionStep {
  id: string;
  stepOrder: number;
  title: string;
  instructions: string | null;
  status: string;
}

export interface ActionEvidence {
  id: string;
  type: string;
  hash: string;
  capturedAt: string;
  description?: string | null;
}

export interface ActionDetail {
  id: string;
  actionType: 'keep' | 'monitor' | 'make_private' | 'request_removal';
  actionStatus: string;
  userApproved: boolean;
  finding: { id: string; title: string | null; sourceUrl: string; findingStatus: string; riskScore: number };
  steps: ActionStep[];
  evidence: ActionEvidence[];
  emailTemplate: string | null;
  verification: { status: string; checkedAt: string } | null;
}

export interface RemovalAuthorization {
  authorized: boolean;
  authorizedName: string | null;
  ccClient: boolean;
  authorizedAt: string | null;
}

export interface RemovalMessage {
  id: string;
  direction: 'outbound' | 'inbound' | string;
  from: string | null;
  to: string | null;
  cc: string | null;
  subject: string | null;
  body: string | null;
  receivedAt: string;
}

export interface RemovalThread {
  actionId: string;
  status: string;
  messages: RemovalMessage[];
}

export interface VerificationResult {
  status: 'verified_removed' | 'unverifiable' | 'reappeared' | 'still_present';
  httpStatus: number | null;
  identifyingTextPresent: boolean | null;
  checkedAt: string;
}

export interface ExposureScore {
  score: number | null;
  privacyComponent: number | null;
  securityComponent: number | null;
  reputationComponent: number | null;
  computedAt: string | null;
  totals: {
    total: number;
    highRiskConfirmed: number;
    unresolved: number;
    removed: number;
    avgRisk: number;
  };
}

// ── Account deletion (right-to-erasure with a grace period) ──────────────────

export interface DeletionSchedule {
  purgeAt: string; // ISO timestamp of the irreversible purge
  graceDays: number;
  alreadyScheduled: boolean;
}

export interface DeletionCancelResult {
  accountStatus: string;
}

export const accountApi = {
  /** Schedules deletion. The response is the last thing this session sees — every session is revoked server-side. */
  scheduleDeletion: () => api.post<DeletionSchedule>('/account/delete'),
  /** Cancels a scheduled deletion. Credential-authenticated: no session survives scheduling. */
  cancelDeletion: (input: { email: string; password: string; totp?: string }) =>
    api.post<DeletionCancelResult>('/account/delete/cancel', input),
};

// ── Auth helpers ─────────────────────────────────────────────────────────────

export const authApi = {
  /**
   * Re-send the email-verification link to the signed-in user.
   * NOTE: the API route does not exist yet (apps/api/src/modules/auth/auth.routes.ts
   * has only POST /auth/email/verify). Until it lands this rejects with an ApiError
   * and the shell banner says so plainly. Path agreed here so wiring is one line.
   */
  resendVerification: () => api.post<{ ok: boolean }>('/auth/email/verify/resend'),
  logout: () => api.post<unknown>('/auth/logout'),
};

// ── Full scan (background job) ───────────────────────────────────────────────
// POST /discover/start answers 202 { jobId, status: 'queued' }; poll
// GET /discover/jobs/:id for REAL progress counts and, when done, the summary.
// A 409 `scan_in_progress` carries the running job's id in error.details.jobId.

export interface ScanHandle {
  jobId: string;
  status: string;
}

export interface ScanProgress {
  checked: number;
  total: number;
  currentSource: string | null;
  found: number;
}

export interface ScanJobView {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | string;
  progress: ScanProgress | null;
  summary: ScanSummary | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export const scanApi = {
  start: () => api.post<ScanHandle>('/discover/start'),
  status: (jobId: string) => api.get<ScanJobView>(`/discover/jobs/${encodeURIComponent(jobId)}`),
  cancel: (jobId: string) =>
    api.post<{ cancelled: boolean; status: string }>(`/discover/jobs/${encodeURIComponent(jobId)}/cancel`),
};

/** Fired on `window` when data behind the open page changed elsewhere (e.g. a scan
 *  started from the command palette). Pages may listen and refetch. */
export const DATA_CHANGED_EVENT = 'twinid:data-changed';
