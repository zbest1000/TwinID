/**
 * Turn a TwinID JSON file into a POST /identities/import body. Accepts:
 *   - the account export, v2 ({ exportVersion: 2, sections: { identity: <snapshot> } }),
 *   - the legacy v1 export ({ format: 'twinid.account.v1', identity: <snapshot> }),
 *   - an identity snapshot (GET /identities/me shape: { identity, emails: [{email}], … }),
 *   - a raw import body (emails: string[], …) — returned as is.
 * Server-assigned fields (ids, timestamps) are dropped; nulls become "not provided".
 * Shared by the API (which accepts an export file posted directly) and the web
 * Import button, so both read an export the same way.
 */

export interface IdentityImportPayload {
  legalFirstName?: string;
  legalLastName?: string;
  preferredName?: string;
  emails?: string[];
  usernames?: string[];
  phones?: string[];
  cities?: Array<{ city: string; state?: string }>;
  employers?: Array<{ employerName: string; title?: string }>;
  schools?: Array<{ schoolName: string; degree?: string }>;
  businesses?: Array<Record<string, unknown> & { legalName: string }>;
  properties?: Array<Record<string, unknown> & { addressLine1: string; city: string; relationship: string }>;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** Keeps only the listed keys that have a value. */
function clean(o: Obj, keys: string[]): Obj {
  const out: Obj = {};
  for (const k of keys) if (o[k] !== null && o[k] !== undefined && o[k] !== '') out[k] = o[k];
  return out;
}

/** True for a TwinID account export file (any version). */
export function isAccountExport(json: unknown): boolean {
  if (!isObj(json)) return false;
  return (
    (typeof json.exportVersion === 'number' && isObj(json.sections)) ||
    (typeof json.format === 'string' && json.format.startsWith('twinid.account'))
  );
}

/** The identity snapshot inside an export file / wrapper, or the object itself. */
function snapshotRoot(json: Obj): Obj {
  if (isObj(json.sections) && isObj(json.sections.identity)) return json.sections.identity;
  if (isObj(json.identity) && 'emails' in json.identity) return json.identity;
  return json;
}

export function importPayloadFromFile(json: unknown): IdentityImportPayload {
  if (!isObj(json)) return {};
  // An export whose identity section is empty (no profile yet) imports nothing.
  if (isAccountExport(json)) {
    const ident = isObj(json.sections) ? json.sections.identity : json.identity;
    if (!isObj(ident)) return {};
  }
  const root = snapshotRoot(json);
  const looksLikeSnapshot =
    arr<unknown>(root.emails).some((e) => isObj(e)) || isObj(root.identity) || isAccountExport(json);
  if (!looksLikeSnapshot) return root as IdentityImportPayload;

  const ident = isObj(root.identity) ? root.identity : {};
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  return {
    legalFirstName: str(ident.legalFirstName),
    legalLastName: str(ident.legalLastName),
    preferredName: str(ident.preferredName),
    emails: arr<Obj>(root.emails).map((e) => e.email).filter((e): e is string => typeof e === 'string' && !!e),
    usernames: arr<Obj>(root.aliases)
      .filter((a) => a.aliasType === 'username' || a.aliasType === 'handle')
      .map((a) => a.value)
      .filter((v): v is string => typeof v === 'string' && !!v),
    phones: arr<Obj>(root.phones).map((p) => p.phoneNumber).filter((p): p is string => typeof p === 'string' && !!p),
    cities: arr<Obj>(root.locations)
      .filter((l) => typeof l.city === 'string' && l.city)
      .map((l) => ({ city: String(l.city), ...(typeof l.state === 'string' && l.state ? { state: l.state } : {}) })),
    employers: arr<Obj>(root.employers)
      .filter((e) => typeof e.employerName === 'string' && e.employerName)
      .map((e) => ({ employerName: String(e.employerName), ...(typeof e.title === 'string' && e.title ? { title: e.title } : {}) })),
    schools: arr<Obj>(root.schools)
      .filter((s) => typeof s.schoolName === 'string' && s.schoolName)
      .map((s) => ({ schoolName: String(s.schoolName), ...(typeof s.degree === 'string' && s.degree ? { degree: s.degree } : {}) })),
    businesses: arr<Obj>(root.businesses)
      .filter((b) => typeof b.legalName === 'string' && b.legalName)
      .map((b) => clean(b, ['legalName', 'dbaName', 'state', 'entityType', 'role', 'usesHomeAddress', 'website']) as { legalName: string }),
    properties: arr<Obj>(root.properties)
      .filter((x) => typeof x.addressLine1 === 'string' && x.addressLine1 && x.city && x.relationship)
      .map(
        (x) =>
          clean(x, ['addressLine1', 'city', 'state', 'postalCode', 'relationship', 'isPrimaryResidence']) as {
            addressLine1: string;
            city: string;
            relationship: string;
          },
      ),
  };
}
