/** P02-W04 A0179/A0950：精益起草 run 协调服务与文档 AI 会话断电恢复链接。 */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { str } from './shared/utils.js'
import { readLeanState } from './upstream/ooxml-redline/core/workflows/lean/state.js'
import { createPiTurnClient, engineSessionPort } from './upstream/ooxml-redline/core/workflows/lean/session-port.js'
import {
  DRAFTING_MATERIAL_BUDGET, DraftingRunsError, escapeFencedText, excerptSourceText,
  planDraftingMaterials, readDraftingMaterialSlice, SAFE_RUN_ID,
} from './drafting/runs-materials.js'
import {
  answerRun, defaultRegisterDeliverable, listRuns, pauseRun,
  resumeRun, startRun, statusOfRun, stopRun, updateRun,
} from './drafting/runs-coordinator.js'
import { createDocumentAiSessionsService, mountDocumentAiSessions } from './drafting/runs-sessions.js'

export {
  DraftingRunsError, DRAFTING_MATERIAL_BUDGET, escapeFencedText, excerptSourceText,
  planDraftingMaterials, readDraftingMaterialSlice,
  createDocumentAiSessionsService, mountDocumentAiSessions,
}

export function createDraftingRunsService({
  docs, dbPath, rootDir, sessionPort, sessionsFactory, request, pollMs, turnTimeoutMs,
  registerDeliverable, settleMs = 5_000,
} = {}) {
  const runsRoot = rootDir ?? (dbPath ? path.join(path.dirname(dbPath), 'drafting-runs') : path.join(process.env.JUSCITE_DATA_DIR ?? process.cwd(), 'docs-drafting-runs'))
  mkdirSync(runsRoot, { recursive: true })
  const piClient = createPiTurnClient({ request, pollMs, timeoutMs: turnTimeoutMs })
  const runDirOf = (runId) => path.join(runsRoot, String(runId))
  const c = {
    docs, runsRoot, settleMs, runDirOf, running: new Set(), coordinators: new Map(),
    registerDeliverable: registerDeliverable ?? ((item) => defaultRegisterDeliverable(docs, item)),
    makeSessions: (dir) => (typeof sessionsFactory === 'function' ? sessionsFactory(dir)
      : sessionPort ?? engineSessionPort({ request, pollMs, timeoutMs: turnTimeoutMs, client: piClient, model: readLeanState(dir)?.model })),
  }
  return {
    runsRoot,
    start: (input) => startRun(c, input),
    async status(input = {}) {
      const runId = str(input.runId)
      if (!SAFE_RUN_ID.test(runId)) throw new DraftingRunsError('runId is required.', 'invalid_run_id', 400)
      const st = statusOfRun(c, runDirOf(runId), runId)
      if (!st) throw new DraftingRunsError('This run has no lean drafting run.', 'lean_run_not_found', 404)
      return st
    },
    list: async (input) => listRuns(c, input),
    resume: async (input) => resumeRun(c, input),
    answer: async (input) => answerRun(c, input),
    update: async (input) => updateRun(c, input),
    pause: (input) => pauseRun(c, input),
    stop: (input) => stopRun(c, input),
    statusOf: (runId) => statusOfRun(c, runDirOf(runId), runId),
    directoryOf: runDirOf,
    isRunning: (runId) => c.coordinators.has(runDirOf(runId)),
    async idle(runId, timeoutMs = 15_000) {
      const dir = runDirOf(runId), deadline = Date.now() + timeoutMs
      while (c.coordinators.has(dir) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10))
      return !c.coordinators.has(dir)
    },
  }
}

export function mountDraftingRuns(ctx, { apiRoute, json, service }) {
  if (!service) throw new Error('mountDraftingRuns requires a service instance')
  const q = (req) => Object.fromEntries(new URL(req.url).searchParams)
  apiRoute('/drafting-runs/start', ['POST'], async (req) => json(await service.start((await req.json()) ?? {})))
  apiRoute('/drafting-runs/status', ['GET', 'HEAD'], async (req) => json(await service.status({ runId: q(req).runId })))
  apiRoute('/drafting-runs/list', ['GET', 'HEAD'], async (req) => json(await service.list({ caseId: q(req).caseId })))
  apiRoute('/drafting-runs/resume', ['POST'], async (req) => json(await service.resume((await req.json()) ?? {}), 202))
  apiRoute('/drafting-runs/answer', ['POST'], async (req) => json(await service.answer((await req.json()) ?? {}), 202))
  apiRoute('/drafting-runs/update', ['POST'], async (req) => json(await service.update((await req.json()) ?? {}), 202))
  apiRoute('/drafting-runs/pause', ['POST'], async (req) => {
    const res = await service.pause((await req.json()) ?? {})
    return json(res, res.mode === 'paused' ? 200 : 202)
  })
  apiRoute('/drafting-runs/stop', ['POST'], async (req) => json(await service.stop((await req.json()) ?? {})))
  return service
}
