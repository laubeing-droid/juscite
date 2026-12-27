// Matrix reviews low-level SQLite store helpers, row/cell loaders, and lease recovery.
import { existsSync, readFileSync } from 'node:fs'
import { nowIso, parseJson } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'
import { matrixError } from './schema.js'
import { decodeUploadText, hasOpenablePdfRendition } from './presets.js'
import { parseCellContent, checkCellFormat, sanitizeFilename, extractCitationMarkers, formatCellForExport } from './cell-format.js'

const EXPECTED_REVIEW_CODES = new Set([
  'document_not_found', 'review_not_found', 'column_id_conflict', 'revision_conflict', 'columns_invalid',
  'yaml_parse_error', 'asset_not_found', 'docs_unavailable', 'invalid_title', 'invalid_grouping', 'empty_documents', 'empty_columns',
])

export function reviewFailureFromError(error) {
  const code = error?.code
  if (code && EXPECTED_REVIEW_CODES.has(code)) {
    const extra = {}
    for (const key of ['issues', 'expectedRevision', 'currentRevision']) if (error[key] !== undefined) extra[key] = error[key]
    return { ok: false, code, error: error instanceof Error ? error.message : String(error), ...extra }
  }
  throw error
}

export function withSavepoint(db, name, fn) {
  db.exec(`SAVEPOINT ${name}`)
  try { const value = fn(); db.exec(`RELEASE ${name}`); return value } catch (error) {
    try { db.exec(`ROLLBACK TO ${name}`) } catch {}
    try { db.exec(`RELEASE ${name}`) } catch {}
    throw error
  }
}

export function findDocument(docs, id) {
  const docId = String(id ?? '')
  if (!docId) throw matrixError('document_not_found', '缺少文书 id', 404)
  if (!docs || typeof docs.getDocument !== 'function') throw matrixError('docs_unavailable', '文书服务不可用，无法读取文书', 503)
  let doc = null
  try { doc = docs.getDocument(docId) } catch { doc = null }
  if (!doc || doc.deleted_at) throw matrixError('document_not_found', `文书不存在或已删除：${docId}`, 404)
  const revision = Number(doc.revision)
  return {
    id: String(doc.id), title: String(doc.title ?? '').trim() || 'Untitled document',
    revision: Number.isSafeInteger(revision) && revision >= 1 ? revision : 1,
    caseId: String(doc.case_id ?? doc.caseId ?? ''), folderId: String(doc.folder_id ?? doc.folderId ?? ''),
  }
}

export function normalizeSelectionInput(input = {}) {
  const rawList = input.documentIds ?? input.document_ids ?? input.documents
  const explicitFolders = input.folders ?? input.document_folders ?? input.documentFolders ?? null
  const entries = []
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      if (typeof item === 'string' && item.trim() !== '') entries.push({ id: item.trim(), folderId: '', label: '' })
      else if (item && typeof item === 'object') {
        const id = item.id ?? item.documentId ?? item.document_id
        if (typeof id === 'string' && id.trim() !== '') {
          entries.push({ id: id.trim(), folderId: String(item.folderId ?? item.folder_id ?? ''), label: String(item.label ?? item.folderLabel ?? item.groupLabel ?? '') })
        }
      }
    }
  }
  const folders = {}
  if (explicitFolders && typeof explicitFolders === 'object' && !Array.isArray(explicitFolders)) {
    for (const [docId, val] of Object.entries(explicitFolders)) {
      if (val && typeof val === 'object') folders[String(docId)] = { folderId: String(val.folderId ?? val.folder_id ?? val.id ?? ''), label: String(val.label ?? val.name ?? '') }
      else if (typeof val === 'string') folders[String(docId)] = { folderId: val, label: '' }
    }
  }
  const seen = new Set(), selection = [], nextFolders = {}
  for (const entry of entries) {
    if (seen.has(entry.id)) continue
    seen.add(entry.id); selection.push(entry)
    const f = folders[entry.id] ?? { folderId: '', label: '' }
    nextFolders[entry.id] = { folderId: entry.folderId || f.folderId || '', label: entry.label || f.label || '' }
  }
  return { selection, folders: nextFolders }
}

