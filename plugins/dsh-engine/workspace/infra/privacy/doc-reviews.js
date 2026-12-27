/** Document review child-process manager for privacy.js. */
import { pdfEncryptedState } from '../../extract.mjs'
import { basename, extname, join, resolve, dirname } from 'node:path'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, createReadStream, readFileSync, copyFileSync, constants } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { TEXT_EXTENSIONS } from '../../lib/shared.js'
import { assertOwnedExact, cleanChildEnv, decodeBase64Strict, killChildProcess } from './helpers.js'
import { confirmVisual, startVisual, validateVisualBoxes } from './doc-visual.js'
import { resolveDocRuntime, runDocumentWorker, writeRestoreResponse } from './doc-worker.js'

export { runDocumentWorker }
export const PRIVACY_TEXT_EXTENSIONS = [...TEXT_EXTENSIONS]
export const PRIVACY_DOCUMENT_EXTENSIONS = ['.docx', '.doc', '.xlsx', '.xls', '.pdf', '.png', '.jpg', '.jpeg']
export const MAX_CHARS = 200000
const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024
const WORKER_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '../../privacy.js')
const STDERR_REASONS = [
  'privacy_document_node26_required', 'privacy_rules_snapshot_invalid', 'model_unavailable',
  'ner_disabled', 'runtime_dependency_absent', 'vault_security_initialization_failed', 'vault_root_not_exclusive',
]

export class PrivacyError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status }
}
export const errorOf = (code, status = 400) => new PrivacyError(code, status)
export const fail = (code, status) => { throw errorOf(code, status) }

export const localUrl = value => {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && !url.username && !url.password && !url.search && !url.hash
  } catch { return false }
}

export function textOf(value) {
  if (typeof value !== 'string' || !value.length) fail('text_required')
  if (value.length > MAX_CHARS) fail('text_too_long')
  return value
}

const getTask = (ctx, id) => { const t = ctx.jobs.get(id); if (!t) fail('privacy_document_not_found', 404); return t }
const owned = path => assertOwnedExact(path, fail)

function reserveSlot(ctx, id, actor) {
  if (ctx.active.size >= 2) {
    throw Object.assign(errorOf('privacy_processing_busy', 429), {
      running: [...ctx.active].filter(slot => ctx.jobs.get(slot.split(':')[0])?.submittedBy === actor),
    })
  }
  ctx.active.add(id)
}

function snapshot(task) {
  const ready = task.exitCode === 0 && task.outputPinned === true && existsSync(task.output) && !task.cancelled && !task.cleanupFailed
  const visualFailed = task.visual === true && task.visualFailed === true
  const visualPending = task.visual === true && task.visualPreview && task.visualConfirmed !== true && !task.cancelled && !task.cleanupFailed && !visualFailed
  return {
    documentId: task.id, sourceName: task.sourceName, phase: task.url ? 'reviewing' : task.phase,
    status: task.cleanupFailed ? 'cleanup_failed' : task.cancelled ? 'cancelled' : ready ? 'done'
      : visualFailed ? 'failed' : visualPending ? 'review_required' : task.exited ? 'failed' : task.url ? 'review_required' : 'preparing',
    deliveryAvailable: ready,
    ...(!task.exited && task.url ? { reviewUrl: task.url } : {}),
    ...(visualPending ? { visualPreview: task.visualPreview, confirmRequired: true } : {}),
    ...(task.cleanupFailed || (task.exited && !ready && !task.cancelled) ? { error: task.reason || 'privacy_document_not_signed' } : {}),
    ...(task.visual && task.reason ? { error: task.reason } : {}),
    outputExtension: task.outputExtension,
    used_mode: task.strictInPlace === false ? 'rebuilt-text' : 'native-document-writeback',
    outputMode: task.strictInPlace === false ? 'rebuilt-text' : (task.visual ? 'irreversible-visual-burn' : 'native-document-writeback'),
    ...(task.strictInPlace === false ? { rebuiltLabel: '重建产物' } : {}),
    restoration: task.visual ? 'irreversible-visual-burn' : 'text-response-only-via-owner-cli',
    ...(task.ruleLineage ? { ruleLineage: task.ruleLineage } : {}),
    ...(ready && task.redactedHint ? { redactedHint: task.redactedHint } : {}),
    manualReviewRequired: true,
  }
}

