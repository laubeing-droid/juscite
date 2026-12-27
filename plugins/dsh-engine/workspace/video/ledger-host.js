import { DatabaseSync } from 'node:sqlite'
import { randomUUID, createHash } from 'node:crypto'
import { readFileSync, mkdirSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { freemem } from 'node:os'
import { officeRuntime } from '../intake-document.js'
import { loopback } from '../research.js'
import { completeTurn } from '../research/pi-adapter.js'
import { nowIso } from '../lib/shared.js'
import { fail, readRows, chunks, parseBatch, fromRows, tables, revise, planScreens, formatPrompt } from './ledger.js'

const worker = fileURLToPath(new URL('./ledger-pdf.py', import.meta.url))
const mismatch = () => fail('ledger_conflict', '底稿或视频版本已变化，请刷新后重新核对', 409)

async function printGrid(dataDir, input, signal) {
  const env = { TEMP: dataDir, TMP: dataDir, WINDIR: process.env.WINDIR, SystemRoot: process.env.SystemRoot }
  const result = await new Promise(resolve => {
    const child = spawn(officeRuntime().python, ['-I', '-B', '-X', 'utf8', worker], { env, windowsHide: true, cwd: dataDir, stdio: ['pipe', 'pipe', 'pipe'] })
    const stop = () => child.kill(), timeout = setTimeout(stop, 120000)
    signal.addEventListener('abort', stop, { once: true })
    let text = '', error = ''
    child.stdout.on('data', block => { text += block; if (text.length > 128 * 1024 * 1024) stop() })
    child.stderr.on('data', block => { error = (error + block).slice(-240) })
    child.stdin.on('error', stop)
    child.on('error', e => { error = e.message })
    child.on('close', code => { clearTimeout(timeout); signal.removeEventListener('abort', stop); resolve({ text, error, code }) })
    child.stdin.end(JSON.stringify(input))
  })
  signal.throwIfAborted()
  if (result.code !== 0) fail('ledger_pdf_failed', '宫格 PDF 生成或回读失败：' + result.error.split('\n').filter(Boolean).at(-1), 503)
  return JSON.parse(result.text)
}

async function runModel({ batch, threadId, model, signal }) {
  const result = await completeTurn({ threadId, modelId: model, signal, prompt: formatPrompt(batch), toolPolicy: 'none', awaitStart: true, timeoutMs: 90000 })
  if (result.status !== 'completed' || result.threadId !== threadId || !result.turnId || result.toolEvents.length) {
    fail('ledger_turn_failed', '本轮未完成，保留底稿和已完成批次', 503)
  }
  return result.text
}

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try { const result = fn(); db.exec('COMMIT'); return result }
  catch (error) { db.exec('ROLLBACK'); throw error }
}

function verifyCurrent(h, id, attempt, revision) {
  const { job } = h.videoService.status(id), n = job.attempts.at(-1)?.number
  if (!n || n !== attempt || String(job.updatedAt) !== revision || !['completed', 'partial'].includes(job.status)) mismatch()
  return job
}

function readSnapshot(db, id, version) {
  const item = db.prepare('SELECT * FROM ledger_snapshot WHERE job_id=? AND id=?').get(id, version)
  if (!item) fail('ledger_missing', '历史快照不存在', 404)
  return JSON.parse(item.body_json)
}

const derive = (data, version) => { const { raw, ...copy } = data; return { ...copy, draftId: data.draftId || version } }

function readState(h, id, version) {
  const state = h.session(id)
  if (!state) return { status: 'empty', currentSnapshotId: null, history: [] }
  const history = h.db.prepare('SELECT id,attempt,kind,created_at FROM ledger_snapshot WHERE job_id=? ORDER BY rowid DESC').all(id)
  const snapshotId = version || state.current_snapshot_id
  const data = readSnapshot(h.db, id, snapshotId)
  const { job } = h.videoService.status(id)
  const stale = String(job.updatedAt) !== data.revision || job.attempts.at(-1)?.number !== data.attempt
  const checkpoint = state.checkpoint && JSON.parse(state.checkpoint)
  return {
    status: state.status, currentSnapshotId: state.current_snapshot_id, history, snapshotId, data, stale,
    completedChunks: checkpoint?.completed || 0, canResume: !!checkpoint && !stale,
    sheets: tables(data, readSnapshot(h.db, id, data.draftId || snapshotId).raw),
  }
}

