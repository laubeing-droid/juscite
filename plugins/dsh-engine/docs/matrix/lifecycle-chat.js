// Matrix tabular chat association, turn execution, message history, and read_table_cells.
import { setTimeout as delay } from 'node:timers/promises'
import { nowIso, parseJson, str } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'
import { extractAssistantText } from './schema.js'
import { parseCellContent } from './cell-format.js'
import { buildTabularMessages, generateChatTitle, patchRuntimeThread } from './ndjson.js'
import { rowSourceReadable, resolveModelFor } from './lifecycle-gen.js'

function buildSnapshot(detail) {
  const columns = [...(detail.columns ?? [])].sort((a, b) => a.index - b.index || String(a.id).localeCompare(String(b.id)))
  return {
    reviewId: detail.review.id, revision: detail.review.revision, title: detail.review.title, capturedAt: nowIso(),
    columns: columns.map((c, pos) => ({ index: c.index, position: pos, id: c.id, name: c.name, format: c.format, ...(c.tags ? { tags: [...c.tags] } : {}) })),
    rows: (detail.rows ?? []).map((r, index) => ({
      index, id: r.id, label: r.label, rowType: r.rowType, documentId: r.documentId ?? null, folderId: r.folderId ?? null,
      sourceIds: Array.isArray(r.sourceIds) ? [...r.sourceIds] : [],
      sources: (r.sources ?? []).map(s => ({ documentId: s.documentId, sourceRevision: s.sourceRevision })),
    })),
    cells: (detail.cells ?? []).map(c => ({ cellId: c.id, rowId: c.rowId, columnId: c.columnId, generation: c.generation ?? 0, sourceRevision: c.sourceRevision ?? 0, status: c.status, updatedAt: c.updatedAt ?? '' })),
  }
}

export async function ensureMatrixChatCore(ctx, reviewId, options = {}) {
  const row = ctx.loadReviewRow(reviewId)
  if (!row) return { ok: false, code: 'review_not_found', status: 404, error: `审查矩阵不存在：${reviewId}` }
  const existing = ctx.db.prepare('SELECT * FROM doc_matrix_review_chats WHERE review_id=?').get(reviewId)
  if (existing) return { ok: true, created: false, reviewId, threadId: existing.thread_id, title: existing.title, snapshot: parseJson(existing.snapshot_json, {}), createdAt: existing.created_at, updatedAt: existing.updated_at }
  const detail = ctx.reviews.reviewDetail({ id: reviewId })
  if (!detail?.ok) return { ...detail, status: 404 }
  const snapshot = buildSnapshot(detail), model = resolveModelFor(ctx.service, row)
  const fallbackTitle = String(detail.review.title || '矩阵会话').slice(0, 80) || '矩阵会话'
  if (typeof ctx.http !== 'function') return { ok: false, code: 'thread_unavailable', status: 503, error: '本机业务接口未接通，无法创建真实 Pi 会话线程' }
  let thread
  try { thread = await ctx.http('/v1/threads', { title: fallbackTitle, mode: 'agent' }, undefined, options.signal) }
  catch (error) { return { ok: false, code: 'thread_unavailable', status: 502, error: `创建 Pi 会话线程失败：${error?.message ?? error}` } }
  const threadId = str(thread?.id)
  if (!threadId) return { ok: false, code: 'invalid_thread_response', status: 502, error: 'Pi 会话接口未返回真实线程 ID' }
  let title = fallbackTitle
  const question = str(options.question)
  if (question && typeof ctx.modelText?.complete === 'function') {
    const generated = await generateChatTitle({ question, reviewTitle: detail.review.title, projectName: str(options.projectName), model }, { complete: ctx.modelText.complete.bind(ctx.modelText), signal: options.signal })
    if (generated) title = (await patchRuntimeThread(threadId, { title: generated }, options.signal)).ok ? generated : fallbackTitle
  }
  const ts = nowIso()
  try {
    ctx.db.prepare('INSERT INTO doc_matrix_review_chats(review_id, thread_id, title, snapshot_json, created_at, updated_at) VALUES(?,?,?,?,?,?)').run(reviewId, threadId, title, JSON.stringify(snapshot), ts, ts)
  } catch (error) {
    const raced = ctx.db.prepare('SELECT * FROM doc_matrix_review_chats WHERE review_id=?').get(reviewId)
    if (raced) return { ok: true, created: false, reviewId, threadId: raced.thread_id, title: raced.title, snapshot: parseJson(raced.snapshot_json, {}), createdAt: raced.created_at, updatedAt: raced.updated_at }
    const used = ctx.db.prepare('SELECT review_id FROM doc_matrix_review_chats WHERE thread_id=?').get(threadId)
    if (used && used.review_id !== reviewId) return { ok: false, code: 'thread_cross_review', status: 403, error: '该线程已关联其他审查矩阵，拒绝串用' }
    throw error
  }
  return { ok: true, created: true, reviewId, threadId, title, snapshot, createdAt: ts, updatedAt: ts }
}

