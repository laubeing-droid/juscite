/**
 * P13-W05 (A1068/A1071/A1074) + P10-W59 (A1079):
 * 账号作用域下载管理器、断点续传校验、逐跳 HTTPS + 出站闸、401/403/410 单源 15s 授权刷新与受控 OSS 直传适配器。
 * 复用 vendor/desktop-helpers/electron/bridge/*（UNLICENSED/NONE，按 #60 保留原件声明，不得改标 MIT）。
 * - safeStorage 端口由宿主注入；不可用时绝不落明文（仅内存并标 warning）。
 * - 坏历史文件保留原件，进入仅内存状态并提示。
 * - 下载每一跳校验 HTTPS 并经 outboundGate（302 降级拒、302 新域另过闸）。
 * - 401/403/410 仅刷新对应 sourceId 且 15s 超时；刷新失败/超时或整摘要失败丢弃本次临时件。
 * - OSS 直传每请求经 authorize(url) 校验且 redirect:'error'（302 拒绝且零后续请求）。
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdirSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

const require = createRequire(import.meta.url)
const { DownloadManager } = require('./vendor/desktop-helpers/electron/bridge/download-manager.cjs')
const { writeDownloadStream } = require('./vendor/desktop-helpers/electron/bridge/download-stream.cjs')
const { requestDownloadUrl, resolveDownloadUrl } = require('./vendor/desktop-helpers/electron/bridge/download-resolver.cjs')
const { putFileToUrl } = require('./vendor/desktop-helpers/electron/bridge/upload.cjs')
const { FileHandleStore } = require('./vendor/desktop-helpers/electron/bridge/state.cjs')

const AUTH_REFRESH_TIMEOUT_MS = 15_000

function makeMemoryDisabledStorage() {
  return {
    isEncryptionAvailable: () => false,
    encryptString: () => { throw new Error('secure_storage_unavailable') },
    decryptString: () => { throw new Error('secure_storage_unavailable') },
  }
}

export function createTransfersService({
  dataDir,
  dirPort = null,
  secureStore = null,
  safeStoragePort = null,
  authorize = null,
  outboundGate = null,
  fetchExternal = null,
  refreshAuth = null,
  refreshTimeoutMs = AUTH_REFRESH_TIMEOUT_MS,
  openPath = async () => '',
  showItemInFolder = () => {},
} = {}) {
  const baseDir = dirPort || dataDir
  const dir = join(baseDir, 'transfers', 'download-history')
  mkdirSync(dir, { recursive: true })
  const storageCandidate = safeStoragePort || secureStore
  const safeStorage = storageCandidate && typeof storageCandidate.isEncryptionAvailable === 'function'
    ? storageCandidate
    : makeMemoryDisabledStorage()
  const manager = new DownloadManager({ directory: dir, safeStorage, openPath, showItemInFolder })
  const fileHandles = new FileHandleStore()
  const uploadState = {
    fileHandles,
    disabledCapabilities: new Set(),
    diagnostics: { record() {} },
  }
  const activeJobs = new Map()
  const gate = typeof outboundGate === 'function' ? outboundGate : (typeof authorize === 'function' ? authorize : null)

  async function checkOutbound(targetUrl) {
    if (!gate) return
    const res = await gate(targetUrl)
    if (res === false) {
      throw Object.assign(new Error(`目标域未授权外发: ${targetUrl}`), { code: 'OUTBOUND_DENIED', status: 403 })
    }
  }

  async function refreshSourceUrl(sourceId, signal, customRefresh) {
    if (!sourceId) {
      throw Object.assign(new Error('缺少下载来源 sourceId，无法刷新授权'), { code: 'DOWNLOAD_SOURCE_EXPIRED', status: 401 })
    }
    const fn = typeof customRefresh === 'function' ? customRefresh : refreshAuth
    if (typeof fn !== 'function') {
      throw Object.assign(new Error('下载授权已失效，未配置刷新回调'), { code: 'DOWNLOAD_SOURCE_EXPIRED', status: 401 })
    }
    const timeoutController = new AbortController()
    const timer = setTimeout(() => {
      timeoutController.abort(Object.assign(new Error(`来源 ${sourceId} 授权刷新超时（15s）`), { code: 'DOWNLOAD_REFRESH_TIMEOUT', status: 504 }))
    }, refreshTimeoutMs)
    const onParentAbort = () => timeoutController.abort(signal.reason || new Error('USER_CANCELLED'))
    if (signal?.aborted) {
      clearTimeout(timer)
      throw Object.assign(new Error('用户取消下载'), { code: 'USER_CANCELLED' })
    }
    signal?.addEventListener('abort', onParentAbort, { once: true })
    try {
      const refreshed = await Promise.race([
        Promise.resolve().then(() => fn(sourceId, timeoutController.signal)),
        new Promise((_, reject) => {
          timeoutController.signal.addEventListener('abort', () => {
            reject(timeoutController.signal.reason || Object.assign(new Error('下载授权刷新超时'), { code: 'DOWNLOAD_REFRESH_TIMEOUT', status: 504 }))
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

  async function setScope(scope) {
    return manager.setScope(scope)
  }

  async function uploadFile(options = {}) {
    return putFileToUrl(uploadState, {
      ...options,
      authorize: checkOutbound,
      ...(typeof fetchExternal === 'function' ? { fetch: fetchExternal } : {}),
    })
  }

  async function downloadWithCheckpoint({ url, target, fileName, expectedSha256, existingId, sourceId, onAuthExpired, fetchImpl } = {}) {
    const id = existingId || (manager.scope ? manager.create(fileName) : randomUUID())
    const jobState = { id, sourceId: sourceId || null, fileName, status: 'downloading', error: null, code: null }
    activeJobs.set(id, jobState)
    const runWork = async (job) => {
      const authRefreshHandler = typeof onAuthExpired === 'function'
        ? onAuthExpired
        : (sourceId && typeof refreshAuth === 'function' ? ({ signal }) => refreshSourceUrl(sourceId, signal) : null)
      try {
        const savedPath = await writeDownloadStream(url, target, job, false, expectedSha256, {
          outboundGate: checkOutbound,
          fetch: fetchImpl || fetchExternal || undefined,
          onAuthExpired: authRefreshHandler || undefined,
        })
        jobState.status = 'completed'
        jobState.target = savedPath
        return savedPath
      } catch (err) {
        jobState.status = err?.code === 'USER_CANCELLED' ? 'cancelled' : 'failed'
        jobState.code = err?.code || 'DOWNLOAD_FAILED'
        jobState.error = err instanceof Error ? err.message : String(err)
        // On auth refresh timeout/failure or integrity mismatch, ensure no partial temp file remains for non-resumable or failed-refresh jobs.
        if (['DOWNLOAD_REFRESH_TIMEOUT', 'DOWNLOAD_SOURCE_EXPIRED', 'DOWNLOAD_INCOMPLETE'].includes(err?.code)) {
          try {
            const cp = job?.getCheckpoint?.()
            if (cp?.path) rmSync(cp.path, { force: true })
            job?.checkpoint?.(null)
          } catch { /* best-effort cleanup */ }
        }
        throw err
      } finally {
        activeJobs.delete(id)
      }
    }
    if (manager.scope) {
      return manager.run(fileName, runWork, id)
    }
    const controller = new AbortController()
    jobState.controller = controller
    const bareJob = {
      signal: controller.signal,
      check: () => controller.signal.throwIfAborted(),
      update: (patch) => Object.assign(jobState, patch),
      target: (t) => { jobState.target = t },
      markPublished: () => {},
      retainPartial: () => {},
      getCheckpoint: () => null,
      checkpoint: null,
    }
    return runWork(bareJob)
  }

  function status(id) {
    if (id) {
      if (activeJobs.has(id)) {
        const row = activeJobs.get(id)
        const { controller, ...pub } = row
        return { ok: true, item: pub }
      }
      const found = manager.list().items.find((item) => item.id === id)
      if (!found) return { ok: false, code: 'DOWNLOAD_NOT_FOUND', error: '下载条目不存在', status: 404 }
      return { ok: true, item: found }
    }
    return { ok: true, ...manager.list() }
  }

  async function cancelJob(id) {
    const active = activeJobs.get(id)
    if (active?.controller) {
      active.controller.abort(Object.assign(new Error('用户取消下载'), { code: 'USER_CANCELLED' }))
      active.status = 'cancelled'
      return { ok: true, id, status: 'cancelled' }
    }
    await manager.cancel(id)
    return { ok: true, id }
  }

  function list() {
    return { ok: true, ...manager.list() }
  }

  function dispose() {
    for (const active of activeJobs.values()) {
      active.controller?.abort?.(Object.assign(new Error('服务关闭取消下载'), { code: 'USER_CANCELLED' }))
    }
    activeJobs.clear()
    if (manager.cleanupTimer) clearInterval(manager.cleanupTimer)
    fileHandles.dispose()
  }

  return {
    manager,
    setScope,
    list,
    status,
    create: downloadWithCheckpoint,
    uploadFile,
    downloadWithCheckpoint,
    requestDownloadUrl,
    resolveDownloadUrl,
    refreshSourceUrl,
    pause: (id) => manager.pause(id),
    cancel: cancelJob,
    prepareResume: (id) => manager.prepareResume(id),
    setDirectory: (directory, askEach) => manager.setDirectory(directory, askEach),
    dispose,
  }
}

