/**
 * P12-W84 (A0656): Workspace media generation leaf (image / image edit / video).
 *
 * Reuses the atomic job.json write / active AbortController / restart interrupted /
 * close-cancel-all pattern from workspace/video.js. Does NOT touch the existing video
 * analysis / ASR / original-evidence pipeline.
 *
 * Security & billing rules:
 *   - No silent fallback to another billing provider (missing config / key / dependency /
 *     unsupported edit modality returns a named error immediately).
 *   - Outbound hosts (provider endpoint and any returned download URL) must pass
 *     `authorizeExternal` / `fetchExternal` with `redirect: 'error'` and private-IP blocking.
 *   - Per-job secrets are passed exclusively via worker stdin (never written to job.json,
 *     logs, or host process.env).
 *   - Download failures stay `status: 'remote_url_only'` (never pretend local success).
 *   - Restarted/interrupted jobs that already submitted a remote `remoteJobId` refuse
 *     automatic resubmission unless explicitly confirmed (`confirmResubmit: true`).
 *   - All local outputs carry `kind: 'generated'` and `isEvidenceOriginal: false`.
 */
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { isIP } from 'node:net'
import { officeRuntime } from './intake-document.js'

export const MEDIA_GENERATION_PREFIX = '/api/juscite-workspace/media-generation/'
const DEFAULT_WORKER_PATH = fileURLToPath(new URL('./media-generation/worker.py', import.meta.url))
const ID_PATTERN = /^[a-f0-9]{12}$/
const ACTIVE_STATES = new Set(['pending', 'running', 'cancelling'])
const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 180_000

const PROVIDER_HOSTS = Object.freeze({
  openai: 'api.openai.com',
  'openai-codex': 'chatgpt.com',
  fal: 'fal.run',
  deepinfra: 'api.deepinfra.com',
  krea: 'api.krea.ai',
  'meta-ai': 'api.meta.ai',
  openrouter: 'openrouter.ai',
  xai: 'api.x.ai',
})

const MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
})

const EXT_BY_MIME = Object.freeze({
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
})

const nowIso = () => new Date().toISOString()
const jsonText = (value) => JSON.stringify(value, (_k, v) => (v instanceof Map ? Object.fromEntries(v) : v), 2)

class MediaGenError extends Error {
  constructor(code, message, status = 400) {
    super(message || code)
    this.code = code
    this.status = status
  }
}

const fail = (code, message, status = 400) => {
  throw new MediaGenError(code, message, status)
}

function isPrivateOrBlockedHost(hostname, allowLoopback = false) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (!host) return true
  if (host === 'metadata.google.internal' || host === 'metadata') return true
  if (host === 'localhost') return !allowLoopback
  const family = isIP(host)
  if (family === 4) {
    const parts = host.split('.').map(Number)
    if (parts[0] === 127) return !allowLoopback
    if (parts[0] === 10) return true
    if (parts[0] === 0) return true
    if (parts[0] === 169 && parts[1] === 254) return true
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
    if (parts[0] === 192 && parts[1] === 168) return true
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true
  } else if (family === 6) {
    if (host === '::1') return !allowLoopback
    if (host === '::' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return true
  }
  return false
}

function sha256File(filePath) {
  const hash = createHash('sha256')
  hash.update(readFileSync(filePath))
  return hash.digest('hex')
}

function listUpstreamProviders() {
  const base = fileURLToPath(new URL('./media-generation/upstream/plugins', import.meta.url))
  const readKind = (folder) => {
    const dir = join(base, folder)
    if (!existsSync(dir)) return []
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_') && existsSync(join(dir, entry.name, '__init__.py')))
      .map((entry) => entry.name)
      .sort()
  }
  return {
    image: readKind('image_gen'),
    video: readKind('video_gen'),
  }
}

function cleanWorkerEnv() {
  const out = { PYTHONUTF8: '1' }
  for (const key of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL']) {
    if (typeof process.env[key] === 'string') out[key] = process.env[key]
  }
  return out
}

