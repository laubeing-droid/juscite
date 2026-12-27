// Matrix generation lifecycle: row extraction, whole-table generate/stop, cell clear, and cell regenerate.
import { nowIso, str } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'
import { patchRowColumns } from './schema.js'
import { pickLane } from './models.js'
import { formatPromptSuffix } from './cell-format.js'
import { parseNdjsonLines, matrixRoleRank, classifyGenerateError, generateErrorMessage } from './ndjson.js'

const MATRIX_IMAGE_ATTACHMENT = /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i
const GEN_ATTEMPT_COLS = ['thread_id', 'turn_id', 'status', 'error_code', 'usage_json', 'ended_at', 'transport']

export function rowSourceList(row) {
  if (Array.isArray(row.sources) && row.sources.length) return row.sources.map(s => ({ documentId: String(s.documentId), sourceRevision: Number(s.sourceRevision) || 0 }))
  return row.documentId ? [{ documentId: String(row.documentId), sourceRevision: 0 }] : []
}

export function rowSourceReadable(docs, row) {
  const sources = rowSourceList(row)
  if (!sources.length) return { ok: false, error: '行没有可用来源文书' }
  for (const s of sources) {
    let doc = null
    try { doc = docs?.getDocument?.(s.documentId) } catch { doc = null }
    if (!doc || doc.deleted_at) return { ok: false, error: `来源文书不可读或已删除：${s.documentId}` }
  }
  return { ok: true }
}

export function loadReviewChecked(ctx, input = {}, options = {}, required = 'editor') {
  const reviewId = str(input?.reviewId ?? input?.review_id ?? input?.id)
  if (!reviewId) return { ok: false, code: 'invalid_request', status: 400, error: 'reviewId 为必填项' }
  const row = ctx.loadReviewRow(reviewId)
  if (!row) return { ok: false, code: 'review_not_found', status: 404, error: `审查矩阵不存在：${reviewId}` }
  const principal = str(input?.principal ?? input?.actor ?? options.principal) || 'local'
  const role = String(row.created_by || 'local') === principal
    ? 'owner'
    : (ctx.db.prepare('SELECT role FROM doc_matrix_review_shares WHERE review_id=? AND principal=?').get(row.id, principal)?.role || null)
  if (required && matrixRoleRank(role) < matrixRoleRank(required)) {
    return { ok: false, code: 'forbidden', status: 403, error: required === 'viewer' ? '无权访问该审查矩阵' : '只读角色不可修改审查矩阵（需要编辑角色）' }
  }
  return { ok: true, reviewId, row, principal, role }
}

export function resolveModelFor(service, reviewRow) {
  let model = str(reviewRow?.model)
  if (!model) {
    try {
      const resolved = service.resolveFallbackChain?.({ task: 'review.matrix' }, undefined, {})
      if (resolved?.ok && resolved.primary?.modelId) model = resolved.primary.modelId
    } catch {}
  }
  return model || 'auto'
}

export function checkRevisionAndLease(reviewRow, input, runningMsg) {
  if (String(reviewRow?.generation_status ?? 'idle') === 'running' && Number(reviewRow?.generation_lease_expires_at ?? 0) > Date.now()) {
    return { ok: false, code: 'review_running', status: 409, error: runningMsg }
  }
  const expectedRaw = input.expectedRevision ?? input.expected_revision
  if (expectedRaw !== undefined && expectedRaw !== null) {
    if (!Number.isSafeInteger(Number(expectedRaw))) return { ok: false, code: 'invalid_revision', status: 400, error: 'expectedRevision 必须是整数' }
    if (Number(expectedRaw) !== Number(reviewRow.revision)) {
      return { ok: false, code: 'review_stale', status: 409, error: `矩阵已更新（当前 r${reviewRow.revision}，请求基于 r${Number(expectedRaw)}）`, expectedRevision: Number(expectedRaw), currentRevision: reviewRow.revision }
    }
  }
  return { ok: true }
}

