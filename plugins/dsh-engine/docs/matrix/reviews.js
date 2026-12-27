// Matrix reviews service CRUD, column/row synchronization, export projection, routes, and tools.
import { nowIso, parseJson } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'
import { matrixError, ensureMatrixReviewTables, reviewStatusOf } from './schema.js'
import { validateWorkflowColumns, parseColumnsYaml, loadColumnAsset, columnFailure, reviewIssue } from './columns-yaml.js'
import {
  reviewFailureFromError, withSavepoint, normalizeSelectionInput, resolveSelection, buildRowInputs,
  insertRowWithSourcesAndCells, insertCellsForColumn, loadReviewRow, recoverExpiredGeneration,
  loadReviewColumns, loadReviewRows, loadReviewCells, sourceUploadState, serializeReview, reviewGenerationView,
  buildMatrixExportProjectionOp,
} from './reviews-store.js'

const J = value => JSON.stringify(value ?? null)

function prepareIncomingColumns(input, { allowId = true } = {}) {
  const assetKey = input.columnAssetId ?? input.column_asset_id ?? input.columnAsset
  if (assetKey !== undefined) {
    const loaded = loadColumnAsset(assetKey)
    const validated = validateWorkflowColumns(loaded.root, { extended: false })
    return validated.ok ? { ok: true, columns: validated.columns, assetId: loaded.id, variant: loaded.variant } : validated
  }
  const rawColumns = input.columns_config ?? input.columnsConfig ?? input.columns
  if (rawColumns === undefined || rawColumns === null) return { ok: true, columns: null, assetId: null }
  if (!Array.isArray(rawColumns)) return columnFailure([reviewIssue('empty_columns', 'columns', 'columns 必须是非空数组')])
  const indexes = rawColumns.map(col => (col && typeof col === 'object' ? col.index : undefined))
  const isPerm = indexes.length > 0 && indexes.every(v => Number.isInteger(v) && v >= 0 && v < rawColumns.length) && new Set(indexes).size === indexes.length
  const ordered = isPerm ? rawColumns.map((col, pos) => ({ ...col, index: pos })) : rawColumns
  const validated = validateWorkflowColumns({ columns: ordered }, { extended: true, allowId })
  return validated.ok ? { ok: true, columns: validated.columns, assetId: null } : validated
}

function listReviewsOp({ db }, options = {}) {
  if (options.signal?.aborted) return { ok: false, code: 'aborted', error: '已取消' }
  const reviews = db.prepare('SELECT * FROM doc_matrix_reviews ORDER BY created_at DESC, rowid DESC').all().map(row => ({
    id: row.id, title: row.title, model: row.model ?? '', revision: row.revision,
    documentGrouping: row.document_grouping, documentIds: parseJson(row.document_ids_json, []),
    rowCount: db.prepare('SELECT COUNT(*) AS n FROM doc_matrix_rows WHERE review_id=?').get(row.id).n,
    columnCount: db.prepare('SELECT COUNT(*) AS n FROM doc_matrix_columns WHERE review_id=?').get(row.id).n,
    cellCount: db.prepare('SELECT COUNT(*) AS n FROM doc_matrix_cells WHERE review_id=?').get(row.id).n,
    createdAt: row.created_at, updatedAt: row.updated_at, columns: parseJson(row.columns_json, []),
  }))
  return { ok: true, reviews, items: reviews, count: reviews.length }
}