function isInsideDir(parentDir, targetPath) {
  const rel = relative(resolve(parentDir), resolve(targetPath))
  return Boolean(rel) && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

export function createMediaGenerationService({
  dataDir,
  authorizeExternal,
  fetchExternal,
  workerCommand,
  workerPath = DEFAULT_WORKER_PATH,
  resolveKeys,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  allowLoopbackDownload = false,
} = {}) {
  if (!isAbsolute(dataDir || '')) fail('media_storage_unavailable', '媒体生成存储目录尚未配置', 503)
  const root = join(dataDir, 'media-generation')
  const jobsDir = join(root, 'jobs')
  mkdirSync(jobsDir, { recursive: true })
  const active = new Map()
  let closed = false

  const directory = (id) => {
    if (!ID_PATTERN.test(id || '')) fail('media_job_id_invalid', '生成任务编号无效', 400)
    return join(jobsDir, id)
  }

  // Atomic job.json write/read copied verbatim in discipline from video.js.
  const write = (task) => {
    const dir = directory(task.id)
    mkdirSync(dir, { recursive: true })
    const path = join(dir, 'job.json')
    writeFileSync(path + '.tmp', jsonText(task), { mode: 0o600 })
    renameSync(path + '.tmp', path)
  }

  const read = (id) => {
    const path = join(directory(id), 'job.json')
    if (!existsSync(path)) fail('media_job_not_found', '找不到生成任务', 404)
    return JSON.parse(readFileSync(path, 'utf8'))
  }

  const dto = (task) => ({
    id: task.id,
    kind: task.kind,
    modality: task.modality || (task.referenceImageFids?.length ? 'image' : 'text'),
    provider: task.provider,
    model: task.model || '',
    prompt: task.prompt,
    referenceImageFids: task.referenceImageFids || [],
    params: task.params || {},
    status: task.status,
    badge: '生成素材',
    isEvidenceOriginal: false,
    progress: task.progress || null,
    remoteJobId: task.remoteJobId || null,
    remoteUrl: task.remoteUrl || null,
    paidRemoteSubmitted: task.paidRemoteSubmitted === true,
    billingNote: task.billingNote || '',
    retryable: task.status === 'interrupted' ? !task.paidRemoteSubmitted : ['failed', 'cancelled'].includes(task.status),
    error: task.error || null,
    message: task.message || '',
    artifacts: Object.entries(task.artifacts || {}).map(([key, info]) => ({
      key,
      fid: info.fid,
      kind: 'generated',
      isEvidenceOriginal: false,
      fileName: info.fileName,
      mimeType: info.mimeType,
      bytes: info.bytes,
      sha256: info.sha256,
      href: `/v1/dsh/plugin-api${MEDIA_GENERATION_PREFIX}artifact?id=${task.id}&key=${key}`,
      provenance: {
        provider: task.provider,
        model: task.model || '',
        prompt: task.prompt,
        referenceImageFids: task.referenceImageFids || [],
        remoteJobId: task.remoteJobId || null,
      },
    })),
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    attempts: task.attempts || [],
  })

  // Startup recovery: mark in-flight jobs interrupted; never auto-resubmit paid remote jobs.
  for (const entry of readdirSync(jobsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !ID_PATTERN.test(entry.name)) continue
    try {
      const task = read(entry.name)
      if (ACTIVE_STATES.has(task.status)) {
        task.status = 'interrupted'
        task.paidRemoteSubmitted = Boolean(task.remoteJobId) || task.paidRemoteSubmitted === true
        task.billingNote = task.paidRemoteSubmitted
          ? `上次进程中断时远端任务 ${task.remoteJobId || '(已投递)'} 可能已计费；重试不会自动重复提交，请核对后再显式新建`
          : '上次进程已中断；未提交远端付费任务，可安全重试'
        task.message = task.billingNote
        task.updatedAt = nowIso()
        const attempt = task.attempts?.at(-1)
        if (attempt && attempt.status === 'running') {
          attempt.status = 'interrupted'
          attempt.finishedAt = task.updatedAt
        }
        write(task)
      }
    } catch {
      // Skip corrupt entries without blocking service boot.
    }
  }

  function assertOutboundAllowed(hostOrUrl, action = 'media_generate') {
    if (!authorizeExternal) return
    let host = String(hostOrUrl || '').trim()
    try {
      if (host.includes('://')) host = new URL(host).hostname
    } catch {
      fail('media_outbound_invalid', '出站目标无效', 400)
    }
    if (!host) fail('media_outbound_invalid', '出站目标主机缺失', 400)
    authorizeExternal({ provider: host, action })
  }

  async function downloadRemoteArtifact(task, downloadUrl, signal) {
    let parsed
    try {
      parsed = new URL(downloadUrl)
    } catch {
      throw new MediaGenError('media_download_url_invalid', '下载 URL 格式无效', 400)
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new MediaGenError('media_download_scheme_blocked', `拒绝下载协议: ${parsed.protocol}`, 403)
    }
    if (isPrivateOrBlockedHost(parsed.hostname, allowLoopbackDownload)) {
      throw new MediaGenError('media_download_private_blocked', '拒绝下载内网/本地/元数据地址', 403)
    }
    assertOutboundAllowed(parsed.hostname, 'media_download')
    const fetcher = fetchExternal || fetch
    const resp = await fetcher(parsed.href, {
      method: 'GET',
      redirect: 'error',
      signal,
    })
    if (resp.status >= 300 && resp.status < 400) {
      throw new MediaGenError('media_redirect_blocked', `下载重定向被拒绝 (HTTP ${resp.status})`, 403)
    }
    if (!resp.ok) {
      throw new MediaGenError('media_download_failed', `下载失败 (HTTP ${resp.status})`, 502)
    }
    const ctype = (resp.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase()
    const suffixFromUrl = extname(parsed.pathname).toLowerCase()
    const ext = EXT_BY_MIME[ctype] || (MIME_BY_EXT[suffixFromUrl] ? suffixFromUrl : task.kind === 'video' ? '.mp4' : '.png')
    const buf = Buffer.from(await resp.arrayBuffer())
    if (!buf.length) throw new MediaGenError('media_download_empty', '下载内容为空', 502)
    if (buf.length > MAX_DOWNLOAD_BYTES) throw new MediaGenError('media_download_too_large', '下载产物超过 200MB 上限', 413)
    const dir = directory(task.id)
    const fileName = `output${ext}`
    const target = join(dir, fileName)
    writeFileSync(target + '.tmp', buf, { mode: 0o600 })
    renameSync(target + '.tmp', target)
    return {
      fileName,
      path: target,
      bytes: buf.length,
      sha256: sha256File(target),
      mimeType: MIME_BY_EXT[ext] || (task.kind === 'video' ? 'video/mp4' : 'image/png'),
    }
  }

  function registerLocalArtifact(task, filePath) {
    const dir = directory(task.id)
    const resolved = resolve(filePath)
    if (!isInsideDir(dir, resolved)) {
      throw new MediaGenError('media_output_path_invalid', '生成产物路径越界', 400)
    }
    if (!existsSync(resolved) || !lstatSync(resolved).isFile()) {
      throw new MediaGenError('media_output_missing', '生成产物文件缺失', 500)
    }
    const info = statSync(resolved)
    if (!info.size) throw new MediaGenError('media_empty_output', '生成产物为空文件', 500)
    const ext = extname(resolved).toLowerCase()
    const fid = `gen_${task.id}_${randomBytes(3).toString('hex')}`
    const record = {
      fid,
      kind: 'generated',
      isEvidenceOriginal: false,
      fileName: basename(resolved),
      mimeType: MIME_BY_EXT[ext] || (task.kind === 'video' ? 'video/mp4' : 'image/png'),
      bytes: info.size,
      sha256: sha256File(resolved),
    }
    task.artifacts = task.artifacts || {}
    task.artifacts.output = record
    return record
  }

  async function runWorker(task, { keys, providerHost, externalSignal }) {
    const dir = directory(task.id)
    const outDir = join(dir, 'out')
    mkdirSync(outDir, { recursive: true })
    const controller = new AbortController()
    const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort(new Error('media_poll_timeout'))
    }, effectiveTimeout)
    timer.unref?.()
    const onExternalAbort = () => controller.abort(externalSignal?.reason || new Error('media_cancelled'))
    if (externalSignal) {
      if (externalSignal.aborted) onExternalAbort()
      else externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }

    task.status = 'running'
    task.error = null
    task.message = ''
    task.updatedAt = nowIso()
    const attempt = { number: (task.attempts?.length || 0) + 1, startedAt: task.updatedAt, status: 'running' }
    task.attempts = [...(task.attempts || []), attempt]
    write(task)

    const exe = workerCommand || officeRuntime().python || 'python'
    const child = spawn(exe, ['-I', '-B', '-X', 'utf8', workerPath], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: cleanWorkerEnv(),
    })

    const op = { controller, child, promise: null }
    active.set(task.id, op)

    const killChild = () => {
      try {
        if (child.exitCode === null && !child.killed) child.kill()
      } catch {
        // already exited
      }
    }
    const onAbortKill = () => killChild()
    controller.signal.addEventListener('abort', onAbortKill, { once: true })

    let stdoutBuf = ''
    let stderrBuf = ''
    let terminalEvent = null
    let resultError = null

    const handleLine = (line) => {
      if (!line.trim() || controller.signal.aborted) return
      let evt
      try {
        evt = JSON.parse(line)
      } catch {
        return
      }
      if (!evt || typeof evt !== 'object') return
      if (evt.type === 'progress') {
        task.progress = {
          phase: evt.phase || 'running',
          ...(typeof evt.percent === 'number' ? { percent: evt.percent } : {}),
          ...(evt.detail ? { detail: String(evt.detail) } : {}),
        }
        if (typeof evt.remoteJobId === 'string' && evt.remoteJobId.trim()) {
          task.remoteJobId = evt.remoteJobId.trim()
          task.paidRemoteSubmitted = true
          task.billingNote = `已向远端提交任务 ${task.remoteJobId}（可能产生计费）`
        }
        task.updatedAt = nowIso()
        write(task)
      } else if (evt.type === 'result' || evt.type === 'error') {
        terminalEvent = evt
      }
    }

    op.promise = new Promise((resolveRun) => {
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        if (controller.signal.aborted) return
        stdoutBuf += chunk
        const lines = stdoutBuf.split('\n')
        stdoutBuf = lines.pop() || ''
        for (const line of lines) handleLine(line)
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk) => {
        if (stderrBuf.length < 4096) stderrBuf += chunk.slice(0, 4096 - stderrBuf.length)
      })
      child.on('error', (err) => {
        resultError = err
        resolveRun()
      })
      child.once('close', () => {
        if (!controller.signal.aborted && stdoutBuf.trim()) handleLine(stdoutBuf)
        resolveRun()
      })
      const payload = {
        jobId: task.id,
        kind: task.kind,
        provider: task.provider,
        model: task.model || null,
        prompt: task.prompt,
        referenceImages: task.referenceImagePaths || [],
        params: task.params || {},
        keys: keys || {},
        outDir,
        baseUrl: task.baseUrl || null,
        allowLoopback: allowLoopbackDownload,
        maxDownloadBytes: MAX_DOWNLOAD_BYTES,
      }
      child.stdin.on('error', () => {})
      child.stdin.end(JSON.stringify(payload))
    })

    try {
      await op.promise
      // R3: after abort/cancel, never commit any late result artifact.
      if (controller.signal.aborted) {
        if (closed) {
          task.status = 'interrupted'
          task.error = 'media_interrupted'
        } else if (timedOut) {
          task.status = 'failed'
          task.error = 'media_poll_timeout'
          task.message = `生成或轮询超过 ${effectiveTimeout}ms 超时`
        } else {
          task.status = 'cancelled'
          task.error = 'media_cancelled'
          task.message = task.paidRemoteSubmitted
            ? `已停止等待并退出子进程；远端任务 ${task.remoteJobId || '(已提交)'} 可能仍在处理并产生计费`
            : '任务已取消，子进程已退出'
        }
        if (task.paidRemoteSubmitted && !task.billingNote) {
          task.billingNote = `远端任务 ${task.remoteJobId || '(已提交)'} 可能已计费；重试不会自动重复提交`
        }
      } else if (resultError) {
        task.status = 'failed'
        task.error = 'media_worker_unavailable'
        task.message = String(resultError.message || resultError)
      } else if (!terminalEvent) {
        task.status = 'failed'
        task.error = 'media_worker_exited'
        task.message = stderrBuf.trim() || '生成工作进程未返回结果'
      } else if (terminalEvent.type === 'error') {
        task.status = 'failed'
        task.error = String(terminalEvent.error || 'media_provider_error')
        task.message = String(terminalEvent.message || task.error)
        if (terminalEvent.model) task.model = String(terminalEvent.model)
      } else if (terminalEvent.type === 'result') {
        if (terminalEvent.remoteJobId) {
          task.remoteJobId = String(terminalEvent.remoteJobId)
          task.paidRemoteSubmitted = true
        }
        if (terminalEvent.model) task.model = String(terminalEvent.model)
        if (terminalEvent.modality) task.modality = String(terminalEvent.modality)
        if (terminalEvent.status === 'remote_url_only') {
          task.status = 'remote_url_only'
          task.remoteUrl = String(terminalEvent.remoteUrl || terminalEvent.downloadUrl || '')
          task.error = String(terminalEvent.downloadError || 'media_download_failed')
          task.message = '远端生成已完成但本地下载失败，仅保留远端 URL（不标记为本地可预览成品）'
        } else if (terminalEvent.status === 'remote_url_pending' && terminalEvent.downloadUrl) {
          try {
            const downloaded = await downloadRemoteArtifact(task, String(terminalEvent.downloadUrl), controller.signal)
            if (controller.signal.aborted) {
              task.status = 'cancelled'
              task.error = 'media_cancelled'
            } else {
              const fid = `gen_${task.id}_${randomBytes(3).toString('hex')}`
              task.artifacts = {
                output: {
                  fid,
                  kind: 'generated',
                  isEvidenceOriginal: false,
                  fileName: downloaded.fileName,
                  mimeType: downloaded.mimeType,
                  bytes: downloaded.bytes,
                  sha256: downloaded.sha256,
                },
              }
              task.status = 'completed'
              task.message = '生成素材已保存（非证据原件）'
            }
          } catch (dlErr) {
            task.status = 'remote_url_only'
            task.remoteUrl = String(terminalEvent.downloadUrl)
            task.error = dlErr?.code || 'media_download_failed'
            task.message = String(dlErr?.message || '远端 URL 下载失败，仅保留 URL')
          }
        } else if (terminalEvent.status === 'completed' && terminalEvent.localPath) {
          try {
            registerLocalArtifact(task, String(terminalEvent.localPath))
            task.status = 'completed'
            task.message = '生成素材已保存（非证据原件）'
          } catch (artErr) {
            task.status = 'failed'
            task.error = artErr?.code || 'media_output_invalid'
            task.message = String(artErr?.message || artErr)
          }
        } else {
          task.status = 'failed'
          task.error = 'media_empty_output'
          task.message = '未返回可用产物'
        }
      }
      if (providerHost) task.providerHost = providerHost
    } finally {
      clearTimeout(timer)
      controller.signal.removeEventListener('abort', onAbortKill)
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort)
      task.updatedAt = nowIso()
      attempt.finishedAt = task.updatedAt
      attempt.status = task.status
      attempt.error = task.error || undefined
      write(task)
      active.delete(task.id)
    }
  }

  const service = {
    providers: listUpstreamProviders,
    list: () => ({
      jobs: readdirSync(jobsDir)
        .filter((id) => ID_PATTERN.test(id))
        .map((id) => dto(read(id)))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    }),
    status: (id) => ({ job: dto(read(id)) }),
    async start(input, options = {}) {
      if (closed) fail('media_service_closed', '媒体生成服务已关闭', 503)
      const kind = input?.kind
      if (kind !== 'image' && kind !== 'video') fail('media_kind_invalid', 'kind 必须是 image 或 video', 400)
      const provider = typeof input?.provider === 'string' ? input.provider.trim() : ''
      if (!provider) fail('media_provider_required', '必须显式指定 provider（不自动 fallback 到其他计费服务）', 400)
      const prompt = typeof input?.prompt === 'string' ? input.prompt.trim() : ''
      if (!prompt) fail('media_prompt_required', 'prompt 不能为空', 400)
      const model = typeof input?.model === 'string' && input.model.trim() ? input.model.trim() : ''
      const referenceImageFids = Array.isArray(input?.referenceImageFids)
        ? input.referenceImageFids.filter((v) => typeof v === 'string' && v.trim())
        : []
      const referenceImagePaths = Array.isArray(input?.referenceImages)
        ? input.referenceImages.filter((v) => typeof v === 'string' && v.trim())
        : []
      const params = input?.params && typeof input.params === 'object' && !Array.isArray(input.params) ? input.params : {}
      const baseUrl = typeof input?.baseUrl === 'string' && input.baseUrl.trim() ? input.baseUrl.trim() : undefined
      let providerHost = PROVIDER_HOSTS[provider] || ''
      if (baseUrl) {
        try {
          providerHost = new URL(baseUrl).hostname
        } catch {
          fail('media_base_url_invalid', 'baseUrl 格式无效', 400)
        }
      }
      if (providerHost) assertOutboundAllowed(providerHost, 'media_generate')

      const keys = input?.keys && typeof input.keys === 'object' && !Array.isArray(input.keys)
        ? input.keys
        : resolveKeys
          ? await resolveKeys(provider)
          : {}

      const id = randomBytes(6).toString('hex')
      const stamp = nowIso()
      const task = {
        id,
        kind,
        modality: referenceImageFids.length || referenceImagePaths.length ? 'image' : 'text',
        provider,
        providerHost,
        baseUrl: baseUrl || null,
        model,
        prompt,
        referenceImageFids,
        referenceImagePaths,
        params,
        status: 'pending',
        progress: { phase: 'queued' },
        artifacts: {},
        remoteJobId: null,
        remoteUrl: null,
        paidRemoteSubmitted: false,
        billingNote: '',
        error: null,
        message: '',
        attempts: [],
        createdAt: stamp,
        updatedAt: stamp,
      }
      mkdirSync(directory(id), { recursive: true })
      write(task)
      const promise = runWorker(task, { keys, providerHost, externalSignal: options.signal })
      if (options.wait === false) {
        return { job: dto(task) }
      }
      await promise
      return { job: dto(read(id)) }
    },
    async cancel(id) {
      const op = active.get(id)
      if (op) {
        const task = read(id)
        if (task.paidRemoteSubmitted) {
          task.billingNote = `已取消等待；远端任务 ${task.remoteJobId || '(已提交)'} 可能仍在处理并产生计费`
          write(task)
        }
        op.controller.abort(new Error('media_cancelled'))
        try {
          if (op.child.exitCode === null && !op.child.killed) op.child.kill()
        } catch {
          // ignore
        }
        await op.promise
      }
      return { job: dto(read(id)) }
    },
    async retry(id, options = {}) {
      if (closed) fail('media_service_closed', '媒体生成服务已关闭', 503)
      if (active.has(id)) fail('media_job_busy', '该任务仍在执行中', 409)
      const task = read(id)
      if (task.paidRemoteSubmitted && options.confirmResubmit !== true) {
        fail('media_paid_job_already_submitted', '该任务已向远端提交付费 jobId；为防重复计费，请先核对远端状态并显式确认 confirmResubmit', 409)
      }
      if (task.providerHost) assertOutboundAllowed(task.providerHost, 'media_generate')
      const keys = options.keys || (resolveKeys ? await resolveKeys(task.provider) : {})
      await runWorker(task, { keys, providerHost: task.providerHost, externalSignal: options.signal })
      return { job: dto(read(id)) }
    },
    artifact(id, key = 'output') {
      const task = read(id)
      const info = task.artifacts?.[key]
      if (!info) fail('media_artifact_not_found', '该生成产物不存在', 404)
      const path = join(directory(id), 'out', info.fileName)
      const fallbackPath = join(directory(id), info.fileName)
      const resolved = existsSync(path) ? path : fallbackPath
      if (!existsSync(resolved) || !isInsideDir(directory(id), resolved)) {
        fail('media_artifact_not_found', '生成产物文件已缺失', 404)
      }
      return {
        path: resolved,
        fileName: info.fileName,
        type: info.mimeType,
        size: statSync(resolved).size,
        kind: 'generated',
        isEvidenceOriginal: false,
      }
    },
    async close() {
      closed = true
      for (const op of active.values()) {
        op.controller.abort(new Error('media_interrupted'))
        try {
          if (op.child.exitCode === null && !op.child.killed) op.child.kill()
        } catch {
          // ignore
        }
      }
      await Promise.all([...active.values()].map((op) => op.promise))
    },
  }
  return service
}

