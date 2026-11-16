/**
 * Model-facing knowledge tool output compaction (port of the original
 * adapters/tool/knowledge-tool-output.js): the model must read materially less
 * than the retrieval layer keeps - no contextText + excerpt + content
 * duplication. NOTE: on top of this compaction, knowledge_auto_retrieve's
 * contextText is produced through the SPEC §11 limitRetrievalInjection()
 * (≤2000 tokens, top-N) - that guard is the hard bound; this module only
 * de-duplicates and clips.
 */

export const KNOWLEDGE_TOOL_MAX_SERIALIZED_CHARS = 8_000;
export const KNOWLEDGE_SEARCH_MAX_SOURCES = 5;
export const KNOWLEDGE_SEARCH_SNIPPET_CHARS = 500;
export const KNOWLEDGE_AUTO_MAX_SOURCES = 6;
export const KNOWLEDGE_AUTO_CONTEXT_CHARS = 5_000;
export const KNOWLEDGE_TREE_DEFAULT_LIMIT = 80;
export const KNOWLEDGE_TREE_MAX_LIMIT = 200;
const TITLE_CHARS = 180;
const PATH_CHARS = 260;
const CITATION_CHARS = 420;
const TAG_CHARS = 80;
const MAX_TAGS = 8;
const MAX_AUTHORS = 4;
const TRUNCATION_MARKER = '…[截断]';

interface TreeNodeLike {
  name: string;
  path: string;
  kind: 'file' | 'folder';
  extension?: string;
  sizeBytes?: number;
  updatedAt?: string;
  children?: TreeNodeLike[];
}

export function compactKnowledgeTreeToolOutput(
  nodes: TreeNodeLike[],
  offset = 0,
  limit = KNOWLEDGE_TREE_DEFAULT_LIMIT,
): Record<string, unknown> {
  const safeOffset = Math.max(0, Math.floor(offset));
  const safeLimit = Math.max(1, Math.min(KNOWLEDGE_TREE_MAX_LIMIT, Math.floor(limit)));
  const selected = nodes.slice(safeOffset, safeOffset + safeLimit).map((node) => ({
    name: clip(node.name, TITLE_CHARS),
    path: clip(node.path, PATH_CHARS),
    kind: node.kind,
    ...(node.extension ? { extension: node.extension } : {}),
    ...(node.sizeBytes !== undefined ? { sizeBytes: node.sizeBytes } : {}),
    ...(node.updatedAt ? { updatedAt: node.updatedAt } : {}),
    ...(node.kind === 'folder' ? { childCount: node.children?.length ?? 0 } : {}),
  }));
  const nextOffset = safeOffset + selected.length;
  const truncated = nextOffset < nodes.length;
  return {
    nodes: selected,
    total: nodes.length,
    offset: safeOffset,
    returned: selected.length,
    truncated,
    ...(truncated ? { nextOffset } : {}),
  };
}

interface SearchSourceLike {
  documentId: string;
  relativePath: string;
  title: string;
  category?: string;
  layer?: string;
  tags?: string[];
  keywords?: string[];
  score: number;
  rankReason?: string;
  snippet: string;
  content?: string;
  /** C3 引用规范 (2026-11-17): the search face enriches hits with the
   * quotable GB/T 7714 citation - the compacted tool output must carry it
   * through, or the model has nothing to cite (V6 visual check). */
  citation?: string;
  gbt7714Citation?: string;
}

export function compactKnowledgeSearchToolOutput(input: {
  query: string;
  layer: string;
  sources: SearchSourceLike[];
}): Record<string, unknown> {
  const seenSourceKeys = new Set<string>();
  const distinctSources = input.sources.filter((source) => {
    const key = source.relativePath || source.documentId;
    if (seenSourceKeys.has(key)) return false;
    seenSourceKeys.add(key);
    return true;
  });
  const sources = distinctSources.slice(0, KNOWLEDGE_SEARCH_MAX_SOURCES).map((source) => ({
    title: clip(source.title, TITLE_CHARS),
    relativePath: clip(source.relativePath, PATH_CHARS),
    ...(source.category ? { category: clip(source.category, TITLE_CHARS) } : {}),
    ...(source.layer ? { layer: source.layer } : {}),
    ...(source.tags?.length ? { tags: compactStrings(source.tags, MAX_TAGS, TAG_CHARS) } : {}),
    ...(source.keywords?.length ? { keywords: compactStrings(source.keywords, MAX_TAGS, TAG_CHARS) } : {}),
    ...(source.citation ? { citation: clip(source.citation, 240) } : {}),
    ...(source.gbt7714Citation ? { gbt7714Citation: clip(source.gbt7714Citation, 240) } : {}),
    score: Number(source.score.toFixed(3)),
    ...(source.rankReason ? { rankReason: clip(source.rankReason, 220) } : {}),
    snippet: clip(source.snippet, KNOWLEDGE_SEARCH_SNIPPET_CHARS),
  }));
  const output: Record<string, unknown> & { _meta: Record<string, unknown> } = {
    query: input.query,
    layer: input.layer,
    sources,
    _meta: {
      originalSourceCount: input.sources.length,
      returnedSourceCount: sources.length,
      serializedChars: 0,
      truncated: input.sources.length > sources.length ||
        input.sources.some((source) => source.snippet.length > KNOWLEDGE_SEARCH_SNIPPET_CHARS || Boolean(source.content)),
    },
  };
  output._meta.serializedChars = serializedChars(output);
  return output;
}

