import type { IdentitySnapshot } from '../../../../lib/api';

/** The six list-shaped details on a profile; each maps to POST/DELETE /identities/:id/<key>. */
export type SignalKind = 'aliases' | 'emails' | 'phones' | 'locations' | 'employers' | 'schools';

export interface SignalFieldDef {
  name: string;
  label: string;
  control?: 'text' | 'select' | 'checkbox';
  type?: string;
  placeholder?: string;
  options?: Array<{ value: string; label: string }>;
  optional?: boolean;
  maxLength?: number;
  inputMode?: 'text' | 'email' | 'tel' | 'numeric';
  autoComplete?: string;
  hint?: string;
  /** Extra width on the add form. */
  wide?: boolean;
}

export interface SignalItem {
  id: string;
  value: string;
  meta: string[];
}

export interface SignalKindDef {
  key: SignalKind;
  /** Tab label. */
  label: string;
  /** Singular noun for buttons and dialogs ("Add email"). */
  noun: string;
  /** One line: why this detail helps matching. */
  why: string;
  /** Shown with a lock glyph when the value is stored encrypted. */
  encrypted?: boolean;
  /** A limitation stated at the field. */
  note?: string;
  fields: SignalFieldDef[];
  items: (s: IdentitySnapshot) => SignalItem[];
  /** Turns form values into the request body. Returns an error string for invalid input. */
  build: (v: Record<string, string>) => Record<string, unknown> | string;
}

const ALIAS_LABEL: Record<string, string> = {
  username: 'Username',
  handle: 'Handle',
  nickname: 'Other name',
  previous_name: 'Previous name',
};

/** Accepts 10-digit US numbers, with or without +1 / punctuation. Returns E.164 or null. */
export function normalizeUsPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

export function formatUsPhone(e164: string): string {
  const d = e164.replace(/\D/g, '');
  const n = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  if (n.length !== 10) return e164;
  return `+1 ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`;
}

const yes = (v: string | undefined) => v === 'true';

