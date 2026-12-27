/** #175: existing compliance task directory and worker, now owned by P.
 * Desensitization delegates to the independent signed-review owner. No provider secret or raw worker log is retained.
 */
import { loopback, caseDocuments } from './research.js'
import { completeTurn } from './research/pi-adapter.js'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, readdirSync, createReadStream, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join, resolve, isAbsolute, basename, extname } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { privacyRequestOwner } from './privacy.js'
import { assertInsideOwned, checkSameOrigin, cleanChildEnv, decodeBase64Strict, killChildProcess } from './infra/privacy/helpers.js'
import { assessEventsOp, assessOp, taskSourceOp } from './infra/privacy/compliance-assess.js'

export const COMPLIANCE_PREFIX = '/api/juscite-workspace/compliance/'
const reviewKeys = ['report', 'report_md', 'remediation', 'evidence', 'sdk_pack', 'cross_border_pack', 'privacy_pack', 'code_suggestions']
const idPattern = /^[a-f0-9]{10}$/, maxBytes = 20 * 1024 * 1024
class ComplianceError extends Error { constructor(code, status = 400) { super(code); this.code = code; this.status = status } }
const fail = (code, status) => { throw new ComplianceError(code, status) }
const localBase = request => {
  const url = new URL(process.env.JUSCITE_RUNTIME_URL || request.url)
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password) fail('compliance_owner_unavailable', 503)
  return url.origin
}
const inside = (root, path) => assertInsideOwned(resolve(root), path, fail, 'compliance_path_invalid', 403, false)
const contentType = file => ({ '.json': 'application/json', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }[extname(file)] || 'application/octet-stream')
const resultPath = (task, key) => task.result?.[key] ?? (key === 'report_md' ? task.result?.report_markdown : undefined)

const taskDto = task => ({
  task_id: task.id, id: task.id, document_name: task.document_name, product_type: task.product_type, review_type: task.review_type,
  status: task.owner === 'juscite-workspace-v1' ? task.status : 'historical',
  historicalStatus: task.owner === 'juscite-workspace-v1' ? undefined : task.status,
  legacy: task.owner !== 'juscite-workspace-v1', created_at: task.created_at, completed_at: task.completed_at,
  progress: { step: Number(task.progress?.step) || 0, total_steps: Number(task.progress?.total_steps) || 1, status: task.status, percent: task.status === 'completed' ? 100 : Math.max(0, Math.min(99, Number(task.progress?.percent) || 0)) },
  ...(task.error_code ? { error: task.error_code } : {}),
  downloadable_file_keys: task.owner === 'juscite-workspace-v1' && task.product_type === 'review' && task.status === 'completed' ? reviewKeys.filter(key => typeof resultPath(task, key) === 'string') : [],
  ...(task.product_type === 'desensitize'
    ? { manualReviewRequired: true, deliveryAvailable: false, requiresCurrentReview: task.owner !== 'juscite-workspace-v1' }
    : { reviewScope: 'local-worker-analysis; professional verification required', executionMode: task.execution_mode || 'worker-pipeline', modelApplied: 'UNKNOWN', partial: task.execution_mode === 'local-fallback' }),
})

function envStateOf(compliance) {
  if (!compliance || !isAbsolute(compliance.webRoot || '') || !isAbsolute(compliance.pythonExecutable || '')) return { ok: false, configured: false, error: 'compliance_not_configured', installing: false }
  if (!existsSync(join(compliance.webRoot, 'compliance_worker.py')) || !existsSync(compliance.pythonExecutable)) return { ok: false, configured: false, error: 'compliance_runtime_missing', installing: false }
  return { ok: true, configured: true, readiness: 'checked-on-job-start', installing: false, provisioning: 'explicit-offline-runtime', modelAccess: 'same-runtime-M21-and-session', secretsReturned: false }
}

async function stopWorker(ctx, id) {
  const operation = ctx.active.get(id)
  if (!operation) return
  operation.cancelled = true
  await killChildProcess(operation.child, operation.closed, () => operation.exited)
}