export function resolveSelection(docs, selection, storedFolders = {}) {
  return selection.map(entry => {
    const doc = findDocument(docs, entry.id), stored = storedFolders[entry.id] ?? {}
    const folderId = String(entry.folderId || stored.folderId || doc.folderId || doc.caseId || 'default')
    const folderLabel = String(entry.label || stored.label || (stored.folderId || entry.folderId ? folderId : '') || doc.caseId || '未分组')
    return { ...doc, folderId, folderLabel }
  })
}

export function buildRowInputs(documents, grouping) {
  if (grouping === 'folder') {
    const groups = new Map()
    for (const doc of documents) {
      const key = `folder:${doc.folderId}`
      if (!groups.has(key)) groups.set(key, { key, label: doc.folderLabel || doc.folderId || '未分组', rowType: 'folder', documentId: '', folderId: doc.folderId, sourceIds: [] })
      groups.get(key).sourceIds.push(doc.id)
    }
    return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key))
  }
  return documents.map(doc => ({ key: `document:${doc.id}`, label: doc.title || 'Untitled document', rowType: 'document', documentId: doc.id, folderId: '', sourceIds: [doc.id] }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key))
}

export function insertRowWithSourcesAndCells(db, reviewId, input, columns, documentsById, sortIndex, timestamp) {
  const rowId = newId('row')
  db.prepare('INSERT INTO doc_matrix_rows(id,review_id,label,row_type,document_id,folder_id,sort_index,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(rowId, reviewId, input.label, input.rowType, input.documentId ?? '', input.folderId ?? '', sortIndex, timestamp)
  input.sourceIds.forEach((docId, idx) => {
    db.prepare('INSERT INTO doc_matrix_row_sources(row_id,document_id,sort_index,source_revision,created_at) VALUES(?,?,?,?,?)')
      .run(rowId, docId, idx, documentsById.get(docId)?.revision ?? 0, timestamp)
  })
  const primaryId = input.documentId || input.sourceIds[0] || ''
  const primaryRev = documentsById.get(primaryId)?.revision ?? 0
  for (const column of columns) {
    db.prepare("INSERT INTO doc_matrix_cells(id,review_id,row_id,column_id,document_id,generation,status,content,source_revision,stale,created_at,updated_at) VALUES(?,?,?,?,?,0,'queued','',?,0,?,?)")
      .run(newId('cell'), reviewId, rowId, column.id, primaryId, primaryRev, timestamp, timestamp)
  }
  return rowId
}

export function insertCellsForColumn(db, reviewId, columnId, timestamp) {
  for (const row of db.prepare('SELECT * FROM doc_matrix_rows WHERE review_id=? ORDER BY sort_index, id').all(reviewId)) {
    if (db.prepare('SELECT id FROM doc_matrix_cells WHERE review_id=? AND row_id=? AND column_id=?').get(reviewId, row.id, columnId)) continue
    const source = db.prepare('SELECT document_id, source_revision FROM doc_matrix_row_sources WHERE row_id=? ORDER BY sort_index LIMIT 1').get(row.id)
    db.prepare("INSERT INTO doc_matrix_cells(id,review_id,row_id,column_id,document_id,generation,status,content,source_revision,stale,created_at,updated_at) VALUES(?,?,?,?,?,0,'queued','',?,0,?,?)")
      .run(newId('cell'), reviewId, row.id, columnId, row.document_id || source?.document_id || '', source?.source_revision ?? 0, timestamp, timestamp)
  }
}

export const loadReviewRow = (db, reviewId) => (reviewId ? db.prepare('SELECT * FROM doc_matrix_reviews WHERE id=?').get(String(reviewId)) ?? null : null)

export function recoverExpiredGeneration(db, reviewId, nowMs = Date.now()) {
  const row = loadReviewRow(db, reviewId)
  if (!row || String(row.generation_status ?? 'idle') !== 'running' || (Number(row.generation_lease_expires_at) || 0) > nowMs) return false
  const ts = nowIso(), staleCounter = Number(row.generation_counter) || 0, nextCounter = staleCounter + 1
  try {
    withSavepoint(db, 'matrix_lease_recover', () => {
      db.prepare(`UPDATE doc_matrix_cells SET status='interrupted', generation=?, error_text=CASE WHEN error_text='' THEN '租约过期（interrupted）' ELSE error_text END,
        error_code=CASE WHEN error_code='' THEN 'lease_expired' ELSE error_code END, updated_at=? WHERE review_id=? AND generation=? AND status='generating'`)
        .run(nextCounter, ts, row.id, staleCounter)
      db.prepare("UPDATE doc_matrix_generation_runs SET status='interrupted', ended_at=?, error_code='lease_expired' WHERE review_id=? AND status='running'").run(ts, row.id)
      db.prepare("UPDATE doc_matrix_reviews SET generation_status='idle', generation_id='', generation_lease_expires_at=0, generation_counter=?, updated_at=? WHERE id=? AND generation_id=?")
        .run(nextCounter, ts, row.id, row.generation_id)
    })
  } catch { /* non-blocking */ }
  return true
}

export function loadReviewColumns(db, reviewId) {
  return db.prepare('SELECT * FROM doc_matrix_columns WHERE review_id=? ORDER BY idx, id').all(reviewId).map(row => {
    const tags = parseJson(row.tags_json, [])
    return { id: row.id, index: row.idx, name: row.name, format: row.format, prompt: row.prompt, ...(tags.length ? { tags } : {}) }
  })
}

export function loadReviewRows(db, reviewId) {
  const rows = db.prepare('SELECT * FROM doc_matrix_rows WHERE review_id=? ORDER BY sort_index, id').all(reviewId)
  const sources = db.prepare(`SELECT s.row_id, s.document_id, s.sort_index, s.source_revision FROM doc_matrix_row_sources s
    JOIN doc_matrix_rows r ON r.id=s.row_id WHERE r.review_id=? ORDER BY s.row_id, s.sort_index`).all(reviewId)
  const byRow = new Map()
  for (const s of sources) {
    if (!byRow.has(s.row_id)) byRow.set(s.row_id, [])
    byRow.get(s.row_id).push({ documentId: s.document_id, sourceRevision: s.source_revision, sortIndex: s.sort_index })
  }
  return rows.map(row => {
    const list = byRow.get(row.id) ?? []
    return {
      id: row.id, reviewId: row.review_id, label: row.label, rowType: row.row_type,
      documentId: row.document_id || null, folderId: row.folder_id || null, sortIndex: row.sort_index,
      sourceIds: list.map(item => item.documentId), sources: list, createdAt: row.created_at,
    }
  })
}

export function loadReviewCells(db, reviewId) {
  const columnsById = new Map(loadReviewColumns(db, reviewId).map(col => [col.id, col]))
  const rows = db.prepare(`SELECT c.*, r.sort_index AS row_sort, col.idx AS col_idx
    FROM doc_matrix_cells c LEFT JOIN doc_matrix_rows r ON r.id=c.row_id LEFT JOIN doc_matrix_columns col ON col.id=c.column_id
    WHERE c.review_id=? ORDER BY COALESCE(r.sort_index,0), COALESCE(col.idx,0), c.id`).all(reviewId)
  return rows.map(row => {
    const parsed = parseCellContent(row.content), column = columnsById.get(row.column_id) ?? null
    const errorText = row.status === 'error' ? (String(row.error_text ?? '').trim() || (parsed?.summary ?? '') || String(row.content ?? '').trim() || '') : ''
    const hasSourceVersion = Boolean((Number(row.source_revision) || 0) > 0 || (Number(row.generation) || 0) > 0)
    const verification = hasSourceVersion && parsed && row.status === 'done'
      ? checkCellFormat({ summary: parsed.summary, reasoning: parsed.reasoning, format: column?.format ?? '', tags: column?.tags ?? [], confidence: parsed.confidence, hasSource: Boolean((Number(row.source_revision) || 0) > 0 || parsed?.source) })
      : null
    return {
      id: row.id, reviewId: row.review_id, rowId: row.row_id, columnId: row.column_id,
      columnIndex: row.col_idx ?? null, documentId: row.document_id || null, generation: row.generation,
      status: row.status, content: row.content, sourceRevision: row.source_revision, stale: row.stale === 1,
      createdAt: row.created_at, updatedAt: row.updated_at,
      parsedInfo: parsed ? { summary: parsed.summary, flag: parsed.flag ?? null, reasoning: parsed.reasoning, ...(parsed.confidence !== undefined ? { confidence: parsed.confidence } : {}), ...(parsed.source ? { source: parsed.source } : {}) } : null,
      error: errorText, errorCode: row.error_code ?? '',
      source: { documentId: row.document_id || null, sourceRevision: row.source_revision ?? 0 },
      version: { generation: row.generation, sourceRevision: row.source_revision ?? 0, updatedAt: row.updated_at },
      verification,
    }
  })
}

export function sourceUploadState({ db, docs }, documentId, revisionInput) {
  let doc = null, originalSaved = false, textLength = 0
  try { doc = docs?.getDocument?.(String(documentId)) } catch { doc = null }
  if (doc) {
    textLength = String(doc.content ?? '').trim().length
    if (doc.attachment_path) {
      try { originalSaved = existsSync(doc.attachment_path) } catch { originalSaved = false }
      if (originalSaved && /\.(txt|md|markdown|csv)$/i.test(doc.attachment_path)) {
        try { textLength = Math.max(textLength, decodeUploadText(readFileSync(doc.attachment_path)).trim().length) } catch {}
      }
    }
    if (!originalSaved) originalSaved = textLength > 0
  }
  const revision = Number.isSafeInteger(Number(revisionInput)) && Number(revisionInput) > 0 ? Number(revisionInput) : Number(doc?.revision ?? 0)
  const previewReady = doc ? hasOpenablePdfRendition(db, doc.id, revision) : false
  const parsed = originalSaved && textLength > 0
  const row = {
    documentId: String(documentId), sourceRevision: revision, status: parsed ? 'parsed' : 'needs_review',
    parsed: Boolean(parsed), originalSaved: Boolean(originalSaved), previewReady: Boolean(previewReady), textLength,
    ...(parsed ? {} : { error: originalSaved ? 'text_unavailable' : 'original_missing' }),
  }
  return { originalSaved: Boolean(originalSaved), previewReady: Boolean(previewReady), parsedCoverage: { totalRows: 1, parsedRows: parsed ? 1 : 0, failedRows: parsed ? 0 : 1, rows: [row] } }
}

export const serializeReview = row => ({
  id: row.id, title: row.title, model: row.model ?? '', revision: row.revision,
  columns: parseJson(row.columns_json, []), documentIds: parseJson(row.document_ids_json, []),
  folders: parseJson(row.folders_json, {}), documentGrouping: row.document_grouping,
  createdAt: row.created_at, updatedAt: row.updated_at,
})

export function reviewGenerationView(db, row) {
  const lastRunRow = db.prepare('SELECT * FROM doc_matrix_generation_runs WHERE review_id=? ORDER BY started_at DESC, rowid DESC LIMIT 1').get(row.id)
  const attempts = lastRunRow
    ? db.prepare('SELECT * FROM doc_matrix_generation_attempts WHERE review_id=? AND run_id=? ORDER BY id').all(row.id, lastRunRow.id).map(a => ({
      id: a.id, reviewId: a.review_id, runId: a.run_id, rowId: a.row_id, columnIds: parseJson(a.column_ids_json, []),
      generation: a.generation || '', lane: a.lane, modelId: a.model_id, transport: a.transport,
      threadId: a.thread_id || '', turnId: a.turn_id || '', status: a.status, errorCode: a.error_code || '',
      usage: parseJson(a.usage_json, {}), startedAt: a.started_at, endedAt: a.ended_at || '',
    }))
    : []
  return {
    status: String(row.generation_status ?? 'idle'), generationId: String(row.generation_id ?? ''),
    leaseExpiresAt: Number(row.generation_lease_expires_at ?? 0) || 0, counter: Number(row.generation_counter ?? 0) || 0,
    lastRun: lastRunRow ? {
      id: lastRunRow.id, status: lastRunRow.status, generationId: lastRunRow.generation_id,
      reviewRevision: lastRunRow.review_revision, errorCode: lastRunRow.error_code || '',
      startedAt: lastRunRow.started_at, endedAt: lastRunRow.ended_at || '',
      summary: parseJson(lastRunRow.summary_json, {}), attempts,
    } : null,
  }
}

export function buildMatrixExportProjectionOp(ctx, input = {}, options = {}) {
  if (options.signal?.aborted) return { ok: false, code: 'aborted', error: '已取消' }
  const reviewId = typeof input === 'string' ? input : (input.reviewId ?? input.review_id ?? input.id ?? '')
  const row = loadReviewRow(ctx.db, reviewId)
  if (!row) return { ok: false, code: 'review_not_found', error: `审查矩阵不存在：${String(reviewId)}` }
  const expectedRaw = input && typeof input === 'object' ? (input.expectedRevision ?? input.expected_revision) : undefined
  if (expectedRaw !== undefined && expectedRaw !== null) {
    if (!Number.isSafeInteger(Number(expectedRaw))) return { ok: false, code: 'invalid_revision', error: 'expectedRevision 必须是整数' }
    if (Number(expectedRaw) !== row.revision) return { ok: false, code: 'revision_conflict', error: `矩阵已被其他窗口更新（当前 r${row.revision}，请求基于 r${Number(expectedRaw)}）`, expectedRevision: Number(expectedRaw), currentRevision: row.revision }
  }
  const review = serializeReview(row)
  const columns = [...loadReviewColumns(ctx.db, review.id)].sort((a, b) => a.index - b.index || String(a.id).localeCompare(String(b.id)))
  const rows = loadReviewRows(ctx.db, review.id), cellByKey = new Map(loadReviewCells(ctx.db, review.id).map(c => [`${c.rowId}:${c.columnId}`, c]))
  const labelOf = rowItem => {
    if (rowItem.documentId) {
      try { const d = ctx.docs?.getDocument?.(String(rowItem.documentId)); if (d && !d.deleted_at) return String(d.filename || d.title || rowItem.label || d.id) } catch {}
    }
    return String(rowItem.label ?? rowItem.id ?? '')
  }
  const sourceRows = rows.flatMap(rowItem => {
    const docId = String(rowItem.documentId || rowItem.sourceIds?.[0] || ''), srcRev = String(rowItem.sources?.[0]?.sourceRevision ?? '')
    return columns.map(col => {
      const cell = cellByKey.get(`${rowItem.id}:${col.id}`) ?? null, parsed = cell?.parsedInfo ?? parseCellContent(cell?.content)
      const cits = parsed ? extractCitationMarkers(parsed.summary).map(i => i.raw) : []
      return [rowItem.id, labelOf(rowItem), docId, srcRev, col.id, col.name, col.format, cell?.status ?? 'missing', cell?.stale ? '1' : '0', String(cell?.generation ?? ''), formatCellForExport(cell), parsed?.reasoning ?? '', cits.length ? JSON.stringify(cits) : '']
    })
  })
  return {
    ok: true, reviewId: review.id, revision: review.revision, title: review.title, fileName: `${sanitizeFilename(review.title)}.xlsx`,
    columns: columns.map(c => ({ id: c.id, index: c.index, name: c.name, format: c.format, ...(c.tags ? { tags: [...c.tags] } : {}) })),
    header: ['Document', ...columns.map(c => c.name)],
    rows: rows.map(r => [labelOf(r), ...columns.map(c => formatCellForExport(cellByKey.get(`${r.id}:${c.id}`)))]),
    sourceSheet: { name: 'Sources', header: ['Row ID', 'Row', 'Document ID', 'Source Revision', 'Column ID', 'Column', 'Format', 'Status', 'Stale', 'Cell Revision', 'Value', 'Reasoning', 'Citations'], rows: sourceRows },
  }
}
