/**
 * C2 知识库 HTTP face (ROADMAP B5; original routes/knowledge.js wire shapes,
 * field-by-field against the audit acceptance base
 * .tmp-bughunt/audit/named-caliber-2.md §1):
 *   POST /v1/knowledge/sync           KnowledgeSyncRequest  -> KnowledgeSyncResult
 *   GET  /v1/knowledge/search         q/top_k/include_content -> {query, hits[]}
 *   GET  /v1/knowledge/agent-sources  q/top_k (content always on) -> {query, sources[]}
 *   GET  /v1/knowledge/retrieve       q/max_chars/exclude_expired/path_prefix
 *                                     -> KnowledgeRetrievalResult (6 fields)
 *   GET  /v1/knowledge/diagnostics    -> {knowledge: KnowledgeDiagnostics}
 *   GET  /v1/knowledge/tree           prefix? -> {nodes: TreeNode[]}
 *   POST /v1/knowledge/folder         {path}
 *   POST /v1/knowledge/file           KnowledgeFileContent {path,content,encoding}
 *   GET  /v1/knowledge/file           path&encoding -> {path,content,encoding}
 *   DELETE /v1/knowledge/file         path -> {path}
 *   GET  /v1/knowledge/file/extract-text   path -> {path,text,extension,html?}
 *   GET  /v1/knowledge/file/absolute-path  path -> {path, absolute}
 *   POST /v1/knowledge/move           {sourcePath,destPath}
 *   POST /v1/knowledge/classify       {paths?,targetRoot?,dryRun}
 * Error semantics (original): no store -> 503 capability_unavailable "knowledge
 * store is unavailable"; bad params -> 400 validation_error with issues;
 * managed-root escape -> 400 validation_error (SPEC §11 guardrail ⑦ via the
 * store's containment guard). Registration order matters: the two 4-segment
 * file faces precede any wildcard (same discipline as BH-18/FIX-17).
 *
 * Disabled face: JUSCITE_KNOWLEDGE=off|0|false maps the original
 * store-undefined branch - every endpoint answers 503 and
 * capabilities.knowledge reports disabled (mirrors the D2 skills pattern).
 */
import { RuntimeApiError, STATUS_OF_CODE } from '../contract/types.js';
import {
  validateClassifyRequest,
  validateCreateFolderRequest,
  validateFileContent,
  validateMoveRequest,
  validateSyncRequest,
  isKnowledgeLayer,
  type KnowledgeDiagnostics,
  type KnowledgeLayer,
} from '../knowledge/contracts.js';
import { fieldsFromKnowledgeMeta, formatGbt7714 } from '../knowledge/citation-engine.js';
import { KnowledgeRetrievalPipeline } from '../knowledge/knowledge-retrieval-pipeline.js';
import { DEFAULT_KNOWLEDGE_SYNC_MAX_FILES, type FileKnowledgeStore } from '../knowledge/knowledge-store.js';

export type { FileKnowledgeStore };

/** JUSCITE_KNOWLEDGE=off|0|false disables the face (maps the original
 * store-undefined branch; mirrors the D2 skills disabled pattern). */
export function knowledgeDisabledByConfig(): boolean {
  const value = String(process.env.JUSCITE_KNOWLEDGE ?? '').trim().toLowerCase();
  return value === 'off' || value === '0' || value === 'false';
}

type KnowledgeFaceResult = unknown;

function requireStore(store?: FileKnowledgeStore): FileKnowledgeStore {
  if (!store || knowledgeDisabledByConfig()) {
    throw new RuntimeApiError('capability_unavailable', 'knowledge store is unavailable', 503);
  }
  return store;
}

function validationError(message: string, issues: { path: string[]; message: string }[]): never {
  throw new RuntimeApiError('validation_error', message, 400, issues);
}

function requireQuery(value: string | null, name: string): string {
  if (!value) validationError(`${name} query parameter is required`, [{ path: [name], message: 'required' }]);
  return value;
}

