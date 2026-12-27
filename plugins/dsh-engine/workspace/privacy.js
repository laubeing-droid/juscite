/** Local customer face only. M21 owns policy; the independent engine owns jobs/maps/review. */
import { extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WORKSPACE_PREFIX } from './lib/shared.js'
import { privacyEngineReadiness } from './privacy-rules.js'
import { checkSameOrigin, decodeBase64Strict } from './infra/privacy/helpers.js'
import {
  PRIVACY_TEXT_EXTENSIONS, PRIVACY_DOCUMENT_EXTENSIONS, MAX_CHARS,
  PrivacyError, fail, localUrl, textOf, runDocumentWorker, createDocumentReviews,
} from './infra/privacy/doc-reviews.js'

export { PRIVACY_TEXT_EXTENSIONS, PRIVACY_DOCUMENT_EXTENSIONS, createDocumentReviews }
export const PRIVACY_PREFIX = `${WORKSPACE_PREFIX}/privacy/`
export const PRIVACY_MAX_FILE_BYTES = 1024 * 1024

const GATE = '/v1/juscite.airplane.gate/state'
const ENGINE = '/v1/dsh/plugin-api/api/legal-cn-anonymizer/'
const OWNER_PATHS = new Set([GATE, ...['state', 'scrub', 'rehydrate'].map(a => ENGINE + a)])
const ACTIONS = ['state', 'mode', 'scrub', 'collect', 'file', 'rehydrate', 'review-submit', 'document-submit', 'document-status', 'document-collect', 'document-cancel', 'document-restore']
const JOB = /^job_[A-Za-z0-9_-]{1,80}$/
const PUBLIC_ERRORS = new Set(['text_required', 'text_too_long', 'job_id_invalid', 'job_scope_invalid',
  'job_not_ready', 'job_not_found', 'job_record_corrupt', 'job_record_schema_unsupported', 'delivery_blocked',
  'signed_plan_required', 'signed_mapping_mismatch', 'signed_output_mismatch', 'map_handle_invalid',
  'map_unavailable', 'policy_invalid', 'vault_not_configured', 'service_closed', 'model_unavailable', 'ner_disabled',
  'anonymizer_root_not_configured', 'anonymizer_engine_dist_missing', 'anonymizer_engine_import_failed',
  'anonymizer_engine_contract_invalid', 'anonymizer_review_contract_invalid', 'anonymizer_restore_contract_invalid',
  'anonymizer_operation_failed', 'access_login_required', 'access_step_up_required'])
const publicReason = value => (PUBLIC_ERRORS.has(value) ? value : 'privacy_engine_unavailable')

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
    try { value = await response.json() } catch { fail('privacy_owner_contract_invalid', 503) }
    if (!response.ok || value?.ok === false) {
      fail(publicReason(value?.error ?? value?.code), [400, 401, 403, 404, 409, 503].includes(response.status) ? response.status : 503)
    }
    return value
  }
}

