/**
 * 法院送达全闭环编排（10 态状态机 / 600s 桶去重 / 多候选排序 / 归档 partial / dry-run 恢复）。
 *
 * 来源仓库：element-templatesHybridSystem（MIT + 附加限制条款 · ADDITIONAL RESTRICTIONS，2026-11-29 起适用，见 upstream/element-templates/LICENSE.txt）
 * 原路径：automation/models/court_sms.py, automation/services/sms/{court_sms_delivery_dedup,case_matcher,court_sms_service,document_renamer,case_folder_archive_service,sms_notification_service}.py, message_hub/services/inbox_sms_bridge.py
 *
 * 固定适配（P11-W55 / A0418）：
 *   - 保留原 10 态：pending/parsing/downloading/download_failed/matching/pending_manual/renaming/notifying/completed/failed
 *   - 未认案列表严格按 owner（提交人）隔离
 *   - 600s 时间窗桶 SHA-256 重复检测（当前桶 + 上一桶），真实来源 ID / 附件 FID 区分同文不同材料
 *   - 每链接独立子任务与重试仅未完成项；下载与签收分离，重复签收幂等不重执行
 *   - 多候选全量返回带理由（禁止选最大 ID 或自动认已结案）
 *   - 归档同 eventId 互斥一次落卷，缺件标 partial（重试只补缺件），归档与通知状态解耦
 *   - dry-run 恢复计划逐项可观察，不重复外发，不复用跨轮旧验证码答案
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'

export const COURT_SMS_STATES = Object.freeze([
  'pending',
  'parsing',
  'downloading',
  'download_failed',
  'matching',
  'pending_manual',
  'renaming',
  'notifying',
  'completed',
  'failed',
])

export const DUPLICATE_WINDOW_SECONDS = 600

function normalizeCaseNo(raw) {
  return String(raw ?? '').replace(/\s+/g, '').replaceAll('（', '(').replaceAll('）', ')')
}

function bucketIndex(tsMs) {
  return Math.floor((Number(tsMs) / 1000) / DUPLICATE_WINDOW_SECONDS)
}

function hashBucketContent(bucket, content) {
  return createHash('sha256').update(`${bucket}|${content}`).digest('hex')
}

export function buildContentBucketKeys(content, receivedAtMs) {
  const b = bucketIndex(receivedAtMs)
  return {
    current: hashBucketContent(b, content),
    lookup: [hashBucketContent(b, content), hashBucketContent(b - 1, content)],
  }
}

function detectCaseType(caseNo) {
  if (!caseNo) return null
  if (caseNo.includes('刑')) return 'criminal'
  if (caseNo.includes('行')) return 'administrative'
  if (caseNo.includes('民')) return 'civil'
  return null
}

function detectCaseStage(caseNo) {
  if (!caseNo) return null
  if (caseNo.includes('执') && !caseNo.includes('执保')) return 'enforcement'
  if (caseNo.includes('终')) return 'second_trial'
  if (caseNo.includes('初')) return 'first_trial'
  return null
}

/** 案号精确 + 当事人双向 + 审级/类型匹配；返回全部候选（不取最大 ID/首项）。 */
export function rankCaseCandidates({ caseNumbers = [], partyNames = [], cases = [] } = {}) {
  const normNums = new Set(caseNumbers.map(normalizeCaseNo).filter(Boolean))
  const inputParties = new Set(partyNames.map((p) => String(p ?? '').trim()).filter(Boolean))
  let targetType = null
  let targetStage = null
  let targetBankruptcy = false
  for (const n of normNums) {
    targetType = targetType || detectCaseType(n)
    targetStage = targetStage || detectCaseStage(n)
    targetBankruptcy = targetBankruptcy || n.includes('破')
  }
  const out = []
  for (const c of cases || []) {
    const cno = normalizeCaseNo(c.case_no || c.caseNo || '')
    const cParties = new Set((c.parties || []).map((p) => String(p ?? '').trim()).filter(Boolean))
    const status = String(c.status || 'active').toLowerCase()
    const cType = String(c.case_type || c.caseType || '')
    const cStage = String(c.stage || c.current_stage || '')
    const title = String(c.name || c.title || '')
    const reasons = []
    let score = 0
    if (cno && normNums.has(cno)) { reasons.push('case_number_exact'); score += 100 }
    if (inputParties.size && cParties.size) {
      const aSubB = [...cParties].every((p) => inputParties.has(p))
      const bSubA = [...inputParties].every((p) => cParties.has(p))
      if (aSubB && bSubA) { reasons.push('parties_exact_bidirectional'); score += 60 }
      else if ([...inputParties].some((p) => cParties.has(p))) { reasons.push('parties_partial_overlap'); score += 30 }
    }
    if (targetBankruptcy && title.includes('破产')) { reasons.push('bankruptcy_feature'); score += 15 }
    if (targetType && cType && targetType === cType) { reasons.push(`type_match:${targetType}`); score += 10 }
    if (targetStage && cStage && targetStage === cStage) { reasons.push(`stage_match:${targetStage}`); score += 10 }
    if (!reasons.length) continue
    if (status === 'closed') reasons.push('case_closed_requires_manual')
    out.push({
      caseId: String(c.id),
      title,
      caseNo: c.case_no || c.caseNo || '',
      status,
      stage: cStage,
      caseType: cType,
      score,
      reasons,
      autoSelectable: false,
    })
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
  if (['.pdf', '.docx', '.doc', '.jpg', '.jpeg', '.png', '.bmp'].includes(origExt)) return origExt
  return '.bin'
}

export function createIncomingNoticesService({
  dataDir,
  caseLookup = () => [],
  downloader = null,
  notifier = null,
  archiveWriter = null,
  renameHelper = null,
} = {}) {
  const storeDir = join(resolve(dataDir), 'incoming-notices')
  const storePath = join(storeDir, 'notices.json')
  mkdirSync(storeDir, { recursive: true })
  const archiveLocks = new Set()

  function loadState() {
    if (!existsSync(storePath)) return { notices: [], logs: [], notifications: [] }
    try {
      const p = JSON.parse(readFileSync(storePath, 'utf8'))
      return {
        notices: Array.isArray(p?.notices) ? p.notices : [],
        logs: Array.isArray(p?.logs) ? p.logs : [],
        notifications: Array.isArray(p?.notifications) ? p.notifications : [],
      }
    } catch {
      return { notices: [], logs: [], notifications: [] }
    }
  }

  function saveState(state) {
    mkdirSync(storeDir, { recursive: true })
    const tmp = storePath + '.tmp'
    writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
    renameSync(tmp, storePath)
  }

  function sourceSignature(sourceIds = [], attachments = []) {
    const ids = [...new Set(sourceIds.map(String).filter(Boolean))].sort()
    const atts = attachments
      .map((a) => `${a.fid || ''}:${a.sha256 || ''}:${a.name || ''}`)
      .sort()
    return JSON.stringify({ ids, atts })
  }

  function extractFromSms(rawSms) {
    const text = String(rawSms ?? '')
    const caseMatches = text.match(/[（(]\s*\d{4}\s*[）)]\s*[\u4e00-\u9fa5]{1,3}\s*\d{2,6}\s*[\u4e00-\u9fa5]{1,4}\s*\d+\s*号/g) || []
    const urlMatches = text.match(/https?:\/\/[^\s<>'"，。；、）)]+/gi) || []
    return {
      caseNumbers: [...new Set(caseMatches.map(normalizeCaseNo))],
      links: urlMatches.map((u) => u.replace(/[.,;:!?]+$/, '')),
    }
  }

  function submitNotice({
    owner = 'local-owner',
    rawSms = '',
    receivedAt = new Date().toISOString(),
    eventId = null,
    caseNumbers = null,
    partyNames = [],
    links = null,
    sourceIds = [],
    attachments = [],
    destinations = [],
    caseRootBound = true,
  } = {}) {
    const state = loadState()
    const receivedMs = Date.parse(receivedAt) || Date.now()
    const { current: contentBucketSha, lookup } = buildContentBucketKeys(String(rawSms), receivedMs)
    const sig = sourceSignature(sourceIds, attachments)

    // 真实重复判定：同内容桶 + 同来源/附件集合（或同 eventId），不吞独立材料/不同附件/不同账号
    const dup = state.notices.find((n) => {
      if (eventId && n.eventId === eventId) return true
      if (n.owner !== owner) return false
      if (!lookup.includes(n.contentBucketSha)) return false
      return n.sourceSignature === sig
    })
    if (dup) {
      return { ok: true, duplicate: true, created: false, notice: dup }
    }

    const extracted = extractFromSms(rawSms)
    const useCaseNumbers = Array.isArray(caseNumbers) ? caseNumbers.map(normalizeCaseNo) : extracted.caseNumbers
    const useLinks = Array.isArray(links) ? links : extracted.links
    const candidates = rankCaseCandidates({
      caseNumbers: useCaseNumbers,
      partyNames,
      cases: caseLookup(),
    })

    const id = 'ntc_' + randomUUID().slice(0, 12)
    const notice = {
      id,
      eventId: eventId || 'evt_' + randomUUID().slice(0, 12),
      owner: String(owner),
      rawSms: String(rawSms),
      receivedAt: new Date(receivedMs).toISOString(),
      legalServiceConfirmed: false,
      legalServiceDateCandidate: new Date(receivedMs).toISOString().slice(0, 10),
      contentBucketSha,
      sourceSignature: sig,
      sourceIds: [...sourceIds],
      parsed: { caseNumbers: useCaseNumbers, partyNames: [...partyNames] },
      stage: candidates.length ? 'pending_manual' : 'matching',
      status: candidates.length ? 'pending_manual' : 'matching',
      candidates,
      links: useLinks.map((l, idx) => (typeof l === 'string'
        ? { id: `lnk_${idx + 1}`, url: l, status: 'pending', captchaRound: 0, captchaPending: false, lastError: null, downloaded: false, signedOff: false }
        : {
            id: l.id || `lnk_${idx + 1}`,
            url: l.url || '',
            status: l.status || 'pending',
            captchaRound: Number(l.captchaRound || 0),
            captchaPending: Boolean(l.captchaPending),
            lastError: l.lastError || null,
            downloaded: Boolean(l.downloaded),
            signedOff: Boolean(l.signedOff),
          })),
      artifacts: attachments.map((a, idx) => ({
        fid: a.fid || `fid_${id}_${idx + 1}`,
        originalName: a.name || `attachment_${idx + 1}`,
        ext: sniffExtFromNameOrBytes(a),
        renamedName: null,
        sha256: a.sha256 || null,
        present: a.present !== false,
        archived: false,
        revision: Number(a.revision || 1),
      })),
      archiveStatus: 'none',
      archiveFolder: null,
      archiveMissingItems: [],
      caseRootBound: Boolean(caseRootBound),
      notificationStatus: 'none',
      notificationReceipts: [],
      destinations: [...destinations],
      claim: null,
      signOffVersion: 0,
      signOffReceipt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }

    state.notices.push(notice)
    state.logs.push({ at: notice.updatedAt, noticeId: id, eventId: notice.eventId, action: 'created', owner: notice.owner })
    saveState(state)
    return { ok: true, duplicate: false, created: true, notice }
  }

  function listNotices({ actorId = 'local-owner', includeClaimed = true } = {}) {
    const state = loadState()
    return state.notices.filter((n) => {
      if (!n.claim) return n.owner === actorId // 未认案严格按提交人隔离
      return includeClaimed ? (n.owner === actorId || n.claim.actorId === actorId) : false
    })
  }

  function getNotice(id, { actorId } = {}) {
    const state = loadState()
    const n = state.notices.find((x) => x.id === String(id ?? ''))
    if (!n) return null
    if (!n.claim && actorId && n.owner !== actorId) {
      throw Object.assign(new Error('无权查看他人未认案送达记录'), { code: 'notice_forbidden', status: 403 })
    }
    return n
  }

  function claimNotice(id, { caseId, actorId = 'local-owner', legalServiceDateCandidate } = {}) {
    const state = loadState()
    const n = state.notices.find((x) => x.id === String(id ?? ''))
    if (!n) throw Object.assign(new Error('送达记录不存在'), { code: 'notice_not_found', status: 404 })
    if (!caseId) throw Object.assign(new Error('必须明确选择归属案件 caseId'), { code: 'case_id_required', status: 400 })
    n.claim = {
      caseId: String(caseId),
      actorId: String(actorId),
      claimedAt: new Date().toISOString(),
      legalServiceDateCandidate: legalServiceDateCandidate || n.legalServiceDateCandidate || null,
      legalServiceConfirmed: false,
    }
    n.stage = 'renaming'
    n.status = 'renaming'
    n.updatedAt = new Date().toISOString()
    state.logs.push({ at: n.updatedAt, noticeId: n.id, action: 'claimed', actorId: String(actorId), caseId: String(caseId) })
    saveState(state)
    return { ok: true, notice: n }
  }

  function submitCaptchaAnswer(id, { linkId, round, answer, actorId = 'local-owner' } = {}) {
    const state = loadState()
    const n = state.notices.find((x) => x.id === String(id ?? ''))
    if (!n) throw Object.assign(new Error('送达记录不存在'), { code: 'notice_not_found', status: 404 })
    if (n.owner !== actorId && n.claim?.actorId !== actorId) {
      throw Object.assign(new Error('验证码输入绑定当前提交人'), { code: 'captcha_actor_mismatch', status: 403 })
    }
    const lnk = n.links.find((l) => l.id === String(linkId))
    if (!lnk) throw Object.assign(new Error('链接子任务不存在'), { code: 'link_not_found', status: 404 })
    if (Number(round) !== Number(lnk.captchaRound)) {
      throw Object.assign(new Error(`验证码轮次不匹配（期望 ${lnk.captchaRound}，收到 ${round}），旧答案已拒收`), { code: 'captcha_round_stale', status: 409 })
    }
    const val = String(answer ?? '').trim()
    if (!val) throw Object.assign(new Error('验证码答案不能为空'), { code: 'captcha_empty', status: 400 })
    lnk.captchaPending = false
    lnk.captchaAnsweredAt = new Date().toISOString()
    // 答案绝不落盘进状态表或日志
    n.updatedAt = new Date().toISOString()
    saveState(state)
    return { ok: true, linkId: lnk.id, round: lnk.captchaRound, accepted: true }
  }

  /** 下载与签收分离；重复签收幂等返回现有回执，不重执行。 */
  function signOffNotice(id, { actorId = 'local-owner', expectedVersion } = {}) {
    const state = loadState()
    const n = state.notices.find((x) => x.id === String(id ?? ''))
    if (!n) throw Object.assign(new Error('送达记录不存在'), { code: 'notice_not_found', status: 404 })
    if (n.signOffReceipt) {
      return { ok: true, duplicate: true, receipt: n.signOffReceipt, notice: n }
    }
    if (expectedVersion !== undefined && Number(expectedVersion) !== Number(n.signOffVersion)) {
      throw Object.assign(new Error('签收版本冲突'), { code: 'version_conflict', status: 409 })
    }
    n.signOffVersion += 1
    n.legalServiceConfirmed = true
    n.signOffReceipt = {
      id: 'sig_' + randomUUID().slice(0, 10),
      actorId: String(actorId),
      signedAt: new Date().toISOString(),
      version: n.signOffVersion,
    }
    for (const l of n.links) {
      if (l.downloaded) l.signedOff = true
    }
    n.updatedAt = new Date().toISOString()
    state.logs.push({ at: n.updatedAt, noticeId: n.id, action: 'signed_off', actorId: String(actorId) })
    saveState(state)
    return { ok: true, duplicate: false, receipt: n.signOffReceipt, notice: n }
  }

  /** 模拟/注入中断状态用于恢复验证与测试。 */
  function setStage(id, stage, extra = {}) {
    if (!COURT_SMS_STATES.includes(stage)) {
      throw Object.assign(new Error(`非法状态: ${stage}`), { code: 'invalid_state', status: 400 })
    }
    const state = loadState()
    const n = state.notices.find((x) => x.id === String(id ?? ''))
    if (!n) throw Object.assign(new Error('送达记录不存在'), { code: 'notice_not_found', status: 404 })
    n.stage = stage
    n.status = stage
    Object.assign(n, extra)
    n.updatedAt = new Date().toISOString()
    saveState(state)
    return n
  }

  async function processPipeline(id, { onlyIncomplete = true } = {}) {
    const pre = loadState()
    const target = pre.notices.find((x) => x.id === String(id ?? ''))
    if (!target) throw Object.assign(new Error('送达记录不存在'), { code: 'notice_not_found', status: 404 })
    const lockKey = target.eventId
    if (archiveLocks.has(lockKey)) {
      return { ok: true, skippedConcurrent: true, notice: target }
    }
    archiveLocks.add(lockKey)
    try {
      const state = loadState()
      const n = state.notices.find((x) => x.id === String(id ?? ''))
      if (!n) throw Object.assign(new Error('送达记录不存在'), { code: 'notice_not_found', status: 404 })

      // 1) 下载（仅重试未完成链接；已完成/已签收不重下不重签；缺下载器时具名 503 不冒充 completed）
      const hasIncompleteLinks = n.links.some((lnk) => !lnk.downloaded && lnk.status !== 'completed')
      if (hasIncompleteLinks && typeof downloader !== 'function') {
        throw Object.assign(new Error('法院送达文书下载通道未配置'), {
          code: 'notice_downloader_unconfigured',
          status: 503,
        })
      }
      if (typeof downloader === 'function' && n.links.length) {
        for (const lnk of n.links) {
          if (onlyIncomplete && (lnk.downloaded || lnk.status === 'completed')) continue
          const res = await downloader({ notice: n, link: lnk })
          if (res?.status === 'captcha_required') {
            lnk.status = 'captcha_required'
            lnk.captchaPending = true
            lnk.captchaRound = Number(lnk.captchaRound || 0) + 1
            lnk.lastError = res.message || '需要人工验证码'
          } else if (res?.ok) {
            lnk.status = 'completed'
            lnk.downloaded = true
            lnk.captchaPending = false
            lnk.lastError = null
          } else {
            lnk.status = 'failed'
            lnk.lastError = res?.error || 'download_failed'
          }
        }
      }

      // 2) 命名（保持真实扩展名，绝不伪造 .pdf）
      for (const art of n.artifacts) {
        if (!art.present) continue
        if (!art.renamedName) {
          const proposed = typeof renameHelper === 'function'
            ? renameHelper({ notice: n, artifact: art })
            : `${n.parsed.caseNumbers[0] || n.eventId}_${art.originalName}`
          const pExt = extname(proposed).toLowerCase()
          art.renamedName = pExt === art.ext ? proposed : proposed.replace(/\.[^.]+$/, '') + art.ext
        }
      }

      // 3) 归档（同 eventId 一次落卷，缺件标 partial，不建 _2 重复目录）
      const missing = n.artifacts.filter((a) => !a.present).map((a) => a.originalName)
      n.archiveMissingItems = missing
      if (!n.caseRootBound) {
        n.archiveStatus = 'pending_binding'
      } else {
        if (!n.archiveFolder) {
          const folder = join(storeDir, 'archive', n.eventId)
          if (typeof archiveWriter === 'function') {
            await archiveWriter({ notice: n, folder, missing })
          }
          n.archiveFolder = folder
        }
        for (const art of n.artifacts) {
          if (art.present) art.archived = true
        }
        n.archiveStatus = missing.length > 0 ? 'partial' : 'archived'
      }

      // 4) 通知（解耦归档状态！仅发明确启用目的地；unknown 不自动重发；缺通知通道具名 503）
      const hasUnsentDestinations = n.destinations.some((dest) => {
        const existing = n.notificationReceipts.find((r) => r.destination === dest)
        return !existing || (existing.status !== 'sent' && existing.status !== 'unknown')
      })
      if (hasUnsentDestinations && typeof notifier !== 'function') {
        throw Object.assign(new Error('法院送达外部通知通道未配置'), {
          code: 'notice_notifier_unconfigured',
          status: 503,
        })
      }
      if (n.destinations.length && typeof notifier === 'function') {
        n.stage = 'notifying'
        n.status = 'notifying'
        let anyFailed = false
        let anyUnknown = false
        for (const dest of n.destinations) {
          const existing = n.notificationReceipts.find((r) => r.destination === dest)
          if (existing && (existing.status === 'sent' || existing.status === 'unknown')) {
            if (existing.status === 'unknown') anyUnknown = true
            continue
          }
          try {
            const nr = await notifier({ notice: n, destination: dest })
            const st = nr?.status || (nr?.ok ? 'sent' : 'failed')
            const rec = { destination: dest, status: st, receiptId: nr?.receiptId || null, at: new Date().toISOString(), error: nr?.error || null }
            if (existing) Object.assign(existing, rec)
            else n.notificationReceipts.push(rec)
            if (st === 'failed') anyFailed = true
            if (st === 'unknown') anyUnknown = true
            state.notifications.push({ noticeId: n.id, eventId: n.eventId, destination: dest, status: st, at: rec.at })
          } catch (err) {
            anyFailed = true
            const rec = { destination: dest, status: 'failed', receiptId: null, at: new Date().toISOString(), error: err?.message || 'notify_error' }
            if (existing) Object.assign(existing, rec)
            else n.notificationReceipts.push(rec)
          }
        }
        n.notificationStatus = anyUnknown ? 'unknown' : anyFailed ? 'failed' : 'sent'
      }

      const linksPending = n.links.some((l) => !l.downloaded && l.status !== 'completed')
      if (linksPending) {
        n.stage = 'download_failed'
        n.status = 'download_failed'
      } else if (n.archiveStatus === 'partial' || n.notificationStatus === 'failed' || n.notificationStatus === 'unknown') {
        n.stage = n.notificationStatus === 'failed' || n.notificationStatus === 'unknown' ? 'notifying' : 'renaming'
        n.status = 'pending_manual'
      } else {
        n.stage = 'completed'
        n.status = 'completed'
      }
      n.updatedAt = new Date().toISOString()
      saveState(state)
      return { ok: true, notice: n }
    } finally {
      archiveLocks.delete(lockKey)
    }
  }

  function dryRunRecovery(id) {
    const state = loadState()
    const n = state.notices.find((x) => x.id === String(id ?? ''))
    if (!n) throw Object.assign(new Error('送达记录不存在'), { code: 'notice_not_found', status: 404 })
    const plan = []
    if (n.stage === 'parsing') {
      plan.push({ step: 'parse', action: 'reparse_sms', reason: '解析阶段中断，幂等重解析' })
    }
    for (const lnk of n.links) {
      if (lnk.downloaded) {
        plan.push({ step: 'download', linkId: lnk.id, action: 'skip_completed', reason: '已完成下载，不重复下载或签收' })
      } else if (lnk.captchaPending) {
        plan.push({ step: 'download', linkId: lnk.id, action: 'await_new_captcha_round', reason: '等待新轮次人工验证码，旧答案不跨轮' })
      } else {
        plan.push({ step: 'download', linkId: lnk.id, action: 'retry_link', reason: '仅重试未完成链接' })
      }
    }
    const missingArts = n.artifacts.filter((a) => !a.present)
    if (missingArts.length) {
      plan.push({ step: 'archive', action: 'fill_missing_only', missing: missingArts.map((a) => a.originalName), reason: '归档 partial 仅补缺件，不建 _2 目录' })
    }
    for (const dest of n.destinations) {
      const rec = n.notificationReceipts.find((r) => r.destination === dest)
      if (rec?.status === 'sent') {
        plan.push({ step: 'notify', destination: dest, action: 'skip_sent', reason: '已送达回执存在，禁止重复外发' })
      } else if (rec?.status === 'unknown') {
        plan.push({ step: 'notify', destination: dest, action: 'manual_verify_unknown', reason: '外部回执 unknown，待人工核对不自动重发' })
      } else {
        plan.push({ step: 'notify', destination: dest, action: 'send_notification', reason: '未发出，恢复后发送' })
      }
    }
    return {
      ok: true,
      dryRun: true,
      noticeId: n.id,
      currentStage: n.stage,
      currentStatus: n.status,
      willSendDuplicate: false,
      reusesOldCaptcha: false,
      plan,
    }
  }

  function getStats() {
    const state = loadState()
    return { noticeCount: state.notices.length, logCount: state.logs.length, notificationCount: state.notifications.length }
  }

  return {
    states: COURT_SMS_STATES,
    submitNotice,
    listNotices,
    getNotice,
    claimNotice,
    submitCaptchaAnswer,
    signOffNotice,
    setStage,
    processPipeline,
    dryRunRecovery,
    getStats,
    storePath,
  }
}

export function mountIncomingNotices(ctx, { dataDir, caseLookup, downloader, notifier, archiveWriter, renameHelper } = {}) {
  const service = createIncomingNoticesService({ dataDir, caseLookup, downloader, notifier, archiveWriter, renameHelper })
  const actorOf = (req) => req.headers.get('x-juscite-actor') || 'local-owner'
  const route = (path, methods, fn) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-cases' + path,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      const headers = { 'cache-control': 'no-store' }
      const reply = (val, status = 200) => request.method === 'HEAD'
        ? new Response(null, { status, headers })
        : Response.json(val, { status, headers })
      try {
        const url = new URL(request.url)
        const input = request.method === 'POST' ? await request.json() : Object.fromEntries(url.searchParams)
        return reply(await fn(input, actorOf(request), request), 200)
      } catch (err) {
        return reply({ ok: false, code: err?.code || 'incoming_notice_error', error: err?.message || 'error' }, err?.status || 400)
      }
    },
  }))
  route('/incoming-notices', ['POST'], async (input, actorId) => service.submitNotice({ ...input, owner: input?.owner || actorId }))
  route('/incoming-notices/list', ['GET', 'HEAD'], async (q, actorId) => ({
    ok: true,
    notices: service.listNotices({ actorId, includeClaimed: q?.includeClaimed !== 'false' }),
  }))
  route('/incoming-notices/get', ['GET', 'HEAD'], async (q, actorId) => {
    const notice = service.getNotice(q?.id, { actorId })
    if (!notice) throw Object.assign(new Error('送达记录不存在'), { code: 'notice_not_found', status: 404 })
    return { ok: true, notice }
  })
  route('/incoming-notices/claim', ['POST'], async (input, actorId) => service.claimNotice(input?.id, { ...input, actorId }))
  route('/incoming-notices/sign-off', ['POST'], async (input, actorId) => service.signOffNotice(input?.id, { ...input, actorId }))
  route('/incoming-notices/captcha', ['POST'], async (input, actorId) => service.submitCaptchaAnswer(input?.id, { ...input, actorId }))
  route('/incoming-notices/retry', ['POST'], async (input) => await service.processPipeline(input?.id, { onlyIncomplete: true }))
  route('/incoming-notices/dry-run', ['POST'], async (input) => service.dryRunRecovery(input?.id))
  return service
}
