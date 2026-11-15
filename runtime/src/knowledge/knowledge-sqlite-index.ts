/**
 * SQLite FTS5 candidate-recall index for large libraries (port of the original
 * knowledge-sqlite-index.js onto better-sqlite3, which this runtime already
 * carries). SQLite only narrows the recall pool - final ranking stays in the
 * in-memory scorer (scores/order byte-compatible with the memory path).
 */
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type Database from 'better-sqlite3';
import type { KnowledgeChunk, KnowledgeDocument, KnowledgeLayer } from './contracts.js';
import { KNOWLEDGE_INDEX_SCHEMA_VERSION, KNOWLEDGE_RETRIEVER_VERSION, type StructuredChunk } from './knowledge-structured-chunker.js';

export interface SqliteSearchInput {
  query: string;
  limit: number;
  layers?: KnowledgeLayer[];
  pathPrefix?: string;
}

export interface SqliteDiagnostics {
  syncedAt: string;
  roots: string[];
  skippedCount: number;
  candidateFileCount: number;
  attemptedFileCount: number;
  failedFileCount: number;
  truncatedFileCount: number;
  documentCount: number;
  chunkCount: number;
  revision: string;
  backend: 'sqlite-fts5';
  retrieverVersion: string;
}

export interface SyncMetadata {
  syncedAt: string;
  roots: string[];
  skippedCount: number;
  candidateFileCount: number;
  attemptedFileCount: number;
  failedFileCount: number;
  truncatedFileCount: number;
}

export class KnowledgeSqliteIndex {
  private readonly sqlitePath: string;
  private readonly readyPromise: Promise<void>;
  private db: Database.Database | null = null;
  private ftsTokenizer: 'trigram' | 'unicode61' = 'trigram';

  constructor(rootDir: string) {
    this.sqlitePath = resolve(join(rootDir, 'knowledge.sqlite3'));
    this.readyPromise = this.initialize(rootDir);
  }

  async ready(): Promise<void> {
    await this.readyPromise;
  }

  close(): void {
    try {
      this.db?.close();
    } finally {
      this.db = null;
    }
  }

  async upsertDocument(document: KnowledgeDocument, chunks: StructuredChunk[]): Promise<void> {
    const db = await this.database();
    const transaction = db.transaction(() => {
      const oldChunkIds = db.prepare('SELECT id FROM chunks WHERE document_id = ?').all(document.id) as { id: string }[];
      const deleteFts = db.prepare('DELETE FROM chunks_fts WHERE chunk_id = ?');
      for (const row of oldChunkIds) deleteFts.run(row.id);
      db.prepare('DELETE FROM chunks WHERE document_id = ?').run(document.id);
      db.prepare(`
        INSERT INTO documents (
          id, title, path, source_root, relative_path, category, tags_json,
          keywords_json, extension, size_bytes, updated_at, layer,
          document_hash, source_mtime_ms, indexed_at
        ) VALUES (
          @id, @title, @path, @sourceRoot, @relativePath, @category, @tagsJson,
          @keywordsJson, @extension, @sizeBytes, @updatedAt, @layer,
          @documentHash, @sourceMtimeMs, @indexedAt
        )
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title, path = excluded.path, source_root = excluded.source_root,
          relative_path = excluded.relative_path, category = excluded.category,
          tags_json = excluded.tags_json, keywords_json = excluded.keywords_json,
          extension = excluded.extension, size_bytes = excluded.size_bytes,
          updated_at = excluded.updated_at, layer = excluded.layer,
          document_hash = excluded.document_hash, source_mtime_ms = excluded.source_mtime_ms,
          indexed_at = excluded.indexed_at
      `).run({
        id: document.id,
        title: document.title,
        path: document.path,
        sourceRoot: document.sourceRoot,
        relativePath: document.relativePath,
        category: document.category ?? null,
        tagsJson: JSON.stringify(document.tags ?? []),
        keywordsJson: JSON.stringify(document.keywords ?? []),
        extension: document.extension,
        sizeBytes: document.sizeBytes,
        updatedAt: document.updatedAt,
        layer: document.layer ?? null,
        documentHash: '',
        sourceMtimeMs: 0,
        indexedAt: document.updatedAt,
      });
      const insertChunk = db.prepare(`
        INSERT INTO chunks (
          id, document_id, chunk_index, title, path, relative_path, category,
          tags_json, keywords_json, content, layer, document_hash, chunk_hash,
          provenance_id, heading_path_json, article_number, char_start, char_end,
          chunker_version
        ) VALUES (
          @id, @documentId, @chunkIndex, @title, @path, @relativePath, @category,
          @tagsJson, @keywordsJson, @content, @layer, @documentHash, @chunkHash,
          @provenanceId, @headingPathJson, @articleNumber, @charStart, @charEnd,
          @chunkerVersion
        )
      `);
      const insertFts = db.prepare(`
        INSERT INTO chunks_fts (
          chunk_id, title, relative_path, category, keywords,
          heading_path, article_number, content
        ) VALUES (
          @chunkId, @title, @relativePath, @category, @keywords,
          @headingPath, @articleNumber, @content
        )
      `);
      for (const chunk of chunks) {
        insertChunk.run({
          id: chunk.id,
          documentId: chunk.documentId,
          chunkIndex: chunk.chunkIndex ?? 0,
          title: chunk.title,
          path: chunk.path,
          relativePath: chunk.relativePath,
          category: chunk.category ?? null,
          tagsJson: JSON.stringify(chunk.tags ?? []),
          keywordsJson: JSON.stringify(chunk.keywords ?? []),
          content: chunk.content,
          layer: chunk.layer ?? null,
          documentHash: chunk.documentHash ?? '',
          chunkHash: chunk.chunkHash ?? '',
          provenanceId: chunk.provenanceId ?? '',
          headingPathJson: JSON.stringify(chunk.headingPath ?? []),
          articleNumber: chunk.articleNumber ?? null,
          charStart: chunk.charStart ?? 0,
          charEnd: chunk.charEnd ?? chunk.content.length,
          chunkerVersion: chunk.chunkerVersion ?? '',
        });
        insertFts.run({
          chunkId: chunk.id,
          title: chunk.title,
          relativePath: chunk.relativePath,
          category: chunk.category ?? '',
          keywords: (chunk.keywords ?? []).join(' '),
          headingPath: (chunk.headingPath ?? []).join(' > '),
          articleNumber: chunk.articleNumber ?? '',
          content: chunk.content,
        });
      }
    });
    transaction();
  }

