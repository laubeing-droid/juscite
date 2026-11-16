/**
 * FileKnowledgeStore (C2, port of the original knowledge-store.js): managed
 * root `{rootDir}/files`, index.json memory index + SQLite-FTS5 dual path
 * (>=2000 files auto-switch, JUSCITE_KNOWLEDGE_SQLITE=1 forces it), sync
 * capped at 2万/5万 files, chunk 2400/overlap 240, legal keyword scoring with
 * layer-aware boosts, category/keyword/tag/layer inference, .meta.json-aware
 * document classification (rule fallback; the model classifier face is not
 * wired in this architecture - kernel prompts would burn real quota).
 *
 * Path safety: every managed-path resolution passes the shared SPEC §11
 * resolveUnderRoot containment guard (B2-5 预埋件 - the guard's header named
 * knowledge as the C 类 endpoint that MUST use it when it graduates from 501)
 * plus the original's symlink-traversal rejection.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, delimiter, dirname, extname, join, normalize, relative, resolve, sep } from 'node:path';
import { extractDocumentText, EXTRACTABLE_EXTENSIONS } from './text-extractor.js';
import { KNOWLEDGE_SYNC_MAX_FILES, type KnowledgeChunk, type KnowledgeClassifyRequest, type KnowledgeClassifyResult, type KnowledgeDocument, type KnowledgeDiagnostics, type KnowledgeFileContent, type KnowledgeLayer, type KnowledgeMoveRequest, type KnowledgeSearchHit, type KnowledgeSyncRequest, type KnowledgeSyncResult, type KnowledgeTreeNode } from './contracts.js';
import { inferLayerFromMeta } from './pyramid-router.js';
import { KnowledgeSqliteIndex } from './knowledge-sqlite-index.js';
import { chunkKnowledgeDocument } from './knowledge-structured-chunker.js';
import { buildEdgeIndex, type KnowledgeEdge } from './knowledge-graph.js';
import { resolveUnderRoot } from '../server/path-guard.js';

const TEXT_EXTENSIONS = new Set([
  '.md', '.markdown', '.txt', '.json', '.jsonl', '.csv', '.tsv', '.yaml', '.yml', '.html', '.xml',
]);
const MANAGED_FILE_EXTENSIONS = new Set([
  ...TEXT_EXTENSIONS,
  '.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx',
  '.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg',
  '.png', '.jpg', '.jpeg', '.webp', '.gif',
  '.zip', '.rar', '.7z',
]);
const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', 'out', '.next', '.vite', '.venv', 'venv',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.tox',
]);

export const DEFAULT_KNOWLEDGE_SYNC_MAX_FILES = 20_000;
export const AUTO_SQLITE_FILE_THRESHOLD = 2_000;
const CHUNK_SIZE = 2400;
const CHUNK_OVERLAP = 240;
const RERANK_POOL_SIZE = 80;
const MAX_PER_DOCUMENT = 2;
const CLASSIFY_TEXT_LIMIT = 6000;
const MAX_CLASSIFICATION_CACHE_SIZE = 500;
const MAX_QUERY_TERMS = 64;
const MAX_DOCUMENT_TERMS = 512;
const MAX_TERM_OCCURRENCES_FOR_SCORE = 4;
const LEGACY_TRUNCATED_SYNC_LIMITS = new Set([1_500, 5_000]);

export function shouldAutoEnableKnowledgeSqlite(attemptedFileCount: number, configured?: boolean): boolean {
  return configured === true || (configured === undefined && attemptedFileCount >= AUTO_SQLITE_FILE_THRESHOLD);
}

export function shouldUpgradeLegacyTruncatedKnowledgeIndex(input: {
  truncatedFileCount: number;
  candidateFileCount: number;
  attemptedFileCount: number;
}): boolean {
  return input.truncatedFileCount > 0 &&
    input.candidateFileCount > input.attemptedFileCount &&
    LEGACY_TRUNCATED_SYNC_LIMITS.has(input.attemptedFileCount);
}

const DEFAULT_CLASSIFICATION_CATEGORIES = [
  '论文', '调研报告', '合同协议', '诉讼仲裁', '案例判例', '法规规范', '模板范本',
  '会议记录', '音视频', '图片资料', '表格数据', '压缩包', '其他资料',
];

export interface KnowledgeStoreSearch {
  query: string;
  limit: number;
  includeContent?: boolean;
  layer?: KnowledgeLayer;
  layers?: KnowledgeLayer[];
  pathPrefix?: string;
}

export interface KnowledgeStoreOptions {
  rootDir: string;
  managedRoot?: string;
  sourceRoots?: string[];
  sqliteIndex?: { enabled?: boolean };
  nowIso?: () => string;
}

interface MemoryIndex {
  syncedAt?: string;
  roots: string[];
  documents: KnowledgeDocument[];
  chunks: KnowledgeChunk[];
  edges: KnowledgeEdge[];
  skippedCount: number;
  candidateFileCount: number;
  attemptedFileCount: number;
  failedFileCount: number;
  truncatedFileCount: number;
}

const EMPTY_INDEX: MemoryIndex = {
  roots: [], documents: [], chunks: [], edges: [],
  skippedCount: 0, candidateFileCount: 0, attemptedFileCount: 0, failedFileCount: 0, truncatedFileCount: 0,
};

export class FileKnowledgeStore {
  options: KnowledgeStoreOptions & { managedRoot: string };
  private lastSelectedIds: string[] = [];
  private classificationCache = new Map<string, { category: string; reason: string }>();
  private sqliteIndex: KnowledgeSqliteIndex | null = null;
  private sqliteEnabled: boolean;
  private sqliteAutoEligible: boolean;
  private syncTail: Promise<unknown> = Promise.resolve();

  constructor(options: KnowledgeStoreOptions) {
    this.options = {
      ...options,
      // Default managed root: {rootDir}/files
      managedRoot: options.managedRoot ?? join(options.rootDir, 'files'),
    };
    this.sqliteEnabled = shouldAutoEnableKnowledgeSqlite(0, this.options.sqliteIndex?.enabled);
    this.sqliteAutoEligible = this.options.sqliteIndex?.enabled === undefined;
  }

  /** Release the SQLite DB handle (WAL checkpoint on exit). */
  close(): void {
    try {
      this.sqliteIndex?.close();
    } finally {
      this.sqliteIndex = null;
    }
  }

  get managedRoot(): string {
    return this.options.managedRoot;
  }

  async ensureManagedRoot(): Promise<void> {
    await mkdir(this.managedRoot, { recursive: true });
  }

  /** Resolve a relative path inside managedRoot (containment guard + symlink
   * rejection); throws on any escape. Containment is the shared SPEC §11
   * guard's decision (server/path-guard.ts resolveUnderRoot: normalize +
   * relative containment, win32 盘符切换/UNC/`..` 链统一拒绝，大小写不敏感) -
   * B10 安全审计统一判定口径；the store keeps its own error texts (the HTTP
   * face maps them to 400 by message) and its symlink check. */
  resolveManaged(relativePath: string): string {
    if (!relativePath || relativePath === '.' || relativePath === '..') {
      throw new Error(`Invalid knowledge path: "${relativePath}"`);
    }
    const guarded = resolveUnderRoot(this.managedRoot, relativePath);
    if (!guarded.ok) {
      throw new Error(`Path "${relativePath}" escapes managed root`);
    }
    this.assertNoManagedSymlink(guarded.abs, relativePath);
    return guarded.abs;
  }

  /** Reject symlink traversal so a managed path cannot redirect reads/writes
   * outside the KB root. */
  private assertNoManagedSymlink(absolute: string, relativePath: string): void {
    const managedRoot = resolve(this.managedRoot);
    const rel = relative(managedRoot, absolute);
    let current = managedRoot;
    for (const component of rel.split(sep).filter(Boolean)) {
      current = join(current, component);
      if (!existsSync(current)) break;
      if (lstatSync(current).isSymbolicLink()) {
        throw new Error(`Path "${relativePath}" traverses a symbolic link`);
      }
    }
  }

  private async ensureSqliteIndex(): Promise<KnowledgeSqliteIndex | null> {
    if (!this.sqliteEnabled) return null;
    if (this.sqliteIndex) return this.sqliteIndex;
    try {
      const index = new KnowledgeSqliteIndex(this.options.rootDir);
      await index.ready();
      this.sqliteIndex = index;
      return index;
    } catch {
      // SQLite unavailable (missing native module, corrupt DB) - fall back to memory.
      return null;
    }
  }

  async tree(prefix?: string): Promise<KnowledgeTreeNode[]> {
    await this.ensureManagedRoot();
    const scanDir = prefix ? this.resolveManaged(prefix) : this.managedRoot;
    if (!existsSync(scanDir)) return [];
    return this.buildTree(scanDir);
  }

  private async buildTree(dir: string): Promise<KnowledgeTreeNode[]> {
    const entries = await readdir(dir, { withFileTypes: true });
    const nodes: KnowledgeTreeNode[] = [];
    for (const entry of entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    })) {
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
      const fullPath = join(dir, entry.name);
      const relativePath = relative(this.managedRoot, fullPath);
      if (entry.isDirectory()) {
        const children = await this.buildTree(fullPath);
        nodes.push({ name: entry.name, path: relativePath, kind: 'folder', children });
      } else if (entry.isFile() && MANAGED_FILE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        const info = await stat(fullPath);
        nodes.push({
          name: entry.name,
          path: relativePath,
          kind: 'file',
          extension: extname(entry.name).toLowerCase(),
          sizeBytes: info.size,
          updatedAt: info.mtime.toISOString(),
        });
      }
    }
    return nodes;
  }

  async createFolder(input: { path: string }): Promise<{ path: string }> {
    await this.ensureManagedRoot();
    const absolute = this.resolveManaged(input.path);
    await mkdir(absolute, { recursive: true });
    return { path: input.path };
  }

  async writeFile(input: KnowledgeFileContent): Promise<{ path: string; sizeBytes: number }> {
    await this.ensureManagedRoot();
    const absolute = this.resolveManaged(input.path);
    await mkdir(dirname(absolute), { recursive: true });
    if (input.encoding === 'base64') {
      await writeFile(absolute, Buffer.from(input.content, 'base64'));
    } else {
      await writeFile(absolute, input.content, 'utf8');
    }
    const info = await stat(absolute);
    return { path: input.path, sizeBytes: info.size };
  }

  async readFile(filePath: string, encoding: 'utf8' | 'base64' = 'utf8'): Promise<{ path: string; content: string; encoding: 'utf8' | 'base64' }> {
    await this.ensureManagedRoot();
    const absolute = this.resolveManaged(filePath);
    if (encoding === 'base64') {
      const buffer = await readFile(absolute);
      return { path: filePath, content: buffer.toString('base64'), encoding: 'base64' };
    }
    const content = await readFile(absolute, 'utf8');
    return { path: filePath, content, encoding: 'utf8' };
  }

  async extractText(filePath: string): Promise<{ path: string; text: string; extension: string; html?: string }> {
    await this.ensureManagedRoot();
    const absolute = this.resolveManaged(filePath);
    const extension = extname(absolute).toLowerCase();
    const result = EXTRACTABLE_EXTENSIONS.has(extension)
      ? await extractDocumentText(absolute)
      : { text: '' };
    return { path: filePath, text: result.text, extension, ...(result.html !== undefined ? { html: result.html } : {}) };
  }

  async absolutePath(filePath: string): Promise<{ path: string; absolute: string }> {
    await this.ensureManagedRoot();
    return { path: filePath, absolute: this.resolveManaged(filePath) };
  }

  async move(input: KnowledgeMoveRequest): Promise<{ sourcePath: string; destPath: string }> {
    await this.ensureManagedRoot();
    const src = this.resolveManaged(input.sourcePath);
    const dest = this.resolveManaged(input.destPath);
    await mkdir(dirname(dest), { recursive: true });
    await rename(src, dest);
    return { sourcePath: input.sourcePath, destPath: input.destPath };
  }

  async delete(filePath: string): Promise<{ path: string }> {
    await this.ensureManagedRoot();
    const absolute = this.resolveManaged(filePath);
    const info = await stat(absolute);
    if (info.isDirectory()) {
      await rm(absolute, { recursive: true, force: true });
    } else {
      await rm(absolute, { force: true });
    }
    return { path: filePath };
  }

  async classify(input: Partial<KnowledgeClassifyRequest> = {}): Promise<KnowledgeClassifyResult> {
    await this.ensureManagedRoot();
    const dryRun = input.dryRun ?? false;
    const targetRoot = normalizeRelativePath(input.targetRoot ?? '');
    const selected = input.paths?.length
      ? input.paths.map((path) => normalizeRelativePath(path)).filter(Boolean)
      : [''];
    const files: string[] = [];
    for (const selectedPath of selected) {
      const absolute = selectedPath ? this.resolveManaged(selectedPath) : this.managedRoot;
      files.push(...await collectManagedFiles(this.managedRoot, absolute));
    }
    const moved: KnowledgeClassifyResult['moved'] = [];
    const skipped: KnowledgeClassifyResult['skipped'] = [];
    const uniqueFiles = [...new Set(files)];
    const candidateCategories = await this.classificationCategories(targetRoot);
    for (const absolute of uniqueFiles) {
      const relPath = relative(this.managedRoot, absolute).replaceAll('\\', '/');
      const name = basename(absolute);
      const textPreview = await this.readClassificationText(absolute);
      const fallbackClassification = classifyKnowledgeFile(name, relPath, textPreview);
      // 内容未变时复用已分类结果，避免同一文件重复分类扫描。
      const cacheKey = hashId(`${relPath}::${textPreview}`);
      let classification = this.classificationCache.get(cacheKey);
      if (!classification) {
        classification = fallbackClassification;
        this.classificationCache.set(cacheKey, classification);
        if (this.classificationCache.size > MAX_CLASSIFICATION_CACHE_SIZE) this.classificationCache.clear();
      }
      const currentFolder = dirname(relPath).replaceAll('\\', '/');
      const destFolder = joinKnowledgeRelative(targetRoot, classification.category);
      if (currentFolder === destFolder) {
        skipped.push({ path: relPath, reason: '已在目标分类中' });
        continue;
      }
      const destPath = await this.uniqueManagedPath(joinKnowledgeRelative(destFolder, name));
      moved.push({ sourcePath: relPath, destPath, category: classification.category, reason: classification.reason });
      if (!dryRun) {
        const destAbsolute = this.resolveManaged(destPath);
        await mkdir(dirname(destAbsolute), { recursive: true });
        await rename(absolute, destAbsolute);
      }
    }
    if (!dryRun && moved.length > 0) {
      await this.sync();
    }
    return { moved, skipped, dryRun };
  }

  async sync(input: KnowledgeSyncRequest = {}): Promise<KnowledgeSyncResult> {
    const run = this.syncTail.then(() => this.syncOnce(input));
    this.syncTail = run.then(() => undefined, () => undefined);
    return run as Promise<KnowledgeSyncResult>;
  }

  private async syncOnce(input: KnowledgeSyncRequest): Promise<KnowledgeSyncResult> {
    await mkdir(this.options.rootDir, { recursive: true });
    await this.ensureManagedRoot();
    const defaultRoots = [...(this.options.sourceRoots ?? []), this.managedRoot];
    const roots = normalizeRoots(input.roots?.length ? input.roots : defaultRoots);
    const maxFiles = Math.min(input.maxFiles ?? DEFAULT_KNOWLEDGE_SYNC_MAX_FILES, KNOWLEDGE_SYNC_MAX_FILES);
    const candidateFiles: string[] = [];
    let skippedCount = 0;
    for (const root of roots) {
      const result = await collectFiles(root);
      candidateFiles.push(...result.files);
      skippedCount += result.skippedCount;
    }
    const uniqueCandidates = [...new Set(candidateFiles.map((filePath) => resolve(filePath)))];
    const uniqueFiles = uniqueCandidates.slice(0, maxFiles);
    // Large libraries need bounded FTS candidate recall. This is entirely
    // local work and does not change the number or size of results sent to the
    // model. Explicit sqliteIndex.enabled=false remains an escape hatch.
    if (this.sqliteAutoEligible && uniqueFiles.length >= AUTO_SQLITE_FILE_THRESHOLD) {
      this.sqliteEnabled = true;
    }
    const truncatedFileCount = Math.max(0, uniqueCandidates.length - uniqueFiles.length);
    const documents: KnowledgeDocument[] = [];
    const chunks: KnowledgeChunk[] = [];
    const documentContents = new Map<string, string>();
    for (const filePath of uniqueFiles) {
      const root = roots
        .filter((candidate) => isInside(filePath, candidate))
        .sort((left, right) => right.length - left.length)[0] ?? roots[0] ?? resolve('.');
      try {
        const info = await stat(filePath);
        const ext = extname(filePath).toLowerCase();
        const content = TEXT_EXTENSIONS.has(ext)
          ? normalizeText(await readFile(filePath, 'utf8'))
          : (await extractDocumentText(filePath)).text;
        if (!content.trim()) {
          skippedCount += 1;
          continue;
        }
        const documentId = hashId(filePath);
        const relPath = relative(root, filePath) || basename(filePath);
        const category = inferCategory(filePath, relPath, content);
        const keywords = extractKeywords(`${relPath}\n${content}`, 16);
        const tags = inferTags(filePath, relPath, content, category, keywords);
        const layer = inferLayerFromMeta(relPath, category, tags, ext, content.slice(0, 2000));
        const document: KnowledgeDocument = {
          id: documentId,
          title: titleFromPath(filePath),
          path: filePath,
          sourceRoot: root,
          relativePath: relPath,
          category,
          tags,
          keywords,
          extension: ext,
          sizeBytes: info.size,
          updatedAt: info.mtime.toISOString(),
          layer,
        };
        documents.push(document);
        documentContents.set(documentId, content);
        chunks.push(...chunkDocument(document, content));
      } catch {
        skippedCount += 1;
      }
    }
    const edges = buildEdgeIndex(documents);
    const syncedAt = this.now();
    const failedFileCount = Math.max(0, uniqueFiles.length - documents.length);
    const coverage = {
      candidateFileCount: uniqueCandidates.length,
      attemptedFileCount: uniqueFiles.length,
      failedFileCount,
      truncatedFileCount,
    };
    // Mirror the index into the SQLite FTS store when enabled. SQLite only
    // performs candidate recall; final ranking still uses the in-memory scorer,
    // so a failure here must never abort the sync.
    const sqlite = await this.ensureSqliteIndex();
    if (sqlite) {
      try {
        for (const document of documents) {
          const content = documentContents.get(document.id) ?? '';
          if (!content.trim()) continue;
          const documentHash = createHash('sha256').update(content).digest('hex');
          const structuredChunks = chunkKnowledgeDocument(document, content, documentHash);
          await sqlite.upsertDocument(document, structuredChunks);
        }
        await sqlite.deleteDocumentsNotIn(documents.map((doc) => doc.id));
        await sqlite.setSyncMetadata({
          syncedAt,
          roots: roots.map(String),
          skippedCount,
          candidateFileCount: coverage.candidateFileCount,
          attemptedFileCount: coverage.attemptedFileCount,
          failedFileCount: coverage.failedFileCount,
          truncatedFileCount: coverage.truncatedFileCount,
        });
        await sqlite.recomputeRevision();
      } catch {
        // SQLite indexing failed (corrupt DB, disk full) - keep memory index intact.
      }
    }
    await this.writeIndex({
      syncedAt,
      roots,
      documents,
      chunks,
      edges,
      skippedCount,
      ...coverage,
    });
    return {
      syncedAt,
      roots,
      documentCount: documents.length,
      chunkCount: chunks.length,
      skippedCount,
      ...coverage,
      truncated: truncatedFileCount > 0,
    };
  }

  async search(input: KnowledgeStoreSearch): Promise<KnowledgeSearchHit[]> {
    const query = input.query.trim();
    if (!query) return [];
    // Prefer the SQLite FTS index for candidate recall (opt-in). Final ranking
    // still runs through the same in-memory scorer, so scores and ordering stay
    // byte-compatible with the memory path. Any failure falls back to memory.
    if (this.sqliteEnabled) {
      const viaSqlite = await this.searchViaSqlite(input, query);
      if (viaSqlite) return viaSqlite;
    }
    return this.searchViaMemory(input, query);
  }

  private async searchViaSqlite(input: KnowledgeStoreSearch, query: string): Promise<KnowledgeSearchHit[] | null> {
    try {
      const sqlite = await this.ensureSqliteIndex();
      if (!sqlite) return null;
      const diagnostics = await sqlite.diagnostics().catch(() => null);
      if (!diagnostics || diagnostics.documentCount === 0) return null;
      const pathPrefix = normalizeRelativePath(input.pathPrefix ?? '');
      const layers = input.layer ? [input.layer] : input.layers;
      const recallLimit = Math.max(1, Math.min(500, RERANK_POOL_SIZE * 3));
      const candidates = await sqlite.searchCandidates({
        query,
        limit: recallLimit,
        ...(layers?.length ? { layers } : {}),
        ...(pathPrefix ? { pathPrefix } : {}),
      });
      if (candidates.length === 0) return null;
      const targetLayers = new Set<KnowledgeLayer>();
      if (input.layer) targetLayers.add(input.layer);
      if (input.layers) input.layers.forEach((l) => targetLayers.add(l));
      const terms = queryTerms(query, MAX_QUERY_TERMS);
      const lowerQuery = query.toLowerCase();
      const queryTermSet = new Set(terms);
      const primaryLayer = input.layer ?? (targetLayers.size === 1 ? [...targetLayers][0] : undefined);
      const deduped = [...new Map(candidates.map((chunk) => [chunk.id, chunk])).values()];
      const termWeights = buildQueryTermWeights(deduped, terms);
      const hits = rerankChunks(
        deduped
          .map((chunk) => scoreChunk(chunk, lowerQuery, terms, queryTermSet, termWeights, primaryLayer))
          .filter((entry) => entry.score > 0)
          .sort((a, b) => b.score - a.score || a.chunk.relativePath.localeCompare(b.chunk.relativePath))
          .slice(0, RERANK_POOL_SIZE),
        Math.max(1, input.limit),
      ).map(({ chunk, score, rankReason }) => this.formatHit(chunk, input, lowerQuery, terms, score, rankReason));
      this.setLastSelected(hits.map((hit) => hit.documentId));
      return hits;
    } catch {
      return null;
    }
  }

  private async searchViaMemory(input: KnowledgeStoreSearch, query: string): Promise<KnowledgeSearchHit[]> {
    let index = await this.readIndex();
    if (index.chunks.length === 0 && (this.options.sourceRoots?.length ?? 0) > 0) {
      await this.sync();
      index = await this.readIndex();
    } else if (
      (this.options.sourceRoots?.length ?? 0) > 0 &&
      shouldUpgradeLegacyTruncatedKnowledgeIndex(index)
    ) {
      await this.sync({ maxFiles: DEFAULT_KNOWLEDGE_SYNC_MAX_FILES });
      index = await this.readIndex();
    }
    const targetLayers = new Set<KnowledgeLayer>();
    if (input.layer) targetLayers.add(input.layer);
    if (input.layers) input.layers.forEach((l) => targetLayers.add(l));
    const filterByLayer = targetLayers.size > 0;
    let candidates = index.chunks;
    const pathPrefix = normalizeRelativePath(input.pathPrefix ?? '');
    if (pathPrefix) {
      candidates = candidates.filter((chunk) => {
        const chunkPath = knowledgeSearchRelativePath(chunk, this.managedRoot);
        return chunkPath === pathPrefix || chunkPath.startsWith(`${pathPrefix}/`);
      });
    }
    if (filterByLayer) {
      // Layer filtering must NOT exclude unlabeled chunks: most user-uploaded
      // documents carry no pyramid layer. Unlabeled chunks are universal
      // candidates; labeled chunks are only included when they match a layer.
      candidates = candidates.filter((chunk) => !chunk.layer || targetLayers.has(chunk.layer));
    }
    candidates = [...new Map(candidates.map((chunk) => [chunk.id, chunk])).values()];
    const terms = queryTerms(query, MAX_QUERY_TERMS);
    const lowerQuery = query.toLowerCase();
    const queryTermSet = new Set(terms);
    const termWeights = buildQueryTermWeights(candidates, terms);
    const primaryLayer = input.layer ?? (targetLayers.size === 1 ? [...targetLayers][0] : undefined);
    const hits = rerankChunks(
      candidates
        .map((chunk) => scoreChunk(chunk, lowerQuery, terms, queryTermSet, termWeights, primaryLayer))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score || a.chunk.relativePath.localeCompare(b.chunk.relativePath))
        .slice(0, RERANK_POOL_SIZE),
      Math.max(1, input.limit),
    ).map(({ chunk, score, rankReason }) => this.formatHit(chunk, input, lowerQuery, terms, score, rankReason));
    this.setLastSelected(hits.map((hit) => hit.documentId));
    return hits;
  }

  private formatHit(
    chunk: KnowledgeChunk,
    input: KnowledgeStoreSearch,
    lowerQuery: string,
    terms: string[],
    score: number,
    rankReason: string,
  ): KnowledgeSearchHit {
    const relativePath = knowledgeSearchRelativePath(chunk, this.managedRoot);
    return {
      documentId: chunk.documentId,
      chunkId: chunk.id,
      title: chunk.title,
      path: chunk.path,
      relativePath,
      ...(chunk.category ? { category: chunk.category } : {}),
      ...(chunk.tags?.length ? { tags: chunk.tags } : {}),
      ...(chunk.keywords?.length ? { keywords: chunk.keywords } : {}),
      ...(chunk.layer ? { layer: chunk.layer } : {}),
      score,
      rankReason,
      snippet: makeSnippet(chunk.content, lowerQuery, terms),
      ...(input.includeContent ? { content: chunk.content } : {}),
    };
  }

  async diagnostics(): Promise<KnowledgeDiagnostics> {
    const index = await this.readIndex();
    return {
      enabled: true,
      rootDir: this.options.rootDir,
      sourceRoots: normalizeRoots(this.options.sourceRoots ?? []),
      documentCount: index.documents.length,
      chunkCount: index.chunks.length,
      candidateFileCount: index.candidateFileCount,
      attemptedFileCount: index.attemptedFileCount,
      failedFileCount: index.failedFileCount,
      truncatedFileCount: index.truncatedFileCount,
      truncated: index.truncatedFileCount > 0,
      ...(index.syncedAt ? { syncedAt: index.syncedAt } : {}),
      lastSelectedIds: [...this.lastSelectedIds],
    };
  }

  setLastSelected(ids: string[]): void {
    this.lastSelectedIds = [...new Set(ids)].slice(0, 20);
  }

  private async readIndex(): Promise<MemoryIndex> {
    try {
      const text = await readFile(this.indexPath(), 'utf8');
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const documents = Array.isArray(parsed.documents) ? (parsed.documents as KnowledgeDocument[]) : [];
      const candidateFileCount = typeof parsed.candidateFileCount === 'number' ? parsed.candidateFileCount : documents.length;
      const attemptedFileCount = typeof parsed.attemptedFileCount === 'number' ? parsed.attemptedFileCount : documents.length;
      const failedFileCount = typeof parsed.failedFileCount === 'number'
        ? parsed.failedFileCount
        : Math.max(0, attemptedFileCount - documents.length);
      const truncatedFileCount = typeof parsed.truncatedFileCount === 'number' ? parsed.truncatedFileCount : 0;
      return {
        syncedAt: typeof parsed.syncedAt === 'string' ? parsed.syncedAt : undefined,
        roots: Array.isArray(parsed.roots) ? (parsed.roots as string[]).filter((root) => typeof root === 'string') : [],
        documents,
        chunks: Array.isArray(parsed.chunks) ? (parsed.chunks as KnowledgeChunk[]) : [],
        edges: Array.isArray(parsed.edges) ? (parsed.edges as KnowledgeEdge[]) : [],
        skippedCount: typeof parsed.skippedCount === 'number' ? parsed.skippedCount : 0,
        candidateFileCount,
        attemptedFileCount,
        failedFileCount,
        truncatedFileCount,
      };
    } catch {
      return { ...EMPTY_INDEX };
    }
  }

  private async writeIndex(index: MemoryIndex): Promise<void> {
    const target = this.indexPath();
    const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(index, null, 2), 'utf8');
      await rename(temporary, target);
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  private async uniqueManagedPath(relativePath: string): Promise<string> {
    const normalized = normalizeRelativePath(relativePath);
    const parsedExt = extname(normalized);
    const base = normalized.slice(0, normalized.length - parsedExt.length);
    let candidate = normalized;
    for (let index = 1; existsSync(this.resolveManaged(candidate)); index += 1) {
      candidate = `${base} (${index})${parsedExt}`;
    }
    return candidate;
  }

  private indexPath(): string {
    return join(this.options.rootDir, 'index.json');
  }

  private now(): string {
    return this.options.nowIso?.() ?? new Date().toISOString();
  }

  private async classificationCategories(targetRoot: string): Promise<string[]> {
    const folders = await directChildFolders(targetRoot ? this.resolveManaged(targetRoot) : this.managedRoot);
    return uniqueCategories([...folders, ...DEFAULT_CLASSIFICATION_CATEGORIES]);
  }

  private async readClassificationText(absolute: string): Promise<string> {
    const ext = extname(absolute).toLowerCase();
    try {
      const content = TEXT_EXTENSIONS.has(ext)
        ? await readFile(absolute, 'utf8')
        : EXTRACTABLE_EXTENSIONS.has(ext)
          ? (await extractDocumentText(absolute)).text
          : '';
      return normalizeText(content).slice(0, CLASSIFY_TEXT_LIMIT);
    } catch {
      return '';
    }
  }
}

