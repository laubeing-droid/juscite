// Extracts SQLite DDL, column normalization, DTO helpers, and shared store utilities.
import { str, nowIso, parseJson, parseJsonObject, parseJsonArray } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'
import { validateManualValue, validateManualColumnDefinition } from '../extracts-manual.mjs'

export const EXTRACT_AXES = Object.freeze(['MODEL', 'DOCUMENT_VERSIONS', 'FIELDSET'])
export const DEFAULT_TASK_NAME = 'doc_extract_query_task'

export function extractError(code, message, status = 400) {
  const error = new Error(message)
  error.code = code
  error.reasonCode = code
  error.docsStatus = status
  return error
}

export const deepCopy = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
export const parseJsonValue = textValue => (textValue === null || textValue === undefined ? null : parseJson(textValue, null))

const EXTRACT_DDL_SCHEMA = `
  CREATE TABLE IF NOT EXISTS doc_extract_fieldsets(
    id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    columns_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS doc_extract_columns(
    id TEXT PRIMARY KEY, fieldset_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
    query TEXT, match_text TEXT, must_contain_text TEXT, output_type TEXT NOT NULL DEFAULT 'text',
    limit_to_label TEXT NOT NULL DEFAULT '', instructions TEXT NOT NULL DEFAULT '',
    extract_is_list INTEGER NOT NULL DEFAULT 0, task_type TEXT NOT NULL DEFAULT '${DEFAULT_TASK_NAME}',
    data_type TEXT NOT NULL DEFAULT '', manual_config_json TEXT NOT NULL DEFAULT '{}',
    default_value_json TEXT, help_text TEXT NOT NULL DEFAULT '', display_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS doc_extract_columns_owner ON doc_extract_columns(fieldset_id, display_order);
  CREATE TABLE IF NOT EXISTS doc_extract_runs(
    id TEXT PRIMARY KEY, fieldset_id TEXT NOT NULL, parent_run_id TEXT, axis TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '', fieldset_snapshot_json TEXT NOT NULL, model_snapshot_json TEXT NOT NULL DEFAULT '{}',
    document_ids_json TEXT NOT NULL DEFAULT '[]', document_snapshots_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'queued', counts_json TEXT NOT NULL DEFAULT '{}',
    cancel_requested INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '', started_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS doc_extract_cells(
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL, document_id TEXT NOT NULL, column_id TEXT NOT NULL,
    column_index INTEGER NOT NULL DEFAULT 0, source_revision INTEGER NOT NULL DEFAULT 0,
    data_json TEXT, corrected_json TEXT, approved_by TEXT NOT NULL DEFAULT '',
    rejected_by TEXT NOT NULL DEFAULT '', rejected_reason TEXT NOT NULL DEFAULT '',
    source_json TEXT NOT NULL DEFAULT '[]', llm_log_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'queued', error TEXT NOT NULL DEFAULT '', error_code TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0, attempt_token TEXT NOT NULL DEFAULT '',
    expected_revision INTEGER NOT NULL DEFAULT 1, thread_id TEXT NOT NULL DEFAULT '',
    turn_id TEXT NOT NULL DEFAULT '', review_action TEXT NOT NULL DEFAULT '',
    reviewed_at TEXT, started_at TEXT, completed_at TEXT, failed_at TEXT,
    history_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE(run_id, document_id, column_id));
  CREATE INDEX IF NOT EXISTS doc_extract_cells_owner ON doc_extract_cells(run_id, column_index, document_id);
  CREATE INDEX IF NOT EXISTS doc_extract_runs_parent ON doc_extract_runs(parent_run_id);`

export function ensureExtractTables(db) {
  db.exec(EXTRACT_DDL_SCHEMA)
}