async function reviewRequest(ctx, id, body) {
  const task = getTask(ctx, id)
  if (task.visual) fail('privacy_visual_review_scope_unavailable', 409)
  if (snapshot(task).status !== 'review_required') fail('privacy_review_not_editable', 409)
  const response = await fetch(new URL(body ? '/api/decision' : '/api/state', task.url), {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { origin: new URL(task.url).origin, 'x-lca-review': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) fail('privacy_review_decision_unavailable', 409)
  const value = await response.json()
  if (value.schemaVersion !== 'review-state-v0' || value.matterId !== id || typeof value.text !== 'string' || !Array.isArray(value.spans) || !Number.isSafeInteger(value.eventCount)) {
    fail('privacy_review_contract_invalid', 503)
  }
  return value
}

async function localView(task, file, fileName, plainText = false) {
  owned(file)
  const path = '/' + randomUUID() + '/'
  let origin = ''
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== path || req.headers.host !== origin.slice(7)
      || (req.headers.origin && req.headers.origin !== origin) || req.headers['sec-fetch-site'] === 'cross-site') {
      res.writeHead(403); res.end(); return
    }
    try { owned(file) } catch { res.writeHead(409); res.end(); return }
    res.writeHead(200, {
      'content-type': plainText ? 'text/plain; charset=utf-8' : 'application/octet-stream',
      ...(!plainText ? { 'content-disposition': 'attachment; filename="' + fileName + '"' } : {}),
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'", 'referrer-policy': 'no-referrer',
    })
    const stream = createReadStream(file)
    stream.on('error', () => res.destroy())
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  })
  const closed = new Promise(done => server.once('close', done))
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done) })
  origin = 'http://127.0.0.1:' + server.address().port
  const view = { server, closed, url: origin + path }
  task.views.push(view)
  return view
}

async function closeViews(task) {
  for (const view of task.views) { view.server.close(); view.server.closeAllConnections(); await view.closed }
  task.views = []
}

async function stopTask(task) {
  for (const restore of task.restores) {
    if (!restore.exited) restore.child.kill('SIGTERM')
    await restore.closed
  }
  if (task.exited) return
  if (task.url) {
    let requested = false
    try {
      const response = await fetch(new URL(task.visual ? 'api/cancel' : '/api/shutdown', task.url), {
        method: 'POST', headers: { origin: new URL(task.url).origin, 'x-lca-review': '1', connection: 'close' },
        redirect: 'error', signal: AbortSignal.timeout(3000),
      })
      await response.arrayBuffer(); requested = response.ok
    } catch { requested = false }
    if (requested && !task.exited) {
      let timer
      try { await Promise.race([task.closed, new Promise(done => { timer = setTimeout(done, 3000) })]) }
      finally { clearTimeout(timer) }
    }
  }
  if (task.child) await killChildProcess(task.child, task.closed, () => task.exited)
  else { try { await task.closed } catch { /* 已收尾 */ } }
}

function parseRedactedHint(line, task) {
  if (!line.startsWith('redacted-hint: ')) return
  let value
  try { value = JSON.parse(line.slice('redacted-hint: '.length)) } catch { return }
  if (typeof value.hint !== 'boolean' || typeof value.complete !== 'boolean' || value.limitBytes !== 200000
    || !Array.isArray(value.scanned) || !value.scanned.length || value.scanned.length > 8) return
  const scanned = value.scanned.filter(p => typeof p?.part === 'string' && (p.part === 'text' || /^word\/[^\r\n]+\.xml$/.test(p.part))
    && Number.isSafeInteger(p.bytes) && p.bytes >= 0 && p.bytes <= value.limitBytes && typeof p.truncated === 'boolean')
  if (scanned.length === value.scanned.length) {
    task.redactedHint = { hint: value.hint, complete: value.complete, limitBytes: value.limitBytes,
      scanned: scanned.map(({ part, bytes, truncated }) => ({ part, bytes, truncated })) }
  }
}