// ── rule-based classification (original classifyKnowledgeFile) ──────────

export function classifyKnowledgeFile(name: string, relativePath: string, content = ''): { category: string; reason: string } {
  const ext = extname(name).toLowerCase();
  const haystack = `${relativePath}/${name}`.toLowerCase();
  const contentHaystack = content.toLowerCase();
  if (/摘要|关键词|参考文献|文献综述|开题报告|毕业论文|学位论文|journal|thesis|dissertation/.test(contentHaystack)) {
    return { category: '论文', reason: '正文包含论文结构' };
  }
  if (/调研|研究报告|访谈|问卷|行业分析|现状分析|可行性研究|尽职调查|research report|survey/.test(contentHaystack)) {
    return { category: '调研报告', reason: '正文包含调研报告线索' };
  }
  if (/合同|协议|条款|违约责任|解除条件|付款条款|履行期限|contract|agreement/.test(contentHaystack)) {
    return { category: '合同协议', reason: '正文包含合同条款线索' };
  }
  if (/起诉状|答辩状|上诉状|仲裁申请|证据目录|质证意见|庭审笔录|诉讼请求|litigation/.test(contentHaystack)) {
    return { category: '诉讼仲裁', reason: '正文包含争议解决线索' };
  }
  if (/本院认为|裁判要旨|指导案例|判决如下|裁定如下|案号|case/.test(contentHaystack)) {
    return { category: '案例判例', reason: '正文包含裁判案例线索' };
  }
  if (/民法典|公司法|劳动法|刑法|行政法规|司法解释|法律条文|条例|办法|个人信息保护法|个人信息处理者|敏感个人信息|单独同意|regulation/.test(contentHaystack)) {
    return { category: '法规规范', reason: '正文包含法规规范线索' };
  }
  if (/模板|范本|填写说明|示范文本|sample|template/.test(contentHaystack)) {
    return { category: '模板范本', reason: '正文包含模板线索' };
  }
  if (/会议纪要|会议记录|参会人员|会议时间|meeting minutes/.test(contentHaystack)) {
    return { category: '会议记录', reason: '正文包含会议记录线索' };
  }
  if (['.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg'].includes(ext)) return { category: '音视频', reason: '音频格式' };
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return { category: '图片资料', reason: '图片格式' };
  if (['.xls', '.xlsx', '.csv', '.tsv'].includes(ext)) return { category: '表格数据', reason: '表格格式' };
  if (['.zip', '.rar', '.7z'].includes(ext)) return { category: '压缩包', reason: '压缩文件' };
  if (/论文|thesis|paper|dissertation/.test(haystack)) return { category: '论文', reason: '文件名包含论文线索' };
  if (/模板|范本|样本|sample|template/.test(haystack)) return { category: '模板范本', reason: '文件名包含模板线索' };
  if (/合同|协议|条款|nda|contract|agreement/.test(haystack)) return { category: '合同协议', reason: '文件名包含合同线索' };
  if (/起诉|答辩|上诉|仲裁|诉讼|证据|庭审|pleading|litigation/.test(haystack)) return { category: '诉讼仲裁', reason: '文件名包含争议解决线索' };
  if (/案例|判例|裁判|判决|裁定|case/.test(haystack)) return { category: '案例判例', reason: '文件名包含案例线索' };
  if (/法规|法律|条例|办法|司法解释|民法典|公司法|保护法|法典|law|regulation/.test(haystack)) return { category: '法规规范', reason: '文件名包含法规线索' };
  if (/调研|研究|报告|memo|research/.test(haystack)) return { category: '调研报告', reason: '文件名包含调研报告线索' };
  if (/会议|纪要|记录|meeting/.test(haystack)) return { category: '会议记录', reason: '文件名包含会议线索' };
  return { category: '其他资料', reason: '默认分类' };
}

