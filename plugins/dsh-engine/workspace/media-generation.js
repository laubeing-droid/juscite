/**
 * P12-W84 (A0656): Workspace media generation leaf (image / image edit / video).
 *
 * Security & billing rules:
 *   - No silent fallback to another billing provider.
 *   - Outbound hosts must pass `authorizeExternal` / `fetchExternal` with `redirect: 'error'` and private-IP blocking.
 *   - Per-job secrets are passed exclusively via worker stdin (never written to job.json, logs, or host process.env).
 *   - Download failures stay `status: 'remote_url_only'`.
 *   - Restarted/interrupted jobs with remoteJobId refuse automatic resubmission unless `confirmResubmit: true`.
 *   - All local outputs carry `kind: 'generated'` and `isEvidenceOriginal: false`.
 */
import { randomBytes } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { nowIso } from './lib/shared.js'
import {
  DEFAULT_MEDIA_TIMEOUT_MS,
  MEDIA_GENERATION_PREFIX,
  PROVIDER_HOSTS,
  isInsideDir,
  listUpstreamProviders,
  mediaFail as fail,
  runMediaWorker,
} from './infra/media/worker-runner.js'

export { MEDIA_GENERATION_PREFIX }
const DEFAULT_WORKER_PATH = fileURLToPath(new URL('./media-generation/worker.py', import.meta.url))
const ID_PATTERN = /^[a-f0-9]{12}$/
const ACTIVE_STATES = new Set(['pending', 'running', 'cancelling'])
const jsonText = (value) => JSON.stringify(value, (_k, v) => (v instanceof Map ? Object.fromEntries(v) : v), 2)

function taskDto(task) {
  return {
    id: task.id, kind: task.kind, modality: task.modality || (task.referenceImageFids?.length ? 'image' : 'text'),
    provider: task.provider, model: task.model || '', prompt: task.prompt,
    referenceImageFids: task.referenceImageFids || [], params: task.params || {}, status: task.status,
    badge: '生成素材', isEvidenceOriginal: false, progress: task.progress || null,
    remoteJobId: task.remoteJobId || null, remoteUrl: task.remoteUrl || null,
    paidRemoteSubmitted: task.paidRemoteSubmitted === true, billingNote: task.billingNote || '',
    retryable: task.status === 'interrupted' ? !task.paidRemoteSubmitted : ['failed', 'cancelled'].includes(task.status),
    error: task.error || null, message: task.message || '',
    artifacts: Object.entries(task.artifacts || {}).map(([key, info]) => ({
      key, fid: info.fid, kind: 'generated', isEvidenceOriginal: false, fileName: info.fileName,
      mimeType: info.mimeType, bytes: info.bytes, sha256: info.sha256,
      href: `/v1/dsh/plugin-api${MEDIA_GENERATION_PREFIX}artifact?id=${task.id}&key=${key}`,
      provenance: {
        provider: task.provider, model: task.model || '', prompt: task.prompt,
        referenceImageFids: task.referenceImageFids || [], remoteJobId: task.remoteJobId || null,
      },
    })),
    createdAt: task.createdAt, updatedAt: task.updatedAt, attempts: task.attempts || [],
  }
}

function recoverInterruptedJobs(jobsDir, read, write) {
  for (const entry of readdirSync(jobsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !ID_PATTERN.test(entry.name)) continue
    try {
      const task = read(entry.name)
      if (!ACTIVE_STATES.has(task.status)) continue
      task.status = 'interrupted'
      task.paidRemoteSubmitted = Boolean(task.remoteJobId) || task.paidRemoteSubmitted === true
      task.billingNote = task.paidRemoteSubmitted
        ? `上次进程中断时远端任务 ${task.remoteJobId || '(已投递)'} 可能已计费；重试不会自动重复提交，请核对后再显式新建`
        : '上次进程已中断；未提交远端付费任务，可安全重试'
      task.message = task.billingNote
      task.updatedAt = nowIso()
      const attempt = task.attempts?.at(-1)
      if (attempt && attempt.status === 'running') { attempt.status = 'interrupted'; attempt.finishedAt = task.updatedAt }
      write(task)
    } catch {}
  }
}

