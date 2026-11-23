/**
 * Knowledge contracts (survivor slice of the retired C2 knowledge contracts,
 * 2026-11-24 #120): pyramid layer enum + the external-search/writing-style
 * context record. The knowledge-base store/index/retrieval contracts retired
 * with the knowledge base; citation contracts retired with
 * knowledge_citation_verify (rebuild home = #106 引文核验 against 法源).
 */

export const KNOWLEDGE_LAYERS = ['principle', 'architecture', 'standard', 'implementation', 'experience'] as const;
export type KnowledgeLayer = (typeof KNOWLEDGE_LAYERS)[number];

export function isKnowledgeLayer(value: unknown): value is KnowledgeLayer {
  return typeof value === 'string' && (KNOWLEDGE_LAYERS as readonly string[]).includes(value);
}

/** One retrieval source record (contracts KnowledgeContextRecord). */
export interface KnowledgeContextRecord {
  path: string;
  title: string;
  relevanceScore: number;
  excerpt: string;
  content?: string;
  citation: string;
  tags: string[];
  sourceKind: 'local' | 'web';
  gbt7714Citation?: string;
  authors: string[];
  publicationYear?: number;
  publicationName?: string;
  doi?: string;
  layer?: KnowledgeLayer;
}
