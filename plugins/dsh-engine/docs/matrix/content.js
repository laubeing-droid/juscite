// Matrix content layer: cell citations, XLSX export, content HTTP routes, and cite_table_cells tool.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { str } from '../shared/utils.js'
import { CONCEPT_VALUE_TYPES as CONCEPT_VALIDATORS } from '../upstream/contextgem/concept-values.js'
import {
  CITE_TABLE_CELLS_TOOL, MAX_CITATIONS, buildCitationStore,
  tabularCitations, createCitationRecorder, resolveCellTarget,
} from '../matrix-citations.js'
import { parseCellContent, listColumnPresets } from './cell-format.js'
import { defineConceptColumn } from './concepts.js'

export const citationRecorderKey = (threadId, reviewId) => `${threadId || 'no-thread'}::${reviewId}`

function describeCitedCells(requested, store) {
  const cells = [], seenCells = new Set()
  for (const entry of requested) {
    const target = resolveCellTarget(entry, store)
    const cellKey = `${target.row_index}:${target.col_index}:${target.row?.id ?? ''}:${target.column?.id ?? ''}`
    if (seenCells.has(cellKey)) continue
    seenCells.add(cellKey)
    const base = {
      ref: target.ref ?? null, col_index: target.col_index, row_index: target.row_index,
      col_name: target.column?.name ?? null, doc_name: target.row?.label ?? target.row?.filename ?? null,
      row_id: target.row?.id ?? null, column_id: target.column?.id ?? null,
    }
    if (!target.ok) { cells.push({ ...base, error: target.error, code: target.code }); continue }
    const cell = target.cell
    if (!cell) { cells.push({ ...base, status: 'missing', error: 'cell not found' }); continue }
    if (cell.not_yet_generated) { cells.push({ ...base, status: cell.status, not_yet_generated: true, content: 'not yet generated' }); continue }
    if (cell.status === 'error') { cells.push({ ...base, status: cell.status, error: cell.error_text || 'error', content: 'error' }); continue }
    cells.push({
      ...base, status: cell.status, cell_id: cell.id ?? null, summary: cell.summary,
      flag: cell.flag ?? null, reasoning: cell.reasoning,
      ...(cell.summary ? {} : { empty_value: true, content: 'empty' }),
      source_revision: cell.sourceRevision ?? 0, cell_revision: cell.generation ?? 0,
    })
  }
  return cells
}

export async function citeReviewCells(service, input = {}, context = {}, recorders = new Map()) {
  const reviewId = str(input?.reviewId ?? input?.review_id ?? input?.id)
  if (!reviewId) return { ok: false, code: 'invalid_request', error: 'reviewId is required' }
  const detail = service.reviewDetail({ id: reviewId })
  if (!detail?.ok) return { ok: false, code: detail?.code || 'review_not_found', error: detail?.error || 'review not found' }
  const store = buildCitationStore(detail, parseCellContent)
  const cells = describeCitedCells(Array.isArray(input.citations) ? input.citations : [], store)
  const key = citationRecorderKey(context.threadId, reviewId)
  let holder = recorders.get(key)
  if (!holder) { holder = { store, recorder: null }; recorders.set(key, holder) }
  holder.store = store
  if (!holder.recorder) {
    holder.recorder = createCitationRecorder({
      tool: CITE_TABLE_CELLS_TOOL,
      entryShape: 'ref, row_id (or col_index), column_id (or row_index), and quote',
      build: raw => tabularCitations(holder.store).build(raw),
      verify: (built, ctx) => tabularCitations(holder.store).verify(built, ctx),
      sourceOf: citation => tabularCitations(holder.store).sourceOf(citation),
    })
  }
  const result = await holder.recorder.record(input, {
    callTool: context.callTool, threadId: context.threadId, turnId: context.turnId,
    callId: context.callId, signal: context.signal, requestHeaders: context.requestHeaders,
  })
  return { ok: true, reviewId, review_revision: store.revision, ...result, cells }
}

