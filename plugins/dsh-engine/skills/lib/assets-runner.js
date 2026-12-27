/**
 * Batch runner & HTTP action handlers for mountSkillsAssets (P06-W56 / U0077).
 */
import { businessRequest, errorMessage, nowIso } from './constants.js'

const STRUCTURAL_ERROR_RE = /不是可读取的JSON结构|未返回findings数组|finding|quote不是本批材料/

export const publicRunView = (run) => ({
  id: run.id,
  asset: run.asset,
  status: run.status,
  error: run.error,
  question: run.question,
  batches: run.batches.map(({ index, start, end, status, attempts, error, threadId, turnId }) => ({
    index, total: run.batches.length, start, end, status, attempts, error, threadId, turnId,
  })),
  result: run.result,
  createdAt: run.createdAt,
  updatedAt: run.updatedAt,
})

const touchRun = (run) => { run.updatedAt = nowIso() }

async function runSingleBatch(run, batch, headers, signal, deps, extra = '') {
  batch.status = 'running'
  batch.attempts += 1
  batch.error = ''
  touchRun(run)
  try {
    const outcome = await deps.runAssetMethod({
      instructions: run.instructions,
      batchText: run.originalText.slice(batch.start, batch.end),
      batchIndex: batch.index,
      batchTotal: run.batches.length,
      extra,
      clientRequestId: `${run.id}:${batch.index}:${batch.attempts}`,
      headers,
      signal,
    })
    batch.threadId = ''
    batch.turnId = ''
    if (outcome.question !== undefined) {
      batch.status = 'question'
      run.question = deps.assetQuestion({ kind: 'text', id: `${run.id}:batch:${batch.index}`, question: outcome.question })
      run.error = ''
    } else {
      batch.status = 'completed'
      batch.findings = outcome.findings
    }
  } catch (error) {
    batch.status = signal.aborted ? 'cancelled' : 'failed'
    batch.error = errorMessage(error)
    throw error
  } finally {
    touchRun(run)
  }
}

async function runBatchWithRetry(run, batch, headers, signal, deps) {
  try {
    await runSingleBatch(run, batch, headers, signal, deps)
  } catch (error) {
    if (signal.aborted) throw error
    if (STRUCTURAL_ERROR_RE.test(batch.error) && batch.attempts < deps.maxAttempts) {
      await runSingleBatch(run, batch, headers, signal, deps, '你上一次回复不是要求的JSON结构或quote未回原段；重新只输出要求的JSON。')
    } else {
      throw error
    }
  }
}

async function runAssetWorker(run, headers, signal, pending, deps) {
  try {
    for (const batch of pending) {
      if (signal.aborted) break
      try {
        await runBatchWithRetry(run, batch, headers, signal, deps)
      } catch (error) {
        if (signal.aborted) break
        run.error = batch.error || errorMessage(error)
        run.status = 'failed'
        touchRun(run)
        return
      }
      if (batch.status === 'question') {
        run.status = 'question'
        run.error = ''
        touchRun(run)
        return
      }
    }
    if (signal.aborted) {
      run.status = 'cancelled'
      run.error = '执行已取消；原稿与批次状态保留，可重试未完成批次。'
    } else if (run.batches.every((batch) => batch.status === 'completed')) {
      run.result = run.batches.flatMap((batch) => batch.findings.map((finding) => ({ ...finding, batch: batch.index + 1, batchTotal: run.batches.length })))
      run.status = 'completed'
      run.error = ''
    } else {
      run.status = 'failed'
      run.error = run.error || '部分批次未完成，结果不合并（不产半成品）；原稿与批次状态保留，可重试。'
    }
    touchRun(run)
  } finally {
    run.promise = null
    run.controller = null
  }
}

export function startAssetRun(run, headers, pending, deps) {
  const controller = new AbortController()
  run.controller = controller
  run.status = 'running'
  run.question = null
  touchRun(run)
  run.promise = runAssetWorker(run, headers, controller.signal, pending, deps).catch(() => {})
}

