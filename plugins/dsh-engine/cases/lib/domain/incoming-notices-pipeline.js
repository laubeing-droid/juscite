import { extname, join } from 'node:path'

const noticeErr = (message, code, status = 400) => Object.assign(new Error(message), { code, status })

async function runDownloads(n, downloader, onlyIncomplete) {
  const hasIncompleteLinks = n.links.some((lnk) => !lnk.downloaded && lnk.status !== 'completed')
  if (hasIncompleteLinks && typeof downloader !== 'function') {
    throw noticeErr('法院送达文书下载通道未配置', 'notice_downloader_unconfigured', 503)
  }
  if (typeof downloader !== 'function' || !n.links.length) return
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

function renameArtifacts(n, renameHelper) {
  for (const art of n.artifacts) {
    if (!art.present || art.renamedName) continue
    const proposed = typeof renameHelper === 'function'
      ? renameHelper({ notice: n, artifact: art })
      : `${n.parsed.caseNumbers[0] || n.eventId}_${art.originalName}`
    const pExt = extname(proposed).toLowerCase()
    art.renamedName = pExt === art.ext ? proposed : proposed.replace(/\.[^.]+$/, '') + art.ext
  }
}

async function archiveArtifacts(n, storeDir, archiveWriter) {
  const missing = n.artifacts.filter((a) => !a.present).map((a) => a.originalName)
  n.archiveMissingItems = missing
  if (!n.caseRootBound) { n.archiveStatus = 'pending_binding'; return }
  if (!n.archiveFolder) {
    const folder = join(storeDir, 'archive', n.eventId)
    if (typeof archiveWriter === 'function') await archiveWriter({ notice: n, folder, missing })
    n.archiveFolder = folder
  }
  for (const art of n.artifacts) if (art.present) art.archived = true
  n.archiveStatus = missing.length > 0 ? 'partial' : 'archived'
}

async function sendNotifications(n, state, notifier) {
  const hasUnsent = n.destinations.some((dest) => {
    const existing = n.notificationReceipts.find((r) => r.destination === dest)
    return !existing || (existing.status !== 'sent' && existing.status !== 'unknown')
  })
  if (hasUnsent && typeof notifier !== 'function') throw noticeErr('法院送达外部通知通道未配置', 'notice_notifier_unconfigured', 503)
  if (!n.destinations.length || typeof notifier !== 'function') return
  n.stage = 'notifying'; n.status = 'notifying'
  let anyFailed = false, anyUnknown = false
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
      if (existing) Object.assign(existing, rec); else n.notificationReceipts.push(rec)
      if (st === 'failed') anyFailed = true
      if (st === 'unknown') anyUnknown = true
      state.notifications.push({ noticeId: n.id, eventId: n.eventId, destination: dest, status: st, at: rec.at })
    } catch (err) {
      anyFailed = true
      const rec = { destination: dest, status: 'failed', receiptId: null, at: new Date().toISOString(), error: err?.message || 'notify_error' }
      if (existing) Object.assign(existing, rec); else n.notificationReceipts.push(rec)
    }
  }
  n.notificationStatus = anyUnknown ? 'unknown' : anyFailed ? 'failed' : 'sent'
}

export async function processNoticePipeline(deps, id, { onlyIncomplete = true } = {}) {
  const { loadState, saveState, archiveLocks, storeDir, downloader, notifier, archiveWriter, renameHelper } = deps
  const pre = loadState(), target = pre.notices.find((x) => x.id === String(id ?? ''))
  if (!target) throw noticeErr('送达记录不存在', 'notice_not_found', 404)
  const lockKey = target.eventId
  if (archiveLocks.has(lockKey)) return { ok: true, skippedConcurrent: true, notice: target }
  archiveLocks.add(lockKey)
  try {
    const state = loadState(), n = state.notices.find((x) => x.id === String(id ?? ''))
    if (!n) throw noticeErr('送达记录不存在', 'notice_not_found', 404)
    await runDownloads(n, downloader, onlyIncomplete)
    renameArtifacts(n, renameHelper)
    await archiveArtifacts(n, storeDir, archiveWriter)
    await sendNotifications(n, state, notifier)
    const linksPending = n.links.some((l) => !l.downloaded && l.status !== 'completed')
    if (linksPending) { n.stage = 'download_failed'; n.status = 'download_failed' }
    else if (n.archiveStatus === 'partial' || n.notificationStatus === 'failed' || n.notificationStatus === 'unknown') {
      n.stage = n.notificationStatus === 'failed' || n.notificationStatus === 'unknown' ? 'notifying' : 'renaming'
      n.status = 'pending_manual'
    } else { n.stage = 'completed'; n.status = 'completed' }
    n.updatedAt = new Date().toISOString()
    saveState(state)
    return { ok: true, notice: n }
  } finally { archiveLocks.delete(lockKey) }
}

export function buildDryRunRecovery(loadState, id) {
  const n = loadState().notices.find((x) => x.id === String(id ?? ''))
  if (!n) throw noticeErr('送达记录不存在', 'notice_not_found', 404)
  const plan = []
  if (n.stage === 'parsing') plan.push({ step: 'parse', action: 'reparse_sms', reason: '解析阶段中断，幂等重解析' })
  for (const lnk of n.links) {
    if (lnk.downloaded) plan.push({ step: 'download', linkId: lnk.id, action: 'skip_completed', reason: '已完成下载，不重复下载或签收' })
    else if (lnk.captchaPending) plan.push({ step: 'download', linkId: lnk.id, action: 'await_new_captcha_round', reason: '等待新轮次人工验证码，旧答案不跨轮' })
    else plan.push({ step: 'download', linkId: lnk.id, action: 'retry_link', reason: '仅重试未完成链接' })
  }
  const missingArts = n.artifacts.filter((a) => !a.present)
  if (missingArts.length) plan.push({ step: 'archive', action: 'fill_missing_only', missing: missingArts.map((a) => a.originalName), reason: '归档 partial 仅补缺件，不建 _2 目录' })
  for (const dest of n.destinations) {
    const rec = n.notificationReceipts.find((r) => r.destination === dest)
    if (rec?.status === 'sent') plan.push({ step: 'notify', destination: dest, action: 'skip_sent', reason: '已送达回执存在，禁止重复外发' })
    else if (rec?.status === 'unknown') plan.push({ step: 'notify', destination: dest, action: 'manual_verify_unknown', reason: '外部回执 unknown，待人工核对不自动重发' })
    else plan.push({ step: 'notify', destination: dest, action: 'send_notification', reason: '未发出，恢复后发送' })
  }
  return { ok: true, dryRun: true, noticeId: n.id, currentStage: n.stage, currentStatus: n.status, willSendDuplicate: false, reusesOldCaptcha: false, plan }
}
