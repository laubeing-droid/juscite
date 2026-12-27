import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { ensureDirSync, err, nowIso, pathMaterialId } from './mat-common.js'
import { writeJsonPretty600 } from './mj-probes.js'

const ID_PATTERN = /^court-[a-f0-9]{8}$/
const PUBLIC_CONFIG_OMIT = new Set(['hbfy_password', 'jxfy_password', 'password', 'court_sms_content', 'court_captcha_answer', 'court_captcha_state', 'court_user_confirmations'])

/** 法院文书结果 FID：与 materialId/pathMaterialId 同式（路径稳定键，不计算内容 checksum）。 */
export const courtFidForPath = (absolutePath) => pathMaterialId(absolutePath)

export function courtRetryDelayMs(attempt, { baseMs = 30_000, maxMs = 30 * 60_000 } = {}) {
  return Math.min(maxMs, baseMs * (2 ** (Math.max(1, Number(attempt) || 1) - 1)))
}

export function classifyCourtFailure(error) {
  return {
    code: String(error?.code || 'COURT_DOCUMENT_FAILED'),
    message: String(error?.message || '法院文书任务失败'),
    retriable: error?.retriable === true,
    degradable: error?.degradable === true,
  }
}

export function claimMaterialJob(job, { nowMs = Date.now(), timeoutMs = 120_000, actor = '', confirmedReview = false } = {}) {
  if (!job || typeof job !== 'object') err('court_job_required', '缺少法院文书任务记录')
  const iso = new Date(nowMs).toISOString()
  let recovered = false
  if (job.status === 'running') {
    const leaseUntil = Date.parse(job.leaseExpiresAt || ''), leaseStart = Date.parse(job.claimedAt || '')
    const deadline = Number.isFinite(leaseUntil) ? leaseUntil : (Number.isFinite(leaseStart) ? leaseStart + timeoutMs : 0)
    if (!deadline || nowMs <= deadline) return { claimed: false, reason: 'running', leaseExpiresAt: job.leaseExpiresAt }
    recovered = true
    Object.assign(job, { recovered: (job.recovered || 0) + 1, recoveryReason: 'lease_timeout', status: 'pending', leaseExpiresAt: undefined, updatedAt: iso })
  }
  if (job.receipt?.state === 'unknown' && confirmedReview !== true) return { claimed: false, reason: 'receipt_unknown_requires_review', receipt: job.receipt }
  if (job.status === 'waiting_captcha' || job.status === 'waiting_user') return { claimed: false, reason: 'waiting_human', status: job.status }
  if (job.status === 'completed' || job.status === 'cancelled') return { claimed: false, reason: job.status }
  if (job.status === 'failed') {
    if (job.error?.retriable !== true) return { claimed: false, reason: 'failed_not_retriable' }
    const due = Date.parse(job.nextRunAt || '')
    if (Number.isFinite(due) && due > nowMs) return { claimed: false, reason: 'backoff', nextRunAt: job.nextRunAt }
  }
  if (!['pending', 'interrupted', 'failed'].includes(job.status)) return { claimed: false, reason: String(job.status || 'unknown') }
  Object.assign(job, {
    attempt: (job.attempt || 0) + 1, status: 'running', claimedAt: iso,
    leaseExpiresAt: new Date(nowMs + Math.max(1000, Number(timeoutMs) || 120_000)).toISOString(),
    claimedBy: actor || job.operator || '', updatedAt: iso,
  })
  return { claimed: true, recovered, attempt: job.attempt }
}