export function defaultKnowledgeSourceRoots(dataDir: string): string[] {
  const fromEnv = (process.env.JUSCITE_KNOWLEDGE_ROOTS ?? '')
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean);
  const anchors = [process.cwd(), dataDir].filter((value) => Boolean(value));
  const candidates: string[] = [...fromEnv];
  for (const anchor of anchors) {
    for (const base of ancestors(anchor, 8)) {
      candidates.push(
        join(base, 'knowledge-base'),
        join(base, 'knowledge'),
        join(base, 'docs'),
        join(base, 'projects/compliance/projects/data-compliance-ai-project-kit/knowledge-base'),
      );
    }
  }
  return normalizeRoots(candidates);
}

function normalizeRoots(roots: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const root of roots) {
    const absolute = resolve(root);
    if (seen.has(absolute) || !existsSync(absolute)) continue;
    seen.add(absolute);
    result.push(absolute);
  }
  return result;
}

async function collectFiles(root: string): Promise<{ files: string[]; skippedCount: number }> {
  const files: string[] = [];
  let skippedCount = 0;
  async function visit(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) {
          skippedCount += 1;
          continue;
        }
        await visit(path);
      } else if (entry.isFile()) {
        // Never index the store's own bookkeeping (index.json is the search
        // index itself; *.meta.json are sidecar metadata).
        if (entry.name === 'index.json' || entry.name.endsWith('.meta.json')) {
          skippedCount += 1;
          continue;
        }
        const ext = extname(entry.name).toLowerCase();
        if (TEXT_EXTENSIONS.has(ext) || EXTRACTABLE_EXTENSIONS.has(ext)) files.push(path);
        else skippedCount += 1;
      }
    }
  }
  await visit(root);
  return { files, skippedCount };
}

