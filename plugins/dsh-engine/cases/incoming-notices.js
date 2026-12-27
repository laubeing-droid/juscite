/**
 * 法院送达全闭环编排（10 态状态机 / 600s 桶去重 / 多候选排序 / 归档 partial / dry-run 恢复）。
 *
 * 来源仓库：JusciteUpstream（MIT + 附加限制条款 · ADDITIONAL RESTRICTIONS，2026-11-29 起适用，见 upstream/notice-rules/LICENSE.txt）
 * 原路径：automation/models/court_sms.py, automation/services/sms/{court_sms_delivery_dedup,case_matcher,court_sms_service,document_renamer,case_folder_archive_service,sms_notification_service}.py, message_hub/services/inbox_sms_bridge.py
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { COURT_SMS_STATES, NO_STORE_HEADERS, queryOf } from './lib/shared.js'
import { processNoticePipeline, buildDryRunRecovery } from './lib/domain/incoming-notices-pipeline.js'

export { COURT_SMS_STATES }
export const DUPLICATE_WINDOW_SECONDS = 600

const noticeErr = (message, code, status = 400) => Object.assign(new Error(message), { code, status })
const normalizeCaseNo = (raw) => String(raw ?? '').replace(/\s+/g, '').replaceAll('（', '(').replaceAll('）', ')')
const hashBucketContent = (bucket, content) => createHash('sha256').update(`${bucket}|${content}`).digest('hex')

export function buildContentBucketKeys(content, receivedAtMs) {
  const b = Math.floor((Number(receivedAtMs) / 1000) / DUPLICATE_WINDOW_SECONDS)
  return { current: hashBucketContent(b, content), lookup: [hashBucketContent(b, content), hashBucketContent(b - 1, content)] }
}

const detectCaseType = (n) => !n ? null : n.includes('刑') ? 'criminal' : n.includes('行') ? 'administrative' : n.includes('民') ? 'civil' : null
const detectCaseStage = (n) => !n ? null : (n.includes('执') && !n.includes('执保')) ? 'enforcement' : n.includes('终') ? 'second_trial' : n.includes('初') ? 'first_trial' : null

/** 案号精确 + 当事人双向 + 审级/类型匹配；返回全部候选（不取最大 ID/首项）。 */
export function rankCaseCandidates({ caseNumbers = [], partyNames = [], cases = [] } = {}) {
  const normNums = new Set(caseNumbers.map(normalizeCaseNo).filter(Boolean))
  const inputParties = new Set(partyNames.map((p) => String(p ?? '').trim()).filter(Boolean))
  let targetType = null, targetStage = null, targetBankruptcy = false
  for (const n of normNums) {
    targetType ||= detectCaseType(n)
    targetStage ||= detectCaseStage(n)
    targetBankruptcy ||= n.includes('破')
  }
  const out = []
  for (const c of cases || []) {
    const cno = normalizeCaseNo(c.case_no || c.caseNo || '')
    const cParties = new Set((c.parties || []).map((p) => String(p ?? '').trim()).filter(Boolean))
    const status = String(c.status || 'active').toLowerCase(), cType = String(c.case_type || c.caseType || ''), cStage = String(c.stage || c.current_stage || ''), title = String(c.name || c.title || '')
    const reasons = []
    let score = 0
    if (cno && normNums.has(cno)) { reasons.push('case_number_exact'); score += 100 }
    if (inputParties.size && cParties.size) {
      const aSubB = [...cParties].every((p) => inputParties.has(p)), bSubA = [...inputParties].every((p) => cParties.has(p))
      if (aSubB && bSubA) { reasons.push('parties_exact_bidirectional'); score += 60 }
      else if ([...inputParties].some((p) => cParties.has(p))) { reasons.push('parties_partial_overlap'); score += 30 }
    }
    if (targetBankruptcy && title.includes('破产')) { reasons.push('bankruptcy_feature'); score += 15 }
    if (targetType && cType && targetType === cType) { reasons.push(`type_match:${targetType}`); score += 10 }
    if (targetStage && cStage && targetStage === cStage) { reasons.push(`stage_match:${targetStage}`); score += 10 }
    if (!reasons.length) continue
    if (status === 'closed') reasons.push('case_closed_requires_manual')
    out.push({ caseId: String(c.id), title, caseNo: c.case_no || c.caseNo || '', status, stage: cStage, caseType: cType, score, reasons, autoSelectable: false })
  }
  out.sort((a, b) => b.score - a.score || a.caseId.localeCompare(b.caseId))
  return out
}

