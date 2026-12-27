// Matrix lifecycle coordinator, stop/clear operations, exported wrappers, HTTP routes, and read_table_cells tool.
import { nowIso, str } from '../shared/utils.js'
import { reviewStatusOf } from './schema.js'
import {
  rowSourceReadable, loadReviewChecked, checkRevisionAndLease,
  extractRowColumnsCore, startMatrixGenerateOp, regenerateMatrixCellOp,
} from './lifecycle-gen.js'
import {
  ensureMatrixChatCore, askMatrixChatOp, listMatrixChatsOp,
  getMatrixChatMessagesOp, readTableCellsOp,
} from './lifecycle-chat.js'

async function stopMatrixGenerateOp(ctx, input = {}, options = {}) {
  const checked = loadReviewChecked(ctx, input, options, 'editor')
  if (!checked.ok) return checked
  const { reviewId } = checked
  ctx.recoverExpiredGeneration?.(reviewId)
  const reviewRow = ctx.loadReviewRow(reviewId)
  try { ctx.activeGenerations.get(reviewId)?.controller.abort() } catch {}
  const counter = Number(reviewRow?.generation_counter) || 0, nextCounter = counter + 1, ts = nowIso()
  try {
    const updated = ctx.db.prepare(`UPDATE doc_matrix_cells SET status='interrupted', generation=?,
      error_text=CASE WHEN error_text='' THEN '已停止（interrupted）' ELSE error_text END,
      error_code=CASE WHEN error_code='' THEN 'cancelled' ELSE error_code END, updated_at=? WHERE review_id=? AND status='generating' AND generation=?`)
      .run(nextCounter, ts, reviewId, counter)
    ctx.db.prepare("UPDATE doc_matrix_generation_runs SET status='stopped', ended_at=?, error_code=CASE WHEN error_code='' THEN 'cancelled' ELSE error_code END WHERE review_id=? AND status='running'").run(ts, reviewId)
    ctx.db.prepare("UPDATE doc_matrix_reviews SET generation_status='idle', generation_id='', generation_lease_expires_at=0, generation_counter=?, updated_at=? WHERE id=?").run(nextCounter, ts, reviewId)
    return { ok: true, reviewId, stopped: true, interruptedCells: updated.changes, generation: nextCounter, status: 'idle' }
  } catch (error) { return { ok: false, code: 'stop_failed', status: 500, error: `停止失败：${error?.message ?? error}` } }
}