  async deleteDocumentsNotIn(documentIds: string[]): Promise<number> {
    const db = await this.database();
    const keep = new Set(documentIds);
    const rows = db.prepare('SELECT id FROM documents').all() as { id: string }[];
    let deleted = 0;
    for (const row of rows) {
      if (keep.has(row.id)) continue;
      const oldChunkIds = db.prepare('SELECT id FROM chunks WHERE document_id = ?').all(row.id) as { id: string }[];
      const transaction = db.transaction(() => {
        const deleteFts = db.prepare('DELETE FROM chunks_fts WHERE chunk_id = ?');
        for (const chunkRow of oldChunkIds) deleteFts.run(chunkRow.id);
        db.prepare('DELETE FROM chunks WHERE document_id = ?').run(row.id);
        db.prepare('DELETE FROM documents WHERE id = ?').run(row.id);
      });
      transaction();
      deleted += 1;
    }
    return deleted;
  }

  async searchCandidates(input: SqliteSearchInput): Promise<KnowledgeChunk[]> {
    const db = await this.database();
    const limit = Math.max(1, Math.min(500, Math.floor(input.limit)));
    const filters = buildFilters(input.layers, input.pathPrefix);
    const ftsQuery = buildFtsQuery(input.query, this.ftsTokenizer);
    interface ChunkRow {
      id: string; document_id: string; title: string; path: string; relative_path: string;
      category: string | null; tags_json: string; keywords_json: string; content: string; layer: string | null;
    }
    let rows: ChunkRow[] = [];
    if (ftsQuery) {
      try {
        rows = db.prepare(`
          SELECT c.*
          FROM chunks_fts
          JOIN chunks c ON c.id = chunks_fts.chunk_id
          WHERE chunks_fts MATCH @match
          ${filters.sql}
          ORDER BY bm25(chunks_fts) ASC
          LIMIT @limit
        `).all({ match: ftsQuery, limit, ...filters.params }) as ChunkRow[];
      } catch {
        rows = [];
      }
    }
    if (rows.length === 0) {
      const like = `%${escapeLike(input.query.trim().toLowerCase())}%`;
      rows = db.prepare(`
        SELECT c.*
        FROM chunks c
        WHERE (
          lower(c.title) LIKE @like ESCAPE '\\'
          OR lower(c.relative_path) LIKE @like ESCAPE '\\'
          OR lower(c.category) LIKE @like ESCAPE '\\'
          OR lower(c.content) LIKE @like ESCAPE '\\'
        )
        ${filters.sql}
        ORDER BY c.rowid ASC
        LIMIT @limit
      `).all({ like, limit, ...filters.params }) as ChunkRow[];
    }
    return rows.map(chunkFromRow);
  }