async function collectManagedFiles(managedRoot: string, absolute: string): Promise<string[]> {
  const info = await stat(absolute).catch(() => null);
  if (!info) return [];
  if (info.isFile()) {
    return MANAGED_FILE_EXTENSIONS.has(extname(absolute).toLowerCase()) ? [absolute] : [];
  }
  if (!info.isDirectory()) return [];
  const files: string[] = [];
  const entries = await readdir(absolute, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const child = join(absolute, entry.name);
    if (entry.isDirectory()) {
      files.push(...await collectManagedFiles(managedRoot, child));
    } else if (entry.isFile() && MANAGED_FILE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
      const rel = relative(managedRoot, child);
      if (rel && !rel.startsWith('..')) files.push(child);
    }
  }
  return files;
}

async function directChildFolders(absolute: string): Promise<string[]> {
  const entries = await readdir(absolute, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => normalizeCategory(entry.name))
    .filter(Boolean);
}

function chunkDocument(document: KnowledgeDocument, content: string): KnowledgeChunk[] {
  const chunks: KnowledgeChunk[] = [];
  for (let start = 0, index = 0; start < content.length; index += 1) {
    const slice = content.slice(start, start + CHUNK_SIZE).trim();
    if (slice) {
      const keywords = extractKeywords(`${document.title}\n${document.relativePath}\n${slice}`, 12);
      chunks.push({
        id: `${document.id}_${index}`,
        documentId: document.id,
        title: document.title,
        path: document.path,
        relativePath: document.relativePath,
        category: document.category,
        tags: document.tags,
        keywords,
        content: slice,
        layer: document.layer,
      });
    }
    if (start + CHUNK_SIZE >= content.length) break;
    start += CHUNK_SIZE - CHUNK_OVERLAP;
  }
  return chunks;
}

