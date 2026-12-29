/**
 * Footprint map — pure data model + deterministic radial layout (no simulation).
 *
 *   centre:      You
 *   inner ring:  your details (signals), sensitive data exposed about you (attributes), and
 *                the people that listings tie to you (relatives, housemates)
 *   outer ring:  the places each one shows up, grouped in the sector of the detail they
 *                hang off. Overflow per group collapses into a "+N more" cluster node.
 *
 * Everything here is a function of (graph, findings, expanded groups), so the same data
 * always draws the same picture.
 */
import type { Finding, FootprintGraph, FootprintNode } from '../../../../lib/api';
import {
  SEVERITY_ORDER,
  severityForFinding,
  severityForRisk,
  type SeverityLevel,
} from '../../../../lib/severity';

export type MapNodeKind = 'you' | 'signal' | 'attribute' | 'person' | 'source' | 'cluster';

/** Inner-ring kinds: what a place can show about you. */
export const isInner = (k: MapNodeKind) => k === 'signal' || k === 'attribute' || k === 'person';

export interface MapNode {
  id: string;
  kind: MapNodeKind;
  /** Full label (masked value for signals, source name for sources). */
  label: string;
  /** Short word drawn inside inner-ring nodes ("Email", "Password"…). */
  short: string;
  severity: SeverityLevel;
  raw?: FootprintNode;
  /** source/cluster: inner ids it connects to (empty = straight from You). */
  parents: string[];
  /** inner: every source id it connects to. */
  children: string[];
  /** source: findings behind it, worst first (empty when /findings failed). */
  findings: Finding[];
  /** cluster: hidden source ids; group: the inner id the cluster belongs to. */
  members?: string[];
  group?: string;
}

export interface Model {
  nodes: Map<string, MapNode>;
  /** Inner-ring ids in drawing order. */
  inner: string[];
  /** Group key (inner id, or 'you' for direct sources) → its sources, most important first. */
  groups: Array<{ key: string; sources: string[] }>;
  /** People on the map (most-linked first) and how many more were left off it. */
  people: string[];
  hiddenPeople: number;
}

/** The map draws at most this many people; the rest stay in the count. */
export const MAX_PEOPLE = 8;

const YOU = 'you';

const SIGNAL_ORDER = ['email', 'phone', 'name', 'username', 'address', 'business', 'location', 'employer', 'school', 'dob'];
const SIGNAL_WORD: Record<string, string> = {
  email: 'Email',
  phone: 'Phone',
  name: 'Name',
  username: 'Username',
  // The masked street address of a property the user added (county / real-estate / business records).
  address: 'Property',
  business: 'Business',
  location: 'Location',
  employer: 'Employer',
  school: 'School',
  dob: 'Birth date',
};
const ATTR_WORD: Record<string, string> = {
  credential: 'Password',
  malware: 'Malware',
  ssn: 'Gov. ID',
  government_id: 'Gov. ID',
  property: 'Property',
  business: 'Business',
  payment: 'Payment',
  security_qa: 'Q&A',
  address: 'Address',
  dob: 'Birth date',
  location: 'Location',
  relative: 'Relative',
};
export const SOURCE_TYPE_LABEL: Record<string, string> = {
  broker: 'Data broker',
  breach: 'Data breach',
  search_engine: 'Search result',
  forum: 'Forum',
  blog: 'Blog',
  paste: 'Paste site',
  property_record: 'Property record',
  business_record: 'Business record',
  social: 'Social profile',
  web: 'Web page',
  account: 'Account',
};

export const signalWord = (t?: string) =>
  (t && SIGNAL_WORD[t]) || (t ? t.charAt(0).toUpperCase() + t.slice(1).replace(/_/g, ' ') : 'Detail');
export const sourceTypeLabel = (t?: string | null) =>
  (t && SOURCE_TYPE_LABEL[t]) || (t ? t.charAt(0).toUpperCase() + t.slice(1).replace(/_/g, ' ') : 'Source');

const rank = (s: SeverityLevel) => SEVERITY_ORDER.indexOf(s);

/** A government ID number in exposed data is the most serious kind (matches the dashboard's critical contributor). */
const CRITICAL_ATTRS = new Set(['ssn', 'government_id']);
function attributeSeverity(kind: string | undefined, severity: string | undefined): SeverityLevel {
  if (kind && CRITICAL_ATTRS.has(kind)) return 'critical';
  return severity === 'high' ? 'high' : 'medium';
}