function computeLeaseMs(options = {}) {
  if (Number.isFinite(Number(options.leaseMs)) && Number(options.leaseMs) > 0) return Number(options.leaseMs)
  const env = Number(process.env.JUSCITE_MATRIX_LEASE_MS)
  return env > 0 ? env : 120_000
}

async function readRowSources({ docs, docx }, row, signal) {
  const sources = rowSourceList(row)
  if (!sources.length) return { ok: false, code: 'source_unavailable', sourceId: '', error: '该行没有可读来源文书' }
  const texts = [], images = []
  for (const source of sources) {
    if (signal?.aborted) return { ok: false, code: 'cancelled', error: '已取消', cancelled: true }
    let doc = null
    try { doc = docs?.getDocument?.(source.documentId) } catch { doc = null }
    if (!doc || doc.deleted_at) return { ok: false, code: 'source_unavailable', sourceId: source.documentId, error: `来源文书不可读或已删除：${source.documentId}` }
    const attachment = String(doc.attachment_path ?? '')
    if (MATRIX_IMAGE_ATTACHMENT.test(attachment) || MATRIX_IMAGE_ATTACHMENT.test(String(doc.title ?? ''))) {
      images.push({ sourceId: source.documentId, documentId: String(doc.id ?? source.documentId), path: attachment || String(doc.title ?? ''), title: String(doc.title ?? '') })
      continue
    }
    let text = String(doc.content ?? '')
    if (attachment) {
      if (typeof docx?.read !== 'function') return { ok: false, code: 'source_read_failed', sourceId: source.documentId, error: `文书读取服务不可用：${source.documentId}` }
      try {
        const read = await docx.read({ document_id: doc.id, revision: source.sourceRevision || Number(doc.revision) || 1 }, { signal })
        text = String(read?.text ?? '')
      } catch (error) {
        if (signal?.aborted) return { ok: false, code: 'cancelled', error: '已取消', cancelled: true }
        return { ok: false, code: 'source_read_failed', sourceId: source.documentId, error: `读取来源文书失败：${error?.message ?? error}` }
      }
    }
    if (!text.trim()) return { ok: false, code: 'source_text_unavailable', sourceId: source.documentId, error: `来源文书正文为空（仅扫描件未 OCR 或无法提取文本）：${source.documentId}` }
    texts.push({ documentId: source.documentId, revision: source.sourceRevision || Number(doc.revision) || 1, text })
  }
  return { ok: true, sources, images, lane: pickLane({ imagesChunk: images, tools: [] }), text: texts.map(i => `Document: ${i.documentId}\n\n${i.text}`).join('\n\n'), texts }
}

function buildRowPrompt({ row, columns, sourceText, images = [] }) {
  const columnsDesc = columns.map(c => `Column ${c.index} — "${c.name}": ${c.prompt}${formatPromptSuffix(c.format, c.tags)} If not found, state "Not Found".`).join('\n')
  const system = `You are a legal document analyst. Extract information for each column listed below.

For each column, output exactly one minified JSON object on its own line (no line breaks inside the JSON), then a newline. Process columns in order and output each result as soon as you finish it.

Line format:
{"column_index": <N>, "summary": <string>, "flag": <"green"|"grey"|"yellow"|"red">, "reasoning": <string>}

Rules:
- "summary": the extracted value with inline citations [[document:SOURCE_DOCUMENT_ID||page:N||quote:verbatim excerpt ≤25 words]] after every factual claim, using the exact source document ID shown before the supporting document. For spreadsheets, use [[document:SOURCE_DOCUMENT_ID||sheet:SHEET_NAME||cell:A1||quote:exact cell text]]. No explanation or reasoning here. Quotes must be narrowly scoped to the specific claim — extract only the exact supporting words, not the full surrounding sentence. Do not reuse one long quote across multiple statements; give each claim its own short, precise quote.
- "flag": green = standard/favorable, yellow = needs attention, red = problematic/unfavorable, grey = neutral/not found
- "reasoning": brief explanation of the extraction
- The "summary" and "reasoning" string VALUES may use markdown (bullets, bold, italics, etc.) — escape newlines as \\n inside the JSON string. This markdown is rendered in the UI.
- Output ONLY the JSON lines themselves. Do NOT wrap the response in markdown code fences, and do not add any preamble or summary.`
  const imageNote = images.length ? `\n\nImages in this row (use vision): ${images.map(i => i.sourceId).join(', ')}` : ''
  const user = `Document: ${row.label}\n\n${sourceText || (images.length ? '[图片行：无可提取文本，按图片内容抽取]' : '')}${imageNote}\n\n---\nColumns to extract:\n${columnsDesc}`
  return { system, user }
}

