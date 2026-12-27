// Extracts fieldsets, runs CRUD, three-axis cloning, human review, and manual cell value entry.
import { str, parseJsonObject, parseJsonArray } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'
import { validateManualValue } from '../extracts-manual.mjs'
import {
  EXTRACT_AXES, extractError, deepCopy, normalizeColumns,
  documentSnapshotOf, countCells, pushHistory,
} from './schema.js'

export function resolveDocuments(docs, ids, { required = true } = {}) {
  if (ids === undefined || ids === null) ids = []
  if (!Array.isArray(ids)) throw extractError('documents_invalid', 'documentIds 必须是文书 id 数组')
  const clean = []
  for (const item of ids) { const id = str(item); if (id && !clean.includes(id)) clean.push(id) }
  if (required && clean.length === 0) throw extractError('documents_required', '至少选择一份文书')
  return clean.map(id => {
    try { return documentSnapshotOf(docs.getDocument(id)) } catch (error) {
      throw extractError('document_not_found', `文书不存在或不可访问：${id}`, Number(error?.docsStatus) === 403 ? 403 : 404)
    }
  })
}

export function modelSnapshotOf(now, input = {}, fallback = null) {
  const explicit = input.modelConfig ?? input.model_config ?? input.modelSnapshot ?? input.model_snapshot
  if (explicit && typeof explicit === 'object' && !Array.isArray(explicit)) {
    return { ...deepCopy(explicit), source: explicit.source || 'pi-current', capturedAt: now() }
  }
  const hasModelField = input.model !== undefined || input.modelId !== undefined || input.model_id !== undefined
    || input.provider !== undefined || input.providerId !== undefined || input.provider_id !== undefined
  if (hasModelField) {
    return {
      model: str(input.model ?? input.modelId ?? input.model_id),
      provider: str(input.provider ?? input.providerId ?? input.provider_id),
      source: 'pi-current', capturedAt: now(),
    }
  }
  if (fallback && typeof fallback === 'object' && Object.keys(fallback).length) return deepCopy(fallback)
  return { model: str(process.env.JUSCITE_MODEL ?? ''), source: 'pi-current', capturedAt: now() }
}

export function createFieldsetOp(store, input = {}) {
  const title = str(input.title ?? input.name)
  if (!title) throw extractError('fieldset_title_required', '字段集标题不能为空')
  if (title.length > 256) throw extractError('fieldset_title_invalid', '字段集标题过长')
  const columns = normalizeColumns(input.columns ?? [])
  const id = newId('efs'), timestamp = store.now()
  return store.inTx(() => {
    store.db.prepare('INSERT INTO doc_extract_fieldsets(id,title,description,columns_json,created_at,updated_at) VALUES(?,?,?,?,?,?)')
      .run(id, title, str(input.description), JSON.stringify(columns), timestamp, timestamp)
    store.insertionColumns(id, columns, timestamp)
    store.db.prepare('UPDATE doc_extract_fieldsets SET columns_json=? WHERE id=?').run(JSON.stringify(store.fieldsetOf(id).columns), id)
    return store.fieldsetOf(id)
  })
}

export function updateFieldsetOp(store, fieldsetId, input = {}) {
  const existing = store.fieldsetOf(fieldsetId)
  if (!existing) throw extractError('fieldset_not_found', `字段集不存在: ${fieldsetId}`, 404)
  const title = input.title !== undefined ? str(input.title) : existing.title
  if (!title) throw extractError('fieldset_title_required', '字段集标题不能为空')
  const description = input.description !== undefined ? str(input.description) : existing.description
  const columns = input.columns !== undefined ? normalizeColumns(input.columns) : existing.columns.map(c => ({ ...c }))
  const timestamp = store.now()
  return store.inTx(() => {
    store.db.prepare('UPDATE doc_extract_fieldsets SET title=?, description=?, updated_at=? WHERE id=?').run(title, description, timestamp, existing.id)
    store.db.prepare('DELETE FROM doc_extract_columns WHERE fieldset_id=?').run(existing.id)
    store.insertionColumns(existing.id, columns, timestamp)
    const updated = store.fieldsetOf(existing.id)
    store.db.prepare('UPDATE doc_extract_fieldsets SET columns_json=? WHERE id=?').run(JSON.stringify(updated.columns), existing.id)
    return updated
  })
}