/** Worst level; Resolved only when everything is resolved. */
export function worstSeverity(levels: SeverityLevel[]): SeverityLevel {
  const open = levels.filter((l) => l !== 'resolved');
  if (open.length === 0) return levels.length ? 'resolved' : 'low';
  return open.reduce((a, b) => (rank(b) < rank(a) ? b : a));
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** Same key the API uses for source nodes (footprint.ts). */
const sourceKeyFor = (f: Finding) => {
  const named = f.sourceName && !/\(provider\)$/i.test(f.sourceName) ? f.sourceName : null;
  return `src:${(named ?? hostOf(f.sourceUrl) ?? f.sourceName ?? 'Unknown source').toLowerCase()}`;
};

export function buildModel(graph: FootprintGraph, findings: Finding[] | null): Model {
  const nodes = new Map<string, MapNode>();
  const byKey = new Map<string, Finding[]>();
  for (const f of findings ?? []) {
    if (f.ownershipStatus === 'not_mine') continue;
    const k = sourceKeyFor(f);
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(f);
  }

  nodes.set(YOU, { id: YOU, kind: 'you', label: 'You', short: 'You', severity: 'low', parents: [], children: [], findings: [] });

  for (const n of graph.nodes) {
    if (n.type === 'source') {
      const fs = (byKey.get(n.id) ?? []).slice().sort((a, b) => b.riskScore - a.riskScore);
      const severity = fs.length ? worstSeverity(fs.map(severityForFinding)) : severityForRisk(n.risk ?? 0);
      nodes.set(n.id, { id: n.id, kind: 'source', label: n.label, short: n.label, severity, raw: n, parents: [], children: [], findings: fs });
    } else if (n.type === 'person') {
      const first = n.label.split(' ')[0] ?? n.label;
      nodes.set(n.id, {
        id: n.id,
        kind: 'person',
        label: n.label,
        short: first.length > 8 ? `${first.slice(0, 7)}…` : first,
        severity: 'low',
        raw: n,
        parents: [],
        children: [],
        findings: [],
      });
    } else if (n.type === 'signal' || n.type === 'attribute') {
      nodes.set(n.id, {
        id: n.id,
        kind: n.type,
        label: n.label,
        short: n.type === 'signal' ? signalWord(n.signalType) : (n.attrKind && ATTR_WORD[n.attrKind]) || 'Data',
        severity: n.type === 'attribute' ? attributeSeverity(n.attrKind, n.severity) : 'low',
        raw: n,
        parents: [],
        children: [],
        findings: [],
      });
    }
  }

  for (const e of graph.edges) {
    const a = nodes.get(e.from);
    const b = nodes.get(e.to);
    if (!a || !b || b.kind !== 'source') continue;
    if (isInner(a.kind)) {
      if (!a.children.includes(b.id)) a.children.push(b.id);
      if (!b.parents.includes(a.id)) b.parents.push(a.id);
    }
  }

  // Inner order: signals by type, then exposed data (worst first). Duplicated words get a number.
  const signals = [...nodes.values()]
    .filter((n) => n.kind === 'signal')
    .sort((a, b) => {
      const ia = SIGNAL_ORDER.indexOf(a.raw?.signalType ?? '');
      const ib = SIGNAL_ORDER.indexOf(b.raw?.signalType ?? '');
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.label.localeCompare(b.label);
    });
  const attrs = [...nodes.values()]
    .filter((n) => n.kind === 'attribute')
    .sort((a, b) => rank(a.severity) - rank(b.severity) || a.label.localeCompare(b.label));
  // People: the ones most places tie to you, possible relatives first on a tie. Only the
  // first few are drawn; the others are dropped from the map (their places stay, under your name).
  const allPeople = [...nodes.values()]
    .filter((n) => n.kind === 'person')
    .sort(
      (a, b) =>
        b.children.length - a.children.length ||
        Number(b.raw?.relation === 'possible_relative') - Number(a.raw?.relation === 'possible_relative') ||
        a.label.localeCompare(b.label),
    );
  const people = allPeople.slice(0, MAX_PEOPLE);
  for (const gone of allPeople.slice(MAX_PEOPLE)) {
    nodes.delete(gone.id);
    for (const src of gone.children) {
      const s = nodes.get(src);
      if (s) s.parents = s.parents.filter((id) => id !== gone.id);
    }
  }
  const inner = [...signals, ...attrs, ...people];
  const seen = new Map<string, number>();
  for (const n of [...signals, ...attrs]) {
    const c = (seen.get(n.short) ?? 0) + 1;
    seen.set(n.short, c);
    if (c > 1) n.short = `${n.short} ${c}`;
  }

  // Inner severity = worst place it shows up.
  for (const n of [...signals, ...people]) n.severity = worstSeverity(n.children.map((id) => nodes.get(id)!.severity));

  // Each source sits in exactly one sector: its only parent, or (when several) the parent
  // with the fewest sources so far — keeps sectors balanced, deterministically.
  const sourceSort = (a: MapNode, b: MapNode) =>
    rank(a.severity) - rank(b.severity) ||
    (b.raw?.count ?? 0) - (a.raw?.count ?? 0) ||
    a.label.localeCompare(b.label);
  const own = new Map<string, string[]>(inner.map((n) => [n.id, []]));
  own.set(YOU, []);
  const sources = [...nodes.values()].filter((n) => n.kind === 'source');
  const ordered = sources.slice().sort((a, b) => a.parents.length - b.parents.length || sourceSort(a, b));
  const innerIdx = new Map(inner.map((n, i) => [n.id, i]));
  for (const s of ordered) {
    if (s.parents.length === 0) {
      own.get(YOU)!.push(s.id);
      s.group = YOU;
      continue;
    }
    // A listing about another person belongs in that person's sector: the tie is the story.
    const viaPerson = s.parents.filter((id) => nodes.get(id)?.kind === 'person');
    const pick = (viaPerson.length ? viaPerson : s.parents)
      .slice()
      .sort((a, b) => own.get(a)!.length - own.get(b)!.length || innerIdx.get(a)! - innerIdx.get(b)!)[0]!;
    own.get(pick)!.push(s.id);
    s.group = pick;
  }

  const groups = [...inner.map((n) => n.id), YOU]
    .map((key) => ({
      key,
      sources: own.get(key)!.map((id) => nodes.get(id)!).sort(sourceSort).map((n) => n.id),
    }))
    .filter((g) => g.key !== YOU || g.sources.length > 0);

  return {
    nodes,
    inner: inner.map((n) => n.id),
    groups,
    people: people.map((n) => n.id),
    hiddenPeople: allPeople.length - people.length,
  };
}

// ── Layout ───────────────────────────────────────────────────────────────────────

export const R_INNER = 130;
export const R_OUTER = 250;
export const R_YOU = 30;
export const R_SIGNAL = 27;
const LABEL_GAP = 15;
const MAX_LABEL = 24;
const PER_GROUP_CAP = 10;
const TOTAL_CAP = 36;
const EXPANDED_TOTAL_CAP = 48;

export interface Placed {
  id: string;
  x: number;
  y: number;
  angle: number;
}

export interface LabelPos {
  x: number;
  y: number;
  anchor: 'start' | 'end';
  text: string;
  truncated: boolean;
  leader: string | null;
  /** Degrees; set when labels run along the radius (dense maps). */
  rotate?: number;
}

export interface MapEdge {
  id: string;
  from: string;
  to: string;
  d: string;
  /** false = the place also shows this detail, but sits in another detail's sector. */
  primary: boolean;
  /** true = the line from You to a person a listing ties to you. */
  tie?: boolean;
}

export interface Layout {
  placed: Map<string, Placed>;
  labels: Map<string, LabelPos>;
  edges: MapEdge[];
  /** Cluster nodes created by this layout (id → node). */
  clusters: Map<string, MapNode>;
  /** source id → the id drawn for it (itself, or its cluster). */
  visibleOf: Map<string, string>;
  /** Keyboard order: each detail, then the places it shows up. */
  order: string[];
  viewBox: { x: number; y: number; w: number; h: number };
  rInner: number;
  rOuter: number;
  /** Arc that brackets the people on the inner ring, with a path for its caption. */
  peopleArc: { d: string; caption: string; text: string } | null;
}

const round = (n: number) => Math.round(n * 10) / 10;
const pt = (r: number, a: number) => ({ x: round(r * Math.cos(a)), y: round(r * Math.sin(a)) });

export function truncate(s: string, max = MAX_LABEL) {
  return s.length > max ? { text: `${s.slice(0, max - 1).trimEnd()}…`, truncated: true } : { text: s, truncated: false };
}

export const clusterId = (group: string) => `more:${group}`;

/** How many of each group's sources get their own node; the rest collapse into "+N more". */
function capsFor(model: Model, expanded: Set<string>): Map<string, number> {
  const caps = new Map<string, number>();
  for (const g of model.groups) {
    const n = g.sources.length;
    caps.set(g.key, expanded.has(g.key) ? n : n > PER_GROUP_CAP ? PER_GROUP_CAP - 1 : n);
  }
  const slots = () =>
    model.groups.reduce((sum, g) => {
      const c = caps.get(g.key)!;
      return sum + c + (c < g.sources.length ? 1 : 0);
    }, 0);
  const budget = expanded.size ? EXPANDED_TOTAL_CAP : TOTAL_CAP;
  // Trim the biggest group first (never below 3 visible) until the map fits the budget.
  let guard = 500;
  while (slots() > budget && guard-- > 0) {
    const biggest = model.groups
      .filter((g) => caps.get(g.key)! > 3)
      .sort((a, b) => caps.get(b.key)! - caps.get(a.key)! || a.key.localeCompare(b.key))[0];
    if (!biggest) break;
    caps.set(biggest.key, caps.get(biggest.key)! - 1);
  }
  return caps;
}

export function computeLayout(model: Model, expanded: Set<string>): Layout {
  const placed = new Map<string, Placed>();
  const labels = new Map<string, LabelPos>();
  const clusters = new Map<string, MapNode>();
  const visibleOf = new Map<string, string>();
  const order: string[] = [];
  const caps = capsFor(model, expanded);

  // Visible outer ids per group.
  const visible = model.groups.map((g) => {
    const cap = caps.get(g.key)!;
    const shown = g.sources.slice(0, cap);
    const hidden = g.sources.slice(cap);
    for (const id of shown) visibleOf.set(id, id);
    const ids = [...shown];
    if (hidden.length) {
      const cid = clusterId(g.key);
      const members = hidden.map((id) => model.nodes.get(id)!);
      clusters.set(cid, {
        id: cid,
        kind: 'cluster',
        label: `+${hidden.length} more`,
        short: `+${hidden.length} more`,
        severity: worstSeverity(members.map((m) => m.severity)),
        parents: g.key === YOU ? [] : [g.key],
        children: [],
        findings: [],
        members: hidden,
        group: g.key,
      });
      for (const id of hidden) visibleOf.set(id, cid);
      ids.push(cid);
    }
    return { key: g.key, ids };
  });

  // Radii grow with the number of nodes so inner circles never touch and outer marks keep room.
  const innerCount = visible.filter((g) => g.key !== YOU).length;
  const outerCount = visible.reduce((s, g) => s + g.ids.length, 0);
  const rInner = Math.max(R_INNER, (innerCount * (2 * R_SIGNAL + 22)) / (2 * Math.PI) / 0.82);
  const rOuter = Math.max(R_OUTER, rInner + 130, (outerCount * 22) / (2 * Math.PI) / 0.8);

  // Angular allocation: one slot per outer node, a gap between sectors, and every sector at
  // least wide enough that neighbouring inner circles keep clear of each other.
  const GAP = 0.7;
  const minAngle = (2 * R_SIGNAL + 22) / rInner;
  let minSlots = 1;
  let step = 0;
  for (let i = 0; i < 20; i++) {
    const units = visible.reduce((s, g) => s + Math.max(g.ids.length, g.key === YOU ? 1 : minSlots) + GAP, 0);
    step = (2 * Math.PI) / Math.max(units, 1);
    const need = minAngle / step - GAP;
    if (need <= minSlots + 1e-6) break;
    minSlots = need;
  }
  let cursor = -Math.PI / 2 + (GAP * step) / 2;
  placed.set(YOU, { id: YOU, x: 0, y: 0, angle: 0 });

  for (const g of visible) {
    const slots = Math.max(g.ids.length, g.key === YOU ? 1 : minSlots);
    const mid = cursor + (slots * step) / 2;
    if (g.key !== YOU) {
      placed.set(g.key, { id: g.key, ...pt(rInner, mid), angle: mid });
      order.push(g.key);
    }
    const offset = (slots - g.ids.length) / 2;
    g.ids.forEach((id, i) => {
      const a = cursor + (offset + i + 0.5) * step;
      placed.set(id, { id, ...pt(rOuter, a), angle: a });
      order.push(id);
    });
    cursor += (slots + GAP) * step;
  }

  // Edges.
  const edges: MapEdge[] = [];
  const edgeSeen = new Set<string>();
  const curve = (from: string, to: string) => {
    const a = placed.get(from)!;
    const b = placed.get(to)!;
    const mx = Math.cos(a.angle) + Math.cos(b.angle);
    const my = Math.sin(a.angle) + Math.sin(b.angle);
    const midA = Math.abs(mx) + Math.abs(my) < 1e-6 ? a.angle + Math.PI / 2 : Math.atan2(my, mx);
    const c = pt(rOuter * 0.66, midA);
    return `M${a.x} ${a.y}Q${c.x} ${c.y} ${b.x} ${b.y}`;
  };
  const add = (from: string, to: string, d: string, primary = true) => {
    const id = `${from}>${to}`;
    if (edgeSeen.has(id)) return;
    edgeSeen.add(id);
    edges.push({ id, from, to, d, primary });
  };
  for (const id of model.inner) {
    const p = placed.get(id)!;
    add(YOU, id, `M0 0L${p.x} ${p.y}`);
    if (model.nodes.get(id)?.kind === 'person') edges[edges.length - 1]!.tie = true;
  }
  for (const id of model.inner) {
    for (const src of model.nodes.get(id)!.children) {
      const vis = visibleOf.get(src);
      const target = vis ? (model.nodes.get(vis) ?? clusters.get(vis)) : undefined;
      if (vis && target) add(id, vis, curve(id, vis), target.group === id);
    }
  }
  for (const g of visible) {
    if (g.key !== YOU) continue;
    for (const id of g.ids) {
      const p = placed.get(id)!;
      add(YOU, id, `M0 0L${p.x} ${p.y}`);
    }
  }

  // Outer labels. Nodes on the sides get horizontal labels (side from angle, relaxed
  // vertically so none overlap); nodes near the top/bottom, where neighbours sit side by
  // side, get labels along the radius. If anything still collides, every label goes radial,
  // which cannot overlap: rOuter guarantees each node at least a line-height of arc.
  const outer = visible.flatMap((g) => g.ids);
  const textW = (t: string) => t.length * 6.3 + 4;
  const radialLabel = (id: string): LabelPos => {
    const p = placed.get(id)!;
    const node = model.nodes.get(id) ?? clusters.get(id)!;
    const right = Math.cos(p.angle) >= -1e-6;
    const at = pt(rOuter + 15, p.angle);
    const deg = (p.angle * 180) / Math.PI;
    const { text, truncated } = truncate(node.label);
    return { x: at.x, y: at.y, anchor: right ? 'start' : 'end', text, truncated, leader: null, rotate: round(right ? deg : deg + 180) };
  };
  type Box = { x0: number; x1: number; y0: number; y1: number };
  const boxesOf = (id: string, l: LabelPos): Box[] => {
    if (l.rotate === undefined) {
      const w = textW(l.text);
      const x0 = l.anchor === 'start' ? l.x : l.x - w;
      return [{ x0, x1: x0 + w, y0: l.y - 7, y1: l.y + 7 }];
    }
    const p = placed.get(id)!;
    const out: Box[] = [];
    for (let d = 0; d <= textW(l.text); d += 6) {
      const c = pt(rOuter + 15 + d, p.angle);
      out.push({ x0: c.x - 4, x1: c.x + 4, y0: c.y - 4, y1: c.y + 4 });
    }
    return out;
  };
  const hit = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

  const sides: Record<'start' | 'end', Array<{ id: string; ny: number; y: number }>> = { start: [], end: [] };
  for (const id of outer) {
    const p = placed.get(id)!;
    if (Math.abs(Math.sin(p.angle)) > 0.8) {
      labels.set(id, radialLabel(id));
      continue;
    }
    const side = Math.cos(p.angle) >= -1e-6 ? 'start' : 'end';
    sides[side].push({ id, ny: p.y, y: p.y });
  }
  for (const side of ['start', 'end'] as const) {
    const items = sides[side].sort((a, b) => a.ny - b.ny);
    for (let iter = 0; iter < 80; iter++) {
      let moved = false;
      for (let i = 1; i < items.length; i++) {
        const overlap = items[i - 1]!.y + LABEL_GAP - items[i]!.y;
        if (overlap > 0.01) {
          items[i - 1]!.y -= overlap / 2;
          items[i]!.y += overlap / 2;
          moved = true;
        }
      }
      if (!moved) break;
    }
    for (const it of items) {
      const p = placed.get(it.id)!;
      const node = model.nodes.get(it.id) ?? clusters.get(it.id)!;
      const dir = side === 'start' ? 1 : -1;
      const shifted = Math.abs(it.y - p.y) > 3;
      const x = round(p.x + dir * (shifted ? 20 : 16));
      const { text, truncated } = truncate(node.label);
      labels.set(it.id, {
        x,
        y: round(it.y),
        anchor: side,
        text,
        truncated,
        leader: shifted ? `M${round(p.x + dir * 9)} ${p.y}L${round(x - dir * 3)} ${round(it.y)}` : null,
      });
    }
  }

  const collides = () => {
    const all = outer.map((id) => ({ id, bs: boxesOf(id, labels.get(id)!) }));
    for (let i = 0; i < all.length; i++) {
      for (let j = 0; j < all.length; j++) {
        if (i === j) continue;
        const q = placed.get(all[j]!.id)!;
        const nodeBox = { x0: q.x - 10, x1: q.x + 10, y0: q.y - 10, y1: q.y + 10 };
        if (all[i]!.bs.some((b) => hit(b, nodeBox))) return true;
        if (j > i && all[i]!.bs.some((a) => all[j]!.bs.some((b) => hit(a, b)))) return true;
      }
    }
    return false;
  };
  if (collides()) for (const id of outer) labels.set(id, radialLabel(id));

  // viewBox: every node and every (estimated) label box, plus a margin, so nothing clips.
  let minX = -rOuter - 12;
  let maxX = rOuter + 12;
  let minY = -rOuter - 12;
  let maxY = rOuter + 12;
  for (const [id, l] of labels) {
    for (const b of boxesOf(id, l)) {
      minX = Math.min(minX, b.x0 - 2);
      maxX = Math.max(maxX, b.x1 + 2);
      minY = Math.min(minY, b.y0 - 2);
      maxY = Math.max(maxY, b.y1 + 2);
    }
  }
  const M = 20;
  const viewBox = { x: Math.floor(minX - M), y: Math.floor(minY - M), w: Math.ceil(maxX - minX + 2 * M), h: Math.ceil(maxY - minY + 2 * M) };

  // Bracket the people with an arc just outside their nodes. The caption follows the arc and
  // always reads left to right, so on the lower half the path runs the other way.
  let peopleArc: Layout['peopleArc'] = null;
  if (model.people.length) {
    const angles = model.people.map((id) => placed.get(id)!.angle);
    const pad = (R_SIGNAL + 8) / rInner;
    const a0 = Math.min(...angles) - pad;
    const a1 = Math.max(...angles) + pad;
    const r = rInner + R_SIGNAL + 9;
    const s0 = pt(r, a0);
    const s1 = pt(r, a1);
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d = `M${s0.x} ${s0.y}A${r} ${r} 0 ${large} 1 ${s1.x} ${s1.y}`;
    const rc = r + 7;
    const c0 = pt(rc, a0);
    const c1 = pt(rc, a1);
    const lower = Math.sin((a0 + a1) / 2) > 0;
    const caption = lower
      ? `M${c1.x} ${c1.y}A${rc} ${rc} 0 ${large} 0 ${c0.x} ${c0.y}`
      : `M${c0.x} ${c0.y}A${rc} ${rc} 0 ${large} 1 ${c1.x} ${c1.y}`;
    const room = (a1 - a0) * rc;
    const text = room > 190 ? 'People listings tie to you' : room > 80 ? 'Tied to you' : '';
    peopleArc = { d, caption, text };
  }

  return { placed, labels, edges, clusters, visibleOf, order, viewBox, rInner, rOuter, peopleArc };
}

/** Ids lit (and edges lit) when `active` is hovered/focused/selected. */
export function pathFor(layout: Layout, model: Model, active: string | null) {
  if (!active || active === YOU) return null;
  const nodes = new Set<string>([YOU, active]);
  const edges = new Set<string>();
  const node = model.nodes.get(active) ?? layout.clusters.get(active);
  if (!node) return null;
  if (isInner(node.kind)) {
    edges.add(`${YOU}>${active}`);
    for (const e of layout.edges) {
      if (e.from === active) {
        nodes.add(e.to);
        edges.add(e.id);
      }
    }
  } else {
    for (const e of layout.edges) {
      if (e.to === active) {
        edges.add(e.id);
        nodes.add(e.from);
        if (e.from !== YOU) edges.add(`${YOU}>${e.from}`);
      }
    }
  }
  return { nodes, edges };
}
