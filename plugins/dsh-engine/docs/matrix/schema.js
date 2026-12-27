// Shared matrix SQLite schemas, error factory, status mapping, and Pi turn helpers.
import { parseJson } from '../shared/utils.js'

export function matrixError(code, message, status = 400, extra = {}) {
  const error = new Error(message)
  error.code = code
  error.reasonCode = code
  error.docsStatus = status
  Object.assign(error, extra)
  return error
}

const DOC_MATRIX_FIXED_SQL = `CREATE TABLE IF NOT EXISTS doc_matrix_runs(id TEXT PRIMARY KEY,case_id TEXT NOT NULL DEFAULT '',workflow_id TEXT NOT NULL,workflow_revision INTEGER NOT NULL,config_json TEXT NOT NULL,source_manifest_json TEXT NOT NULL,status TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS doc_matrix_steps(id TEXT PRIMARY KEY,run_id TEXT NOT NULL,source_id TEXT NOT NULL,source_revision INTEGER NOT NULL,group_no INTEGER NOT NULL,chunk_no INTEGER NOT NULL,role TEXT NOT NULL DEFAULT '',column_ids_json TEXT NOT NULL,prompt_json TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued',result_json TEXT NOT NULL DEFAULT 'null',error_code TEXT NOT NULL DEFAULT '',UNIQUE(run_id,source_id,source_revision,group_no,chunk_no));
CREATE TABLE IF NOT EXISTS doc_matrix_attempts(step_id TEXT NOT NULL,attempt_no INTEGER NOT NULL,model_id TEXT NOT NULL,kind TEXT NOT NULL,thread_id TEXT NOT NULL DEFAULT '',turn_id TEXT NOT NULL DEFAULT '',status TEXT NOT NULL,transport TEXT NOT NULL DEFAULT '',usage_json TEXT NOT NULL DEFAULT '{}',error_code TEXT NOT NULL DEFAULT '',started_at TEXT NOT NULL,ended_at TEXT NOT NULL DEFAULT '',PRIMARY KEY(step_id,attempt_no));`

const DOC_MATRIX_DRAFTS_SQL = `CREATE TABLE IF NOT EXISTS doc_matrix_drafts (
  document_id TEXT NOT NULL, type TEXT NOT NULL, revision INTEGER NOT NULL,
  result_json TEXT NOT NULL, locators_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL, PRIMARY KEY(document_id, type))`

const LEGACY_RUN_COLUMNS = [
  ['document_id', "TEXT NOT NULL DEFAULT ''"], ['type', "TEXT NOT NULL DEFAULT ''"], ['preset', "TEXT NOT NULL DEFAULT ''"],
  ['result_json', "TEXT NOT NULL DEFAULT ''"], ['error_code', "TEXT NOT NULL DEFAULT ''"], ['error_message', "TEXT NOT NULL DEFAULT ''"],
  ['structured_transport', "TEXT NOT NULL DEFAULT ''"],
]
const FIXED_RUN_COLUMNS = [
  ['case_id', "TEXT NOT NULL DEFAULT ''"], ['workflow_id', "TEXT NOT NULL DEFAULT ''"], ['workflow_revision', 'INTEGER NOT NULL DEFAULT 1'],
  ['config_json', "TEXT NOT NULL DEFAULT '{}'"], ['source_manifest_json', "TEXT NOT NULL DEFAULT '[]'"],
]