export function extractDetailOp(store, runId, options = {}) {
  options.signal?.throwIfAborted?.()
  const row = store.runRow(runId)
  if (!row) throw extractError('run_not_found', `抽取运行不存在: ${runId}`, 404)
  const cellRows = store.db.prepare('SELECT * FROM doc_extract_cells WHERE run_id=? ORDER BY column_index, document_id, created_at, id').all(row.id)
  const snapshot = parseJsonObject(row.fieldset_snapshot_json)
  const byId = new Map((Array.isArray(snapshot.columns) ? snapshot.columns : []).map(c => [c.id, c]))
  return {
    id: row.id, name: row.name, fieldsetId: row.fieldset_id, parentRunId: row.parent_run_id || null,
    axis: row.axis || '', status: row.status, error: row.error || '', cancelRequested: Boolean(row.cancel_requested),
    counts: countCells(cellRows), fieldsetSnapshot: snapshot, modelSnapshot: parseJsonObject(row.model_snapshot_json),
    documentIds: parseJsonArray(row.document_ids_json), documents: parseJsonArray(row.document_snapshots_json),
    createdBy: row.created_by || 'local', startedAt: row.started_at || null,
    createdAt: row.created_at, updatedAt: row.updated_at,
    cells: cellRows.map(cell => store.cellDto(cell, byId.get(cell.column_id) || null)),
  }
}

export function createRunOp(store, input = {}) {
  const fieldsetId = str(input.fieldsetId ?? input.fieldset_id)
  if (!fieldsetId) throw extractError('fieldset_required', '缺少 fieldsetId')
  const fieldset = store.fieldsetOf(fieldsetId)
  if (!fieldset) throw extractError('fieldset_not_found', `字段集不存在: ${fieldsetId}`, 404)
  const documents = resolveDocuments(store.docs, input.documentIds ?? input.document_ids, { required: true })
  const id = newId('ern'), timestamp = store.now()
  const snapshot = deepCopy({ id: fieldset.id, title: fieldset.title, description: fieldset.description, columns: fieldset.columns })
  const modelSnapshot = modelSnapshotOf(store.now, input)
  const name = str(input.name) || `抽取 ${fieldset.title}`
  store.inTx(() => {
    store.insertRunRow({ id, name, fieldsetId: fieldset.id, parentRunId: '', axis: '', fieldsetSnapshot: snapshot, modelSnapshot, documents, createdBy: str(input.createdBy ?? input.created_by), timestamp })
    store.insertCells(id, snapshot.columns, documents, timestamp)
  })
  return extractDetailOp(store, id)
}

export function listRunsOp(store, options = {}) {
  options.signal?.throwIfAborted?.()
  const limitRaw = Number(options.limit)
  const limit = Number.isSafeInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 50
  const fieldsetId = str(options.fieldsetId)
  const rows = fieldsetId
    ? store.db.prepare('SELECT * FROM doc_extract_runs WHERE fieldset_id=? ORDER BY created_at DESC, id DESC LIMIT ?').all(fieldsetId, limit)
    : store.db.prepare('SELECT * FROM doc_extract_runs ORDER BY created_at DESC, id DESC LIMIT ?').all(limit)
  return rows.map(row => ({
    id: row.id, name: row.name, fieldsetId: row.fieldset_id, parentRunId: row.parent_run_id || null,
    axis: row.axis || '', status: row.status,
    counts: countCells(store.db.prepare('SELECT status FROM doc_extract_cells WHERE run_id=?').all(row.id)),
    documentIds: parseJsonArray(row.document_ids_json), createdAt: row.created_at, updatedAt: row.updated_at,
  }))
}