function claimActiveRowCells(db, { reviewId, row, processed, cellByColumn, generationNumber, preserveContent }) {
  const ts = nowIso(), activeCells = []
  for (const column of processed) {
    const cell = cellByColumn.get(column.id)
    if (!cell) {
      const id = newId('cell')
      db.prepare("INSERT INTO doc_matrix_cells(id,review_id,row_id,column_id,document_id,generation,status,content,source_revision,stale,created_at,updated_at,error_text,error_code) VALUES(?,?,?,?,?,?,'generating','',?,0,?,?,'','')")
        .run(id, reviewId, row.id, column.id, row.documentId || '', generationNumber, rowSourceList(row)[0]?.sourceRevision ?? 0, ts, ts)
      activeCells.push({ id, column }); continue
    }
    const sql = preserveContent
      ? "UPDATE doc_matrix_cells SET status='generating', generation=?, error_text='', error_code='', updated_at=? WHERE id=? AND review_id=? AND generation < ?"
      : "UPDATE doc_matrix_cells SET status='generating', content='', generation=?, error_text='', error_code='', updated_at=? WHERE id=? AND review_id=? AND generation < ?"
    if (db.prepare(sql).run(generationNumber, ts, cell.id, reviewId, generationNumber).changes === 1) activeCells.push({ id: cell.id, column })
  }
  return activeCells
}

async function persistRowOutcome(db, { reviewId, row, activeCells, activeColumns, activeByColumn, generationNumber, attemptId, outcome, signal }) {
  const primaryRevision = Number(rowSourceList(row)[0]?.sourceRevision) || 0
  const persisted = [], superseded = []
  const patchAttempt = p => patchRowColumns(db, 'doc_matrix_generation_attempts', 'id=?', [attemptId], p, GEN_ATTEMPT_COLS)
  let parseResult
  try {
    parseResult = await parseNdjsonLines(String(outcome?.text ?? ''), {
      columns: activeColumns, signal,
      onResult: async (column, normalized) => {
        if (signal?.aborted) throw Object.assign(new Error('已取消'), { code: 'aborted' })
        const target = activeByColumn.get(Number(column.index))
        if (!target) return
        const res = db.prepare(`UPDATE doc_matrix_cells SET content=?, status='done', error_text='', error_code='',
          source_revision=CASE WHEN ? > 0 THEN ? ELSE source_revision END, updated_at=? WHERE id=? AND review_id=? AND generation=?`)
          .run(JSON.stringify(normalized), primaryRevision, primaryRevision, nowIso(), target.id, reviewId, generationNumber)
        if (res.changes !== 1) superseded.push(Number(column.index))
        else persisted.push(Number(column.index))
      },
    })
  } catch (error) {
    if (error?.code !== 'cell_persist_failed' && error?.code !== 'aborted') throw error
    const aborted = error.code === 'aborted'
    patchAttempt({ status: aborted ? 'cancelled' : 'failed', error_code: error.code, ended_at: nowIso() })
    const ts = nowIso()
    for (const { id } of activeCells) {
      db.prepare(`UPDATE doc_matrix_cells SET status=?, error_text=?, error_code=?, updated_at=? WHERE id=? AND generation=? AND status='generating'`)
        .run(aborted ? 'interrupted' : 'error', aborted ? '已停止（interrupted）' : `持久化失败（已落首格保留）：${String(error?.message ?? error).slice(0, 200)}`, aborted ? 'cancelled' : 'cell_persist_failed', ts, id, generationNumber)
    }
    const missing = activeColumns.map(c => c.index).filter(i => !persisted.includes(i))
    return aborted
      ? { processed: activeColumns.map(c => c.index), received: persisted, missing, duplicates: [], skipped: [], persisted: persisted.length, cancelled: true }
      : { processed: activeColumns.map(c => c.index), received: persisted, missing, duplicates: [], skipped: error.skipped ?? [], persisted: persisted.length, error: { code: 'cell_persist_failed', error: String(error?.message ?? error) } }
  }
  const missing = (parseResult.missing ?? []).filter(i => !superseded.includes(i))
  const textEmpty = !String(outcome?.text ?? '').trim()
  const invalidOnly = !(parseResult.received ?? []).length && (parseResult.skipped ?? []).some(i => i.reason === 'invalid_json')
  const [errorCode, errorText] = textEmpty ? ['empty_output', '模型输出为空（未返回任何列结果）']
    : invalidOnly ? ['invalid_json_output', '模型输出没有合法 JSON 行（坏行已跳过）']
      : missing.length ? ['column_missing', '模型未返回该列结果（漏列）'] : ['', '']
  if (errorCode) {
    const ts = nowIso()
    for (const colIdx of missing) {
      const target = activeByColumn.get(Number(colIdx))
      if (target) db.prepare("UPDATE doc_matrix_cells SET status='error', error_text=?, error_code=?, updated_at=? WHERE id=? AND generation=? AND status='generating'").run(errorText, errorCode, ts, target.id, generationNumber)
    }
  }
  return {
    processed: activeColumns.map(c => c.index), received: parseResult.received ?? [], missing,
    duplicates: parseResult.duplicateColumns ?? [], skipped: parseResult.skipped ?? [],
    persisted: persisted.length, superseded, empty: Boolean(parseResult.empty),
    ...(errorCode ? { error: { code: errorCode, error: errorText } } : {}),
  }
}

