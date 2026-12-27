/**
 * Media generation worker runner, download guard, and artifact helpers
 * (split from media-generation.js).
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { officeRuntime } from '../../intake-document.js'
import { nowIso, sha256Hex } from '../../lib/shared.js'

export const MEDIA_GENERATION_PREFIX = '/api/juscite-workspace/media-generation/'
export const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024
export const DEFAULT_MEDIA_TIMEOUT_MS = 180_000
export const PROVIDER_HOSTS = Object.freeze({
  openai: 'api.openai.com', 'openai-codex': 'chatgpt.com', fal: 'fal.run', deepinfra: 'api.deepinfra.com',
  krea: 'api.krea.ai', 'meta-ai': 'api.meta.ai', openrouter: 'openrouter.ai', xai: 'api.x.ai',
})
const MIME_BY_EXT = Object.freeze({
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
})
const EXT_BY_MIME = Object.freeze({
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/webp': '.webp',
  'image/gif': '.gif', 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov',
})

export class MediaGenError extends Error {
  constructor(code, message, status = 400) {
    super(message || code)
    this.code = code
    this.status = status
  }
}

export const mediaFail = (code, message, status = 400) => { throw new MediaGenError(code, message, status) }
export const isInsideDir = (parentDir, targetPath) => {
  const rel = relative(resolve(parentDir), resolve(targetPath))
  return Boolean(rel) && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

export function isPrivateOrBlockedHost(hostname, allowLoopback = false) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (!host || host === 'metadata.google.internal' || host === 'metadata') return true
  if (host === 'localhost') return !allowLoopback
  const family = isIP(host)
  if (family === 4) {
    const [a, b] = host.split('.').map(Number)
    if (a === 127) return !allowLoopback
    return a === 10 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
  }
  if (family === 6) {
    if (host === '::1') return !allowLoopback
    return host === '::' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')
  }
  return false
}

export function listUpstreamProviders() {
  const base = fileURLToPath(new URL('../../media-generation/upstream/plugins', import.meta.url))
  const readKind = (folder) => {
    const dir = join(base, folder)
    if (!existsSync(dir)) return []
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('_') && existsSync(join(dir, e.name, '__init__.py')))
      .map((e) => e.name)
      .sort()
  }
  return { image: readKind('image_gen'), video: readKind('video_gen') }
}

function cleanWorkerEnv() {
  const out = { PYTHONUTF8: '1' }
  for (const key of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL']) {
    if (typeof process.env[key] === 'string') out[key] = process.env[key]
  }
  return out
}

export async function downloadRemoteArtifact(ctx, task, downloadUrl, signal) {
  let parsed
  try { parsed = new URL(downloadUrl) } catch { throw new MediaGenError('media_download_url_invalid', '下载 URL 格式无效', 400) }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new MediaGenError('media_download_scheme_blocked', `拒绝下载协议: ${parsed.protocol}`, 403)
  }
  if (isPrivateOrBlockedHost(parsed.hostname, ctx.allowLoopbackDownload)) {
    throw new MediaGenError('media_download_private_blocked', '拒绝下载内网/本地/元数据地址', 403)
  }
  ctx.assertOutboundAllowed(parsed.hostname, 'media_download')
  const resp = await (ctx.fetchExternal || fetch)(parsed.href, { method: 'GET', redirect: 'error', signal })
  if (resp.status >= 300 && resp.status < 400) throw new MediaGenError('media_redirect_blocked', `下载重定向被拒绝 (HTTP ${resp.status})`, 403)
  if (!resp.ok) throw new MediaGenError('media_download_failed', `下载失败 (HTTP ${resp.status})`, 502)
  const ctype = (resp.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase()
  const suffixFromUrl = extname(parsed.pathname).toLowerCase()
  const ext = EXT_BY_MIME[ctype] || (MIME_BY_EXT[suffixFromUrl] ? suffixFromUrl : task.kind === 'video' ? '.mp4' : '.png')
  const buf = Buffer.from(await resp.arrayBuffer())
  if (!buf.length) throw new MediaGenError('media_download_empty', '下载内容为空', 502)
  if (buf.length > MAX_DOWNLOAD_BYTES) throw new MediaGenError('media_download_too_large', '下载产物超过 200MB 上限', 413)
  const fileName = `output${ext}`
  const target = join(ctx.directory(task.id), fileName)
  writeFileSync(target + '.tmp', buf, { mode: 0o600 })
  renameSync(target + '.tmp', target)
  return { fileName, path: target, bytes: buf.length, sha256: sha256Hex(buf), mimeType: MIME_BY_EXT[ext] || (task.kind === 'video' ? 'video/mp4' : 'image/png') }
}

export function registerLocalArtifact(ctx, task, filePath) {
  const dir = ctx.directory(task.id)
  const resolved = resolve(filePath)
  if (!isInsideDir(dir, resolved)) throw new MediaGenError('media_output_path_invalid', '生成产物路径越界', 400)
  if (!existsSync(resolved) || !lstatSync(resolved).isFile()) throw new MediaGenError('media_output_missing', '生成产物文件缺失', 500)
  const info = statSync(resolved)
  if (!info.size) throw new MediaGenError('media_empty_output', '生成产物为空文件', 500)
  const ext = extname(resolved).toLowerCase()
  const record = {
    fid: `gen_${task.id}_${randomBytes(3).toString('hex')}`,
    kind: 'generated',
    isEvidenceOriginal: false,
    fileName: basename(resolved),
    mimeType: MIME_BY_EXT[ext] || (task.kind === 'video' ? 'video/mp4' : 'image/png'),
    bytes: info.size,
    sha256: sha256Hex(readFileSync(resolved)),
  }
  task.artifacts = task.artifacts || {}
  task.artifacts.output = record
  return record
}

function handleWorkerLine(ctx, task, controller, state, line) {
  if (!line.trim() || controller.signal.aborted) return
  let evt
  try { evt = JSON.parse(line) } catch { return }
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
    ctx.write(task)
  } else if (evt.type === 'result' || evt.type === 'error') {
    state.terminalEvent = evt
  }
}

async function applyResultEvent(ctx, task, controller, evt) {
  if (evt.remoteJobId) { task.remoteJobId = String(evt.remoteJobId); task.paidRemoteSubmitted = true }
  if (evt.model) task.model = String(evt.model)
  if (evt.modality) task.modality = String(evt.modality)
  if (evt.status === 'remote_url_only') {
    task.status = 'remote_url_only'
    task.remoteUrl = String(evt.remoteUrl || evt.downloadUrl || '')
    task.error = String(evt.downloadError || 'media_download_failed')
    task.message = '远端生成已完成但本地下载失败，仅保留远端 URL（不标记为本地可预览成品）'
  } else if (evt.status === 'remote_url_pending' && evt.downloadUrl) {
    try {
      const dl = await downloadRemoteArtifact(ctx, task, String(evt.downloadUrl), controller.signal)
      if (controller.signal.aborted) { task.status = 'cancelled'; task.error = 'media_cancelled'; return }
      task.artifacts = {
        output: {
          fid: `gen_${task.id}_${randomBytes(3).toString('hex')}`, kind: 'generated', isEvidenceOriginal: false,
          fileName: dl.fileName, mimeType: dl.mimeType, bytes: dl.bytes, sha256: dl.sha256,
        },
      }
      task.status = 'completed'
      task.message = '生成素材已保存（非证据原件）'
    } catch (dlErr) {
      task.status = 'remote_url_only'
      task.remoteUrl = String(evt.downloadUrl)
      task.error = dlErr?.code || 'media_download_failed'
      task.message = String(dlErr?.message || '远端 URL 下载失败，仅保留 URL')
    }
  } else if (evt.status === 'completed' && evt.localPath) {
    try {
      registerLocalArtifact(ctx, task, String(evt.localPath))
      task.status = 'completed'
      task.message = '生成素材已保存（非证据原件）'
    } catch (artErr) {
      task.status = 'failed'
      task.error = artErr?.code || 'media_output_invalid'
      task.message = String(artErr?.message || artErr)
    }
  } else {
    task.status = 'failed'; task.error = 'media_empty_output'; task.message = '未返回可用产物'
  }
}

async function applyWorkerOutcome(ctx, task, controller, outcome, { timedOut, effectiveTimeout, providerHost }) {
  if (controller.signal.aborted) {
    if (ctx.isClosed()) { task.status = 'interrupted'; task.error = 'media_interrupted' }
    else if (timedOut) { task.status = 'failed'; task.error = 'media_poll_timeout'; task.message = `生成或轮询超过 ${effectiveTimeout}ms 超时` }
    else {
      task.status = 'cancelled'; task.error = 'media_cancelled'
      task.message = task.paidRemoteSubmitted
        ? `已停止等待并退出子进程；远端任务 ${task.remoteJobId || '(已提交)'} 可能仍在处理并产生计费`
        : '任务已取消，子进程已退出'
    }
    if (task.paidRemoteSubmitted && !task.billingNote) {
      task.billingNote = `远端任务 ${task.remoteJobId || '(已提交)'} 可能已计费；重试不会自动重复提交`
    }
  } else if (outcome.resultError) {
    task.status = 'failed'; task.error = 'media_worker_unavailable'; task.message = String(outcome.resultError.message || outcome.resultError)
  } else if (!outcome.terminalEvent) {
    task.status = 'failed'; task.error = 'media_worker_exited'; task.message = outcome.stderrBuf.trim() || '生成工作进程未返回结果'
  } else if (outcome.terminalEvent.type === 'error') {
    task.status = 'failed'; task.error = String(outcome.terminalEvent.error || 'media_provider_error')
    task.message = String(outcome.terminalEvent.message || task.error)
    if (outcome.terminalEvent.model) task.model = String(outcome.terminalEvent.model)
  } else if (outcome.terminalEvent.type === 'result') {
    await applyResultEvent(ctx, task, controller, outcome.terminalEvent)
  }
  if (providerHost) task.providerHost = providerHost
}

function spawnMediaProcess(ctx, task, outDir, keys, controller, outcome) {
  const exe = ctx.workerCommand || officeRuntime().python || 'python'
  const child = spawn(exe, ['-I', '-B', '-X', 'utf8', ctx.workerPath], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: cleanWorkerEnv() })
  let stdoutBuf = ''
  const promise = new Promise((resolveRun) => {
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      if (controller.signal.aborted) return
      stdoutBuf += chunk
      const lines = stdoutBuf.split('\n')
      stdoutBuf = lines.pop() || ''
      for (const line of lines) handleWorkerLine(ctx, task, controller, outcome, line)
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { if (outcome.stderrBuf.length < 4096) outcome.stderrBuf += chunk.slice(0, 4096 - outcome.stderrBuf.length) })
    child.on('error', (err) => { outcome.resultError = err; resolveRun() })
    child.once('close', () => { if (!controller.signal.aborted && stdoutBuf.trim()) handleWorkerLine(ctx, task, controller, outcome, stdoutBuf); resolveRun() })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify({
      jobId: task.id, kind: task.kind, provider: task.provider, model: task.model || null,
      prompt: task.prompt, referenceImages: task.referenceImagePaths || [], params: task.params || {},
      keys: keys || {}, outDir, baseUrl: task.baseUrl || null, allowLoopback: ctx.allowLoopbackDownload, maxDownloadBytes: MAX_DOWNLOAD_BYTES,
    }))
  })
  return { child, promise }
}

export async function runMediaWorker(ctx, task, { keys, providerHost, externalSignal }) {
  const outDir = join(ctx.directory(task.id), 'out')
  mkdirSync(outDir, { recursive: true })
  const controller = new AbortController()
  const effectiveTimeout = Number.isFinite(ctx.timeoutMs) && ctx.timeoutMs > 0 ? ctx.timeoutMs : DEFAULT_MEDIA_TIMEOUT_MS
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort(new Error('media_poll_timeout')) }, effectiveTimeout)
  timer.unref?.()
  const onExternalAbort = () => controller.abort(externalSignal?.reason || new Error('media_cancelled'))
  if (externalSignal) {
    if (externalSignal.aborted) onExternalAbort()
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true })
  }
  task.status = 'running'; task.error = null; task.message = ''; task.updatedAt = nowIso()
  const attempt = { number: (task.attempts?.length || 0) + 1, startedAt: task.updatedAt, status: 'running' }
  task.attempts = [...(task.attempts || []), attempt]
  ctx.write(task)
  const outcome = { stderrBuf: '', terminalEvent: null, resultError: null }
  const { child, promise } = spawnMediaProcess(ctx, task, outDir, keys, controller, outcome)
  ctx.active.set(task.id, { controller, child, promise })
  const onAbortKill = () => { try { if (child.exitCode === null && !child.killed) child.kill() } catch {} }
  controller.signal.addEventListener('abort', onAbortKill, { once: true })
  try {
    await promise
    await applyWorkerOutcome(ctx, task, controller, outcome, { timedOut, effectiveTimeout, providerHost })
  } finally {
    clearTimeout(timer)
    controller.signal.removeEventListener('abort', onAbortKill)
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort)
    task.updatedAt = nowIso(); attempt.finishedAt = task.updatedAt; attempt.status = task.status; attempt.error = task.error || undefined
    ctx.write(task)
    ctx.active.delete(task.id)
  }
}