async function startMediaJob(ctx, input, options = {}) {
  if (ctx.isClosed()) fail('media_service_closed', '媒体生成服务已关闭', 503)
  const kind = input?.kind
  if (kind !== 'image' && kind !== 'video') fail('media_kind_invalid', 'kind 必须是 image 或 video', 400)
  const provider = typeof input?.provider === 'string' ? input.provider.trim() : ''
  if (!provider) fail('media_provider_required', '必须显式指定 provider（不自动 fallback 到其他计费服务）', 400)
  const prompt = typeof input?.prompt === 'string' ? input.prompt.trim() : ''
  if (!prompt) fail('media_prompt_required', 'prompt 不能为空', 400)
  const model = typeof input?.model === 'string' && input.model.trim() ? input.model.trim() : ''
  const referenceImageFids = Array.isArray(input?.referenceImageFids) ? input.referenceImageFids.filter((v) => typeof v === 'string' && v.trim()) : []
  const referenceImagePaths = Array.isArray(input?.referenceImages) ? input.referenceImages.filter((v) => typeof v === 'string' && v.trim()) : []
  const params = input?.params && typeof input.params === 'object' && !Array.isArray(input.params) ? input.params : {}
  const baseUrl = typeof input?.baseUrl === 'string' && input.baseUrl.trim() ? input.baseUrl.trim() : undefined
  let providerHost = PROVIDER_HOSTS[provider] || ''
  if (baseUrl) {
    try { providerHost = new URL(baseUrl).hostname } catch { fail('media_base_url_invalid', 'baseUrl 格式无效', 400) }
  }
  if (providerHost) ctx.assertOutboundAllowed(providerHost, 'media_generate')
  const keys = input?.keys && typeof input.keys === 'object' && !Array.isArray(input.keys)
    ? input.keys : (ctx.resolveKeys ? await ctx.resolveKeys(provider) : {})
  const id = randomBytes(6).toString('hex')
  const stamp = nowIso()
  const task = {
    id, kind, modality: referenceImageFids.length || referenceImagePaths.length ? 'image' : 'text',
    provider, providerHost, baseUrl: baseUrl || null, model, prompt, referenceImageFids, referenceImagePaths, params,
    status: 'pending', progress: { phase: 'queued' }, artifacts: {}, remoteJobId: null, remoteUrl: null,
    paidRemoteSubmitted: false, billingNote: '', error: null, message: '', attempts: [], createdAt: stamp, updatedAt: stamp,
  }
  mkdirSync(ctx.directory(id), { recursive: true })
  ctx.write(task)
  const promise = runMediaWorker(ctx, task, { keys, providerHost, externalSignal: options.signal })
  if (options.wait === false) return { job: taskDto(task) }
  await promise
  return { job: taskDto(ctx.read(id)) }
}

async function cancelMediaJob(ctx, id) {
  const op = ctx.active.get(id)
  if (op) {
    const task = ctx.read(id)
    if (task.paidRemoteSubmitted) {
      task.billingNote = `已取消等待；远端任务 ${task.remoteJobId || '(已提交)'} 可能仍在处理并产生计费`
      ctx.write(task)
    }
    op.controller.abort(new Error('media_cancelled'))
    try { if (op.child.exitCode === null && !op.child.killed) op.child.kill() } catch {}
    await op.promise
  }
  return { job: taskDto(ctx.read(id)) }
}

