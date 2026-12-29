/**
 * Provider interfaces (§4). Every external dependency sits behind one of these
 * so providers can be swapped without touching domain logic. MVP uses managed
 * providers; V1 may self-host (e.g., Playwright screenshots).
 *
 * GUARDRAILS baked into the contracts:
 *  - SearchProvider must never crawl social platforms directly.
 *  - ScreenshotProvider captures public pages only.
 *  - BreachProvider must NEVER return or store passwords.
 */

export interface SearchResult {
  url: string;
  title: string | null;
  snippet: string | null;
  sourceType: string; // search_engine | forum | blog
}

/**
 * Optional hint about what a query is for (property / business record searches).
 * Real providers ignore it; the offline mock uses it to return realistic records.
 */
export type SearchKind =
  | 'property'
  | 'property_owner'
  | 'tax_lien'
  | 'business'
  | 'business_agent'
  | 'business_officer'
  | 'business_address';

export interface SearchOptions {
  siteFilter?: string;
  limit?: number;
  kind?: SearchKind;
}

export interface SearchProvider {
  search(query: string, opts?: SearchOptions): Promise<SearchResult[]>;
}

export interface ScreenshotResult {
  storageUrl: string; // where the captured image was stored (encrypted bucket)
  hash: string; // sha256 of the image bytes
  capturedAt: string; // ISO
  /** false when nothing was captured (page unreachable / capture disabled). Absent = captured. */
  captured?: boolean;
  /** What the stored artefact actually is. */
  kind?: 'image' | 'html_snapshot' | 'none';
}

export interface ScreenshotProvider {
  capture(url: string): Promise<ScreenshotResult>;
}

export interface BreachRecord {
  breachName: string;
  dateAdded: string | null;
  dataClasses: string[]; // e.g. ["Email addresses", "Usernames"] — NEVER passwords
  email: string;
  // Domain of the actual breached site/service (e.g. "adobe.com"). The finding links
  // to the REAL source, not to HIBP — HIBP is the backend intelligence provider only.
  domain: string | null;
}

export interface BreachProvider {
  /** Look up breaches for an email. Must never return password material. */
  lookupEmail(email: string): Promise<BreachRecord[]>;
}

/**
 * Keyless HIBP breach CATALOGUE (brief §4). Turns a bare breach NAME into HIBP's full public
 * breach model — description, prevalence, per-breach data classes, and the sensitive/malware/
 * stealer-log flags. The catalogue endpoints (`/breach/{name}`, `/latestBreach`) require NO
 * API key, so this enrichment works in dev and prod without a paid subscription.
 * GUARDRAIL (§3): `dataClasses` are category LABELS, never values.
 */
export interface BreachCatalogEntry {
  name: string; // canonical, stable HIBP name (e.g. "Adobe")
  title: string; // display title (may change over time)
  domain: string | null; // the real breached site
  description: string; // plain text (HTML stripped) — safe for a side panel
  breachDate: string | null; // ISO date the breach occurred
  pwnCount: number; // accounts exposed
  dataClasses: string[]; // category labels only — NEVER password material
  isSensitive: boolean;
  isMalware: boolean;
  isStealerLog: boolean;
  isSpamList: boolean;
  logoPath: string | null;
}

export interface BreachCatalogProvider {
  /** Full breach model by canonical Name (keyless). null if the name is unknown. */
  getBreach(name: string): Promise<BreachCatalogEntry | null>;
  /** The most recently ADDED breach (keyless). null if unavailable. */
  latestBreach(): Promise<BreachCatalogEntry | null>;
}

/**
 * Public-paste exposure (HIBP `pasteAccount`). Reports the dump-site pastes (Pastebin, …) an
 * email has appeared in — the FACT of exposure + metadata, NEVER passwords (§3 guardrail).
 * Authenticated: needs a commercial HIBP key (the free test key 401s on this endpoint).
 */
export interface PasteRecord {
  source: string; // paste site: "Pastebin" | "Pastie" | "AdHocUrl" | …
  id: string; // paste id at the source
  title: string | null;
  date: string | null; // ISO timestamp the paste was posted, if known
  emailCount: number; // how many addresses were in the paste
  url: string | null; // resolved public URL when derivable (e.g. Pastebin)
}

export interface PasteProvider {
  /** Public pastes (dump sites) where this email appeared. Must never return passwords. */
  lookupEmail(email: string): Promise<PasteRecord[]>;
}

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  from?: string; // override sender (e.g. a TwinID agent address)
  cc?: string; // CC the client on agent-sent removal requests (opt-in)
  replyTo?: string; // route broker responses to TwinID's inbound webhook
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<{ id: string }>;
}

/**
 * Infrastructure-exposure OSINT (Shodan and similar). Indexes internet-connected
 * services/devices. For TwinID this is a STAFF/recon capability keyed on a domain or
 * org, not part of the consumer footprint scan (individuals rarely have a personal
 * domain signal). Behind an interface so Shodan can be swapped/extended.
 */
export interface ExposedService {
  ip: string;
  port: number;
  transport: string; // tcp | udp
  hostnames: string[];
  org: string | null;
  product: string | null; // detected service/product
  summary: string; // short, non-sensitive description
}

export interface InfrastructureProvider {
  /** Returns true when a real backend (e.g. a Shodan key) is configured. */
  readonly live: boolean;
  /** Find exposed services/devices referencing a domain or organization. */
  searchExposure(query: string, opts?: { limit?: number }): Promise<ExposedService[]>;
}

/**
 * Account-registration discovery (e.g. Holehe). Given the user's OWN email, reports the
 * online services where that address appears registered — the account-footprint half of
 * a privacy audit. GUARDRAILS: own-verified-email only (enforced by the caller), and the
 * provider only ever learns whether a registration EXISTS — never any password, session,
 * or private account content.
 */
export interface AccountHit {
  site: string; // registrable host, e.g. "twitter.com"
  category: string | null; // best-effort grouping: social | shopping | dev | finance | …
  url: string | null; // a public reference URL for the service (its homepage)
}

export interface AccountDiscoveryProvider {
  /** True when a real backend (e.g. the holehe CLI) is wired; false for the mock. */
  readonly live: boolean;
  /** List services where the user's own email appears registered. */
  discoverAccounts(email: string): Promise<AccountHit[]>;
}
