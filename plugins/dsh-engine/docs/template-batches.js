/** 模板批处理：一个 DOCX 模板 × 一张表格数据，逐行批量生成独立 DOCX 成品。 */
import { createHash } from 'node:crypto'
import { autoMatch, identifyingKey, rowFill } from './upstream/ooxml-redline/template-batch.js'
import { csvFormulaGuard } from './tabular-export-guard.mjs'
import { documentSkillExecute } from './tools.js'
import { MAX_COLUMNS, MAX_ROWS } from './shared/constants.js'
import { docsError, fail } from './shared/utils.js'
import {
  documentXmlOf, ensureBatchSchema, mappingOf, readSpreadsheet,
  rowsOf, sourceName, strings, templateFingerprint,
} from './templates-mod/batches-io.js'
import {
  checkTemplateRef, loadTemplateBytes, parseObjOr,
  rememberedMapping, renderRow, templateFieldsFor,
} from './templates-mod/batches-render.js'
import {
  batchRow, cancelBatch, countsOf, createBatch,
  rowsOfBatch, startBatch, toRowView,
} from './templates-mod/batches-runner.js'
import { createSpecializedPackagesService } from './templates-mod/batches-specialized.js'

export { ensureBatchSchema, readSpreadsheet, templateFingerprint, createSpecializedPackagesService }
export const BATCH_LIMITS = Object.freeze({ MAX_ROWS, MAX_COLUMNS })

async function readBatch(deps, input) {
  const { db, docs, docx } = deps
  const meta = checkTemplateRef(db, docs, input?.templateRef)
  if (typeof input?.filename !== 'string' || !/\.(csv|xlsx|xls)$/i.test(input.filename)) throw docsError('请选择 .csv / .xlsx / .xls 数据表。')
  if (typeof input?.contentBase64 !== 'string' || !input.contentBase64) throw docsError('缺少数据表内容（contentBase64）。')
  const sheet = readSpreadsheet(input.filename, Buffer.from(input.contentBase64, 'base64'), input.encoding)
  const template = loadTemplateBytes(docx, meta)
  const fields = await templateFieldsFor(meta, template.bytes)
  const remembered = rememberedMapping(db, meta.id)
  const mapping = autoMatch(fields.fields, sheet.columns, remembered)
  const fingerprint = templateFingerprint(documentXmlOf(template.bytes))
  return {
    ok: true,
    template: {
      id: meta.id, name: meta.name, revision: meta.revision, documentId: meta.documentId,
      sourceRevision: meta.sourceRevision, engine: meta.engine,
      sha256: createHash('sha256').update(template.bytes).digest('hex'),
    },
    templateRef: { templateId: meta.id, templateRevision: meta.revision, documentId: meta.documentId, documentRevision: meta.sourceRevision ?? null },
    fields: fields.fields, unnamedBlanks: fields.unnamedBlanks, columns: sheet.columns, rows: sheet.rows,
    dropped: sheet.dropped, mapping, remembered: Object.entries(remembered).some(([k, col]) => mapping[k] === col),
    fingerprint, identifyingKey: identifyingKey(fields.fields, mapping), source: sourceName(input.filename),
  }
}

async function previewBatch(deps, input, exec = {}) {
  const { db, docs, docx, executeTemplateFill } = deps
  const meta = checkTemplateRef(db, docs, input?.templateRef)
  const columns = strings(input?.columns, 'columns')
  const template = loadTemplateBytes(docx, meta)
  const fields = await templateFieldsFor(meta, template.bytes)
  const row = rowsOf([input?.row])[0]
  const fill = rowFill(fields.fields, columns, row.values, mappingOf(input?.mapping), row.entered)
  const rendered = await renderRow(executeTemplateFill, meta, template.bytes, fill, meta.fieldSchema, exec)
  if (rendered.cancelled) fail('预览已取消（未产出内容）', 499)
  if (!rendered.ok) fail(rendered.message, 422, rendered.code)
  return {
    ok: true, engine: rendered.engine, contentBase64: rendered.bytes.toString('base64'),
    missing: fill.missing, missingKeys: fill.missingKeys, potentialMissing: rendered.potentialMissing,
  }
}