export function registerCourtDocumentResult(job, doc, { exists = existsSync, nowIso: stamp = nowIso() } = {}) {
  if (!job || typeof job !== 'object') err('court_job_required', '缺少法院文书任务记录')
  if (!doc || typeof doc !== 'object') err('court_document_required', '缺少文书结果')
  const source = String(doc.source ?? job.sourceDomain ?? '').trim()
  const remoteId = String(doc.remoteId ?? doc.remote_id ?? '').trim()
  if (!remoteId) err('court_document_remote_id_missing', '缺少远端文书标识')
  job.documents = Array.isArray(job.documents) ? job.documents : []
  const key = `${source}\u0000${remoteId}`
  const index = job.documents.findIndex(row => `${row.source}\u0000${row.remoteId}` === key)
  const existing = index >= 0 ? job.documents[index] : null
  if (doc.status === 'skipped' || doc.downloadStatus === 'skipped') return { skipped: true, document: existing || null }
  if (existing && existing.downloadStatus === 'success' && existing.fid && existing.path && exists(existing.path)) return { skipped: true, document: existing }
  let fid = String(doc.fid || '').trim()
  const path = String(doc.path || '').trim()
  if (!fid && path) fid = courtFidForPath(path)
  let downloadStatus = (doc.downloadStatus === 'success' || doc.status === 'success') ? 'success' : 'failed'
  let error = downloadStatus === 'success' ? null : String(doc.error || doc.failReason || '未知失败')
  if (downloadStatus === 'success' && (!fid || (path && !exists(path)))) {
    downloadStatus = 'failed'; error = path ? '下载文件未落盘' : '缺少结果 FID'; fid = ''
  }
  const url = String(doc.originalUrl ?? doc.url ?? '')
  const record = {
    source, remoteId, name: String(doc.name || existing?.name || ''),
    deliveryId: String(doc.deliveryId ?? job.deliveryId ?? ''), docNo: String(doc.docNo ?? ''),
    operator: String(doc.operator ?? job.operator ?? ''), fid: downloadStatus === 'success' ? fid : '',
    url, originalUrl: url, downloadStatus, error, path: path || null,
    bytes: Number.isFinite(Number(doc.bytes)) ? Number(doc.bytes) : 0, updatedAt: stamp,
  }
  if (index >= 0) job.documents[index] = record
  else job.documents.push(record)
  return { skipped: false, document: record }
}

export function summarizeCourtDocuments(job, skippedCount = 0) {
  const rows = Array.isArray(job?.documents) ? job.documents : []
  const success = rows.filter(row => row.downloadStatus === 'success' && row.fid).length
  const failed = rows.filter(row => row.downloadStatus !== 'success').length
  return { total: rows.length, success, failed, skipped: Math.max(0, Number(skippedCount) || 0) }
}

const publicConfig = (config = {}) => Object.fromEntries(Object.entries(config || {}).filter(([k]) => !PUBLIC_CONFIG_OMIT.has(k)))

function courtJobView(ctx, job) {
  const memory = ctx.live.captcha.get(job.id)
  return {
    id: job.id, kind: 'court-document', caseId: job.caseId || '', url: job.url, title: job.title || job.url,
    sourceDomain: job.sourceDomain || '', operator: job.operator || '', status: job.status, attempt: job.attempt || 0,
    createdAt: job.createdAt, updatedAt: job.updatedAt, message: job.message || '', error: job.error || null,
    documents: (job.documents || []).map(row => ({ ...row })), summary: summarizeCourtDocuments(job, job.lastSkippedCount || 0),
    lastRunSummary: job.lastRun?.summary || null, browser: job.browser || null,
    captcha: job.status === 'waiting_captcha' ? {
      waiting: true, provider: job.captcha?.provider || memory?.provider || '',
      title: job.captcha?.title || memory?.title || '人工验证码', mimeType: job.captcha?.mimeType || memory?.mimeType || 'image/png',
      ...(memory?.imageBase64 ? { imageBase64: memory.imageBase64 } : {}),
    } : null,
    userAction: job.status === 'waiting_user' ? (job.userAction || null) : null,
    receipt: job.receipt || { state: 'not_sent' }, nextRunAt: job.nextRunAt || null,
    claimedAt: job.claimedAt || null, leaseExpiresAt: job.leaseExpiresAt || null, config: job.config || {},
  }
}