async function retryMediaJob(ctx, id, options = {}) {
  if (ctx.isClosed()) fail('media_service_closed', '媒体生成服务已关闭', 503)
  if (ctx.active.has(id)) fail('media_job_busy', '该任务仍在执行中', 409)
  const task = ctx.read(id)
  if (task.paidRemoteSubmitted && options.confirmResubmit !== true) {
    fail('media_paid_job_already_submitted', '该任务已向远端提交付费 jobId；为防重复计费，请先核对远端状态并显式确认 confirmResubmit', 409)
  }
  if (task.providerHost) ctx.assertOutboundAllowed(task.providerHost, 'media_generate')
  const keys = options.keys || (ctx.resolveKeys ? await ctx.resolveKeys(task.provider) : {})
  await runMediaWorker(ctx, task, { keys, providerHost: task.providerHost, externalSignal: options.signal })
  return { job: taskDto(ctx.read(id)) }
}

function getMediaArtifact(ctx, id, key = 'output') {
  const task = ctx.read(id)
  const info = task.artifacts?.[key]
  if (!info) fail('media_artifact_not_found', '该生成产物不存在', 404)
  const path = join(ctx.directory(id), 'out', info.fileName)
  const resolved = existsSync(path) ? path : join(ctx.directory(id), info.fileName)
  if (!existsSync(resolved) || !isInsideDir(ctx.directory(id), resolved)) fail('media_artifact_not_found', '生成产物文件已缺失', 404)
  return { path: resolved, fileName: info.fileName, type: info.mimeType, size: statSync(resolved).size, kind: 'generated', isEvidenceOriginal: false }
}

export function createMediaGenerationService({
  dataDir, authorizeExternal, fetchExternal, workerCommand,
  workerPath = DEFAULT_WORKER_PATH, resolveKeys, timeoutMs = DEFAULT_MEDIA_TIMEOUT_MS, allowLoopbackDownload = false,
} = {}) {
  if (!isAbsolute(dataDir || '')) fail('media_storage_unavailable', '媒体生成存储目录尚未配置', 503)
  const jobsDir = join(dataDir, 'media-generation', 'jobs')
  mkdirSync(jobsDir, { recursive: true })
  const active = new Map()
  let closed = false
  const directory = (id) => {
    if (!ID_PATTERN.test(id || '')) fail('media_job_id_invalid', '生成任务编号无效', 400)
    return join(jobsDir, id)
  }
  const write = (task) => {
    const dir = directory(task.id)
    mkdirSync(dir, { recursive: true })
    const p = join(dir, 'job.json')
    writeFileSync(p + '.tmp', jsonText(task), { mode: 0o600 })
    renameSync(p + '.tmp', p)
  }
  const read = (id) => {
    const p = join(directory(id), 'job.json')
    if (!existsSync(p)) fail('media_job_not_found', '找不到生成任务', 404)
    return JSON.parse(readFileSync(p, 'utf8'))
  }
  const assertOutboundAllowed = (hostOrUrl, action = 'media_generate') => {
    if (!authorizeExternal) return
    let host = String(hostOrUrl || '').trim()
    try { if (host.includes('://')) host = new URL(host).hostname } catch { fail('media_outbound_invalid', '出站目标无效', 400) }
    if (!host) fail('media_outbound_invalid', '出站目标主机缺失', 400)
    authorizeExternal({ provider: host, action })
  }
  recoverInterruptedJobs(jobsDir, read, write)
  const ctx = {
    directory, write, read, assertOutboundAllowed, active, fetchExternal, workerCommand, workerPath,
    resolveKeys, timeoutMs, allowLoopbackDownload, isClosed: () => closed,
  }
  return {
    providers: listUpstreamProviders,
    list: () => ({ jobs: readdirSync(jobsDir).filter((id) => ID_PATTERN.test(id)).map((id) => taskDto(read(id))).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }),
    status: (id) => ({ job: taskDto(read(id)) }),
    start: (input, options) => startMediaJob(ctx, input, options),
    cancel: (id) => cancelMediaJob(ctx, id),
    retry: (id, options) => retryMediaJob(ctx, id, options),
    artifact: (id, key) => getMediaArtifact(ctx, id, key),
    async close() {
      closed = true
      for (const op of active.values()) {
        op.controller.abort(new Error('media_interrupted'))
        try { if (op.child.exitCode === null && !op.child.killed) op.child.kill() } catch {}
      }
      await Promise.all([...active.values()].map((op) => op.promise))
    },
  }
}