async function runWorker(ctx, task, request) {
  const env = Object.assign(cleanChildEnv(), {
    PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1',
    COMPLIANCEAI_PYTHON: ctx.compliance.pythonExecutable, JUSCITE_RUNTIME_BASE_URL: localBase(request),
    JUSCITE_RUNTIME_TOKEN: process.env.JUSCITE_RUNTIME_TOKEN || '', JUSCITE_RUNTIME_COOKIE: request.headers.get('cookie') || '',
  })
  const payload = { task_id: task.id, document_name: task.document_name, input_path: task.input_path, input_manifest_path: task.input_manifest_path, input_files: task.input_files || [], input_type: task.input_type, review_type: task.review_type, output_format: task.output_format }
  writeFileSync(join(ctx.directory(task.id), 'worker_input.json'), JSON.stringify(payload), { mode: 0o600 })
  task.status = 'running'; ctx.write(task)
  const child = spawn(ctx.compliance.pythonExecutable, ['-I', '-B', '-X', 'utf8', fileURLToPath(new URL('./compliance-worker.py', import.meta.url)), ctx.compliance.webRoot, ctx.directory(task.id)], { cwd: ctx.compliance.webRoot, env, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] })
  const operation = { child, exited: false, cancelled: false, closed: null }
  let processError = false
  operation.closed = new Promise(done => {
    child.once('error', () => { processError = true })
    child.once('close', code => {
      operation.exited = true
      let latest; try { latest = ctx.read(task.id) } catch { ctx.active.delete(task.id); done(); return }
      if (operation.cancelled || ctx.isClosed()) { latest.status = 'cancelled'; latest.error_code = 'compliance_cancelled' }
      else if (processError || code !== 0 || latest.status !== 'completed') { latest.status = 'failed'; latest.error_code = 'compliance_worker_failed' }
      latest.completed_at = new Date().toISOString(); delete latest.error; ctx.write(latest); ctx.active.delete(task.id); done()
    })
  })
  ctx.active.set(task.id, operation)
  const timer = setTimeout(() => { void stopWorker(ctx, task.id) }, 30 * 60 * 1000)
  operation.closed.finally(() => clearTimeout(timer))
}

function recoverInterruptedTasks(ctx) {
  for (const entry of readdirSync(ctx.tasksDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !idPattern.test(entry.name)) continue
    const task = ctx.read(entry.name)
    if (!['pending', 'running'].includes(task.status)) continue
    task.status = task.assessment ? 'interrupted' : 'failed'; task.error_code = 'compliance_interrupted'
    const a = task.assessment
    if (a) {
      a.running = false
      if (a.run?.status === 'running') {
        a.run.status = 'interrupted'
        a.events.push({ runId: a.run.runId, sequence: a.events.length + 1, action: 'interrupted', at: new Date().toISOString() })
        a.run.sequence = a.events.length
      }
    }
    task.completed_at = new Date().toISOString(); ctx.write(task)
  }
}