function normalizeManualColumn(input, id, name, index) {
  const dataType = String(input.dataType ?? input.data_type ?? '').trim().toUpperCase()
  const config = input.validationConfig ?? input.validation_config ?? input.manualConfig ?? input.manual_config ?? {}
  const problems = validateManualColumnDefinition({ id, name, type: 'manual', dataType, validationConfig: config })
  if (problems.includes('manual_data_type_required')) throw extractError('manual_data_type_required', `人工列「${name}」需要 data_type`)
  if (problems.includes('manual_data_type_invalid')) throw extractError('manual_data_type_invalid', `人工列「${name}」data_type 非法：${dataType}`)
  if (problems.includes('manual_choice_required')) throw extractError('manual_choice_required', `人工选择列「${name}」需要在 validation_config 给出非空 choices 列表`)
  if (problems.includes('manual_config_invalid')) throw extractError('manual_config_invalid', `人工列「${name}」校验规则无效`)
  const column = {
    id, fieldsetId: '', name, type: 'manual', query: '', matchText: '', mustContainText: '',
    outputType: str(input.outputType ?? input.output_type) || dataType.toLowerCase(),
    limitToLabel: '', instructions: '', extractIsList: false, taskName: DEFAULT_TASK_NAME,
    dataType, validationConfig: deepCopy(config), helpText: str(input.helpText ?? input.help_text), displayOrder: index,
  }
  if (input.defaultValue !== undefined) {
    if (input.defaultValue !== null) {
      const check = validateManualValue(column, input.defaultValue)
      if (!check.ok) throw extractError('manual_default_invalid', `人工列「${name}」默认值无效：${check.message}`)
    }
    column.defaultValue = input.defaultValue
  }
  return column
}

function normalizeColumn(input, index, seenNames, seenIds, forceNewIds) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw extractError('column_invalid', `第 ${index + 1} 列定义无效`)
  const name = str(input.name)
  if (!name) throw extractError('column_name_required', `第 ${index + 1} 列缺列名`)
  if (name.length > 256) throw extractError('column_name_invalid', `列名过长：${name.slice(0, 40)}…`)
  if (seenNames.has(name)) throw extractError('duplicate_column_name', `字段集内列名重复：${name}`)
  seenNames.add(name)
  const id = (!forceNewIds && typeof input.id === 'string' && input.id.trim()) || newId('ecol')
  if (seenIds.has(id)) throw extractError('column_id_duplicate', `列 id 重复：${id}`)
  seenIds.add(id)
  if (input.type === 'manual' || input.isManualEntry === true || input.is_manual_entry === true) {
    return normalizeManualColumn(input, id, name, index)
  }
  const query = str(input.query)
  const matchText = str(input.matchText ?? input.match_text)
  const mustContainText = str(input.mustContainText ?? input.must_contain_text)
  if (!query && !matchText) throw extractError('column_query_required', `模型列「${name}」需要 query 或 match_text`)
  return {
    id, fieldsetId: '', name, type: 'model', query, matchText, mustContainText,
    outputType: str(input.outputType ?? input.output_type) || 'text',
    limitToLabel: str(input.limitToLabel ?? input.limit_to_label), instructions: str(input.instructions),
    extractIsList: input.extractIsList === true || input.extract_is_list === true || input.extract_is_list === 1,
    taskName: str(input.taskName ?? input.task_name) || DEFAULT_TASK_NAME,
    dataType: '', validationConfig: {}, helpText: str(input.helpText ?? input.help_text), displayOrder: index,
  }
}

export function normalizeColumns(columns, options = {}) {
  if (columns === undefined || columns === null) columns = []
  if (!Array.isArray(columns)) throw extractError('columns_invalid', 'columns 必须是列定义数组')
  const seenNames = new Set(), seenIds = new Set()
  return columns.map((input, index) => normalizeColumn(input, index, seenNames, seenIds, options.forceNewIds === true))
}

export function columnDto(row) {
  const dto = {
    id: row.id, fieldsetId: row.fieldset_id, name: row.name, type: row.type,
    query: row.query ?? '', matchText: row.match_text ?? '', mustContainText: row.must_contain_text ?? '',
    outputType: row.output_type ?? 'text', limitToLabel: row.limit_to_label ?? '', instructions: row.instructions ?? '',
    extractIsList: Boolean(row.extract_is_list), taskName: row.task_type || DEFAULT_TASK_NAME,
    dataType: row.data_type ?? '', validationConfig: parseJsonObject(row.manual_config_json ?? '{}'),
    helpText: row.help_text ?? '', displayOrder: Number(row.display_order ?? 0),
    createdAt: row.created_at, updatedAt: row.updated_at,
  }
  if (row.default_value_json !== null && row.default_value_json !== undefined) dto.defaultValue = parseJsonValue(row.default_value_json)
  return dto
}

