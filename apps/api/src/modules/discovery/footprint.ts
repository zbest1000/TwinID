/**
 * Footprint knowledge graph — "how you're moving across the internet, and what it reveals."
 *
 * Tiers:
 *   YOU (identity)  →  your SIGNALS (email / phone / name / username / …)  →  the SOURCES
 *   that expose them (brokers, breaches, accounts, web)  ← plus ATTRIBUTE nodes for the
 *   sensitive data those sources actually reveal about you (a leaked password, a physical
 *   address, a relative's name, a date of birth …).
 *
 * Attributes are the point of the graph: they turn "you appear on Spokeo" into "Spokeo
 * exposes your address and a relative." Breach exposure comes from the provider's
 * category labels (never the secret values — a leaked password is shown as the FACT of a
 * leak, never the password). People-search relatives are best-effort from listing text.
 *
 * Pure + fully unit-testable; no DB or transport concerns.
 */

export interface GraphNode {
  id: string;
  type: 'identity' | 'signal' | 'source' | 'attribute';
  label: string;
  signalType?: string; // signal nodes: email | phone | name | username | employer | location | school | address | business
  sourceType?: string; // source nodes
  attrKind?: string; // attribute nodes: credential | address | dob | ssn | government_id | payment | relative | property | business | …
  severity?: 'high' | 'medium'; // attribute nodes
  risk?: number; // source nodes
  count?: number; // source nodes; on signal nodes = # sources exposing this signal
  url?: string | null; // source nodes
  title?: string | null; // source nodes: what we found (the finding title)
  detail?: string | null; // source nodes: the finding snippet (data classes, prevalence, provenance)
}

export interface GraphEdge {
  from: string;
  to: string;
}

export interface FootprintGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: {
    signals: number;
    sources: number;
    findings: number;
    attributes: number;
    credentialLeaks: number; // sources that leaked a password/credential
    byType: Record<string, number>;
    topRiskSource: string | null;
  };
}

export interface FootprintFinding {
  id: string;
  sourceName: string | null;
  sourceType: string | null;
  sourceUrl: string;
  title?: string | null;
  snippet: string | null;
  riskScore: number;
  ownershipStatus: string;
  entities: Array<{ entityType: string; entityValue: string }>;
}

