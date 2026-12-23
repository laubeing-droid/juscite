import { pdfEncryptedState } from './extract.mjs'
/** Local customer face only. M21 owns policy; the independent engine owns jobs/maps/review. */
import { basename, extname, isAbsolute, join, resolve, dirname } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, realpathSync, createReadStream, writeFileSync,readFileSync,copyFileSync,constants } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { privacyEngineReadiness } from './privacy-rules.js'

export const PRIVACY_PREFIX = '/api/juscite-workspace/privacy/'
export const PRIVACY_TEXT_EXTENSIONS = ['.txt', '.md', '.markdown', '.csv', '.json', '.xml', '.html', '.htm']
export const PRIVACY_MAX_FILE_BYTES = 1024 * 1024
const MAX_CHARS = 200000
export const PRIVACY_DOCUMENT_EXTENSIONS = ['.docx', '.doc', '.xlsx', '.xls', '.pdf', '.png', '.jpg', '.jpeg']
const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024
const GATE = '/v1/juscite.airplane.gate/state'
const ENGINE = '/v1/dsh/plugin-api/api/legal-cn-anonymizer/'
const OWNER_PATHS = new Set([GATE, ...['state', 'scrub', 'rehydrate'].map(action => ENGINE + action)])
const JOB = /^job_[A-Za-z0-9_-]{1,80}$/
const PUBLIC_ERRORS = new Set(['text_required', 'text_too_long', 'job_id_invalid', 'job_scope_invalid',
  'job_not_ready', 'job_not_found', 'job_record_corrupt', 'job_record_schema_unsupported', 'delivery_blocked',
  'signed_plan_required', 'signed_mapping_mismatch', 'signed_output_mismatch', 'map_handle_invalid',
  'map_unavailable', 'policy_invalid', 'vault_not_configured', 'service_closed', 'model_unavailable', 'ner_disabled',
  'anonymizer_root_not_configured', 'anonymizer_engine_dist_missing', 'anonymizer_engine_import_failed',
  'anonymizer_engine_contract_invalid', 'anonymizer_review_contract_invalid', 'anonymizer_restore_contract_invalid',
  'anonymizer_operation_failed', 'access_login_required', 'access_step_up_required'])
class PrivacyError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status }
}
const errorOf = (code, status = 400) => new PrivacyError(code, status)
const fail = (code, status) => { throw errorOf(code, status) }
const publicReason = value => PUBLIC_ERRORS.has(value) ? value : 'privacy_engine_unavailable'
const localUrl = value => {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'http:' && url.hostname === '127.0.0.1' && !url.username && !url.password && !url.search && !url.hash
  } catch { return false }
}

/** Credentials remain in this request's closure. No redirects, remote hosts, job records or logging. */
export function privacyRequestOwner(request, extraPaths = []) {
  let base
  try { base = new URL(process.env.JUSCITE_RUNTIME_URL || request.url) }
  catch { fail('privacy_owner_unavailable', 503) }
  if (base.protocol !== 'http:' || base.username || base.password || !['127.0.0.1', '[::1]', 'localhost'].includes(base.hostname)) {
    fail('privacy_owner_unavailable', 503)
  }
  const cookie = request.headers.get('cookie') || ''
  const bearer = process.env.JUSCITE_RUNTIME_TOKEN || ''
  return async (path, body) => {
    if (!OWNER_PATHS.has(path) && !extraPaths.includes(path)) fail('privacy_owner_path_invalid')
    const target = new URL(path, base.origin)
    if (target.origin !== base.origin) fail('privacy_owner_path_invalid')
    let response
    try {
      response = await fetch(target, {
        method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(180000),
        headers: { ...(cookie ? { cookie } : {}), ...(bearer ? { authorization: 'Bearer ' + bearer } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    } catch { fail(path === GATE ? 'privacy_gate_unavailable' : 'privacy_engine_unavailable', 503) }
    let value
    try { value = await response.json() }
    catch { fail('privacy_owner_contract_invalid', 503) }
    if (!response.ok || value?.ok === false) {
      fail(publicReason(value?.error ?? value?.code), [400, 401, 403, 404, 409, 503].includes(response.status) ? response.status : 503)
    }
    return value
  }
}

function textOf(value) {
  if (typeof value !== 'string' || !value.length) fail('text_required')
  if (value.length > MAX_CHARS) fail('text_too_long')
  return value
}

function fileText(input) {
  if (typeof input?.fileName !== 'string' || !PRIVACY_TEXT_EXTENSIONS.includes(extname(input.fileName).toLowerCase())) {
    fail('privacy_file_format_unsupported', 415)
  }
  const encoded = input.contentBase64
  if (typeof encoded !== 'string') fail('privacy_file_base64_invalid')
  if (encoded.length > Math.ceil(PRIVACY_MAX_FILE_BYTES / 3) * 4) fail('privacy_file_too_large', 413)
  if (!encoded.length || encoded.length % 4 || /[^A-Za-z0-9+/=]/.test(encoded)) fail('privacy_file_base64_invalid')
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length > PRIVACY_MAX_FILE_BYTES) fail('privacy_file_too_large', 413)
  if (bytes.toString('base64') !== encoded) fail('privacy_file_base64_invalid')
  let text
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '') }
  catch { fail('privacy_file_encoding_invalid', 415) }
  if (text.includes('\0')) fail('privacy_file_encoding_invalid', 415)
  return textOf(text)
}

/**
 * K0518：把浏览器选区给出的 UTF-16 start/end 换算为全文 UTF-16 offset 范围（纯函数）。
 * - 校验 0 <= start <= end <= text.length；越界/非整数具名 privacy_selection_invalid；
 * - 边界若落在代理对中间则向内对齐到完整码点（不切半个字符）；
 * - spansFound = 选区覆盖的非空换行分段数（供 UI 提示选区覆盖全文几段）；
 * - 不落库、不外发、不做 PII 识别/正则；候选识别仍走现 scrub/review 链。
 */
export function selectionOffsets(text, start, end) {
  if (typeof text !== 'string') fail('privacy_selection_text_invalid')
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end > text.length) fail('privacy_selection_invalid')
  let from = start, to = end
  if (from < to && from > 0 && text.charCodeAt(from) >= 0xDC00 && text.charCodeAt(from) <= 0xDFFF) from += 1
  if (to > from && to < text.length && text.charCodeAt(to - 1) >= 0xD800 && text.charCodeAt(to - 1) <= 0xDBFF) to -= 1
  if (from > to) fail('privacy_selection_invalid')
  const segment = text.slice(from, to)
  const spansFound = segment === '' ? 0 : segment.split(/\r\n|\r|\n/).filter(part => part.trim() !== '').length
  return { start: from, end: to, spansFound }
}

