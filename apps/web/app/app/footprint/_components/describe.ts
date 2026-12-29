import { SEVERITY } from '../../../../lib/severity';
import { PERSON_WORD } from './guidance';
import { signalWord, sourceTypeLabel, type Layout, type MapNode, type Model } from './model';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a node "exposes", in words: "your email and name". */
export function exposesWords(model: Model, node: MapNode): string {
  const words = node.parents.map((id) => {
    const p = model.nodes.get(id)!;
    if (p.kind === 'person') return `a link between you and ${p.label}`;
    return p.kind === 'signal' ? `your ${signalWord(p.raw?.signalType).toLowerCase()}` : p.label.toLowerCase();
  });
  const uniq = [...new Set(words)];
  if (uniq.length === 0) return 'details about you';
  if (uniq.length === 1) return uniq[0]!;
  return `${uniq.slice(0, -1).join(', ')} and ${uniq[uniq.length - 1]}`;
}

/** One sentence used for the node's aria-label and the live caption under the map. */
export function describeNode(model: Model, layout: Layout, id: string): string {
  const node = model.nodes.get(id) ?? layout.clusters.get(id);
  if (!node) return '';
  const risk = `${SEVERITY[node.severity].label} risk`;
  switch (node.kind) {
    case 'signal':
      return `Your ${signalWord(node.raw?.signalType).toLowerCase()} ${node.label}: shows up in ${plural(node.children.length, 'place')}. Worst is ${risk.toLowerCase()}.`;
    case 'attribute':
      return `Exposed: ${node.label}, ${risk.toLowerCase()}. Revealed by ${plural(node.children.length, 'source')}.`;
    case 'person':
      return `${node.label}, ${(PERSON_WORD[node.raw?.relation ?? ''] ?? 'Linked person').toLowerCase()}: ${plural(node.children.length, 'place')} tie this person to you. Worst is ${risk.toLowerCase()}.`;
    case 'cluster': {
      const group = node.group ? model.nodes.get(node.group) : undefined;
      const what = group
        ? group.kind === 'signal'
          ? `your ${signalWord(group.raw?.signalType).toLowerCase()}`
          : group.kind === 'person'
            ? `a link between you and ${group.label}`
            : group.label.toLowerCase()
        : 'you';
      return `${node.label} places that show ${what}. Worst is ${risk.toLowerCase()}. Select to see them all.`;
    }
    case 'source': {
      const n = node.findings.length || node.raw?.count || 0;
      return `${node.label}, ${sourceTypeLabel(node.raw?.sourceType).toLowerCase()}, ${risk.toLowerCase()}. Shows ${exposesWords(model, node)}. ${plural(n, 'finding')}.`;
    }
    default:
      return 'You';
  }
}
