import type {
  ConfidenceBand,
  FindingQuery,
  FindingSort,
  OwnershipStatus,
  RiskBand,
} from '../../../../lib/api';

/** Source types the API knows about, in the order the filter lists them.
 *  `label` names one row's source; `filterLabel` (when set) is the plural used in the Source filter. */
export const SOURCE_TYPES: Array<{ value: string; label: string; filterLabel?: string }> = [
  { value: 'broker', label: 'Data broker' },
  { value: 'breach', label: 'Data breach' },
  { value: 'paste', label: 'Paste site' },
  { value: 'search_engine', label: 'Search result' },
  { value: 'forum', label: 'Forum' },
  { value: 'blog', label: 'Blog' },
  { value: 'property_record', label: 'Property record', filterLabel: 'Property records' },
  { value: 'business_record', label: 'Business record', filterLabel: 'Business records' },
];

export function sourceTypeLabel(type: string | null | undefined): string {
  if (!type) return 'Web';
  const known = SOURCE_TYPES.find((s) => s.value === type)?.label;
  if (known) return known;
  const words = type.replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const isPublicRecordType = (type: string | null | undefined) => type === 'property_record' || type === 'business_record';

/** "Data broker · Spokeo". Drops a source name that just repeats the type. */
export function sourceLine(type: string | null | undefined, name: string | null | undefined): string {
  const t = sourceTypeLabel(type);
  const n = (name ?? '').replace(/\s*\(provider\)\s*$/i, '').trim();
  if (!n || n.toLowerCase() === t.toLowerCase() || n.toLowerCase() === 'search engine') return t;
  return `${t} · ${n}`;
}

export const isBreachLike = (type: string | null | undefined) => type === 'breach' || type === 'paste';

/** Compact age for rows: "5m", "7h", "3d", "6w", "2y". */
export function age(iso: string, now = Date.now()): string {
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return '';
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${Math.max(1, m)}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d}d`;
  if (d < 365) return `${Math.round(d / 7)}w`;
  return `${Math.round(d / 365)}y`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toISOString().slice(0, 10);
}

/** Only http(s) URLs are ever rendered as links. */
export function httpUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export function hostOf(url: string | null | undefined): string | null {
  const u = httpUrl(url);
  if (!u) return null;
  try {
    return new URL(u).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
}

const SIGNAL_LABEL: Record<string, string> = {
  name: 'Name',
  email: 'Email',
  phone: 'Phone',
  username: 'Username',
  employer: 'Employer',
  location: 'City',
  city: 'City',
  school: 'School',
  address: 'Address',
  business: 'Business',
  dob: 'Birth date',
  age: 'Age',
};

export function signalLabel(type: string, label?: string): string {
  if (label && SIGNAL_LABEL[label]) return SIGNAL_LABEL[label]!;
  return SIGNAL_LABEL[type] ?? (label || type).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

const INDICATOR_LABEL: Record<string, string> = {
  email: 'Email address',
  phone: 'Phone number',
  address: 'Home address',
  password: 'Password',
  username: 'Username',
  dob: 'Date of birth',
  relatives: 'Relatives',
  employer: 'Employer',
  location: 'City',
  ssn: 'ID number',
  government_id: 'Government ID number',
  financial: 'Financial details',
  property_ownership: 'Property ownership',
  home_address_on_business_record: 'Home address on a business filing',
  business_officer: 'Named as owner or officer',
  city: 'City',
};

export function indicatorLabel(key: string): string {
  return INDICATOR_LABEL[key] ?? key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

/** "Low risk — a data broker lists…" → "A data broker lists…" (the badge already says the band). */
export function stripRiskPrefix(text: string | null | undefined): string {
  if (!text) return '';
  const s = text.replace(/^\s*(very\s+)?(high|moderate|medium|low)\s+risk\s*[—–-]\s*/i, '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const OWNERSHIP_WORD: Record<OwnershipStatus, string> = {
  unreviewed: 'Needs your call',
  mine: 'Yours',
  not_mine: 'Not you',
  unsure: 'Not sure',
};

// ── Filter state ⇄ URL ─────────────────────────────────────────────────────────

export type OwnershipTab = 'all' | 'unreviewed' | 'mine' | 'not_mine';

export interface Filters {
  q: string;
  ownership: OwnershipTab;
  sourceType: string;
  riskBand: RiskBand | '';
  band: ConfidenceBand | '';
  sort: FindingSort;
}

const OWN: OwnershipTab[] = ['all', 'unreviewed', 'mine', 'not_mine'];
const RISK: RiskBand[] = ['high', 'moderate', 'low'];
const CONF: ConfidenceBand[] = ['very_high', 'high', 'medium', 'low'];
const SORTS: FindingSort[] = ['risk', 'confidence', 'newest', 'oldest'];

export function readFilters(sp: URLSearchParams): Filters {
  const own = sp.get('ownership') as OwnershipTab | null;
  const risk = sp.get('risk') as RiskBand | null;
  const conf = sp.get('confidence') as ConfidenceBand | null;
  const sort = sp.get('sort') as FindingSort | null;
  return {
    q: (sp.get('q') ?? '').slice(0, 200),
    ownership: own && OWN.includes(own) ? own : 'all',
    sourceType: (sp.get('source') ?? '').slice(0, 40),
    riskBand: risk && RISK.includes(risk) ? risk : '',
    band: conf && CONF.includes(conf) ? conf : '',
    sort: sort && SORTS.includes(sort) ? sort : 'risk',
  };
}

/** Writes filters into a copy of the current params (keeps `finding`). Defaults are omitted. */
export function writeFilters(current: URLSearchParams, f: Filters): URLSearchParams {
  const p = new URLSearchParams(current.toString());
  const set = (k: string, v: string, def = '') => (v && v !== def ? p.set(k, v) : p.delete(k));
  set('q', f.q.trim());
  set('ownership', f.ownership, 'all');
  set('source', f.sourceType);
  set('risk', f.riskBand);
  set('confidence', f.band);
  set('sort', f.sort, 'risk');
  return p;
}

/** Filters → API query (no paging). */
export function toQuery(f: Filters, ownership: OwnershipTab = f.ownership): FindingQuery {
  return {
    q: f.q.trim() || undefined,
    ownership: ownership === 'all' ? undefined : ownership,
    sourceType: f.sourceType || undefined,
    riskBand: f.riskBand || undefined,
    band: f.band || undefined,
    sort: f.sort === 'risk' ? undefined : f.sort,
  };
}

export const hasNarrowing = (f: Filters) => Boolean(f.q.trim() || f.sourceType || f.riskBand || f.band);