export function documentSnapshotOf(document) {
  return {
    documentId: document.id, revision: Number(document.revision ?? 1),
    title: document.title ?? '', kind: document.kind ?? '', caseId: document.case_id ?? '',
  }
}

export function countCells(cells) {
  const counts = { total: cells.length, queued: 0, running: 0, completed: 0, not_found: 0, failed: 0, interrupted: 0, cancelled: 0, manual_pending: 0 }
  for (const cell of cells) { if (Object.hasOwn(counts, cell.status)) counts[cell.status] += 1 }
  return counts
}

export function finalRunStatus(row, counts) {
  if (row.cancel_requested) return 'cancelled'
  if (counts.total === 0) return 'completed'
  if (counts.running > 0) return 'running'
  const ok = counts.completed + counts.not_found
  const bad = counts.failed + counts.interrupted + counts.cancelled
  const open = counts.queued + counts.manual_pending
  if (bad > 0) return ok > 0 || counts.manual_pending > 0 ? 'partial' : 'failed'
  if (open > 0) return ok > 0 || row.started_at ? 'partial' : 'queued'
  return 'completed'
}

export function pushHistory(cellRowValue, entry, timestamp) {
  const history = parseJsonArray(cellRowValue.history_json)
  history.push({
    ...entry, at: timestamp, expectedRevision: cellRowValue.expected_revision,
    previous: {
      data_json: cellRowValue.data_json ?? null, corrected_json: cellRowValue.corrected_json ?? null,
      approved_by: cellRowValue.approved_by || '', rejected_by: cellRowValue.rejected_by || '',
      rejected_reason: cellRowValue.rejected_reason || '', status: cellRowValue.status,
    },
  })
  return JSON.stringify(history)
}