function annotateChatCitations(recorded, snapshot, currentDetail) {
  const snapCells = new Map((snapshot?.cells ?? []).map(c => [`${c.rowId}:${c.columnId}`, c]))
  const snapRows = new Map((snapshot?.rows ?? []).map(r => [r.id, r]))
  const curCells = new Map((currentDetail?.cells ?? []).map(c => [`${c.rowId}:${c.columnId}`, c]))
  return (Array.isArray(recorded) ? recorded : []).map(citation => {
    const key = `${citation.row_id ?? ''}:${citation.column_id ?? ''}`
    const snapCell = snapCells.get(key) ?? null, nowCell = curCells.get(key) ?? null, snapRow = snapRows.get(citation.row_id) ?? null
    let staleReason = ''
    if (!snapCell || !nowCell) staleReason = 'cell_missing'
    else if (Number(nowCell.generation) !== Number(snapCell.generation) || Number(nowCell.sourceRevision ?? 0) !== Number(snapCell.sourceRevision ?? 0)
      || String(nowCell.updatedAt ?? '') !== String(snapCell.updatedAt ?? '') || nowCell.status !== snapCell.status) staleReason = 'cell_changed'
    if (!staleReason && snapRow) {
      const curRow = (currentDetail?.rows ?? []).find(r => r.id === citation.row_id)
      const norm = list => JSON.stringify((list ?? []).map(s => [s.documentId, Number(s.sourceRevision) || 0]))
      if (!curRow) staleReason = 'row_removed'
      else if (norm(snapRow.sources) !== norm(curRow.sources)) staleReason = 'source_changed'
    }
    return {
      ref: citation.ref, row_index: citation.row_index, col_index: citation.col_index,
      row_id: citation.row_id ?? null, column_id: citation.column_id ?? null, cell_id: citation.cell_id ?? snapCell?.cellId ?? null,
      quote: citation.quote ?? citation.model_quote ?? '', source_excerpt: citation.source_excerpt ?? '',
      verified: citation.verified === true, cell_revision: citation.cell_revision ?? snapCell?.generation ?? 0,
      source_revision: citation.source_revision ?? snapCell?.sourceRevision ?? 0, review_revision: citation.review_revision ?? snapshot?.revision ?? 0,
      stale: Boolean(staleReason), ...(staleReason ? { stale_reason: staleReason } : {}),
    }
  })
}

async function pollChatTurn(http, { reviewId, threadId, turnId, timeoutMs, pollMs, signal }) {
  const deadline = Date.now() + (Number(timeoutMs) > 0 ? Number(timeoutMs) : 180_000)
  const stepMs = Number(pollMs) > 0 ? Number(pollMs) : 15
  try {
    while (Date.now() < deadline) {
      if (signal?.aborted) return { ok: false, code: 'cancelled', status: 499, error: '已取消', reviewId, threadId, turnId }
      const value = await http(`/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}`, undefined, undefined, signal)
      if (value?.status === 'completed') return { ok: true, value }
      if (value?.status === 'failed' || value?.status === 'aborted') {
        const aborted = value.status === 'aborted'
        return { ok: false, code: aborted ? 'cancelled' : 'chat_turn_failed', status: aborted ? 499 : 502, error: String(value?.error || (aborted ? '已取消' : 'Pi 回合失败')), reviewId, threadId, turnId }
      }
      await delay(stepMs)
    }
    return { ok: false, code: 'chat_turn_timeout', status: 504, error: 'Pi 回合等待超时', reviewId, threadId, turnId }
  } catch (error) {
    return { ok: false, code: 'chat_turn_failed', status: 502, error: `Pi 回合读取失败：${error?.message ?? error}`, reviewId, threadId, turnId }
  }
}

