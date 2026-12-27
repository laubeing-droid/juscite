/** Fenced atomic publish, intent key hashing, and single-item export execution for transfers.js. */
import { createRequire } from 'node:module'
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { ensureDirSync } from '../../lib/shared.js'

const require = createRequire(import.meta.url)
export const { fileIdentity, publishFile } = require('../../vendor/desktop-helpers/electron/bridge/download-target.cjs')
export const { relocateCheckpoint } = require('../../vendor/desktop-helpers/electron/bridge/download-relocation.cjs')
const { downloadFailure } = require('../../vendor/desktop-helpers/electron/bridge/download-failure.cjs')

export const EXPORT_PART_DEFAULT_SIZE = 25
export const EXPORT_PART_MAX_COUNT = 10_000
export const EXPORT_BATCH_MAX_ITEMS = 500

export function computeIntentKey({ caseId = '', sourceIds = [], revisions = {}, target = '', operationId = '' } = {}) {
  if (operationId) {
    return 'op_' + createHash('sha256').update(String(operationId), 'utf8').digest('hex').slice(0, 24)
  }
  const normSources = [...new Set((Array.isArray(sourceIds) ? sourceIds : []).map(String))].sort()
  const normRevs = Object.keys(revisions || {}).sort().map(k => [k, String(revisions[k])])
  const payload = JSON.stringify({ caseId: String(caseId), sourceIds: normSources, revisions: normRevs, target: String(target) })
  return 'int_' + createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 24)
}

/** 同名发布围栏原语：wx 占位 + fileIdentity 比对，冲突自动追加 (2)..(10000)，他方修改时拒绝覆盖。 */
export function fencedPublish({ sourceBytes, sourcePath, dir, fileName, expectedHolder = null, beforePublishHook = null, signal = null } = {}) {
  ensureDirSync(dir)
  const target = join(dir, basename(String(fileName || 'export.bin')))
  const tmpPath = join(dir, `.tmp-${randomUUID()}.part`)
  if (sourceBytes !== undefined) writeFileSync(tmpPath, sourceBytes)
  else if (sourcePath && existsSync(sourcePath)) copyFileSync(sourcePath, tmpPath)
  else throw Object.assign(new Error('缺少待发布源数据'), { code: 'DOWNLOAD_FILE_NOT_FOUND', status: 404 })
  let ownReservationPath = ''
  let ownReservationId = ''
  const checkCancel = () => { if (signal?.aborted) throw Object.assign(new Error('用户取消导出'), { code: 'USER_CANCELLED' }) }
  try {
    checkCancel()
    const job = {
      expectedTarget: null,
      check: checkCancel,
      beforePublish: (tmp, candidate) => {
        ownReservationPath = candidate
        ownReservationId = fileIdentity(candidate)
        if (typeof beforePublishHook === 'function') beforePublishHook(tmp, candidate)
        checkCancel()
      },
      markPublished: () => {},
      target: () => {},
    }
    const published = publishFile(tmpPath, target, job, true)
    return { status: 'completed', path: published, bytes: readFileSync(published).length }
  } catch (err) {
    try { if (existsSync(tmpPath)) rmSync(tmpPath, { force: true }) } catch {}
    if (err?.code === 'DOWNLOAD_TARGET_CHANGED') {
      return {
        status: 'blocked', code: 'DOWNLOAD_TARGET_CHANGED', holder: expectedHolder || 'external-holder',
        path: ownReservationPath || target, error: '目标占位被其他进程修改，已拒绝覆盖并保留对方文件',
      }
    }
    if (err?.code === 'USER_CANCELLED') {
      if (ownReservationPath && fileIdentity(ownReservationPath) === ownReservationId) {
        try { rmSync(ownReservationPath, { force: true }) } catch {}
      }
      return { status: 'cancelled', code: 'USER_CANCELLED' }
    }
    const projected = downloadFailure(err, 'write')
    return { status: 'failed', code: projected.code, error: projected.code }
  }
}