function fileText(input) {
  if (typeof input?.fileName !== 'string' || !PRIVACY_TEXT_EXTENSIONS.includes(extname(input.fileName).toLowerCase())) {
    fail('privacy_file_format_unsupported', 415)
  }
  const { text } = decodeBase64Strict(input.contentBase64, PRIVACY_MAX_FILE_BYTES, { errFn: fail, utf8: true, allowEmpty: true })
  return textOf(text.replace(/^\uFEFF/, ''))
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

async function resolvePrincipal(ctx, request) {
  if (!ctx.team?.config()) return null
  const session = await ctx.access.authorizeRequest(request)
  if (!session.authenticated || !session.principalId || !ctx.team.role(session.principalId)) fail('access_login_required', 401)
  return session.principalId
}

async function gateState(owner) {
  const state = await owner(GATE)
  if (typeof state?.enabled !== 'boolean') fail('privacy_gate_contract_invalid', 503)
  return state
}

async function requireOffline(owner) {
  if (!(await gateState(owner)).enabled) fail('privacy_mode_required', 409)
}

async function buildPrivacyState(ctx, owner, actor) {
  let gate, engine, gateError, engineError
  try { gate = await gateState(owner) } catch (err) { gateError = err instanceof PrivacyError ? err.code : 'privacy_gate_unavailable' }
  try { engine = await owner(ENGINE + 'state') } catch (err) { engineError = publicReason(err instanceof PrivacyError ? err.code : '') }
  return {
    enabled: gate?.enabled ?? null, gateAvailable: !!gate, ...(gateError ? { gateError } : {}),
    engine: {
      configured: engine?.configured === true && engine?.engine === 'local',
      deliveryReady: false, deliveryReason: 'current-human-review-and-signature-required',
      readiness: 'unverified_until_submit', ...(engineError || engine?.reason ? { reason: publicReason(engineError || engine.reason) } : {}),
    },
    manualReviewRequired: true, localRestoreOnly: true,
    supportedExtensions: [...PRIVACY_TEXT_EXTENSIONS], maxFileBytes: PRIVACY_MAX_FILE_BYTES, maxChars: MAX_CHARS,
    outputFormat: 'txt', preservesDocumentLayout: false,
    documents: { ...ctx.documents.state(actor), readiness: ctx.readinessResult ?? { deliveryPrerequisitesAvailable: false, nerAvailable: null, reason: 'privacy_engine_not_checked', readiness: 'unverified' } },
    scope: ['pi-model-provider', 'runtime-mcp-provider', 'runtime-gated-law-updates', 'runtime-gated-model-probes', 'runtime-gated-support', 'runtime-plugin-fetch', 'desktop-network', 'knowledge-model-provider', 'compliance-model-provider'],
    excludes: ['arbitrary-process-network', 'os-network', 'already-dispatched-requests', 'automatic-human-signature', 'automatic-original-chat-backfill'],
  }
}

async function runScrub(owner, input, collecting) {
  if (collecting) { if (!JOB.test(input.jobId)) fail('job_id_invalid') } else textOf(input.text)
  await requireOffline(owner)
  const value = await owner(ENGINE + 'scrub', {
    ...(collecting ? { jobId: input.jobId } : { text: input.text }),
    ...(input.mappingFormat === 'contract-mapping' ? { mappingFormat: input.mappingFormat } : {}),
  })
  if (value?.status === 'review_required' && JOB.test(value.jobId) && (!collecting || value.jobId === input.jobId)
    && value.deliveryAvailable === false && localUrl(value.reviewUrl)) {
    return { status: 'review_required', jobId: value.jobId, reviewUrl: value.reviewUrl, deliveryAvailable: false }
  }
  if (collecting && value?.status === 'done' && value.jobId === input.jobId && value.exitCode === 0
    && typeof value.sanitizedText === 'string' && value.mapHandle === input.jobId + '.map.json' && value.reportHandle === input.jobId + '.report.md') {
    return { status: 'done', jobId: input.jobId, sanitizedText: value.sanitizedText, mapHandle: value.mapHandle, mappingRef: value.mapHandle, reportHandle: value.reportHandle, outputFormat: 'txt', exitCode: 0 }
  }
  fail('privacy_review_contract_invalid', 503)
}

async function dispatchPrivacyAction(ctx, action, owner, input, request) {
  if ((action === 'review-submit' || action.startsWith('document-')) && ['rulesFile', 'rulesSnapshot', 'ruleSnapshot'].some(k => k in input)) {
    fail('privacy_rule_snapshot_external_rejected')
  }
  if (action === 'mode') {
    if (typeof input.enabled !== 'boolean') fail('privacy_enabled_required')
    await owner(GATE, { enabled: input.enabled, reason: 'local-privacy-customer-action' })
    if ((await gateState(owner)).enabled !== input.enabled) fail('privacy_gate_change_unconfirmed', 503)
    return buildPrivacyState(ctx, owner, await resolvePrincipal(ctx, request))
  }
  if (action === 'review-submit' || action.startsWith('document-')) {
    if (!['document-status', 'document-cancel'].includes(action)) await requireOffline(owner)
    const actor = await resolvePrincipal(ctx, request), submitting = action === 'review-submit' || action === 'document-submit'
    if (!submitting) ctx.documents.requireTask(input.documentId, actor)
    if (submitting) return ctx.documents.submit(input, action === 'review-submit', undefined, actor)
    if (action === 'document-status') return ctx.documents.status(input.documentId, input.retryCleanup)
    if (action === 'document-collect') return ctx.documents.collect(input.documentId, { confirm: input.confirm === true, visualBoxes: input.visualBoxes })
    if (action === 'document-restore') return ctx.documents.restore(input.documentId, input.text)
    return ctx.documents.cancel(input.documentId)
  }
  if (action === 'scrub' || action === 'file') {
    return runScrub(owner, { text: action === 'file' ? fileText(input) : input.text, mappingFormat: input.mappingFormat }, false)
  }
  if (action === 'collect') return runScrub(owner, input, true)
  textOf(input.text)
  if (typeof input.mapHandle !== 'string' || !/^job_[A-Za-z0-9_-]{1,80}\.map\.json$/.test(input.mapHandle)) fail('map_handle_invalid')
  await requireOffline(owner)
  const r = await owner(ENGINE + 'rehydrate', { text: input.text, mapHandle: input.mapHandle, ...(input.mappingFormat === 'contract-mapping' ? { mappingFormat: input.mappingFormat } : {}) })
  if (!((r?.status === 'done' && r.exitCode === 0) || (r?.status === 'partial' && r.exitCode === 6))
    || !localUrl(r.restoreUrl) || !Number.isSafeInteger(r.restoredChars) || r.restoredChars < 0 || !Number.isSafeInteger(r.leftoverCount) || r.leftoverCount < 0) {
    fail('privacy_restore_contract_invalid', 503)
  }
  return { status: r.status, exitCode: r.exitCode, restoreUrl: r.restoreUrl, restoredChars: r.restoredChars, leftoverCount: r.leftoverCount, ...(r.status === 'partial' ? { error: 'unrestored_tokens' } : {}) }
}

/** No business state is duplicated here; every request reads the authoritative gate and engine. */
export function createPrivacyService({ requestOwner = privacyRequestOwner, documentReview, team, access } = {}) {
  const ctx = { documents: createDocumentReviews(documentReview), team, access, readinessPromise: undefined, readinessResult: undefined }
  const readiness = (refresh = false) => {
    if (ctx.readinessPromise) return ctx.readinessPromise
    if (!refresh && ctx.readinessResult) return Promise.resolve(ctx.readinessResult)
    ctx.readinessPromise = privacyEngineReadiness(documentReview).then(v => { ctx.readinessResult = v; return v },
      e => { ctx.readinessResult = undefined; throw e }).finally(() => { ctx.readinessPromise = undefined })
    return ctx.readinessPromise
  }
  return {
    readiness,
    runningReviews: () => ctx.documents.running(),
    async signedText(id, req) { ctx.documents.requireTask(id, await resolvePrincipal(ctx, req)); return ctx.documents.signedText(id) },
    async submitReview(input, req, { textReview = false, rulesSnapshot } = {}) { await requireOffline(requestOwner(req)); return ctx.documents.submit(input, textReview, rulesSnapshot, await resolvePrincipal(ctx, req)) },
    async reviewState(id, req) { await requireOffline(requestOwner(req)); ctx.documents.requireTask(id, await resolvePrincipal(ctx, req)); return ctx.documents.reviewState(id) },
    async keepReviewSpan(id, idx, req) { await requireOffline(requestOwner(req)); ctx.documents.requireTask(id, await resolvePrincipal(ctx, req)); return ctx.documents.keep(id, idx) },
    cancelReview: id => ctx.documents.cancel(id),
    reviewedCopy: (id, actor) => ctx.documents.reviewedCopy(id, actor),
    async handle(request) {
      try {
        checkSameOrigin(request, 'privacy_origin_rejected', fail)
        const action = new URL(request.url).pathname.split('/').pop()
        if (!ACTIONS.includes(action)) fail('privacy_route_unavailable', 404)
        if (!(action === 'state' ? ['GET', 'HEAD'] : ['POST']).includes(request.method)) fail('privacy_method_invalid', 405)
        const owner = requestOwner(request)
        let value
        if (action === 'state') value = await buildPrivacyState(ctx, owner, await resolvePrincipal(ctx, request))
        else {
          let input
          try { input = await request.json() } catch { fail('privacy_request_invalid') }
          if (!input || typeof input !== 'object' || Array.isArray(input)) fail('privacy_request_invalid')
          value = await dispatchPrivacyAction(ctx, action, owner, input, request)
        }
        return Response.json({ ok: true, ...value }, { headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
      } catch (err) {
        return Response.json({ ok: false, error: err instanceof PrivacyError ? err.code : 'privacy_operation_failed', ...(err.running ? { running: err.running.map(s => s.split(':')[0]) } : {}) },
          { status: err instanceof PrivacyError ? err.status : 503, headers: { 'cache-control': 'no-store' } })
      }
    },
    close: () => ctx.documents.close(),
  }
}

export function mountPrivacyRoutes(ctx, options) {
  const service = createPrivacyService(options)
  for (const action of ACTIONS) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: PRIVACY_PREFIX + action, methods: action === 'state' ? ['GET', 'HEAD'] : ['POST'], requestBody: 'buffered',
      fetch: request => service.handle(request),
    }))
  }
  ctx.effect(() => () => service.close())
  return service
}

// A real file entry keeps --eval/--input-type out of the independent NER workers' execArgv.
if (process.argv[2] === '--privacy-document-worker' && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await runDocumentWorker(JSON.parse(process.argv[3])) }
  catch (error) {
    const code = ['privacy_document_node26_required', 'privacy_document_path_invalid', 'privacy_rules_snapshot_invalid', 'model_unavailable', 'vault_security_initialization_failed', 'vault_root_not_exclusive'].find(c => error.message.includes(c))
    process.stderr.write((code || 'privacy_document_worker_failed') + '\n')
    process.exitCode = 1
  }
}