function validateChatThreadBinding(db, reviewId, requestedThread) {
  if (!requestedThread) return { ok: true }
  const owner = db.prepare('SELECT review_id FROM doc_matrix_review_chats WHERE thread_id=?').get(requestedThread)
  if (owner && owner.review_id !== reviewId) return { ok: false, code: 'thread_cross_review', status: 403, error: '该会话线程属于其他审查矩阵，拒绝跨矩阵串用' }
  const own = db.prepare('SELECT thread_id FROM doc_matrix_review_chats WHERE review_id=?').get(reviewId)
  if (own && own.thread_id !== requestedThread) return { ok: false, code: 'thread_not_associated', status: 403, error: '该线程未关联当前审查矩阵，拒绝串用' }
  if (!own && !owner) return { ok: false, code: 'thread_not_associated', status: 403, error: '该线程尚未关联当前审查矩阵；请先不带 threadId 发起首轮' }
  return { ok: true }
}

export async function askMatrixChatOp(ctx, input = {}, options = {}) {
  const reviewId = str(input.reviewId ?? input.review_id ?? input.id)
  if (!reviewId) return { ok: false, code: 'invalid_request', status: 400, error: 'reviewId 为必填项' }
  const row = ctx.loadReviewRow(reviewId)
  if (!row) return { ok: false, code: 'review_not_found', status: 404, error: `审查矩阵不存在：${reviewId}` }
  const question = str(input.question ?? input.message ?? input.prompt ?? input.text)
  if (!question) return { ok: false, code: 'invalid_request', status: 400, error: '请输入问题（question）' }
  const detail = ctx.reviews.reviewDetail({ id: reviewId })
  if (!detail?.ok) return { ...detail, status: 404 }
  const reqRev = input.revision ?? input.expectedRevision ?? input.expected_revision
  if (reqRev !== undefined && reqRev !== null) {
    if (!Number.isSafeInteger(Number(reqRev))) return { ok: false, code: 'invalid_revision', status: 400, error: 'revision 必须是整数' }
    if (Number(reqRev) !== Number(detail.review.revision)) return { ok: false, code: 'revision_conflict', status: 409, error: `矩阵快照已更新（当前 r${detail.review.revision}，请求基于 r${Number(reqRev)}），请刷新后再问`, expectedRevision: Number(reqRev), currentRevision: detail.review.revision }
  }
  const requestedThread = str(input.threadId ?? input.thread_id)
  const bindCheck = validateChatThreadBinding(ctx.db, reviewId, requestedThread)
  if (!bindCheck.ok) return bindCheck
  const ensured = await ensureMatrixChatCore(ctx, reviewId, { question, projectName: str(input.projectName ?? input.project_name), signal: options.signal })
  if (!ensured.ok) return ensured
  if (requestedThread && requestedThread !== ensured.threadId) return { ok: false, code: 'thread_cross_review', status: 403, error: '会话线程与审查矩阵关联不一致，拒绝串用' }
  if (typeof ctx.http !== 'function') return { ok: false, code: 'thread_unavailable', status: 503, error: '本机业务接口未接通，无法发起 Pi 回合' }
  const snapshot = buildSnapshot(detail)
  const columns = [...detail.columns].sort((a, b) => a.index - b.index || String(a.id).localeCompare(String(b.id)))
  const built = buildTabularMessages([{ role: 'user', content: question }], { reviewId, revision: detail.review.revision, rows: detail.rows, columns }, detail.review.title, {
    rowIndices: Array.isArray(input.rowIndices) ? input.rowIndices.filter(v => Number.isInteger(v) && v >= 0 && v < detail.rows.length) : [],
    colIndices: Array.isArray(input.colIndices) ? input.colIndices.filter(v => Number.isInteger(v) && v >= 0 && v < columns.length) : [],
  })
  const promptText = built.map(m => (m.role === 'system' ? `[SYSTEM INSTRUCTIONS]\n${m.content}` : `[${m.role.toUpperCase()}]\n${m.content}`)).join('\n\n')
  const turnSeq = (ctx.db.prepare('SELECT COUNT(*) AS n FROM doc_matrix_review_chat_turns WHERE review_id=? AND thread_id=?').get(reviewId, ensured.threadId)?.n ?? 0) + 1
  let turn
  try {
    turn = await ctx.http(`/v1/threads/${encodeURIComponent(ensured.threadId)}/turns`, {
      prompt: promptText, displayText: question.slice(0, 80), mode: 'agent', toolPolicy: { allow: ['read_table_cells', 'cite_table_cells'] },
      memoryPolicy: 'none', clientRequestId: `matrix-chat:${reviewId}:${turnSeq}`, model: resolveModelFor(ctx.service, row),
    }, undefined, options.signal)
  } catch (error) { return { ok: false, code: 'chat_turn_failed', status: 502, error: `Pi 回合创建失败：${error?.message ?? error}`, reviewId, threadId: ensured.threadId } }
  const turnId = str(turn?.turnId ?? turn?.id)
  if (!turnId) return { ok: false, code: 'invalid_turn_response', status: 502, error: 'Pi 回合接口未返回真实 turnId', reviewId, threadId: ensured.threadId }
  const ts = nowIso(), recordId = newId('mchat')
  ctx.db.prepare('INSERT INTO doc_matrix_review_chat_turns(id,review_id,thread_id,turn_id,question,snapshot_json,citations_json,created_at) VALUES(?,?,?,?,?,?,?,?)').run(recordId, reviewId, ensured.threadId, turnId, question, JSON.stringify(snapshot), '[]', ts)
  ctx.db.prepare('UPDATE doc_matrix_review_chats SET snapshot_json=?, updated_at=? WHERE review_id=?').run(JSON.stringify(snapshot), ts, reviewId)
  const polled = await pollChatTurn(ctx.http, { reviewId, threadId: ensured.threadId, turnId, timeoutMs: options.timeoutMs, pollMs: options.pollMs, signal: options.signal })
  if (!polled.ok) return polled
  const recorded = typeof ctx.getCitations === 'function' ? (ctx.getCitations(ensured.threadId, reviewId) ?? []) : []
  if (recorded.length) { try { ctx.db.prepare('UPDATE doc_matrix_review_chat_turns SET citations_json=? WHERE id=?').run(JSON.stringify(recorded), recordId) } catch {} }
  const citations = annotateChatCitations(recorded, snapshot, detail)
  return {
    ok: true, reviewId, threadId: ensured.threadId, turnId, title: ensured.title, revision: detail.review.revision, status: 'completed',
    reply: { role: 'assistant', content: extractAssistantText(polled.value.items), turnId, citations },
    snapshot: { revision: snapshot.revision, capturedAt: snapshot.capturedAt, rowCount: snapshot.rows.length, columnCount: snapshot.columns.length },
    ...(citations.some(i => i.stale) ? { stale: true } : {}),
  }
}