export function mountTransfersRoutes(ctx, service) {
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/transfers/${suffix}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        const body = request.method === 'POST' ? (await request.json().catch(() => ({}))) : {}
        const result = await handler(body, request)
        return Response.json(result?.ok === undefined ? { ok: true, ...result } : result, {
          status: result?.ok === false ? (result.status || 400) : 200,
        })
      } catch (error) {
        const status = Number(error?.status) || (error?.code === 'OUTBOUND_DENIED' || error?.code === 'UPLOAD_UNAUTHORIZED' ? 403 : 400)
        return Response.json({ ok: false, code: error?.code || 'transfer_failed', error: error instanceof Error ? error.message : String(error) }, { status })
      }
    },
  }), `juscite-workspace: transfers/${suffix}`)

  route('create', ['POST'], async (b) => {
    const savedPath = await service.create(b)
    return { ok: true, path: savedPath }
  })
  route('status', ['GET', 'HEAD'], (_, request) => {
    const id = new URL(request.url).searchParams.get('id') || ''
    return service.status(id || undefined)
  })
  route('list', ['GET', 'HEAD'], () => service.list())
  route('pause', ['POST'], async (b) => { await service.pause(b.id); return { ok: true, id: b.id } })
  route('resume', ['POST'], async (b) => { service.prepareResume(b.id); return { ok: true, id: b.id } })
  route('cancel', ['POST'], async (b) => service.cancel(b.id))
  route('relocate', ['POST'], async (b) => service.setDirectory(b.directory, b.askEach === true))
  route('upload', ['POST'], async (b) => service.uploadFile(b))
  ctx.effect(() => () => service.dispose())
}

export function registerTransfers(ctx, ports = {}) {
  const service = createTransfersService(ports)
  mountTransfersRoutes(ctx, service)
  return service
}