const DOC_MATRIX_REVIEW_SQL = `CREATE TABLE IF NOT EXISTS doc_matrix_reviews(
  id TEXT PRIMARY KEY, title TEXT NOT NULL, model TEXT NOT NULL DEFAULT '',
  columns_json TEXT NOT NULL DEFAULT '[]', document_ids_json TEXT NOT NULL DEFAULT '[]',
  folders_json TEXT NOT NULL DEFAULT '{}', document_grouping TEXT NOT NULL DEFAULT 'document',
  revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS doc_matrix_columns(
  id TEXT PRIMARY KEY, review_id TEXT NOT NULL, idx INTEGER NOT NULL,
  name TEXT NOT NULL, format TEXT NOT NULL, prompt TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_doc_matrix_columns_review ON doc_matrix_columns(review_id, idx);
CREATE TABLE IF NOT EXISTS doc_matrix_rows(
  id TEXT PRIMARY KEY, review_id TEXT NOT NULL, label TEXT NOT NULL,
  row_type TEXT NOT NULL DEFAULT 'document', document_id TEXT NOT NULL DEFAULT '',
  folder_id TEXT NOT NULL DEFAULT '', sort_index INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_doc_matrix_rows_review ON doc_matrix_rows(review_id, sort_index);
CREATE TABLE IF NOT EXISTS doc_matrix_row_sources(
  row_id TEXT NOT NULL, document_id TEXT NOT NULL, sort_index INTEGER NOT NULL DEFAULT 0,
  source_revision INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, PRIMARY KEY(row_id, document_id));
CREATE INDEX IF NOT EXISTS idx_doc_matrix_row_sources_document ON doc_matrix_row_sources(document_id);
CREATE TABLE IF NOT EXISTS doc_matrix_cells(
  id TEXT PRIMARY KEY, review_id TEXT NOT NULL, row_id TEXT NOT NULL, column_id TEXT NOT NULL,
  document_id TEXT NOT NULL DEFAULT '', generation INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued', content TEXT NOT NULL DEFAULT '',
  source_revision INTEGER NOT NULL DEFAULT 0, stale INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(review_id, row_id, column_id));
CREATE INDEX IF NOT EXISTS idx_doc_matrix_cells_review ON doc_matrix_cells(review_id, row_id, column_id);`

const MATRIX_LIFECYCLE_SQL = `CREATE TABLE IF NOT EXISTS doc_matrix_generation_runs(
  id TEXT PRIMARY KEY, review_id TEXT NOT NULL, review_revision INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'running', generation_id TEXT NOT NULL,
  started_at TEXT NOT NULL, ended_at TEXT NOT NULL DEFAULT '', error_code TEXT NOT NULL DEFAULT '',
  summary_json TEXT NOT NULL DEFAULT '{}');
CREATE INDEX IF NOT EXISTS idx_doc_matrix_generation_runs_review ON doc_matrix_generation_runs(review_id, started_at);
CREATE TABLE IF NOT EXISTS doc_matrix_generation_attempts(
  id INTEGER PRIMARY KEY AUTOINCREMENT, review_id TEXT NOT NULL, run_id TEXT NOT NULL DEFAULT '',
  row_id TEXT NOT NULL, column_ids_json TEXT NOT NULL DEFAULT '[]', generation TEXT NOT NULL DEFAULT '',
  lane TEXT NOT NULL DEFAULT 'text_json', model_id TEXT NOT NULL DEFAULT '', transport TEXT NOT NULL DEFAULT '',
  thread_id TEXT NOT NULL DEFAULT '', turn_id TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'running',
  error_code TEXT NOT NULL DEFAULT '', usage_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT NOT NULL, ended_at TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_doc_matrix_generation_attempts_run ON doc_matrix_generation_attempts(review_id, run_id);
CREATE TABLE IF NOT EXISTS doc_matrix_review_shares(
  review_id TEXT NOT NULL, principal TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY(review_id, principal));
CREATE TABLE IF NOT EXISTS doc_matrix_review_chats(
  review_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL UNIQUE, title TEXT NOT NULL DEFAULT '',
  snapshot_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS doc_matrix_review_chat_turns(
  id TEXT PRIMARY KEY, review_id TEXT NOT NULL, thread_id TEXT NOT NULL, turn_id TEXT NOT NULL DEFAULT '',
  question TEXT NOT NULL, snapshot_json TEXT NOT NULL DEFAULT '{}', citations_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_doc_matrix_review_chat_turns ON doc_matrix_review_chat_turns(review_id, thread_id, created_at);`