function saveSnapshot(h, id, base, data, kind) {
  verifyCurrent(h, id, data.attempt, data.revision)
  const snapshotId = randomUUID()
  transaction(h.db, () => {
    const state = h.session(id)
    if ((state?.current_snapshot_id ?? null) !== base) mismatch()
    h.db.prepare('INSERT INTO ledger_snapshot VALUES(?,?,?,?,?,?)').run(snapshotId, id, data.attempt, kind, JSON.stringify(data), nowIso())
    if (state) {
      if (!h.db.prepare("UPDATE ledger_state SET current_snapshot_id=?,attempt=?,status='ready',checkpoint=NULL WHERE job_id=? AND current_snapshot_id=?").run(snapshotId, data.attempt, id, base).changes) mismatch()
    } else h.db.prepare("INSERT INTO ledger_state VALUES(?,?,'ready',?,NULL)").run(id, data.attempt, snapshotId)
  })
  return snapshotId
}

function readFrozen(h, input) {
  const state = h.session(input.id)
  if (!state || !input.baseSnapshotId || input.baseSnapshotId !== state.current_snapshot_id) mismatch()
  const data = readSnapshot(h.db, input.id, state.current_snapshot_id)
  verifyCurrent(h, input.id, input.attempt, input.revision)
  if (data.attempt !== input.attempt || data.revision !== input.revision) mismatch()
  return data
}

async function authorizeLedgerScope(h, { id, attempt, revision, threadId }, hook, signal) {
  signal.throwIfAborted()
  verifyCurrent(h, id, attempt, revision)
  const options = { requestHeaders: hook.headers, signal }
  const endpoint = '/v1/dsh/plugin-api/api/juscite-workspace/presentations'
  const { selections } = await h.request(endpoint + '?threadId=' + encodeURIComponent(threadId), options)
  const item = selections?.find(row => row.kind === 'video' && row.sourceId === id && row.revision === revision)
  if (!item) fail('ledger_scope', '请先将当前版本视频选入本案对话', 403)
  const checked = await h.request(endpoint + '/item', { ...options, method: 'POST', body: { threadId, action: 'open', selectionId: item.selectionId } })
  if (checked.state !== 'available' || checked.selection.sourceId !== id || checked.selection.revision !== revision) {
    fail('ledger_scope', '视频来源已失效', 403)
  }
}

async function runOrganizeBatches(h, { input, base, data, raw, checkpoint, hook, signal }) {
  const { id } = input
  const setStatus = status => {
    if (!h.db.prepare('UPDATE ledger_state SET status=?,checkpoint=? WHERE job_id=? AND current_snapshot_id=?').run(status, JSON.stringify(checkpoint), id, base).changes) mismatch()
  }
  try {
    setStatus('running')
    for (const batch of chunks(raw).slice(checkpoint.completed)) {
      if (h.available() < 256 * 1024 * 1024) fail('ledger_low_memory', '内存不足，已暂停', 503)
      for (let pass = 0; pass < 2; pass++) {
        await authorizeLedgerScope(h, input, hook, signal)
        const result = await h.modelPort({ batch, threadId: input.threadId, model: input.model, signal })
        signal.throwIfAborted()
        let parsed
        try { parsed = parseBatch(raw, batch, result, checkpoint.messages.at(-1)) }
        catch (error) {
          if (!pass) continue
          if (error.code) throw error
          fail('ledger_parse', '整理结果无效，已重试一次并保留底稿')
        }
        checkpoint.messages.push(...parsed.messages)
        checkpoint.omitted.push(...parsed.omitted)
        checkpoint.completed++
        setStatus('running')
        break
      }
    }
    await authorizeLedgerScope(h, input, hook, signal)
    signal.throwIfAborted()
    saveSnapshot(h, id, base, { ...data, model: input.model, messages: checkpoint.messages, omitted: checkpoint.omitted, points: [] }, 'organized')
    return readState(h, id)
  } catch (error) {
    if (h.db.isOpen) setStatus(signal.aborted ? 'paused' : 'incomplete')
    throw error
  } finally { h.active = null }
}