function registerMediaTools(ctx, service, defineTool) {
  ctx.tools.register(defineTool({
    name: 'media_generate',
    description: '使用明确配置的 provider 生成配图或短视频素材（生成素材≠证据原件，绝不自动 fallback 到其他计费服务）。',
    policy: 'on-request',
    parameters: {
      kind: { type: 'string', required: true, description: 'image 或 video' },
      provider: { type: 'string', required: true, description: '显式 provider ID' },
      prompt: { type: 'string', required: true, description: '生成提示词' },
      model: { type: 'string', description: '可选模型 ID' },
      referenceImageFids: { type: 'array', items: { type: 'string' }, description: '可选参考图 fid 列表' },
      params: { type: 'object', additionalProperties: true, description: '可选生成参数' },
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    execute: (args, exec) => service.start(args, { signal: exec?.signal }),
    presentCall: () => ({ card: 'generic', title: '生成素材（图/视频）', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'media_status',
    description: '查询或列出生成素材任务状态（仅生成素材，不覆盖原视频分析/证据原件）。',
    policy: 'auto',
    parameters: { id: { type: 'string', description: '可选任务 id；省略则列出全部' } },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    execute: (args) => (args?.id ? service.status(args.id) : service.list()),
    presentCall: () => ({ card: 'generic', title: '生成素材状态', kind: 'read' }),
  }))
}

export function registerMediaGeneration(ctx, options = {}) {
  const service = createMediaGenerationService(options)
  const routes = [
    ['providers', ['GET', 'HEAD'], () => service.providers()],
    ['jobs', ['GET', 'HEAD'], () => service.list()],
    ['status', ['GET', 'HEAD'], (req) => service.status(new URL(req.url).searchParams.get('id'))],
    ['start', ['POST'], async (req) => service.start(await req.json(), { signal: req.signal })],
    ['cancel', ['POST'], async (req) => service.cancel((await req.json()).id)],
    ['retry', ['POST'], async (req) => { const b = await req.json(); return service.retry(b.id, { confirmResubmit: b.confirmResubmit === true, signal: req.signal }) }],
  ]
  for (const [path, methods, handler] of routes) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: MEDIA_GENERATION_PREFIX + path, methods, requestBody: 'buffered',
      async fetch(request) {
        try {
          if (request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin) fail('media_origin_rejected', '请求来源无效', 403)
          return Response.json({ ok: true, ...(await handler(request)) }, { status: 200, headers: { 'cache-control': 'no-store' } })
        } catch (error) {
          return Response.json({ ok: false, error: error.code || 'media_operation_failed', message: error.message }, { status: error.status || 400 })
        }
      },
    }))
  }
  ctx.effect(() => ctx.connection.fetch.register({
    path: MEDIA_GENERATION_PREFIX + 'artifact', methods: ['GET', 'HEAD'], requestBody: 'buffered',
    async fetch(request) {
      try {
        const url = new URL(request.url)
        const file = service.artifact(url.searchParams.get('id'), url.searchParams.get('key') || 'output')
        return new Response(request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(file.path)), {
          headers: {
            'content-type': file.type, 'content-length': String(file.size), 'cache-control': 'no-store',
            'x-content-type-options': 'nosniff', 'x-juscite-media-kind': 'generated', 'content-disposition': `inline; filename="${file.fileName}"`,
          },
        })
      } catch (error) {
        return Response.json({ ok: false, error: error.code || 'media_artifact_failed', message: error.message }, { status: error.status || 400 })
      }
    },
  }))
  if (options.defineTool) registerMediaTools(ctx, service, options.defineTool)
  ctx.effect(() => () => service.close())
  return service
}