function wireChildStreams(ctx, task, child, extension) {
  task.closed = new Promise(done => {
    child.once('error', () => { task.reason = 'privacy_document_process_unavailable'; ctx.active.delete(task.id) })
    child.once('close', code => {
      task.exitCode = code
      if (code === 0 && !task.cancelled && existsSync(task.output)) {
        try { owned(task.output); const pinned = join(task.work, 'delivered' + task.outputExtension); copyFileSync(task.output, pinned, constants.COPYFILE_EXCL); task.output = pinned; task.outputPinned = true }
        catch { task.reason = 'privacy_document_delivery_unavailable' }
      }
      task.exited = true; task.pendingLine = ''; ctx.active.delete(task.id); done()
    })
  })
  child.stdout.on('data', data => {
    task.pendingLine = (task.pendingLine + data.toString('utf8')).slice(-8192)
    for (const m of task.pendingLine.matchAll(/PRIVACY_DOCUMENT_PHASE=(loading-engine|securing-vault|reading-file|opening-review)/g)) task.phase = m[1]
    const match = /(?:^|\n)review panel: (http:\/\/127\.0\.0\.1:\d+(?:\/[^\r\n\s]*)?)(?=\r?\n)/.exec(task.pendingLine)
    if (match && localUrl(match[1])) { task.url = new URL(match[1]).href; ctx.active.delete(task.id) }
  })
  let stderrLine = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', msg => {
    const lines = (stderrLine + msg).split('\n'); stderrLine = lines.pop().slice(-8192)
    for (const line of lines) parseRedactedHint(line, task)
    if (extension === '.pdf' && msg.includes('读取 PDF 需要 pdfplumber 或 pypdf')) task.reason = 'privacy_pdf_review_dependency_unavailable'
    for (const reason of STDERR_REASONS) if (msg.includes(reason)) task.reason = reason
  })
  child.stdin.on('error', err => { if (err.code !== 'EPIPE') task.reason = 'privacy_document_input_failed' })
}