// Exposed-data categories worth surfacing as their own node, matched against a breach's
// "Exposed data: …" label list. Order matters only for readability.
const ATTR_RULES: Array<{ test: RegExp; label: string; kind: string; severity: 'high' | 'medium' }> = [
  { test: /passwords?/i, label: 'Password leaked', kind: 'credential', severity: 'high' },
  { test: /stealer.?log|\bmalware\b/i, label: 'Credentials stolen by malware', kind: 'malware', severity: 'high' },
  { test: /(social security|ssn)/i, label: 'SSN exposed', kind: 'ssn', severity: 'high' },
  {
    test: /passports?|government.?issued|driver[’']?s?\s+licen[cs]es?|national (?:id|identity)|tax (?:ids?|file|numbers?|records?)|taxation/i,
    label: 'Government ID exposed',
    kind: 'government_id',
    severity: 'high',
  },
  { test: /(credit ?cards?|payment|bank)/i, label: 'Payment info', kind: 'payment', severity: 'high' },
  { test: /security (questions?|answers?)/i, label: 'Security Q&A', kind: 'security_qa', severity: 'medium' },
  // Require the "physical" qualifier — a bare /addresses/ falsely matches "Email addresses"
  // and "IP addresses", which nearly every breach exposes (the HIBP data class is literally
  // "Physical addresses", so this still catches real ones).
  { test: /physical addresses?/i, label: 'Physical address', kind: 'address', severity: 'medium' },
  { test: /(dates? of birth|date of birth|\bdob\b|birth ?dates?)/i, label: 'Date of birth', kind: 'dob', severity: 'medium' },
  { test: /(ip addresses?|geo.?location|precise location)/i, label: 'Location / IP', kind: 'location', severity: 'medium' },
];

// Best-effort relative extraction from people-search listing text: find the "related to"
// clause, then pull every "Firstname Lastname" out of it.
const RELATIVE_CLAUSE = /(?:related to|relatives?|associated (?:persons?|with))[:\s]+([^.;|]+)/gi;
const PERSON_NAME = /[A-Z][a-z]+\s+[A-Z][a-z]+/g;

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function maskSignal(type: string, value: string): string {
  const v = value.trim();
  if (type === 'email') {
    const [local, domain] = v.split('@');
    if (!local || !domain) return v;
    if (local.length <= 2) return `***@${domain}`;
    if (local.length <= 5) return `${local.slice(0, 2)}***@${domain}`;
    // Reveal the first AND last two chars of the local part for recognition, middle hidden.
    return `${local.slice(0, 2)}***${local.slice(-2)}@${domain}`;
  }
  if (type === 'phone') {
    const digits = v.replace(/\D/g, '');
    return digits.length >= 4 ? `***-${digits.slice(-4)}` : v;
  }
  return v.length > 40 ? `${v.slice(0, 39)}…` : v;
}

const YOU = 'you';

export function assembleFootprintGraph(
  findings: FootprintFinding[],
  identityLabel = 'You',
): FootprintGraph {
  const nodes = new Map<string, GraphNode>();
  const edgeSet = new Set<string>();
  const edges: GraphEdge[] = [];
  const addEdge = (from: string, to: string) => {
    const key = `${from}>${to}`;
    if (from === to || edgeSet.has(key)) return;
    edgeSet.add(key);
    edges.push({ from, to });
  };

  nodes.set(YOU, { id: YOU, type: 'identity', label: identityLabel });

  const byType: Record<string, number> = {};
  const credentialSources = new Set<string>();
  const mine = findings.filter((f) => f.ownershipStatus !== 'not_mine');

  for (const f of mine) {
    const srcName = f.sourceName ?? hostOf(f.sourceUrl) ?? 'Unknown source';
    const srcKey = `src:${srcName.toLowerCase()}`;
    const stype = f.sourceType ?? 'web';
    const existing = nodes.get(srcKey);
    if (!existing) {
      nodes.set(srcKey, {
        id: srcKey,
        type: 'source',
        label: srcName,
        sourceType: stype,
        risk: f.riskScore,
        count: 1,
        url: f.sourceUrl,
        title: f.title ?? null,
        detail: f.snippet ?? null,
      });
      byType[stype] = (byType[stype] ?? 0) + 1;
    } else {
      existing.count = (existing.count ?? 0) + 1;
      // When a source has several findings, surface the worst one's detail.
      if (f.riskScore >= (existing.risk ?? 0)) {
        existing.risk = f.riskScore;
        existing.title = f.title ?? existing.title ?? null;
        existing.detail = f.snippet ?? existing.detail ?? null;
      }
    }

    // Signals that matched at this source.
    const sigs = f.entities.filter((e) => e.entityValue?.trim());
    if (sigs.length === 0) addEdge(YOU, srcKey);
    for (const e of sigs) {
      const sigKey = `sig:${e.entityType}:${e.entityValue.trim().toLowerCase()}`;
      if (!nodes.has(sigKey)) {
        nodes.set(sigKey, {
          id: sigKey,
          type: 'signal',
          signalType: e.entityType,
          label: maskSignal(e.entityType, e.entityValue),
        });
        addEdge(YOU, sigKey);
      }
      addEdge(sigKey, srcKey);
    }

    // Attributes this source reveals about you.
    const attrs: Array<{ label: string; kind: string; severity: 'high' | 'medium' }> = [];
    // Property / business records: what the record itself reveals. Only the user's own
    // matched signals are used — never other people named on the record.
    const kinds = new Set(f.entities.map((e) => e.entityType));
    if (stype === 'property_record' && kinds.has('address')) {
      attrs.push(
        kinds.has('name')
          ? { label: 'Property ownership record', kind: 'property', severity: 'medium' }
          : { label: 'Home address listed', kind: 'address', severity: 'medium' },
      );
    }
    if (stype === 'business_record') {
      if (kinds.has('address')) attrs.push({ label: 'Home address on a business record', kind: 'address', severity: 'high' });
      if (kinds.has('name')) attrs.push({ label: 'Named as a business owner or officer', kind: 'business', severity: 'medium' });
    }
    if (f.snippet) {
      if (stype === 'breach') {
        for (const rule of ATTR_RULES) if (rule.test.test(f.snippet)) attrs.push(rule);
      }
      if (stype === 'broker' || stype === 'search_engine' || stype === 'forum' || stype === 'blog') {
        const seen = new Set<string>();
        RELATIVE_CLAUSE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = RELATIVE_CLAUSE.exec(f.snippet)) && seen.size < 4) {
          for (const name of m[1]!.match(PERSON_NAME) ?? []) {
            if (seen.size >= 4) break;
            const key = name.toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              attrs.push({ label: `Relative: ${name}`, kind: 'relative', severity: 'medium' });
            }
          }
        }
      }
    }
    for (const a of attrs) {
      const attrKey = `attr:${a.kind}:${a.label.toLowerCase()}`;
      if (!nodes.has(attrKey)) {
        nodes.set(attrKey, { id: attrKey, type: 'attribute', label: a.label, attrKind: a.kind, severity: a.severity });
        addEdge(YOU, attrKey);
      }
      addEdge(attrKey, srcKey);
      if (a.kind === 'credential') credentialSources.add(srcKey);
    }
  }

  const sourceNodes = [...nodes.values()].filter((n) => n.type === 'source');
  const topRiskSource =
    sourceNodes.slice().sort((a, b) => (b.risk ?? 0) - (a.risk ?? 0))[0]?.label ?? null;

  return {
    nodes: [...nodes.values()],
    edges,
    stats: {
      signals: [...nodes.values()].filter((n) => n.type === 'signal').length,
      sources: sourceNodes.length,
      findings: mine.length,
      attributes: [...nodes.values()].filter((n) => n.type === 'attribute').length,
      credentialLeaks: credentialSources.size,
      byType,
      topRiskSource,
    },
  };
}