function reviewDetailOp(ctx, input = {}, options = {}) {
  if (options.signal?.aborted) return { ok: false, code: 'aborted', error: '已取消' }
  const reviewId = typeof input === 'string' ? input : (input.id ?? input.reviewId ?? input.review_id ?? '')
  recoverExpiredGeneration(ctx.db, reviewId)
  const row = loadReviewRow(ctx.db, reviewId)
  if (!row) return { ok: false, code: 'review_not_found', error: `审查矩阵不存在：${String(reviewId ?? '')}` }
  const review = serializeReview(row), columns = loadReviewColumns(ctx.db, review.id)
  const rows = loadReviewRows(ctx.db, review.id), cells = loadReviewCells(ctx.db, review.id)
  const rowsWithUploadState = rows.map(r => {
    const sources = r.sources.map(s => ({ ...s, ...sourceUploadState(ctx, s.documentId, s.sourceRevision) }))
    const covered = sources.flatMap(s => s.parsedCoverage.rows), failed = covered.filter(item => !item.parsed)
    return {
      ...r, sources,
      originalSaved: sources.length > 0 && sources.every(s => s.originalSaved),
      previewReady: sources.length > 0 && sources.every(s => s.previewReady),
      parsedCoverage: { totalRows: covered.length, parsedRows: covered.length - failed.length, failedRows: failed.length, coverage: covered.length ? (covered.length - failed.length) / covered.length : 0, rows: covered },
    }
  })
  const byStatus = {}
  for (const c of cells) byStatus[c.status] = (byStatus[c.status] ?? 0) + 1
  const expectedCells = rows.length * columns.length
  const diff = { revision: review.revision, columns: columns.length, rows: rows.length, cells: cells.length, expectedCells, missingCells: Math.max(0, expectedCells - cells.length), staleCells: cells.filter(c => c.stale).length, byStatus, queuedCells: byStatus.queued ?? 0, updatedAt: review.updatedAt }
  const needsReviewCells = cells.filter(c => c.verification?.status === 'needs_review').map(c => ({ cellId: c.id, rowId: c.rowId, columnId: c.columnId, confidence: c.parsedInfo?.confidence ?? null, reasons: c.verification.reasons }))
  return { ok: true, review, columns, rows: rowsWithUploadState, cells, diff, needsReviewCells, generation: reviewGenerationView(ctx.db, row) }
}