async function fetchRemoteItem(st, item, source, fileName, targetDir, { signal, timeoutMs, customFetch, beforePublishHook }) {
  let host = source
  try { host = new URL(source).hostname } catch {}
  if (typeof st.authorize === 'function') {
    try {
      if (await st.authorize(host) === false) {
        return { ...item, source, fileName, status: 'failed', bytes: 0, code: 'OUTBOUND_DENIED', error: 'OUTBOUND_DENIED' }
      }
    } catch {
      return { ...item, source, fileName, status: 'failed', bytes: 0, code: 'OUTBOUND_DENIED', error: 'OUTBOUND_DENIED' }
    }
  }
  const timerCtrl = new AbortController()
  const timer = setTimeout(() => timerCtrl.abort(Object.assign(new Error('timeout'), { name: 'TimeoutError', code: 'ETIMEDOUT' })), timeoutMs || st.defaultTimeoutMs)
  const combined = signal ? AbortSignal.any([signal, timerCtrl.signal]) : timerCtrl.signal
  try {
    const fn = customFetch || st.fetchImpl || fetch
    const resp = await fn(source, { signal: combined, redirect: 'error' })
    if (!resp.ok) {
      const proj = downloadFailure(Object.assign(new Error('http'), { status: resp.status }), 'read')
      return { ...item, source, fileName, status: 'failed', bytes: 0, code: proj.code, httpStatus: proj.httpStatus, error: `${proj.code}:${resp.status}` }
    }
    const buf = Buffer.from(await resp.arrayBuffer())
    if (item.expectedLength && buf.length < Number(item.expectedLength)) {
      const cpPath = join(targetDir, `.ckpt-${randomUUID().slice(0, 8)}.downloading`)
      writeFileSync(cpPath, buf)
      return { ...item, source, fileName, status: 'failed', bytes: buf.length, checkpointPath: cpPath, code: 'DOWNLOAD_CONNECTION_RESET', error: 'DOWNLOAD_CONNECTION_RESET' }
    }
    const pub = fencedPublish({ sourceBytes: buf, dir: targetDir, fileName, beforePublishHook, signal: combined })
    return pub.status !== 'completed'
      ? { ...item, source, fileName, status: pub.status, bytes: 0, code: pub.code, holder: pub.holder || '', error: pub.code }
      : { ...item, source, fileName: basename(pub.path), path: pub.path, status: 'completed', bytes: pub.bytes, code: '', error: '' }
  } catch (err) {
    if (signal?.aborted) return { ...item, source, fileName, status: 'cancelled', bytes: 0, code: 'USER_CANCELLED', error: 'USER_CANCELLED' }
    const proj = downloadFailure(err, 'read')
    return { ...item, source, fileName, status: 'failed', bytes: 0, code: proj.code, error: proj.code }
  } finally {
    clearTimeout(timer)
  }
}

export async function executeSingleItem(st, item, targetDir, opts = {}) {
  if (opts.signal?.aborted) {
    return { ...item, status: 'cancelled', bytes: Number(item.bytes || 0), error: 'USER_CANCELLED', code: 'USER_CANCELLED' }
  }
  const source = String(item.source || item.url || item.sourcePath || '')
  const fileName = basename(String(item.fileName || source || `export-${randomUUID().slice(0, 6)}.bin`))
  if (item.simulateErrorCode) {
    const proj = downloadFailure(Object.assign(new Error(String(item.simulateErrorCode)), { code: String(item.simulateErrorCode) }), 'write')
    return { ...item, source, fileName, status: 'failed', bytes: 0, code: proj.code, error: proj.code }
  }
  if (/^https?:\/\//i.test(source)) return fetchRemoteItem(st, item, source, fileName, targetDir, opts)
  let pub
  try {
    pub = fencedPublish({
      sourceBytes: item.bytesContent !== undefined ? Buffer.from(String(item.bytesContent), 'utf8') : undefined,
      sourcePath: item.sourcePath || (source && existsSync(source) ? source : ''),
      dir: targetDir, fileName, expectedHolder: item.expectedHolder || null,
      beforePublishHook: opts.beforePublishHook, signal: opts.signal,
    })
  } catch (err) {
    const proj = downloadFailure(err, 'read')
    return { ...item, source, fileName, status: 'failed', bytes: 0, code: proj.code, error: proj.code }
  }
  if (pub.status !== 'completed') {
    return { ...item, source, fileName, status: pub.status, bytes: 0, code: pub.code, holder: pub.holder || '', path: pub.path || '', error: pub.code }
  }
  return { ...item, source, fileName: basename(pub.path), path: pub.path, status: 'completed', bytes: pub.bytes, code: '', error: '' }
}

export function computeBatchStatus(results) {
  const done = results.filter(r => r.status === 'completed').length
  const blocked = results.filter(r => r.status === 'blocked').length
  const failed = results.filter(r => r.status === 'failed').length
  const cancelled = results.filter(r => r.status === 'cancelled').length
  if (blocked > 0 && done === 0) return 'blocked'
  if (cancelled === results.length) return 'cancelled'
  if (failed > 0 && done > 0) return 'partial'
  if (failed > 0) return 'failed'
  if (blocked > 0 || cancelled > 0) return 'partial'
  return 'completed'
}
