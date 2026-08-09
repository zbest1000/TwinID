/**
 * Footprint knowledge graph — "how you're moving across the internet."
 *
 * Turns the flat findings list into a three-tier node graph:
 *   YOU (identity)  →  your SIGNALS (email / phone / name / username / …)  →  the
 *   SOURCES where each signal surfaces (brokers, breaches, accounts, web pages).
 *
 * The assembler is a PURE function over already-fetched findings (each carries its
 * source + the matched-signal entities), so it's fully unit-testable and holds no DB
 * or transport concerns. Signal values are lightly masked — this is the user's OWN
 * data shown back to them, but masking keeps screenshots and shared views safe.
 */

export interface GraphNode {
  id: string;
  type: 'identity' | 'signal' | 'source';
  label: string;
  signalType?: string; // signal nodes: email | phone | name | username | employer | school | location
  sourceType?: string; // source nodes: broker | breach | search_engine | forum | blog | …
  risk?: number; // source nodes: highest finding risk at this source (0-100)
  count?: number; // source nodes: number of findings at this source
  url?: string | null; // source nodes: a reference/opt-out URL
}

export interface GraphEdge {
  from: string; // node id
  to: string; // node id
}

export interface FootprintGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: {
    signals: number;
    sources: number;
    findings: number;
    byType: Record<string, number>;
    topRiskSource: string | null;
  };
}

export interface FootprintFinding {
  id: string;
  sourceName: string | null;
  sourceType: string | null;
  sourceUrl: string;
  riskScore: number;
  ownershipStatus: string;
  entities: Array<{ entityType: string; entityValue: string }>;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** Light masking so a shared graph never spells out a full email/phone. */
function maskSignal(type: string, value: string): string {
  const v = value.trim();
  if (type === 'email') {
    const [local, domain] = v.split('@');
    if (local && domain) return `${local.slice(0, 2)}***@${domain}`;
    return v;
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
      });
      byType[stype] = (byType[stype] ?? 0) + 1;
    } else {
      existing.risk = Math.max(existing.risk ?? 0, f.riskScore);
      existing.count = (existing.count ?? 0) + 1;
    }

    const sigs = f.entities.filter((e) => e.entityValue?.trim());
    if (sigs.length === 0) {
      // No matched signal (rare) — still show the exposure, tied straight to YOU.
      addEdge(YOU, srcKey);
      continue;
    }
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
      byType,
      topRiskSource,
    },
  };
}