async function organizeLedger(h, input, hook = {}) {
  const { id, attempt, revision } = input
  if (h.active) fail('ledger_busy', '已有台账正在整理，请先暂停或等待完成', 409)
  const job = verifyCurrent(h, id, attempt, revision)
  let base = input.baseSnapshotId
  const prior = h.session(id)
  if ((prior?.current_snapshot_id ?? null) !== base) mismatch()
  if (!prior || readSnapshot(h.db, id, base).revision !== revision) {
    const source = JSON.parse(readFileSync(h.videoService.artifact(id, 'digest').path, 'utf8'))
    const raw = readRows(source)
    const data = {
      title: job.fileName, attempt, revision, serial: 0, messages: raw.map(row => fromRows(raw, [row], row.kind, row.text)),
      points: [], speakers: {}, omitted: [], raw,
      visual: !!job.options?.visualJudge && job.stages?.vision === 'completed', durationMs: source.durationMs,
      gaps: source.ledger?.gaps || [], screens: planScreens(source, raw), screenSelectionRevision: 1,
    }
    base = saveSnapshot(h, id, base, data, 'draft')
  }
  if (!input.useModel) return readState(h, id)
  const data = derive(readSnapshot(h.db, id, base), base)
  if (!data.visual) fail('ledger_vision_missing', '未取得完整视觉结构，仅保留可人工修订的底稿')
  if (input.consent !== true || !input.threadId || !input.model) fail('ledger_consent_required', '请确认当前案件对话、模型与发送范围', 403)
  const raw = readSnapshot(h.db, id, data.draftId).raw
  const checkpoint = input.resume && prior?.checkpoint ? JSON.parse(prior.checkpoint) : { completed: 0, messages: [], omitted: [], model: input.model, threadId: input.threadId }
  if (checkpoint.model !== input.model || checkpoint.threadId !== input.threadId) mismatch()
  const controller = new AbortController()
  h.active = { id, controller }
  const signal = AbortSignal.any([controller.signal, h.shutdown.signal, ...(hook.signal ? [hook.signal] : [])])
  return runOrganizeBatches(h, { input, base, data, raw, checkpoint, hook, signal })
}

async function readFrameBytes(h, id, timeMs) {
  h.videoService.source(id)
  const file = await h.videoService.frame(id, timeMs)
  const bytes = readFileSync(file.path)
  h.videoService.source(id)
  return { timeMs, image: bytes.toString('base64'), revision: createHash('sha256').update(bytes).digest('hex') }
}

async function changeLedger(h, input) {
  if (h.active?.id === input.id) fail('ledger_busy', '整理期间请先暂停', 409)
  const data = derive(readFrozen(h, input), input.baseSnapshotId)
  revise(data, input.ops)
  for (const op of input.ops) {
    if (op.type === 'extra') data.screens.find(x => x.timeMs === op.timeMs).revision = (await readFrameBytes(h, input.id, op.timeMs)).revision
  }
  saveSnapshot(h, input.id, input.baseSnapshotId, data, 'manual')
  return readState(h, input.id)
}

async function exportLedgerFiles(h, input, hook = {}) {
  const data = readFrozen(h, input)
  const { id, baseSnapshotId: snapshotId, screenSelectionRevision, grid, format } = input
  if (data.screenSelectionRevision !== screenSelectionRevision) mismatch()
  if (!['xlsx', 'pdf', 'both'].includes(format) || (format !== 'xlsx' && ![1, 2, 4, 6, 9].includes(grid))) fail('ledger_format', '导出格式或宫格数量无效')
  const signal = AbortSignal.any([h.shutdown.signal, ...(hook.signal ? [hook.signal] : [])])
  signal.throwIfAborted()
  const files = [], name = id + '-' + snapshotId + '-' + randomUUID()
  if (format !== 'pdf') {
    const sheets = tables(data, readSnapshot(h.db, id, data.draftId || snapshotId).raw)
    if (sheets.some(s => s.rows.some(r => r.some(c => c.length > 32767)))) fail('ledger_cell_limit', '有单元格超出 Excel 字数限制，请调整后导出')
    const result = await h.request('/v1/dsh/plugin-api/api/juscite-docs/write/export', { method: 'POST', requestHeaders: hook.headers, signal, body: { format: 'xlsx', sheets } })
    if (result?.ok !== true || !result.contentBase64?.startsWith('UEs')) fail('ledger_xlsx', '六表生成失败')
    files.push({ name: name + '.xlsx', contentBase64: result.contentBase64 })
  }
  if (format !== 'xlsx') {
    const frames = []; let total = 0
    for (const screen of data.screens.filter(r => r.included)) {
      signal.throwIfAborted()
      const row = await readFrameBytes(h, id, screen.timeMs)
      if ((screen.revision && screen.revision !== row.revision) || (input.preview?.[screen.id] && input.preview[screen.id] !== row.revision)) fail('ledger_frame_changed', '预览画面已改变，请重新核对', 409)
      if ((total += row.image.length) > 96 * 1024 * 1024) fail('ledger_pdf_limit', '画面包过大，请分批选择')
      frames.push(row)
    }
    if (!frames.length) fail('ledger_no_frames', '请先选择画面')
    const result = await printGrid(h.directory, { grid, frames, jobId: id, snapshotId }, signal)
    files.push({ name: name + '.pdf', ...result, frameRevisions: frames.map(f => f.revision) })
    h.videoService.source(id)
  }
  signal.throwIfAborted()
  readFrozen(h, input)
  return { snapshotId, attempt: data.attempt, screenSelectionRevision, files }
}

