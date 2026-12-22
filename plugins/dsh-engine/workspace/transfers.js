/**
 * P13-W05 (A1068/A1071/A1074): 账号作用域下载管理器、断点续传校验与受控 OSS 直传适配器。
 * 复用 vendor/desktop-helpers/electron/bridge/*（UNLICENSED/NONE，按 #60 保留原件声明，不得改标 MIT）。
 * - safeStorage 端口由宿主注入；不可用时绝不落明文（仅内存并标 warning）。
 * - 坏历史文件保留原件，进入仅内存状态并提示。
 * - OSS 直传每请求经 authorize(url) 校验且 redirect:'error'（302 拒绝且零后续请求）。
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'

const require = createRequire(import.meta.url)
const { DownloadManager } = require('./vendor/desktop-helpers/electron/bridge/download-manager.cjs')
const { writeDownloadStream } = require('./vendor/desktop-helpers/electron/bridge/download-stream.cjs')
const { putFileToUrl } = require('./vendor/desktop-helpers/electron/bridge/upload.cjs')
const { FileHandleStore } = require('./vendor/desktop-helpers/electron/bridge/state.cjs')

function makeMemoryDisabledStorage() {
  return {
    isEncryptionAvailable: () => false,
    encryptString: () => { throw new Error('secure_storage_unavailable') },
    decryptString: () => { throw new Error('secure_storage_unavailable') },
  }
}

export function createTransfersService({
  dataDir,
  secureStore = null,
  authorize = null,
  fetchExternal = null,
  openPath = async () => '',
  showItemInFolder = () => {},
} = {}) {
  const dir = join(dataDir, 'transfers', 'download-history')
  mkdirSync(dir, { recursive: true })
  const safeStorage = secureStore && typeof secureStore.isEncryptionAvailable === 'function'
    ? secureStore
    : makeMemoryDisabledStorage()
  const manager = new DownloadManager({ directory: dir, safeStorage, openPath, showItemInFolder })
  const fileHandles = new FileHandleStore()
  const uploadState = {
    fileHandles,
    disabledCapabilities: new Set(),
    diagnostics: { record() {} },
  }

  async function setScope(scope) {
    return manager.setScope(scope)
  }

  async function uploadFile(options = {}) {
    const authFn = async (targetUrl) => {
      if (typeof authorize === 'function') {
        const res = await authorize(targetUrl)
        if (res === false) {
          throw Object.assign(new Error(`目标域未授权外发: ${targetUrl}`), { code: 'OUTBOUND_DENIED', status: 403 })
        }
      }
    }
    return putFileToUrl(uploadState, {
      ...options,
      authorize: authFn,
      ...(typeof fetchExternal === 'function' ? { fetch: fetchExternal } : {}),
    })
  }

  async function downloadWithCheckpoint({ url, target, fileName, expectedSha256, existingId }) {
    return manager.run(fileName, (job) => writeDownloadStream(url, target, job, false, expectedSha256), existingId)
  }

  function list() {
    return { ok: true, ...manager.list() }
  }

  function dispose() {
    if (manager.cleanupTimer) clearInterval(manager.cleanupTimer)
    fileHandles.dispose()
  }

  return {
    manager,
    setScope,
    list,
    uploadFile,
    downloadWithCheckpoint,
    pause: (id) => manager.pause(id),
    cancel: (id) => manager.cancel(id),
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

  route('list', ['GET', 'HEAD'], () => service.list())
  route('pause', ['POST'], async (b) => { await service.pause(b.id); return { ok: true, id: b.id } })
  route('resume', ['POST'], async (b) => { service.prepareResume(b.id); return { ok: true, id: b.id } })
  route('cancel', ['POST'], async (b) => { await service.cancel(b.id); return { ok: true, id: b.id } })
  route('relocate', ['POST'], async (b) => service.setDirectory(b.directory, b.askEach === true))
  route('upload', ['POST'], async (b) => service.uploadFile(b))
  ctx.effect(() => () => service.dispose())
}

export function registerTransfers(ctx, ports = {}) {
  const service = createTransfersService(ports)
  mountTransfersRoutes(ctx, service)
  return service
}