function resolveCloneDocuments(docs, axis, sourceDocuments, explicitIds) {
  const fallbacks = []
  if (explicitIds !== undefined) return { documents: resolveDocuments(docs, explicitIds, { required: true }), fallbacks }
  if (axis !== 'DOCUMENT_VERSIONS') return { documents: sourceDocuments.map(deepCopy), fallbacks }
  const documents = sourceDocuments.map(previous => {
    let current = null
    try { current = docs.getDocument(previous.documentId) } catch { current = null }
    if (!current) {
      fallbacks.push({ documentId: previous.documentId, revision: previous.revision, reason: 'current_missing' })
      return deepCopy(previous)
    }
    return documentSnapshotOf(current)
  })
  return { documents, fallbacks }
}

function resolveCloneConfig(now, axis, source, sourceSnapshot, sourceModel, input) {
  if (axis === 'FIELDSET') {
    const overrides = input.columnOverrides ?? input.column_overrides
    if (overrides !== undefined && overrides !== null && (typeof overrides !== 'object' || Array.isArray(overrides))) {
      throw extractError('column_overrides_invalid', 'columnOverrides 必须是 源列id→字段覆盖 的对象')
    }
    const overrideMap = overrides && typeof overrides === 'object' ? overrides : {}
    const rawColumns = (Array.isArray(sourceSnapshot.columns) ? sourceSnapshot.columns : []).map(col => ({
      ...deepCopy(col), ...(overrideMap[col.id] && typeof overrideMap[col.id] === 'object' ? overrideMap[col.id] : {}), id: undefined,
    }))
    const fieldsetId = newId('efs')
    return {
      fieldsetId,
      fieldsetSnapshot: { id: fieldsetId, title: `${sourceSnapshot.title || '字段集'} (iteration)`, description: sourceSnapshot.description || '', columns: normalizeColumns(rawColumns, { forceNewIds: true }) },
      modelSnapshot: modelSnapshotOf(now, input, sourceModel),
    }
  }
  return {
    fieldsetId: source.fieldset_id,
    fieldsetSnapshot: deepCopy(sourceSnapshot),
    modelSnapshot: axis === 'MODEL' ? modelSnapshotOf(now, input, sourceModel) : deepCopy(sourceModel),
  }
}

export function cloneExtractRunOp(store, runExtract, input = {}) {
  const sourceRunId = str(input.sourceRunId ?? input.source_run_id ?? input.runId ?? input.run_id)
  const source = store.runRow(sourceRunId)
  if (!source) throw extractError('run_not_found', `源抽取运行不存在: ${sourceRunId}`, 404)
  const axis = String(input.axis ?? '').trim().toUpperCase()
  if (!EXTRACT_AXES.includes(axis)) throw extractError('invalid_axis', `axis 只能是 ${EXTRACT_AXES.join('/')}`, 400)
  const sourceSnapshot = deepCopy(parseJsonObject(source.fieldset_snapshot_json))
  const sourceModel = deepCopy(parseJsonObject(source.model_snapshot_json))
  const sourceDocuments = deepCopy(parseJsonArray(source.document_snapshots_json))
  const siblingCount = Number(store.db.prepare('SELECT COUNT(*) AS n FROM doc_extract_runs WHERE parent_run_id=?').get(source.id).n)
  const name = str(input.name) || `${source.name || source.id} (iteration ${siblingCount + 1})`
  const { documents, fallbacks } = resolveCloneDocuments(store.docs, axis, sourceDocuments, input.documentIds ?? input.document_ids)
  const { fieldsetId, fieldsetSnapshot, modelSnapshot } = resolveCloneConfig(store.now, axis, source, sourceSnapshot, sourceModel, input)
  const newRunId = newId('ern'), timestamp = store.now()
  store.inTx(() => {
    if (axis === 'FIELDSET') {
      store.db.prepare('INSERT INTO doc_extract_fieldsets(id,title,description,columns_json,created_at,updated_at) VALUES(?,?,?,?,?,?)')
        .run(fieldsetSnapshot.id, fieldsetSnapshot.title, fieldsetSnapshot.description, JSON.stringify(fieldsetSnapshot.columns), timestamp, timestamp)
      store.insertionColumns(fieldsetSnapshot.id, fieldsetSnapshot.columns, timestamp)
      store.db.prepare('UPDATE doc_extract_fieldsets SET columns_json=? WHERE id=?').run(JSON.stringify(fieldsetSnapshot.columns), fieldsetSnapshot.id)
    }
    store.insertRunRow({ id: newRunId, name, fieldsetId, parentRunId: source.id, axis, fieldsetSnapshot, modelSnapshot, documents, createdBy: str(input.createdBy ?? input.created_by) || source.created_by || 'local', timestamp })
    store.insertCells(newRunId, fieldsetSnapshot.columns, documents, timestamp)
  })
  const result = {
    run: extractDetailOp(store, newRunId), parentRunId: source.id, axis, fieldsetId, fallbacks,
    diffs: { fieldset: axis === 'FIELDSET', model: JSON.stringify(sourceModel) !== JSON.stringify(modelSnapshot), documents: JSON.stringify(sourceDocuments) !== JSON.stringify(documents) },
    fieldsetCreated: axis === 'FIELDSET',
    parent: { id: source.id, fieldsetId: source.fieldset_id, modelSnapshot: sourceModel, documents: sourceDocuments },
  }
  if (input.autoStart === true) runExtract(newRunId, { background: true })
  return result
}