  async setSyncMetadata(metadata: SyncMetadata): Promise<void> {
    const db = await this.database();
    const statement = db.prepare(`
      INSERT INTO knowledge_meta(key, value)
      VALUES(@key, @value)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);
    const transaction = db.transaction(() => {
      for (const [key, value] of Object.entries(metadata)) {
        statement.run({ key, value: JSON.stringify(value) });
      }
      statement.run({ key: 'schemaVersion', value: JSON.stringify(KNOWLEDGE_INDEX_SCHEMA_VERSION) });
      statement.run({ key: 'retrieverVersion', value: JSON.stringify(KNOWLEDGE_RETRIEVER_VERSION) });
    });
    transaction();
  }

  async recomputeRevision(): Promise<string> {
    const db = await this.database();
    const rows = db.prepare('SELECT relative_path, document_hash FROM documents ORDER BY relative_path ASC').all() as { relative_path: string; document_hash: string }[];
    const hash = createHash('sha256');
    for (const row of rows) hash.update(`${row.relative_path}\u0000${row.document_hash}\u0000`);
    const revision = hash.digest('hex');
    this.setMeta(db, 'revision', revision);
    return revision;
  }

  async diagnostics(): Promise<SqliteDiagnostics> {
    const db = await this.database();
    const documentCount = (db.prepare('SELECT count(*) AS count FROM documents').get() as { count: number }).count;
    const chunkCount = (db.prepare('SELECT count(*) AS count FROM chunks').get() as { count: number }).count;
    return {
      syncedAt: this.getMeta(db, 'syncedAt', ''),
      roots: this.getMeta(db, 'roots', []),
      skippedCount: this.getMeta(db, 'skippedCount', 0),
      candidateFileCount: this.getMeta(db, 'candidateFileCount', documentCount),
      attemptedFileCount: this.getMeta(db, 'attemptedFileCount', documentCount),
      failedFileCount: this.getMeta(db, 'failedFileCount', 0),
      truncatedFileCount: this.getMeta(db, 'truncatedFileCount', 0),
      documentCount,
      chunkCount,
      revision: this.getMeta(db, 'revision', ''),
      backend: 'sqlite-fts5',
      retrieverVersion: KNOWLEDGE_RETRIEVER_VERSION,
    };
  }

  private async initialize(rootDir: string): Promise<void> {
    await mkdir(rootDir, { recursive: true });
    const sqlite = await import('better-sqlite3');
    const Database = sqlite.default;
    this.db = new Database(this.sqlitePath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('temp_store = MEMORY');
    this.migrate(this.db);
  }

  private migrate(db: Database.Database): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS knowledge_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        source_root TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        category TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        keywords_json TEXT NOT NULL DEFAULT '[]',
        extension TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        layer TEXT,
        document_hash TEXT NOT NULL,
        source_mtime_ms REAL NOT NULL,
        indexed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS documents_relative_path_idx ON documents(relative_path);
      CREATE INDEX IF NOT EXISTS documents_hash_idx ON documents(document_hash);

      CREATE TABLE IF NOT EXISTS chunks (
        rowid INTEGER PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        chunk_index INTEGER NOT NULL,
        title TEXT NOT NULL,
        path TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        category TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        keywords_json TEXT NOT NULL DEFAULT '[]',
        content TEXT NOT NULL,
        layer TEXT,
        document_hash TEXT NOT NULL,
        chunk_hash TEXT NOT NULL,
        provenance_id TEXT NOT NULL,
        heading_path_json TEXT NOT NULL DEFAULT '[]',
        article_number TEXT,
        char_start INTEGER NOT NULL,
        char_end INTEGER NOT NULL,
        chunker_version TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chunks_document_idx ON chunks(document_id, chunk_index);
      CREATE INDEX IF NOT EXISTS chunks_relative_path_idx ON chunks(relative_path);
      CREATE INDEX IF NOT EXISTS chunks_layer_idx ON chunks(layer);
      CREATE INDEX IF NOT EXISTS chunks_provenance_idx ON chunks(provenance_id);
    `);
    try {
      db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
          chunk_id UNINDEXED,
          title,
          relative_path,
          category,
          keywords,
          heading_path,
          article_number,
          content,
          tokenize='trigram'
        );
      `);
      this.ftsTokenizer = 'trigram';
    } catch {
      db.exec('DROP TABLE IF EXISTS chunks_fts;');
      db.exec(`
        CREATE VIRTUAL TABLE chunks_fts USING fts5(
          chunk_id UNINDEXED,
          title,
          relative_path,
          category,
          keywords,
          heading_path,
          article_number,
          content,
          tokenize='unicode61'
        );
      `);
      this.ftsTokenizer = 'unicode61';
    }
    this.setMeta(db, 'schemaVersion', KNOWLEDGE_INDEX_SCHEMA_VERSION);
    this.setMeta(db, 'retrieverVersion', KNOWLEDGE_RETRIEVER_VERSION);
    this.setMeta(db, 'ftsTokenizer', this.ftsTokenizer);
  }

  private async database(): Promise<Database.Database> {
    await this.ready();
    if (!this.db) throw new Error('knowledge SQLite index is unavailable');
    return this.db;
  }

  private setMeta(db: Database.Database, key: string, value: unknown): void {
    db.prepare(`
      INSERT INTO knowledge_meta(key, value)
      VALUES(?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(key, JSON.stringify(value));
  }

  private getMeta<T>(db: Database.Database, key: string, fallback: T): T {
    const row = db.prepare('SELECT value FROM knowledge_meta WHERE key = ?').get(key) as { value: string } | undefined;
    if (!row) return fallback;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return fallback;
    }
  }
}

