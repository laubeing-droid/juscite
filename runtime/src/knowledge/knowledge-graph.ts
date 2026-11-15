/**
 * Knowledge Graph - document relation edges (port of the original
 * knowledge-graph.js, sync-facing subset). Pure data transformations over the
 * edge index; buildEdgeIndex infers layer-adjacency + same-layer keyword edges.
 */
import type { KnowledgeDocument, KnowledgeLayer } from './contracts.js';

export interface KnowledgeEdge {
  id: string;
  sourceId: string;
  targetId: string;
  relation: 'governs' | 'defines' | 'constrains' | 'implements' | 'validates' | 'feedback' | 'cross_ref';
  label?: string;
  weight: number;
}

const LAYER_SEQUENCE: KnowledgeLayer[] = ['principle', 'architecture', 'standard', 'implementation', 'experience'];

function inferDownstreamRelation(sourceLayer: KnowledgeLayer): KnowledgeEdge['relation'] {
  switch (sourceLayer) {
    case 'principle': return 'governs';
    case 'architecture': return 'constrains';
    case 'standard': return 'implements';
    case 'implementation': return 'validates';
    default: return 'cross_ref';
  }
}

/** Build edge index from document list using heuristic rules (layer bucketing
 * avoids O(n²) on all documents). */
export function buildEdgeIndex(documents: KnowledgeDocument[]): KnowledgeEdge[] {
  const edges: KnowledgeEdge[] = [];
  const seen = new Set<string>();
  let edgeCounter = 0;
  const byLayer = new Map<KnowledgeLayer, KnowledgeDocument[]>();
  for (const doc of documents) {
    if (!doc.layer) continue;
    const bucket = byLayer.get(doc.layer);
    if (bucket) bucket.push(doc);
    else byLayer.set(doc.layer, [doc]);
  }
  for (let idx = 0; idx < LAYER_SEQUENCE.length; idx++) {
    const currentLayer = LAYER_SEQUENCE[idx]!;
    const currentDocs = byLayer.get(currentLayer);
    if (!currentDocs) continue;
    if (idx < LAYER_SEQUENCE.length - 1) {
      const nextLayer = LAYER_SEQUENCE[idx + 1]!;
      const nextDocs = byLayer.get(nextLayer);
      if (nextDocs) {
        for (const doc of currentDocs) {
          for (const other of nextDocs) {
            const edgeKey = `${doc.id}->${other.id}`;
            if (seen.has(edgeKey)) continue;
            seen.add(edgeKey);
            edgeCounter++;
            edges.push({
              id: `edge_${edgeCounter}`,
              sourceId: doc.id,
              targetId: other.id,
              relation: inferDownstreamRelation(currentLayer),
              weight: 0.6,
            });
          }
        }
      }
    }
    if (currentDocs.length > 1) {
      for (let i = 0; i < currentDocs.length; i++) {
        const doc = currentDocs[i]!;
        const docKeywords = new Set(doc.keywords ?? []);
        for (let j = i + 1; j < currentDocs.length; j++) {
          const other = currentDocs[j]!;
          const otherKeywords = new Set(other.keywords ?? []);
          const overlap = [...docKeywords].filter((k) => otherKeywords.has(k)).length;
          if (overlap >= 3) {
            const edgeKey = `${doc.id}->${other.id}`;
            if (seen.has(edgeKey)) continue;
            seen.add(edgeKey);
            edgeCounter++;
            edges.push({
              id: `edge_${edgeCounter}`,
              sourceId: doc.id,
              targetId: other.id,
              relation: 'cross_ref',
              weight: Math.min(1, overlap / 10),
            });
          }
        }
      }
    }
  }
  return edges;
}