export async function extractRowColumnsCore(ctx, { reviewId, row, columns, generationNumber, model, signal, runId, timeoutMs, preserveContent = false, force = false }) {
  const { db, service } = ctx
  const cells = db.prepare('SELECT * FROM doc_matrix_cells WHERE review_id=? AND row_id=?').all(reviewId, row.id)
  const cellByColumn = new Map(cells.map(c => [c.column_id, c]))
  const processed = columns.filter(col => force || !(cellByColumn.get(col.id)?.status === 'done' && String(cellByColumn.get(col.id)?.content ?? '').trim() !== ''))
  if (!processed.length) return { processed: [], skippedDone: columns.map(c => c.index), received: [], missing: [], duplicates: [], skipped: [], persisted: 0 }
  if (signal?.aborted) return { processed: processed.map(c => c.index), received: [], missing: processed.map(c => c.index), duplicates: [], skipped: [], persisted: 0, cancelled: true }
  let source
  try { source = await readRowSources(ctx, row, signal) } catch (error) {
    source = signal?.aborted ? { ok: false, code: 'cancelled', error: '已取消', cancelled: true } : { ok: false, code: 'source_read_failed', error: String(error?.message ?? error), sourceId: '' }
  }
  if (signal?.aborted) return { processed: processed.map(c => c.index), received: [], missing: processed.map(c => c.index), duplicates: [], skipped: [], persisted: 0, cancelled: true }
  if (!source.ok) return { processed: processed.map(c => c.index), received: [], missing: processed.map(c => c.index), duplicates: [], skipped: [], persisted: 0, error: { code: source.code || 'source_unavailable', error: source.error || '来源文书不可读', sourceId: source.sourceId || '' } }
  const activeCells = claimActiveRowCells(db, { reviewId, row, processed, cellByColumn, generationNumber, preserveContent })
  if (!activeCells.length) return { processed: [], received: [], missing: [], duplicates: [], skipped: [], persisted: 0, superseded: true }
  const activeColumns = activeCells.map(i => i.column), activeByColumn = new Map(activeCells.map(i => [Number(i.column.index), i]))
  const prompt = buildRowPrompt({ row, columns: processed, sourceText: source.text, images: source.images })
  const lane = source.lane, transport = lane === 'real_turn' ? 'real_turn' : 'json_text'
  const attemptNo = (db.prepare('SELECT COUNT(*) AS n FROM doc_matrix_generation_attempts WHERE review_id=? AND run_id=? AND row_id=?').get(reviewId, runId, row.id)?.n ?? 0) + 1
  const attemptId = Number(db.prepare("INSERT INTO doc_matrix_generation_attempts(review_id,run_id,row_id,column_ids_json,generation,lane,model_id,transport,thread_id,turn_id,status,error_code,usage_json,started_at,ended_at) VALUES(?,?,?,?,?,?,?,?,'','','running','','{}',?,'')").run(reviewId, runId, row.id, JSON.stringify(activeColumns.map(c => c.id)), String(generationNumber), lane, model, transport, nowIso()).lastInsertRowid)
  const patchAttempt = p => patchRowColumns(db, 'doc_matrix_generation_attempts', 'id=?', [attemptId], p, GEN_ATTEMPT_COLS)
  let outcome
  try {
    outcome = lane === 'real_turn'
      ? await service.callRealTurn({ step: { id: `${runId}:${row.id}`, source_id: row.id }, attemptNo, spec: { modelId: model, timeoutMs }, prompt: `${prompt.system}\n\n${prompt.user}`, responseSchema: undefined, tools: [], toolChoice: null, parallelToolCalls: false, signal, http: undefined, config: { workflowId: 'matrix-review-generate', timeoutMs: timeoutMs ?? 600000 }, onAttemptPatch: patchAttempt })
      : await service.callTextJson({ spec: { modelId: model, timeoutMs }, messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }], responseSchema: undefined, signal, timeoutMs })
  } catch (error) {
    const aborted = Boolean(signal?.aborted) || ['aborted', 'cancelled', 'model_text_aborted'].includes(error?.code) || error?.name === 'AbortError'
    const code = aborted ? 'cancelled' : classifyGenerateError(error), message = aborted ? '已停止（interrupted）' : generateErrorMessage(code, error), ts = nowIso()
    patchAttempt({ status: aborted ? 'cancelled' : 'failed', error_code: code, ended_at: ts })
    for (const { id } of activeCells) db.prepare('UPDATE doc_matrix_cells SET status=?, error_text=?, error_code=?, updated_at=? WHERE id=? AND generation=?').run(aborted ? 'interrupted' : 'error', message, code, ts, id, generationNumber)
    return { processed: activeColumns.map(c => c.index), received: [], missing: activeColumns.map(c => c.index), duplicates: [], skipped: [], persisted: 0, cancelled: aborted, error: { code, error: message } }
  }
  patchAttempt({ status: 'completed', error_code: '', thread_id: outcome?.threadId ?? '', turn_id: outcome?.turnId ?? '', usage_json: JSON.stringify(outcome?.usage ?? {}), ended_at: nowIso() })
  if (signal?.aborted) {
    const ts = nowIso()
    for (const { id } of activeCells) db.prepare("UPDATE doc_matrix_cells SET status='interrupted', error_text=?, error_code='cancelled', updated_at=? WHERE id=? AND generation=?").run('已停止（interrupted）', ts, id, generationNumber)
    return { processed: activeColumns.map(c => c.index), received: [], missing: activeColumns.map(c => c.index), duplicates: [], skipped: [], persisted: 0, cancelled: true }
  }
  return persistRowOutcome(db, { reviewId, row, activeCells, activeColumns, activeByColumn, generationNumber, attemptId, outcome, signal })
}