async function callCourtLeaf(ctx, request, signal) {
  let timer
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('法院文书同步叶子超时'), { code: 'COURT_LEAF_TIMEOUT' })), ctx.leafRequestTimeoutMs)
      if (timer.unref) timer.unref()
    })
    const aborted = new Promise((_, reject) => {
      if (!signal) return
      const stop = () => reject(Object.assign(new Error('任务已取消'), { code: 'COURT_CANCELLED' }))
      if (signal.aborted) stop()
      else signal.addEventListener('abort', stop, { once: true })
    })
    const value = await Promise.race([Promise.resolve().then(() => ctx.runLeaf(request, { signal })), timeout, aborted])
    if (!value || typeof value !== 'object') return { ok: false, error: { code: 'COURT_LEAF_INVALID', message: '法院文书同步叶子返回格式错误', retriable: false, degradable: false, context: {} }, browser: { opened: 0, closed: 0 } }
    return value
  } catch (error) {
    if (signal?.aborted || error?.code === 'COURT_CANCELLED') return { ok: false, error: { code: 'COURT_CANCELLED', message: '任务已取消', retriable: false, degradable: false, context: {} }, browser: { opened: 0, closed: 0 } }
    return { ok: false, error: { code: error?.code || 'COURT_LEAF_FAILED', message: error?.message || '法院文书同步叶子启动失败', retriable: error?.code === 'COURT_LEAF_TIMEOUT', degradable: false, context: {} }, browser: { opened: 0, closed: 0 } }
  } finally { if (timer) clearTimeout(timer) }
}

function applyCourtSuccess(ctx, job, payload, confirmations) {
  const result = payload.result || {}
  for (const row of (Array.isArray(result.documents) ? result.documents : [])) {
    registerCourtDocumentResult(job, { ...row, source: row.source || result.source || job.sourceDomain || '' })
  }
  job.lastSkippedCount = Array.isArray(result.skipped) ? result.skipped.length : (Number(result.skipped_count ?? result.summary?.skipped ?? 0) || 0)
  ctx.live.captcha.delete(job.id)
  Object.assign(job, { captcha: undefined, userAction: undefined, nextRunAt: undefined, lastUserConfirmations: confirmations })
  job.lastRun = { at: job.lastRunAt, status: result.status || 'completed', summary: result.summary || null, message: result.message || '', method: result.method || result.mode || '' }
  const summary = summarizeCourtDocuments(job, job.lastSkippedCount || 0)
  if (!(job.documents || []).length && result.status === 'no_document') {
    Object.assign(job, { status: 'completed', error: undefined, message: result.message || '无文书可下载' })
  } else if (summary.failed > 0) {
    Object.assign(job, {
      status: summary.success > 0 ? 'partial' : 'failed',
      error: { code: 'COURT_DOCUMENT_PARTIAL', message: result.message || `${summary.failed} 项失败`, retriable: true, degradable: false, context: { failed: summary.failed, skipped: summary.skipped } },
      message: result.message || `${summary.failed} 项失败`,
    })
  } else {
    Object.assign(job, { status: 'completed', error: undefined, message: result.message || '法院文书任务完成' })
  }
  ctx.write(job)
  return { claimed: true, job: courtJobView(ctx, job) }
}

