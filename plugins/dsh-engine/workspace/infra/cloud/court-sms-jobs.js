import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { nowIso, readJsonSync, writeJsonAtomicSync } from '../../lib/shared.js'

const dedupKeyOf = (deliveryId, sourceDocId) => `${deliveryId || 'unknown'}:${sourceDocId || 'unknown'}`

export function loadSmsState(storePath) {
  const parsed = readJsonSync(storePath, null)
  return {
    jobs: Array.isArray(parsed?.jobs) ? parsed.jobs : [],
    dedupIndex: parsed?.dedupIndex && typeof parsed.dedupIndex === 'object' ? parsed.dedupIndex : {},
  }
}

export function saveSmsState(storePath, state) {
  writeJsonAtomicSync(storePath, state, 0o600)
}

function finalizeJobStatus(items, aborted = false) {
  const failed = items.some(i => i.status === 'failed' || i.status === 'expired')
  const completed = items.some(i => i.status === 'completed' || i.status === 'duplicate')
  return aborted ? 'cancelled' : failed ? (completed ? 'partial' : 'failed') : 'completed'
}

async function processJobDoc(st, job, doc, state, targetDir, signal) {
  if (signal.aborted) return { sourceDocId: doc.sourceDocId, name: doc.name, status: 'cancelled', error: 'cancelled' }
  const deliveryId = doc.deliveryId || job.link?.sdbh || ''
  const key = dedupKeyOf(deliveryId, doc.sourceDocId)
  const existing = state.dedupIndex[key]
  if (existing && existsSync(existing.path)) {
    return { sourceDocId: doc.sourceDocId, deliveryId, name: doc.name, status: 'duplicate', duplicate: true, path: existing.path, sha256: existing.sha256, downloadedAt: existing.downloadedAt }
  }
  try {
    const downloaded = await st.downloadDoc(doc, { outputDir: targetDir, fetchImpl: st.fetchImpl, signal, timeoutMs: st.timeoutMs })
    const downloadedAt = nowIso()
    state.dedupIndex[key] = { path: downloaded.path, sha256: downloaded.sha256, downloadedAt, name: doc.name }
    const item = {
      sourceDocId: doc.sourceDocId, deliveryId, name: doc.name, ext: doc.ext, status: 'completed', duplicate: false,
      ...downloaded, downloadedAt, extractStatus: 'needs_review', receivedAt: job.receivedAt, legalServiceConfirmed: false, legalServiceDate: null,
    }
    if (job.action === 'archive-to-case' && typeof st.archivePort === 'function') {
      item.archived = await st.archivePort({
        caseId: job.caseId, caseNo: job.caseNo, smsSource: 'court_zxfw_sms', receivedAt: job.receivedAt, downloadedAt,
        sourceDocId: doc.sourceDocId, path: downloaded.path, fileName: downloaded.fileName, sha256: downloaded.sha256,
        extractStatus: 'needs_review', legalServiceDate: null,
      })
    }
    return item
  } catch (err) {
    const code = err?.code || 'download_failed'
    return { sourceDocId: doc.sourceDocId, deliveryId, name: doc.name, ext: doc.ext, status: code === 'link_expired' ? 'expired' : 'failed', error: err?.message || code, errorCode: code }
  }
}

export async function runDownloadJob(st, { smsText, docs, link, receivedAt, outputDir, action = 'download-only', caseId = null, caseNo = null, signal } = {}) {
  const parsed = smsText ? st.parseSms(smsText) : null
  if (smsText && !parsed.supported) return { ok: false, supported: false, reason: parsed.reason, job: null }
  const useLink = link || parsed?.link || null
  const useDocs = Array.isArray(docs) ? docs : await st.fetchZxfwDocList(useLink, { fetchImpl: st.fetchImpl, endpoint: st.listEndpoint, allowMockUrl: st.allowMockUrl, signal, timeoutMs: st.timeoutMs })
  const jobId = 'csms_' + randomUUID().slice(0, 12)
  const targetDir = outputDir ? resolve(outputDir) : st.defaultOutDir
  mkdirSync(targetDir, { recursive: true })
  const controller = new AbortController()
  st.activeControllers.set(jobId, controller)
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
  const state = loadSmsState(st.storePath)
  const stamp = nowIso()
  const job = {
    id: jobId, action: action === 'archive-to-case' ? 'archive-to-case' : 'download-only', caseId,
    caseNo: caseNo || parsed?.caseNo || null, court: parsed?.court || null, receivedAt: receivedAt || stamp,
    legalServiceConfirmed: false, legalServiceDate: null, link: useLink, outputDir: targetDir, status: 'running', items: [], createdAt: stamp, updatedAt: stamp,
  }
  try {
    for (const doc of useDocs) job.items.push(await processJobDoc(st, job, doc, state, targetDir, combined))
    job.status = finalizeJobStatus(job.items, combined.aborted)
    job.updatedAt = nowIso()
    state.jobs.push(job)
    saveSmsState(st.storePath, state)
    return { ok: true, supported: true, job }
  } finally {
    st.activeControllers.delete(jobId)
  }
}

export async function runRetryJob(st, jobId, { signal } = {}) {
  const state = loadSmsState(st.storePath)
  const job = state.jobs.find(j => j.id === String(jobId ?? ''))
  if (!job) throw Object.assign(new Error('下载任务不存在'), { code: 'job_not_found', status: 404 })
  if (!job.link) throw Object.assign(new Error('任务缺少送达链接，无法重新拉取时效地址'), { code: 'missing_link', status: 400 })
  // 每次重试都重新拉取最新时效地址 wjlj
  const freshDocs = await st.fetchZxfwDocList(job.link, { fetchImpl: st.fetchImpl, endpoint: st.listEndpoint, allowMockUrl: st.allowMockUrl, signal, timeoutMs: st.timeoutMs })
  const freshById = new Map(freshDocs.map(d => [d.sourceDocId, d]))
  for (const item of job.items) {
    if (item.status === 'completed' || item.status === 'duplicate') continue
    const freshDoc = freshById.get(item.sourceDocId)
    if (!freshDoc) continue
    try {
      const downloaded = await st.downloadDoc(freshDoc, { outputDir: job.outputDir, fetchImpl: st.fetchImpl, signal, timeoutMs: st.timeoutMs })
      const downloadedAt = nowIso()
      const key = dedupKeyOf(freshDoc.deliveryId || job.link?.sdbh, freshDoc.sourceDocId)
      state.dedupIndex[key] = { path: downloaded.path, sha256: downloaded.sha256, downloadedAt, name: freshDoc.name }
      Object.assign(item, { status: 'completed', duplicate: false, error: null, errorCode: null, ...downloaded, downloadedAt, extractStatus: 'needs_review' })
    } catch (err) {
      item.status = err?.code === 'link_expired' ? 'expired' : 'failed'
      item.error = err?.message || 'retry_failed'
      item.errorCode = err?.code || 'download_failed'
    }
  }
  job.status = finalizeJobStatus(job.items)
  job.updatedAt = nowIso()
  saveSmsState(st.storePath, state)
  return { ok: true, job }
}
