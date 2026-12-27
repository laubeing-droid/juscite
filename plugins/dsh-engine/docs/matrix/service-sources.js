// Matrix upload source preparation, step/run serialization, and result aggregation.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { nowIso } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'
import { matrixError, parseRowJson } from './schema.js'
import { isOpenablePdfBytes, openablePdfPath, hasOpenablePdfRendition, parseUploadPayload } from './presets.js'

export function uploadsBase(docs) {
  const base = process.env.JUSCITE_DATA_DIR || (typeof docs?.exportRoot === 'function' ? docs.exportRoot() : '')
  return base ? join(base, 'docs-matrix-uploads') : ''
}

export function prepareUploadSource(docs, source, runId) {
  const isUpload = typeof source.fileName === 'string' || typeof source.filename === 'string'
    || typeof source.contentBase64 === 'string' || typeof source.content_base64 === 'string'
  if (!isUpload) return source
  const fileName = String(source.fileName ?? source.filename ?? source.sourceId ?? 'upload').trim()
  const base64 = typeof source.contentBase64 === 'string' ? source.contentBase64 : (typeof source.content_base64 === 'string' ? source.content_base64 : '')
  const bytes = base64 !== '' ? Buffer.from(base64, 'base64') : Buffer.from(typeof source.text === 'string' ? source.text : '', 'utf8')
  const root = uploadsBase(docs)
  let originalPath = ''
  if (root) {
    const dir = join(root, runId)
    mkdirSync(dir, { recursive: true })
    const safeName = fileName.replace(/[\\/:*?"<>|\x00-\x1F]/g, '_').slice(0, 80) || 'upload'
    originalPath = join(dir, `${newId().slice(0, 8)}-${safeName}`)
    writeFileSync(originalPath, bytes)
  }
  const explicitText = base64 === '' && typeof source.text === 'string' ? source.text : ''
  const parsed = parseUploadPayload(bytes, fileName, explicitText, source.paragraphs)
  const useParsed = parsed.status === 'parsed' && (!Array.isArray(source.paragraphs) || source.paragraphs.length === 0)
  return {
    ...source, fileName,
    originalSaved: Boolean(originalPath && existsSync(originalPath) && statSync(originalPath).size > 0),
    paragraphs: useParsed ? parsed.paragraphs : (source.paragraphs ?? []),
    images: Array.isArray(source.images) ? source.images : [],
    upload: {
      fileName, bytes: bytes.length, status: parsed.status,
      ...(parsed.error ? { error: parsed.error } : {}),
      ...(originalPath ? { originalPath } : {}),
      ...(typeof source.previewPath === 'string' && source.previewPath ? { previewPath: source.previewPath } : {}),
    },
  }
}

export function serializeSources({ db, docs }, runId, manifest) {
  return (manifest ?? []).map((source, index) => {
    const upload = source.upload ?? null
    const textLength = Array.isArray(source.paragraphs) ? source.paragraphs.reduce((t, r) => t + String(r?.text ?? r ?? '').length, 0) : 0
    let originalSaved = false
    if (upload?.originalPath) { try { originalSaved = existsSync(upload.originalPath) && statSync(upload.originalPath).size > 0 } catch { originalSaved = false } }
    if (!originalSaved && (source.originalSaved === true || textLength > 0 || (source.images?.length ?? 0) > 0)) originalSaved = true
    if (!originalSaved && source.documentId) {
      try {
        const doc = docs?.getDocument?.(String(source.documentId))
        originalSaved = Boolean(doc && (doc.attachment_path ? existsSync(doc.attachment_path) : String(doc.content ?? '').trim()))
      } catch { originalSaved = false }
    }
    let previewReady = false
    if (upload?.previewPath) previewReady = openablePdfPath(upload.previewPath)
    else if (source.documentId) previewReady = hasOpenablePdfRendition(db, source.documentId, source.sourceRevision)
    else if (source.sourceId && typeof docs?.getDocument === 'function') {
      try { const doc = docs.getDocument(String(source.sourceId)); if (doc) previewReady = hasOpenablePdfRendition(db, doc.id, source.sourceRevision) } catch {}
    }
    const parsed = upload ? upload.status === 'parsed' : (textLength > 0 || (source.images?.length ?? 0) > 0)
    const row = {
      row: index, sourceId: source.sourceId, sourceRevision: source.sourceRevision,
      status: parsed ? 'parsed' : 'needs_review', parsed: Boolean(parsed), textLength,
      originalSaved: Boolean(originalSaved), previewReady: Boolean(previewReady),
      ...(upload?.fileName ? { fileName: upload.fileName } : {}), ...(upload?.error ? { error: upload.error } : {}),
    }
    return {
      sourceId: source.sourceId, sourceRevision: source.sourceRevision, title: source.title ?? '',
      paragraphCount: source.paragraphs?.length ?? 0, imageCount: source.images?.length ?? 0,
      ...(upload?.fileName ? { fileName: upload.fileName } : {}),
      originalSaved: Boolean(originalSaved), previewReady: Boolean(previewReady),
      parsedCoverage: { totalRows: 1, parsedRows: parsed ? 1 : 0, failedRows: parsed ? 0 : 1, rows: [row] },
      ...(upload ? {
        originalDownloadUrl: `/matrix/uploads/original?runId=${encodeURIComponent(runId)}&sourceId=${encodeURIComponent(source.sourceId)}&revision=${encodeURIComponent(source.sourceRevision)}`,
        parseStatus: upload.status, ...(upload.error ? { parseError: upload.error } : {}),
      } : {}),
    }
  })
}

export function aggregateParsedCoverage(projection) {
  const rows = projection.flatMap(source => source.parsedCoverage?.rows ?? [])
  const failed = rows.filter(row => !row.parsed)
  return { totalRows: rows.length, parsedRows: rows.length - failed.length, failedRows: failed.length, coverage: rows.length ? (rows.length - failed.length) / rows.length : 0, rows, failed }
}

export function serializeStep(db, row, config) {
  const meta = parseRowJson(row.prompt_json, {}) ?? {}
  const attempts = db.prepare('SELECT * FROM doc_matrix_attempts WHERE step_id=? ORDER BY attempt_no').all(row.id).map(a => ({
    step_id: a.step_id, attempt_no: a.attempt_no, model_id: a.model_id, kind: a.kind,
    thread_id: a.thread_id, turn_id: a.turn_id, status: a.status, transport: a.transport,
    usage: parseRowJson(a.usage_json, {}), result: a.result_json ? parseRowJson(a.result_json, null) : null,
    error_code: a.error_code, stop_reason: a.stop_reason ?? '', raw_stop_reason: a.raw_stop_reason ?? '',
    transport_retries: Number(a.transport_retries ?? 0) || 0, started_at: a.started_at, ended_at: a.ended_at,
  }))
  const parsedResult = parseRowJson(row.result_json, null)
  return {
    id: row.id, run_id: row.run_id, source_id: row.source_id, source_revision: row.source_revision,
    group_no: row.group_no, chunk_no: row.chunk_no, role: row.role, column_ids: parseRowJson(row.column_ids_json, []),
    stage: meta.stage ?? '', aspect_id: meta.aspectId ?? null, data_type: meta.dataType ?? 'text',
    identifiers: meta.identifiers ?? [], parameters: meta.parameters ?? {},
    lane: (meta.dataType === 'image') || ((config.tools?.length ?? 0) > 0) ? 'real_turn' : 'text_json',
    status: row.status, error_code: row.error_code,
    stop_reason: row.stop_reason ?? '', raw_stop_reason: row.raw_stop_reason ?? '',
    stopReason: row.stop_reason ?? '', rawStopReason: row.raw_stop_reason ?? '',
    transport_retries: Number(row.transport_retries ?? 0) || 0,
    truncated: row.error_code === 'output_truncated' || parsedResult?.truncated === true,
    result: parsedResult, attempts,
  }
}

function dedupeRefs(refs) {
  const seen = new Set(), out = []
  for (const ref of refs ?? []) {
    const key = `${ref.sourceId}|${ref.sourceRevision}|${ref.paragraphIndex}|${ref.sentenceIndex ?? ''}|${ref.imageId ?? ''}`
    if (!seen.has(key)) { seen.add(key); out.push(ref) }
  }
  return out
}

function cellStatus(steps) {
  if (!steps.length) return 'queued'
  const statuses = steps.map(step => step.status)
  const bad = statuses.find(s => ['failed', 'cancelled', 'interrupted'].includes(s))
  if (bad) return statuses.includes('completed') ? 'partial' : bad
  if (statuses.includes('running')) return 'running'
  if (statuses.includes('queued')) return statuses.includes('completed') ? 'completed' : 'queued'
  if (statuses.includes('completed')) return 'completed'
  return statuses.includes('skipped') ? 'skipped' : 'queued'
}

function aggregateConceptCell(conceptSpec, steps, aspectId) {
  const items = [], refs = []
  let errorCode = '', reason = ''
  for (const step of steps) {
    if (step.status === 'completed') {
      for (const item of step.result?.items ?? []) {
        if (String(item?.id) !== String(conceptSpec.id)) continue
        items.push(...(item.extractedItems ?? [])); refs.push(...(item.refs ?? []))
      }
    } else if (step.status === 'skipped') {
      if (!reason) reason = step.result?.reason ?? step.error_code ?? 'skipped'
      if (!errorCode) errorCode = step.error_code ?? ''
    } else if (['failed', 'cancelled', 'interrupted'].includes(step.status) && !errorCode) {
      errorCode = step.error_code ?? step.status
    }
  }
  const status = cellStatus(steps)
  if (status === 'skipped' && !reason) reason = steps[0]?.result?.reason ?? steps[0]?.error_code ?? ''
  return {
    id: conceptSpec.id, name: conceptSpec.name, ...(aspectId !== null ? { aspectId } : {}),
    status, error_code: errorCode, ...(reason ? { reason } : {}),
    extractedItems: items, refs: dedupeRefs(refs), zeroItems: items.length === 0, modality: conceptSpec.modality ?? 'text',
  }
}

function aggregateSourceResult(config, source, steps) {
  const countBy = s => steps.filter(step => step.status === s).length
  const aspects = (config.aspects ?? []).map(aspectSpec => {
    const aspectSteps = steps.filter(step => step.stage === 'aspects' && step.aspect_id === aspectSpec.id)
    const items = [], refs = []
    let errorCode = ''
    for (const step of aspectSteps) {
      if (step.status === 'completed') {
        for (const item of step.result?.items ?? []) { items.push(...(item.extractedItems ?? [])); refs.push(...(item.refs ?? [])) }
      } else if (step.error_code && !errorCode) errorCode = step.error_code
    }
    const status = cellStatus(aspectSteps), deduped = dedupeRefs(refs)
    return {
      id: aspectSpec.id, name: aspectSpec.name, status,
      error_code: errorCode || (status === 'skipped' ? (aspectSteps[0]?.result?.reason ?? aspectSteps[0]?.error_code ?? '') : ''),
      extractedItems: items, refs: deduped, paragraphIndexes: [...new Set(deduped.map(r => r.paragraphIndex))], zeroItems: items.length === 0,
    }
  })
  const aspectConcepts = (config.aspects ?? []).flatMap(a =>
    (a.concepts ?? []).map(c => aggregateConceptCell(c, steps.filter(s => s.stage === 'aspect_concepts' && s.aspect_id === a.id), a.id)))
  const documentConcepts = (config.concepts ?? []).map(c =>
    aggregateConceptCell(c, steps.filter(s => (s.stage === 'document_concepts' || s.stage === 'document_concepts_image') && (s.column_ids ?? []).includes(c.id)), null))
  const coverage = {
    totalSteps: steps.length, completedSteps: countBy('completed'), failedSteps: countBy('failed'),
    skippedSteps: countBy('skipped'), interruptedSteps: countBy('interrupted'), cancelledSteps: countBy('cancelled'),
    queuedSteps: countBy('queued'), runningSteps: countBy('running'),
  }
  return { sourceId: source.sourceId, sourceRevision: source.sourceRevision, title: source.title ?? '', aspects, aspectConcepts, documentConcepts, coverage, legal_status: 'UNVERIFIED', authority_status: 'UNKNOWN' }
}

export function aggregateRunResult(config, manifest, serializedSteps) {
  const totals = { totalSteps: 0, completedSteps: 0, failedSteps: 0, skippedSteps: 0, interruptedSteps: 0, cancelledSteps: 0, queuedSteps: 0, runningSteps: 0 }
  const sources = (manifest ?? []).map(source => {
    const steps = serializedSteps.filter(s => String(s.source_id) === String(source.sourceId) && Number(s.source_revision) === Number(source.sourceRevision))
    const row = aggregateSourceResult(config, source, steps)
    for (const key of Object.keys(totals)) totals[key] += row.coverage[key] ?? 0
    return row
  })
  return { sources, coverage: totals, legal_status: 'UNVERIFIED', authority_status: 'UNKNOWN', disclaimer: '模型抽取结果仅为候选，不构成法律意见；法律依据未核验（未核法）。' }
}

export function attachSourceState(result, projection) {
  for (let i = 0; i < (result.sources ?? []).length; i += 1) {
    const state = projection[i]
    if (!state) continue
    Object.assign(result.sources[i], { originalSaved: state.originalSaved, previewReady: state.previewReady, parsedCoverage: state.parsedCoverage, ...(state.fileName ? { fileName: state.fileName } : {}) })
  }
  return result
}

export function serializeRun({ db, docs }, runId) {
  const row = db.prepare('SELECT * FROM doc_matrix_runs WHERE id=?').get(String(runId ?? ''))
  if (!row) throw matrixError('run_not_found', '矩阵作业不存在', 404)
  const config = parseRowJson(row.config_json, {}) ?? {}, manifest = parseRowJson(row.source_manifest_json, []) ?? []
  const steps = db.prepare('SELECT * FROM doc_matrix_steps WHERE run_id=? ORDER BY rowid').all(row.id).map(s => serializeStep(db, s, config))
  const projection = serializeSources({ db, docs }, row.id, manifest)
  const result = attachSourceState(aggregateRunResult(config, manifest, steps), projection)
  return {
    id: row.id, caseId: row.case_id, workflowId: row.workflow_id, workflowRevision: row.workflow_revision,
    status: row.status, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at,
    modelChain: config.modelChain ?? [],
    ...(config.modelSelection ? { modelSelection: config.modelSelection } : {}),
    ...(config.confirmedModel ? { confirmedModel: config.confirmedModel } : {}),
    config, sources: projection,
    originalSaved: projection.length > 0 && projection.every(s => s.originalSaved),
    previewReady: projection.length > 0 && projection.every(s => s.previewReady),
    parsedCoverage: aggregateParsedCoverage(projection),
    steps, coverage: result.coverage, result, legal_status: 'UNVERIFIED', authority_status: 'UNKNOWN',
  }
}

export function finalizeRunStatus({ db, docs }, runId) {
  const row = db.prepare('SELECT * FROM doc_matrix_runs WHERE id=?').get(String(runId ?? ''))
  if (!row) return
  const counts = { queued: 0, running: 0, completed: 0, failed: 0, skipped: 0, cancelled: 0, interrupted: 0 }
  for (const s of db.prepare('SELECT status FROM doc_matrix_steps WHERE run_id=?').all(runId)) counts[s.status] = (counts[s.status] ?? 0) + 1
  if (counts.running > 0) return
  const config = parseRowJson(row.config_json, {}) ?? {}, manifest = parseRowJson(row.source_manifest_json, []) ?? []
  const projection = serializeSources({ db, docs }, runId, manifest)
  const failedSources = projection.filter(s => (s.parsedCoverage?.failedRows ?? 0) > 0).length
  const status = counts.interrupted > 0 ? 'interrupted' : counts.cancelled > 0 ? 'cancelled'
    : (counts.failed > 0 || failedSources > 0) ? (counts.completed > 0 ? 'partial' : 'failed')
      : counts.skipped > 0 ? (counts.completed > 0 ? 'partial' : 'skipped')
        : counts.completed > 0 ? 'completed' : counts.queued > 0 ? 'queued' : 'failed'
  const serialized = db.prepare('SELECT * FROM doc_matrix_steps WHERE run_id=? ORDER BY rowid').all(runId).map(s => serializeStep(db, s, config))
  const result = attachSourceState(aggregateRunResult(config, manifest, serialized), projection)
  db.prepare('UPDATE doc_matrix_runs SET status=?, result_json=?, updated_at=? WHERE id=?').run(status, JSON.stringify(result), nowIso(), runId)
  return status
}

export function getSourceOriginalOp({ db }, input = {}) {
  const row = db.prepare('SELECT * FROM doc_matrix_runs WHERE id=?').get(String(input.runId ?? input.id ?? ''))
  if (!row) throw matrixError('run_not_found', '矩阵作业不存在', 404)
  const manifest = parseRowJson(row.source_manifest_json, []) ?? []
  const source = manifest.find(item => String(item.sourceId) === String(input.sourceId ?? '')
    && (input.revision === undefined || input.revision === null || input.revision === '' || Number(item.sourceRevision) === Number(input.revision)))
  const originalPath = source?.upload?.originalPath
  if (!source || !originalPath || !existsSync(originalPath)) throw matrixError('original_not_found', '原件不存在或未保存', 404)
  return { ok: true, sourceId: source.sourceId, revision: source.sourceRevision, fileName: source.upload.fileName || source.fileName || 'original', bytes: readFileSync(originalPath) }
}

export function recordSourcePreviewOp({ db, docs }, input = {}) {
  const runId = String(input.runId ?? input.id ?? ''), sourceId = String(input.sourceId ?? '')
  const row = db.prepare('SELECT * FROM doc_matrix_runs WHERE id=?').get(runId)
  if (!row) throw matrixError('run_not_found', '矩阵作业不存在', 404)
  const manifest = parseRowJson(row.source_manifest_json, []) ?? []
  const source = manifest.find(item => String(item.sourceId) === sourceId
    && (input.revision === undefined || input.revision === null || input.revision === '' || Number(item.sourceRevision) === Number(input.revision)))
  if (!source) throw matrixError('source_not_found', '矩阵来源不存在', 404)
  const bytes = Buffer.from(String(input.previewBase64 ?? input.pdfBase64 ?? ''), 'base64')
  if (!isOpenablePdfBytes(bytes)) return { ok: false, code: 'preview_not_openable_pdf', error: '只有实际可打开的 PDF（%PDF- 头）才置 previewReady' }
  const root = uploadsBase(docs)
  if (!root) throw matrixError('upload_storage_unavailable', '矩阵上传目录不可用', 503)
  const dir = join(root, runId)
  mkdirSync(dir, { recursive: true })
  const previewPath = join(dir, `preview-${newId().slice(0, 8)}.pdf`)
  writeFileSync(previewPath, bytes)
  source.upload = { ...(source.upload ?? { fileName: source.fileName ?? '' }), previewPath }
  db.prepare('UPDATE doc_matrix_runs SET source_manifest_json=?, updated_at=? WHERE id=?').run(JSON.stringify(manifest), nowIso(), runId)
  return { ok: true, sourceId, previewReady: true, run: serializeRun({ db, docs }, runId) }
}