function applyCellReviewUpdate(store, current, column, op, actor, payload, expectedRevision) {
  const timestamp = store.now()
  if (op === 'approve') {
    const history = pushHistory(current, { action: 'approve', actor }, timestamp)
    store.db.prepare(`UPDATE doc_extract_cells SET approved_by=?, rejected_by='', rejected_reason='', review_action='approve',
      reviewed_at=?, expected_revision=expected_revision+1, history_json=?, updated_at=? WHERE id=? AND expected_revision=?`)
      .run(actor, timestamp, history, timestamp, current.id, expectedRevision)
  } else if (op === 'reject') {
    const reason = str(payload.reason ?? payload.rejectedReason ?? payload.rejected_reason)
    const history = pushHistory(current, { action: 'reject', actor, reason }, timestamp)
    store.db.prepare(`UPDATE doc_extract_cells SET rejected_by=?, approved_by='', rejected_reason=?, review_action='reject',
      reviewed_at=?, expected_revision=expected_revision+1, history_json=?, updated_at=? WHERE id=? AND expected_revision=?`)
      .run(actor, reason, timestamp, history, timestamp, current.id, expectedRevision)
  } else {
    if (!Object.prototype.hasOwnProperty.call(payload, 'value')) throw extractError('edit_value_required', 'edit 须带 value 字段（允许 false/0/空串/null）', 400)
    if (column.type === 'manual') {
      const check = validateManualValue(column, payload.value)
      if (!check.ok) throw extractError(check.code, check.message, 400)
    }
    const nextStatus = column.type === 'manual' && current.status === 'manual_pending' ? 'completed' : current.status
    const history = pushHistory(current, { action: 'edit', actor, value: payload.value, clearedApproval: Boolean(current.approved_by) }, timestamp)
    store.db.prepare(`UPDATE doc_extract_cells SET corrected_json=?, approved_by='', review_action='edit', reviewed_at=?,
      status=?, completed_at=CASE WHEN ?='completed' AND completed_at IS NULL THEN ? ELSE completed_at END,
      expected_revision=expected_revision+1, history_json=?, updated_at=? WHERE id=? AND expected_revision=?`)
      .run(JSON.stringify(payload.value === undefined ? null : payload.value), timestamp, nextStatus, nextStatus, timestamp, history, timestamp, current.id, expectedRevision)
  }
}