async function createTaskOp(ctx, input, request) {
  if (ctx.isClosed()) fail('compliance_closed', 503)
  if (!input || !['review', 'desensitize'].includes(input.mode)) fail('compliance_mode_invalid')
  if (input.file?.filePath || input.files?.some(f => f.filePath) || input.outputDir || input.output_dir) fail('compliance_external_path_not_allowed')
  const files = [...(Array.isArray(input.files) ? input.files : []), ...(input.file ? [input.file] : [])]
  if (files.length > 50) fail('compliance_too_many_files')
  if (typeof input.inputText === 'string' && input.inputText.length) {
    if (files.length) fail('compliance_input_ambiguous')
    files.push({ name: 'input.txt', dataBase64: Buffer.from(input.inputText).toString('base64') })
  }
  if (!files.length) fail('compliance_input_required')
  const prepared = files.map((file, index) => ({
    bytes: decodeBase64Strict(file.dataBase64, maxBytes, { errFn: code => fail(code, 400), badCode: 'compliance_file_invalid', largeCode: 'compliance_file_invalid' }),
    name: typeof file.name === 'string' ? basename(file.name.replaceAll('\\', '/')) : 'input-' + index + '.txt',
  }))
  if (input.mode === 'review' && !envStateOf(ctx.compliance).ok) fail(envStateOf(ctx.compliance).error, 503)
  localBase(request)
  const id = randomBytes(5).toString('hex'), dir = ctx.directory(id); mkdirSync(dir)
  const task = { id, owner: 'juscite-workspace-v1', document_name: typeof input.documentName === 'string' ? input.documentName : '本机合规任务', product_type: input.mode, review_type: input.reviewType === 'code' ? 'code' : 'document', status: 'pending', created_at: new Date().toISOString(), progress: { step: 0, total_steps: input.mode === 'review' ? 11 : 1, percent: 0 } }
  try {
    if (input.mode === 'desensitize') {
      task.source_ids = []
      for (const file of prepared) { const value = await ctx.sources.register({ fileName: file.name, contentBase64: file.bytes.toString('base64'), caseId: input.caseId }, request); task.source_ids.push(value.source.id) }
      ctx.write(task)
      const reviews = []
      for (const sourceId of task.source_ids) reviews.push(await ctx.sources.review({ id: sourceId, ...(input.ruleContextId ? { ruleContextId: input.ruleContextId } : {}) }, request))
      task.status = 'review_required'; ctx.write(task)
      return { task_id: id, task: taskDto(task), reviews }
    }
    task.input_files = prepared.map((file, index) => { const p = join(dir, 'input-' + index + extname(file.name)); writeFileSync(p, file.bytes, { mode: 0o600 }); return { name: file.name, path: p, stored_filename: basename(p) } })
    task.input_type = prepared.length > 1 ? 'batch' : typeof input.inputText === 'string' ? 'text' : 'file'; task.input_path = task.input_files[0].path
    if (prepared.length > 1) { task.input_manifest_path = join(dir, 'input_manifest.json'); writeFileSync(task.input_manifest_path, JSON.stringify({ files: task.input_files }), { mode: 0o600 }); task.input_path = task.input_manifest_path }
    if (input.outputFormat !== undefined && !['md', 'docx', 'pdf', 'txt'].includes(input.outputFormat)) fail('compliance_output_format_invalid')
    task.output_format = input.outputFormat; ctx.write(task); await runWorker(ctx, task, request)
    return { task_id: id, task: taskDto(task) }
  } catch (failure) {
    if (!existsSync(join(dir, 'task_state.json'))) await rm(inside(ctx.tasksDir, dir), { recursive: true, force: true })
    else { task.status = 'failed'; task.error_code = failure.code || 'compliance_create_failed'; ctx.write(task) }
    throw failure
  }
}

function taskFileOp(ctx, id, key, input = false) {
  const task = ctx.read(id)
  if (task.owner !== 'juscite-workspace-v1') fail('compliance_legacy_delivery_readonly', 409)
  if (task.product_type !== 'review') fail('compliance_use_signed_collect', 409)
  if (!input && (!reviewKeys.includes(key) || task.status !== 'completed')) fail('compliance_file_unavailable', 404)
  const target = input ? task.input_path : resultPath(task, key)
  if (typeof target !== 'string') fail('compliance_file_unavailable', 404)
  const path = inside(ctx.directory(id), resolve(ctx.directory(id), target))
  if (!existsSync(path)) fail('compliance_file_unavailable', 404)
  return { path, fileName: input ? 'input' + extname(path) : key + extname(path), contentType: contentType(path) }
}