function chunkSearchText(chunk: KnowledgeChunk): string {
  return `${chunk.title}\n${chunk.relativePath}\n${chunk.category ?? ''}\n${chunk.keywords?.join(' ') ?? ''}\n${chunk.content}`.toLowerCase();
}

/** Compute inverse-frequency weights inside the local candidate pool: generic
 * legal fragments weigh less than rare phrases. Local reranking only - no
 * model call, no model-visible payload growth. */
function buildQueryTermWeights(chunks: KnowledgeChunk[], terms: string[]): Map<string, number> {
  const frequencies = new Map<string, number>(terms.map((term) => [term, 0]));
  for (const chunk of chunks) {
    const haystack = chunkSearchText(chunk);
    for (const term of terms) {
      if (haystack.includes(term)) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
    }
  }
  const population = Math.max(1, chunks.length);
  return new Map(terms.map((term) => {
    const frequency = frequencies.get(term) ?? 0;
    const inverseFrequency = 1 + Math.log((population + 1) / (frequency + 1));
    return [term, Math.max(1, Math.min(4, inverseFrequency))];
  }));
}

interface ScoredChunk {
  chunk: KnowledgeChunk;
  score: number;
  rankReason: string;
  terms: Set<string>;
}

function scoreChunk(
  chunk: KnowledgeChunk,
  lowerQuery: string,
  terms: string[],
  queryTermSet: Set<string>,
  termWeights: Map<string, number>,
  primaryLayer?: KnowledgeLayer,
): ScoredChunk {
  const haystack = chunkSearchText(chunk);
  let score = haystack.includes(lowerQuery) ? 12 : 0;
  const reasons: string[] = [];
  if (score > 0) reasons.push('短语匹配');
  if (primaryLayer && chunk.layer === primaryLayer) {
    score += 8;
    reasons.push('层匹配');
  }
  const matchedTerms = new Set<string>();
  for (const term of terms) {
    const weight = termWeights.get(term) ?? 1;
    let position = haystack.indexOf(term);
    let occurrences = 0;
    while (position >= 0 && occurrences < MAX_TERM_OCCURRENCES_FOR_SCORE) {
      matchedTerms.add(term);
      const repetitionDiscount = occurrences === 0 ? 1 : 0.3;
      score += (term.length >= 4 ? 2.4 : 1.2) * weight * repetitionDiscount;
      occurrences += 1;
      position = haystack.indexOf(term, position + term.length);
    }
  }
  const title = chunk.title.toLowerCase();
  const relativePath = chunk.relativePath.toLowerCase();
  const category = (chunk.category ?? '').toLowerCase();
  const keywords = new Set((chunk.keywords ?? []).map((keyword) => keyword.toLowerCase()));
  const totalTermWeight = terms.reduce((total, term) => total + (termWeights.get(term) ?? 1), 0);
  const matchedTermWeight = [...matchedTerms].reduce((total, term) => total + (termWeights.get(term) ?? 1), 0);
  const coverage = totalTermWeight > 0 ? matchedTermWeight / totalTermWeight : 0;
  if (coverage > 0) {
    score += coverage * 12;
    reasons.push(`覆盖${Math.round(coverage * 100)}%`);
  }
  for (const term of queryTermSet) {
    const fieldWeight = Math.min(2.5, termWeights.get(term) ?? 1);
    if (title.includes(term)) score += 5 * fieldWeight;
    if (relativePath.includes(term)) score += 3 * fieldWeight;
    if (category.includes(term)) score += 4 * fieldWeight;
    if (keywords.has(term)) score += 4 * fieldWeight;
  }
  const vectorScore = cosineScore(queryTermSet, termFrequency(haystack));
  if (vectorScore > 0) {
    score += vectorScore * 18;
    reasons.push('关键词向量');
  }
  const proximity = proximityScore(haystack, terms);
  if (proximity > 0) {
    score += proximity;
    reasons.push('邻近匹配');
  }
  return {
    chunk,
    score,
    rankReason: reasons.slice(0, 3).join(' · ') || '关键词匹配',
    terms: new Set([...matchedTerms, ...keywords].filter((term) => queryTermSet.has(term))),
  };
}