export function insertExtractColumns(db, fieldsetId, columns, timestamp) {
  const insert = db.prepare(`INSERT INTO doc_extract_columns
    (id, fieldset_id, name, type, query, match_text, must_contain_text, output_type, limit_to_label, instructions,
     extract_is_list, task_type, data_type, manual_config_json, default_value_json, help_text, display_order, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  for (const column of columns) {
    column.fieldsetId = fieldsetId
    insert.run(
      column.id, fieldsetId, column.name, column.type,
      column.type === 'model' ? column.query : null, column.type === 'model' ? column.matchText : null,
      column.type === 'model' ? column.mustContainText : null, column.outputType, column.limitToLabel,
      column.instructions, column.extractIsList ? 1 : 0, column.taskName, column.dataType,
      JSON.stringify(column.validationConfig ?? {}),
      column.defaultValue === undefined ? null : JSON.stringify(column.defaultValue),
      column.helpText ?? '', column.displayOrder, timestamp, timestamp,
    )
  }
}

export function insertExtractCells(db, runId, columns, documents, timestamp) {
  const insert = db.prepare(`INSERT INTO doc_extract_cells
    (id, run_id, document_id, column_id, column_index, source_revision, status, expected_revision, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`)
  for (let index = 0; index < columns.length; index++) {
    const column = columns[index]
    for (const document of documents) {
      insert.run(newId('ecell'), runId, document.documentId, column.id, index, Number(document.revision ?? 1),
        column.type === 'manual' ? 'manual_pending' : 'queued', 1, timestamp, timestamp)
    }
  }
}

export function insertExtractRunRow(db, { id, name, fieldsetId, parentRunId, axis, fieldsetSnapshot, modelSnapshot, documents, createdBy, timestamp }) {
  db.prepare(`INSERT INTO doc_extract_runs
    (id, fieldset_id, parent_run_id, axis, name, fieldset_snapshot_json, model_snapshot_json, document_ids_json,
     document_snapshots_json, status, counts_json, cancel_requested, error, created_by, started_at, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, fieldsetId, parentRunId || null, axis || '', name,
    JSON.stringify(fieldsetSnapshot), JSON.stringify(modelSnapshot), JSON.stringify(documents.map(doc => doc.documentId)),
    JSON.stringify(documents), 'queued', '{}', 0, '', createdBy || 'local', null, timestamp, timestamp,
  )
}

function buildCellDto(row, col) {
  const hasData = row.data_json !== null && row.data_json !== undefined
  const hasCorrected = row.corrected_json !== null && row.corrected_json !== undefined
  const data = hasData ? parseJsonValue(row.data_json) : null
  const correctedData = hasCorrected ? parseJsonValue(row.corrected_json) : null
  const sources = parseJsonArray(row.source_json)
  return {
    id: row.id, runId: row.run_id, documentId: row.document_id, columnId: row.column_id,
    columnIndex: row.column_index, columnName: col?.name ?? '', columnType: col?.type ?? '',
    column: col ? { ...col } : null, sourceRevision: row.source_revision,
    status: row.status, error: row.error || '', errorCode: row.error_code || '',
    attempts: row.attempts, expectedRevision: row.expected_revision,
    hasData, data, hasCorrected, correctedData, value: hasCorrected ? correctedData : hasData ? data : null,
    approvedBy: row.approved_by || '', rejectedBy: row.rejected_by || '', rejectedReason: row.rejected_reason || '',
    reviewAction: row.review_action || '', reviewedAt: row.reviewed_at || null,
    sources, sourceVerified: sources.length > 0 && sources.every(s => s && s.verified === true),
    llmLog: parseJsonObject(row.llm_log_json), history: parseJsonArray(row.history_json),
    threadId: row.thread_id || '', turnId: row.turn_id || '',
    startedAt: row.started_at || null, completedAt: row.completed_at || null, failedAt: row.failed_at || null,
    createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

export function createExtractStore(deps) {
  const { db, now = nowIso, authorize = null } = deps
  const inFlightRuns = new Map()
  let savepointSeq = 0
  const inTx = fn => {
    const name = `sp_extract_${++savepointSeq}`
    db.exec(`SAVEPOINT ${name}`)
    try { const v = fn(); db.exec(`RELEASE ${name}`); return v } catch (error) {
      try { db.exec(`ROLLBACK TO ${name}`) } catch {}
      try { db.exec(`RELEASE ${name}`) } catch {}
      throw error
    }
  }
  const cellRow = cellId => db.prepare('SELECT * FROM doc_extract_cells WHERE id=?').get(String(cellId ?? ''))
  const runRow = runId => db.prepare('SELECT * FROM doc_extract_runs WHERE id=?').get(String(runId ?? ''))
  const columnOfCell = row => {
    if (!row) return null
    const run = runRow(row.run_id)
    const cols = run ? parseJsonObject(run.fieldset_snapshot_json).columns : null
    return Array.isArray(cols) ? cols.find(c => c.id === row.column_id) || null : null
  }
  const cellDto = (row, column) => buildCellDto(row, column || columnOfCell(row))
  const settleRun = runId => {
    const row = runRow(runId)
    if (!row) return
    const counts = countCells(db.prepare('SELECT status FROM doc_extract_cells WHERE run_id=?').all(row.id))
    const status = row.cancel_requested ? 'cancelled' : inFlightRuns.has(row.id) ? 'running' : finalRunStatus(row, counts)
    db.prepare('UPDATE doc_extract_runs SET status=?, counts_json=?, updated_at=? WHERE id=?').run(status, JSON.stringify(counts), now(), row.id)
  }
  const fieldsetOf = fieldsetId => {
    const row = db.prepare('SELECT * FROM doc_extract_fieldsets WHERE id=?').get(String(fieldsetId ?? ''))
    if (!row) return null
    const colRows = db.prepare('SELECT * FROM doc_extract_columns WHERE fieldset_id=? ORDER BY display_order, created_at, id').all(row.id)
    const cols = colRows.length ? colRows.map(columnDto) : parseJsonArray(row.columns_json)
    return { id: row.id, title: row.title, description: row.description ?? '', columns: cols.map(c => ({ ...c, fieldsetId: row.id })), createdAt: row.created_at, updatedAt: row.updated_at }
  }
  const authorizedActor = async (documentId, action, actor, signal) =>
    (typeof authorize === 'function' ? str(await authorize(documentId, action, actor, signal)) : '') || str(actor) || 'local'
  return {
    ...deps, now, inFlightRuns, inTx, cellRow, runRow, columnOfCell, cellDto, settleRun, fieldsetOf, authorizedActor,
    insertionColumns: (id, cols, ts) => insertExtractColumns(db, id, cols, ts),
    insertCells: (id, cols, docsList, ts) => insertExtractCells(db, id, cols, docsList, ts),
    insertRunRow: payload => insertExtractRunRow(db, payload),
  }
}