async function clearMatrixCellsOp(ctx, input = {}, options = {}) {
  const checked = loadReviewChecked(ctx, input, options, 'editor')
  if (!checked.ok) return checked
  const { reviewId } = checked
  ctx.recoverExpiredGeneration?.(reviewId)
  const reviewRow = ctx.loadReviewRow(reviewId)
  const guard = checkRevisionAndLease(reviewRow, input, '矩阵正在生成中，不能清格（review_running）')
  if (!guard.ok) return guard
  const rawRowIds = input.rowIds ?? input.row_ids ?? input.rows
  const rowIdList = Array.isArray(rawRowIds) ? [...new Set(rawRowIds.map(v => str(v)).filter(Boolean))] : []
  if (!rowIdList.length) return { ok: false, code: 'invalid_request', status: 400, error: 'rowIds 必须是非空数组' }
  const rowById = new Map(ctx.loadReviewRows(reviewId).map(r => [r.id, r]))
  for (const id of rowIdList) if (!rowById.has(id)) return { ok: false, code: 'row_not_in_review', status: 403, error: `rowId 不属于该审查矩阵：${id}` }
  const columns = ctx.loadReviewColumns(reviewId), colById = new Map(columns.map(c => [c.id, c]))
  const rawCols = input.columnIds ?? input.column_ids ?? input.columns
  const columnIdList = (rawCols === undefined || rawCols === null) ? columns.map(c => c.id)
    : (Array.isArray(rawCols) ? [...new Set(rawCols.map(v => str(v)).filter(Boolean))] : [])
  if (!columnIdList.length) return { ok: false, code: 'invalid_request', status: 400, error: 'columnIds 必须是非空数组' }
  for (const id of columnIdList) if (!colById.has(id)) return { ok: false, code: 'column_not_in_review', status: 403, error: `columnId 不属于该审查矩阵：${id}` }
  for (const id of rowIdList) {
    const r = rowSourceReadable(ctx.docs, rowById.get(id))
    if (!r.ok) return { ok: false, code: 'source_unavailable', status: 403, error: `行 ${rowById.get(id)?.label ?? id}：${r.error}` }
  }
  const nextCounter = (Number(reviewRow.generation_counter) || 0) + 1, ts = nowIso()
  let cleared = 0
  try {
    ctx.db.exec('BEGIN IMMEDIATE')
    for (const rowId of rowIdList) {
      for (const colId of columnIdList) {
        cleared += ctx.db.prepare("UPDATE doc_matrix_cells SET content='', status='pending', generation=?, stale=0, error_text='', error_code='', updated_at=? WHERE review_id=? AND row_id=? AND column_id=?").run(nextCounter, ts, reviewId, rowId, colId).changes
      }
    }
    ctx.db.prepare('UPDATE doc_matrix_reviews SET generation_counter=?, revision=revision+1, updated_at=? WHERE id=? AND revision=?').run(nextCounter, ts, reviewId, reviewRow.revision)
    ctx.db.exec('COMMIT')
  } catch (error) { try { ctx.db.exec('ROLLBACK') } catch {}; throw error }
  return { ok: true, reviewId, cleared, generation: nextCounter, revision: reviewRow.revision + 1, rowIds: rowIdList, columnIds: columnIdList }
}

export function createMatrixLifecycle({ service, reviews, db, docs, docx, modelText, http, getCitations }) {
  const internal = reviews._internal ?? {}
  const ctx = {
    service, reviews, db, docs, docx, modelText, http, getCitations,
    loadReviewRow: internal.loadReviewRow, loadReviewColumns: internal.loadReviewColumns,
    loadReviewRows: internal.loadReviewRows, recoverExpiredGeneration: internal.recoverExpiredGeneration,
    activeGenerations: new Map(),
  }
  return {
    startMatrixGenerate: (input = {}, options = {}) => startMatrixGenerateOp(ctx, input, options),
    stopMatrixGenerate: (input = {}, options = {}) => stopMatrixGenerateOp(ctx, input, options),
    clearMatrixCells: (input = {}, options = {}) => clearMatrixCellsOp(ctx, input, options),
    regenerateMatrixCell: (input = {}, options = {}) => regenerateMatrixCellOp(ctx, input, options),
    ensureMatrixChat: (input = {}, options = {}) => {
      const reviewId = typeof input === 'string' ? str(input) : str(input?.reviewId ?? input?.review_id ?? input?.id)
      if (!reviewId) return Promise.resolve({ ok: false, code: 'invalid_request', status: 400, error: 'reviewId 为必填项' })
      return ensureMatrixChatCore(ctx, reviewId, {
        question: typeof input === 'object' && input ? (input.question ?? '') : '',
        projectName: typeof input === 'object' && input ? (input.projectName ?? input.project_name ?? '') : '',
        signal: options.signal,
      })
    },
    askMatrixChat: (input = {}, options = {}) => askMatrixChatOp(ctx, input, options),
    listMatrixChats: (input = {}) => listMatrixChatsOp(ctx, input),
    getMatrixChatMessages: (input = {}, options = {}) => getMatrixChatMessagesOp(ctx, input, options),
    readTableCells: (input = {}) => readTableCellsOp(ctx, input),
    extractRowColumns: (input = {}) => extractRowColumnsCore(ctx, input),
  }
}

