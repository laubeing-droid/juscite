/**
 * Materials SQLite database DDL, connection setup, signal helpers, query expansion,
 * and IngestionSource / IngestionJob CRUD (A1256).
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { normalizeKsConfig } from '../ks-host.mjs';
import { setupDerived } from '../derived.mjs';
import { FTS_DDL } from '../upstream/knowledge-store-ref/main/knowledge/retrieval/ftsSchema.shared.js';
import { generateId } from '../upstream/knowledge-store-ref/main/utils/id.js';
import { setPausedStateDatabase, MATERIAL_INDEX_STATE_DDL } from '../upstream/knowledge-store-ref/main/indexing/indexingPausedState.js';
import { setIndexingCompletionStateWriter } from '../upstream/knowledge-store-ref/main/indexing/indexingCompletionNotifier.js';
import { DENSE_DIMENSIONS, DENSE_MODEL_ID, namedError } from './shared.js';

export const MATERIAL_MODEL_ID = DENSE_MODEL_ID;
export const MATERIAL_MODEL_REGISTRATION_ID = 'bge-m3-sparse';
export const MATERIAL_DIMENSIONS = DENSE_DIMENSIONS;
export const ENCODE_MAX_TEXTS = 16;
export const ENCODE_MAX_TOKENS = 512;
export const VECTOR_ROOT_DIR = 'material-vectors';
export const MATERIAL_JOB_ERROR_MAX = 5000;
export const MATERIAL_JOB_RECONCILE_CAP = 50;
export const MATERIAL_JOB_STALE_MS = 5 * 60_000;

const MATERIAL_JOBS_DDL = `
CREATE TABLE IF NOT EXISTS material_jobs(
 id TEXT PRIMARY KEY,case_id TEXT NOT NULL,kind TEXT NOT NULL DEFAULT 'ingest',
 status TEXT NOT NULL,attempt INTEGER NOT NULL DEFAULT 1,stage TEXT NOT NULL DEFAULT '',
 code TEXT,message TEXT,last_progress_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_material_jobs_status ON material_jobs(status,last_progress_at);
CREATE TABLE IF NOT EXISTS material_job_steps(
 job_id TEXT NOT NULL REFERENCES material_jobs(id) ON DELETE CASCADE,
 name TEXT NOT NULL,seq INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',
 attempt INTEGER NOT NULL DEFAULT 1,code TEXT,message TEXT,
 progress INTEGER NOT NULL DEFAULT 0,total INTEGER NOT NULL DEFAULT 0,
 updated_at INTEGER NOT NULL,PRIMARY KEY(job_id,name));
CREATE INDEX IF NOT EXISTS idx_material_steps_job ON material_job_steps(job_id);`;

export const INGESTION_DDL = `
CREATE TABLE IF NOT EXISTS ingestion_source(
 id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,type TEXT NOT NULL DEFAULT 'manual',
 config_ref TEXT,active INTEGER NOT NULL DEFAULT 1,creator TEXT NOT NULL DEFAULT 'local',
 note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ingestion_job(
 id TEXT PRIMARY KEY,source_id TEXT NOT NULL,batch_id TEXT NOT NULL,
 doc_owner TEXT NOT NULL DEFAULT 'local',doc_id TEXT NOT NULL,filename TEXT NOT NULL DEFAULT '',
 version TEXT NOT NULL DEFAULT '1',pages INTEGER,bytes INTEGER,status TEXT NOT NULL DEFAULT 'queued',
 started_at TEXT,finished_at TEXT,duration_ms INTEGER,error TEXT,attempt INTEGER NOT NULL DEFAULT 1,
 is_derived INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ingestion_job_source ON ingestion_job(source_id, status);
CREATE INDEX IF NOT EXISTS idx_ingestion_job_batch ON ingestion_job(batch_id);`;

const PROPOSED_DDL = `
CREATE TABLE IF NOT EXISTS knowledge_documents(
 id TEXT PRIMARY KEY,case_id TEXT NOT NULL,title TEXT NOT NULL,source_type TEXT NOT NULL,
 source_file_path TEXT,source_file_name TEXT,file_hash TEXT,mime_type TEXT,document_type TEXT,
 document_category TEXT,document_date INTEGER,parties TEXT,metadata_status TEXT,metadata_confidence INTEGER,
 status TEXT NOT NULL DEFAULT 'pending',pdf_text_quality TEXT,ocr_status TEXT,current_index_version TEXT,
 chunk_count INTEGER DEFAULT 0,file_size INTEGER,indexed_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
 source_document_id TEXT NOT NULL DEFAULT '',source_revision TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_documents_case_status ON knowledge_documents(case_id,status);
CREATE TABLE IF NOT EXISTS knowledge_chunks(
 id TEXT PRIMARY KEY,document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
 case_id TEXT NOT NULL,index_version TEXT,chunk_index INTEGER NOT NULL,content TEXT NOT NULL,chunk_type TEXT NOT NULL,
 parent_chunk_id TEXT,is_parent INTEGER NOT NULL DEFAULT 0,prev_chunk_id TEXT,next_chunk_id TEXT,token_count INTEGER,
 metadata TEXT,created_at INTEGER NOT NULL,heading_path TEXT,article_number TEXT,char_start INTEGER);
CREATE INDEX IF NOT EXISTS idx_chunks_document_version ON knowledge_chunks(document_id,index_version);
CREATE INDEX IF NOT EXISTS idx_chunks_case_id ON knowledge_chunks(case_id);
CREATE TABLE IF NOT EXISTS knowledge_chunk_positions(
 id TEXT PRIMARY KEY,chunk_id TEXT NOT NULL REFERENCES knowledge_chunks(id) ON DELETE CASCADE,
 document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,index_version TEXT,
 locator_type TEXT NOT NULL,page_number INTEGER,paragraph_index INTEGER,line_start INTEGER,line_end INTEGER,
 sheet_name TEXT,cell_range TEXT,anchor_text TEXT,preview_text TEXT,bbox TEXT,content_source TEXT,
 processing_mode TEXT,degradation_reason TEXT,capability_summary TEXT,created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_positions_chunk_id ON knowledge_chunk_positions(chunk_id);
CREATE TABLE IF NOT EXISTS material_vector_generations(
 case_id TEXT NOT NULL,generation TEXT NOT NULL,model_id TEXT NOT NULL,dimensions INTEGER NOT NULL,
 root_path TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(case_id,generation));
CREATE TABLE IF NOT EXISTS material_active_vectors(case_id TEXT PRIMARY KEY,generation TEXT NOT NULL);`;

const CRIMINAL_FINANCE_TERMS = [
  [/保证金|押金|担保款|[万萬亿億]?[元圆圓]/u, ['保证金', '押金', '担保款']],
  [/辩解|辩称|供述/u, ['辩解', '辩称', '供述']],
  [/审批|批准|授权/u, ['审批', '批准', '授权']],
];

export function queryExpand(query, scenario) {
  const additions = scenario === 'criminal-finance'
    ? CRIMINAL_FINANCE_TERMS.flatMap(([pat, terms]) => (pat.test(query) ? terms.filter((t) => !query.includes(t)) : []))
    : [];
  return { query, expandedQuery: additions.length ? [query, ...additions].join(' ') : query, applied: additions.length > 0 };
}

export function chunkPage(positions = []) {
  const pages = new Set(positions.filter(Boolean).map((p) => p.pageNumber));
  const [page] = pages;
  return pages.size === 1 && Number.isSafeInteger(page) && page > 0 ? page : null;
}

export function materialSignal({ signal, deadlineAt }) {
  if (deadlineAt == null) return signal;
  if (typeof deadlineAt !== 'number' || !Number.isFinite(deadlineAt)) {
    throw namedError('materials_deadline_invalid', 'deadlineAt 须为毫秒时间戳', 422);
  }
  const remaining = deadlineAt - Date.now();
  if (remaining <= 0) throw namedError('materials_deadline_exceeded', '检索时限已到', 408);
  const timeout = AbortSignal.timeout(Math.min(Math.ceil(remaining), 2147483647));
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export async function beforeMaterialAbort(work, signal) {
  if (!signal) return work;
  let abort;
  try {
    return await Promise.race([work, new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    })]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

export function openMaterialsDatabase(config = {}) {
  const { dataDir } = normalizeKsConfig(config);
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(resolve(dataDir, 'material-index.db'));
  db.exec(PROPOSED_DDL);
  setupDerived(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    const cols = new Set(db.prepare('PRAGMA table_info(knowledge_chunks)').all().map((r) => r.name));
    for (const [name, type] of [['heading_path', 'TEXT'], ['article_number', 'TEXT'], ['char_start', 'INTEGER']]) {
      if (!cols.has(name)) db.exec(`ALTER TABLE knowledge_chunks ADD COLUMN ${name} ${type}`);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  db.exec(FTS_DDL);
  db.exec(MATERIAL_INDEX_STATE_DDL);
  db.exec(MATERIAL_JOBS_DDL);
  db.exec(INGESTION_DDL);
  setPausedStateDatabase(db);
  setIndexingCompletionStateWriter(() => {
    db.prepare(`INSERT INTO material_index_state(case_id,paused,reason,updated_at)
      VALUES('__plugin__last_completion__',0,'indexing_completed',?)
      ON CONFLICT(case_id) DO UPDATE SET reason='indexing_completed', updated_at=excluded.updated_at`).run(Date.now());
  });
  return db;
}

export function createSerialQueue() {
  let tail = Promise.resolve();
  return {
    run(task) {
      const next = tail.then(task, task);
      tail = next.catch(() => undefined);
      return next;
    },
  };
}

function resolveIngestionDb(target) {
  if (target && typeof target.prepare === 'function') {
    target.exec(INGESTION_DDL);
    return { db: target, close: () => {} };
  }
  if (target && typeof target.scanDatabase === 'function') {
    const d = target.scanDatabase();
    d.exec(INGESTION_DDL);
    return { db: d, close: () => {} };
  }
  const db = openMaterialsDatabase(typeof target === 'string' ? { dataDir: target } : (target ?? {}));
  return { db, close: () => db.close() };
}

function mapSourceRow(r) {
  if (!r) return null;
  return {
    id: r.id, name: r.name, type: r.type, config_ref: r.config_ref ?? null, active: Boolean(r.active),
    creator: r.creator, note: r.note ?? '', created_at: r.created_at, updated_at: r.updated_at,
  };
}

function mapIngestionJobRow(r) {
  if (!r) return null;
  return {
    id: r.id, source_id: r.source_id, batch_id: r.batch_id, doc_owner: r.doc_owner, doc_id: r.doc_id,
    filename: r.filename ?? '', version: r.version ?? '1',
    pages: r.pages == null ? null : Number(r.pages), bytes: r.bytes == null ? null : Number(r.bytes),
    status: r.status, started_at: r.started_at ?? null, finished_at: r.finished_at ?? null,
    duration_ms: r.duration_ms == null ? null : Number(r.duration_ms), error: r.error ?? null,
    attempt: Number(r.attempt ?? 1), is_derived: Boolean(r.is_derived),
    retryable: r.status === 'failed' || r.status === 'interrupted',
    created_at: r.created_at, updated_at: r.updated_at,
  };
}

export function registerIngestionSource(target, input = {}) {
  const name = String(input?.name ?? '').trim();
  if (!name) throw namedError('ingestion_source_name_required', '来源名称 name 必填', 400);
  const { db, close } = resolveIngestionDb(target);
  try {
    if (db.prepare('SELECT id FROM ingestion_source WHERE name = ?').get(name)) {
      throw namedError('ingestion_source_conflict', `摄取来源名称已存在：${name}`, 409);
    }
    const now = new Date().toISOString();
    const id = input.id ? String(input.id).trim() : `src_${generateId()}`;
    const configRef = input.config_ref ?? input.configRef ?? null;
    db.prepare(`INSERT INTO ingestion_source(id,name,type,config_ref,active,creator,note,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(
      id, name, String(input.type ?? 'manual').trim() || 'manual',
      configRef == null ? null : String(configRef), input.active === false ? 0 : 1,
      String(input.creator ?? 'local').trim() || 'local', String(input.note ?? '').trim(), now, now,
    );
    return mapSourceRow(db.prepare('SELECT * FROM ingestion_source WHERE id = ?').get(id));
  } finally { close(); }
}

export function listIngestionSources(target, { activeOnly = false } = {}) {
  const { db, close } = resolveIngestionDb(target);
  try {
    const sql = activeOnly
      ? 'SELECT * FROM ingestion_source WHERE active = 1 ORDER BY created_at DESC, name ASC'
      : 'SELECT * FROM ingestion_source ORDER BY created_at DESC, name ASC';
    return db.prepare(sql).all().map(mapSourceRow);
  } finally { close(); }
}

export function setSourceActive(target, idOrName, active) {
  const key = String(idOrName ?? '').trim();
  if (!key) throw namedError('ingestion_source_id_required', '来源 id 或 name 必填', 400);
  const { db, close } = resolveIngestionDb(target);
  try {
    const info = db.prepare('UPDATE ingestion_source SET active = ?, updated_at = ? WHERE id = ? OR name = ?')
      .run(active ? 1 : 0, new Date().toISOString(), key, key);
    if (Number(info.changes) === 0) throw namedError('ingestion_source_not_found', `未找到摄取来源：${key}`, 404);
    return mapSourceRow(db.prepare('SELECT * FROM ingestion_source WHERE id = ? OR name = ?').get(key, key));
  } finally { close(); }
}

export function recordIngestionJob(target, input = {}) {
  const sourceId = String(input.source_id ?? input.sourceId ?? '').trim();
  if (!sourceId) throw namedError('ingestion_job_source_required', 'sourceId 必填', 400);
  const { db, close } = resolveIngestionDb(target);
  try {
    const now = new Date().toISOString();
    const id = input.id ? String(input.id).trim() : `job_${generateId()}`;
    const startedAt = input.started_at ?? input.startedAt ?? null;
    const finishedAt = input.finished_at ?? input.finishedAt ?? null;
    const durationMs = input.duration_ms ?? input.durationMs
      ?? (startedAt && finishedAt ? Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt)) : null);
    db.prepare(`INSERT INTO ingestion_job(
      id,source_id,batch_id,doc_owner,doc_id,filename,version,pages,bytes,
      status,started_at,finished_at,duration_ms,error,attempt,is_derived,created_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`).run(
      id, sourceId, String(input.batch_id ?? input.batchId ?? `batch_${generateId()}`),
      String(input.doc_owner ?? input.docOwner ?? 'local'), String(input.doc_id ?? input.docId ?? id),
      String(input.filename ?? ''), String(input.version ?? '1'),
      input.pages == null ? null : Number(input.pages), input.bytes == null ? null : Number(input.bytes),
      String(input.status ?? 'queued'), startedAt, finishedAt, durationMs,
      input.error == null ? null : String(input.error), input.is_derived || input.isDerived ? 1 : 0, now, now,
    );
    return mapIngestionJobRow(db.prepare('SELECT * FROM ingestion_job WHERE id = ?').get(id));
  } finally { close(); }
}

export function listIngestionJobs(target, { sourceId, status, owner, page = 1, pageSize = 20 } = {}) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeSize = Math.max(1, Math.min(200, Number(pageSize) || 20));
  const { db, close } = resolveIngestionDb(target);
  try {
    const where = [];
    const params = [];
    if (sourceId) { where.push('source_id = ?'); params.push(String(sourceId)); }
    if (status) { where.push('status = ?'); params.push(String(status)); }
    if (owner) { where.push('doc_owner = ?'); params.push(String(owner)); }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM ingestion_job ${clause}`).get(...params)?.n ?? 0);
    const originalDocCount = Number(db.prepare(`SELECT COUNT(*) AS n FROM ingestion_job ${clause ? clause + ' AND' : 'WHERE'} is_derived = 0`).get(...params)?.n ?? 0);
    const derivedCount = Number(db.prepare(`SELECT COUNT(*) AS n FROM ingestion_job ${clause ? clause + ' AND' : 'WHERE'} is_derived = 1`).get(...params)?.n ?? 0);
    const items = db.prepare(`SELECT * FROM ingestion_job ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, safeSize, (safePage - 1) * safeSize).map(mapIngestionJobRow);
    return { items, total, page: safePage, pageSize: safeSize, originalDocCount, derivedCount };
  } finally { close(); }
}

export function retryIngestionJob(target, jobId) {
  const id = String(jobId ?? '').trim();
  if (!id) throw namedError('ingestion_job_id_required', 'jobId 必填', 400);
  const { db, close } = resolveIngestionDb(target);
  try {
    const row = db.prepare('SELECT * FROM ingestion_job WHERE id = ?').get(id);
    if (!row) throw namedError('ingestion_job_not_found', `未找到摄取作业：${id}`, 404);
    if (row.status !== 'failed' && row.status !== 'interrupted') {
      throw namedError('ingestion_job_not_retryable', `仅失败或中断的作业可重试（当前状态：${row.status}）`, 409);
    }
    db.prepare("UPDATE ingestion_job SET status = 'queued', error = NULL, attempt = attempt + 1, updated_at = ? WHERE id = ? AND status IN ('failed', 'interrupted')")
      .run(new Date().toISOString(), id);
    return mapIngestionJobRow(db.prepare('SELECT * FROM ingestion_job WHERE id = ?').get(id));
  } finally { close(); }
}