function progressStreamOp(ctx, id) {
  ctx.read(id)
  let timer, unsubscribe
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      let ended = false
      const send = () => {
        if (ended) return
        try {
          const task = taskDto(ctx.read(id))
          controller.enqueue(encoder.encode('data: ' + JSON.stringify({ task_id: task.id, status: task.status, progress: task.progress }) + '\n\n'))
          if (!['pending', 'running'].includes(task.status)) { ended = true; clearInterval(timer); unsubscribe(); controller.close() }
        } catch { ended = true; clearInterval(timer); unsubscribe(); controller.close() }
      }
      const group = ctx.listeners.get(id) || new Set(); ctx.listeners.set(id, group); group.add(send)
      unsubscribe = () => { group.delete(send); if (!group.size) ctx.listeners.delete(id) }
      timer = setInterval(send, 500); send()
    },
    cancel() { clearInterval(timer); unsubscribe?.() },
  })
}

export function createComplianceService({ dataDir, compliance, sources, documents = caseDocuments, turn = completeTurn, requestBusiness = loopback }) {
  if (!isAbsolute(dataDir || '')) fail('compliance_storage_unavailable', 503)
  const tasksDir = join(dataDir, 'data-compliance', 'tasks'), active = new Map(), listeners = new Map(), evaluating = new Map(), background = new Map()
  let closed = false
  mkdirSync(tasksDir, { recursive: true })
  const directory = id => { if (!idPattern.test(id || '')) fail('compliance_task_id_invalid'); return inside(tasksDir, join(tasksDir, id)) }
  const read = id => { const p = join(directory(id), 'task_state.json'); if (!existsSync(p)) fail('compliance_task_not_found', 404); try { return JSON.parse(readFileSync(inside(tasksDir, p), 'utf8')) } catch (f) { if (f instanceof ComplianceError) throw f; fail('compliance_task_corrupt', 409) } }
  const write = task => { const p = join(directory(task.id), 'task_state.json'); writeFileSync(p + '.tmp', JSON.stringify(task), { mode: 0o600 }); renameSync(p + '.tmp', p); for (const notify of listeners.get(task.id) || []) notify() }
  const ctx = { tasksDir, compliance, sources, documents, turn, requestBusiness, active, listeners, evaluating, background, directory, read, write, fail, ComplianceError, isClosed: () => closed }
  recoverInterruptedTasks(ctx)
  const assess = (args, request) => assessOp(ctx, args, request)
  return {
    events: (id, runId, afterSequence, request) => assessEventsOp(ctx, id, runId, afterSequence, request),
    taskSource: (origin, caseId, request) => taskSourceOp(ctx, origin, caseId, request),
    assess, rules: (input, req) => assess({ ...input, kind: 'rules' }, req), questions: (input, req) => assess({ ...input, kind: 'questions' }, req), execute: (input, req) => assess({ ...input, action: 'execute' }, req),
    environment: () => envStateOf(compliance),
    create: (input, request) => createTaskOp(ctx, input, request),
    async task(id, request) {
      const task = read(id)
      if (task.owner === 'juscite-workspace-v1' && task.product_type === 'desensitize') {
        const reviews = []; for (const sourceId of task.source_ids || []) reviews.push(await sources.status({ id: sourceId }, request))
        return { task: taskDto(task), reviews }
      }
      return { task: taskDto(task) }
    },
    list: () => ({ tasks: readdirSync(tasksDir, { withFileTypes: true }).filter(e => e.isDirectory() && idPattern.test(e.name)).map(e => taskDto(read(e.name))).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 500) }),
    async collect(id, request) {
      const task = read(id)
      if (task.owner !== 'juscite-workspace-v1' || task.product_type !== 'desensitize') fail('compliance_current_review_required', 409)
      const deliveries = []; for (const sourceId of task.source_ids || []) deliveries.push(await sources.collect({ id: sourceId }, request))
      const ready = deliveries.length > 0 && deliveries.every(item => item.delivery.deliveryAvailable === true && item.delivery.status === 'done')
      if (ready) { task.status = 'completed'; task.completed_at = new Date().toISOString(); write(task) }
      return { task: { ...taskDto(task), deliveryAvailable: ready }, deliveries }
    },
    async delete(id, request) {
      if (evaluating.has(id)) fail('compliance_busy', 409)
      const task = read(id); await stopWorker(ctx, id)
      if (task.owner === 'juscite-workspace-v1' && task.product_type === 'desensitize') for (const sourceId of task.source_ids || []) await sources.cancel({ id: sourceId }, request)
      await rm(inside(tasksDir, directory(id)), { recursive: true, force: true }); return { deleted: true }
    },
    file: (id, key, input = false) => taskFileOp(ctx, id, key, input),
    progress: id => progressStreamOp(ctx, id),
    async close() { closed = true; for (const c of evaluating.values()) c.abort('disposed'); await Promise.all([...active.keys()].map(id => stopWorker(ctx, id))); await Promise.all([...background.values()].map(r => r.promise)); listeners.clear() },
  }
}

