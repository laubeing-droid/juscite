/**
 * C2 knowledge contracts (types + hand validation; shapes mirror the original
 * juscite-Kun版 dist/contracts/knowledge.js + contracts/knowledge-retrieval.js
 * field by field - audit .tmp-bughunt/audit/named-caliber-2.md §1 验收底册).
 * This runtime has no zod dependency of its own, so validation is explicit.
 */

export const KNOWLEDGE_LAYERS = ['principle', 'architecture', 'standard', 'implementation', 'experience'] as const;
export type KnowledgeLayer = (typeof KNOWLEDGE_LAYERS)[number];

export function isKnowledgeLayer(value: unknown): value is KnowledgeLayer {
  return typeof value === 'string' && (KNOWLEDGE_LAYERS as readonly string[]).includes(value);
}

/** Large local libraries are common; this is a local indexing limit and does
 * not affect the bounded amount of evidence sent to the model. */
export const KNOWLEDGE_SYNC_MAX_FILES = 50_000;

export interface KnowledgeDocument {
  id: string;
  title: string;
  path: string;
  sourceRoot: string;
  relativePath: string;
  category?: string;
  tags?: string[];
  keywords?: string[];
  extension: string;
  sizeBytes: number;
  updatedAt: string;
  layer?: KnowledgeLayer;
}

export interface KnowledgeChunk {
  id: string;
  documentId: string;
  title: string;
  path: string;
  relativePath: string;
  category?: string;
  tags?: string[];
  keywords?: string[];
  content: string;
  layer?: KnowledgeLayer;
}

export interface KnowledgeSearchHit {
  documentId: string;
  chunkId: string;
  title: string;
  path: string;
  relativePath: string;
  category?: string;
  tags?: string[];
  keywords?: string[];
  score: number;
  rankReason?: string;
  snippet: string;
  content?: string;
  layer?: KnowledgeLayer;
}

export interface KnowledgeSyncRequest {
  roots?: string[];
  maxFiles?: number;
}

export interface KnowledgeSyncResult {
  syncedAt: string;
  roots: string[];
  documentCount: number;
  chunkCount: number;
  skippedCount: number;
  candidateFileCount: number;
  attemptedFileCount: number;
  failedFileCount: number;
  truncatedFileCount: number;
  truncated: boolean;
}

export interface KnowledgeDiagnostics {
  enabled: boolean;
  rootDir: string;
  sourceRoots: string[];
  documentCount: number;
  chunkCount: number;
  candidateFileCount: number;
  attemptedFileCount: number;
  failedFileCount: number;
  truncatedFileCount: number;
  truncated: boolean;
  syncedAt?: string;
  lastSelectedIds: string[];
}

export interface KnowledgeTreeNode {
  name: string;
  path: string;
  kind: 'file' | 'folder';
  extension?: string;
  sizeBytes?: number;
  updatedAt?: string;
  children?: KnowledgeTreeNode[];
}

export interface KnowledgeMoveRequest {
  sourcePath: string;
  destPath: string;
}

export interface KnowledgeCreateFolderRequest {
  path: string;
}

export interface KnowledgeFileContent {
  path: string;
  content: string;
  encoding: 'utf8' | 'base64';
}

export interface KnowledgeClassifyRequest {
  paths?: string[];
  targetRoot?: string;
  dryRun: boolean;
}

export interface KnowledgeClassifyMove {
  sourcePath: string;
  destPath: string;
  category: string;
  reason: string;
}

export interface KnowledgeClassifyResult {
  moved: KnowledgeClassifyMove[];
  skipped: { path: string; reason: string }[];
  dryRun: boolean;
}

/** Knowledge metadata: sidecar `.meta.json` next to the document
 * (contracts/knowledge-retrieval.js KnowledgeMeta). */
export interface KnowledgeMeta {
  tags: string[];
  category: string;
  expiresAt?: string;
  deprecated: boolean;
  source: string;
  author: string;
  confidence: 'high' | 'medium' | 'low' | 'deprecated';
  reviewStatus: 'draft' | 'reviewed' | 'approved' | 'superseded';
  version: string;
  layer?: KnowledgeLayer;
}

export const DEFAULT_KNOWLEDGE_META: KnowledgeMeta = {
  tags: [],
  category: '',
  deprecated: false,
  source: '',
  author: '',
  confidence: 'medium',
  reviewStatus: 'draft',
  version: '1.0.0',
};

const META_CONFIDENCES = ['high', 'medium', 'low', 'deprecated'];
const META_REVIEW_STATUSES = ['draft', 'reviewed', 'approved', 'superseded'];

/** Parse a sidecar .meta.json object; anything invalid falls back to the
 * default (original KnowledgeMeta.safeParse semantics - never trust junk). */
export function parseKnowledgeMeta(value: unknown): KnowledgeMeta {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_KNOWLEDGE_META };
  const raw = value as Record<string, unknown>;
  const str = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback);
  const strList = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((item): item is string => typeof item === 'string' && item.length > 0) : [];
  const meta: KnowledgeMeta = {
    tags: strList(raw.tags),
    category: str(raw.category, ''),
    deprecated: raw.deprecated === true,
    source: str(raw.source, ''),
    author: str(raw.author, ''),
    confidence: (META_CONFIDENCES as readonly string[]).includes(String(raw.confidence))
      ? (raw.confidence as KnowledgeMeta['confidence'])
      : 'medium',
    reviewStatus: (META_REVIEW_STATUSES as readonly string[]).includes(String(raw.reviewStatus))
      ? (raw.reviewStatus as KnowledgeMeta['reviewStatus'])
      : 'draft',
    version: str(raw.version, '1.0.0'),
  };
  if (typeof raw.expiresAt === 'string' && raw.expiresAt) meta.expiresAt = raw.expiresAt;
  if (isKnowledgeLayer(raw.layer)) meta.layer = raw.layer;
  return meta;
}