const intFromQuery = (raw: string | null): number | undefined => {
  if (raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : Number.NaN;
};

const boolFromQuery = (raw: string | null, fallback: boolean): boolean => {
  if (raw === null || raw === '') return fallback;
  return raw === 'true' || raw === '1';
};

export async function syncKnowledgeFace(store: FileKnowledgeStore | undefined, body: unknown): Promise<KnowledgeFaceResult> {
  const target = requireStore(store);
  const parsed = validateSyncRequest(body);
  if (!parsed.ok) validationError('invalid knowledge sync body', parsed.issues);
  const request = parsed.value!;
  return target.sync({
    ...(request.roots?.length ? { roots: request.roots } : {}),
    maxFiles: request.maxFiles ?? DEFAULT_KNOWLEDGE_SYNC_MAX_FILES,
  });
}

export async function searchKnowledgeFace(store: FileKnowledgeStore | undefined, query: URLSearchParams): Promise<KnowledgeFaceResult> {
  const target = requireStore(store);
  const q = requireQuery(query.get('q'), 'q').trim();
  if (!q) validationError('invalid knowledge search query', [{ path: ['q'], message: 'must not be empty' }]);
  const topK = intFromQuery(query.get('top_k'));
  if (topK !== undefined && (!Number.isInteger(topK) || topK <= 0 || topK > 20)) {
    validationError('invalid knowledge search query', [{ path: ['top_k'], message: 'positive integer (max 20)' }]);
  }
  const includeContentRaw = query.get('include_content');
  if (includeContentRaw !== null && includeContentRaw !== '' && !['true', 'false', '1', '0'].includes(includeContentRaw)) {
    validationError('invalid knowledge search query', [{ path: ['include_content'], message: 'must be a boolean' }]);
  }
  // optional pyramid-layer filter (the juscite-gui knowledge_search tool passes
  // its layer argument through here; unknown layers are a caller error)
  const layerRaw = query.get('layer') ?? undefined;
  if (layerRaw !== undefined && !isKnowledgeLayer(layerRaw)) {
    validationError('invalid knowledge search query', [{ path: ['layer'], message: 'unknown pyramid layer' }]);
  }
  const hits = await target.search({
    query: q,
    limit: topK ?? 8,
    includeContent: boolFromQuery(includeContentRaw, false),
    ...(layerRaw ? { layer: layerRaw as KnowledgeLayer } : {}),
  });
  // C3 引用规范 (ROADMAP B5): search hits carry the same citation enrichment
  // the agent-sources face applies - the in-conversation knowledge_search tool
  // proxies this face, and its model-facing output must include the quotable
  // GB/T 7714 citation (V6 2026-11-17: the tool returned raw sources without
  // one, so the model had nothing to cite and the citation never rendered).
  const pipeline = new KnowledgeRetrievalPipeline(target);
  const sources = hits.map((hit) => {
    const meta = pipeline.readMetadata(hit.path);
    const citationFields = fieldsFromKnowledgeMeta(
      hit.title,
      hit.relativePath,
      { source: meta.source, author: meta.author, category: meta.category, tags: meta.tags, confidence: meta.confidence },
      hit.category,
      // include_content=false 的命中没有全文可抽 - 用 snippet 顶上（作者/期刊/年份
      // 行通常就在命中片段里；V6 2026-11-17：空 content 让引用退化成"题名[J]. , : ."）。
      hit.content ?? hit.snippet,
    );
    return {
      ...hit,
      citation: formatGbt7714(citationFields),
      gbt7714Citation: formatGbt7714(citationFields),
    };
  });
  return { query: q, hits: sources };
}

export async function agentKnowledgeSourcesFace(store: FileKnowledgeStore | undefined, query: URLSearchParams): Promise<KnowledgeFaceResult> {
  const target = requireStore(store);
  const q = requireQuery(query.get('q'), 'q').trim();
  if (!q) validationError('invalid knowledge source query', [{ path: ['q'], message: 'must not be empty' }]);
  const topK = intFromQuery(query.get('top_k'));
  if (topK !== undefined && (!Number.isInteger(topK) || topK <= 0 || topK > 6)) {
    validationError('invalid knowledge source query', [{ path: ['top_k'], message: 'positive integer (max 6)' }]);
  }
  // include_content 恒 true (original agentKnowledgeSources)
  const hits = await target.search({ query: q, limit: topK ?? 6, includeContent: true });
  // C3 引用规范 (ROADMAP B5, audit named-caliber-2.md §2 ③-2): the shell
  // citation-list UI reads citation/gbt7714Citation/tags off every source -
  // the raw search hits lack them, so the face enriches each hit through the
  // same citation engine + sidecar meta the retrieve pipeline uses.
  const pipeline = new KnowledgeRetrievalPipeline(target);
  const sources = hits.map((hit) => {
    const meta = pipeline.readMetadata(hit.path);
    const citationFields = fieldsFromKnowledgeMeta(
      hit.title,
      hit.relativePath,
      { source: meta.source, author: meta.author, category: meta.category, tags: meta.tags, confidence: meta.confidence },
      hit.category,
      hit.content,
    );
    const tags = [...(hit.tags ?? [])];
    return {
      ...hit,
      tags,
      citation: formatGbt7714(citationFields),
      gbt7714Citation: formatGbt7714(citationFields),
    };
  });
  return { query: q, sources };
}

export async function retrieveKnowledgeFace(store: FileKnowledgeStore | undefined, query: URLSearchParams): Promise<KnowledgeFaceResult> {
  const target = requireStore(store);
  const q = requireQuery(query.get('q'), 'q').trim();
  if (!q) validationError('invalid knowledge retrieve query', [{ path: ['q'], message: 'must not be empty' }]);
  const maxChars = intFromQuery(query.get('max_chars'));
  if (maxChars !== undefined && (!Number.isInteger(maxChars) || maxChars <= 0 || maxChars > 20000)) {
    validationError('invalid knowledge retrieve query', [{ path: ['max_chars'], message: 'positive integer (max 20000)' }]);
  }
  const excludeExpiredRaw = query.get('exclude_expired');
  if (excludeExpiredRaw !== null && excludeExpiredRaw !== '' && !['true', 'false', '1', '0'].includes(excludeExpiredRaw)) {
    validationError('invalid knowledge retrieve query', [{ path: ['exclude_expired'], message: 'must be a boolean' }]);
  }
  const pathPrefixRaw = query.get('path_prefix') ?? undefined;
  const layerRaw = query.get('layer') ?? undefined;
  if (layerRaw !== undefined && !isKnowledgeLayer(layerRaw)) {
    validationError('invalid knowledge retrieve query', [{ path: ['layer'], message: 'unknown pyramid layer' }]);
  }
  const pipeline = new KnowledgeRetrievalPipeline(target);
  return pipeline.retrieve(q, {
    ...(maxChars !== undefined ? { maxChars } : {}),
    excludeExpired: boolFromQuery(excludeExpiredRaw, true),
    ...(pathPrefixRaw ? { pathPrefix: pathPrefixRaw } : {}),
    ...(layerRaw ? { layer: layerRaw as KnowledgeLayer } : {}),
  });
}

export async function knowledgeDiagnosticsFace(store: FileKnowledgeStore | undefined): Promise<{ knowledge: KnowledgeDiagnostics }> {
  const target = requireStore(store);
  return { knowledge: await target.diagnostics() };
}

export async function knowledgeTreeFace(store: FileKnowledgeStore | undefined, query: URLSearchParams): Promise<KnowledgeFaceResult> {
  const target = requireStore(store);
  const prefix = query.get('prefix') ?? undefined;
  return { nodes: await target.tree(prefix ?? undefined) };
}

export async function knowledgeCreateFolderFace(store: FileKnowledgeStore | undefined, body: unknown): Promise<KnowledgeFaceResult> {
  const target = requireStore(store);
  const parsed = validateCreateFolderRequest(body);
  if (!parsed.ok) validationError('invalid create folder request', parsed.issues);
  return target.createFolder(parsed.value!);
}

export async function knowledgeWriteFileFace(store: FileKnowledgeStore | undefined, body: unknown): Promise<KnowledgeFaceResult> {
  const target = requireStore(store);
  const parsed = validateFileContent(body);
  if (!parsed.ok) validationError('invalid file write request', parsed.issues);
  return target.writeFile(parsed.value!);
}

export async function knowledgeReadFileFace(store: FileKnowledgeStore | undefined, query: URLSearchParams): Promise<KnowledgeFaceResult> {
  const target = requireStore(store);
  const path = requireQuery(query.get('path'), 'path');
  const encodingRaw = query.get('encoding');
  if (encodingRaw !== null && encodingRaw !== 'utf8' && encodingRaw !== 'base64') {
    validationError('invalid encoding', [{ path: ['encoding'], message: "must be 'utf8' | 'base64'" }]);
  }
  return target.readFile(path, encodingRaw === 'base64' ? 'base64' : 'utf8');
}

export async function knowledgeExtractTextFace(store: FileKnowledgeStore | undefined, query: URLSearchParams): Promise<KnowledgeFaceResult> {
  const target = requireStore(store);
  const path = requireQuery(query.get('path'), 'path');
  return target.extractText(path);
}

export async function knowledgeAbsolutePathFace(store: FileKnowledgeStore | undefined, query: URLSearchParams): Promise<KnowledgeFaceResult> {
  const target = requireStore(store);
  const path = requireQuery(query.get('path'), 'path');
  const result = await target.absolutePath(path);
  return { path: result.path, absolute: result.absolute };
}

export async function knowledgeMoveFace(store: FileKnowledgeStore | undefined, body: unknown): Promise<KnowledgeFaceResult> {
  const target = requireStore(store);
  const parsed = validateMoveRequest(body);
  if (!parsed.ok) validationError('invalid move request', parsed.issues);
  return target.move(parsed.value!);
}

export async function knowledgeClassifyFace(store: FileKnowledgeStore | undefined, body: unknown): Promise<KnowledgeFaceResult> {
  const target = requireStore(store);
  const parsed = validateClassifyRequest(body);
  if (!parsed.ok) validationError('invalid classify request', parsed.issues);
  return target.classify(parsed.value!);
}

export async function knowledgeDeleteFace(store: FileKnowledgeStore | undefined, query: URLSearchParams): Promise<KnowledgeFaceResult> {
  const target = requireStore(store);
  const path = requireQuery(query.get('path'), 'path');
  return target.delete(path);
}

/** Escape attempts surface as named caller errors (400), never 500s: the
 * store's resolveManaged throws Error, this face maps it. A missing managed
 * file is a caller error too: ENOENT maps to 404 not_found (SPEC §2), never a
 * raw 500 with a raw fs message. */
export function mapKnowledgePathError(err: unknown): never | void {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOENT') {
    throw new RuntimeApiError('not_found', `knowledge file not found: ${String((err as NodeJS.ErrnoException | undefined)?.path ?? err)}`, 404);
  }
  const message = String((err as Error)?.message ?? err);
  if (message.includes('escapes managed root') || message.includes('Invalid knowledge path') || message.includes('traverses a symbolic link')) {
    throw new RuntimeApiError('validation_error', message, 400);
  }
}

