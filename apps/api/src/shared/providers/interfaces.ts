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

export interface SearchProvider {
  search(query: string, opts?: { siteFilter?: string; limit?: number }): Promise<SearchResult[]>;
}

export interface ScreenshotResult {
  storageUrl: string; // where the captured image was stored (encrypted bucket)
  hash: string; // sha256 of the image bytes
  capturedAt: string; // ISO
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