export function registerMediaGeneration(ctx, options = {}) {
  const service = createMediaGenerationService(options)
  const routes = [
    ['providers', ['GET', 'HEAD'], () => service.providers()],
    ['jobs', ['GET', 'HEAD'], () => service.list()],
    ['status', ['GET', 'HEAD'], (req) => service.status(new URL(req.url).searchParams.get('id'))],
    ['start', ['POST'], async (req) => service.start(await req.json(), { signal: req.signal })],
    ['cancel', ['POST'], async (req) => service.cancel((await req.json()).id)],
    ['retry', ['POST'], async (req) => {
      const body = await req.json()
      return service.retry(body.id, { confirmResubmit: body.confirmResubmit === true, signal: req.signal })
    }],
  ]
  for (const [path, methods, handler] of routes) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: MEDIA_GENERATION_PREFIX + path,
      methods,
      requestBody: 'buffered',
      async fetch(request) {
        try {
          if (request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin) {
            fail('media_origin_rejected', '请求来源无效', 403)
          }
          const result = await handler(request)
          return Response.json({ ok: true, ...result }, { status: 200, headers: { 'cache-control': 'no-store' } })
        } catch (error) {
          return Response.json(
            { ok: false, error: error.code || 'media_operation_failed', message: error.message },
            { status: error.status || 400 },
          )
        }
      },
    }))
  }
  ctx.effect(() => ctx.connection.fetch.register({
    path: MEDIA_GENERATION_PREFIX + 'artifact',
    methods: ['GET', 'HEAD'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const url = new URL(request.url)
        const file = service.artifact(url.searchParams.get('id'), url.searchParams.get('key') || 'output')
        return new Response(request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(file.path)), {
          headers: {
            'content-type': file.type,
            'content-length': String(file.size),
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            'x-juscite-media-kind': 'generated',
            'content-disposition': `inline; filename="${file.fileName}"`,
          },
        })
      } catch (error) {
        return Response.json(
          { ok: false, error: error.code || 'media_artifact_failed', message: error.message },
          { status: error.status || 400 },
        )
      }
    },
  }))
  if (options.defineTool) {
    ctx.tools.register(options.defineTool({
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
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args, exec) {
        return service.start(args, { signal: exec?.signal })
      },
      presentCall: () => ({ card: 'generic', title: '生成素材（图/视频）', kind: 'other' }),
    }))
    ctx.tools.register(options.defineTool({
      name: 'media_status',
      description: '查询或列出生成素材任务状态（仅生成素材，不覆盖原视频分析/证据原件）。',
      policy: 'auto',
      parameters: {
        id: { type: 'string', description: '可选任务 id；省略则列出全部' },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args) {
        return args?.id ? service.status(args.id) : service.list()
      },
      presentCall: () => ({ card: 'generic', title: '生成素材状态', kind: 'read' }),
    }))
  }
  ctx.effect(() => () => service.close())
  return service
}