function sampleBatch(deps, input) {
  const { db, docs, docx } = deps
  const meta = checkTemplateRef(db, docs, input?.templateRef)
  return templateFieldsFor(meta, loadTemplateBytes(docx, meta).bytes).then((fields) => {
    const labels = [...fields.fields.filter((f) => f.kind === 'fill'), ...fields.fields.filter((f) => f.kind === 'optional')]
      .map((f) => csvFormulaGuard(f.label))
    return { ok: true, filename: `${meta.name.replace(/\.docx$/i, '')} – spreadsheet.csv`, csv: `\uFEFF${labels.join(',')}\r\n` }
  })
}

function getBatch(db, input) {
  const id = String(input?.id ?? input ?? '')
  const batch = batchRow(db, id)
  if (!batch) fail(`批次不存在: ${id}`, 404)
  const rows = rowsOfBatch(db, id), frozen = parseObjOr(batch.input_json, {})
  return {
    ok: true,
    batch: {
      id: batch.id, status: batch.status, caseId: batch.case_id || '',
      templateRef: frozen.templateRef ?? { templateId: batch.template_id, templateRevision: batch.template_revision, documentId: batch.source_document_id, documentRevision: batch.source_revision },
      source: frozen.source || 'spreadsheet', engine: frozen.engine || 'text', createdAt: batch.created_at, updatedAt: batch.updated_at,
    },
    rows: rows.map(toRowView), counts: countsOf(rows),
  }
}

function listBatches(db, input) {
  const caseId = String(input?.caseId ?? '')
  const rows = caseId === ''
    ? db.prepare('SELECT * FROM doc_template_batches ORDER BY created_at DESC LIMIT 200').all()
    : db.prepare('SELECT * FROM doc_template_batches WHERE case_id=? ORDER BY created_at DESC LIMIT 200').all(caseId)
  return {
    ok: true,
    items: rows.map((b) => ({
      id: b.id, status: b.status, caseId: b.case_id || '', templateId: b.template_id,
      source: parseObjOr(b.input_json, {}).source || 'spreadsheet', createdAt: b.created_at, updatedAt: b.updated_at,
      counts: countsOf(rowsOfBatch(db, b.id)),
    })),
  }
}

export function createTemplateBatchesService({ db, docs, docx, executeTemplateFill }) {
  const live = new Map()
  const deps = { db, docs, docx, executeTemplateFill, live }
  return {
    read: (input) => readBatch(deps, input),
    preview: (input, exec) => previewBatch(deps, input, exec),
    sample: (input) => sampleBatch(deps, input),
    create: (request) => createBatch(deps, request),
    start: (input) => startBatch(deps, input),
    get: (input) => getBatch(db, input),
    list: (input) => listBatches(db, input),
    cancel: (input) => cancelBatch(deps, input),
    close: () => {
      for (const state of live.values()) { state.cancelled = true; state.controller.abort() }
      live.clear()
    },
  }
}

export function mountTemplateBatches(ctx, { db, docs, docxService, apiRoute, json }) {
  ensureBatchSchema(db)
  const executeTemplateFill = (args, exec) => documentSkillExecute(args, exec)
  const service = createTemplateBatchesService({ db, docs, docx: docxService, executeTemplateFill })
  const specialized = createSpecializedPackagesService({ db, docs, docx: docxService, executeTemplateFill })
  const q = (req) => Object.fromEntries(new URL(req.url).searchParams)
  apiRoute('/template-batches/read', ['POST'], async (req) => json(await service.read(await req.json())))
  apiRoute('/template-batches/preview', ['POST'], async (req) => json(await service.preview(await req.json(), { signal: req.signal })))
  apiRoute('/template-batches/sample', ['POST'], async (req) => json(service.sample(await req.json())))
  apiRoute('/template-batches/create', ['POST'], async (req) => json(service.create(await req.json())))
  apiRoute('/template-batches/start', ['POST'], async (req) => json(service.start(await req.json())))
  apiRoute('/template-batches/cancel', ['POST'], async (req) => json(service.cancel(await req.json())))
  apiRoute('/template-batches/get', ['GET'], async (req) => json(service.get(q(req))))
  apiRoute('/template-batches/list', ['GET'], async (req) => json(service.list(q(req))))
  apiRoute('/specialized-packages/build', ['POST'], async (req) => json(await specialized.buildSpecializedPackage(await req.json(), { signal: req.signal })))
  apiRoute('/specialized-packages/get', ['GET'], async (req) => json(specialized.getSpecializedPackage(q(req))))
  apiRoute('/specialized-packages/list', ['GET'], async (req) => json(specialized.listSpecializedPackages(q(req))))
  ctx.effect(() => () => service.close())
  return { ...service, specialized }
}