async function handleCancelRun(runs, body, headers, json) {
  const run = runs.get(String(body.runId ?? ''))
  if (!run) return json({ ok: false, error: `运行不存在：${body.runId ?? ''}` }, 404)
  run.controller?.abort()
  for (const batch of run.batches.filter((b) => b.status === 'running' && b.threadId && b.turnId)) {
    try {
      await businessRequest(`/v1/threads/${encodeURIComponent(batch.threadId)}/turns/${encodeURIComponent(batch.turnId)}/interrupt`, { discard: false, reason: 'user-stop' }, headers)
    } catch { /* worker signal already aborted */ }
  }
  if (run.promise) await run.promise
  return json({ ok: true, run: publicRunView(run) })
}

function handleAnswerRun(runs, body, answers, headers, deps, json) {
  const run = runs.get(String(body.runId ?? ''))
  if (!run) return json({ ok: false, error: `运行不存在：${body.runId ?? ''}` }, 404)
  if (run.status !== 'question' || !run.question) return json({ ok: false, error: '该运行没有待答复的追问' }, 400)
  if (!answers.some((answer) => answer && typeof answer.value === 'string' && answer.value.trim() !== '')) {
    return json({ ok: false, error: '追问需要显式回复才算答复；无默认同意' }, 400)
  }
  const batch = run.batches.find((item) => item.status === 'question') ?? run.batches.find((item) => item.status !== 'completed')
  if (!batch) return json({ ok: false, error: '该运行没有可答复或续跑的批次' }, 400)
  startAssetRun(run, headers, [batch], deps)
  return json({ ok: true, run: publicRunView(run) })
}

function handleRetryRun(runs, body, headers, deps, json) {
  const run = runs.get(String(body.runId ?? ''))
  if (!run) return json({ ok: false, error: `运行不存在：${body.runId ?? ''}` }, 404)
  const pending = run.batches.filter((batch) => batch.status !== 'completed')
  if (pending.length > 0) startAssetRun(run, headers, pending, deps)
  return json({ ok: true, run: publicRunView(run) })
}

function handleCreateRun(runs, body, headers, deps, json) {
  const runId = typeof body.runId === 'string' && body.runId.trim() !== '' ? body.runId.trim() : `asset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  if (runs.get(runId)) return json({ ok: false, error: `运行已存在：${runId}（retry/cancel/answers 续用同一 runId）` }, 400)
  const instructions = deps.assetInstructions(deps.catalog, body.asset)
  const text = typeof body.text === 'string' ? body.text : ''
  if (text.trim() === '') throw new Error('待审材料不能为空')
  const ranges = deps.splitAssetBatches(text)
  const now = nowIso()
  const record = {
    id: runId, asset: String(body.asset), status: 'running', error: '', question: null, result: null,
    originalText: text, instructions, controller: null, promise: null, createdAt: now, updatedAt: now,
    batches: ranges.map(({ start: s, end }, index) => ({ index, start: s, end, status: 'queued', attempts: 0, error: '', threadId: '', turnId: '', findings: [] })),
  }
  runs.set(runId, record)
  startAssetRun(record, headers, record.batches, deps)
  return json({ ok: true, run: publicRunView(record) })
}

export async function dispatchAssetRunRequest(runs, request, deps) {
  const json = (payload, status = 200) => Response.json(payload, { status })
  try {
    const body = (await request.json()) ?? {}
    if (body.cancel === true) return await handleCancelRun(runs, body, request.headers, json)
    const answers = Array.isArray(body.answers) ? body.answers : null
    if (answers) return handleAnswerRun(runs, body, answers, request.headers, deps, json)
    if (body.retry === true) return handleRetryRun(runs, body, request.headers, deps, json)
    return handleCreateRun(runs, body, request.headers, deps, json)
  } catch (error) {
    return json({ ok: false, error: errorMessage(error) }, 400)
  }
}
