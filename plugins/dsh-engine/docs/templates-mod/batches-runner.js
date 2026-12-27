import { randomUUID } from 'node:crypto'
import { batchDocumentName, identifyingKey, rowFill } from '../upstream/ooxml-redline/template-batch.js'
import { fail, nowIso, parseJsonArray } from '../shared/utils.js'
import { documentXmlOf, jinjaFields, mappingOf, rowsOf, sourceName, strings } from './batches-io.js'
import {
  checkTemplateRef, getTemplateMeta, loadTemplateBytes, parseObjOr,
  rememberMapping, renderRow, templateFieldsFor,
} from './batches-render.js'

export const batchRow = (db, id) => db.prepare('SELECT * FROM doc_template_batches WHERE id = ?').get(id)
export const rowsOfBatch = (db, id) => db.prepare('SELECT * FROM doc_template_batch_rows WHERE batch_id = ? ORDER BY row_number').all(id)

export const toRowView = (row) => ({
  row: row.row_number, status: row.status,
  documentId: row.document_id || undefined, revision: row.document_revision ?? undefined,
  missing: parseJsonArray(row.missing_json), missingKeys: parseJsonArray(row.missing_keys_json),
  ...(row.error_code || row.error_message ? { error: { code: row.error_code || 'failed', message: row.error_message } } : {}),
})

export function countsOf(rows) {
  const counts = { completed: 0, failed: 0, cancelled: 0, interrupted: 0, skipped: 0, queued: 0, running: 0 }
  for (const row of rows) counts[row.status] = (counts[row.status] || 0) + 1
  return counts
}

function freeTitle(db, name, taken) {
  const base = name.replace(/\.docx$/i, '')
  let candidate = name
  for (let n = 2; taken.has(candidate) || db.prepare("SELECT COUNT(*) AS n FROM documents WHERE title=? AND deleted_at=''").get(candidate).n > 0; n++) {
    candidate = `${base} (${n}).docx`
  }
  return candidate
}

async function commitRow(deps, id, rowNumber, templateRef, meta, bytes, fill, title) {
  const { db, docs, docx } = deps
  db.exec('SAVEPOINT docs_template_row')
  try {
    checkTemplateRef(db, docs, templateRef)
    const written = await docx.registerGenerated({
      filename: title, contentBase64: bytes.toString('base64'),
      caseId: batchRow(db, id).case_id || '',
      sourceOf: `模板批处理：${meta.name} · 表格行 ${rowNumber}（批次 ${id}）`, deliverableBatch: id,
    })
    db.prepare(`UPDATE doc_template_batch_rows SET status='completed', document_id=?, document_revision=?,
      missing_json=?, missing_keys_json=?, error_code='', error_message='' WHERE batch_id=? AND row_number=?`)
      .run(written.document.id, written.revision, JSON.stringify(fill.missing), JSON.stringify(fill.missingKeys), id, rowNumber)
    db.exec('RELEASE docs_template_row')
    return written
  } catch (error) {
    try { db.exec('ROLLBACK TO docs_template_row') } catch {}
    try { db.exec('RELEASE docs_template_row') } catch {}
    throw error
  }
}