export const SIGNAL_KINDS: SignalKindDef[] = [
  {
    key: 'aliases',
    label: 'Other names',
    noun: 'name',
    why: 'Usernames, handles and names you have used. They find profiles and posts your legal name would miss.',
    fields: [
      {
        name: 'aliasType',
        label: 'Kind',
        control: 'select',
        options: [
          { value: 'username', label: 'Username' },
          { value: 'handle', label: 'Handle' },
          { value: 'nickname', label: 'Other name' },
          { value: 'previous_name', label: 'Previous name' },
        ],
      },
      { name: 'value', label: 'Name or username', placeholder: 'd_rivera', wide: true, autoComplete: 'off' },
    ],
    items: (s) =>
      s.aliases.map((a) => ({ id: a.id, value: a.value, meta: [ALIAS_LABEL[a.aliasType] ?? a.aliasType] })),
    build: (v) => {
      const value = (v.value ?? '').trim();
      if (!value) return 'Enter a name or username.';
      return { aliasType: v.aliasType || 'username', value };
    },
  },
  {
    key: 'emails',
    label: 'Emails',
    noun: 'email',
    why: 'Current and old addresses. We check each one against known data breaches and search for pages that show it.',
    fields: [
      {
        name: 'email',
        label: 'Email address',
        type: 'email',
        inputMode: 'email',
        placeholder: 'name@example.com',
        autoComplete: 'off',
        wide: true,
      },
      { name: 'historical', label: 'I no longer use this address', control: 'checkbox' },
    ],
    items: (s) =>
      s.emails.map((e) => ({
        id: e.id,
        value: e.email,
        meta: [e.isPrimary ? 'Primary' : '', e.historical ? 'Old address' : ''].filter(Boolean),
      })),
    build: (v) => {
      const email = (v.email ?? '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a full email address, like name@example.com.';
      return { email, historical: yes(v.historical) };
    },
  },
  {
    key: 'phones',
    label: 'Phones',
    noun: 'phone',
    why: 'Finds people-search listings that show your number.',
    encrypted: true,
    note: 'Only US numbers (+1) can be matched right now.',
    fields: [
      {
        name: 'phoneNumber',
        label: 'US phone number',
        type: 'tel',
        inputMode: 'tel',
        placeholder: '+1 512 555 0123',
        autoComplete: 'off',
        wide: true,
      },
    ],
    items: (s) =>
      s.phones.map((p) => ({ id: p.id, value: formatUsPhone(p.phoneNumber), meta: [p.countryCode === 'US' ? 'US' : p.countryCode] })),
    build: (v) => {
      const phone = normalizeUsPhone(v.phoneNumber ?? '');
      if (!phone) return 'Enter a 10-digit US number. Numbers outside the US can’t be matched yet.';
      return { phoneNumber: phone, countryCode: 'US' };
    },
  },
  {
    key: 'locations',
    label: 'Places',
    noun: 'place',
    why: 'US cities you have lived in. They tell you apart from people who share your name.',
    note: 'US cities only for now.',
    fields: [
      { name: 'city', label: 'City', placeholder: 'Austin', wide: true, autoComplete: 'off' },
      { name: 'state', label: 'State', placeholder: 'TX', maxLength: 2, optional: true, autoComplete: 'off' },
      { name: 'current', label: 'I live here now', control: 'checkbox' },
    ],
    items: (s) =>
      s.locations.map((l) => ({
        id: l.id,
        value: [l.city, l.state].filter(Boolean).join(', '),
        meta: l.current ? ['Current'] : [],
      })),
    build: (v) => {
      const city = (v.city ?? '').trim();
      if (!city) return 'Enter a city.';
      const state = (v.state ?? '').trim().toUpperCase();
      if (state && !/^[A-Z]{2}$/.test(state)) return 'Use the two-letter state code, like TX.';
      return { city, ...(state ? { state } : {}), current: yes(v.current) };
    },
  },
  {
    key: 'employers',
    label: 'Work',
    noun: 'employer',
    why: 'Employers and job titles. They confirm professional profiles and staff pages are really you.',
    fields: [
      { name: 'employerName', label: 'Employer', placeholder: 'Northwind Labs', wide: true, autoComplete: 'off' },
      { name: 'title', label: 'Job title', placeholder: 'Staff Engineer', optional: true, autoComplete: 'off' },
      { name: 'current', label: 'I work here now', control: 'checkbox' },
    ],
    items: (s) =>
      s.employers.map((e) => ({
        id: e.id,
        value: e.employerName,
        meta: [e.title ?? '', e.current ? 'Current' : ''].filter(Boolean),
      })),
    build: (v) => {
      const employerName = (v.employerName ?? '').trim();
      if (!employerName) return 'Enter an employer.';
      const title = (v.title ?? '').trim();
      return { employerName, ...(title ? { title } : {}), current: yes(v.current) };
    },
  },
  {
    key: 'schools',
    label: 'Schools',
    noun: 'school',
    why: 'Schools you attended. Alumni lists and old profiles often name them.',
    fields: [
      { name: 'schoolName', label: 'School', placeholder: 'University of Texas', wide: true, autoComplete: 'off' },
      { name: 'degree', label: 'Degree', placeholder: 'BSc', optional: true, autoComplete: 'off' },
    ],
    items: (s) =>
      s.schools.map((sc) => ({ id: sc.id, value: sc.schoolName, meta: sc.degree ? [sc.degree] : [] })),
    build: (v) => {
      const schoolName = (v.schoolName ?? '').trim();
      if (!schoolName) return 'Enter a school.';
      const degree = (v.degree ?? '').trim();
      return { schoolName, ...(degree ? { degree } : {}) };
    },
  },
];

export const KIND_BY_KEY = Object.fromEntries(SIGNAL_KINDS.map((k) => [k.key, k])) as Record<SignalKind, SignalKindDef>;

/** Minimum details before a scan can run (mirrors the API's ">= 3 signals"). */
export const MIN_DETAILS_TO_SCAN = 3;
