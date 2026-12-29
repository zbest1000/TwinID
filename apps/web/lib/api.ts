/**
 * Typed API client. The TwinID backend is camelCase end-to-end (only the response
 * envelope uses snake_case meta keys), so no body case-conversion is needed. We
 * always send cookies (session) and always surface the backend's structured error
 * message (error.message), never a raw fetch/HTTP string.
 */

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

/** Absolute URL of an API path, for plain links (file downloads use the session cookie). */
export function apiUrl(path: string): string {
  return `${BASE_URL}${path}`;
}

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
  listDocuments(): Promise<IdentityDocument[]> {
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
  /** US numbers only. A number not on the profile needs `attestOwnership: true`
   *  (else 400 `phone_attestation_required`); attesting adds it to the profile. */
  lookup(phone: string, attestOwnership?: boolean): Promise<LookupHandle> {
    return api.post<LookupHandle>('/discover/phone', attestOwnership ? { phone, attestOwnership: true } : { phone });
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
  type: 'identity' | 'signal' | 'source' | 'attribute' | 'person';
  label: string;
  /** person nodes: how a listing ties them to you. */
  relation?: 'possible_relative' | 'listed_together';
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
    /** Other people that listings tie to you. Absent from an older API. */
    people?: number;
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
  emails: Array<{ id: string; email: string; isPrimary: boolean; historical?: boolean }>;
  phones: Array<{ id: string; phoneNumber: string; countryCode: string }>;
  locations: Array<{ id: string; city: string | null; state: string | null; current: boolean }>;
  employers: Array<{ id: string; employerName: string; title: string | null; current?: boolean }>;
  schools: Array<{ id: string; schoolName: string; degree: string | null }>;
  /** Businesses the user owns or runs (optional for older APIs). */
  businesses?: IdentityBusiness[];
  /** Places the user owns, rents or owned (optional for older APIs). addressLine1 is encrypted at rest. */
  properties?: IdentityProperty[];
  signalCount: number;
}

export type BusinessEntityType = 'llc' | 'corporation' | 'sole_proprietorship' | 'partnership' | 'nonprofit' | 'other';
export type BusinessRole = 'owner' | 'officer' | 'registered_agent' | 'other';
export type PropertyRelationship = 'own' | 'rent' | 'previously_owned';

export interface IdentityBusiness {
  id: string;
  legalName: string;
  dbaName: string | null;
  state: string | null;
  entityType: BusinessEntityType | null;
  role: BusinessRole | null;
  /** "Is your home address on the registration?" null = not answered. */
  usesHomeAddress: boolean | null;
  website: string | null;
}

export interface IdentityProperty {
  id: string;
  addressLine1: string;
  city: string;
  state: string | null;
  postalCode: string | null;
  relationship: PropertyRelationship;
  isPrimaryResidence: boolean;
}

/** POST /identities/:id/businesses body. */
export interface BusinessInput {
  legalName: string;
  dbaName?: string;
  state?: string;
  entityType?: BusinessEntityType;
  role?: BusinessRole;
  usesHomeAddress?: boolean;
  website?: string;
}

/** POST /identities/:id/properties body. */
export interface PropertyInput {
  addressLine1: string;
  city: string;
  state?: string;
  postalCode?: string;
  relationship: PropertyRelationship;
  isPrimaryResidence?: boolean;
}

export const identityRecordsApi = {
  addBusiness: (identityId: string, body: BusinessInput) =>
    api.post<IdentitySnapshot>(`/identities/${encodeURIComponent(identityId)}/businesses`, body),
  removeBusiness: (identityId: string, itemId: string) =>
    api.del<IdentitySnapshot>(`/identities/${encodeURIComponent(identityId)}/businesses/${encodeURIComponent(itemId)}`),
  addProperty: (identityId: string, body: PropertyInput) =>
    api.post<IdentitySnapshot>(`/identities/${encodeURIComponent(identityId)}/properties`, body),
  removeProperty: (identityId: string, itemId: string) =>
    api.del<IdentitySnapshot>(`/identities/${encodeURIComponent(identityId)}/properties/${encodeURIComponent(itemId)}`),
};

/** GET /identities/documents — uploaded résumés (original file is user-deletable). */
export interface IdentityDocument {
  id: string;
  documentType: string;
  fileUrl: string | null;
  extractionStatus: string;
  createdAt: string;
}

/** POST /identities/import body. Appends details; never changes an existing name. */
export interface IdentityImportPayload {
  legalFirstName?: string;
  legalLastName?: string;
  emails?: string[];
  usernames?: string[];
  phones?: string[];
  cities?: Array<{ city: string; state?: string }>;
  employers?: Array<{ employerName: string; title?: string }>;
  schools?: Array<{ schoolName: string; degree?: string }>;
  businesses?: Array<Record<string, unknown> & { legalName: string }>;
  properties?: Array<Record<string, unknown> & { addressLine1: string; city: string; relationship: string }>;
}

/** GET /auth/passkey/list */
export interface PasskeyList {
  count: number;
  credentials: Array<{ id: string; createdAt: string }>;
}

export type ConsentCategory =
  | 'search_engines'
  | 'forums'
  | 'blogs'
  | 'breach'
  | 'data_brokers'
  | 'property_records'
  | 'business_records';

export interface ConsentState {
  category: ConsentCategory;
  granted: boolean;
  /** Plain name and description from the API (optional for older APIs). */
  label?: string;
  description?: string;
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
  completedAt?: string | null;
  createdAt?: string;
}

/**
 * The slice of GET /findings/:id the Removals drawer reads (source + every re-check).
 * Kept narrow on purpose; the full finding detail type belongs to the Findings page.
 */
export interface ActionFindingContext {
  id: string;
  contentType: string | null;
  /** True for a public record that cannot be removed; then `guidanceTopic` names the plan to follow. */
  nonRemovablePublicRecord?: boolean;
  guidanceTopic?: GuidanceTopic | null;
  source: {
    id: string;
    name: string;
    type: string;
    optOutUrl: string | null;
    optOutMethod: string | null;
    jurisdiction: string | null;
    contact?: BrokerContact | null;
  } | null;
  verifications: Array<{
    id: string;
    status: 'verified_removed' | 'unverifiable' | 'reappeared' | 'still_present';
    httpStatus: number | null;
    identifyingTextPresent: boolean | null;
    searchSnippetPresent: boolean | null;
    checkedAt: string;
  }>;
}

export interface ActionEvidence {
  id: string;
  type: string;
  hash: string;
  capturedAt: string;
  description?: string | null;
  /** Set when the evidence is a stored file you can download (GET /evidence/:id/file). */
  downloadPath?: string | null;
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
  /** Who to contact, from the broker directory (removal requests only). */
  contact?: BrokerContact | null;
  /** Set when this broker takes requests by email. */
  emailTo?: string | null;
  emailSubject?: string | null;
  verification: { status: string; checkedAt: string } | null;
}

/**
 * Honest, derived removal status the API adds to actions, threads and verification
 * outcomes (apps/api/src/modules/removal/removal-status.ts). Superset of the
 * RemovalStatus vocabulary in lib/removal-status.ts: it also has workflow-only
 * states (broker_declined, submitting, not_submitted, not_requested).
 */
export type DisplayStatus =
  | 'verified_gone'
  | 'broker_says_removed'
  | 'broker_says_no_record'
  | 'broker_declined'
  | 'awaiting_response'
  | 'still_present'
  | 'reappeared'
  | 'unverifiable'
  | 'submitting'
  | 'not_submitted'
  | 'not_requested'
  | 'not_applicable';

export interface DerivedRemovalStatus {
  displayStatus: DisplayStatus;
  displayLabel: string;
  displayDetail: string;
  submittedAt: string | null;
  deadlineAt: string | null;
  deadlineDays: number | null;
  /** 1-based day of the response window; can exceed deadlineDays. */
  dayOfDeadline: number | null;
  overdue: boolean;
  brokerRespondedAt: string | null;
  lastCheckedAt: string | null;
}

/** GET /actions item: ActionDetail plus the derived status (fields optional for older APIs). */
export type ActionWithStatus = ActionDetail & Partial<DerivedRemovalStatus>;

/** POST /verification/start | /verification/retry response. */
export interface VerificationOutcome extends DerivedRemovalStatus {
  status: 'verified_removed' | 'unverifiable' | 'reappeared' | 'still_present' | 'not_applicable';
  httpStatus: number | null;
  identifyingTextPresent: boolean | null;
  checkedAt: string;
  /** e.g. 'public_record_not_removable' with status 'not_applicable'. */
  reason: string;
  /** True only for the dev/demo simulation. */
  simulated: boolean;
  /** Set for a public record that cannot be removed: the plan to follow instead. */
  guidanceTopic?: GuidanceTopic | null;
}

/** GET /monitoring: the user's re-scan schedule rule. */
export interface MonitoringRule {
  id: string;
  ruleType: string;
  frequency: string;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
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

export interface RemovalThread extends Partial<DerivedRemovalStatus> {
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

// ── Findings triage (list page + detail drawer) ──────────────────────────────
// GET /findings returns a plain array; the total matching the filter is in the
// `x-total-count` header, so these calls read the raw response.

/** A list response plus the server's total for the same filter (null if the header is missing). */
export interface Paged<T> {
  items: T[];
  total: number | null;
}

async function requestWithTotal<T>(method: string, path: string, body?: unknown): Promise<Paged<T>> {
  let res: Response;
  const hasBody = body !== undefined;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      credentials: 'include',
      headers: { ...(hasBody ? { 'content-type': 'application/json' } : {}), 'x-session-id': sessionId() },
      body: hasBody ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('network_error', 'We could not reach TwinID. Check your connection.');
  }
  let envelope: Envelope<T[]> | null = null;
  try {
    envelope = (await res.json()) as Envelope<T[]>;
  } catch {
    /* non-JSON */
  }
  if (!res.ok || !envelope || envelope.error) {
    const err = envelope?.error;
    throw new ApiError(err?.code ?? 'request_failed', err?.message ?? 'Something went wrong. Please try again.', err?.details);
  }
  const raw = res.headers.get('x-total-count');
  const total = raw !== null && Number.isFinite(Number(raw)) ? Number(raw) : null;
  return { items: envelope.data ?? [], total };
}

export type FindingSort = 'risk' | 'confidence' | 'newest' | 'oldest';
export type FindingUserStatus = 'new' | 'monitoring' | 'ignored' | 'escalated';

/** GET /findings query. Empty values are dropped. */
export interface FindingQuery {
  q?: string;
  ownership?: OwnershipStatus | '';
  sourceType?: string;
  band?: ConfidenceBand | '';
  riskBand?: RiskBand | '';
  sort?: FindingSort | '';
  status?: string;
  limit?: number;
  offset?: number;
}

export function findingQueryString(query: FindingQuery): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** A row of GET /findings. */
export interface FindingListItem extends Finding {
  maskedSnippet: string | null;
  confidenceLabel: string;
  riskLabel: string;
}

export interface FindingActionRef {
  id: string;
  actionType: 'keep' | 'monitor' | 'make_private' | 'request_removal' | string;
  actionStatus: string;
  userApproved: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FindingVerification {
  id: string;
  status: 'verified_removed' | 'unverifiable' | 'reappeared' | 'still_present' | string;
  httpStatus: number | null;
  identifyingTextPresent: boolean | null;
  searchSnippetPresent: boolean | null;
  checkedAt: string;
}

/** GET /findings/:id. */
export interface FindingDetail {
  id: string;
  sourceUrl: string;
  title: string | null;
  sourceType: string | null;
  maskedSnippet: string | null;
  confidenceScore: number;
  confidenceBand: ConfidenceBand;
  confidenceLabel: string;
  riskScore: number;
  riskBand: RiskBand;
  riskLabel: string;
  matchExplanation: string;
  ownershipStatus: OwnershipStatus;
  findingStatus: string;
  discoveredAt: string;
  lastCheckedAt: string | null;
  matchedSignals: Array<{ type: string; label: string; value: string }>;
  /** Details on the profile this result does NOT show — absence, not contradiction. */
  unmatchedSignals: Array<{ type: string; label: string; detail: string }>;
  /** Details the result shows that DIFFER from the profile (may be absent on older APIs). */
  mismatchedSignals?: Array<{ type: string; label: string; detail?: string; value?: string }>;
  nameOnlyMatch: boolean;
  risk: {
    overall: number;
    band: RiskBand;
    label: string;
    explanation: string | null;
    subScores: Record<string, number>;
    indicators: string[];
  };
  source: {
    id: string;
    name: string;
    type: string;
    baseUrl: string | null;
    removalSupported: boolean;
    optOutUrl: string | null;
    optOutMethod: string | null;
    requiresId: boolean | null;
    removalNotes: string | null;
    jurisdiction: string | null;
    /** Who to contact, from the broker directory. Null when there is nobody to ask. */
    contact?: BrokerContact | null;
  } | null;
  openAction: FindingActionRef | null;
  latestAction: FindingActionRef | null;
  verifications: FindingVerification[];
  removalVerified: boolean;
  /** True for a public record (county / state filing, or a site that republishes one) that cannot be removed. */
  nonRemovablePublicRecord?: boolean;
  /** Why it cannot be removed and what helps instead. */
  publicRecordDetail?: string | null;
  /** The protection plan that fits this finding (`/app/protect/<topic>`). */
  guidanceTopic?: GuidanceTopic | null;
}

/** error.details on a 400 `removal_not_supported` from POST /actions. */
export interface RemovalNotSupportedDetails {
  sourceName: string;
  sourceType: string;
  guidanceTopic: GuidanceTopic;
  guidanceHref: string;
}

export function removalNotSupportedDetails(e: unknown): RemovalNotSupportedDetails | null {
  if (!(e instanceof ApiError) || e.code !== 'removal_not_supported') return null;
  const d = e.details as Partial<RemovalNotSupportedDetails> | undefined;
  if (!d || typeof d !== 'object') return null;
  return {
    sourceName: String(d.sourceName ?? ''),
    sourceType: String(d.sourceType ?? ''),
    guidanceTopic: (d.guidanceTopic ?? 'property-records') as GuidanceTopic,
    guidanceHref: typeof d.guidanceHref === 'string' && d.guidanceHref.startsWith('/app/protect/') ? d.guidanceHref : '/app/protect',
  };
}

/** The derived removal display state on GET /actions/:id (subset). */
export interface ActionDisplayState {
  id: string;
  actionType: string;
  actionStatus: string;
  displayStatus: string;
  displayLabel: string;
  displayDetail: string | null;
  deadlineAt: string | null;
  dayOfDeadline: number | null;
  deadlineDays: number | null;
  overdue: boolean;
  lastCheckedAt: string | null;
}

export const findingsApi = {
  list: (query: FindingQuery) => requestWithTotal<FindingListItem>('GET', `/findings${findingQueryString(query)}`),
  /** Total only (limit=1) — for tab counts. */
  count: async (query: FindingQuery) =>
    (await requestWithTotal<FindingListItem>('GET', `/findings${findingQueryString({ ...query, limit: 1, offset: 0 })}`)).total,
  detail: (id: string) => api.get<FindingDetail>(`/findings/${encodeURIComponent(id)}`),
  /** Returns the refreshed page for `query`, so the caller keeps its place. */
  setOwnership: (id: string, ownership: Exclude<OwnershipStatus, 'unreviewed'>, query: FindingQuery) =>
    requestWithTotal<FindingListItem>('PATCH', `/findings/${encodeURIComponent(id)}/ownership${findingQueryString(query)}`, {
      ownership,
    }),
  setStatus: (id: string, status: FindingUserStatus) =>
    api.patch<{ ok: true; findingStatus: string }>(`/findings/${encodeURIComponent(id)}/status`, { status }),
  requestRemoval: (findingId: string) =>
    api.post<{ id?: string; action?: { id: string } }>('/actions', { findingId, actionType: 'request_removal' }),
  action: (id: string) => api.get<ActionDisplayState>(`/actions/${encodeURIComponent(id)}`),
};

// ── Dashboard + scan page (GET /exposure/summary, /discover/jobs, /actions) ──────

export type ExposureBandKey = 'strong' | 'good' | 'fair' | 'weak';
export type ContributorSeverity = 'critical' | 'high' | 'medium' | 'low' | 'resolved';

export interface ExposureSummary {
  /** 0–100, HIGHER = better protected. null before the first scan. */
  score: number | null;
  band: ExposureBandKey | null;
  bands: Array<{ band: ExposureBandKey; min: number; label: string }>;
  delta7d: number | null;
  components: { privacy: number; security: number; reputation: number; employment: number } | null;
  contributors: Array<{ key: string; label: string; count: number; impact: number; severity: ContributorSeverity }>;
  totals: {
    total: number;
    confirmedMine: number;
    needsReview: number;
    highRiskConfirmed: number;
    removedVerified: number;
    inProgress: number;
  };
  coverage: { sourcesChecked: number; sourcesTotal: number; lastScanAt: string | null } | null;
  nextAction: {
    kind: string;
    title: string;
    detail: string;
    severity: ContributorSeverity;
    findingId: string | null;
    href: string;
  } | null;
  history: Array<{ date: string; score: number }>;
}

/** The full summary a finished scan reports (GET /discover/jobs/:id → summary). */
export interface ScanResultSummary {
  jobId: string;
  found: number;
  suppressed: number;
  deduped: number;
  reappeared: number;
  byBand: { very_high: number; high: number; medium: number; low: number };
  exposureScore: number;
  partial: boolean;
  errors: string[];
}

/** One row of GET /discover/jobs (raw job row; resultJson is a JSON string or null). */
export interface ScanJobRow {
  id: string;
  jobType: string;
  status: string;
  startedAt: string | null;
  completedAt: string | null;
  errorMessage: string | null;
  resultJson: string | null;
  createdBy: string | null;
  createdAt: string;
}

/** GET /actions item (only the fields the dashboard reads). */
export interface ActionListItem {
  id: string;
  actionType: 'keep' | 'monitor' | 'make_private' | 'request_removal' | string;
  actionStatus: string;
  displayStatus: string;
  displayLabel: string;
  displayDetail: string | null;
  submittedAt: string | null;
  deadlineAt: string | null;
  deadlineDays: number | null;
  dayOfDeadline: number | null;
  lastCheckedAt: string | null;
  overdue: boolean;
  finding: { id: string; title: string | null; sourceUrl: string; findingStatus: string; riskScore: number } | null;
}

// ── Monitoring + alerts (GET /monitoring, POST /monitoring/run, /alerts) ─────────

/** GET /monitoring as the Alerts page reads it. `lastError`/`consecutiveFailures` are
 *  stored on the rule but not yet returned by the API; read them only if present. */
export interface MonitoringRuleView extends MonitoringRule {
  lastError?: string | null;
  consecutiveFailures?: number;
}

export interface MonitoringRunResult {
  newFindings: number;
  alertCreated: boolean;
  alertEmailSent?: boolean;
  nextRunAt: string;
}

/** Known alert types: new_findings, finding_reappeared, removal_response, admin_access. */
export interface AlertItem {
  id: string;
  alertType: string;
  severity: 'info' | 'warning' | 'critical' | string;
  title: string;
  message: string | null;
  readAt: string | null;
  createdAt: string;
  /** Not returned by the API yet; used for a direct link when present. */
  findingId?: string | null;
}

export const monitoringApi = {
  rule: () => api.get<MonitoringRuleView>('/monitoring'),
  /** Runs a full re-scan synchronously (creates a discovery job row while it runs). */
  run: () => api.post<MonitoringRunResult>('/monitoring/run'),
  alerts: () => api.get<AlertItem[]>('/alerts'),
  markRead: (id: string) => api.post<AlertItem>(`/alerts/${encodeURIComponent(id)}/read`),
  jobs: () => api.get<ScanJobRow[]>('/discover/jobs'),
};

// ── Weekly report (GET /reports/weekly, POST /reports/weekly/send) ───────────────

export interface WeeklyReport {
  /** Findings discovered in the last 7 days. */
  newFindings: number;
  /** Highest-risk findings confirmed as yours. */
  topRisks: Array<{ id: string; title: string | null; riskScore: number; sourceUrl: string }>;
  /** Actions with status `completed` (all time). */
  actionsCompleted: number;
  exposure: { current: number | null; previous: number | null; delta: number | null };
  generatedAt: string;
}

/** GET /exposure/history — every computed score, oldest first. */
export interface ExposureHistoryPoint {
  score: number;
  computedAt: string;
}

export const reportsApi = {
  weekly: () => api.get<WeeklyReport>('/reports/weekly'),
  send: () => api.post<unknown>('/reports/weekly/send'),
  history: () => api.get<ExposureHistoryPoint[]>('/exposure/history'),
  summary: () => api.get<ExposureSummary>('/exposure/summary'),
  actions: () => api.get<ActionListItem[]>('/actions'),
  newest: (limit = 6) => api.get<FindingListItem[]>(`/findings?sort=newest&limit=${limit}`),
};

// ── Billing (GET /billing, checkout / portal / cancel / concierge) ───────────────

export interface BillingStatus {
  planType: 'free' | 'paid';
  conciergePurchased: boolean;
  priceMonthly: string;
  conciergePrice: string;
  /** True while no payment processor is connected: nothing is charged. */
  simulated: boolean;
}

export const billingApi = {
  status: () => api.get<BillingStatus>('/billing'),
  checkout: () => api.post<{ url: string; simulated: boolean }>('/billing/checkout', {}),
  portal: () => api.post<{ url: string }>('/billing/portal'),
  cancel: () => api.post<BillingStatus>('/billing/cancel', {}),
  concierge: () => api.post<BillingStatus>('/billing/concierge', {}),
};

// ── Broker directory ────────────────────────────────────────────────────────────

export type OptOutMethod =
  | 'online_form'
  | 'email'
  | 'online_and_email'
  | 'mail'
  | 'phone'
  | 'account_required'
  | 'parent_handles'
  | 'none_known';
/** `stale` = verified, but too long ago. Loading a page never makes a record `verified`. */
export type BrokerFreshness = 'verified' | 'stale' | 'unverified' | 'changed' | 'broken';

export interface BrokerRef {
  id: string;
  name: string;
}

/** Who to contact about a broker, and what they ask for (GET /brokers, finding and action details). */
export interface BrokerContact {
  id: string;
  name: string;
  type: 'broker' | 'property_record' | 'business_record' | string;
  website: string | null;
  removalSupported: boolean;
  method: OptOutMethod | null;
  methodLabel: string;
  optOutUrl: string | null;
  /** The opt-out control is on the listing page itself. */
  optOutOnListing: boolean;
  contactEmails: string[];
  contactUrl: string | null;
  privacyPolicyUrl: string | null;
  /** What the broker is known to ask for. Empty = not recorded, not "nothing". */
  requirements: Array<{ key: string; label: string }>;
  instructions: string;
  idAdvice: string | null;
  handledBy: BrokerRef | null;
  alsoCovers: BrokerRef[];
  jurisdiction: string | null;
  priorityTier: number;
  /** False = TwinID knows how to opt out but scans do not search the site. */
  scanned: boolean;
  freshness: { status: BrokerFreshness; text: string; lastVerifiedAt: string | null; lastCheckedAt: string | null };
}

export interface BrokerDetail extends BrokerContact {
  /** Null until enough requests were sent for the figures to mean anything. */
  outcomes: { requests: number; verifiedGonePct: number | null; medianDaysToRemoval: number | null } | null;
}

function queryString(q: object): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const brokersApi = {
  list: (q: { q?: string; scanned?: boolean; method?: OptOutMethod | ''; limit?: number; offset?: number } = {}) =>
    requestWithTotal<BrokerContact>('GET', `/brokers${queryString(q)}`),
  get: (id: string) => api.get<BrokerDetail>(`/brokers/${encodeURIComponent(id)}`),
};

export interface DirectorySummary {
  total: number;
  verified: number;
  verifiedPct: number;
  stale: number;
  unverified: number;
  changed: number;
  broken: number;
  unreachable: number;
  withSuggestions: number;
  needsAttention: number;
  scanned: number;
  lastCheckedAt: string | null;
  staleDays: number;
  checkIntervalDays: number;
  lastImports: Record<
    'workbook' | 'caRegistry',
    { at: string; retrievedAt: string; sourceUrl: string | null; sourceLabel: string | null; counts: Record<string, number> } | null
  >;
}

export type DirectoryCheckOutcome = 'ok' | 'changed' | 'http_error' | 'refused' | 'could_not_check';

export interface DirectoryRow {
  id: string;
  name: string;
  type: string;
  website: string | null;
  optOutUrl: string | null;
  optOutMethod: OptOutMethod | null;
  contactEmails: string[];
  priorityTier: number;
  scanEnabled: boolean;
  freshness: BrokerFreshness;
  statusReason: string | null;
  lastVerifiedAt: string | null;
  lastCheckedAt: string | null;
  lastCheckOutcome: DirectoryCheckOutcome | null;
  consecutiveUnchecked: number;
  pendingSuggestions: number;
  handledBy: BrokerRef | null;
  covers: number;
}

export interface DirectoryFilter {
  q?: string;
  status?: 'attention' | BrokerFreshness | 'unreachable' | 'suggestions' | '';
  method?: OptOutMethod | 'not_recorded' | '';
  tier?: string;
  hasEmail?: string;
  family?: string;
  scanned?: string;
  limit?: number;
  offset?: number;
}

/** The fields staff can edit. Null = not known. */
export interface DirectoryFields {
  sourceName: string;
  baseUrl: string | null;
  optOutUrl: string | null;
  optOutMethod: OptOutMethod | null;
  parentSourceId: string | null;
  contactEmails: string[];
  contactUrl: string | null;
  privacyPolicyUrl: string | null;
  requiresEmailVerification: boolean | null;
  requiresPhoneVerification: boolean | null;
  requiresId: boolean | null;
  requiresAccount: boolean | null;
  requiresListingUrl: boolean | null;
  optOutOnListing: boolean;
  jurisdiction: string | null;
  removalNotes: string | null;
  removalSupported: boolean;
  priorityTier: number;
  scanEnabled: boolean;
}

export type FactOrigin = 'curated' | 'workbook' | 'ca_registry' | 'staff';

export interface DirectoryRecord extends DirectoryFields {
  id: string;
  sourceType: string;
  healthStatus: string;
  provenance: Record<string, { origin: FactOrigin; sourceUrl?: string | null; retrievedAt?: string | null }>;
  directoryStatus: 'unverified' | 'verified' | 'changed' | 'broken';
  statusReason: string | null;
  lastVerifiedAt: string | null;
  verifiedBy: 'staff' | 'automated' | null;
  verifiedByEmail: string | null;
  lastCheckedAt: string | null;
  lastCheckOutcome: DirectoryCheckOutcome | null;
  lastHttpStatus: number | null;
  consecutiveFailures: number;
  consecutiveUnchecked: number;
  nextCheckAt: string | null;
}

export interface DirectoryDetail {
  record: DirectoryRecord;
  freshness: BrokerFreshness;
  contact: BrokerContact;
  suggestions: Array<{
    id: string;
    field: string;
    label: string;
    current: unknown;
    suggested: unknown;
    origin: FactOrigin;
    originLabel: string;
    sourceUrl: string | null;
    retrievedAt: string | null;
  }>;
  checks: Array<{ id: string; outcome: DirectoryCheckOutcome; url: string; httpStatus: number | null; finalUrl: string | null; detail: string | null; checkedAt: string }>;
  changes: Array<{
    id: string;
    field: string;
    oldValue: unknown;
    newValue: unknown;
    actor: 'staff' | 'import' | 'seed' | 'monitor' | 'outcome';
    actorEmail: string | null;
    reason: string;
    createdAt: string;
  }>;
  stats: {
    requests: number;
    brokerReplied: number;
    verifiedGone: number;
    verifiedGonePct: number | null;
    medianDaysToRemoval: number | null;
    reappeared: number;
    reappearedPct: number | null;
    stillPresentOverdue: number;
  };
}

export interface ImportChangeLine {
  field: string;
  label: string;
  from: unknown;
  to: unknown;
}
export interface ImportPreview {
  hash: string;
  sourceUrl: string | null;
  sourceLabel: string | null;
  retrievedAt: string;
  counts: Record<string, number>;
  added: Array<{ name: string; method: string | null; optOutUrl: string | null }>;
  updated: Array<{ id: string; name: string; changes: ImportChangeLine[] }>;
  conflicts: Array<{ id: string; name: string; suggestions: ImportChangeLine[] }>;
  removed: BrokerRef[];
}

const adminBroker = (id: string) => `/admin/brokers/${encodeURIComponent(id)}`;
export const directoryApi = {
  summary: () => api.get<DirectorySummary>('/admin/brokers/summary'),
  list: (f: DirectoryFilter) => requestWithTotal<DirectoryRow>('GET', `/admin/brokers${queryString(f)}`),
  get: (id: string) => api.get<DirectoryDetail>(adminBroker(id)),
  create: (body: Partial<DirectoryFields> & { reason: string }) => api.post<DirectoryDetail>('/admin/brokers', body),
  update: (id: string, body: Partial<DirectoryFields> & { reason: string; markVerified?: boolean }) =>
    api.patch<DirectoryDetail>(adminBroker(id), body),
  verify: (id: string, note?: string) => api.post<DirectoryDetail>(`${adminBroker(id)}/verify`, note ? { note } : {}),
  check: (id: string) =>
    api.post<{ outcome: DirectoryCheckOutcome; detail: string; broker: DirectoryDetail }>(`${adminBroker(id)}/check`),
  decide: (id: string, suggestionId: string, decision: 'accept' | 'reject') =>
    api.post<DirectoryDetail>(`${adminBroker(id)}/suggestions/${encodeURIComponent(suggestionId)}`, { decision }),
  previewImport: () => api.post<ImportPreview>('/admin/brokers/import/preview'),
  applyImport: (hash: string) => api.post<{ counts: Record<string, number> }>('/admin/brokers/import/apply', { hash }),
  exportUrl: (format: 'csv' | 'json') => apiUrl(`/admin/brokers/export?format=${format}`),
};

// ── Admin console (staff only; server enforces requireRole('admin')) ────────────

/** GET /admin/metrics — anonymised aggregate counts only. */
export interface AdminMetrics {
  users: number;
  identities: number;
  findings: number;
  jobs: number;
  /** Analytics event counts by name (events, not unique people). */
  funnel: Array<{ eventName: string; count: number }>;
}

export type SourceHealth = 'healthy' | 'degraded' | 'down';

/** GET /admin/source-registry row. Sources marked `down` are skipped by scans. */
export interface AdminSource {
  id: string;
  sourceName: string;
  sourceType: string;
  baseUrl: string | null;
  apiAvailable: boolean;
  removalSupported: boolean;
  optOutUrl: string | null;
  optOutMethod: string | null;
  jurisdiction: string | null;
  /** Directory-only brokers (false) are never queried by scans. */
  scanEnabled: boolean;
  recheckIntervalDays: number;
  riskCategory: string | null;
  healthStatus: SourceHealth | string;
  lastHealthCheckAt: string | null;
  successRate: number;
  createdAt: string;
  updatedAt: string;
}

/** GET /admin/jobs row (latest 50 across all users). `resultJson` may hold a lookup
 *  result with personal data: read only `progress` from it, never render it. */
export interface AdminJob {
  id: string;
  identityId: string;
  jobType: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | string;
  startedAt: string | null;
  completedAt: string | null;
  errorMessage: string | null;
  resultJson: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** GET /admin/escalations row (findings with status `escalated`). */
export interface AdminEscalation {
  id: string;
  identityId: string;
  sourceUrl: string;
  sourceType?: string;
  title: string | null;
  riskScore: number;
  confidenceScore: number;
  findingStatus: string;
  ownershipStatus?: string;
  discoveredAt: string;
}

export interface ExposedService {
  ip: string;
  port: number;
  transport: string;
  hostnames: string[];
  org: string | null;
  product: string | null;
  summary: string;
}

/** POST /osint/infrastructure — `live: false` means no Shodan key is configured. */
export interface InfrastructureLookup {
  live: boolean;
  query: string;
  count: number;
  results: ExposedService[];
}

export const adminApi = {
  metrics: () => api.get<AdminMetrics>('/admin/metrics'),
  sources: () => api.get<AdminSource[]>('/admin/source-registry'),
  updateSource: (id: string, body: { healthStatus?: SourceHealth; recheckIntervalDays?: number }) =>
    api.patch<AdminSource>(`/admin/source-registry/${encodeURIComponent(id)}`, body),
  jobs: () => api.get<AdminJob[]>('/admin/jobs'),
  escalations: () => api.get<AdminEscalation[]>('/admin/escalations'),
  breakGlass: (body: { targetUserId: string; justification: string }) =>
    api.post<{ ok: true }>('/admin/break-glass', body),
  infrastructure: (domain: string) => api.post<InfrastructureLookup>('/osint/infrastructure', { domain }),
};

// ── Labeling (staff only: admin / support_agent) ────────────────────────────────

export type LabelValue = 'true_positive' | 'false_positive' | 'ambiguous';
export type LabelBenchmarkSet = 'benchmark' | 'disambiguation';

export interface LabelQueueSignal {
  entityType: string;
  entityValue: string;
  confidence: number;
}

/** GET /labeling/queue item (unlabeled findings, newest first, max 50). */
export interface LabelQueueItem {
  findingId: string;
  title: string | null;
  sourceUrl: string;
  confidenceScore: number;
  confidenceBand: ConfidenceBand;
  riskScore: number;
  ownershipStatus: string;
  discoveredAt: string;
  signals: LabelQueueSignal[];
}

/** GET /labeling/metrics. `highConfidence` covers labeled findings scoring ≥ 80. */
export interface LabelMetrics {
  totalLabeled: number;
  counts: { truePositive: number; falsePositive: number; ambiguous: number };
  highConfidence: { truePositive: number; falsePositive: number; precision: number | null };
}

export const labelingApi = {
  queue: () => api.get<LabelQueueItem[]>('/labeling/queue'),
  metrics: () => api.get<LabelMetrics>('/labeling/metrics'),
  /** One label per finding: the API inserts a row and has no update/delete. */
  label: (findingId: string, body: { label: LabelValue; failureMode?: string; inBenchmarkSet?: LabelBenchmarkSet }) =>
    api.post<{ ok: true }>(`/labeling/${encodeURIComponent(findingId)}/label`, body),
};

/** The user's own profile details, for the lookup pages' quick picks
 *  (GET /identities → one snapshot per identity; the first is the user's). */
export const lookupProfileApi = {
  snapshot: async (): Promise<IdentitySnapshot | null> => {
    const list = await api.get<IdentitySnapshot[]>('/identities');
    return list[0] ?? null;
  },
};

// ── Protection plans (GET /guidance, /guidance/:topic, step completion) ──────────

export type GuidanceTopic = 'government-id' | 'tax-identity' | 'property-records' | 'business-records';
export const GUIDANCE_TOPICS: GuidanceTopic[] = ['government-id', 'tax-identity', 'property-records', 'business-records'];
export const isGuidanceTopic = (v: unknown): v is GuidanceTopic =>
  typeof v === 'string' && (GUIDANCE_TOPICS as string[]).includes(v);

/** GET /guidance item. */
export interface GuidanceSummary {
  topic: GuidanceTopic;
  title: string;
  summary: string;
  stepCount: number;
}

export interface GuidanceStep {
  id: string;
  title: string;
  detail: string;
  link?: { label: string; url: string } | null;
  effort: string;
  optional: boolean;
}

/** GET /guidance/:topic (and the step complete / undo responses). */
export interface GuidancePlan {
  topic: GuidanceTopic;
  title: string;
  summary: string;
  steps: GuidanceStep[];
  limits: string[];
  /** Ids of steps this user marked done. */
  completed: string[];
  planComplete: boolean;
}

export const guidanceApi = {
  list: () => api.get<GuidanceSummary[]>('/guidance'),
  get: (topic: GuidanceTopic) => api.get<GuidancePlan>(`/guidance/${encodeURIComponent(topic)}`),
  complete: (topic: GuidanceTopic, stepId: string) =>
    api.post<GuidancePlan>(`/guidance/${encodeURIComponent(topic)}/steps/${encodeURIComponent(stepId)}/complete`),
  undo: (topic: GuidanceTopic, stepId: string) =>
    api.del<GuidancePlan>(`/guidance/${encodeURIComponent(topic)}/steps/${encodeURIComponent(stepId)}/complete`),
};