function rerankChunks(entries: ScoredChunk[], limit: number): ScoredChunk[] {
  const selected: ScoredChunk[] = [];
  const documentCounts = new Map<string, number>();
  const remaining = [...entries];
  while (selected.length < limit && remaining.length > 0) {
    let bestIndex = 0;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < remaining.length; i += 1) {
      const entry = remaining[i]!;
      const docPenalty = (documentCounts.get(entry.chunk.documentId) ?? 0) >= MAX_PER_DOCUMENT ? 14 : 0;
      const diversityPenalty = selected.some((item) => item.chunk.category && item.chunk.category === entry.chunk.category) ? 1.5 : 0;
      const mmrPenalty = selected.reduce((total, item) => total + jaccard(item.terms, entry.terms), 0) * 4;
      const adjusted = entry.score - docPenalty - diversityPenalty - mmrPenalty;
      if (adjusted > bestScore) {
        bestScore = adjusted;
        bestIndex = i;
      }
    }
    const [next] = remaining.splice(bestIndex, 1);
    selected.push(next!);
    documentCounts.set(next!.chunk.documentId, (documentCounts.get(next!.chunk.documentId) ?? 0) + 1);
  }
  return selected;
}

function cosineScore(queryTerms: Set<string>, frequencies: Map<string, number>): number {
  if (queryTerms.size === 0 || frequencies.size === 0) return 0;
  let dot = 0;
  let docMagnitude = 0;
  for (const value of frequencies.values()) docMagnitude += value * value;
  for (const term of queryTerms) dot += frequencies.get(term) ?? 0;
  return dot / (Math.sqrt(queryTerms.size) * Math.sqrt(docMagnitude || 1));
}