async function runXlsxExport(projection, input, { executeSkill, docx, signal }) {
  const work = mkdtempSync(join(tmpdir(), 'juscite-matrix-export-'))
  try {
    const specPath = join(work, 'matrix-export.spec.json'), outPath = join(work, 'matrix-export.xlsx')
    const spec = { sheets: [{ name: 'Review', rows: [projection.header, ...projection.rows] }, { name: 'Sources', rows: [projection.sourceSheet.header, ...projection.sourceSheet.rows] }] }
    writeFileSync(specPath, JSON.stringify(spec), 'utf8')
    const outcome = await executeSkill({ kind: 'xlsx', operation: 'from-json', args: ['--spec', specPath, '--output', outPath, '--header-style'] }, { signal })
    if (!outcome || outcome.isError || outcome.output?.status !== 'ok') {
      return { ok: false, code: 'export_failed', status: 502, error: `导出 XLSX 失败：${outcome?.output?.error || 'xlsx from-json 失败'}`, reviewId: projection.reviewId, revision: projection.revision }
    }
    if (!existsSync(outPath)) return { ok: false, code: 'export_failed', status: 502, error: '导出未生成实际 .xlsx 文件', reviewId: projection.reviewId, revision: projection.revision }
    const bytes = readFileSync(outPath)
    if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return { ok: false, code: 'export_failed', status: 502, error: '导出文件不是有效 XLSX（缺 PK 头）', reviewId: projection.reviewId, revision: projection.revision }
    const imported = await docx.import({
      filename: projection.fileName, contentBase64: bytes.toString('base64'),
      caseId: typeof input.caseId === 'string' ? input.caseId : '', artifactRole: 'deliverable', sourceOf: 'matrix_export', deliverableBatch: '',
    })
    const doc = imported?.document ?? imported
    return {
      ok: true, reviewId: projection.reviewId, revision: projection.revision, fileName: projection.fileName,
      documentId: doc?.id ?? imported?.documentId ?? null, documentRevision: doc?.revision ?? imported?.revision ?? null,
      bytes: bytes.length, sheetNames: ['Review', 'Sources'], columns: projection.columns, rowCount: projection.rows.length,
      snapshot: { reviewRevision: projection.revision, rowCount: projection.rows.length, columnCount: projection.columns.length },
    }
  } catch (error) {
    return { ok: false, code: error?.code || 'export_failed', status: Number(error?.docsStatus) || 502, error: `导出 XLSX 失败：${error?.message ?? error}`, reviewId: projection.reviewId, revision: projection.revision }
  } finally { try { rmSync(work, { recursive: true, force: true }) } catch {} }
}

export async function exportMatrixReview(service, input = {}, deps = {}) {
  const projection = service.buildMatrixExportProjection(input, { signal: deps.signal })
  if (!projection?.ok) {
    const code = projection?.code || 'export_failed'
    const status = code === 'review_not_found' ? 404 : code === 'revision_conflict' ? 409 : code === 'aborted' ? 499 : 400
    return { ...projection, code, status }
  }
  if (typeof deps.executeSkill !== 'function') return { ok: false, code: 'export_unavailable', status: 503, error: '文档技能执行口不可用（documentSkillExecute 未接线）', reviewId: projection.reviewId, revision: projection.revision }
  if (!deps.docx || typeof deps.docx.import !== 'function') return { ok: false, code: 'export_unavailable', status: 503, error: '文书库导入口不可用（无法登记生成的 XLSX）', reviewId: projection.reviewId, revision: projection.revision }
  return runXlsxExport(projection, input, deps)
}

const CONCEPT_BAD_REQUEST_CODES = new Set([
  'invalid_concept_spec', 'invalid_concept_type', 'invalid_concept_modality', 'invalid_structure', 'empty_structure',
  'invalid_structure_key', 'invalid_structure_type', 'invalid_optional_type', 'unsupported_structure_type',
  'invalid_structure_list', 'invalid_literal_value', 'invalid_structure_schema', 'invalid_rating_scale',
  'invalid_label_config', 'invalid_reference_mode', 'invalid_numeric_type', 'invalid_justification_depth',
])

async function handleConceptRoute(service, json, request) {
  const body = (await request.json()) ?? {}
  const action = String(body.action ?? (body.source !== undefined || body.sources !== undefined || body.text !== undefined ? 'extract' : 'define')).trim().toLowerCase()
  try {
    if (action === 'define') return json({ ok: true, column: defineConceptColumn(body.column ?? body.columnDef ?? body), types: Object.keys(CONCEPT_VALIDATORS) }, 200)
    if (action === 'extract') {
      const result = await service.extractConceptsForColumn(body, { signal: request.signal })
      const status = result.ok ? 200 : result.cancelled ? 499 : (CONCEPT_BAD_REQUEST_CODES.has(result.code) ? 400 : 422)
      return json({ ...result, ...(!result.ok && result.code ? { reason_code: result.code } : {}) }, status)
    }
    if (action === 'segment') {
      try {
        return json(await service.segmentSourceText(body.source ?? body.text ?? '', {
          mode: body.mode ?? 'newlines', granularity: body.granularity, modelDir: body.modelDir ?? body.model_dir,
          modelId: body.modelId ?? body.model_id, signal: request.signal, timeoutMs: body.timeoutMs,
        }), 200)
      } catch (error) {
        const code = error?.code || 'segmentation_failed'
        return json({ ok: false, code, reason_code: code, error: String(error?.message ?? error) }, code === 'sat_unavailable' ? 503 : (code === 'cancelled' ? 499 : 400))
      }
    }
    return json({ ok: false, code: 'invalid_action', reason_code: 'invalid_action', error: 'action 只允许 define/extract/segment' }, 400)
  } catch (error) {
    const code = error?.code || 'invalid_concept_spec'
    return json({ ok: false, code, reason_code: code, error: String(error?.message ?? error) }, Number(error?.docsStatus) || 400)
  }
}