// This adapter runs only the installed product's PUBLIC constructor and CLI.
// Its private-vault owner hardens permissions before any original bytes are written.
// No source, detector, signing function, decision or mapping is imported/copied here.
async function runDocumentWorker(c) {
  if (Number(process.versions.node.split('.')[0]) < 26) throw new Error('privacy_document_node26_required')
  console.log('PRIVACY_DOCUMENT_PHASE=loading-engine')
  const entry = realpathSync(join(c.root, 'packages/engine/dist/cli/lca.js'))
  const { createLocalAnonymizerService } = await import(pathToFileURL(realpathSync(join(c.root, 'packages/engine/dist/index.js'))).href)
  console.log('PRIVACY_DOCUMENT_PHASE=securing-vault')
  const initializer = await createLocalAnonymizerService({ vaultDir: c.vault })
  await initializer.close()
  console.log('PRIVACY_DOCUMENT_PHASE=reading-file')
  const { mkdirSync } = await import('node:fs')
  let work = c.vault
  for (const part of ['gateway', 'juscite-document-review', c.id]) {
    work = join(work, part)
    mkdirSync(work, { recursive: true, mode: 0o700 })
    if (lstatSync(work).isSymbolicLink()) throw new Error('privacy_document_path_invalid')
  }
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  let bytes=Buffer.concat(chunks),rulesFile=c.rulesFile
  if(c.scopedRules){
    const framed=JSON.parse(bytes.toString('utf8'));bytes=Buffer.from(framed.contentBase64,'base64');rulesFile=join(work,'effective-rules.json')
    const document=framed.rules,change={revision:0,add:document.rules,blacklist:{add:document.blacklist},whitelist:{add:document.whitelist},...(document.spreadsheetHeaderSearchRows?{spreadsheetHeaderSearchRows:document.spreadsheetHeaderSearchRows}:{})}
    const child=spawn(process.execPath,[entry,'rules','apply','--rules',rulesFile],{env:process.env,windowsHide:true,stdio:['pipe','ignore','ignore']})
    child.stdin.on('error',error=>{if(error.code!=='EPIPE')child.kill()});child.stdin.end(JSON.stringify(change))
    const code=await new Promise((done,reject)=>{child.once('error',()=>reject(new Error('privacy_rules_snapshot_invalid')));child.once('close',done)})
    if(code!==0)throw new Error('privacy_rules_snapshot_invalid')
  }
  writeFileSync(join(work, 'original' + c.extension), bytes, { flag: 'wx', mode: 0o600 })
  console.log('PRIVACY_DOCUMENT_PHASE=opening-review')
  process.argv = [process.execPath, entry, 'review', '--matter', c.id,
    '--in', join(work, 'original' + c.extension), '--out', join(work, 'sanitized' + c.outputExtension), '--mode', 'alias', '--rules', rulesFile,
    ...(c.strictInPlace === false ? ['--rebuild-text'] : [])]
  await import(pathToFileURL(process.argv[1]).href)
}