function proximityScore(text: string, terms: string[]): number {
  const positions = terms.map((term) => text.indexOf(term)).filter((position) => position >= 0);
  if (positions.length < 2) return 0;
  const spread = Math.max(...positions) - Math.min(...positions);
  if (spread <= 120) return 6;
  if (spread <= 360) return 3;
  return 1;
}

function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 || right.size === 0) return 0;
  let intersection = 0;
  for (const term of left) if (right.has(term)) intersection += 1;
  return intersection / (left.size + right.size - intersection);
}

function termFrequency(text: string): Map<string, number> {
  const result = new Map<string, number>();
  for (const term of queryTerms(text, MAX_DOCUMENT_TERMS)) {
    result.set(term, (result.get(term) ?? 0) + 1);
  }
  return result;
}

function makeSnippet(content: string, lowerQuery: string, terms: string[]): string {
  const lower = content.toLowerCase();
  let at = lower.indexOf(lowerQuery);
  if (at < 0) {
    at = terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0).sort((a, b) => a - b)[0] ?? 0;
  }
  const start = Math.max(0, at - 120);
  const end = Math.min(content.length, at + 360);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < content.length ? '...' : '';
  return `${prefix}${content.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`;
}

function queryTerms(query: string, maxTerms = MAX_QUERY_TERMS): string[] {
  const lower = query.toLowerCase();
  const terms = new Set<string>();
  for (const term of lower.split(/[^a-z0-9_]+/).filter((part) => part.length > 1)) {
    terms.add(term);
  }
  const cjk = lower.match(/[\u3400-\u9fff]{2,}/g) ?? [];
  for (const text of cjk) {
    if (text.length <= 12) terms.add(text);
    // Longer Chinese n-grams carry more legal meaning; add them before bigrams
    // so the bounded query-term budget cannot be consumed by generic fragments.
    for (let size = Math.min(4, text.length); size >= 2; size -= 1) {
      for (let i = 0; i <= text.length - size; i += 1) {
        terms.add(text.slice(i, i + size));
      }
    }
  }
  return [...terms]
    .filter((term) => !STOP_WORDS.has(term))
    .slice(0, Math.max(1, maxTerms));
}