export function listMatrixChatsOp(ctx, input = {}) {
  const reviewId = str(input.reviewId ?? input.review_id ?? input.id)
  if (reviewId && !ctx.loadReviewRow(reviewId)) return { ok: false, code: 'review_not_found', status: 404, error: `审查矩阵不存在：${reviewId}` }
  const rows = reviewId ? ctx.db.prepare('SELECT * FROM doc_matrix_review_chats WHERE review_id=? ORDER BY created_at').all(reviewId) : ctx.db.prepare('SELECT * FROM doc_matrix_review_chats ORDER BY created_at').all()
  const chats = rows.map(row => {
    const snapshot = parseJson(row.snapshot_json, {})
    const turnCount = ctx.db.prepare('SELECT COUNT(*) AS n FROM doc_matrix_review_chat_turns WHERE review_id=? AND thread_id=?').get(row.review_id, row.thread_id)?.n ?? 0
    return { reviewId: row.review_id, threadId: row.thread_id, title: row.title, revision: snapshot.revision ?? 0, snapshotRevision: snapshot.revision ?? 0, capturedAt: snapshot.capturedAt || '', turnCount, createdAt: row.created_at, updatedAt: row.updated_at }
  })
  return { ok: true, ...(reviewId ? { reviewId } : {}), chats, count: chats.length }
}