function applyCourtError(ctx, job, payload, controller) {
  const error = payload.error || {}
  ctx.live.captcha.delete(job.id)
  Object.assign(job, { captcha: undefined, userAction: undefined, nextRunAt: undefined })
  if (error.code === 'CAPTCHA_REQUIRED' || error.status === 'waiting_captcha') {
    const captcha = error.captcha || {}
    ctx.live.captcha.set(job.id, { provider: captcha.provider || '', title: captcha.title || '人工验证码', mimeType: captcha.mimeType || 'image/png', imageBase64: captcha.imageBase64 || '', state: captcha.state || null })
    Object.assign(job, {
      status: 'waiting_captcha',
      captcha: { provider: captcha.provider || '', title: captcha.title || '人工验证码', mimeType: captcha.mimeType || 'image/png' },
      error: { code: 'CAPTCHA_REQUIRED', message: error.message || '需要人工验证码', retriable: true, degradable: false, context: {} },
      message: error.message || '等待人工验证码',
    })
  } else if (error.code === 'USER_CONFIRM_REQUIRED' || error.status === 'waiting_user') {
    const userAction = { code: error.code || 'USER_CONFIRM_REQUIRED', button: error.context?.button || '', confirmKey: error.context?.confirmKey || '', site: error.context?.site || '', message: error.message || '等待用户确认页面操作' }
    Object.assign(job, { status: 'waiting_user', userAction, error: { code: userAction.code, message: userAction.message, retriable: false, degradable: false, context: error.context || {} }, message: userAction.message })
  } else if (error.code === 'COURT_CANCELLED' || controller.signal.aborted) {
    Object.assign(job, { status: 'cancelled', error: undefined, message: '任务已取消；已成功项保留' })
  } else {
    const failure = classifyCourtFailure(error)
    Object.assign(job, { status: 'failed', error: { ...failure, context: error.context || {} }, message: failure.message })
    if (failure.retriable) job.nextRunAt = new Date(ctx.nowMs() + courtRetryDelayMs(job.attempt, { baseMs: ctx.baseDelayMs, maxMs: ctx.maxDelayMs })).toISOString()
  }
  ctx.write(job)
  return { claimed: true, job: courtJobView(ctx, job) }
}

async function runCourtJob(ctx, job, { userConfirmations = [], captchaAnswer = '', captchaState = null, actor = '', confirmedReview = false } = {}) {
  if (ctx.live.closed) err('court_service_closed', '法院文书任务服务已关闭', 503)
  const claim = claimMaterialJob(job, { nowMs: ctx.nowMs(), timeoutMs: ctx.timeoutMs, actor: actor || job.operator, confirmedReview })
  if (!claim.claimed) { ctx.write(job); return { claimed: false, reason: claim.reason, job: courtJobView(ctx, job) } }
  ctx.write(job)
  job.lastSkippedCount = 0
  const controller = new AbortController()
  ctx.live.active.set(job.id, controller)
  const config = { ...(ctx.live.config.get(job.id) || {}), operator: job.operator || '' }
  const skipRemoteIds = (job.documents || []).filter(r => r.downloadStatus === 'success' && r.fid && r.path && existsSync(r.path)).map(r => r.remoteId).filter(Boolean)
  const request = { action: 'download', task: { id: job.id, url: job.url, config, ...(job.caseId ? { case_id: job.caseId } : {}) }, outputDir: ctx.mediaDir(job.id), skipRemoteIds }
  if (captchaAnswer) { request.captchaAnswer = captchaAnswer; request.captchaState = captchaState || ctx.live.captcha.get(job.id)?.state || null }
  const confirmations = [...new Set([...(job.lastUserConfirmations || []), ...userConfirmations])]
  if (confirmations.length) request.userConfirmations = confirmations
  const payload = await callCourtLeaf(ctx, request, controller.signal)
  ctx.live.active.delete(job.id)
  job.browser = payload.browser || { opened: 0, closed: 0 }
  job.lastRunAt = ctx.isoNow()
  return payload.ok ? applyCourtSuccess(ctx, job, payload, confirmations) : applyCourtError(ctx, job, payload, controller)
}