async function processOneRow(deps, ctx, row) {
  const { db, executeTemplateFill } = deps
  const { id, frozen, meta, template, fields, width, taken, state, controller } = ctx
  db.prepare("UPDATE doc_template_batch_rows SET status='running' WHERE batch_id=? AND row_number=?").run(id, row.row_number)
  try {
    const fill = rowFill(fields.fields, frozen.columns, JSON.parse(row.values_json), frozen.mapping, parseObjOr(row.entered_json, {}))
    if (fill.missing.length) {
      db.prepare(`UPDATE doc_template_batch_rows SET status='failed', missing_json=?, missing_keys_json=?,
        error_code='missing_fields', error_message=? WHERE batch_id=? AND row_number=?`)
        .run(JSON.stringify(fill.missing), JSON.stringify(fill.missingKeys), `缺少必填字段：${fill.missing.join('、')}`, id, row.row_number)
      return true
    }
    const rendered = await renderRow(executeTemplateFill, meta, template.bytes, fill, meta.fieldSchema, { signal: controller.signal })
    if (state.cancelled || controller.signal.aborted) {
      db.prepare("UPDATE doc_template_batch_rows SET status='interrupted' WHERE batch_id=? AND row_number=?").run(id, row.row_number)
      return false
    }
    if (!rendered.ok) {
      db.prepare(`UPDATE doc_template_batch_rows SET status='failed', error_code=?, error_message=? WHERE batch_id=? AND row_number=?`)
        .run(rendered.code || 'render_failed', rendered.message, id, row.row_number)
      return true
    }
    const name = batchDocumentName(meta.name, frozen.identifyingKey ? fill.fills[frozen.identifyingKey] : undefined, row.row_number, width)
    const title = freeTitle(db, name, taken)
    taken.add(title)
    await commitRow(deps, id, row.row_number, frozen.templateRef, meta, rendered.bytes, fill, title)
    return true
  } catch (error) {
    if (state.cancelled || controller.signal.aborted) {
      db.prepare("UPDATE doc_template_batch_rows SET status='interrupted' WHERE batch_id=? AND row_number=?").run(id, row.row_number)
      return false
    }
    db.prepare(`UPDATE doc_template_batch_rows SET status='failed', error_code=?, error_message=? WHERE batch_id=? AND row_number=?`)
      .run(String(error?.code || 'failed'), error instanceof Error ? error.message : String(error), id, row.row_number)
    return true
  }
}

async function runBatchLoop(deps, id, batch, frozen, rows, pending, state, controller) {
  const { db, docs, docx, live } = deps
  try {
    const meta = getTemplateMeta(db, docs, frozen.templateRef)
    const template = loadTemplateBytes(docx, meta, Number(batch.source_revision) || meta.sourceRevision)
    const fields = await templateFieldsFor(meta, template.bytes)
    const width = Math.max(3, String(Math.max(0, ...rows.map((r) => r.row_number))).length)
    const ctx = { id, frozen, meta, template, fields, width, taken: new Set(), state, controller }
    for (const row of pending) {
      if (state.cancelled || controller.signal.aborted) break
      if (!(await processOneRow(deps, ctx, row))) break
    }
    const counts = countsOf(rowsOfBatch(db, id))
    const status = counts.queued > 0 || counts.running > 0 ? 'interrupted'
      : counts.interrupted > 0 ? (state.cancelled ? 'cancelled' : 'interrupted') : 'completed'
    db.prepare('UPDATE doc_template_batches SET status=?, updated_at=? WHERE id=?').run(status, nowIso(), id)
  } catch (error) {
    db.prepare('UPDATE doc_template_batches SET status=?, updated_at=? WHERE id=?')
      .run(error?.code === 'template_changed' ? 'failed' : 'interrupted', nowIso(), id)
    db.prepare(`UPDATE doc_template_batch_rows SET status='failed', error_code=?, error_message=? WHERE batch_id=? AND status IN ('queued','running')`)
      .run(String(error?.code || 'batch_failed'), error instanceof Error ? error.message : String(error), id)
  } finally {
    live.delete(id)
  }
}