async function handleLedgerAction(h, action, input, hook) {
  const { id } = input
  if (action === 'organize') return organizeLedger(h, input, hook)
  if (action === 'snapshot') return changeLedger(h, input)
  if (action === 'export') return exportLedgerFiles(h, input, hook)
  if (action === 'frame') {
    const item = readFrozen(h, input).screens.find(s => s.id === input.screenId)
    if (!item) fail('ledger_frame', '画面已失效')
    return readFrameBytes(h, id, item.timeMs)
  }
  if (action === 'pause') {
    if (h.active?.id !== id) fail('ledger_idle', '当前没有整理任务', 409)
    h.active.controller.abort()
    return { paused: true }
  }
  if (action === 'delete') {
    if (h.active?.id === id || !input.confirm) mismatch()
    transaction(h.db, () => {
      if (!h.db.prepare('DELETE FROM ledger_state WHERE job_id=? AND current_snapshot_id=?').run(id, input.baseSnapshotId).changes) mismatch()
      h.db.prepare('DELETE FROM ledger_snapshot WHERE job_id=?').run(id)
    })
    return { removed: true, cache: 'retained', releasedBytes: 'unknown' }
  }
  fail('ledger_invalid', '操作不支持')
}

export function createLedgerHost({ dataDir, videoService, modelPort = runModel, available = freemem, request = loopback }) {
  const directory = join(dataDir, 'video')
  mkdirSync(directory, { recursive: true })
  const db = new DatabaseSync(join(directory, 'ledger-state.sqlite'))
  db.exec('PRAGMA busy_timeout=4000;' +
    'CREATE TABLE IF NOT EXISTS ledger_state(job_id TEXT PRIMARY KEY,attempt INTEGER,status TEXT,current_snapshot_id TEXT,checkpoint TEXT);' +
    'CREATE TABLE IF NOT EXISTS ledger_snapshot(id TEXT PRIMARY KEY,job_id TEXT,attempt INTEGER,kind TEXT,body_json TEXT,created_at TEXT);' +
    "UPDATE ledger_state SET status='interrupted' WHERE status='running'")
  const h = { directory, db, videoService, modelPort, available, request, shutdown: new AbortController(), active: null, session: id => db.prepare('SELECT * FROM ledger_state WHERE job_id=?').get(id) }
  const routes = ['organize', 'snapshot', 'export', 'frame', 'pause', 'delete'].map(action => [
    'ledger/' + action, ['POST'], async req => handleLedgerAction(h, action, await req.json(), { headers: req.headers, signal: req.signal }),
  ])
  routes.push(['ledger/state', ['GET'], req => { const q = new URL(req.url).searchParams; return readState(h, q.get('id'), q.get('snapshotId')) }])
  return {
    routes,
    readState: (id, version) => readState(h, id, version),
    organize: (input, hook) => organizeLedger(h, input, hook),
    change: input => changeLedger(h, input),
    exportFiles: (input, hook) => exportLedgerFiles(h, input, hook),
    handle: (action, input, hook) => handleLedgerAction(h, action, input, hook),
    close() { h.shutdown.abort(); db.close() },
  }
}
