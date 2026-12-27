import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { ensureDirSync, err, isLocalHost, nowIso, sha256Hex, slugify } from './mat-common.js'

export const TRANSCRIBE_PROMPT = '请逐字转录这张法律文书扫描页的文字。保留段落顺序；表格用“单元格 | 单元格”逐行输出；'
  + '印章与手写批注单独标注为【印章】/【手写】。无法辨认的字用“□”表示。'
  + '只输出转录结果，不要解释、不要总结、不要补充图片中没有的内容。'

const VISION_PROMPT_VERSION = 'review_graph-vlm-ocr-v1'

const cancelledErr = () => Object.assign(new Error('视觉转录已取消'), { name: 'AbortError', code: 'material_vision_cancelled', status: 409 })

function resolveVisionConfig(vision) {
  if (!vision || typeof vision !== 'object') return { configured: false, reason: 'vision_not_configured' }
  if (!vision.endpoint || !vision.model) return { configured: false, reason: 'vision_endpoint_or_model_missing' }
  let endpoint
  try { endpoint = new URL(vision.endpoint) } catch { return { configured: false, reason: 'vision_endpoint_invalid' } }
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    return { configured: false, reason: 'vision_endpoint_invalid' }
  }
  if ((vision.protocol || 'openai') !== 'openai') return { configured: false, reason: 'vision_protocol_unsupported' }
  const target = new URL(endpoint.href)
  if (target.pathname === '/' || target.pathname.endsWith('/v1')) target.pathname = target.pathname.replace(/\/$/, '') + '/chat/completions'
  return { configured: true, endpoint: target.href, hostname: endpoint.hostname, local: isLocalHost(endpoint.hostname), model: vision.model }
}

function visionCacheLocation(root, materialId, revision, page, dpi, model, promptVersion) {
  const modelHash = sha256Hex(String(model)).slice(0, 12)
  const promptHash = sha256Hex(String(promptVersion)).slice(0, 12)
  const folder = join(root, slugify(materialId, 64), slugify(revision, 64))
  return {
    folder,
    file: join(folder, `${page}@${dpi}@${modelHash}@${promptHash}.json`),
    cacheKey: sha256Hex(JSON.stringify([materialId, revision, page, dpi, model, promptVersion])).slice(0, 32),
  }
}

function readReadyVision(file, expected) {
  if (!existsSync(file)) return null
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'))
    if (value.status !== 'ready' || typeof value.text !== 'string' || !value.text.trim()) return null
    if (value.revision !== expected.revision || value.page !== expected.page || value.dpi !== expected.dpi) return null
    return value
  } catch { return null }
}

function writeReadyVision(location, payload) {
  ensureDirSync(location.folder)
  const temp = location.file + '.' + randomBytes(4).toString('hex') + '.tmp'
  writeFileSync(temp, JSON.stringify({ status: 'ready', ...payload, createdAt: nowIso() }), { mode: 0o600 })
  renameSync(temp, location.file)
}

async function checkVisionReadiness(ctx) {
  const config = resolveVisionConfig(ctx.vision)
  let local = false, localReason = null, synthetic = false, syntheticReason = null
  try {
    local = typeof ctx.localOcrAvailable === 'function' ? Boolean(await ctx.localOcrAvailable()) : typeof ctx.localOcr === 'function'
    if (!local) localReason = 'local_ocr_unavailable'
  } catch (error) { localReason = String(error?.code ?? error?.message ?? 'local_ocr_unavailable') }
  try {
    synthetic = typeof ctx.imageProcessable === 'function' ? Boolean(await ctx.imageProcessable()) : typeof ctx.renderImage === 'function'
    if (!synthetic) syntheticReason = 'synthetic_image_unavailable'
  } catch (error) { syntheticReason = String(error?.code ?? error?.message ?? 'synthetic_image_unavailable') }
  const layers = {
    configuration: { available: config.configured, configured: config.configured, model: config.configured ? config.model : null, reason: config.configured ? null : config.reason },
    localOcr: { available: local, reason: local ? null : localReason },
    syntheticImage: { available: synthetic, reason: synthetic ? null : syntheticReason },
  }
  const level = config.configured ? 'configured' : local ? 'local-ocr-available' : synthetic ? 'synthetic-image-ready' : 'unavailable'
  return { configurationAvailable: config.configured, localOcrImportable: local, syntheticImageProcessable: synthetic, layers, level }
}