function chunkFromRow(row: {
  id: string; document_id: string; title: string; path: string; relative_path: string;
  category: string | null; tags_json: string; keywords_json: string; content: string; layer: string | null;
}): KnowledgeChunk {
  const layer = row.layer && (row.layer === 'principle' || row.layer === 'architecture' || row.layer === 'standard' || row.layer === 'implementation' || row.layer === 'experience')
    ? (row.layer as KnowledgeLayer)
    : undefined;
  return {
    id: row.id,
    documentId: row.document_id,
    title: row.title,
    path: row.path,
    relativePath: row.relative_path,
    ...(row.category ? { category: row.category } : {}),
    tags: parseStringArray(row.tags_json),
    keywords: parseStringArray(row.keywords_json),
    content: row.content,
    ...(layer ? { layer } : {}),
  };
}

function parseStringArray(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function buildFilters(layers?: KnowledgeLayer[], pathPrefix?: string): { sql: string; params: Record<string, unknown> } {
  const where: string[] = [];
  const params: Record<string, unknown> = {};
  const normalizedLayers = [...new Set((layers ?? []).filter(Boolean))];
  if (normalizedLayers.length > 0) {
    const placeholders = normalizedLayers.map((_, index) => `@layer${index}`);
    where.push(`(c.layer IS NULL OR c.layer IN (${placeholders.join(', ')}))`);
    normalizedLayers.forEach((layer, index) => {
      params[`layer${index}`] = layer;
    });
  }
  const prefix = pathPrefix?.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  if (prefix) {
    where.push(`(c.relative_path = @pathPrefix OR c.relative_path LIKE @pathPrefixLike ESCAPE '\\')`);
    params.pathPrefix = prefix;
    params.pathPrefixLike = `${escapeLike(prefix)}/%`;
  }
  return {
    sql: where.length ? `AND ${where.join(' AND ')}` : '',
    params,
  };
}

function buildFtsQuery(query: string, tokenizer: 'trigram' | 'unicode61'): string {
  const normalized = query.normalize('NFKC').toLowerCase();
  const matches = normalized.match(/[\p{L}\p{N}_]{2,}/gu) ?? [];
  const terms = [...new Set(matches)]
    .filter((term) => tokenizer === 'unicode61' || [...term].length >= 3)
    .slice(0, 12);
  return terms.map((term) => `"${term.replaceAll('"', '""')}"`).join(' OR ');
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}
