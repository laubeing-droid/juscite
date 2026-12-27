import { join } from 'node:path'
import { ensureDirSync, readJsonOr, sha256Hex, writeJsonCompact600 } from './mat-common.js'

const OCR_PROBE_BOGUS_ID = '00000000-0000-4000-8000-000000000000'
export const OCR_PROBE_ENGINES = ['user-endpoint', 'mineru', 'paddle-vl']
const OCR_PROBE_PATHS = {
  'user-endpoint': (endpoint) => `${endpoint.replace(/\/+$/, '')}/ocr/jobs/${OCR_PROBE_BOGUS_ID}`,
  mineru: (endpoint) => `${endpoint.replace(/\/+$/, '')}/api/v4/extract/task/${OCR_PROBE_BOGUS_ID}`,
  'paddle-vl': (endpoint) => `${endpoint.replace(/\/+$/, '')}/api/v2/ocr/jobs/${OCR_PROBE_BOGUS_ID}`,
}

/** 业务码/结构匹配：只认明确的「任务不存在」，HTML/未知码一律不绿。 */
export function isOcrTaskNotFoundBody(status, bodyText) {
  const text = String(bodyText ?? '').trim()
  if (!text || /^</.test(text)) return false
  let data
  try { data = JSON.parse(text) } catch { return false }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false
  const parts = [data.code, data.status, data.errcode, data.error_code, data.errorCode, data.type].map((v) => String(v ?? ''))
  const messages = [data.message, data.msg, data.error, data.detail, data.error_message].map((v) => String(v ?? '')).join(' ')
  if (/task[_\s-]*(not[_\s-]*found|missing)|任务不存在|not[_\s-]*exist|no such (task|job)/i.test(messages)) return true
  return parts.some((v) => /^(?:not[_\s-]*found|task[_\s-]*not[_\s-]*found|404|40400|10002|A0202)$/i.test(v.trim())) && (status === 404 || status === 200)
}

/** 构造探针请求（固定 bogus job id；不带案件正文/用户输入；仅 Bearer 认证头）。 */
export function buildOcrProbeRequest(engine, endpoint, apiKey) {
  const makePath = OCR_PROBE_PATHS[engine]
  if (!makePath) throw Object.assign(new Error('ocr_probe_engine_invalid'), { code: 'ocr_probe_engine_invalid' })
  let url
  try { url = new URL(makePath(String(endpoint ?? ''))) } catch { throw Object.assign(new Error('ocr_probe_endpoint_invalid'), { code: 'ocr_probe_endpoint_invalid' }) }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw Object.assign(new Error('ocr_probe_endpoint_invalid'), { code: 'ocr_probe_endpoint_invalid' })
  }
  const headers = { accept: 'application/json', ...(apiKey ? { authorization: 'Bearer ' + apiKey } : {}) }
  return { url: url.href, init: { method: 'GET', headers, redirect: 'error', body: undefined }, probeId: OCR_PROBE_BOGUS_ID, carriesCaseData: false }
}

export async function verifyOcrProvider({ engine = 'user-endpoint', endpoint, apiKey, fetchExternal, signal, timeoutMs = 20_000, now = () => Date.now() } = {}) {
  const checkedAt = now()
  if (!endpoint || !apiKey) return { state: 'unavailable', engine, code: 'ocr_probe_not_configured', checkedAt, requestSent: false }
  let probe
  try { probe = buildOcrProbeRequest(engine, endpoint, apiKey) }
  catch (error) { return { state: 'unavailable', engine, code: error.code ?? 'ocr_probe_invalid', checkedAt, requestSent: false } }
  if (typeof fetchExternal !== 'function') return { state: 'unavailable', engine, code: 'ocr_probe_transport_unavailable', checkedAt, requestSent: false }
  const timeout = AbortSignal.timeout(timeoutMs)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response
  try {
    response = await fetchExternal(probe.url, { ...probe.init, signal: combined })
  } catch (error) {
    if (signal?.aborted) return { state: 'unknown', engine, code: 'ocr_probe_cancelled', checkedAt, requestSent: true }
    if (error?.name === 'TimeoutError' || timeout.aborted || error?.code === 'web_timeout') return { state: 'unknown', engine, code: 'ocr_probe_timeout', checkedAt, requestSent: true }
    return { state: 'unknown', engine, code: 'ocr_probe_offline', checkedAt, requestSent: true }
  }
  const status = response.status
  let bodyText = ''
  try { bodyText = await response.text() } catch { bodyText = '' }
  if (status === 401 || status === 403) return { state: 'auth_denied', engine, status, code: 'auth_denied', checkedAt, requestSent: true }
  if (status === 200 || status === 404) {
    return isOcrTaskNotFoundBody(status, bodyText)
      ? { state: 'authenticated', engine, status, code: 'task_not_found_accepted', checkedAt, requestSent: true }
      : { state: 'unknown', engine, status, code: 'ocr_probe_unknown_response', checkedAt, requestSent: true }
  }
  return { state: 'unknown', engine, status, code: status >= 500 ? 'ocr_probe_upstream_error' : 'ocr_probe_unknown_status', checkedAt, requestSent: true }
}