function createReviewOp(ctx, input = {}, options = {}) {
  if (options.signal?.aborted) return { ok: false, code: 'aborted', error: '已取消' }
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (!title) return { ok: false, code: 'invalid_title', error: '矩阵标题不能为空' }
  const grouping = input.documentGrouping ?? input.document_grouping ?? 'document'
  if (grouping !== 'document' && grouping !== 'folder') return { ok: false, code: 'invalid_grouping', error: 'document_grouping 只能是 document 或 folder' }
  const { selection, folders } = normalizeSelectionInput(input)
  if (!selection.length) return { ok: false, code: 'empty_documents', error: '至少选择一篇文书' }
  const prepared = prepareIncomingColumns(input, { allowId: true })
  if (!prepared.ok) return prepared
  if (!prepared.columns?.length) return { ok: false, code: 'empty_columns', error: '至少选择或导入一列（columns_config 或 columnAssetId）' }
  let docsResolved
  try { docsResolved = resolveSelection(ctx.docs, selection, folders) } catch (error) { return reviewFailureFromError(error) }
  const documentsById = new Map(docsResolved.map(d => [d.id, d]))
  const storedFolders = Object.fromEntries(docsResolved.map(d => [d.id, { folderId: d.folderId, label: d.folderLabel }]))
  const reviewId = newId('review'), timestamp = nowIso()
  try {
    withSavepoint(ctx.db, 'matrix_review_create', () => {
      const createdBy = (typeof input.createdBy === 'string' && input.createdBy.trim()) || (typeof input.principal === 'string' && input.principal.trim()) || 'local'
      ctx.db.prepare('INSERT INTO doc_matrix_reviews(id,title,model,columns_json,document_ids_json,folders_json,document_grouping,revision,created_at,updated_at,created_by) VALUES(?,?,?,?,?,?,?,1,?,?,?)')
        .run(reviewId, title, typeof input.model === 'string' ? input.model.trim() : '', '[]', J(selection.map(e => e.id)), J(storedFolders), grouping, timestamp, timestamp, createdBy)
      const columns = prepared.columns.map(col => {
        const id = typeof col.id === 'string' && col.id !== '' ? col.id : newId('col')
        const existing = ctx.db.prepare('SELECT review_id FROM doc_matrix_columns WHERE id=?').get(id)
        if (existing && existing.review_id !== reviewId) throw matrixError('column_id_conflict', `列 id 冲突：${id} 已被其他矩阵使用`, 409)
        ctx.db.prepare('INSERT INTO doc_matrix_columns(id,review_id,idx,name,format,prompt,tags_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
          .run(id, reviewId, col.index, col.name, col.format, col.prompt, J(col.tags ?? []), timestamp, timestamp)
        return { id, index: col.index, name: col.name, format: col.format, prompt: col.prompt, ...(col.tags?.length ? { tags: [...col.tags] } : {}) }
      })
      ctx.db.prepare('UPDATE doc_matrix_reviews SET columns_json=? WHERE id=?').run(J(columns), reviewId)
      buildRowInputs(docsResolved, grouping).forEach((r, idx) => insertRowWithSourcesAndCells(ctx.db, reviewId, r, columns, documentsById, idx, timestamp))
    })
  } catch (error) { return reviewFailureFromError(error) }
  return reviewDetailOp(ctx, { id: reviewId })
}

function syncRowsCore(db, reviewId, docsResolved, columns, grouping, timestamp) {
  const documentsById = new Map(docsResolved.map(d => [d.id, d]))
  const desired = buildRowInputs(docsResolved, grouping), existingRows = loadReviewRows(db, reviewId)
  const keptByKey = new Map(), dropped = [], expectsType = grouping === 'folder' ? 'folder' : 'document'
  for (const row of existingRows) {
    const key = row.rowType === 'folder' ? `folder:${row.folderId ?? ''}` : `document:${row.documentId ?? ''}`
    const match = desired.find(i => i.key === key)
    let unchanged = false
    if (match && row.rowType === expectsType && row.label === match.label) {
      const sourceSet = new Set(row.sources.map(s => s.documentId))
      unchanged = sourceSet.size === match.sourceIds.length && match.sourceIds.every(id => sourceSet.has(id))
        && row.sources.every(s => documentsById.get(s.documentId)?.revision === s.sourceRevision)
    }
    if (unchanged && !keptByKey.has(key)) keptByKey.set(key, row)
    else dropped.push(row)
  }
  const droppedIds = new Set(dropped.map(r => r.id))
  for (const id of droppedIds) {
    db.prepare('DELETE FROM doc_matrix_cells WHERE review_id=? AND row_id=?').run(reviewId, id)
    db.prepare('DELETE FROM doc_matrix_row_sources WHERE row_id=?').run(id)
    db.prepare('DELETE FROM doc_matrix_rows WHERE id=?').run(id)
  }
  const result = { kept: [], added: [], rebuilt: [], removed: [...droppedIds] }
  desired.forEach((input, sortIndex) => {
    const kept = keptByKey.get(input.key)
    if (kept) {
      result.kept.push(kept.id)
      if (kept.sortIndex !== sortIndex) db.prepare('UPDATE doc_matrix_rows SET sort_index=? WHERE id=?').run(sortIndex, kept.id)
      return
    }
    const rowId = insertRowWithSourcesAndCells(db, reviewId, input, columns, documentsById, sortIndex, timestamp)
    result.added.push(rowId); result.rebuilt.push(rowId)
  })
  return result
}

function rebuildOrSyncRows(db, reviewId, docsResolved, columns, nextGrouping, prevGrouping, timestamp) {
  if (nextGrouping !== prevGrouping) {
    const documentsById = new Map(docsResolved.map(d => [d.id, d]))
    db.prepare('DELETE FROM doc_matrix_cells WHERE review_id=?').run(reviewId)
    db.prepare('DELETE FROM doc_matrix_row_sources WHERE row_id IN (SELECT id FROM doc_matrix_rows WHERE review_id=?)').run(reviewId)
    db.prepare('DELETE FROM doc_matrix_rows WHERE review_id=?').run(reviewId)
    const added = buildRowInputs(docsResolved, nextGrouping).map((r, idx) => insertRowWithSourcesAndCells(db, reviewId, r, columns, documentsById, idx, timestamp))
    return { kept: [], added, rebuilt: added, removed: [] }
  }
  return syncRowsCore(db, reviewId, docsResolved, columns, nextGrouping, timestamp)
}

function syncRowsForDocumentChangeOp(ctx, input = {}, options = {}) {
  if (options.signal?.aborted) return { ok: false, code: 'aborted', error: '已取消' }
  const reviewId = input.reviewId ?? input.review_id ?? input.id ?? '', row = loadReviewRow(ctx.db, reviewId)
  if (!row) return { ok: false, code: 'review_not_found', error: `审查矩阵不存在：${String(reviewId)}` }
  const existing = serializeReview(row)
  let nextDocumentIds = [...existing.documentIds], nextFolders = { ...(existing.folders ?? {}) }
  if (input.documentIds !== undefined || input.document_ids !== undefined || input.documents !== undefined) {
    const normalized = normalizeSelectionInput(input)
    if (!normalized.selection.length) return { ok: false, code: 'empty_documents', error: '至少选择一篇文书' }
    nextDocumentIds = normalized.selection.map(e => e.id); nextFolders = normalized.folders
  } else if (input.folders !== undefined || input.document_folders !== undefined || input.documentFolders !== undefined) {
    nextFolders = normalizeSelectionInput({ documentIds: existing.documentIds, folders: input.folders ?? input.document_folders ?? input.documentFolders }).folders
  }
  const grouping = input.documentGrouping ?? input.document_grouping ?? existing.documentGrouping
  if (grouping !== 'document' && grouping !== 'folder') return { ok: false, code: 'invalid_grouping', error: 'document_grouping 只能是 document 或 folder' }
  let docsResolved
  try { docsResolved = resolveSelection(ctx.docs, nextDocumentIds.map(id => ({ id, folderId: nextFolders[id]?.folderId ?? '', label: nextFolders[id]?.label ?? '' })), nextFolders) }
  catch (error) { return reviewFailureFromError(error) }
  const storedFolders = Object.fromEntries(docsResolved.map(d => [d.id, { folderId: d.folderId, label: d.folderLabel }]))
  const columns = loadReviewColumns(ctx.db, reviewId), timestamp = nowIso()
  let result
  try {
    withSavepoint(ctx.db, 'matrix_review_sync', () => {
      result = rebuildOrSyncRows(ctx.db, reviewId, docsResolved, columns, grouping, existing.documentGrouping, timestamp)
      ctx.db.prepare('UPDATE doc_matrix_reviews SET document_ids_json=?, folders_json=?, document_grouping=?, revision=revision+1, updated_at=? WHERE id=? AND revision=?')
        .run(J(nextDocumentIds), J(storedFolders), grouping, timestamp, reviewId, existing.revision)
    })
  } catch (error) { return reviewFailureFromError(error) }
  return { ok: true, reviewId, revision: existing.revision + 1, grouping, documentIds: nextDocumentIds, ...result }
}

function applyColumnUpdates(db, reviewId, existingColumns, incomingColumns, timestamp) {
  const existingById = new Map(existingColumns.map(col => [col.id, col])), claimed = new Set(), nextColumns = []
  for (const incoming of incomingColumns) {
    const rawId = incoming.id
    let matched = (rawId && existingById.has(rawId) && !claimed.has(rawId)) ? existingById.get(rawId) : null
    if (!matched && !rawId) {
      matched = existingColumns.find(c => !claimed.has(c.id) && c.name === incoming.name)
        ?? existingColumns.find(c => !claimed.has(c.id) && c.index === incoming.index) ?? null
    }
    let columnId
    if (matched) { claimed.add(matched.id); columnId = matched.id }
    else {
      columnId = rawId || newId('col')
      if (db.prepare('SELECT review_id FROM doc_matrix_columns WHERE id=?').get(columnId)) {
        throw matrixError('column_id_conflict', `列 id 冲突：${columnId} 已被其他矩阵使用`, 409)
      }
    }
    const tags = incoming.tags ?? []
    if (matched) {
      const changed = matched.prompt !== incoming.prompt || matched.format !== incoming.format || JSON.stringify(matched.tags ?? []) !== JSON.stringify(tags)
      db.prepare('UPDATE doc_matrix_columns SET idx=?, name=?, format=?, prompt=?, tags_json=?, updated_at=? WHERE id=?')
        .run(incoming.index, incoming.name, incoming.format, incoming.prompt, J(tags), timestamp, columnId)
      if (changed) db.prepare('UPDATE doc_matrix_cells SET stale=1, updated_at=? WHERE review_id=? AND column_id=?').run(timestamp, reviewId, columnId)
    } else {
      db.prepare('INSERT INTO doc_matrix_columns(id,review_id,idx,name,format,prompt,tags_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(columnId, reviewId, incoming.index, incoming.name, incoming.format, incoming.prompt, J(tags), timestamp, timestamp)
    }
    nextColumns.push({ id: columnId, index: incoming.index, name: incoming.name, format: incoming.format, prompt: incoming.prompt, ...(tags.length ? { tags: [...tags] } : {}) })
  }
  const nextIds = new Set(nextColumns.map(c => c.id)), priorIds = new Set(existingColumns.map(c => c.id))
  for (const col of existingColumns) {
    if (nextIds.has(col.id)) continue
    db.prepare('DELETE FROM doc_matrix_cells WHERE review_id=? AND column_id=?').run(reviewId, col.id)
    db.prepare('DELETE FROM doc_matrix_columns WHERE id=?').run(col.id)
  }
  for (const col of nextColumns) if (!priorIds.has(col.id)) insertCellsForColumn(db, reviewId, col.id, timestamp)
  return nextColumns
}

function validateUpdateInputs(existing, input) {
  const expectedRaw = input.expectedRevision !== undefined ? input.expectedRevision : input.expected_revision
  if (input.expectedRevision !== undefined || input.expected_revision !== undefined) {
    if (!Number.isSafeInteger(Number(expectedRaw))) return { ok: false, code: 'invalid_revision', error: 'expectedRevision 必须是整数' }
    if (Number(expectedRaw) !== existing.revision) {
      return { ok: false, code: 'revision_conflict', error: `矩阵已被其他窗口更新（当前 r${existing.revision}，提交基于 r${Number(expectedRaw)}），请刷新后重试`, expectedRevision: Number(expectedRaw), currentRevision: existing.revision }
    }
  }
  let nextTitle = existing.title
  if (input.title !== undefined) {
    if (typeof input.title !== 'string' || !input.title.trim()) return { ok: false, code: 'invalid_title', error: '矩阵标题不能为空' }
    nextTitle = input.title.trim()
  }
  const groupingRaw = input.documentGrouping ?? input.document_grouping
  const nextGrouping = groupingRaw !== undefined ? groupingRaw : existing.documentGrouping
  if (nextGrouping !== 'document' && nextGrouping !== 'folder') return { ok: false, code: 'invalid_grouping', error: 'document_grouping 只能是 document 或 folder' }
  let nextDocumentIds = [...existing.documentIds], nextFolders = { ...(existing.folders ?? {}) }
  if (input.documentIds !== undefined || input.document_ids !== undefined || input.documents !== undefined) {
    const normalized = normalizeSelectionInput(input)
    if (!normalized.selection.length) return { ok: false, code: 'empty_documents', error: '至少选择一篇文书' }
    nextDocumentIds = normalized.selection.map(e => e.id); nextFolders = normalized.folders
  } else if (input.folders !== undefined || input.document_folders !== undefined || input.documentFolders !== undefined) {
    nextFolders = normalizeSelectionInput({ documentIds: existing.documentIds, folders: input.folders ?? input.document_folders ?? input.documentFolders }).folders
  }
  let incomingColumns = null
  if (['columns_config', 'columnsConfig', 'columns', 'columnAssetId', 'column_asset_id', 'columnAsset'].some(k => input[k] !== undefined)) {
    const prepared = prepareIncomingColumns(input, { allowId: true })
    if (!prepared.ok) return prepared
    if (!prepared.columns?.length) return { ok: false, code: 'empty_columns', error: '列定义不能为空' }
    incomingColumns = prepared.columns
  }
  return { ok: true, nextTitle, nextGrouping, nextDocumentIds, nextFolders, incomingColumns }
}

function updateReviewOp(ctx, input = {}, options = {}) {
  if (options.signal?.aborted) return { ok: false, code: 'aborted', error: '已取消' }
  const reviewId = input.reviewId ?? input.review_id ?? input.id ?? '', existingRow = loadReviewRow(ctx.db, reviewId)
  if (!existingRow) return { ok: false, code: 'review_not_found', error: `审查矩阵不存在：${String(reviewId)}` }
  const existing = serializeReview(existingRow), checked = validateUpdateInputs(existing, input)
  if (!checked.ok) return checked
  let docsResolved
  try { docsResolved = resolveSelection(ctx.docs, checked.nextDocumentIds.map(id => ({ id, folderId: checked.nextFolders[id]?.folderId ?? '', label: checked.nextFolders[id]?.label ?? '' })), checked.nextFolders) }
  catch (error) { return reviewFailureFromError(error) }
  const storedFolders = Object.fromEntries(docsResolved.map(d => [d.id, { folderId: d.folderId, label: d.folderLabel }]))
  const timestamp = nowIso()
  try {
    withSavepoint(ctx.db, 'matrix_review_update', () => {
      const existingColumns = loadReviewColumns(ctx.db, reviewId)
      const activeColumns = checked.incomingColumns ? applyColumnUpdates(ctx.db, reviewId, existingColumns, checked.incomingColumns, timestamp) : existingColumns
      rebuildOrSyncRows(ctx.db, reviewId, docsResolved, activeColumns, checked.nextGrouping, existing.documentGrouping, timestamp)
      const result = ctx.db.prepare('UPDATE doc_matrix_reviews SET title=?, model=?, columns_json=?, document_ids_json=?, folders_json=?, document_grouping=?, revision=revision+1, updated_at=? WHERE id=? AND revision=?')
        .run(checked.nextTitle, input.model !== undefined && typeof input.model === 'string' ? input.model.trim() : existing.model, J(activeColumns), J(checked.nextDocumentIds), J(storedFolders), checked.nextGrouping, timestamp, reviewId, existing.revision)
      if (result.changes !== 1) throw matrixError('revision_conflict', '矩阵已被其他窗口更新，请刷新后重试', 409, { expectedRevision: existing.revision, currentRevision: loadReviewRow(ctx.db, reviewId)?.revision ?? existing.revision })
    })
  } catch (error) { return reviewFailureFromError(error) }
  return reviewDetailOp(ctx, { id: reviewId })
}

function deleteReviewOp(ctx, input = {}, options = {}) {
  if (options.signal?.aborted) return { ok: false, code: 'aborted', error: '已取消' }
  const reviewId = typeof input === 'string' ? input : (input.reviewId ?? input.review_id ?? input.id ?? '')
  const row = loadReviewRow(ctx.db, reviewId)
  if (!row) return { ok: false, code: 'review_not_found', error: `审查矩阵不存在：${String(reviewId)}` }
  const expectedProvided = input && typeof input === 'object' && (input.expectedRevision !== undefined || input.expected_revision !== undefined)
  const expectedRevision = input && typeof input === 'object' ? (input.expectedRevision ?? input.expected_revision) : undefined
  if (expectedProvided && Number(expectedRevision) !== row.revision) {
    return { ok: false, code: 'revision_conflict', error: `矩阵已被其他窗口更新（当前 r${row.revision}，提交基于 r${Number(expectedRevision)}）`, expectedRevision: Number(expectedRevision), currentRevision: row.revision }
  }
  try {
    withSavepoint(ctx.db, 'matrix_review_delete', () => {
      ctx.db.prepare('DELETE FROM doc_matrix_cells WHERE review_id=?').run(row.id)
      ctx.db.prepare('DELETE FROM doc_matrix_row_sources WHERE row_id IN (SELECT id FROM doc_matrix_rows WHERE review_id=?)').run(row.id)
      ctx.db.prepare('DELETE FROM doc_matrix_rows WHERE review_id=?').run(row.id)
      ctx.db.prepare('DELETE FROM doc_matrix_columns WHERE review_id=?').run(row.id)
      if (ctx.db.prepare('DELETE FROM doc_matrix_reviews WHERE id=? AND revision=?').run(row.id, row.revision).changes !== 1) {
        throw matrixError('revision_conflict', '矩阵已被其他窗口更新，删除被拒绝', 409)
      }
    })
  } catch (error) { return reviewFailureFromError(error) }
  return { ok: true, deleted: true, reviewId: row.id, title: row.title }
}

function importWorkflowColumnsOp(ctx, input = {}, options = {}) {
  if (options.signal?.aborted) return { ok: false, code: 'aborted', error: '已取消' }
  let raw = null, assetId = null, variant = 'standard'
  try {
    const yamlText = input.yaml ?? input.yamlText ?? input.yaml_text ?? input.text
    if (typeof yamlText === 'string') raw = parseColumnsYaml(yamlText)
    else if (Array.isArray(input.columns)) raw = { columns: input.columns }
    else if (input.assetId !== undefined || input.asset_id !== undefined || input.asset !== undefined) {
      const loaded = loadColumnAsset(input.assetId ?? input.asset_id ?? input.asset)
      assetId = loaded.id; variant = loaded.variant ?? 'standard'; raw = { columns: loaded.columns }
    } else if (input.data && typeof input.data === 'object') raw = input.data
    else return { ok: false, code: 'asset_required', error: '需要 assetId、yaml 或 columns' }
  } catch (error) {
    if (['yaml_parse_error', 'asset_not_found'].includes(error?.code)) return reviewFailureFromError(error)
    throw error
  }
  const validated = validateWorkflowColumns(raw, { extended: false })
  if (!validated.ok) return validated
  const columns = validated.columns
  if (input.reviewId !== undefined || input.review_id !== undefined) {
    const updated = updateReviewOp(ctx, { reviewId: input.reviewId ?? input.review_id, expectedRevision: input.expectedRevision ?? input.expected_revision, columns_config: columns }, options)
    return updated.ok ? { ...updated, assetId: assetId ?? undefined, variant, columnCount: columns.length, persisted: true } : updated
  }
  return { ok: true, assetId: assetId ?? undefined, variant, columnCount: columns.length, columns, persisted: false }
}

export function createMatrixReviews({ db, docs = null, docx = null } = {}) {
  ensureMatrixReviewTables(db)
  void docx
  const ctx = { db, docs }
  return {
    ensureTables: () => ensureMatrixReviewTables(db),
    listReviews: (options = {}) => listReviewsOp(ctx, options),
    createReview: (input = {}, options = {}) => createReviewOp(ctx, input, options),
    updateReview: (input = {}, options = {}) => updateReviewOp(ctx, input, options),
    deleteReview: (input = {}, options = {}) => deleteReviewOp(ctx, input, options),
    reviewDetail: (input = {}, options = {}) => reviewDetailOp(ctx, input, options),
    importWorkflowColumns: (input = {}, options = {}) => importWorkflowColumnsOp(ctx, input, options),
    validateWorkflowColumns,
    syncRowsForDocumentChange: (input = {}, options = {}) => syncRowsForDocumentChangeOp(ctx, input, options),
    parseColumnsYaml, loadColumnAsset,
    buildMatrixExportProjection: (input = {}, options = {}) => buildMatrixExportProjectionOp(ctx, input, options),
    _internal: {
      db, loadReviewRow: id => loadReviewRow(db, id), loadReviewColumns: id => loadReviewColumns(db, id),
      loadReviewRows: id => loadReviewRows(db, id), loadReviewCells: id => loadReviewCells(db, id),
      recoverExpiredGeneration: (id, nowMs) => recoverExpiredGeneration(db, id, nowMs),
      nowIso, parseJson, withSavepoint: (name, fn) => withSavepoint(db, name, fn),
    },
  }
}

export function mountMatrixReviews({ apiRoute, json, service }) {
  const finish = result => json(result, result?.ok ? 200 : reviewStatusOf(result))
  apiRoute('/matrix/reviews', ['GET', 'HEAD', 'POST'], async request =>
    finish(request.method === 'POST' ? service.createReview((await request.json()) ?? {}, { signal: request.signal }) : service.listReviews({ signal: request.signal })))
  apiRoute('/matrix/reviews/item', ['GET', 'HEAD'], async request => {
    const q = new URL(request.url).searchParams
    return finish(service.reviewDetail({ id: q.get('id') ?? q.get('reviewId') ?? q.get('review_id') ?? '' }, { signal: request.signal }))
  })
  apiRoute('/matrix/reviews/update', ['POST'], async request => finish(service.updateReview((await request.json()) ?? {}, { signal: request.signal })))
  apiRoute('/matrix/reviews/delete', ['POST'], async request => finish(service.deleteReview((await request.json()) ?? {}, { signal: request.signal })))
  apiRoute('/matrix/columns/import-workflow', ['POST'], async request => finish(service.importWorkflowColumns((await request.json()) ?? {}, { signal: request.signal })))
  return service
}

export function registerMatrixReviewTools(ctx, { service, defineTool }) {
  ctx.tools.register(defineTool({
    name: 'matrix_review_create',
    description: '创建多文档审查矩阵：选定文书/文件夹与列组（可按 columnAssetId 导入随包工作流列资产），生成稳定行与逐格 (row_id, column_id) 身份。结果仅为审查工作底稿，不构成法律意见。',
    parameters: {
      title: { type: 'string', required: true, description: '矩阵标题。' },
      documentIds: { type: 'array', required: true, items: { type: 'string' }, description: '所选文书 id 列表。' },
      documentGrouping: { type: 'string', description: 'document（默认）或 folder。' },
      columnsConfig: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '列定义（index/name/format/prompt/tags?）。' },
      columnAssetId: { type: 'string', description: '从随包列资产导入列组：nda-tabular-review / commercial-agreement-tabular-review / diligence/ma-diligence。' },
      folders: { type: 'object', additionalProperties: true, description: '可选：documentId → folderId 映射（folder 分组）。' },
      model: { type: 'string', description: '可选模型标识。' },
    },
    execute: (args, exec) => Promise.resolve().then(() => service.createReview(args ?? {}, { signal: exec?.signal })),
    presentCall: () => ({ card: 'generic', title: '创建审查矩阵', kind: 'write' }),
  }))
  ctx.tools.register(defineTool({
    name: 'matrix_review_read',
    description: '读取审查矩阵详情（列/行/格与差量统计）；不传 reviewId 时列出全部矩阵。',
    parameters: { reviewId: { type: 'string', description: '矩阵 id（matrix_review_create 返回）；省略则列出矩阵。' } },
    execute: (args, exec) => Promise.resolve().then(() => {
      const id = args?.reviewId ?? args?.id
      return id ? service.reviewDetail({ id }, { signal: exec?.signal }) : service.listReviews({ signal: exec?.signal })
    }),
    presentCall: () => ({ card: 'generic', title: '读取审查矩阵', kind: 'read' }),
  }))
}
