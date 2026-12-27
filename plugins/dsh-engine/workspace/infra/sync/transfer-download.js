/** Account-scoped download manager, checkpoint verification, auth refresh, and controlled OSS upload. */
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { ensureDirSync } from '../../lib/shared.js'

const require = createRequire(import.meta.url)
const { DownloadManager } = require('../../vendor/desktop-helpers/electron/bridge/download-manager.cjs')
const { writeDownloadStream } = require('../../vendor/desktop-helpers/electron/bridge/download-stream.cjs')
const { requestDownloadUrl, resolveDownloadUrl } = require('../../vendor/desktop-helpers/electron/bridge/download-resolver.cjs')
const { putFileToUrl } = require('../../vendor/desktop-helpers/electron/bridge/upload.cjs')
const { FileHandleStore } = require('../../vendor/desktop-helpers/electron/bridge/state.cjs')

const AUTH_REFRESH_TIMEOUT_MS = 15_000
const CLEANUP_ERR_CODES = new Set(['DOWNLOAD_REFRESH_TIMEOUT', 'DOWNLOAD_SOURCE_EXPIRED', 'DOWNLOAD_INCOMPLETE'])

function makeMemoryDisabledStorage() {
  return {
    isEncryptionAvailable: () => false,
    encryptString: () => { throw new Error('secure_storage_unavailable') },
    decryptString: () => { throw new Error('secure_storage_unavailable') },
  }
}

async function refreshSourceUrlWithTimeout(sourceId, signal, fn, timeoutMs) {
  if (!sourceId) {
    throw Object.assign(new Error('缺少下载来源 sourceId，无法刷新授权'), { code: 'DOWNLOAD_SOURCE_EXPIRED', status: 401 })
  }
  if (typeof fn !== 'function') {
    throw Object.assign(new Error('下载授权已失效，未配置刷新回调'), { code: 'DOWNLOAD_SOURCE_EXPIRED', status: 401 })
  }
  if (signal?.aborted) throw Object.assign(new Error('用户取消下载'), { code: 'USER_CANCELLED' })
  const timeoutCtrl = new AbortController()
  const timer = setTimeout(() => {
    timeoutCtrl.abort(Object.assign(new Error(`来源 ${sourceId} 授权刷新超时（15s）`), { code: 'DOWNLOAD_REFRESH_TIMEOUT', status: 504 }))
  }, timeoutMs)
  const onParentAbort = () => timeoutCtrl.abort(signal.reason || new Error('USER_CANCELLED'))
  signal?.addEventListener('abort', onParentAbort, { once: true })
  try {
    const refreshed = await Promise.race([
      Promise.resolve().then(() => fn(sourceId, timeoutCtrl.signal)),
      new Promise((_, reject) => {
        timeoutCtrl.signal.addEventListener('abort', () => {
          reject(timeoutCtrl.signal.reason || Object.assign(new Error('下载授权刷新超时'), { code: 'DOWNLOAD_REFRESH_TIMEOUT', status: 504 }))
        }, { once: true })
      }),
    ])
    if (!refreshed || typeof refreshed !== 'string') {
      throw Object.assign(new Error(`来源 ${sourceId} 授权刷新未返回有效 URL`), { code: 'DOWNLOAD_SOURCE_EXPIRED', status: 401 })
    }
    return refreshed
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onParentAbort)
  }
}

function makeBareDownloadJob(controller, jobState) {
  return {
    signal: controller.signal,
    check: () => controller.signal.throwIfAborted(),
    update: patch => Object.assign(jobState, patch),
    target: t => { jobState.target = t },
    markPublished: () => {},
    retainPartial: () => {},
    getCheckpoint: () => null,
    checkpoint: null,
  }
}

