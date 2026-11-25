import type { IdentitySnapshot } from '../../../../lib/api';

/** The list-shaped details on a profile; each maps to POST/DELETE /identities/:id/<key>. */
export type SignalKind =
  | 'aliases'
  | 'emails'
  | 'phones'
  | 'locations'
  | 'employers'
  | 'schools'
  | 'businesses'
  | 'properties';

export interface SignalFieldDef {
  name: string;
  label: string;
  /** `radio` renders a labelled one-of group (fieldset + legend) from `options`. */
  control?: 'text' | 'select' | 'checkbox' | 'radio';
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
  /** Pre-selected value for a radio group (what `build` falls back to when untouched). */
  defaultValue?: string;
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
  /** Whose details belong here, stated above the form ("Only add … you own"). */
  scope?: string;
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

/** US states + DC, for the two-letter state selects. */
export const US_STATES: Array<[string, string]> = [
  ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'], ['CA', 'California'],
  ['CO', 'Colorado'], ['CT', 'Connecticut'], ['DE', 'Delaware'], ['DC', 'District of Columbia'], ['FL', 'Florida'],
  ['GA', 'Georgia'], ['HI', 'Hawaii'], ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'],
  ['IA', 'Iowa'], ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'],
  ['MD', 'Maryland'], ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'], ['MS', 'Mississippi'],
  ['MO', 'Missouri'], ['MT', 'Montana'], ['NE', 'Nebraska'], ['NV', 'Nevada'], ['NH', 'New Hampshire'],
  ['NJ', 'New Jersey'], ['NM', 'New Mexico'], ['NY', 'New York'], ['NC', 'North Carolina'], ['ND', 'North Dakota'],
  ['OH', 'Ohio'], ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'],
  ['SC', 'South Carolina'], ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'], ['UT', 'Utah'],
  ['VT', 'Vermont'], ['VA', 'Virginia'], ['WA', 'Washington'], ['WV', 'West Virginia'], ['WI', 'Wisconsin'],
  ['WY', 'Wyoming'],
];
const STATE_OPTIONS = [{ value: '', label: 'Not set' }, ...US_STATES.map(([code, name]) => ({ value: code, label: `${code} · ${name}` }))];
const STATE_CODES = new Set(US_STATES.map(([c]) => c));

export const ENTITY_TYPE_LABEL: Record<string, string> = {
  llc: 'LLC',
  corporation: 'Corporation',
  sole_proprietorship: 'Sole proprietorship',
  partnership: 'Partnership',
  nonprofit: 'Nonprofit',
  other: 'Other entity',
};
export const BUSINESS_ROLE_LABEL: Record<string, string> = {
  owner: 'Owner',
  officer: 'Officer',
  registered_agent: 'Registered agent',
  other: 'Other role',
};
export const PROPERTY_RELATIONSHIP_LABEL: Record<string, string> = {
  own: 'I own it',
  rent: 'I rent it',
  previously_owned: 'I used to own it',
};
const RELATIONSHIP_BADGE: Record<string, string> = { own: 'Own', rent: 'Rent', previously_owned: 'Previously owned' };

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
  {
    key: 'businesses',
    label: 'Businesses',
    noun: 'business',
    why: 'State business filings and directories often name owners and officers, sometimes with a home address. We look for your businesses so you can see what they show.',
    scope: 'Only add businesses you own or run.',
    note: 'US state registrations only for now.',
    fields: [
      { name: 'legalName', label: 'Legal business name', placeholder: 'Rivera Analytics LLC', wide: true, autoComplete: 'off', maxLength: 200 },
      { name: 'dbaName', label: 'Trading name (DBA)', placeholder: 'Rivera Data', optional: true, wide: true, autoComplete: 'off', maxLength: 200 },
      { name: 'state', label: 'State registered', control: 'select', options: STATE_OPTIONS },
      {
        name: 'entityType',
        label: 'Type',
        control: 'select',
        options: [{ value: '', label: 'Not set' }, ...Object.entries(ENTITY_TYPE_LABEL).map(([value, label]) => ({ value, label }))],
      },
      {
        name: 'role',
        label: 'Your role',
        control: 'select',
        options: [{ value: '', label: 'Not set' }, ...Object.entries(BUSINESS_ROLE_LABEL).map(([value, label]) => ({ value, label }))],
      },
      {
        name: 'website',
        label: 'Website',
        type: 'url',
        inputMode: 'text',
        placeholder: 'https://example.com',
        optional: true,
        autoComplete: 'off',
        maxLength: 300,
      },
      {
        name: 'usesHomeAddress',
        label: 'Is your home address on the registration?',
        control: 'radio',
        options: [
          { value: 'yes', label: 'Yes' },
          { value: 'no', label: 'No' },
          { value: '', label: 'Not sure' },
        ],
      },
    ],
    items: (s) =>
      (s.businesses ?? []).map((b) => ({
        id: b.id,
        value: b.legalName,
        meta: [
          b.dbaName ? `DBA ${b.dbaName}` : '',
          b.state ?? '',
          b.entityType ? ENTITY_TYPE_LABEL[b.entityType] ?? b.entityType : '',
          b.role ? BUSINESS_ROLE_LABEL[b.role] ?? b.role : '',
          b.usesHomeAddress === true ? 'Home address on filing' : '',
        ].filter(Boolean),
      })),
    build: (v) => {
      const legalName = (v.legalName ?? '').trim();
      if (legalName.length < 2) return 'Enter the business’s legal name, as registered with the state.';
      const dbaName = (v.dbaName ?? '').trim();
      const state = (v.state ?? '').trim().toUpperCase();
      if (state && !STATE_CODES.has(state)) return 'Choose the state the business is registered in.';
      const website = (v.website ?? '').trim();
      if (website) {
        try {
          const u = new URL(website);
          if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('scheme');
        } catch {
          return 'Enter the full website address, starting with https://';
        }
      }
      const home = v.usesHomeAddress;
      return {
        legalName,
        ...(dbaName ? { dbaName } : {}),
        ...(state ? { state } : {}),
        ...(v.entityType ? { entityType: v.entityType } : {}),
        ...(v.role ? { role: v.role } : {}),
        ...(home === 'yes' ? { usesHomeAddress: true } : home === 'no' ? { usesHomeAddress: false } : {}),
        ...(website ? { website } : {}),
      };
    },
  },
  {
    key: 'properties',
    label: 'Properties',
    noun: 'property',
    why: 'County records and real-estate sites list owners by address. We look for your own addresses so you can see where they show up and which copies can be removed.',
    scope: 'Only add places you live in or own.',
    encrypted: true,
    note: 'US addresses only for now. County records are public and usually cannot be removed.',
    fields: [
      { name: 'addressLine1', label: 'Street address', placeholder: '412 Oak Hollow Dr', wide: true, autoComplete: 'off', maxLength: 200 },
      { name: 'city', label: 'City', placeholder: 'Austin', autoComplete: 'off', maxLength: 120 },
      { name: 'state', label: 'State', control: 'select', options: STATE_OPTIONS },
      { name: 'postalCode', label: 'ZIP', placeholder: '78704', optional: true, inputMode: 'numeric', autoComplete: 'off', maxLength: 10 },
      {
        name: 'relationship',
        label: 'Do you own or rent this place?',
        control: 'radio',
        defaultValue: 'own',
        options: Object.entries(PROPERTY_RELATIONSHIP_LABEL).map(([value, label]) => ({ value, label })),
      },
      { name: 'isPrimaryResidence', label: 'This is where I live now', control: 'checkbox' },
    ],
    items: (s) =>
      (s.properties ?? []).map((p) => ({
        id: p.id,
        value: [p.addressLine1, p.city, [p.state, p.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', '),
        meta: [RELATIONSHIP_BADGE[p.relationship] ?? p.relationship, p.isPrimaryResidence ? 'Primary residence' : ''].filter(Boolean),
      })),
    build: (v) => {
      const addressLine1 = (v.addressLine1 ?? '').trim();
      if (addressLine1.length < 3 || !/\d/.test(addressLine1) || !/[A-Za-z]/.test(addressLine1))
        return 'Enter the street address with its number, like 123 Main St.';
      const city = (v.city ?? '').trim();
      if (!city) return 'Enter the city.';
      const state = (v.state ?? '').trim().toUpperCase();
      if (state && !STATE_CODES.has(state)) return 'Choose the state.';
      const postalCode = (v.postalCode ?? '').trim();
      if (postalCode && !/^\d{5}(?:-\d{4})?$/.test(postalCode)) return 'Use a 5-digit ZIP, like 78704 (or ZIP+4).';
      const relationship = v.relationship || 'own';
      return {
        addressLine1,
        city,
        ...(state ? { state } : {}),
        ...(postalCode ? { postalCode } : {}),
        relationship,
        isPrimaryResidence: yes(v.isPrimaryResidence),
      };
    },
  },
];

export const KIND_BY_KEY = Object.fromEntries(SIGNAL_KINDS.map((k) => [k.key, k])) as Record<SignalKind, SignalKindDef>;

/** Minimum details before a scan can run (mirrors the API's ">= 3 signals"). */
export const MIN_DETAILS_TO_SCAN = 3;