function addMissingColumns(db, table, cols) {
  const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name))
  for (const [name, ddl] of cols) {
    if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`)
  }
}

export function ensureMatrixLifecycleSchema(db) {
  addMissingColumns(db, 'doc_matrix_reviews', [
    ['created_by', "TEXT NOT NULL DEFAULT 'local'"],
    ['generation_counter', 'INTEGER NOT NULL DEFAULT 0'],
    ['generation_id', "TEXT NOT NULL DEFAULT ''"],
    ['generation_status', "TEXT NOT NULL DEFAULT 'idle'"],
    ['generation_lease_expires_at', 'INTEGER NOT NULL DEFAULT 0'],
  ])
  addMissingColumns(db, 'doc_matrix_cells', [
    ['error_text', "TEXT NOT NULL DEFAULT ''"],
    ['error_code', "TEXT NOT NULL DEFAULT ''"],
  ])
  db.exec(MATRIX_LIFECYCLE_SQL)
}

export function ensureMatrixReviewTables(db) {
  db.exec(DOC_MATRIX_REVIEW_SQL)
  ensureMatrixLifecycleSchema(db)
}

export function ensureMatrixTables(db) {
  db.exec(DOC_MATRIX_FIXED_SQL)
  db.exec(DOC_MATRIX_DRAFTS_SQL)
  ensureMatrixReviewTables(db)
  addMissingColumns(db, 'doc_matrix_runs', [...LEGACY_RUN_COLUMNS, ...FIXED_RUN_COLUMNS])
  const stepExtra = [
    ['stop_reason', "TEXT NOT NULL DEFAULT ''"],
    ['raw_stop_reason', "TEXT NOT NULL DEFAULT ''"],
    ['transport_retries', 'INTEGER NOT NULL DEFAULT 0'],
    ['result_json', "TEXT NOT NULL DEFAULT ''"],
  ]
  addMissingColumns(db, 'doc_matrix_steps', stepExtra)
  addMissingColumns(db, 'doc_matrix_attempts', stepExtra)
}

export function reviewStatusOf(result) {
  const code = result?.code
  if (['revision_conflict', 'column_id_conflict', 'column_duplicate_id', 'review_running', 'review_stale'].includes(code)) return 409
  if (['review_not_found', 'document_not_found', 'asset_not_found', 'cell_not_found', 'row_not_found', 'thread_not_found'].includes(code)) return 404
  if (['forbidden', 'thread_cross_review', 'thread_not_associated', 'row_not_in_review', 'column_not_in_review', 'cell_not_in_review', 'source_unavailable'].includes(code)) return 403
  if (code === 'aborted' || code === 'cancelled') return 499
  if (['columns_invalid', 'yaml_parse_error', 'docs_unavailable', 'no_columns'].includes(code)) return 422
  if (code === 'model_unavailable') return 503
  if (code === 'generation_failed' || code === 'model_failed') return 502
  return 400
}

export const parseRowJson = (value, fallback) => parseJson(value, fallback)

export function extractAssistantText(items) {
  if (!Array.isArray(items)) return ''
  const texts = items.filter(i => i?.kind === 'assistant_text').map(i => i?.text ?? '').filter(t => typeof t === 'string' && t.length)
  return texts.length ? texts[texts.length - 1] : ''
}

export async function interruptPiTurn(httpFn, threadId, turnId, reason = 'user-stop', state = null) {
  if (typeof httpFn !== 'function' || !threadId || !turnId) return false
  try {
    await httpFn(`/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/interrupt`, { discard: false, reason }, undefined, undefined)
    if (state) state.interrupted = true
    return true
  } catch { return false }
}

export function patchRowColumns(db, table, whereClause, whereArgs, patch, allowedCols) {
  const sets = [], values = []
  for (const col of allowedCols) {
    if (patch[col] !== undefined) { sets.push(`${col}=?`); values.push(patch[col]) }
  }
  if (sets.length) db.prepare(`UPDATE ${table} SET ${sets.join(',')} WHERE ${whereClause}`).run(...values, ...whereArgs)
}
