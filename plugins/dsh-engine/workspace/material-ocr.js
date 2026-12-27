import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createOcrQueue } from './material-jobs.js'
import { ensureDirSync } from './materials-lib/mat-common.js'
import {
  ocrEngines, ocrIds, ocrLoad, ocrSave, ocrSaveConfiguration, ocrStatus,
  probeOcrInput, runOcrPages, startOcrJob,
} from './materials-lib/ocr-runner.js'
export {
  OCR_PROBE_ENGINES, isOcrTaskNotFoundBody, buildOcrProbeRequest,
  verifyOcrProvider, probeMinerU, probePaddleVl, createOcrProbes,
} from './materials-lib/ocr-probes.js'

export function createMaterialOcrService({ dataDir, keychain, authorizeExternal, fetchExternal, media, vision, readWorkspacePath, resolveInside }) {
  const root = ensureDirSync(join(dataDir, 'workspace-data', 'material-jobs', 'ocr'))
  const ctx = {
    root, keychain, authorizeExternal, fetchExternal, media, vision, readWorkspacePath, resolveInside,
    config: existsSync(join(root, 'settings.json')) ? JSON.parse(JSON.stringify(ocrLoad({ root }, 'settings'))) : { defaultEngine: 'local', version: 'initial', endpoint: '' },
    configuring: false, active: new Map(), queue: null,
  }
  const persist = (job) => {
    if (!job.id.startsWith('ocr-')) return
    ocrSave(ctx, job.id, job)
    if (!['queued', 'running'].includes(job.status)) ctx.active.delete(job.id)
  }
  for (const id of ocrIds(ctx)) {
    const job = ocrLoad(ctx, id)
    if (['queued', 'running'].includes(job.status)) persist({ ...job, status: 'stopped', error: 'ocr_interrupted' })
  }
  ctx.queue = createOcrQueue({ runner: (job, opts) => runOcrPages(ctx, job, opts), persist })
  return {
    engines: (request) => ocrEngines(ctx, request),
    async configure(request) {
      await media.owner(request)
      if (ctx.configuring) { const e = Error('ocr_busy'); e.code = 'ocr_busy'; e.status = 409; throw e }
      ctx.configuring = true
      try { return await ocrSaveConfiguration(ctx, request) } finally { ctx.configuring = false }
    },
    start: (request, input, retry = false) => startOcrJob(ctx, request, input, retry),
    async get(request, caseId, id) { await media.owner(request); return ocrStatus(ctx, caseId, id) },
    async list(request, caseId) {
      if (!caseId) return []
      const jobs = ocrIds(ctx)
      if (!jobs.length) return []
      try { await media.owner(request) } catch (error) { if (error.status === 403) return []; throw error }
      return jobs.map((id) => ocrLoad(ctx, id)).filter((j) => j.caseId === caseId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    },
    async cancel(request, { caseId, id }) { await media.owner(request); ocrStatus(ctx, caseId, id); ctx.queue.stop(id); return ocrStatus(ctx, caseId, id) },
    probe: (request, opts) => probeOcrInput(ctx, request, opts),
    parse(meta, signal, fn) {
      const job = { ...meta, id: 'parse-' + randomUUID(), priority: 'parse-waiting' }
      signal.throwIfAborted()
      const entry = ctx.queue.enqueue(job)
      if (entry.job !== job) return entry.promise
      const stop = () => ctx.queue.stop(job.id)
      signal.addEventListener('abort', stop, { once: true })
      ctx.active.set(job.id, { parse: fn })
      return entry.promise.then((res) => { signal.throwIfAborted(); return res })
        .finally(() => { signal.removeEventListener('abort', stop); ctx.active.delete(job.id) })
    },
    setForegroundBusy: ctx.queue.setForegroundBusy,
    close() { ctx.queue.stop() },
  }
}