function appendChatTurnMessages(ctx, { threadId, assoc, detail, liveCitations, messages, turnId, prompt, status, items, record }) {
  const snapshot = parseJson(record ? record.snapshot_json : assoc.snapshot_json, {})
  let citations = parseJson(record?.citations_json || '[]', [])
  if (!citations.length && liveCitations.length) {
    citations = liveCitations
    if (record) { try { ctx.db.prepare('UPDATE doc_matrix_review_chat_turns SET citations_json=? WHERE id=?').run(JSON.stringify(citations), record.id) } catch {} }
  }
  const annotated = annotateChatCitations(citations, snapshot, detail)
  messages.push({ id: `${threadId}:${turnId || 'turn'}:user`, role: 'user', content: record?.question ?? prompt ?? '', turnId: turnId || '', turnStatus: status || '', revision: snapshot?.revision ?? null, createdAt: record?.created_at ?? '' })
  messages.push({
    id: `${threadId}:${turnId || 'turn'}:assistant`, role: 'assistant', content: extractAssistantText(items),
    turnId: turnId || '', status: status || '', citations: annotated,
    ...(annotated.some(c => c.stale) ? { stale: true } : {}), sourceRevisionAtAsk: snapshot?.revision ?? null, createdAt: record?.created_at ?? '',
  })
}

export async function getMatrixChatMessagesOp(ctx, input = {}, options = {}) {
  const reviewId = str(input.reviewId ?? input.review_id ?? input.id)
  if (!reviewId) return { ok: false, code: 'invalid_request', status: 400, error: 'reviewId 为必填项' }
  if (!ctx.loadReviewRow(reviewId)) return { ok: false, code: 'review_not_found', status: 404, error: `审查矩阵不存在：${reviewId}` }
  const assoc = ctx.db.prepare('SELECT * FROM doc_matrix_review_chats WHERE review_id=?').get(reviewId)
  const requestedThread = str(input.threadId ?? input.thread_id)
  if (requestedThread) {
    const owner = ctx.db.prepare('SELECT review_id FROM doc_matrix_review_chats WHERE thread_id=?').get(requestedThread)
    if (owner && owner.review_id !== reviewId) return { ok: false, code: 'thread_cross_review', status: 403, error: '该会话线程属于其他审查矩阵，拒绝跨矩阵串用' }
    if (!assoc) return { ok: false, code: 'thread_not_associated', status: 403, error: '当前矩阵尚未建立会话关联' }
    if (assoc.thread_id !== requestedThread) return { ok: false, code: 'thread_not_associated', status: 403, error: '该线程未关联当前审查矩阵' }
  }
  if (!assoc) return { ok: true, reviewId, threadId: null, messages: [], snapshot: null, chats: [] }
  const threadId = requestedThread || assoc.thread_id
  let thread = null
  try { if (typeof ctx.http === 'function') thread = await ctx.http(`/v1/threads/${encodeURIComponent(threadId)}`, undefined, undefined, options.signal) } catch { thread = null }
  const detail = ctx.reviews.reviewDetail({ id: reviewId })
  const records = ctx.db.prepare('SELECT * FROM doc_matrix_review_chat_turns WHERE review_id=? AND thread_id=? ORDER BY created_at, rowid').all(reviewId, threadId)
  const recordByTurn = new Map(records.filter(r => r.turn_id).map(r => [r.turn_id, r]))
  const liveCitations = typeof ctx.getCitations === 'function' ? (ctx.getCitations(threadId, reviewId) ?? []) : []
  const messages = [], seenRecordIds = new Set()
  for (const turn of Array.isArray(thread?.turns) ? thread.turns : []) {
    const turnId = str(turn.id ?? turn.turnId), record = recordByTurn.get(turnId) ?? null
    if (record) seenRecordIds.add(record.id)
    appendChatTurnMessages(ctx, { threadId, assoc, detail, liveCitations, messages, turnId, prompt: turn.prompt ?? '', status: turn.status ?? '', items: turn.items ?? [], record })
  }
  for (const record of records) {
    if (!seenRecordIds.has(record.id)) appendChatTurnMessages(ctx, { threadId, assoc, detail, liveCitations, messages, turnId: record.turn_id, prompt: '', status: 'unavailable', items: [], record })
  }
  const snapshot = parseJson(assoc.snapshot_json, {})
  return {
    ok: true, reviewId, threadId, thread: thread ? { id: thread.id, title: thread.title } : { id: threadId, title: assoc.title },
    title: assoc.title, messages,
    snapshot: { revision: snapshot.revision ?? 0, capturedAt: snapshot.capturedAt || '', rows: (snapshot.rows ?? []).length, columns: (snapshot.columns ?? []).length },
    chat: { reviewId, threadId, title: assoc.title, createdAt: assoc.created_at, updatedAt: assoc.updated_at },
  }
}