async function runGenerateLoop(ctx, { reviewId, columns, nextCounter, generationId, model, runId, controller, active, timeoutMs }) {
  const { db, activeGenerations } = ctx
  const lastSummary = { rows: [], counts: { cellsDone: 0, cellsError: 0, cellsInterrupted: 0, cellsSkipped: 0 } }
  const updateRun = (p = {}) => { try { db.prepare("UPDATE doc_matrix_generation_runs SET status=COALESCE(?,status), ended_at=CASE WHEN ?<>'' THEN ? ELSE ended_at END, error_code=COALESCE(?,error_code), summary_json=? WHERE id=?").run(p.status ?? null, p.ended_at ?? '', p.ended_at ?? '', p.error_code ?? null, JSON.stringify(p.summary ?? lastSummary), runId) } catch {} }
  let finalStatus = 'running', errorCode = ''
  try {
    for (const rowItem of ctx.loadReviewRows(reviewId)) {
      if (controller.signal.aborted) { finalStatus = 'stopped'; errorCode = 'cancelled'; break }
      let outcome
      try { outcome = await extractRowColumnsCore(ctx, { reviewId, row: rowItem, columns, generationNumber: nextCounter, generationId, model, signal: controller.signal, runId, timeoutMs }) }
      catch (error) { finalStatus = 'failed'; errorCode = error?.code || 'generation_failed'; lastSummary.rows.push({ rowId: rowItem.id, error: { code: errorCode, error: String(error?.message ?? error) } }); break }
      lastSummary.rows.push({ rowId: rowItem.id, ...outcome })
      if (outcome.cancelled) { finalStatus = 'stopped'; errorCode = 'cancelled'; break }
      if (outcome.error?.code) errorCode = outcome.error.code
      if (outcome.error?.code && outcome.error.code !== 'cell_persist_failed' && (outcome.persisted ?? 0) === 0 && !(outcome.received ?? []).length) {
        try {
          for (const c of db.prepare('SELECT id, status FROM doc_matrix_cells WHERE review_id=? AND row_id=?').all(reviewId, rowItem.id)) {
            if (c.status !== 'done') db.prepare("UPDATE doc_matrix_cells SET status='error', content='', generation=?, error_text=?, error_code=?, updated_at=? WHERE id=? AND generation < ?").run(nextCounter, outcome.error.error || outcome.error.code, outcome.error.code, nowIso(), c.id, nextCounter)
          }
        } catch {}
      }
      if (outcome.error?.code === 'cell_persist_failed') { finalStatus = 'failed'; break }
      updateRun({ status: 'running', summary: lastSummary })
    }
    try {
      const byStatus = Object.fromEntries(db.prepare('SELECT status, COUNT(*) AS n FROM doc_matrix_cells WHERE review_id=? AND generation=? GROUP BY status').all(reviewId, nextCounter).map(r => [r.status, r.n]))
      lastSummary.counts = { cellsDone: byStatus.done ?? 0, cellsError: byStatus.error ?? 0, cellsInterrupted: byStatus.interrupted ?? 0, cellsSkipped: 0 }
    } catch {}
    if (finalStatus === 'running') {
      const anyOk = lastSummary.counts.cellsDone > 0 || lastSummary.rows.some(r => (r.received ?? []).length > 0)
      if (lastSummary.counts.cellsError > 0 || lastSummary.rows.some(r => r.error)) {
        finalStatus = anyOk ? 'partial' : 'failed'
        if (!errorCode) errorCode = lastSummary.rows.find(r => r.error?.code)?.error?.code || 'generation_failed'
      } else finalStatus = 'completed'
    }
  } catch (error) { finalStatus = 'failed'; errorCode = error?.code || 'generation_failed' }
  updateRun({ status: finalStatus, ended_at: nowIso(), error_code: errorCode, summary: lastSummary })
  try { db.prepare("UPDATE doc_matrix_reviews SET generation_status='idle', generation_id='', generation_lease_expires_at=0, updated_at=? WHERE id=? AND generation_id=?").run(nowIso(), reviewId, generationId) } catch {}
  if (activeGenerations.get(reviewId) === active) activeGenerations.delete(reviewId)
}