export const probeMinerU = (options = {}) => verifyOcrProvider({ ...options, engine: 'mineru' })
export const probePaddleVl = (options = {}) => verifyOcrProvider({ ...options, engine: 'paddle-vl' })

const probeFingerprint = (engine, endpoint, apiKey, disabled, configVersion) =>
  sha256Hex([engine, endpoint ?? '', apiKey ?? '', disabled ? '1' : '0', configVersion ?? ''].join('\u0000')).slice(0, 32)

const ENGINE_KEY_MAP = {
  'user-endpoint': ['workspace.ocr.token', (s) => s.endpoint],
  mineru: ['workspace.ocr.mineru_token', (_s, ep) => ep.mineru ?? process.env.JUSCITE_MINERU_ENDPOINT],
  'paddle-vl': ['workspace.ocr.paddlevl_token', (_s, ep) => ep.paddleVl ?? process.env.JUSCITE_PADDLE_VL_ENDPOINT],
}

async function probeConfigFor(ctx, engine) {
  const spec = ENGINE_KEY_MAP[engine]
  if (!spec) return { endpoint: '', apiKey: '', disabled: true, configVersion: '' }
  const settings = readJsonOr(join(ctx.baseDir, 'workspace-data', 'material-jobs', 'ocr', 'settings.json'), { version: 'initial', endpoint: '' })
  let token = ''
  try { token = String((await ctx.keychain?.get?.(spec[0])) ?? '') } catch { token = '' }
  const endpoint = String(spec[1](settings, ctx.endpoints) ?? '')
  return { endpoint, apiKey: token, disabled: !endpoint || !token, configVersion: String(settings.version ?? '') }
}

function loadProbeCache(ctx) {
  if (ctx.memory === undefined) {
    const parsed = readJsonOr(ctx.cacheFile, {})
    ctx.memory = parsed && typeof parsed === 'object' ? parsed : {}
  }
  return ctx.memory
}

function saveProbeCache(ctx) {
  try { writeJsonCompact600(ctx.cacheFile, ctx.memory ?? {}) } catch { /* 内存兜底 */ }
}

async function runProbeVerify(ctx, engine, { force = false, signal } = {}) {
  const clock = ctx.now ?? Date.now
  if (!OCR_PROBE_ENGINES.includes(engine)) return { state: 'unavailable', engine, code: 'ocr_probe_engine_invalid', checkedAt: clock() }
  const config = await probeConfigFor(ctx, engine)
  const fingerprint = probeFingerprint(engine, config.endpoint, config.apiKey, config.disabled, config.configVersion)
  const cache = loadProbeCache(ctx)
  if (!force && cache[engine]?.fingerprint === fingerprint && cache[engine]?.result) {
    return { ...cache[engine].result, cached: true, fingerprint }
  }
  let result
  if (config.disabled) {
    result = { state: 'unavailable', engine, code: 'ocr_probe_disabled', checkedAt: clock(), requestSent: false }
  } else {
    try { if (ctx.authorizeExternal) await ctx.authorizeExternal(new URL(config.endpoint).hostname) }
    catch (error) {
      result = { state: 'unavailable', engine, code: 'ocr_probe_outbound_denied', checkedAt: clock(), requestSent: false, message: error instanceof Error ? error.message : String(error) }
    }
    if (!result) {
      result = await verifyOcrProvider({ engine, endpoint: config.endpoint, apiKey: config.apiKey, fetchExternal: ctx.fetchExternal, signal, ...(ctx.now ? { now: ctx.now } : {}) })
    }
  }
  cache[engine] = { fingerprint, result }
  saveProbeCache(ctx)
  return { ...result, cached: false, fingerprint }
}

async function readAllProbes(ctx) {
  const cache = loadProbeCache(ctx), out = {}
  for (const engine of OCR_PROBE_ENGINES) {
    if (!cache[engine]?.result) continue
    const cfg = await probeConfigFor(ctx, engine)
    if (cache[engine].fingerprint === probeFingerprint(engine, cfg.endpoint, cfg.apiKey, cfg.disabled, cfg.configVersion)) {
      out[engine] = { ...cache[engine].result, cached: true }
    }
  }
  return out
}

export function createOcrProbes({ dataDir, keychain, fetchExternal, authorizeExternal, endpoints = {}, now } = {}) {
  const baseDir = dataDir ?? process.env.JUSCITE_DATA_DIR ?? '.'
  const root = ensureDirSync(join(baseDir, 'workspace-data', 'provider-status'))
  const ctx = { baseDir, cacheFile: join(root, 'ocr-probes.json'), keychain, fetchExternal, authorizeExternal, endpoints, now, memory: undefined }
  return {
    verify: (engine, opts) => runProbeVerify(ctx, engine, opts),
    readAll: () => readAllProbes(ctx),
    async invalidate() { ctx.memory = {}; saveProbeCache(ctx); return true },
  }
}