async function resumeCourtJob(ctx, id, options = {}) {
  const job = ctx.read(id), actor = String(options.actor || job.operator || '')
  if (options.config && typeof options.config === 'object') ctx.live.config.set(id, { ...(ctx.live.config.get(id) || {}), ...options.config })
  if (job.status === 'waiting_captcha') {
    const answer = String(options.captchaAnswer || '').trim()
    if (!answer) err('court_captcha_answer_required', '请输入人工验证码后继续', 400)
    const memory = ctx.live.captcha.get(id)
    if (!memory || !memory.state) err('court_captcha_state_unavailable', '验证码会话状态已失效，请重新发起任务', 409)
    job.status = 'pending'; job.captcha = undefined
    return runCourtJob(ctx, job, { captchaAnswer: answer, captchaState: memory.state, userConfirmations: options.userConfirmations || [], actor })
  }
  if (job.status === 'waiting_user') {
    const key = job.userAction?.confirmKey, confirmations = Array.isArray(options.userConfirmations) ? options.userConfirmations : []
    if (key && !confirmations.includes(key)) err('court_user_confirmation_required', `请先明确确认页面操作「${job.userAction?.button || key}」`, 409)
    job.status = 'pending'; job.userAction = undefined
    return runCourtJob(ctx, job, { userConfirmations: confirmations, actor })
  }
  if (job.status === 'running') return { claimed: false, reason: 'running', job: courtJobView(ctx, job) }
  job.status = 'pending'; job.nextRunAt = undefined
  if (job.error?.retriable === false) job.error = undefined
  return runCourtJob(ctx, job, { userConfirmations: options.userConfirmations || [], actor, confirmedReview: options.confirmedReview === true })
}

async function confirmCourtReceipt(ctx, id, { userConfirmed = false, acknowledgeUnknown = false, actor = '' } = {}) {
  const job = ctx.read(id)
  if (userConfirmed !== true) err('court_receipt_confirmation_required', '签收是独立用户动作，可能产生送达效果；须明确确认后发送', 409)
  const receipt = job.receipt = (job.receipt && typeof job.receipt === 'object') ? job.receipt : { state: 'not_sent' }
  if (receipt.state === 'confirmed') return { sent: false, receipt, job: courtJobView(ctx, job), message: '签收已确认，不重复发送' }
  if (receipt.state === 'unknown' && acknowledgeUnknown !== true) return { sent: false, receipt, requiresReview: true, job: courtJobView(ctx, job), message: '签收响应未知，须人工核对后决定是否重试，不自动重复发送' }
  if (receipt.state === 'sending') err('court_receipt_in_progress', '签收请求处理中', 409)
  Object.assign(receipt, { state: 'sending', requestedAt: ctx.isoNow(), requestedBy: actor || job.operator || '', attempts: (receipt.attempts || 0) + 1 })
  ctx.write(job)
  const payload = await callCourtLeaf(ctx, { action: 'confirm_receipt', task: { id: job.id, url: job.url, config: { ...(ctx.live.config.get(id) || {}), operator: job.operator } }, outputDir: ctx.mediaDir(id) }, null)
  const outcome = payload.ok ? (payload.result || {}) : null
  receipt.completedAt = ctx.isoNow()
  if (outcome && outcome.status === 'confirmed') Object.assign(receipt, { state: 'confirmed', responseCode: outcome.responseCode ?? 200, message: outcome.message || '签收确认已受理' })
  else if (outcome && outcome.status === 'rejected') Object.assign(receipt, { state: 'rejected', responseCode: outcome.responseCode ?? null, message: outcome.message || '签收确认被拒' })
  else Object.assign(receipt, { state: 'unknown', message: (outcome && outcome.message) || payload.error?.message || '签收响应未知，不自动重发；请人工核对' })
  ctx.write(job)
  return { sent: true, receipt, job: courtJobView(ctx, job) }
}

function listCourtJobs(ctx) {
  const rows = []
  for (const entry of readdirSync(ctx.jobsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json') || !ID_PATTERN.test(entry.name.slice(0, -5))) continue
    try { rows.push(courtJobView(ctx, JSON.parse(readFileSync(join(ctx.jobsDir, entry.name), 'utf8')))) } catch { /* ignore */ }
  }
  return { jobs: rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) }
}