function sniffExtFromNameOrBytes(att) {
  const mime = String(att?.mimeType || '').toLowerCase()
  if (mime.includes('wordprocessingml')) return '.docx'
  if (mime.includes('pdf')) return '.pdf'
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg'
  if (mime.includes('png')) return '.png'
  const origExt = extname(String(att?.name || '')).toLowerCase()
  return ['.pdf', '.docx', '.doc', '.jpg', '.jpeg', '.png', '.bmp'].includes(origExt) ? origExt : '.bin'
}

const sourceSignature = (sourceIds = [], attachments = []) => JSON.stringify({
  ids: [...new Set(sourceIds.map(String).filter(Boolean))].sort(),
  atts: attachments.map((a) => `${a.fid || ''}:${a.sha256 || ''}:${a.name || ''}`).sort(),
})

function extractFromSms(rawSms) {
  const text = String(rawSms ?? '')
  const caseMatches = text.match(/[（(]\s*\d{4}\s*[）)]\s*[\u4e00-\u9fa5]{1,3}\s*\d{2,6}\s*[\u4e00-\u9fa5]{1,4}\s*\d+\s*号/g) || []
  const urlMatches = text.match(/https?:\/\/[^\s<>'"，。；、）)]+/gi) || []
  return { caseNumbers: [...new Set(caseMatches.map(normalizeCaseNo))], links: urlMatches.map((u) => u.replace(/[.,;:!?]+$/, '')) }
}

function buildNoticeRecord(id, params, receivedMs, contentBucketSha, sig, useCaseNumbers, useLinks, candidates) {
  const { owner, rawSms, eventId, partyNames, sourceIds, attachments, destinations, caseRootBound } = params
  const nowIso = new Date().toISOString()
  return {
    id, eventId: eventId || 'evt_' + randomUUID().slice(0, 12), owner: String(owner), rawSms: String(rawSms),
    receivedAt: new Date(receivedMs).toISOString(), legalServiceConfirmed: false,
    legalServiceDateCandidate: new Date(receivedMs).toISOString().slice(0, 10),
    contentBucketSha, sourceSignature: sig, sourceIds: [...sourceIds],
    parsed: { caseNumbers: useCaseNumbers, partyNames: [...partyNames] },
    stage: candidates.length ? 'pending_manual' : 'matching', status: candidates.length ? 'pending_manual' : 'matching',
    candidates,
    links: useLinks.map((l, idx) => typeof l === 'string'
      ? { id: `lnk_${idx + 1}`, url: l, status: 'pending', captchaRound: 0, captchaPending: false, lastError: null, downloaded: false, signedOff: false }
      : { id: l.id || `lnk_${idx + 1}`, url: l.url || '', status: l.status || 'pending', captchaRound: Number(l.captchaRound || 0), captchaPending: Boolean(l.captchaPending), lastError: l.lastError || null, downloaded: Boolean(l.downloaded), signedOff: Boolean(l.signedOff) }),
    artifacts: attachments.map((a, idx) => ({ fid: a.fid || `fid_${id}_${idx + 1}`, originalName: a.name || `attachment_${idx + 1}`, ext: sniffExtFromNameOrBytes(a), renamedName: null, sha256: a.sha256 || null, present: a.present !== false, archived: false, revision: Number(a.revision || 1) })),
    archiveStatus: 'none', archiveFolder: null, archiveMissingItems: [], caseRootBound: Boolean(caseRootBound),
    notificationStatus: 'none', notificationReceipts: [], destinations: [...destinations],
    claim: null, signOffVersion: 0, signOffReceipt: null, createdAt: nowIso, updatedAt: nowIso,
  }
}

function submitNoticeImpl(store, caseLookup, rawParams = {}) {
  const params = { owner: 'local-owner', rawSms: '', receivedAt: new Date().toISOString(), eventId: null, caseNumbers: null, partyNames: [], links: null, sourceIds: [], attachments: [], destinations: [], caseRootBound: true, ...rawParams }
  const state = store.loadState(), receivedMs = Date.parse(params.receivedAt) || Date.now()
  const { current: contentBucketSha, lookup } = buildContentBucketKeys(String(params.rawSms), receivedMs)
  const sig = sourceSignature(params.sourceIds, params.attachments)
  const dup = state.notices.find((n) => (params.eventId && n.eventId === params.eventId) || (n.owner === params.owner && lookup.includes(n.contentBucketSha) && n.sourceSignature === sig))
  if (dup) return { ok: true, duplicate: true, created: false, notice: dup }
  const extracted = extractFromSms(params.rawSms)
  const useCaseNumbers = Array.isArray(params.caseNumbers) ? params.caseNumbers.map(normalizeCaseNo) : extracted.caseNumbers
  const useLinks = Array.isArray(params.links) ? params.links : extracted.links
  const candidates = rankCaseCandidates({ caseNumbers: useCaseNumbers, partyNames: params.partyNames, cases: caseLookup() })
  const id = 'ntc_' + randomUUID().slice(0, 12)
  const notice = buildNoticeRecord(id, params, receivedMs, contentBucketSha, sig, useCaseNumbers, useLinks, candidates)
  state.notices.push(notice)
  state.logs.push({ at: notice.updatedAt, noticeId: id, eventId: notice.eventId, action: 'created', owner: notice.owner })
  store.saveState(state)
  return { ok: true, duplicate: false, created: true, notice }
}

function claimNoticeImpl(store, id, { caseId, actorId = 'local-owner', legalServiceDateCandidate } = {}) {
  const state = store.loadState(), n = state.notices.find((x) => x.id === String(id ?? ''))
  if (!n) throw noticeErr('送达记录不存在', 'notice_not_found', 404)
  if (!caseId) throw noticeErr('必须明确选择归属案件 caseId', 'case_id_required', 400)
  n.claim = { caseId: String(caseId), actorId: String(actorId), claimedAt: new Date().toISOString(), legalServiceDateCandidate: legalServiceDateCandidate || n.legalServiceDateCandidate || null, legalServiceConfirmed: false }
  n.stage = 'renaming'; n.status = 'renaming'; n.updatedAt = new Date().toISOString()
  state.logs.push({ at: n.updatedAt, noticeId: n.id, action: 'claimed', actorId: String(actorId), caseId: String(caseId) })
  store.saveState(state)
  return { ok: true, notice: n }
}

function submitCaptchaImpl(store, id, { linkId, round, answer, actorId = 'local-owner' } = {}) {
  const state = store.loadState(), n = state.notices.find((x) => x.id === String(id ?? ''))
  if (!n) throw noticeErr('送达记录不存在', 'notice_not_found', 404)
  if (n.owner !== actorId && n.claim?.actorId !== actorId) throw noticeErr('验证码输入绑定当前提交人', 'captcha_actor_mismatch', 403)
  const lnk = n.links.find((l) => l.id === String(linkId))
  if (!lnk) throw noticeErr('链接子任务不存在', 'link_not_found', 404)
  if (Number(round) !== Number(lnk.captchaRound)) throw noticeErr(`验证码轮次不匹配（期望 ${lnk.captchaRound}，收到 ${round}），旧答案已拒收`, 'captcha_round_stale', 409)
  if (!String(answer ?? '').trim()) throw noticeErr('验证码答案不能为空', 'captcha_empty', 400)
  lnk.captchaPending = false; lnk.captchaAnsweredAt = new Date().toISOString(); n.updatedAt = new Date().toISOString()
  store.saveState(state)
  return { ok: true, linkId: lnk.id, round: lnk.captchaRound, accepted: true }
}

function signOffNoticeImpl(store, id, { actorId = 'local-owner', expectedVersion } = {}) {
  const state = store.loadState(), n = state.notices.find((x) => x.id === String(id ?? ''))
  if (!n) throw noticeErr('送达记录不存在', 'notice_not_found', 404)
  if (n.signOffReceipt) return { ok: true, duplicate: true, receipt: n.signOffReceipt, notice: n }
  if (expectedVersion !== undefined && Number(expectedVersion) !== Number(n.signOffVersion)) throw noticeErr('签收版本冲突', 'version_conflict', 409)
  n.signOffVersion += 1; n.legalServiceConfirmed = true
  n.signOffReceipt = { id: 'sig_' + randomUUID().slice(0, 10), actorId: String(actorId), signedAt: new Date().toISOString(), version: n.signOffVersion }
  for (const l of n.links) if (l.downloaded) l.signedOff = true
  n.updatedAt = new Date().toISOString()
  state.logs.push({ at: n.updatedAt, noticeId: n.id, action: 'signed_off', actorId: String(actorId) })
  store.saveState(state)
  return { ok: true, duplicate: false, receipt: n.signOffReceipt, notice: n }
}

export function createIncomingNoticesService({ dataDir, caseLookup = () => [], downloader = null, notifier = null, archiveWriter = null, renameHelper = null } = {}) {
  const storeDir = join(resolve(dataDir), 'incoming-notices'), storePath = join(storeDir, 'notices.json')
  mkdirSync(storeDir, { recursive: true })
  const archiveLocks = new Set()
  const loadState = () => {
    if (!existsSync(storePath)) return { notices: [], logs: [], notifications: [] }
    try {
      const p = JSON.parse(readFileSync(storePath, 'utf8'))
      return { notices: Array.isArray(p?.notices) ? p.notices : [], logs: Array.isArray(p?.logs) ? p.logs : [], notifications: Array.isArray(p?.notifications) ? p.notifications : [] }
    } catch { return { notices: [], logs: [], notifications: [] } }
  }
  const saveState = (state) => {
    mkdirSync(storeDir, { recursive: true })
    const tmp = storePath + '.tmp'
    writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
    renameSync(tmp, storePath)
  }
  const store = { loadState, saveState }
  const pipelineDeps = { loadState, saveState, archiveLocks, storeDir, downloader, notifier, archiveWriter, renameHelper }
  return {
    states: COURT_SMS_STATES, storePath,
    submitNotice: (params) => submitNoticeImpl(store, caseLookup, params),
    listNotices: ({ actorId = 'local-owner', includeClaimed = true } = {}) => loadState().notices.filter((n) => !n.claim ? n.owner === actorId : includeClaimed ? (n.owner === actorId || n.claim.actorId === actorId) : false),
    getNotice(id, { actorId } = {}) {
      const n = loadState().notices.find((x) => x.id === String(id ?? ''))
      if (!n) return null
      if (!n.claim && actorId && n.owner !== actorId) throw noticeErr('无权查看他人未认案送达记录', 'notice_forbidden', 403)
      return n
    },
    claimNotice: (id, opts) => claimNoticeImpl(store, id, opts),
    submitCaptchaAnswer: (id, opts) => submitCaptchaImpl(store, id, opts),
    signOffNotice: (id, opts) => signOffNoticeImpl(store, id, opts),
    setStage(id, stage, extra = {}) {
      if (!COURT_SMS_STATES.includes(stage)) throw noticeErr(`非法状态: ${stage}`, 'invalid_state', 400)
      const state = loadState(), n = state.notices.find((x) => x.id === String(id ?? ''))
      if (!n) throw noticeErr('送达记录不存在', 'notice_not_found', 404)
      n.stage = stage; n.status = stage; Object.assign(n, extra); n.updatedAt = new Date().toISOString()
      saveState(state); return n
    },
    processPipeline: (id, opts) => processNoticePipeline(pipelineDeps, id, opts),
    dryRunRecovery: (id) => buildDryRunRecovery(loadState, id),
    getStats: () => { const s = loadState(); return { noticeCount: s.notices.length, logCount: s.logs.length, notificationCount: s.notifications.length } },
  }
}

export function mountIncomingNotices(ctx, opts = {}) {
  const service = createIncomingNoticesService(opts)
  const actorOf = (req) => req.headers.get('x-juscite-actor') || 'local-owner'
  const route = (path, methods, fn) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-cases' + path, methods, requestBody: 'buffered',
    async fetch(request) {
      const reply = (val, status = 200) => request.method === 'HEAD' ? new Response(null, { status, headers: NO_STORE_HEADERS }) : Response.json(val, { status, headers: NO_STORE_HEADERS })
      try {
        const input = request.method === 'POST' ? await request.json() : Object.fromEntries(queryOf(request))
        return reply(await fn(input, actorOf(request), request), 200)
      } catch (err) { return reply({ ok: false, code: err?.code || 'incoming_notice_error', error: err?.message || 'error' }, err?.status || 400) }
    },
  }))
  route('/incoming-notices', ['POST'], async (input, actorId) => service.submitNotice({ ...input, owner: input?.owner || actorId }))
  route('/incoming-notices/list', ['GET', 'HEAD'], async (q, actorId) => ({ ok: true, notices: service.listNotices({ actorId, includeClaimed: q?.includeClaimed !== 'false' }) }))
  route('/incoming-notices/get', ['GET', 'HEAD'], async (q, actorId) => {
    const notice = service.getNotice(q?.id, { actorId })
    if (!notice) throw noticeErr('送达记录不存在', 'notice_not_found', 404)
    return { ok: true, notice }
  })
  route('/incoming-notices/claim', ['POST'], async (input, actorId) => service.claimNotice(input?.id, { ...input, actorId }))
  route('/incoming-notices/sign-off', ['POST'], async (input, actorId) => service.signOffNotice(input?.id, { ...input, actorId }))
  route('/incoming-notices/captcha', ['POST'], async (input, actorId) => service.submitCaptchaAnswer(input?.id, { ...input, actorId }))
  route('/incoming-notices/retry', ['POST'], async (input) => service.processPipeline(input?.id, { onlyIncomplete: true }))
  route('/incoming-notices/dry-run', ['POST'], async (input) => service.dryRunRecovery(input?.id))
  return service
}
