/** Local customer face only. M21 owns policy; the independent engine owns jobs/maps/review. */
import { extname } from 'node:path'

export const PRIVACY_PREFIX = '/api/juscite-workspace/privacy/'
export const PRIVACY_TEXT_EXTENSIONS = ['.txt', '.md', '.markdown', '.csv', '.json', '.xml', '.html', '.htm']
export const PRIVACY_MAX_FILE_BYTES = 1024 * 1024
const MAX_CHARS = 200000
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
export function privacyRequestOwner(request) {
  let base
  try { base = new URL(process.env.JUSCITE_RUNTIME_URL || request.url) }
  catch { fail('privacy_owner_unavailable', 503) }
  if (base.protocol !== 'http:' || base.username || base.password || !['127.0.0.1', '[::1]', 'localhost'].includes(base.hostname)) {
    fail('privacy_owner_unavailable', 503)
  }
  const cookie = request.headers.get('cookie') || ''
  const bearer = process.env.JUSCITE_RUNTIME_TOKEN || ''
  return async (path, body) => {
    if (!OWNER_PATHS.has(path)) fail('privacy_owner_path_invalid')
    let response
    try {
      response = await fetch(new URL(path, base.origin), {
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
  if (!encoded.length || encoded.length % 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) fail('privacy_file_base64_invalid')
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length > PRIVACY_MAX_FILE_BYTES) fail('privacy_file_too_large', 413)
  if (bytes.toString('base64') !== encoded) fail('privacy_file_base64_invalid')
  let text
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '') }
  catch { fail('privacy_file_encoding_invalid', 415) }
  if (text.includes('\0')) fail('privacy_file_encoding_invalid', 415)
  return textOf(text)
}

/** No business state is duplicated here; every request reads the authoritative gate and engine. */
export function createPrivacyService({ requestOwner = privacyRequestOwner } = {}) {
  const gateState = async owner => {
    const state = await owner(GATE)
    if (typeof state?.enabled !== 'boolean') fail('privacy_gate_contract_invalid', 503)
    return state
  }
  const state = async owner => {
    let gate, engine, gateError, engineError
    try { gate = await gateState(owner) } catch (error) { gateError = error instanceof PrivacyError ? error.code : 'privacy_gate_unavailable' }
    try { engine = await owner(ENGINE + 'state') } catch (error) { engineError = publicReason(error instanceof PrivacyError ? error.code : '') }
    return { enabled: gate?.enabled ?? null, gateAvailable: !!gate,
      ...(gateError ? { gateError } : {}),
      engine: { configured: engine?.configured === true && engine?.engine === 'local',
        readiness: 'unverified_until_submit', ...(engineError || engine?.reason ? { reason: publicReason(engineError || engine.reason) } : {}) },
      manualReviewRequired: true, localRestoreOnly: true,
      supportedExtensions: [...PRIVACY_TEXT_EXTENSIONS], maxFileBytes: PRIVACY_MAX_FILE_BYTES, maxChars: MAX_CHARS,
      outputFormat: 'txt', preservesDocumentLayout: false,
      scope: ['model-provider', 'runtime-mcp', 'runtime-gated-law-updates', 'runtime-gated-model-probes', 'runtime-gated-support'],
      excludes: ['arbitrary-process-network', 'renderer-network', 'os-network', 'office-pdf-image-redaction', 'automatic-human-signature', 'automatic-original-chat-backfill'] }
  }
  const requireOffline = async owner => { if (!(await gateState(owner)).enabled) fail('privacy_mode_required', 409) }
  const scrub = async (owner, input, collecting) => {
    if (collecting) { if (!JOB.test(input.jobId)) fail('job_id_invalid') }
    else textOf(input.text)
    await requireOffline(owner)
    const value = await owner(ENGINE + 'scrub', collecting ? { jobId: input.jobId } : { text: input.text })
    if (value?.status === 'review_required' && JOB.test(value.jobId) && (!collecting || value.jobId === input.jobId)
      && value.deliveryAvailable === false && localUrl(value.reviewUrl)) {
      return { status: 'review_required', jobId: value.jobId, reviewUrl: value.reviewUrl, deliveryAvailable: false }
    }
    if (collecting && value?.status === 'done' && value.jobId === input.jobId && value.exitCode === 0
      && typeof value.sanitizedText === 'string' && value.mapHandle === input.jobId + '.map.json'
      && value.reportHandle === input.jobId + '.report.md') {
      return { status: 'done', jobId: input.jobId, sanitizedText: value.sanitizedText,
        mapHandle: value.mapHandle, reportHandle: value.reportHandle, outputFormat: 'txt', exitCode: 0 }
    }
    fail('privacy_review_contract_invalid', 503)
  }
  return {
    async handle(request) {
      try {
        const origin = request.headers.get('origin')
        if (origin && origin !== new URL(request.url).origin) fail('privacy_origin_rejected', 403)
        const action = new URL(request.url).pathname.split('/').pop()
        if (!['state', 'mode', 'scrub', 'collect', 'file', 'rehydrate'].includes(action)) fail('privacy_route_unavailable', 404)
        if (!(action === 'state' ? ['GET', 'HEAD'] : ['POST']).includes(request.method)) fail('privacy_method_invalid', 405)
        const owner = requestOwner(request)
        let value
        if (action === 'state') value = await state(owner)
        else {
          let input
          try { input = await request.json() } catch { fail('privacy_request_invalid') }
          if (!input || typeof input !== 'object' || Array.isArray(input)) fail('privacy_request_invalid')
          if (action === 'mode') {
            if (typeof input.enabled !== 'boolean') fail('privacy_enabled_required')
            await owner(GATE, { enabled: input.enabled, reason: 'local-privacy-customer-action' })
            if ((await gateState(owner)).enabled !== input.enabled) fail('privacy_gate_change_unconfirmed', 503)
            value = await state(owner)
          } else if (action === 'scrub' || action === 'file') {
            value = await scrub(owner, { text: action === 'file' ? fileText(input) : input.text }, false)
          } else if (action === 'collect') value = await scrub(owner, input, true)
          else {
            textOf(input.text)
            if (typeof input.mapHandle !== 'string' || !/^job_[A-Za-z0-9_-]{1,80}\.map\.json$/.test(input.mapHandle)) fail('map_handle_invalid')
            await requireOffline(owner)
            const restored = await owner(ENGINE + 'rehydrate', { text: input.text, mapHandle: input.mapHandle })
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
        return Response.json({ ok: false, error: error instanceof PrivacyError ? error.code : 'privacy_operation_failed' },
          { status: error instanceof PrivacyError ? error.status : 503, headers: { 'cache-control': 'no-store' } })
      }
    },
  }
}

export function mountPrivacyRoutes(ctx, options) {
  const service = createPrivacyService(options)
  for (const action of ['state', 'mode', 'scrub', 'collect', 'file', 'rehydrate']) ctx.effect(() => ctx.connection.fetch.register({
    path: PRIVACY_PREFIX + action, methods: action === 'state' ? ['GET', 'HEAD'] : ['POST'], requestBody: 'buffered',
    fetch: request => service.handle(request),
  }))
  return service
}