async function callVisionModel(ctx, config, { materialId, revision, page, dpi, input, prompt }) {
  if (!config.configured) return { visionError: config.reason, visionText: '', finishReason: null }
  if (!config.local && input.allowExternal !== true) return { visionError: 'vision_external_unauthorized', visionText: '', finishReason: null }
  let visionError = null, visionText = '', finishReason = null
  try {
    if (typeof ctx.renderImage !== 'function') throw Object.assign(new Error('渲染器未接线'), { code: 'vision_render_unavailable' })
    const image = await ctx.renderImage({ materialId, revision, page, dpi, signal: input.signal, source: input.source })
    if (!image?.image || typeof image.image !== 'string') throw Object.assign(new Error('页图渲染失败'), { code: 'vision_render_failed' })
    if (typeof ctx.authorizeExternal === 'function') await ctx.authorizeExternal({ kind: 'vision', provider: config.hostname })
    if (typeof ctx.fetchExternal !== 'function') throw Object.assign(new Error('出站通道未接线'), { code: 'vision_unavailable' })
    const timeout = AbortSignal.timeout(Math.max(100, Number(input.timeoutMs) || ctx.timeoutMs))
    const combined = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout
    const mime = image.mime || 'image/png'
    const response = await ctx.fetchExternal(config.endpoint, {
      method: 'POST', redirect: 'error', signal: combined, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: config.model, stream: false, temperature: 0, max_tokens: 1600,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:${mime};base64,${image.image}` } }] }],
      }),
    }, config.local)
    if (!response || !response.ok) {
      visionError = 'vision_http_' + (response?.status ?? 'failed')
    } else {
      const payload = await response.json(), choice = payload?.choices?.[0]
      let content = choice?.message?.content
      if (Array.isArray(content)) content = content.map(p => (typeof p === 'string' ? p : (p?.text ?? ''))).join('')
      content = typeof content === 'string' ? content.replace(/<think>[\s\S]*?<\/think>/g, '').trim() : ''
      finishReason = choice?.finish_reason ?? payload?.finish_reason ?? payload?.stop_reason ?? null
      const truncated = payload?.truncated === true || choice?.message?.truncated === true || ['length', 'max_tokens', 'content_filter'].includes(finishReason)
      if (truncated) visionError = 'vision_truncated'
      else if (!content) visionError = 'vision_empty'
      else visionText = content
    }
  } catch (error) {
    if (input.signal?.aborted) throw cancelledErr()
    visionError = error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'vision_timeout' : (error?.code || 'vision_failed')
    if (!/^vision_/.test(String(visionError))) visionError = 'vision_failed'
  }
  return { visionError, visionText, finishReason }
}

async function callLocalOcrFallback(ctx, { materialId, revision, page, dpi, input }) {
  let localText = '', localTruncated = false, localEngine = null, localError = null
  try {
    if (typeof ctx.localOcr !== 'function') throw Object.assign(new Error('本机 OCR 未接线'), { code: 'local_ocr_unavailable' })
    const result = await ctx.localOcr({ materialId, revision, page, dpi, signal: input.signal, source: input.source })
    localText = typeof result === 'string' ? result : (result?.text ?? '')
    localTruncated = result?.truncated === true
    localEngine = result?.engine ?? null
    if (input.signal?.aborted) throw cancelledErr()
    if (!String(localText).trim()) localError = 'local_ocr_empty'
    else if (localTruncated) localError = 'local_ocr_truncated'
  } catch (error) {
    if (error?.name === 'AbortError' || input.signal?.aborted) throw cancelledErr()
    localError = error?.code || 'local_ocr_failed'
  }
  return { localText, localTruncated, localEngine, localError }
}

async function runTranscribeTask(ctx, config, params) {
  const { materialId, revision, page, dpi, modelName, promptVersion, location, input } = params
  const { visionError, visionText, finishReason } = await callVisionModel(ctx, config, params)
  if (input.signal?.aborted) throw cancelledErr()
  if (!visionError && visionText) {
    const payload = { text: visionText, source: 'vision', fallback: false, fallbackReason: null, materialId, revision, page, dpi, model: modelName, promptVersion, finishReason, engine: config.model }
    writeReadyVision(location, payload)
    return { ok: true, status: 'completed', ...payload, cached: false, cacheKey: location.cacheKey, engine: null, model: modelName }
  }
  const { localText, localTruncated, localEngine, localError } = await callLocalOcrFallback(ctx, params)
  if (!localError && String(localText).trim() && !localTruncated) {
    const payload = { text: String(localText).trim(), source: 'local-ocr', fallback: true, fallbackReason: visionError, materialId, revision, page, dpi, model: modelName, promptVersion, finishReason, engine: localEngine }
    writeReadyVision(location, payload)
    return { ok: true, status: 'completed', ...payload, cached: false, cacheKey: location.cacheKey, visionError, localOcrEngine: localEngine }
  }
  return {
    ok: true, status: 'partial', text: '', source: localText ? 'local-ocr' : null, fallback: true, fallbackReason: visionError,
    model: modelName, promptVersion, revision, page, dpi, materialId, finishReason, engine: localEngine,
    errors: { vision: visionError || 'vision_failed', localOcr: localError || 'local_ocr_failed' }, cached: false, cacheKey: location.cacheKey,
  }
}

async function transcribePage(ctx, input = {}) {
  const { materialId, revision } = input
  if (typeof materialId !== 'string' || !materialId) err('material_vision_invalid', '缺少材料 ID')
  if (typeof revision !== 'string' || !revision) err('material_vision_invalid', '缺少材料版本 revision')
  const page = Number(input.page)
  if (!Number.isSafeInteger(page) || page < 1) err('material_vision_invalid', '页码必须是从 1 开始的整数')
  const dpi = input.dpi === undefined || input.dpi === null ? 150 : Number(input.dpi)
  if (!Number.isSafeInteger(dpi) || dpi < 36 || dpi > 600) err('material_vision_invalid', 'dpi 须在 36..600 之间')
  const config = resolveVisionConfig(ctx.vision)
  const prompt = typeof input.prompt === 'string' && input.prompt.trim() ? input.prompt : TRANSCRIBE_PROMPT
  const promptVersion = VISION_PROMPT_VERSION + ':' + sha256Hex(prompt).slice(0, 16)
  const modelName = config.configured ? config.model : 'unconfigured'
  const location = visionCacheLocation(ctx.root, materialId, revision, page, dpi, modelName, promptVersion)
  input.signal?.throwIfAborted?.()
  const ready = readReadyVision(location.file, { revision, page, dpi })
  if (ready) {
    return {
      ok: true, status: 'completed', text: ready.text, source: ready.source || 'vision', fallback: ready.fallback === true,
      fallbackReason: ready.fallbackReason ?? null, model: modelName, promptVersion, revision, page, dpi, materialId,
      finishReason: ready.finishReason ?? null, engine: ready.engine ?? null, cached: true, cacheKey: location.cacheKey,
    }
  }
  const existing = ctx.inFlight.get(location.file)
  if (existing) { const result = await existing; input.signal?.throwIfAborted?.(); return { ...result, cached: true } }
  const task = runTranscribeTask(ctx, config, { materialId, revision, page, dpi, modelName, prompt, promptVersion, location, input })
  ctx.inFlight.set(location.file, task)
  try { return await task } finally { ctx.inFlight.delete(location.file) }
}

export function createVisionTranscriptionService({
  dataDir, vision, authorizeExternal, fetchExternal, renderImage, localOcr,
  localOcrAvailable, imageProcessable, timeoutMs = 30_000,
} = {}) {
  if (typeof dataDir !== 'string' || !isAbsolute(dataDir)) err('material_vision_storage_unavailable', '视觉转录缓存目录尚未配置', 503)
  const root = ensureDirSync(join(dataDir, 'workspace-data', 'materials', 'vision'))
  const ctx = { root, vision, authorizeExternal, fetchExternal, renderImage, localOcr, localOcrAvailable, imageProcessable, timeoutMs, inFlight: new Map() }
  return {
    readiness: () => checkVisionReadiness(ctx),
    transcribe: input => transcribePage(ctx, input),
    cacheFile(input) {
      const prompt = typeof input?.prompt === 'string' && input.prompt.trim() ? input.prompt : TRANSCRIBE_PROMPT
      const promptVersion = VISION_PROMPT_VERSION + ':' + sha256Hex(prompt).slice(0, 16)
      const config = resolveVisionConfig(vision)
      return visionCacheLocation(root, input.materialId, input.revision, input.page ?? 1, input.dpi ?? 150, config.configured ? config.model : 'unconfigured', promptVersion).file
    },
  }
}