/** Ephemeral registry of OUR child processes, not an independent job/mapping database. */
export function createDocumentReviews(configuration) {
  const active=new Set()
  function reserve(id,actor){
    if(active.size>=2)throw Object.assign(errorOf('privacy_processing_busy',429),{running:[...active].filter(slot=>jobs.get(slot.split(':')[0])?.submittedBy===actor)})
    active.add(id)
  }
  const jobs = new Map()
  let verifiedNode
  const runtime = () => {
    const c = configuration
    if (!c || !isAbsolute(c.anonymizerRoot || '') || !isAbsolute(c.vaultDir || '')) fail('privacy_document_not_configured', 503)
    if (!isAbsolute(c.rulesFile || '')) fail('privacy_rules_not_configured', 503)
    const executable = c.nodeExecutable || (Number(process.versions.node.split('.')[0]) >= 26 ? process.execPath : '')
    if (!executable || !isAbsolute(executable) || !existsSync(executable)) fail('privacy_document_node26_required', 503)
    const currentExecutable = resolve(executable) === resolve(process.execPath)
    if (currentExecutable && Number(process.versions.node.split('.')[0]) < 26) fail('privacy_document_node26_required', 503)
    if (!currentExecutable && !/^node(?:\.exe)?$/i.test(basename(executable))) fail('privacy_document_node26_required', 503)
    if (currentExecutable && process.versions.electron && process.env.ELECTRON_RUN_AS_NODE !== '1') fail('privacy_document_node26_required', 503)
    if (!currentExecutable && verifiedNode !== executable) {
      const environment = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP'].filter(key => process.env[key]).map(key => [key, process.env[key]]))
      const version = spawnSync(executable, ['-p', 'process.versions.node'], { env: environment, windowsHide: true, encoding: 'utf8', timeout: 5000 })
      if (version.status !== 0 || Number(version.stdout.trim().split('.')[0]) < 26 || !/^\d+\.\d+\.\d+$/.test(version.stdout.trim())) fail('privacy_document_node26_required', 503)
      verifiedNode = executable
    }
    if (!existsSync(join(c.anonymizerRoot, 'packages/engine/dist/cli/lca.js'))) fail('privacy_document_cli_unavailable', 503)
    return { root: resolve(c.anonymizerRoot), vault: resolve(c.vaultDir), rulesFile: resolve(c.rulesFile), executable, releaseChannel: c.releaseChannel }
  }
  const get = id => { const task = jobs.get(id); if (!task) fail('privacy_document_not_found', 404); return task }
  const owned = path => {
    const normal = value => process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value)
    if (normal(realpathSync.native(path)) !== normal(path) || lstatSync(path).isSymbolicLink()) fail('privacy_document_path_invalid', 503)
  }
  // P10-W08（A1255）：PDF 视觉涂黑依赖内置脱敏引擎公开的 renderVisualPage/rebuildVisualPdf
  // （P10-W62 已 public export）；缺失/导入失败具名 privacy_visual_dependency_unavailable。
  const visualEngine = async root => {
    try {
      const entry = pathToFileURL(realpathSync(join(root, 'packages/engine/dist/index.js'))).href
      const engine = await import(entry)
      if (typeof engine.renderVisualPage !== 'function' || typeof engine.rebuildVisualPdf !== 'function') throw new Error('visual export missing')
      return engine
    } catch { fail('privacy_visual_dependency_unavailable', 503) }
  }
  /** 提交期 visualBoxes 校验：{page,x,y,w,h}（PDF 点、左上原点；与大纲 bounds 同系）。 */
  const validateVisualBoxes = input => {
    if (!Array.isArray(input)) fail('privacy_visual_box_invalid')
    return input.map(row => {
      if (!row || typeof row !== 'object') fail('privacy_visual_box_invalid')
      const page = Number(row.page), x = Number(row.x), y = Number(row.y), w = Number(row.w), h = Number(row.h)
      if (!Number.isSafeInteger(page) || page < 1 || ![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0) fail('privacy_visual_box_invalid')
      return { page, x, y, w, h }
    })
  }
  const snapshot = task => {
    const ready = task.exitCode === 0 && task.outputPinned===true && existsSync(task.output) && !task.cancelled && !task.cleanupFailed
    const visualFailed = task.visual === true && task.visualFailed === true
    const visualPending = task.visual === true && task.visualPreview && task.visualConfirmed !== true && !task.cancelled && !task.cleanupFailed && !visualFailed
    return { documentId: task.id, sourceName: task.sourceName, phase: task.url ? 'reviewing' : task.phase, status: task.cleanupFailed ? 'cleanup_failed' : task.cancelled ? 'cancelled' : ready ? 'done'
      : visualFailed ? 'failed' : visualPending ? 'review_required' : task.exited ? 'failed' : task.url ? 'review_required' : 'preparing', deliveryAvailable: ready,
      ...(!task.exited && task.url ? { reviewUrl: task.url } : {}),
      ...(visualPending ? { visualPreview: task.visualPreview, confirmRequired: true } : {}),
      ...(task.cleanupFailed || (task.exited && !ready && !task.cancelled) ? { error: task.reason || 'privacy_document_not_signed' } : {}),
      ...(task.visual && task.reason ? { error: task.reason } : {}),
      outputExtension: task.outputExtension,
      used_mode: task.strictInPlace === false ? 'rebuilt-text' : 'native-document-writeback',
      outputMode: task.strictInPlace === false ? 'rebuilt-text' : (task.visual ? 'irreversible-visual-burn' : 'native-document-writeback'),
      ...(task.strictInPlace === false ? { rebuiltLabel: '重建产物' } : {}),
      restoration: task.visual ? 'irreversible-visual-burn' : 'text-response-only-via-owner-cli',
      ...(task.ruleLineage?{ruleLineage:task.ruleLineage}:{}),
      ...(ready && task.redactedHint ? { redactedHint: task.redactedHint } : {}),
      manualReviewRequired: true }
  }
  const reviewRequest = async (id, body) => {
    const task=get(id)
    if(task.visual)fail('privacy_visual_review_scope_unavailable',409)
    if(snapshot(task).status!=='review_required')fail('privacy_review_not_editable',409)
    const response=await fetch(new URL(body?'/api/decision':'/api/state',task.url),{
      method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{origin:new URL(task.url).origin,'x-lca-review':'1',...(body?{'content-type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{})})
    if(!response.ok)fail('privacy_review_decision_unavailable',409)
    const value=await response.json()
    if(value.schemaVersion!=='review-state-v0'||value.matterId!==id||typeof value.text!=='string'||!Array.isArray(value.spans)||!Number.isSafeInteger(value.eventCount))fail('privacy_review_contract_invalid',503)
    return value
  }
  const localView = async (task, file, fileName, plainText = false) => {
    owned(file)
    const token = randomUUID(), path = '/' + token + '/'
    let origin = ''
    const server = createServer((request, response) => {
      if (request.method !== 'GET' || request.url !== path || request.headers.host !== origin.slice(7)
        || request.headers.origin && request.headers.origin !== origin || request.headers['sec-fetch-site'] === 'cross-site') {
        response.writeHead(403); response.end(); return
      }
      try { owned(file) } catch { response.writeHead(409); response.end(); return }
      response.writeHead(200, { 'content-type': plainText ? 'text/plain; charset=utf-8' : 'application/octet-stream',
        ...(!plainText ? { 'content-disposition': 'attachment; filename="' + fileName + '"' } : {}),
        'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; frame-ancestors 'none'", 'referrer-policy': 'no-referrer' })
      const stream = createReadStream(file)
      stream.on('error', () => response.destroy())
      response.on('close', () => stream.destroy())
      stream.pipe(response)
    })
    const closed = new Promise(resolve => server.once('close', resolve))
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    origin = 'http://127.0.0.1:' + server.address().port
    const view = { server, closed, url: origin + path }
    task.views.push(view)
    return view
  }
  const closeViews = async task => {
    for (const view of task.views) { view.server.close(); view.server.closeAllConnections(); await view.closed }
    task.views = []
  }
  const stop = async task => {
    for (const restore of task.restores) {
      if (!restore.exited) restore.child.kill('SIGTERM')
      await restore.closed
    }
    if (!task.exited) {
      if (task.url) {
        // Cancelling is permitted; no review/decision/apply/sign request exists here.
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
          try { await Promise.race([task.closed, new Promise(resolve => { timer = setTimeout(resolve, 3000) })]) }
          finally { clearTimeout(timer) }
        }
      }
      // P10-W08：视觉涂黑任务无常驻子进程（child=null），只收尾已确认产物/清理预览。
      if (task.child) {
        if (!task.exited&&process.platform==='win32')await new Promise(done=>{const killer=spawn(join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(task.child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});killer.once('error',done);killer.once('close',done)})
        if (!task.exited) task.child.kill('SIGTERM')
        const timer = setTimeout(() => { if (!task.exited) task.child.kill('SIGKILL') }, 3000)
        try { await task.closed } finally { clearTimeout(timer) }
      } else {
        try { await task.closed } catch { /* 已收尾 */ }
      }
    }
  }
  return {
    signedText(id){
      const task=get(id)
      if(!task.textReview||!snapshot(task).deliveryAvailable)fail('privacy_text_review_required',409)
      owned(task.output)
      return textOf(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(task.output)))
    },
    running:()=>[...active].map(slot=>slot.split(':')[0]),
    requireTask(id,actor) {
      if(get(id).submittedBy!==actor) fail('privacy_document_not_found',404)
    },
    state(actor) {
      const tasks = [...jobs.values()].filter(task=>task.submittedBy===actor).map(snapshot)
      try { runtime(); return { configured: true, readiness: 'unverified_until_submit', supportedExtensions: [...PRIVACY_DOCUMENT_EXTENSIONS], maxFileBytes: MAX_DOCUMENT_BYTES, tasks } }
      catch (error) { return { configured: false, reason: error instanceof PrivacyError ? error.code : 'privacy_document_unavailable', supportedExtensions: [], maxFileBytes: MAX_DOCUMENT_BYTES, tasks } }
    },
    async submit(input, textReview = false, rulesSnapshot, submittedBy) {
      const requestedExtension = typeof input.fileName === 'string' ? extname(input.fileName).toLowerCase() : ''
      if (!(textReview ? PRIVACY_TEXT_EXTENSIONS : PRIVACY_DOCUMENT_EXTENSIONS).includes(requestedExtension)) fail('privacy_document_format_unsupported', 415)
      const extension = textReview ? '.txt' : requestedExtension
      const encoded = input.contentBase64
      if (typeof encoded !== 'string') fail('privacy_file_base64_invalid')
      if (encoded.length > Math.ceil(MAX_DOCUMENT_BYTES / 3) * 4) fail('privacy_file_too_large', 413)
      if (!encoded.length || encoded.length % 4 || /[^A-Za-z0-9+/=]/.test(encoded)) fail('privacy_file_base64_invalid')
      const bytes = Buffer.from(encoded, 'base64')
      if (bytes.length > MAX_DOCUMENT_BYTES) fail('privacy_file_too_large', 413)
      if (bytes.toString('base64') !== encoded) fail('privacy_file_base64_invalid')
      if (textReview) {
        let text
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { fail('privacy_file_encoding_invalid', 415) }
        if (text.includes('\0')) fail('privacy_file_encoding_invalid', 415)
      }
      // P10-W08（A1255）：PDF 视觉涂黑分支——visualBoxes 为空数组走现全链；非空时
      // 每项 {page,x,y,w,h}（PDF 点、左上原点），先过 P10-W01 同点加密/损坏分流（先 W01），
      // 再建仅预览任务；客户端确认（document-collect confirm:true）后才在派生 PDF 烧黑。
      const visualBoxesInput = !textReview && extension === '.pdf' ? input.visualBoxes : undefined
      if (visualBoxesInput !== undefined && !Array.isArray(visualBoxesInput)) fail('privacy_visual_box_invalid')
      const visualBoxes = Array.isArray(visualBoxesInput) && visualBoxesInput.length > 0 ? validateVisualBoxes(visualBoxesInput) : null
      if (visualBoxes) {
        const state = await pdfEncryptedState(bytes)
        if (state !== 'ok') fail('privacy_pdf_' + state)
      }
      const id = 'privacy-' + randomUUID()
      reserve(id,submittedBy)
      try {
        if (visualBoxes) return await this.startVisual({ id, input, bytes, submittedBy, visualBoxes })
        return await this.start({id,input,bytes,extension,textReview,rulesSnapshot,submittedBy})
      } finally {
        if(!jobs.has(id))active.delete(id)
      }
    },
    async start({id,input,bytes,extension,textReview,rulesSnapshot,submittedBy}){
      if (extension === '.pdf') {
        const state = await pdfEncryptedState(bytes)
        if (state !== 'ok') fail('privacy_pdf_' + state)
      }
      const c = runtime()
      const visual = ['.pdf', '.png', '.jpg', '.jpeg'].includes(extension)
      const strictInPlace = input.strictInPlace !== false
      const outputExtension = !strictInPlace ? '.txt' : (['.jpg', '.jpeg'].includes(extension) ? '.png' : extension)
      const work = join(c.vault, 'gateway', 'juscite-document-review', id)
      const task = { id, submittedBy, sourceName: basename(input.fileName.replaceAll('\\', '/')), phase: 'starting', visual, strictInPlace, outputExtension, textReview, work, runtime: c, views: [], restores: new Set(),
        ruleLineage:rulesSnapshot?.lineage,
        output: join(work, 'sanitized' + outputExtension), exited: false, exitCode: null, cancelled: false, url: '', reason: '', pendingLine: '' }
      const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'JUSCITE_PYTHON', 'PYTHONUTF8', 'PYTHONIOENCODING', 'PYTHONDONTWRITEBYTECODE'].filter(k => process.env[k]).map(k => [k, process.env[k]]))
      // Reuse Electron only when this very process already proves its Node mode.
      // Never launch a bare application executable after stripping this mode flag.
      if (process.versions.electron && resolve(c.executable) === resolve(process.execPath)) env.ELECTRON_RUN_AS_NODE = '1'
      env.LCA_VAULT_ROOT = c.vault
      if (c.releaseChannel) env.LCA_RELEASE_CHANNEL = c.releaseChannel
      task.environment = env
      const child = spawn(c.executable, [fileURLToPath(import.meta.url), '--privacy-document-worker',
        JSON.stringify({ root: c.root, vault: c.vault, rulesFile: c.rulesFile, scopedRules:!!rulesSnapshot, id, extension, outputExtension, strictInPlace })], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      task.child = child
      task.closed = new Promise(resolve => {
        child.once('error', () => { task.reason = 'privacy_document_process_unavailable'; active.delete(id) })
        child.once('close', code => {
          task.exitCode=code
          if(code===0&&!task.cancelled&&existsSync(task.output)){
            try{owned(task.output);const pinned=join(task.work,'delivered'+task.outputExtension);copyFileSync(task.output,pinned,constants.COPYFILE_EXCL);task.output=pinned;task.outputPinned=true}
            catch{task.reason='privacy_document_delivery_unavailable'}
          }
          task.exited=true;task.pendingLine='';active.delete(id);resolve()
        })
      })
      child.stdout.on('data', data => {
        task.pendingLine = (task.pendingLine + data.toString('utf8')).slice(-8192)
        for (const match of task.pendingLine.matchAll(/PRIVACY_DOCUMENT_PHASE=(loading-engine|securing-vault|reading-file|opening-review)/g)) task.phase = match[1]
        const match = /(?:^|\n)review panel: (http:\/\/127\.0\.0\.1:\d+(?:\/[^\r\n\s]*)?)(?=\r?\n)/.exec(task.pendingLine)
        if (match && localUrl(match[1])) { task.url = new URL(match[1]).href;active.delete(id) }
      })
      let stderrLine = ''
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', message => {
        const lines = (stderrLine + message).split('\n')
        stderrLine = lines.pop().slice(-8192)
        for (const line of lines) {
          if (!line.startsWith('redacted-hint: ')) continue
          let value
          try { value = JSON.parse(line.slice('redacted-hint: '.length)) } catch { continue }
          if (typeof value.hint !== 'boolean' || typeof value.complete !== 'boolean' || value.limitBytes !== 200000 ||
              !Array.isArray(value.scanned) || !value.scanned.length || value.scanned.length > 8) continue
          const scanned = value.scanned.filter(part => typeof part?.part === 'string' && (part.part === 'text' || /^word\/[^\r\n]+\.xml$/.test(part.part)) &&
            Number.isSafeInteger(part.bytes) && part.bytes >= 0 && part.bytes <= value.limitBytes && typeof part.truncated === 'boolean')
          if (scanned.length === value.scanned.length) task.redactedHint = { hint: value.hint, complete: value.complete, limitBytes: value.limitBytes,
            scanned: scanned.map(({ part, bytes, truncated }) => ({ part, bytes, truncated })) }
        }
        if (extension === '.pdf' && message.includes('读取 PDF 需要 pdfplumber 或 pypdf')) task.reason = 'privacy_pdf_review_dependency_unavailable'
        for (const reason of ['privacy_document_node26_required', 'privacy_rules_snapshot_invalid', 'model_unavailable', 'ner_disabled', 'runtime_dependency_absent', 'vault_security_initialization_failed', 'vault_root_not_exclusive']) {
          if (message.includes(reason)) task.reason = reason
        }
      })
      // EPIPE means the owned child failed before consuming input; close reports it.
      child.stdin.on('error', error => { if (error.code !== 'EPIPE') task.reason = 'privacy_document_input_failed' })
      jobs.set(id, task)
      child.stdin.end(rulesSnapshot?JSON.stringify({contentBase64:bytes.toString('base64'),rules:rulesSnapshot.document}):bytes)
      return snapshot(task)
    },
    // P10-W08（A1255）：视觉涂黑任务创建——只出预览（renderVisualPage scale=2 PNG）并
    // 把 PDF 点坐标框映射为预览像素坐标，等客户端确认；不写库、不产生下载。
    async startVisual({ id, input, bytes, submittedBy, visualBoxes }) {
      const c = runtime()
      const work = join(c.vault, 'gateway', 'juscite-document-review', id)
      const task = { id, submittedBy, sourceName: basename(input.fileName.replaceAll('\\', '/')), phase: 'previewing',
        visual: true, visualBoxes, visualConfirmed: false, visualPreview: null, sourceBase64: bytes.toString('base64'),
        outputExtension: '.pdf', textReview: false, work, runtime: c, views: [], restores: new Set(),
        ruleLineage: undefined, output: join(work, 'sanitized.pdf'), exited: false, exitCode: null, cancelled: false,
        url: '', reason: '', pendingLine: '', closed: Promise.resolve() }
      const engine = await visualEngine(c.root)
      const scale = 2
      const pdfBase64 = task.sourceBase64
      const byPage = new Map()
      for (const box of visualBoxes) {
        if (!byPage.has(box.page)) byPage.set(box.page, [])
        byPage.get(box.page).push(box)
      }
      const pages = []
      for (const pageNumber of [...byPage.keys()].sort((a, b) => a - b)) {
        let rendered
        try { rendered = await engine.renderVisualPage({ pdfBase64, page: pageNumber - 1, scale }) }
        catch { fail('privacy_visual_preview_failed', 503) }
        const width = Number(rendered?.width), height = Number(rendered?.height)
        if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || typeof rendered.pngBase64 !== 'string') {
          fail('privacy_visual_preview_failed', 503)
        }
        const boxes = byPage.get(pageNumber).map(box => {
          const px = { x: box.x * scale, y: box.y * scale, w: box.w * scale, h: box.h * scale }
          if (px.x < 0 || px.y < 0 || px.x + px.w > width || px.y + px.h > height) fail('privacy_visual_box_out_of_range')
          return px
        })
        pages.push({ page: pageNumber, width, height, pngBase64: rendered.pngBase64, boxes })
      }
      task.visualPreview = { scale, coordinateSpace: 'preview_pixels_top_left', sourceUnit: 'pdf_points_top_left', pages }
      task.phase = 'review'
      jobs.set(id, task)
      active.delete(id)
      return snapshot(task)
    },
    // 客户端确认后在派生副本应用：确认框为预览像素坐标（可手工增删）；转换到
    // rebuildVisualPdf 的 PDF 点/左下原点；失败具名且不交付、不返回原件充成功。
    async confirmVisual(task, options = {}) {
      if (task.cancelled) fail('privacy_document_cancelled', 409)
      if (task.visualConfirmed) return snapshot(task)
      if (!task.visual || !task.visualPreview) fail('privacy_visual_preview_unavailable', 409)
      const engine = await visualEngine(task.runtime.root)
      const scale = Number(task.visualPreview.scale) || 2
      const pdfBase64 = task.sourceBase64
      if (typeof pdfBase64 !== 'string' || !pdfBase64) fail('privacy_visual_preview_unavailable', 409)
      const previewPages = new Map(task.visualPreview.pages.map(page => [Number(page.page), page]))
      let boxes
      if (options.visualBoxes !== undefined) {
        if (!Array.isArray(options.visualBoxes)) fail('privacy_visual_box_invalid')
        boxes = options.visualBoxes.map(row => {
          const page = Number(row?.page), x = Number(row?.x), y = Number(row?.y), w = Number(row?.w), h = Number(row?.h)
          if (!Number.isSafeInteger(page) || page < 1 || ![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0) fail('privacy_visual_box_invalid')
          return { page, x, y, w, h }
        })
      } else {
        boxes = []
        for (const page of task.visualPreview.pages) {
          for (const box of page.boxes || []) boxes.push({ page: Number(page.page), x: Number(box.x), y: Number(box.y), w: Number(box.w), h: Number(box.h) })
        }
      }
      if (!boxes.length) fail('privacy_visual_box_invalid')
      const points = []
      for (const box of boxes) {
        let page = previewPages.get(box.page)
        if (!page) {
          let rendered
          try { rendered = await engine.renderVisualPage({ pdfBase64, page: box.page - 1, scale }) }
          catch { fail('privacy_visual_preview_failed', 503) }
          page = { page: box.page, width: Number(rendered.width), height: Number(rendered.height) }
          if (!Number.isSafeInteger(page.width) || !Number.isSafeInteger(page.height) || page.width <= 0 || page.height <= 0) fail('privacy_visual_preview_failed', 503)
          previewPages.set(box.page, page)
        }
        if (box.x + box.w > page.width || box.y + box.h > page.height) fail('privacy_visual_box_out_of_range')
        points.push({ page: box.page - 1, x: box.x / scale, y: page.height / scale - (box.y + box.h) / scale, w: box.w / scale, h: box.h / scale })
      }
      const slot = task.id + ':burn'
      reserve(slot, task.submittedBy)
      try {
        let burned
        try { burned = await engine.rebuildVisualPdf({ pdfBase64, boxes: points, scale }) }
        catch { task.visualFailed = true; task.reason = 'privacy_visual_burn_failed'; fail('privacy_visual_burn_failed', 503) }
        if (typeof burned?.pdfBase64 !== 'string' || burned.pdfBase64.length === 0) {
          task.visualFailed = true; task.reason = 'privacy_visual_burn_failed'; fail('privacy_visual_burn_failed', 503)
        }
        const output = Buffer.from(burned.pdfBase64, 'base64')
        if (output.length < 5 || output.subarray(0, 4).toString('ascii') !== '%PDF') {
          task.visualFailed = true; task.reason = 'privacy_visual_burn_failed'; fail('privacy_visual_burn_failed', 503)
        }
        mkdirSync(task.work, { recursive: true, mode: 0o700 })
        owned(task.work)
        writeFileSync(task.output, output, { mode: 0o600 })
        owned(task.output)
        const pinned = join(task.work, 'delivered.pdf')
        copyFileSync(task.output, pinned, constants.COPYFILE_EXCL)
        task.output = pinned
        task.outputPinned = true
        task.exitCode = 0
        task.exited = true
        task.burnedPages = Number.isSafeInteger(Number(burned.pages)) ? Number(burned.pages) : null
        task.visualConfirmed = true
        task.visualBoxesApplied = boxes
        task.sourceBase64 = ''
        task.phase = 'done'
        return snapshot(task)
      } finally {
        active.delete(slot)
        active.delete(task.id)
      }
    },
    async status(id,retryCleanup) {
      const task=get(id)
      if(retryCleanup===true&&task.cleanupFailed){await this.close(id);return{documentId:id,status:'cleaned',deliveryAvailable:false}}
      return snapshot(task)
    },
    reviewState:id=>reviewRequest(id),
    keep:(id,index)=>reviewRequest(id,{op:'annotate',index,action:'keep'}),
    reviewedCopy(id,actor) {
      const task=get(id)
      if(!actor||task.submittedBy!==actor)fail('privacy_document_not_found',404)
      if(!snapshot(task).deliveryAvailable)fail('share_no_confirmed_copy',409)
      owned(task.output)
      return {fileName:'sanitized'+task.outputExtension,bytes:readFileSync(task.output)}
    },
    async collect(id, options = {}) {
      const task = get(id)
      if (task.visual && !task.cancelled && options?.confirm === true) {
        await this.confirmVisual(task, options)
      }
      const value = snapshot(task)
      if (!value.deliveryAvailable) {
        if (task.visual && !task.cancelled && !task.visualFailed) return { ...value, confirmRequired: task.visualConfirmed !== true }
        return value
      }
      owned(task.output)
      task.download ||= await localView(task, task.output, 'sanitized' + task.outputExtension)
      let preview={}
      if(task.textReview){let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(task.output))}catch{fail('privacy_document_output_invalid',503)}preview=text.length<=MAX_CHARS?{sanitizedText:text,textPreviewAvailable:true}:{textPreviewAvailable:false}}
      return { ...value,...preview,fileName: 'sanitized' + task.outputExtension, downloadUrl: task.download.url }
    },
    async restore(id, text) {
      const task = get(id)
      if (task.visual) fail('privacy_document_restore_irreversible', 409)
      if (!snapshot(task).deliveryAvailable) fail('privacy_document_not_signed', 409)
      owned(task.work)
      const slot=id+':'+randomUUID()
      reserve(slot,task.submittedBy)
      try{return await this.writeResponse(task,text)}
      finally{active.delete(slot)}
    },
    async writeResponse(task,text){
      const round = randomUUID(), input = join(task.work, 'response-' + round + '.txt'), output = join(task.work, 'restored-' + round + '.txt')
      writeFileSync(input, textOf(text), { flag: 'wx', mode: 0o600 })
      const operation = { child: null, closed: null, exited: false, code: null }
      const child = spawn(task.runtime.executable, [realpathSync(join(task.runtime.root, 'packages/engine/dist/cli/lca.js')),
        'restore', '--matter', task.id, '--in', input, '--out', output],
      { env: task.environment, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
      operation.child = child
      let receipt, pending = ''
      child.stderr.on('data', data => {
        pending = (pending + data.toString('utf8')).slice(-8192)
        const lines = pending.split('\n'); pending = lines.pop()
        for (const line of lines) {
          let value; try { value = JSON.parse(line) } catch { continue }
          if (value?.schemaVersion === 'restore-receipt-v0' && Number.isSafeInteger(value.restored) && value.restored >= 0 && Array.isArray(value.leftover)) {
            receipt = { restoredChars: null, restoredTokens: value.restored, leftoverCount: value.leftover.length }
          }
        }
      })
      operation.closed = new Promise(resolve => {
        child.once('error', () => { operation.code = -1 })
        child.once('close', code => { operation.exited = true; operation.code = code; resolve() })
      })
      task.restores.add(operation)
      const timer = setTimeout(() => { if (!operation.exited) child.kill('SIGKILL') }, 180000)
      try { await operation.closed } finally { clearTimeout(timer); task.restores.delete(operation) }
      if (operation.code !== 0 || task.cancelled || !receipt || !existsSync(output)) fail('privacy_document_restore_unavailable', 503)
      const view = await localView(task, output, 'restored.txt', true)
      return { status: receipt.leftoverCount ? 'partial' : 'done', documentId: id, restoreUrl: view.url,
        restoredTokens: receipt.restoredTokens, leftoverCount: receipt.leftoverCount, outputFormat: 'txt',
        ...(receipt.leftoverCount ? { error: 'unrestored_tokens' } : {}) }
    },
    async cancel(id) {
      const task = get(id); task.cancelled = true; active.delete(task.id); await stop(task)
      await closeViews(task)
      if (task.visual) { task.sourceBase64 = '' }
      return snapshot(task)
    },
    async close(id) {
      const ownedJobs = id?[get(id)]:[...jobs.values()]
      const results = await Promise.allSettled(ownedJobs.map(async task => {
          await stop(task)
          await closeViews(task)
          // Only our generated gateway directory; independent matters, maps and approvals remain owned there.
          if (dirname(task.work) !== join(resolve(configuration.vaultDir), 'gateway', 'juscite-document-review')) fail('privacy_document_path_invalid', 503)
          if (existsSync(task.work)) { owned(task.work); await rm(task.work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
      }))
      for (const [index, result] of results.entries()) {
        const task = ownedJobs[index]
        if (result.status === 'fulfilled') { jobs.delete(task.id); active.delete(task.id); task.sourceBase64 = '' }
        else { task.cleanupFailed = true; task.reason = 'privacy_document_cleanup_failed' }
      }
      if (results.some(result => result.status === 'rejected')) fail('privacy_document_cleanup_failed', 503)
    },
  }
}

/** No business state is duplicated here; every request reads the authoritative gate and engine. */
export function createPrivacyService({ requestOwner = privacyRequestOwner, documentReview, team, access } = {}) {
  // Jobs from personal mode cannot be claimed when a team is enabled later.
  async function principal(request) {
    if (!team?.config()) return null
    const session = await access.authorizeRequest(request)
    if (!session.authenticated || !session.principalId || !team.role(session.principalId)) fail('access_login_required',401)
    return session.principalId
  }
  const documents = createDocumentReviews(documentReview)
  let readinessPromise, readinessResult
  const readiness = (refresh = false) => {
    if (readinessPromise) return readinessPromise
    if (!refresh && readinessResult) return Promise.resolve(readinessResult)
    readinessPromise = privacyEngineReadiness(documentReview).then(value => {
      readinessResult = value; return value
    }, error => { readinessResult = undefined; throw error }).finally(() => { readinessPromise = undefined })
    return readinessPromise
  }
  const gateState = async owner => {
    const state = await owner(GATE)
    if (typeof state?.enabled !== 'boolean') fail('privacy_gate_contract_invalid', 503)
    return state
  }
  const state = async (owner, actor) => {
    let gate, engine, gateError, engineError
    try { gate = await gateState(owner) } catch (error) { gateError = error instanceof PrivacyError ? error.code : 'privacy_gate_unavailable' }
    try { engine = await owner(ENGINE + 'state') } catch (error) { engineError = publicReason(error instanceof PrivacyError ? error.code : '') }
    return { enabled: gate?.enabled ?? null, gateAvailable: !!gate,
      ...(gateError ? { gateError } : {}),
      engine: { configured: engine?.configured === true && engine?.engine === 'local',
        deliveryReady: false, deliveryReason: 'current-human-review-and-signature-required',
        readiness: 'unverified_until_submit', ...(engineError || engine?.reason ? { reason: publicReason(engineError || engine.reason) } : {}) },
      manualReviewRequired: true, localRestoreOnly: true,
      supportedExtensions: [...PRIVACY_TEXT_EXTENSIONS], maxFileBytes: PRIVACY_MAX_FILE_BYTES, maxChars: MAX_CHARS,
      outputFormat: 'txt', preservesDocumentLayout: false,
      documents: { ...documents.state(actor), readiness: readinessResult ?? { deliveryPrerequisitesAvailable: false, nerAvailable: null, reason: 'privacy_engine_not_checked', readiness: 'unverified' } },
      scope: ['pi-model-provider', 'runtime-mcp-provider', 'runtime-gated-law-updates', 'runtime-gated-model-probes', 'runtime-gated-support', 'runtime-plugin-fetch', 'desktop-network', 'knowledge-model-provider', 'compliance-model-provider'],
      excludes: ['arbitrary-process-network', 'os-network', 'already-dispatched-requests', 'automatic-human-signature', 'automatic-original-chat-backfill'] }
  }
  const requireOffline = async owner => { if (!(await gateState(owner)).enabled) fail('privacy_mode_required', 409) }
  const scrub = async (owner, input, collecting) => {
    if (collecting) { if (!JOB.test(input.jobId)) fail('job_id_invalid') }
    else textOf(input.text)
    await requireOffline(owner)
    const value = await owner(ENGINE + 'scrub', { ...(collecting ? { jobId: input.jobId } : { text: input.text }),
      ...(input.mappingFormat === 'contract-mapping' ? { mappingFormat: input.mappingFormat } : {}) })
    if (value?.status === 'review_required' && JOB.test(value.jobId) && (!collecting || value.jobId === input.jobId)
      && value.deliveryAvailable === false && localUrl(value.reviewUrl)) {
      return { status: 'review_required', jobId: value.jobId, reviewUrl: value.reviewUrl, deliveryAvailable: false }
    }
    if (collecting && value?.status === 'done' && value.jobId === input.jobId && value.exitCode === 0
      && typeof value.sanitizedText === 'string' && value.mapHandle === input.jobId + '.map.json'
      && value.reportHandle === input.jobId + '.report.md') {
      return { status: 'done', jobId: input.jobId, sanitizedText: value.sanitizedText,
        mapHandle: value.mapHandle, mappingRef: value.mapHandle, reportHandle: value.reportHandle, outputFormat: 'txt', exitCode: 0 }
    }
    fail('privacy_review_contract_invalid', 503)
  }
  return {
    readiness,
    runningReviews:()=>documents.running(),
    async signedText(id,request){documents.requireTask(id,await principal(request));return documents.signedText(id)},
    async submitReview(input,request,{textReview=false,rulesSnapshot}={}){await requireOffline(requestOwner(request));return documents.submit(input,textReview,rulesSnapshot,await principal(request))},
    async reviewState(id,request){await requireOffline(requestOwner(request));documents.requireTask(id,await principal(request));return documents.reviewState(id)},
    async keepReviewSpan(id,index,request){await requireOffline(requestOwner(request));documents.requireTask(id,await principal(request));return documents.keep(id,index)},
    cancelReview:id=>documents.cancel(id),
    reviewedCopy:(id,actor)=>documents.reviewedCopy(id,actor),
    async handle(request) {
      try {
        const origin = request.headers.get('origin')
        if (origin && origin !== new URL(request.url).origin) fail('privacy_origin_rejected', 403)
        const action = new URL(request.url).pathname.split('/').pop()
        if (!['state', 'mode', 'scrub', 'collect', 'file', 'rehydrate', 'review-submit', 'document-submit', 'document-status', 'document-collect', 'document-cancel', 'document-restore'].includes(action)) fail('privacy_route_unavailable', 404)
        if (!(action === 'state' ? ['GET', 'HEAD'] : ['POST']).includes(request.method)) fail('privacy_method_invalid', 405)
        const owner = requestOwner(request)
        let value
        if (action === 'state') value = await state(owner,await principal(request))
        else {
          let input
          try { input = await request.json() } catch { fail('privacy_request_invalid') }
          if (!input || typeof input !== 'object' || Array.isArray(input)) fail('privacy_request_invalid')
          if((action==='review-submit'||action.startsWith('document-'))&&['rulesFile','rulesSnapshot','ruleSnapshot'].some(key=>key in input))fail('privacy_rule_snapshot_external_rejected')
          if (action === 'mode') {
            if (typeof input.enabled !== 'boolean') fail('privacy_enabled_required')
            await owner(GATE, { enabled: input.enabled, reason: 'local-privacy-customer-action' })
            if ((await gateState(owner)).enabled !== input.enabled) fail('privacy_gate_change_unconfirmed', 503)
            value = await state(owner,await principal(request))
          } else if (action === 'review-submit' || action.startsWith('document-')) {
            if (!['document-status', 'document-cancel'].includes(action)) await requireOffline(owner)
            const actor = await principal(request)
            const submitting = action === 'review-submit' || action === 'document-submit'
            if (!submitting) documents.requireTask(input.documentId, actor)
            if (submitting) value = await documents.submit(input, action === 'review-submit', undefined, actor)
            else if (action === 'document-status') value = await documents.status(input.documentId,input.retryCleanup)
            else if (action === 'document-collect') value = await documents.collect(input.documentId, { confirm: input.confirm === true, visualBoxes: input.visualBoxes })
            else if (action === 'document-restore') value = await documents.restore(input.documentId, input.text)
            else value = await documents.cancel(input.documentId)
          } else if (action === 'scrub' || action === 'file') {
            value = await scrub(owner, { text: action === 'file' ? fileText(input) : input.text, mappingFormat: input.mappingFormat }, false)
          } else if (action === 'collect') value = await scrub(owner, input, true)
          else {
            textOf(input.text)
            if (typeof input.mapHandle !== 'string' || !/^job_[A-Za-z0-9_-]{1,80}\.map\.json$/.test(input.mapHandle)) fail('map_handle_invalid')
            await requireOffline(owner)
            const restored = await owner(ENGINE + 'rehydrate', { text: input.text, mapHandle: input.mapHandle, ...(input.mappingFormat === 'contract-mapping' ? { mappingFormat: input.mappingFormat } : {}) })
            if (!((restored?.status === 'done' && restored.exitCode === 0) || (restored?.status === 'partial' && restored.exitCode === 6))
              || !localUrl(restored.restoreUrl) || !Number.isSafeInteger(restored.restoredChars) || restored.restoredChars < 0
              || !Number.isSafeInteger(restored.leftoverCount) || restored.leftoverCount < 0) fail('privacy_restore_contract_invalid', 503)
            value = { status: restored.status, exitCode: restored.exitCode, restoreUrl: restored.restoreUrl,
              restoredChars: restored.restoredChars, leftoverCount: restored.leftoverCount,
              ...(restored.status === 'partial' ? { error: 'unrestored_tokens' } : {}) }
          }
        }
        return Response.json({ ok: true, ...value }, { headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
      } catch (error) {
        return Response.json({ ok: false, error: error instanceof PrivacyError ? error.code : 'privacy_operation_failed',...(error.running?{running:error.running.map(slot=>slot.split(':')[0])}:{}) },
          { status: error instanceof PrivacyError ? error.status : 503, headers: { 'cache-control': 'no-store' } })
      }
    },
    close: () => documents.close(),
  }
}

export function mountPrivacyRoutes(ctx, options) {
  const service = createPrivacyService(options)
  for (const action of ['state', 'mode', 'scrub', 'collect', 'file', 'rehydrate', 'review-submit', 'document-submit', 'document-status', 'document-collect', 'document-cancel', 'document-restore']) ctx.effect(() => ctx.connection.fetch.register({
    path: PRIVACY_PREFIX + action, methods: action === 'state' ? ['GET', 'HEAD'] : ['POST'], requestBody: 'buffered',
    fetch: request => service.handle(request),
  }))
  ctx.effect(() => () => service.close())
  return service
}

// A real file entry keeps --eval/--input-type out of the independent NER workers' execArgv.
if (process.argv[2] === '--privacy-document-worker' && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await runDocumentWorker(JSON.parse(process.argv[3])) }
  catch (error) {
    const code = ['privacy_document_node26_required', 'privacy_document_path_invalid', 'privacy_rules_snapshot_invalid', 'model_unavailable', 'vault_security_initialization_failed', 'vault_root_not_exclusive'].find(code => error.message.includes(code))
    process.stderr.write((code || 'privacy_document_worker_failed') + '\n')
    process.exitCode = 1
  }
}