export function mountComplianceRoutes(ctx, options) {
  const service = createComplianceService(options)
  for (const [action, methods, handler] of [
    ['task-source', ['GET', 'HEAD'], async req => { const q = new URL(req.url).searchParams; return { ok: true, source: await service.taskSource(q.get('id') || '', q.get('caseId'), req) } }],
    ['assessment', ['POST'], async req => ({ ok: true, assessment: await service.assess(await req.json(), req) })],
    ['environment', ['GET', 'HEAD'], () => service.environment()],
    ['tasks', ['GET', 'HEAD', 'POST'], async req => ({ ok: true, ...(req.method === 'POST' ? await service.create(await req.json(), req) : service.list()) })],
    ['task', ['GET', 'HEAD'], async req => ({ ok: true, ...await service.task(new URL(req.url).searchParams.get('id'), req) })],
    ['task-state', ['GET', 'HEAD'], async req => ({ ok: true, ...await service.task(new URL(req.url).searchParams.get('id'), req) })],
    ['task-delete', ['POST'], async req => ({ ok: true, ...await service.delete((await req.json()).id, req) })],
    ['collect', ['POST'], async req => ({ ok: true, ...await service.collect((await req.json()).id, req) })],
  ]) ctx.effect(() => ctx.connection.fetch.register({
    path: COMPLIANCE_PREFIX + action, methods, requestBody: 'buffered',
    fetch: async request => {
      try { checkSameOrigin(request, 'compliance_origin_rejected', fail); const value = await handler(request); return Response.json(value, { status: value.ok === false ? 503 : 200, headers: { 'cache-control': 'no-store' } }) }
      catch (failure) { return Response.json({ ok: false, error: failure.code || 'compliance_operation_failed', rules: failure.rules }, { status: failure.status || 400, headers: { 'cache-control': 'no-store' } }) }
    },
  }))
  for (const action of ['file', 'input', 'progress']) ctx.effect(() => ctx.connection.fetch.register({
    path: COMPLIANCE_PREFIX + action, methods: ['GET', 'HEAD'], requestBody: 'buffered',
    fetch: async request => {
      try {
        const url = new URL(request.url), id = url.searchParams.get('id')
        if (action === 'progress' && url.searchParams.has('runId')) return new Response(await service.events(id, url.searchParams.get('runId'), Number(url.searchParams.get('afterSequence') ?? request.headers.get('last-event-id') ?? 0), request), { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
        if (action === 'progress') return new Response(service.progress(id), { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
        const file = service.file(id, url.searchParams.get('key'), action === 'input')
        return new Response(Readable.toWeb(createReadStream(file.path)), { headers: { 'content-type': file.contentType, 'content-disposition': 'attachment; filename="' + file.fileName + '"', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
      } catch (failure) { return Response.json({ ok: false, error: failure.code || 'compliance_operation_failed' }, { status: failure.status || 400 }) }
    },
  }))
  ctx.effect(() => () => service.close()); return service
}

/** Exact former model-facing name; only metadata reaches the model, never an input, map or report body. */
export function registerComplianceTool(ctx, service, { dataDir, defineTool }) {
  const toolTask = task => Object.fromEntries(['task_id', 'id', 'status', 'product_type', 'review_type', 'progress', 'error', 'legacy', 'manualReviewRequired', 'requiresCurrentReview', 'executionMode', 'modelApplied', 'partial', 'downloadable_file_keys'].filter(k => task[k] !== undefined).map(k => [k, task[k]]))
  const toolReviews = items => items?.map(item => ({ sourceId: item.source.id, review: Object.fromEntries(['documentId', 'jobId', 'status', 'phase', 'manualReviewRequired', 'deliveryAvailable', 'reviewUrl', 'ruleLineage', 'error'].filter(k => item.review?.[k] !== undefined).map(k => [k, item.review[k]])) }))
  return ctx.tools.register(defineTool({
    name: 'data_compliance', description: '在本机提交数据合规审查，或打开需人工复核签署的脱敏任务；poll查询真实状态。工具不返回原文、身份映射或审查报告正文。', policy: 'on-request',
    parameters: { action: { type: 'string', required: true, enum: ['review', 'desensitize', 'poll'] }, mode: { type: 'string', enum: ['text', 'file'] }, text: { type: 'string' }, file_path: { type: 'string' }, task_id: { type: 'string' }, document_name: { type: 'string' }, review_type: { type: 'string', enum: ['document', 'code'] } },
    output: { schema: { type: 'object', additionalProperties: true, properties: { task_id: { type: 'string' }, status: { type: 'string' } } }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args, exec) {
      const headers = ctx.connection.requestHeaders?.() || {}, request = new Request(process.env.JUSCITE_RUNTIME_URL || 'http://127.0.0.1', { headers })
      if (args.action === 'poll') { const value = await service.task(args.task_id, request); return { ...toolTask(value.task), ...(value.reviews ? { reviews: toolReviews(value.reviews) } : {}) } }
      if (!['review', 'desensitize'].includes(args.action)) fail('compliance_action_invalid')
      let file, inputText, thread
      if (args.mode === 'file' || args.action === 'desensitize') {
        if (typeof exec?.threadId !== 'string') fail('compliance_thread_workspace_unavailable', 409)
        const threadPath = '/v1/threads/' + encodeURIComponent(exec.threadId); thread = await privacyRequestOwner(request, [threadPath])(threadPath)
        if (thread.id !== exec.threadId) fail('compliance_thread_context_invalid', 403)
      }
      if (args.mode === 'file') {
        if (typeof args.file_path !== 'string' || !args.file_path.trim()) fail('compliance_file_required')
        if (!isAbsolute(thread.workspace || '')) fail('compliance_thread_workspace_unavailable', 409)
        if (exec.workspace && resolve(exec.workspace) !== resolve(thread.workspace)) fail('compliance_workspace_context_mismatch', 403)
        const path = inside(resolve(thread.workspace), resolve(thread.workspace, args.file_path)), stat = statSync(path)
        if (!stat.isFile() || stat.size > maxBytes) fail('compliance_file_invalid')
        file = { name: basename(path), dataBase64: readFileSync(path).toString('base64') }
      } else { if (typeof args.text !== 'string' || !args.text.trim()) fail('compliance_input_required'); inputText = args.text }
      const value = await service.create({ mode: args.action, documentName: args.document_name, reviewType: args.review_type, ...(typeof thread?.caseId === 'string' ? { caseId: thread.caseId } : {}), ...(file ? { file } : { inputText }) }, request)
      return { ...toolTask(value.task), ...(value.reviews ? { reviews: toolReviews(value.reviews) } : {}), message: args.action === 'desensitize' ? '必须由人在本机复核签署后领取；不会自动向模型发送材料。' : '已提交本机审查，可用poll查询；报告仅供本机人工核对。' }
    },
    presentCall: () => ({ card: 'generic', title: '本机数据合规', kind: 'other' }),
  }))
}