export async function reviewDatacellOp(store, cellId, action, payload = {}, options = {}) {
  options.signal?.throwIfAborted?.()
  const cell = store.cellRow(cellId)
  if (!cell) throw extractError('cell_not_found', `数据格不存在: ${cellId}`, 404)
  const run = store.runRow(cell.run_id)
  if (!run) throw extractError('run_not_found', `抽取运行不存在: ${cell.run_id}`, 404)
  const cols = parseJsonObject(run.fieldset_snapshot_json).columns
  const column = (Array.isArray(cols) ? cols : []).find(item => item.id === cell.column_id)
  if (!column) throw extractError('column_not_in_snapshot', `列 ${cell.column_id} 不在运行快照内`, 409)
  const op = String(action ?? '').trim().toLowerCase()
  if (!['approve', 'reject', 'edit'].includes(op)) throw extractError('unknown_review_action', 'action 只能是 approve/reject/edit', 400)
  const expectedRevision = payload.expectedRevision ?? payload.expected_revision
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw extractError('expected_revision_required', '复核动作须提供正整数 expectedRevision', 400)
  const actor = await store.authorizedActor(cell.document_id, op === 'approve' ? 'approve' : 'review', payload.actor, options.signal ?? payload.signal)
  return store.inTx(() => {
    const current = store.cellRow(cell.id)
    if (!current) throw extractError('cell_not_found', `数据格不存在: ${cellId}`, 404)
    if (Number(current.expected_revision) !== expectedRevision) {
      throw extractError('cell_revision_conflict', `数据格版本冲突：当前 revision ${current.expected_revision}，请求基于 ${expectedRevision}`, 409)
    }
    applyCellReviewUpdate(store, current, column, op, actor, payload, expectedRevision)
    store.settleRun(current.run_id)
    return store.cellDto(store.cellRow(current.id), column)
  })
}

export async function setManualValueOp(store, payload = {}, options = {}) {
  options.signal?.throwIfAborted?.()
  const runId = str(payload.runId ?? payload.run_id), run = store.runRow(runId)
  if (!run) throw extractError('run_not_found', `抽取运行不存在: ${runId}`, 404)
  const cols = parseJsonObject(run.fieldset_snapshot_json).columns
  const columnId = str(payload.columnId ?? payload.column_id)
  const column = (Array.isArray(cols) ? cols : []).find(item => item.id === columnId)
  if (!column) throw extractError('column_not_in_schema', `列 ${columnId || '(空)'} 不属于该运行的字段集快照`, 400)
  if (column.type !== 'manual') throw extractError('column_not_manual', `列「${column.name}」不是人工列；模型列请走复核 edit`, 400)
  const documentId = str(payload.documentId ?? payload.document_id)
  if (!parseJsonArray(run.document_snapshots_json).find(doc => doc.documentId === documentId)) {
    throw extractError('document_not_in_run', `文书 ${documentId || '(空)'} 不在该抽取运行的文书集内`, 403)
  }
  if (!Object.prototype.hasOwnProperty.call(payload, 'value')) throw extractError('manual_value_missing', '缺少 value 字段（允许 false/0/空串/null）', 400)
  const check = validateManualValue(column, payload.value)
  if (!check.ok) throw extractError(check.code, check.message, 400)
  const actor = await store.authorizedActor(documentId, 'review', payload.actor, options.signal ?? payload.signal)
  const expectedRevision = payload.expectedRevision ?? payload.expected_revision
  return store.inTx(() => {
    const cell = store.db.prepare('SELECT * FROM doc_extract_cells WHERE run_id=? AND document_id=? AND column_id=?').get(run.id, documentId, columnId)
    if (!cell) throw extractError('cell_missing', '运行未为该文书×列建格', 404)
    if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || Number(expectedRevision) !== Number(cell.expected_revision))) {
      throw extractError('cell_revision_conflict', `数据格版本冲突：当前 revision ${cell.expected_revision}，请求基于 ${expectedRevision}`, 409)
    }
    const timestamp = store.now()
    const history = pushHistory(cell, { action: 'manual_set', actor, value: payload.value, clearedApproval: Boolean(cell.approved_by) }, timestamp)
    const nextStatus = ['manual_pending', 'queued'].includes(cell.status) ? 'completed' : cell.status
    store.db.prepare(`UPDATE doc_extract_cells SET data_json=?, status=?, completed_at=COALESCE(completed_at, ?), approved_by='',
      expected_revision=expected_revision+1, history_json=?, updated_at=? WHERE id=?`).run(JSON.stringify(payload.value), nextStatus, timestamp, history, timestamp, cell.id)
    store.settleRun(run.id)
    return store.cellDto(store.cellRow(cell.id), column)
  })
}