function extractKeywords(text: string, limit: number): string[] {
  return [...termFrequency(text).entries()]
    .filter(([term]) => term.length >= 2 && !STOP_WORDS.has(term))
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, limit)
    .map(([term]) => term);
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from',
  '以及', '或者', '可以', '应当', '进行', '相关', '文件', '材料', '内容',
]);

function inferCategory(filePath: string, relativePath: string, content: string): string {
  const folder = dirname(relativePath).replaceAll('\\', '/');
  if (folder && folder !== '.') return folder;
  return classifyKnowledgeFile(basename(filePath), relativePath, content.slice(0, 2000)).category;
}

function inferTags(filePath: string, relativePath: string, content: string, category: string, keywords: string[]): string[] {
  const ext = extname(filePath).toLowerCase().replace(/^\./, '');
  const tags = new Set<string>([category, ext, ...keywords.slice(0, 6)]);
  const text = `${relativePath}\n${content}`.toLowerCase();
  if (/民法典|公司法|劳动法|刑法|行政|司法解释|法规|条例/.test(text)) tags.add('法规');
  if (/合同|协议|条款|违约|解除|履行/.test(text)) tags.add('合同');
  if (/起诉|答辩|证据|仲裁|诉讼|庭审|判决|裁定/.test(text)) tags.add('诉讼');
  if (/案例|判例|裁判|指导案例/.test(text)) tags.add('案例');
  return [...tags].filter(Boolean).slice(0, 20);
}

function uniqueCategories(categories: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const category of categories) {
    const normalized = normalizeCategory(category);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function normalizeCategory(category: string): string {
  return normalizeRelativePath(category).split('/').at(-1)?.trim().slice(0, 40) ?? '';
}

function joinKnowledgeRelative(base: string, child: string): string {
  return normalizeRelativePath([base, child].filter(Boolean).join('/'));
}

function normalizeRelativePath(path: string): string {
  return path
    .replaceAll('\\', '/')
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part && part !== '.')
    .join('/');
}

function knowledgeSearchRelativePath(chunk: KnowledgeChunk, managedRoot: string): string {
  if (isInside(chunk.path, managedRoot)) {
    return normalizeRelativePath(relative(managedRoot, chunk.path));
  }
  return normalizeRelativePath(chunk.relativePath);
}

function normalizeText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\r\n/g, '\n').replace(/\u0000/g, '');
}

function titleFromPath(path: string): string {
  return basename(path, extname(path)).replace(/[-_]+/g, ' ').trim() || basename(path);
}

function hashId(value: string): string {
  return `kb_${createHash('sha1').update(value).digest('hex').slice(0, 16)}`;
}

function isInside(path: string, root: string): boolean {
  const rel = relative(root, path);
  return Boolean(rel) && !rel.startsWith('..');
}

function ancestors(start: string, limit: number): string[] {
  const result: string[] = [];
  let current = resolve(start);
  for (let i = 0; i < limit; i += 1) {
    result.push(current);
    const parent = resolve(current, '..');
    if (parent === current) break;
    current = parent;
  }
  return result;
}