/** Synchronous helper for handlers: run a face and map path-guard/ENOENT
 * errors. NOTE: node fs errors also carry a string `code` ('ENOENT'), so the
 * pass-through only fires for codes the SPEC §2 status map knows - raw fs
 * codes fall into the named mapping below, never a bare 500. */
export async function runKnowledgeFace(fn: () => Promise<KnowledgeFaceResult>): Promise<KnowledgeFaceResult> {
  try {
    return await fn();
  } catch (err) {
    const code = (err as RuntimeApiError | undefined)?.code;
    if (typeof code === 'string' && code in STATUS_OF_CODE) throw err;
    mapKnowledgePathError(err);
    throw err;
  }
}

/** GET /v1/runtime/info capabilities.knowledge block (audit behavior assertion 1:
 * available when the store is enabled). */
export async function knowledgeCapabilityFace(store?: FileKnowledgeStore): Promise<{
  status: 'available' | 'disabled';
  enabled: boolean;
  available: boolean;
  reason?: string;
  rootDir?: string;
  sourceRoots: number;
}> {
  if (!store || knowledgeDisabledByConfig()) {
    return { status: 'disabled', enabled: false, available: false, reason: 'Knowledge is disabled by config', sourceRoots: 0 };
  }
  const diagnostics = await store.diagnostics();
  return {
    status: 'available',
    enabled: true,
    available: true,
    rootDir: diagnostics.rootDir,
    sourceRoots: diagnostics.sourceRoots.length,
  };
}