async function startReview(ctx, { id, input, bytes, extension, textReview, rulesSnapshot, submittedBy }) {
  if (extension === '.pdf') { const st = await pdfEncryptedState(bytes); if (st !== 'ok') fail('privacy_pdf_' + st) }
  const c = resolveDocRuntime(ctx)
  const visual = ['.pdf', '.png', '.jpg', '.jpeg'].includes(extension)
  const strictInPlace = input.strictInPlace !== false
  const outputExtension = !strictInPlace ? '.txt' : (['.jpg', '.jpeg'].includes(extension) ? '.png' : extension)
  const work = join(c.vault, 'gateway', 'juscite-document-review', id)
  const task = {
    id, submittedBy, sourceName: basename(input.fileName.replaceAll('\\', '/')), phase: 'starting', visual, strictInPlace,
    outputExtension, textReview, work, runtime: c, views: [], restores: new Set(), ruleLineage: rulesSnapshot?.lineage,
    output: join(work, 'sanitized' + outputExtension), exited: false, exitCode: null, cancelled: false, url: '', reason: '', pendingLine: '',
  }
  const env = cleanChildEnv(['JUSCITE_PYTHON', 'PYTHONUTF8', 'PYTHONIOENCODING', 'PYTHONDONTWRITEBYTECODE'])
  if (process.versions.electron && resolve(c.executable) === resolve(process.execPath)) env.ELECTRON_RUN_AS_NODE = '1'
  env.LCA_VAULT_ROOT = c.vault
  if (c.releaseChannel) env.LCA_RELEASE_CHANNEL = c.releaseChannel
  task.environment = env
  const child = spawn(c.executable, [WORKER_SCRIPT, '--privacy-document-worker',
    JSON.stringify({ root: c.root, vault: c.vault, rulesFile: c.rulesFile, scopedRules: !!rulesSnapshot, id, extension, outputExtension, strictInPlace })],
    { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  task.child = child
  wireChildStreams(ctx, task, child, extension)
  ctx.jobs.set(id, task)
  child.stdin.end(rulesSnapshot ? JSON.stringify({ contentBase64: bytes.toString('base64'), rules: rulesSnapshot.document }) : bytes)
  return snapshot(task)
}

async function submitDocument(ctx, input, textReview = false, rulesSnapshot, submittedBy) {
  const reqExt = typeof input.fileName === 'string' ? extname(input.fileName).toLowerCase() : ''
  if (!(textReview ? PRIVACY_TEXT_EXTENSIONS : PRIVACY_DOCUMENT_EXTENSIONS).includes(reqExt)) fail('privacy_document_format_unsupported', 415)
  const extension = textReview ? '.txt' : reqExt
  const decoded = decodeBase64Strict(input.contentBase64, MAX_DOCUMENT_BYTES, { errFn: fail, utf8: textReview, allowEmpty: true })
  const bytes = textReview ? decoded.bytes : decoded
  const vbIn = !textReview && extension === '.pdf' ? input.visualBoxes : undefined
  if (vbIn !== undefined && !Array.isArray(vbIn)) fail('privacy_visual_box_invalid')
  const visualBoxes = Array.isArray(vbIn) && vbIn.length > 0 ? validateVisualBoxes(vbIn, fail) : null
  if (visualBoxes) { const st = await pdfEncryptedState(bytes); if (st !== 'ok') fail('privacy_pdf_' + st) }
  const id = 'privacy-' + randomUUID()
  reserveSlot(ctx, id, submittedBy)
  try {
    return visualBoxes
      ? await startVisual(ctx, { id, input, bytes, submittedBy, visualBoxes })
      : await startReview(ctx, { id, input, bytes, extension, textReview, rulesSnapshot, submittedBy })
  } finally { if (!ctx.jobs.has(id)) ctx.active.delete(id) }
}

async function closeTasks(ctx, id) {
  const ownedJobs = id ? [getTask(ctx, id)] : [...ctx.jobs.values()]
  const results = await Promise.allSettled(ownedJobs.map(async task => {
    await stopTask(task); await closeViews(task)
    if (dirname(task.work) !== join(resolve(ctx.configuration.vaultDir), 'gateway', 'juscite-document-review')) fail('privacy_document_path_invalid', 503)
    if (existsSync(task.work)) { owned(task.work); await rm(task.work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
  }))
  for (const [i, res] of results.entries()) {
    const task = ownedJobs[i]
    if (res.status === 'fulfilled') { ctx.jobs.delete(task.id); ctx.active.delete(task.id); task.sourceBase64 = '' }
    else { task.cleanupFailed = true; task.reason = 'privacy_document_cleanup_failed' }
  }
  if (results.some(r => r.status === 'rejected')) fail('privacy_document_cleanup_failed', 503)
}

function signedTextOf(ctx, id) {
  const task = getTask(ctx, id)
  if (!task.textReview || !snapshot(task).deliveryAvailable) fail('privacy_text_review_required', 409)
  owned(task.output)
  return textOf(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(task.output)))
}

function stateOf(ctx, actor) {
  const tasks = [...ctx.jobs.values()].filter(t => t.submittedBy === actor).map(snapshot)
  try { resolveDocRuntime(ctx); return { configured: true, readiness: 'unverified_until_submit', supportedExtensions: [...PRIVACY_DOCUMENT_EXTENSIONS], maxFileBytes: MAX_DOCUMENT_BYTES, tasks } }
  catch (err) { return { configured: false, reason: err instanceof PrivacyError ? err.code : 'privacy_document_unavailable', supportedExtensions: [], maxFileBytes: MAX_DOCUMENT_BYTES, tasks } }
}

function reviewedCopyOf(ctx, id, actor) {
  const task = getTask(ctx, id)
  if (!actor || task.submittedBy !== actor) fail('privacy_document_not_found', 404)
  if (!snapshot(task).deliveryAvailable) fail('share_no_confirmed_copy', 409)
  owned(task.output)
  return { fileName: 'sanitized' + task.outputExtension, bytes: readFileSync(task.output) }
}

async function collectDocument(ctx, id, options = {}) {
  const task = getTask(ctx, id)
  if (task.visual && !task.cancelled && options?.confirm === true) await confirmVisual(ctx, task, options)
  const value = snapshot(task)
  if (!value.deliveryAvailable) return task.visual && !task.cancelled && !task.visualFailed ? { ...value, confirmRequired: task.visualConfirmed !== true } : value
  owned(task.output)
  task.download ||= await localView(task, task.output, 'sanitized' + task.outputExtension)
  let preview = {}
  if (task.textReview) {
    let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(task.output)) } catch { fail('privacy_document_output_invalid', 503) }
    preview = text.length <= MAX_CHARS ? { sanitizedText: text, textPreviewAvailable: true } : { textPreviewAvailable: false }
  }
  return { ...value, ...preview, fileName: 'sanitized' + task.outputExtension, downloadUrl: task.download.url }
}

async function restoreDocument(ctx, id, text) {
  const task = getTask(ctx, id)
  if (task.visual) fail('privacy_document_restore_irreversible', 409)
  if (!snapshot(task).deliveryAvailable) fail('privacy_document_not_signed', 409)
  owned(task.work)
  const slot = id + ':' + randomUUID()
  reserveSlot(ctx, slot, task.submittedBy)
  try { return await writeRestoreResponse(task, text, { textOf, fail, localView }) } finally { ctx.active.delete(slot) }
}

async function cancelDocument(ctx, id) {
  const task = getTask(ctx, id); task.cancelled = true; ctx.active.delete(task.id)
  await stopTask(task); await closeViews(task)
  if (task.visual) task.sourceBase64 = ''
  return snapshot(task)
}

/** Ephemeral registry of OUR child processes, not an independent job/mapping database. */
export function createDocumentReviews(configuration) {
  const ctx = { configuration, jobs: new Map(), active: new Set(), verifiedNode: undefined, fail, resolveDocRuntime, reserveSlot, snapshot }
  return {
    signedText: id => signedTextOf(ctx, id),
    running: () => [...ctx.active].map(slot => slot.split(':')[0]),
    requireTask(id, actor) { if (getTask(ctx, id).submittedBy !== actor) fail('privacy_document_not_found', 404) },
    state: actor => stateOf(ctx, actor),
    submit: (input, textReview, rulesSnapshot, submittedBy) => submitDocument(ctx, input, textReview, rulesSnapshot, submittedBy),
    start: params => startReview(ctx, params),
    startVisual: params => startVisual(ctx, params),
    confirmVisual: (task, options) => confirmVisual(ctx, task, options),
    async status(id, retryCleanup) {
      const task = getTask(ctx, id)
      if (retryCleanup === true && task.cleanupFailed) { await closeTasks(ctx, id); return { documentId: id, status: 'cleaned', deliveryAvailable: false } }
      return snapshot(task)
    },
    reviewState: id => reviewRequest(ctx, id),
    keep: (id, index) => reviewRequest(ctx, id, { op: 'annotate', index, action: 'keep' }),
    reviewedCopy: (id, actor) => reviewedCopyOf(ctx, id, actor),
    collect: (id, options) => collectDocument(ctx, id, options),
    restore: (id, text) => restoreDocument(ctx, id, text),
    writeResponse: (task, text) => writeRestoreResponse(task, text, { textOf, fail, localView }),
    cancel: id => cancelDocument(ctx, id),
    close: id => closeTasks(ctx, id),
  }
}
