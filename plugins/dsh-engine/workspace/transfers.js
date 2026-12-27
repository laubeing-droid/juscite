/**
 * 账号作用域下载管理、断点续传、受控 OSS 直传与 SQLite 导出任务簿。
 * 复用 vendor/desktop-helpers/electron/bridge/*（UNLICENSED/NONE，保留原件声明，不得改标 MIT）。
 */
import { mountJsonRoutes } from './infra/sync/adapter.js'
import { createTransfersService } from './infra/sync/transfer-download.js'
import { createExportTasksService } from './infra/sync/export-tasks.js'

export { createTransfersService } from './infra/sync/transfer-download.js'
export { EXPORT_PART_DEFAULT_SIZE, EXPORT_PART_MAX_COUNT, EXPORT_BATCH_MAX_ITEMS, computeIntentKey, fencedPublish } from './infra/sync/export-publish.js'
export { createExportTasksService } from './infra/sync/export-tasks.js'

const transferErrorStatus = error =>
  Number(error?.status) || (error?.code === 'OUTBOUND_DENIED' || error?.code === 'UPLOAD_UNAUTHORIZED' ? 403 : 400)

export function mountTransfersRoutes(ctx, service) {
  mountJsonRoutes(ctx, 'transfers', 'transfer_failed', [
    ['create', ['POST'], async b => ({ ok: true, path: await service.create(b) })],
    ['status', ['GET', 'HEAD'], (_, req) => service.status(new URL(req.url).searchParams.get('id') || undefined)],
    ['list', ['GET', 'HEAD'], () => service.list()],
    ['pause', ['POST'], async b => { await service.pause(b.id); return { ok: true, id: b.id } }],
    ['resume', ['POST'], async b => { service.prepareResume(b.id); return { ok: true, id: b.id } }],
    ['cancel', ['POST'], b => service.cancel(b.id)],
    ['relocate', ['POST'], b => service.setDirectory(b.directory, b.askEach === true)],
    ['upload', ['POST'], b => service.uploadFile(b)],
  ], transferErrorStatus)
  ctx.effect(() => () => service.dispose())
}

export function registerTransfers(ctx, ports = {}) {
  const service = createTransfersService(ports)
  mountTransfersRoutes(ctx, service)
  return service
}

export function mountTransfers(ctx, options = {}) {
  const svc = createExportTasksService(options)
  mountJsonRoutes(ctx, '', 'transfer_failed', [
    ['/transfers', ['GET', 'HEAD', 'POST'], async (b, req) => {
      if (req.method === 'POST') return svc.save(b)
      const id = new URL(req.url).searchParams.get('id')
      if (!id) return { ok: true, tasks: svc.listTasks() }
      const task = svc.getTask(id)
      return task ? { ok: true, task } : { ok: false, code: 'TRANSFER_NOT_FOUND', error: '任务不存在', status: 404 }
    }],
    ['/transfers/tasks', ['GET', 'HEAD'], () => ({ ok: true, tasks: svc.listTasks() })],
    ['/transfers/task-cancel', ['POST'], b => svc.cancelTask(b.id || b.taskId)],
    ['/transfers/task-relocate', ['POST'], b => svc.relocateTask(b.id || b.taskId, b.newDir || b.directory, { simulateFail: b.simulateFail === true })],
    ['/transfers/retry', ['POST'], b => svc.retryTask(b.id || b.taskId, { itemIndex: b.itemIndex ?? null, source: b.source ?? null, fileName: b.fileName ?? null })],
    ['/transfers/scope', ['POST'], b => svc.setActiveScope(b.scopeId)],
  ])
  ctx.effect(() => () => svc.close())
  return svc
}