export async function startMatrixGenerate(service, input = {}, options = {}) { return service._matrixLifecycle.startMatrixGenerate(input, options) }
export async function stopMatrixGenerate(service, input = {}, options = {}) { return service._matrixLifecycle.stopMatrixGenerate(input, options) }
export async function clearMatrixCells(service, input = {}, options = {}) { return service._matrixLifecycle.clearMatrixCells(input, options) }
export async function regenerateMatrixCell(service, input = {}, options = {}) { return service._matrixLifecycle.regenerateMatrixCell(input, options) }
export async function ensureMatrixChat(service, input = {}, options = {}) { return service._matrixLifecycle.ensureMatrixChat(input, options) }
export async function readTableCells(service, input = {}, options = {}) { return service._matrixLifecycle.readTableCells(input, options) }
export async function extractRowColumns(service, input = {}, options = {}) { return service._matrixLifecycle.extractRowColumns(input, options) }

export function mountMatrixLifecycle({ apiRoute, json, service }) {
  const finish = result => json(result, result?.ok ? 200 : (result?.status || reviewStatusOf(result)))
  apiRoute('/matrix/reviews/generate', ['POST'], async req => finish(await service.startMatrixGenerate((await req.json()) ?? {}, { signal: req.signal })))
  apiRoute('/matrix/reviews/generate/stop', ['POST'], async req => finish(await service.stopMatrixGenerate((await req.json()) ?? {}, { signal: req.signal })))
  apiRoute('/matrix/cells/clear', ['POST'], async req => finish(await service.clearMatrixCells((await req.json()) ?? {}, { signal: req.signal })))
  apiRoute('/matrix/cells/regenerate', ['POST'], async req => finish(await service.regenerateMatrixCell((await req.json()) ?? {}, { signal: req.signal })))
  apiRoute('/matrix/chats', ['GET', 'HEAD', 'POST'], async req => {
    if (req.method === 'POST') return finish(await service.askMatrixChat((await req.json()) ?? {}, { signal: req.signal }))
    const q = new URL(req.url).searchParams
    return finish(service.listMatrixChats({ reviewId: q.get('reviewId') ?? q.get('review_id') ?? '' }))
  })
  apiRoute('/matrix/chats/messages', ['GET', 'HEAD'], async req => {
    const q = new URL(req.url).searchParams
    return finish(await service.getMatrixChatMessages({
      reviewId: q.get('reviewId') ?? q.get('review_id') ?? '',
      threadId: q.get('threadId') ?? q.get('thread_id') ?? '',
    }, { signal: req.signal }))
  })
  return service
}

export function registerMatrixLifecycleTools(ctx, { service, defineTool }) {
  ctx.tools.register(defineTool({
    name: 'read_table_cells',
    description: 'Read extracted cell content from a tabular review snapshot. Pass reviewId and revision explicitly (reviewId/revision are the authorization scope of this read), plus optional 0-based col_indices and/or row_indices to read a subset; omit either to read all columns or all rows. A cell that is not yet generated answers "not yet generated"; error or empty cells are never reported as "Not Found".',
    parameters: {
      reviewId: { type: 'string', required: true, description: '审查矩阵 id（matrix_review_create 返回）。' },
      revision: { type: 'integer', required: true, description: '显式矩阵快照版本（reviewDetail.review.revision）；与当前版本不符时具名拒绝。' },
      col_indices: { type: 'array', items: { type: 'integer' }, description: '0-based 列索引子集（如 [0, 2]）；省略读全部列。' },
      row_indices: { type: 'array', items: { type: 'integer' }, description: '0-based 行索引子集（如 [1]）；省略读全部行。' },
    },
    execute: (args, exec) => service.readTableCells(args ?? {}, { signal: exec?.signal, threadId: exec?.threadId, turnId: exec?.turnId }),
    presentCall: () => ({ card: 'generic', title: '读取审查矩阵单元格', kind: 'read' }),
  }))
}