async function startCourtDownload(ctx, input = {}, actor = '') {
  const url = String(input.url || '').trim()
  if (!/^https?:\/\//i.test(url)) err('court_url_invalid', '请输入有效的 http(s) 法院送达链接', 400)
  const id = 'court-' + randomBytes(4).toString('hex'), created = ctx.isoNow()
  const hostname = (() => { try { return new URL(url).hostname.toLowerCase() } catch { return '' } })()
  const job = {
    id, kind: 'court-document', caseId: typeof input.caseId === 'string' ? input.caseId : '', url, title: String(input.title || url),
    sourceDomain: hostname, operator: String(actor || input.operator || ''), status: 'pending', attempt: 0,
    createdAt: created, updatedAt: created, documents: [], lastSkippedCount: 0, config: publicConfig(input.config || {}),
    receipt: { state: 'not_sent' }, browser: null,
  }
  ctx.live.config.set(id, { ...(input.config || {}), operator: job.operator })
  ctx.write(job)
  return runCourtJob(ctx, job, { userConfirmations: Array.isArray(input.userConfirmations) ? input.userConfirmations : [], actor: job.operator })
}

function cancelCourtJob(ctx, id) {
  const job = ctx.read(id), controller = ctx.live.active.get(id)
  if (controller) controller.abort()
  if (['pending', 'waiting_captcha', 'waiting_user', 'interrupted'].includes(job.status) || (job.status === 'running' && !controller)) {
    Object.assign(job, { status: 'cancelled', message: '任务已取消', captcha: undefined, userAction: undefined })
    ctx.live.captcha.delete(id); ctx.write(job)
  } else if (job.status === 'running') { job.cancelRequested = true; ctx.write(job) }
  return { job: courtJobView(ctx, job) }
}

export function createCourtDocumentService({ dataDir, runLeaf, nowMs = () => Date.now(), timeoutMs = 120_000, baseDelayMs = 30_000, maxDelayMs = 30 * 60_000, leafRequestTimeoutMs = 600_000 } = {}) {
  if (typeof runLeaf !== 'function') err('court_leaf_runner_missing', '法院文书同步叶子启动器未接线', 503)
  if (!isAbsolute(dataDir || '')) err('court_storage_unavailable', '法院文书任务存储目录尚未配置', 503)
  const root = join(dataDir, 'workspace-data', 'material-jobs', 'court')
  const jobsDir = ensureDirSync(join(root, 'jobs')), mediaRoot = ensureDirSync(join(root, 'media'))
  const ctx = {
    runLeaf, nowMs, timeoutMs, baseDelayMs, maxDelayMs, leafRequestTimeoutMs, jobsDir,
    live: { closed: false, active: new Map(), captcha: new Map(), config: new Map() },
    isoNow: () => new Date(nowMs()).toISOString(),
    mediaDir: id => ensureDirSync(join(mediaRoot, id)),
    write(job) { job.updatedAt = ctx.isoNow(); writeJsonPretty600(join(jobsDir, job.id + '.json'), job) },
    read(id) {
      if (!ID_PATTERN.test(String(id || ''))) err('court_document_job_invalid', '法院文书任务编号无效')
      const path = join(jobsDir, id + '.json')
      if (!existsSync(path)) err('court_document_job_not_found', '找不到法院文书任务', 404)
      return JSON.parse(readFileSync(path, 'utf8'))
    },
  }
  return {
    list: () => listCourtJobs(ctx),
    status: id => ({ job: courtJobView(ctx, ctx.read(id)) }),
    runCourtDownload: (input, actor) => startCourtDownload(ctx, input, actor),
    resumeCourtDownload: (id, options) => resumeCourtJob(ctx, id, options),
    confirmReceipt: (id, opts) => confirmCourtReceipt(ctx, id, opts),
    cancel: id => cancelCourtJob(ctx, id),
    async close() {
      ctx.live.closed = true
      for (const controller of ctx.live.active.values()) controller.abort()
      ctx.live.active.clear(); ctx.live.captcha.clear(); ctx.live.config.clear()
    },
    read: ctx.read,
    view: job => courtJobView(ctx, job),
  }
}