async function runCheckpointDownload(st, { url, target, fileName, expectedSha256, existingId, sourceId, onAuthExpired, fetchImpl } = {}) {
  const id = existingId || (st.manager.scope ? st.manager.create(fileName) : randomUUID())
  const jobState = { id, sourceId: sourceId || null, fileName, status: 'downloading', error: null, code: null }
  st.activeJobs.set(id, jobState)
  const runWork = async (job) => {
    const authRefreshHandler = typeof onAuthExpired === 'function'
      ? onAuthExpired
      : (sourceId && typeof st.refreshAuth === 'function' ? ({ signal }) => st.refreshSourceUrl(sourceId, signal) : null)
    try {
      const savedPath = await writeDownloadStream(url, target, job, false, expectedSha256, {
        outboundGate: st.checkOutbound,
        fetch: fetchImpl || st.fetchExternal || undefined,
        onAuthExpired: authRefreshHandler || undefined,
      })
      jobState.status = 'completed'
      jobState.target = savedPath
      return savedPath
    } catch (err) {
      jobState.status = err?.code === 'USER_CANCELLED' ? 'cancelled' : 'failed'
      jobState.code = err?.code || 'DOWNLOAD_FAILED'
      jobState.error = err instanceof Error ? err.message : String(err)
      if (CLEANUP_ERR_CODES.has(err?.code)) {
        try {
          const cp = job?.getCheckpoint?.()
          if (cp?.path) rmSync(cp.path, { force: true })
          job?.checkpoint?.(null)
        } catch {}
      }
      throw err
    } finally {
      st.activeJobs.delete(id)
    }
  }
  if (st.manager.scope) return st.manager.run(fileName, runWork, id)
  const controller = new AbortController()
  jobState.controller = controller
  return runWork(makeBareDownloadJob(controller, jobState))
}

function getTransferStatus(st, id) {
  if (!id) return { ok: true, ...st.manager.list() }
  if (st.activeJobs.has(id)) {
    const { controller, ...pub } = st.activeJobs.get(id)
    return { ok: true, item: pub }
  }
  const found = st.manager.list().items.find(item => item.id === id)
  return found ? { ok: true, item: found } : { ok: false, code: 'DOWNLOAD_NOT_FOUND', error: '下载条目不存在', status: 404 }
}

export function createTransfersService({
  dataDir, dirPort = null, secureStore = null, safeStoragePort = null,
  authorize = null, outboundGate = null, fetchExternal = null, refreshAuth = null,
  refreshTimeoutMs = AUTH_REFRESH_TIMEOUT_MS, openPath = async () => '', showItemInFolder = () => {},
} = {}) {
  const dir = ensureDirSync(join(dirPort || dataDir, 'transfers', 'download-history'))
  const storageCandidate = safeStoragePort || secureStore
  const safeStorage = typeof storageCandidate?.isEncryptionAvailable === 'function' ? storageCandidate : makeMemoryDisabledStorage()
  const manager = new DownloadManager({ directory: dir, safeStorage, openPath, showItemInFolder })
  const fileHandles = new FileHandleStore()
  const uploadState = { fileHandles, disabledCapabilities: new Set(), diagnostics: { record() {} } }
  const activeJobs = new Map()
  const gate = typeof outboundGate === 'function' ? outboundGate : (typeof authorize === 'function' ? authorize : null)
  const checkOutbound = async targetUrl => {
    if (gate && await gate(targetUrl) === false) {
      throw Object.assign(new Error(`目标域未授权外发: ${targetUrl}`), { code: 'OUTBOUND_DENIED', status: 403 })
    }
  }
  const refreshSourceUrl = (sourceId, signal, customRefresh) =>
    refreshSourceUrlWithTimeout(sourceId, signal, typeof customRefresh === 'function' ? customRefresh : refreshAuth, refreshTimeoutMs)
  const st = { manager, activeJobs, checkOutbound, fetchExternal, refreshAuth, refreshSourceUrl }
  const downloadWithCheckpoint = opts => runCheckpointDownload(st, opts)
  return {
    manager,
    setScope: scope => manager.setScope(scope),
    list: () => ({ ok: true, ...manager.list() }),
    status: id => getTransferStatus(st, id),
    create: downloadWithCheckpoint,
    uploadFile: (options = {}) => putFileToUrl(uploadState, {
      ...options, authorize: checkOutbound, ...(typeof fetchExternal === 'function' ? { fetch: fetchExternal } : {}),
    }),
    downloadWithCheckpoint, requestDownloadUrl, resolveDownloadUrl, refreshSourceUrl,
    pause: id => manager.pause(id),
    async cancel(id) {
      const active = activeJobs.get(id)
      if (active?.controller) {
        active.controller.abort(Object.assign(new Error('用户取消下载'), { code: 'USER_CANCELLED' }))
        active.status = 'cancelled'
        return { ok: true, id, status: 'cancelled' }
      }
      await manager.cancel(id)
      return { ok: true, id }
    },
    prepareResume: id => manager.prepareResume(id),
    setDirectory: (directory, askEach) => manager.setDirectory(directory, askEach),
    dispose() {
      for (const active of activeJobs.values()) active.controller?.abort?.(Object.assign(new Error('服务关闭取消下载'), { code: 'USER_CANCELLED' }))
      activeJobs.clear()
      if (manager.cleanupTimer) clearInterval(manager.cleanupTimer)
      fileHandles.dispose()
    },
  }
}