function formatReadTableCell(row, rowIndex, column, colIndex, readable, cell) {
  const base = { row_index: rowIndex, col_index: colIndex, row_id: row.id, column_id: column.id, col_name: column.name, doc_name: row.label, document_id: row.documentId ?? (row.sourceIds?.[0] ?? null) }
  if (!readable.ok) return { ...base, status: 'source_unavailable', code: 'source_unavailable', error: readable.error, content: 'source unavailable' }
  if (!cell) return { ...base, not_yet_generated: true, status: 'missing', content: 'not yet generated' }
  if (['queued', 'pending', 'generating'].includes(cell.status)) return { ...base, cell_id: cell.id, status: cell.status, not_yet_generated: true, content: 'not yet generated' }
  if (cell.status === 'error' || cell.status === 'interrupted') return { ...base, cell_id: cell.id, status: cell.status, error: cell.error || 'error', error_code: cell.errorCode || '', content: 'error' }
  const parsed = parseCellContent(cell.content) ?? { summary: '', flag: undefined, reasoning: '' }
  return {
    ...base, cell_id: cell.id, status: cell.status, summary: parsed.summary ?? '', flag: parsed.flag ?? null, reasoning: parsed.reasoning ?? '',
    ...(String(parsed.summary ?? '').trim() ? {} : { empty_value: true, content: 'empty' }),
    source_revision: cell.sourceRevision ?? 0, cell_revision: cell.generation ?? 0, source: cell.source,
  }
}

export async function readTableCellsOp(ctx, input = {}) {
  const reviewId = str(input.reviewId ?? input.review_id ?? input.id)
  if (!reviewId) return { ok: false, code: 'invalid_request', status: 400, error: 'reviewId 为必填项' }
  const revRaw = input.revision ?? input.reviewRevision ?? input.review_revision
  if (revRaw === undefined || revRaw === null || revRaw === '') return { ok: false, code: 'revision_required', status: 400, error: 'read_table_cells 需要显式 reviewId 与 revision（当前矩阵快照版本）' }
  if (!Number.isSafeInteger(Number(revRaw))) return { ok: false, code: 'invalid_revision', status: 400, error: 'revision 必须是整数' }
  const detail = ctx.reviews.reviewDetail({ id: reviewId })
  if (!detail?.ok) return { ...detail, status: 404 }
  if (Number(revRaw) !== Number(detail.review.revision)) return { ok: false, code: 'revision_conflict', status: 409, error: `矩阵快照已更新（当前 r${detail.review.revision}，请求基于 r${Number(revRaw)}）；请以新 revision 重读`, expectedRevision: Number(revRaw), currentRevision: detail.review.revision }
  const columns = [...detail.columns].sort((a, b) => a.index - b.index || String(a.id).localeCompare(String(b.id))), rows = detail.rows
  const parseIndices = (raw, len, name) => {
    if (raw === undefined || raw === null) return { ok: true, indices: Array.from({ length: len }, (_, i) => i) }
    if (!Array.isArray(raw)) return { ok: false, code: 'invalid_indices', status: 400, error: `${name} 必须是 0-based 整数数组` }
    if (raw.some(v => !Number.isSafeInteger(Number(v)) || Number(v) < 0 || Number(v) >= len)) return { ok: false, code: 'out_of_range', status: 400, error: `${name} 越界或不是 0-based 整数：${JSON.stringify(raw)}（可用 0..${len - 1}）` }
    return { ok: true, indices: raw.map(Number) }
  }
  const colPick = parseIndices(input.col_indices ?? input.colIndices, columns.length, 'col_indices')
  if (!colPick.ok) return colPick
  const rowPick = parseIndices(input.row_indices ?? input.rowIndices, rows.length, 'row_indices')
  if (!rowPick.ok) return rowPick
  const cellsByKey = new Map(detail.cells.map(c => [`${c.rowId}:${c.columnId}`, c]))
  const cells = []
  for (const rIdx of rowPick.indices) {
    const row = rows[rIdx], readable = rowSourceReadable(ctx.docs, row)
    for (const cIdx of colPick.indices) cells.push(formatReadTableCell(row, rIdx, columns[cIdx], cIdx, readable, cellsByKey.get(`${row.id}:${columns[cIdx].id}`) ?? null))
  }
  return { ok: true, reviewId, revision: detail.review.revision, col_indices: colPick.indices, row_indices: rowPick.indices, cells, count: cells.length }
}