export async function startMatrixGenerateOp(ctx, input = {}, options = {}) {
  const checked = loadReviewChecked(ctx, input, options, 'editor')
  if (!checked.ok) return checked
  const { reviewId } = checked
  ctx.recoverExpiredGeneration?.(reviewId)
  const freshRow = ctx.loadReviewRow(reviewId)
  if (!freshRow) return { ok: false, code: 'review_not_found', status: 404, error: `审查矩阵不存在：${reviewId}` }
  const guard = checkRevisionAndLease(freshRow, input, '该审查矩阵正在其他窗口生成中（review_running），并发启动被拒绝')
  if (!guard.ok) return guard
  const columns = ctx.loadReviewColumns(reviewId)
  if (!columns.length) return { ok: false, code: 'no_columns', status: 422, error: '审查矩阵尚未配置列，无法生成' }
  const nowMs = Date.now(), leaseMs = computeLeaseMs(options), nextCounter = (Number(freshRow.generation_counter) || 0) + 1
  const generationId = newId('gen'), ts = nowIso()
  const claimed = ctx.db.prepare("UPDATE doc_matrix_reviews SET generation_counter=?, generation_id=?, generation_status='running', generation_lease_expires_at=? WHERE id=? AND revision=? AND generation_status='idle'")
    .run(nextCounter, generationId, nowMs + leaseMs, reviewId, freshRow.revision)
  if (claimed.changes !== 1) {
    const latest = ctx.loadReviewRow(reviewId)
    return latest && Number(latest.revision) !== Number(freshRow.revision)
      ? { ok: false, code: 'review_stale', status: 409, error: '矩阵已更新，请刷新后重试', currentRevision: latest.revision }
      : { ok: false, code: 'review_running', status: 409, error: '该审查矩阵正在其他窗口生成中（review_running），并发启动被拒绝' }
  }
  const runId = newId('mgen'), model = resolveModelFor(ctx.service, freshRow), controller = new AbortController()
  ctx.db.prepare("INSERT INTO doc_matrix_generation_runs(id,review_id,review_revision,status,generation_id,started_at,ended_at,error_code,summary_json) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(runId, reviewId, freshRow.revision, 'running', generationId, ts, '', '', '{}')
  const active = { kind: 'generate', controller, generationId, generationNumber: nextCounter, runId, reviewId, startedAt: ts }
  ctx.activeGenerations.set(reviewId, active)
  active.promise = runGenerateLoop(ctx, { reviewId, columns, nextCounter, generationId, model, runId, controller, active, timeoutMs: options.timeoutMs })
  active.promise.catch(() => {})
  return { ok: true, reviewId, runId, generationId, generation: nextCounter, status: 'running', startedAt: ts, leaseExpiresAt: nowMs + leaseMs, model }
}

function validateRegenerateTarget(ctx, reviewId, reviewRow, input) {
  const cellId = str(input.cellId ?? input.cell_id ?? input.id)
  if (!cellId) return { ok: false, code: 'invalid_request', status: 400, error: 'cellId 为必填项' }
  const guard = checkRevisionAndLease(reviewRow, input, '矩阵正在生成中，不能单格重生成（review_running）')
  if (!guard.ok) return guard
  const cell = ctx.db.prepare('SELECT * FROM doc_matrix_cells WHERE id=?').get(cellId)
  if (!cell) return { ok: false, code: 'cell_not_found', status: 404, error: `单元格不存在：${cellId}` }
  if (cell.review_id !== reviewId) return { ok: false, code: 'cell_not_in_review', status: 403, error: '该单元格不属于当前审查矩阵（拒绝跨矩阵重生成）' }
  const column = ctx.loadReviewColumns(reviewId).find(i => i.id === cell.column_id)
  if (!column) return { ok: false, code: 'column_not_in_review', status: 403, error: '单元格列已不存在' }
  const row = ctx.loadReviewRows(reviewId).find(i => i.id === cell.row_id)
  if (!row) return { ok: false, code: 'row_not_in_review', status: 403, error: '单元格行已不存在' }
  const readable = rowSourceReadable(ctx.docs, row)
  if (!readable.ok) return { ok: false, code: 'source_unavailable', status: 403, error: readable.error, reviewId, cellId }
  return { ok: true, cell, column, row }
}

export async function regenerateMatrixCellOp(ctx, input = {}, options = {}) {
  const checked = loadReviewChecked(ctx, input, options, 'editor')
  if (!checked.ok) return checked
  const { reviewId } = checked
  ctx.recoverExpiredGeneration?.(reviewId)
  const reviewRow = ctx.loadReviewRow(reviewId)
  const target = validateRegenerateTarget(ctx, reviewId, reviewRow, input)
  if (!target.ok) return target
  const { cell, column, row } = target
  const nowMs = Date.now(), leaseMs = computeLeaseMs(options), nextCounter = (Number(reviewRow.generation_counter) || 0) + 1
  const generationId = newId('gen'), ts = nowIso()
  const claimed = ctx.db.prepare("UPDATE doc_matrix_reviews SET generation_counter=?, generation_id=?, generation_status='running', generation_lease_expires_at=?, revision=revision+1, updated_at=? WHERE id=? AND revision=? AND generation_status='idle'")
    .run(nextCounter, generationId, nowMs + leaseMs, ts, reviewId, reviewRow.revision)
  if (claimed.changes !== 1) {
    const latest = ctx.loadReviewRow(reviewId)
    return latest && Number(latest.revision) !== Number(reviewRow.revision)
      ? { ok: false, code: 'review_stale', status: 409, error: '矩阵已更新，请刷新后重试' }
      : { ok: false, code: 'review_running', status: 409, error: '矩阵正在生成中（review_running）' }
  }
  const oldContent = String(cell.content ?? ''), controller = new AbortController()
  const active = { kind: 'regenerate', controller, generationId, generationNumber: nextCounter, reviewId, cellId: cell.id }
  ctx.activeGenerations.set(reviewId, active)
  const resultDto = () => { try { return (ctx.reviews.reviewDetail({ id: reviewId })?.cells ?? []).find(i => i.id === cell.id) ?? null } catch { return null } }
  try {
    const outcome = await extractRowColumnsCore(ctx, { reviewId, row, columns: [column], generationNumber: nextCounter, generationId, model: resolveModelFor(ctx.service, reviewRow), signal: controller.signal, runId: newId('mregen'), timeoutMs: options.timeoutMs, preserveContent: true, force: true })
    if (outcome.cancelled) return { ok: false, code: 'cancelled', status: 499, error: '单格重生成已取消（未完成格不保留 generating）', reviewId, cellId: cell.id, generation: nextCounter, cell: resultDto() }
    if (Array.isArray(outcome.superseded) && outcome.superseded.length) return { ok: false, code: 'cell_superseded', status: 409, error: '该格已被更新的 generation 接管，旧结果未写入', reviewId, cellId: cell.id, generation: nextCounter, cell: resultDto() }
    if (outcome.error) {
      if (!(outcome.received ?? []).length && (outcome.persisted ?? 0) === 0) {
        try { ctx.db.prepare("UPDATE doc_matrix_cells SET status='error', generation=?, error_text=?, error_code=?, updated_at=? WHERE id=? AND review_id=? AND generation < ?").run(nextCounter, outcome.error.error || outcome.error.code, outcome.error.code || 'generation_failed', nowIso(), cell.id, reviewId, nextCounter) } catch {}
      }
      return { ok: false, code: outcome.error.code || 'generation_failed', status: ['source_unavailable', 'source_text_unavailable'].includes(outcome.error.code) ? 403 : 502, error: outcome.error.error || '单格重生成失败', reviewId, cellId: cell.id, generation: nextCounter, preservedContent: oldContent, cell: resultDto() }
    }
    return { ok: true, reviewId, cellId: cell.id, generation: nextCounter, cell: resultDto() }
  } finally {
    try { ctx.db.prepare("UPDATE doc_matrix_reviews SET generation_status='idle', generation_id='', generation_lease_expires_at=0, updated_at=? WHERE id=? AND generation_id=?").run(nowIso(), reviewId, generationId) } catch {}
    if (ctx.activeGenerations.get(reviewId) === active) ctx.activeGenerations.delete(reviewId)
  }
}