/** One auto-retrieval source record (contracts KnowledgeContextRecord). */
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

export interface KnowledgeRetrievalResult {
  contextText: string;
  sources: KnowledgeContextRecord[];
  consultedExternal: boolean;
  latencyMs: number;
  bibliography: string;
  citations: string[];
}

/** External search result for legal-specific queries. */
export interface LegalSearchResult {
  query: string;
  title: string;
  url?: string;
  snippet: string;
  content?: string;
  sourceType: 'regulation' | 'case' | 'ruling' | 'news' | 'official_qa' | 'other';
  authority: 'official' | 'judicial' | 'academic' | 'media' | 'other';
  publishedAt?: string;
}

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  issues: { path: string[]; message: string }[];
}

type FieldCheck<T> = (raw: Record<string, unknown>) => { value?: unknown; issue?: { path: string[]; message: string } };

/** Build a strict-object validator: unknown keys are rejected, declared fields
 * run their checks (original zod `.strict()` semantics). */
function strictObject<T>(checks: Record<string, FieldCheck<T>>): (body: unknown) => ValidationResult<T> {
  return (body: unknown): ValidationResult<T> => {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return { ok: false, issues: [{ path: [], message: 'expected an object' }] };
    }
    const raw = body as Record<string, unknown>;
    const issues: { path: string[]; message: string }[] = [];
    const out: Record<string, unknown> = {};
    for (const [key, check] of Object.entries(checks)) {
      if (raw[key] === undefined) continue;
      const result = check(raw);
      if (result.issue) issues.push(result.issue);
      else if (result.value !== undefined) out[key] = result.value;
    }
    for (const key of Object.keys(raw)) {
      if (!(key in checks)) issues.push({ path: [key], message: 'unrecognized key' });
    }
    if (issues.length > 0) return { ok: false, issues };
    return { ok: true, value: out as unknown as T, issues: [] };
  };
}

const str = (v: unknown): v is string => typeof v === 'string';
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

export function validateSyncRequest(body: unknown): ValidationResult<KnowledgeSyncRequest> {
  return strictObject<KnowledgeSyncRequest>({
    roots: (raw) => {
      const v = raw.roots;
      if (v === undefined) return {};
      if (!Array.isArray(v) || v.length > 20 || !v.every(str)) {
        return { issue: { path: ['roots'], message: 'optional array of strings (max 20)' } };
      }
      return { value: v };
    },
    maxFiles: (raw) => {
      const v = raw.maxFiles;
      if (v === undefined) return {};
      if (!isInt(v) || v <= 0 || v > KNOWLEDGE_SYNC_MAX_FILES) {
        return { issue: { path: ['maxFiles'], message: `optional positive integer (max ${KNOWLEDGE_SYNC_MAX_FILES})` } };
      }
      return { value: v };
    },
  })(body);
}

export function validateMoveRequest(body: unknown): ValidationResult<KnowledgeMoveRequest> {
  return strictObject<KnowledgeMoveRequest>({
    sourcePath: (raw) => (str(raw.sourcePath) && raw.sourcePath ? { value: raw.sourcePath } : { issue: { path: ['sourcePath'], message: 'required string' } }),
    destPath: (raw) => (str(raw.destPath) && raw.destPath ? { value: raw.destPath } : { issue: { path: ['destPath'], message: 'required string' } }),
  })(body);
}

export function validateCreateFolderRequest(body: unknown): ValidationResult<KnowledgeCreateFolderRequest> {
  return strictObject<KnowledgeCreateFolderRequest>({
    path: (raw) => (str(raw.path) && raw.path ? { value: raw.path } : { issue: { path: ['path'], message: 'required string' } }),
  })(body);
}

export function validateFileContent(body: unknown): ValidationResult<KnowledgeFileContent> {
  return strictObject<KnowledgeFileContent>({
    path: (raw) => (str(raw.path) && raw.path ? { value: raw.path } : { issue: { path: ['path'], message: 'required string' } }),
    content: (raw) => (str(raw.content) ? { value: raw.content } : { issue: { path: ['content'], message: 'required string' } }),
    encoding: (raw) => {
      if (raw.encoding === undefined) return { value: 'utf8' };
      if (raw.encoding === 'utf8' || raw.encoding === 'base64') return { value: raw.encoding };
      return { issue: { path: ['encoding'], message: "must be 'utf8' | 'base64'" } };
    },
  })(body);
}

export function validateClassifyRequest(body: unknown): ValidationResult<KnowledgeClassifyRequest> {
  return strictObject<KnowledgeClassifyRequest>({
    paths: (raw) => {
      const v = raw.paths;
      if (v === undefined) return {};
      if (!Array.isArray(v) || v.length > 500 || !v.every((item) => str(item) && item.length > 0)) {
        return { issue: { path: ['paths'], message: 'optional array of strings (max 500)' } };
      }
      return { value: v as string[] };
    },
    targetRoot: (raw) => {
      if (raw.targetRoot === undefined) return {};
      if (!str(raw.targetRoot)) return { issue: { path: ['targetRoot'], message: 'optional string' } };
      return { value: raw.targetRoot };
    },
    dryRun: (raw) => {
      if (raw.dryRun === undefined) return { value: false };
      if (typeof raw.dryRun !== 'boolean') return { issue: { path: ['dryRun'], message: 'must be a boolean' } };
      return { value: raw.dryRun };
    },
  })(body);
}