async function handleDecisionRoute(service, json, deps, request) {
  const body = (await request.json()) ?? {}
  const action = String(body.action ?? (body.source !== undefined || body.aspects !== undefined || body.text !== undefined || body.rowId !== undefined ? 'run' : 'config')).trim().toLowerCase()
  try {
    if (action === 'config') {
      const config = service.decisionColumnConfig(body.column ?? body.columnDef ?? body, {
        mode: body.mode, decisionThreshold: body.decisionThreshold ?? body.decision_threshold,
        modelChain: body.modelChain, catalog: typeof deps.modelCatalog === 'function' ? deps.modelCatalog() : undefined,
      })
      return json(config, config.ok ? 200 : (config.status || 400))
    }
    if (action === 'run') {
      const result = await service.runDecisionColumn(body, { signal: request.signal })
      return json({ ...result, ...(!result.ok && result.code ? { reason_code: result.code } : {}) }, result.ok ? 200 : result.cancelled ? 499 : (result.status || 422))
    }
    return json({ ok: false, code: 'invalid_action', reason_code: 'invalid_action', error: 'action 只允许 config/run' }, 400)
  } catch (error) {
    const code = error?.code || 'decision_failed'
    return json({ ok: false, code, reason_code: code, error: String(error?.message ?? error) }, Number(error?.docsStatus) || 400)
  }
}

export function mountMatrixContent({ apiRoute, json, service, deps = {} }) {
  apiRoute('/matrix/columns/concept', ['POST'], request => handleConceptRoute(service, json, request))
  apiRoute('/matrix/columns/decision', ['POST'], request => handleDecisionRoute(service, json, deps, request))
  apiRoute('/matrix/columns/draft-prompt', ['GET', 'HEAD', 'POST'], async request => {
    if (request.method === 'GET' || request.method === 'HEAD') return json({ ok: true, presets: listColumnPresets() })
    const result = await service.draftColumnPrompt((await request.json()) ?? {}, { signal: request.signal })
    return json(result, result.ok ? 200 : (result.status || (result.code === 'cancelled' ? 499 : 502)))
  })
  apiRoute('/matrix/reviews/export', ['POST'], async request => {
    const result = await service.exportReview((await request.json()) ?? {}, { signal: request.signal, executeSkill: deps.executeSkill })
    return json(result, result.ok ? 200 : (result.status || 500))
  })
  return service
}

export function registerMatrixContentTools(ctx, { service, defineTool, requestHeaders }) {
  ctx.tools.register(defineTool({
    name: 'cite_table_cells',
    description: CITE_TABLE_CELLS_TOOL.function.description
      + ` Each call accepts up to ${MAX_CITATIONS} citation entries. Review cells are addressed by stable row_id/column_id (or 0-based col_index/row_index in the current snapshot); a cell that is not yet generated answers "not yet generated" instead of an empty fact.`,
    parameters: {
      reviewId: { type: 'string', required: true, description: '审查矩阵 id（matrix_review_create 返回）。' },
      citations: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '引用项数组：[{ref, row_id?, column_id?, col_index?, row_index?, quote}]；quote 必须逐字来自格 summary。' },
      drop_refs: { type: 'array', items: { type: 'integer' }, description: '可选：撤销已记录的 ref（citations 传 [] 可只撤销）。' },
    },
    execute: (args, exec) => service.citeTableCells(args ?? {}, {
      threadId: exec?.threadId, turnId: exec?.turnId, callId: exec?.callId, signal: exec?.signal,
      requestHeaders: typeof requestHeaders === 'function' ? requestHeaders() : undefined,
    }),
    presentCall: () => ({ card: 'generic', title: '引用表格单元格', kind: 'read' }),
  }))
}