interface ContextSourceLike {
  path: string;
  title: string;
  relevanceScore: number;
  excerpt?: string;
  content?: string;
  citation?: string;
  gbt7714Citation?: string;
  layer?: string;
  tags: string[];
  authors: string[];
  publicationYear?: number;
  publicationName?: string;
  doi?: string;
}

export function compactKnowledgeAutoRetrieveToolOutput(result: {
  contextText: string;
  sources: ContextSourceLike[];
  consultedExternal: boolean;
  latencyMs: number;
  bibliography: string;
  citations: string[];
}): Record<string, unknown> {
  const sources = result.sources.slice(0, KNOWLEDGE_AUTO_MAX_SOURCES).map(compactContextSource);
  const citations = result.citations.slice(0, KNOWLEDGE_AUTO_MAX_SOURCES).map((citation) => clip(citation, CITATION_CHARS));
  const fixed = {
    sources,
    consultedExternal: result.consultedExternal,
    latencyMs: result.latencyMs,
    citations,
  };
  const fixedChars = serializedChars(fixed);
  const reservedForEnvelope = 420;
  const contextBudget = Math.max(800, Math.min(KNOWLEDGE_AUTO_CONTEXT_CHARS, KNOWLEDGE_TOOL_MAX_SERIALIZED_CHARS - fixedChars - reservedForEnvelope));
  const contextText = clip(result.contextText, contextBudget);
  const output: Record<string, unknown> & { _meta: Record<string, unknown>; contextText: string } = {
    contextText,
    ...fixed,
    _meta: {
      originalSourceCount: result.sources.length,
      returnedSourceCount: sources.length,
      originalContextChars: result.contextText.length,
      returnedContextChars: contextText.length,
      serializedChars: 0,
      truncated: result.sources.length > sources.length ||
        result.contextText.length > contextText.length ||
        result.sources.some((source) => Boolean(source.content) || (source.excerpt?.length ?? 0) > 0),
      ...(result.bibliography.length > 0 ? { bibliographyOmitted: true } : {}),
    },
  };
  let size = serializedChars(output);
  if (size > KNOWLEDGE_TOOL_MAX_SERIALIZED_CHARS) {
    const overflow = size - KNOWLEDGE_TOOL_MAX_SERIALIZED_CHARS;
    output.contextText = clip(output.contextText, Math.max(400, output.contextText.length - overflow - 64));
    output._meta.returnedContextChars = output.contextText.length;
    output._meta.truncated = true;
    size = serializedChars(output);
  }
  output._meta.serializedChars = size;
  return output;
}

function compactContextSource(source: ContextSourceLike): Record<string, unknown> {
  return {
    path: clip(source.path, PATH_CHARS),
    title: clip(source.title, TITLE_CHARS),
    relevanceScore: Number(source.relevanceScore.toFixed(3)),
    ...(source.citation ? { citation: clip(source.citation, CITATION_CHARS) } : {}),
    ...(source.gbt7714Citation ? { gbt7714Citation: clip(source.gbt7714Citation, CITATION_CHARS) } : {}),
    ...(source.layer ? { layer: source.layer } : {}),
    ...(source.tags.length ? { tags: compactStrings(source.tags, MAX_TAGS, TAG_CHARS) } : {}),
    ...(source.authors.length ? { authors: compactStrings(source.authors, MAX_AUTHORS, TAG_CHARS) } : {}),
    ...(source.publicationYear ? { publicationYear: source.publicationYear } : {}),
    ...(source.publicationName ? { publicationName: clip(source.publicationName, TITLE_CHARS) } : {}),
    ...(source.doi ? { doi: clip(source.doi, TITLE_CHARS) } : {}),
  };
}

function compactStrings(values: string[], limit: number, maxChars: number): string[] {
  return values.slice(0, limit).map((value) => clip(value, maxChars));
}

function clip(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= TRUNCATION_MARKER.length) return text.slice(0, maxChars);
  return `${text.slice(0, maxChars - TRUNCATION_MARKER.length)}${TRUNCATION_MARKER}`;
}

function serializedChars(value: unknown): number {
  try {
    return JSON.stringify(value).length;
  } catch {
    return 0;
  }
}