export function createBatch(deps, request) {
  const { db, docs, docx } = deps
  const meta = checkTemplateRef(db, docs, request?.templateRef)
  const columns = strings(request?.columns, 'columns'), mapping = mappingOf(request?.mapping), rows = rowsOf(request?.rows)
  const seen = new Set()
  for (const row of rows) {
    if (seen.has(row.row)) fail(`第 ${row.row} 行在请求里重复；每一行只能出现一次。`, 400)
    seen.add(row.row)
  }
  const skippedIn = Array.isArray(request?.skipped) ? request.skipped.filter((n) => Number.isSafeInteger(n)) : []
  const skip = new Set(skippedIn.filter((r) => rows.some((e) => e.row === r)))
  const source = sourceName(typeof request?.source === 'string' ? request.source : '')
  const caseId = String(request?.caseId ?? '')
  const id = request?.id !== undefined && request?.id !== null && String(request.id) !== '' ? String(request.id) : randomUUID()
  if (batchRow(db, id)) fail(`批次 ${id} 已存在（客户端重发沿用同 ID 时会返回已有批次）`, 409)
  const idFields = meta.engine === 'docxtpl' || meta.engine === 'mixed' ? jinjaFields(documentXmlOf(loadTemplateBytes(docx, meta).bytes)).fields : []
  const frozen = {
    id, caseId, templateRef: { templateId: meta.id, templateRevision: meta.revision, documentId: meta.documentId, documentRevision: meta.sourceRevision ?? null },
    columns, mapping, source, engine: meta.engine, sourceName: meta.name, identifyingKey: identifyingKey(idFields, mapping),
  }
  const ts = nowIso()
  db.exec('SAVEPOINT batch_create')
  try {
    db.prepare(`INSERT INTO doc_template_batches (id, case_id, template_id, template_revision, source_document_id, source_revision, input_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`)
      .run(id, caseId, meta.id, meta.revision, meta.documentId, meta.sourceRevision ?? 0, JSON.stringify(frozen), ts, ts)
    const insert = db.prepare(`INSERT INTO doc_template_batch_rows (batch_id, row_number, values_json, entered_json, status) VALUES (?, ?, ?, ?, ?)`)
    for (const row of rows) insert.run(id, row.row, JSON.stringify(row.values), JSON.stringify(row.entered), skip.has(row.row) ? 'skipped' : 'queued')
    db.exec('RELEASE batch_create')
  } catch (error) {
    try { db.exec('ROLLBACK TO batch_create') } catch {}
    try { db.exec('RELEASE batch_create') } catch {}
    throw error
  }
  rememberMapping(db, meta.id, mapping)
  return { ok: true, id, status: 'queued', counts: countsOf(rowsOfBatch(db, id)) }
}

export function startBatch(deps, input) {
  const { db, live } = deps
  const id = String(input?.id ?? '')
  const mode = input?.mode === undefined || input?.mode === null || input?.mode === '' ? 'all' : String(input.mode)
  if (!['all', 'failed', 'interrupted'].includes(mode)) fail(`mode 只支持 all/failed/interrupted（收到 ${mode}）`, 400)
  const batch = batchRow(db, id)
  if (!batch) fail(`批次不存在: ${id}`, 404)
  if (live.has(id)) fail(`批次 ${id} 正在生成中；请先停止再重新开始`, 409)
  const frozen = parseObjOr(batch.input_json, null)
  if (!frozen || !frozen.templateRef) fail(`批次 ${id} 的冻结输入损坏`, 500)
  db.prepare("UPDATE doc_template_batch_rows SET status='interrupted' WHERE batch_id=? AND status='running'").run(id)
  const rows = rowsOfBatch(db, id)
  const selectable = mode === 'all' ? ['queued', 'failed', 'interrupted'] : [mode]
  const pending = rows.filter((r) => selectable.includes(r.status))
  db.prepare("UPDATE doc_template_batches SET status='running', updated_at=? WHERE id=?").run(nowIso(), id)
  if (!pending.length) {
    db.prepare("UPDATE doc_template_batches SET status='completed', updated_at=? WHERE id=?").run(nowIso(), id)
    return { ok: true, id, status: 'completed', counts: countsOf(rowsOfBatch(db, id)) }
  }
  const controller = new AbortController(), state = { cancelled: false, controller }
  live.set(id, state)
  void runBatchLoop(deps, id, batch, frozen, rows, pending, state, controller)
  return { ok: true, id, status: 'running', started: pending.length, counts: countsOf(rowsOfBatch(db, id)) }
}

export function cancelBatch(deps, input) {
  const { db, live } = deps
  const id = String(input?.id ?? '')
  if (!batchRow(db, id)) fail(`批次不存在: ${id}`, 404)
  const state = live.get(id)
  db.prepare("UPDATE doc_template_batch_rows SET status='cancelled' WHERE batch_id=? AND status IN ('queued','failed','interrupted')").run(id)
  if (!state) {
    db.prepare("UPDATE doc_template_batches SET status='cancelled', updated_at=? WHERE id=? AND status IN ('queued','running')").run(nowIso(), id)
    return { ok: true, id, status: batchRow(db, id).status }
  }
  state.cancelled = true
  state.controller.abort()
  db.prepare("UPDATE doc_template_batches SET status='cancelled', updated_at=? WHERE id=?").run(nowIso(), id)
  return { ok: true, id, status: 'cancelling' }
}
