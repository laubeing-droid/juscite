// 来源：redline services/ingest/src/lean-drafting.ts + redline/workflows/lean/session-port.ts
// （GPL-3.0，20261206 克隆）；Juscite docs 宿主适配（P02-W04 A0179/A0950）。
// 单写者：协调器是 run 状态唯一写者；start/resume/answer 只建 run 首态或追加请求文件。
// 完成后 apply 经 deps.registerDeliverable 走现 docs documents/doc_versions CAS 交付。
// 断电恢复：docs 同库 doc_ai_sessions 只存 文档→thread/turn 与基准 revision 链接，
// 不复制正文/工具结果；revision 变更拒自动恢复覆盖，queued 不自行开跑。
import { createHash, randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, renameSync } from "node:fs"
import path from "node:path"
import {
  initLeanState, readLeanState, leanStateExists, writeLeanState, readLeanJson, readLeanText,
  readQuestions, answerWith, validateAnswerText, LeanQuestionError, currentOpenItems, leanDir,
  matterRelative, readOpenItems,
} from "./upstream/redline/redline/workflows/lean/state.js"
import {
  enqueueLeanRequest, pendingLeanRequests, queuedAnswerIDs, isLeanModel, draftingRunStopped,
  leanUserUpdates,
} from "./upstream/redline/redline/workflows/lean/requests.js"
import { runLean, stopLeanRun } from "./upstream/redline/redline/workflows/lean/runner.js"
import { engineSessionPort, createPiTurnClient } from "./upstream/redline/redline/workflows/lean/session-port.js"
import { readLeanPlan } from "./upstream/redline/redline/workflows/lean/plan.js"
import { issueRegister } from "./upstream/redline/redline/workflows/lean/register.js"
import { lastLeanEventAt } from "./upstream/redline/redline/workflows/lean/events.js"
import { LEAN_STAGES } from "./upstream/redline/redline/workflows/lean/state.js"

export class DraftingRunsError extends Error {
  constructor(message, code = "drafting_error", status = 409) {
    super(message)
    this.name = "DraftingRunsError"
    this.code = code
    this.status = status
    this.docsStatus = status
  }
}

const str = (value, fallback = "") => (typeof value === "string" ? value.trim() : fallback)
const sha256 = (text) => createHash("sha256").update(String(text ?? ""), "utf8").digest("hex")
const SAFE_RUN_ID = /^[A-Za-z0-9_.-]{1,80}$/

function normalizeModel(value) {
  if (value === undefined || value === null) return undefined
  if (typeof value === "string" && value.trim()) return { providerID: "auto", modelID: value.trim() }
  if (isLeanModel(value)) return { providerID: value.providerID.trim(), modelID: value.modelID.trim() }
  throw new DraftingRunsError("model must name providerID and modelID.", "invalid_model", 400)
}

function sanitizeMaterials(value) {
  return value.flatMap((row, index) => {
    if (!row || typeof row !== "object") return []
    const text = typeof row.text === "string" ? row.text : typeof row.content === "string" ? row.content : ""
    return [{ id: str(row.id) || `m${index + 1}`, name: str(row.name) || str(row.title) || `material-${index + 1}`, text }]
  })
}

export function createDraftingRunsService({
  db, docs, docx, dbPath, rootDir, sessionPort, sessionsFactory, request, pollMs, turnTimeoutMs,
  registerDeliverable, settleMs = 5_000,
} = {}) {
  const runsRoot = rootDir ?? (dbPath
    ? path.join(path.dirname(dbPath), "drafting-runs")
    : path.join(process.env.JUSCITE_DATA_DIR ?? process.cwd(), "docs-drafting-runs"))
  mkdirSync(runsRoot, { recursive: true })
  const running = new Set()
  const coordinators = new Map()
  const piClient = createPiTurnClient({ request, pollMs, timeoutMs: turnTimeoutMs })
  const runDirOf = (runId) => path.join(runsRoot, String(runId))

  const makeSessions = (directory) => {
    if (typeof sessionsFactory === "function") return sessionsFactory(directory)
    if (sessionPort) return sessionPort
    return engineSessionPort({ request, pollMs, timeoutMs: turnTimeoutMs, client: piClient, model: readLeanState(directory)?.model })
  }

  async function defaultRegisterDeliverable(item) {
    if (!docs) return { ok: false, skipped: true, contentSha: sha256(item.content) }
    const contentSha = sha256(item.content)
    const previousItems = readLeanJson(item.directory, "deliverables.json")?.items ?? []
    const previous = previousItems.find((row) => row.key === item.key)
    if (item.canonical && item.documentId) {
      const current = docs.getDocument(item.documentId)
      if (current.deleted_at) return { ok: false, conflict: { code: "document_deleted", documentId: current.id }, documentId: current.id, revision: current.revision, contentSha }
      if (item.expectedRevision !== undefined && item.expectedRevision !== null && Number(item.expectedRevision) !== current.revision) {
        return { ok: false, conflict: { code: "document_revision_changed", expectedRevision: item.expectedRevision, currentRevision: current.revision }, documentId: current.id, revision: current.revision, contentSha }
      }
      try {
        const updated = docs.updateDocument(item.documentId, {
          expected_revision: item.expectedRevision ?? current.revision, content: item.content,
          note: `lean drafting run ${item.runId ?? ""}`.trim(),
        })
        return { ok: true, documentId: updated.id, revision: updated.revision, contentSha, created: false }
      } catch (error) {
        return { ok: false, conflict: { code: error?.code ?? "document_update_conflict", reason: error?.message ?? String(error) }, documentId: current.id, revision: current.revision, contentSha }
      }
    }
    if (previous?.documentId) {
      let current
      try { current = docs.getDocument(previous.documentId) } catch { current = undefined }
      if (current && !current.deleted_at) {
        if (current.revision === previous.revision && sha256(current.content) === contentSha) {
          return { ok: true, documentId: current.id, revision: current.revision, contentSha, created: false }
        }
        if (current.revision !== previous.revision && sha256(current.content) !== contentSha) {
          return { ok: false, conflict: { code: "document_revision_changed", documentId: current.id, expectedRevision: previous.revision, currentRevision: current.revision }, documentId: current.id, revision: current.revision, contentSha }
        }
        try {
          const updated = docs.updateDocument(previous.documentId, { expected_revision: current.revision, content: item.content, note: `lean drafting run ${item.runId ?? ""} (rerun)`.trim() })
          return { ok: true, documentId: updated.id, revision: updated.revision, contentSha, created: false }
        } catch (error) {
          return { ok: false, conflict: { code: error?.code ?? "document_update_conflict", reason: error?.message ?? String(error) }, documentId: current.id, revision: current.revision, contentSha }
        }
      }
    }
    const created = docs.createDocument({
      title: item.title, kind: item.kind ?? "合同", case_id: item.caseId ?? "", content: item.content,
      artifact_role: "deliverable", source_of: item.sourceOf ?? "", deliverable_batch: item.batch ?? "",
    })
    return { ok: true, documentId: created.id, revision: created.revision, contentSha, created: true }
  }

  function changedAfterCheck(directory, gate) {
    if (!gate || !Array.isArray(gate.deliverables) || gate.deliverables.length === 0) return null
    const changed = []
    const missing = []
    for (const row of gate.deliverables) {
      if (!row.documentId) continue
      let current
      try { current = docs.getDocument(row.documentId) } catch { current = undefined }
      if (!current || current.deleted_at) { missing.push(row.title || row.key); continue }
      if (Number(current.revision) !== Number(row.revision) || sha256(String(current.content ?? "")) !== String(row.contentSha ?? "")) {
        changed.push(row.title || row.key)
      }
    }
    if (!changed.length && !missing.length) return null
    return { since: gate.checked_at ?? null, documents: changed, missing }
  }

  function statusOfRun(directory, runId) {
    const state = readLeanState(directory)
    if (!state) return undefined
    const gate = readLeanJson(directory, "gate.json") ?? null
    const changes = readLeanJson(directory, "changes.json") ?? null
    const apply = readLeanJson(directory, "apply.json") ?? null
    const reviews = readLeanJson(directory, "reviews/reviews.json") ?? null
    const plan = readLeanPlan(directory) ?? null
    const deliverables = readLeanJson(directory, "deliverables.json")?.items ?? []
    const questions = readQuestions(directory)
    const pending = pendingLeanRequests(directory)
    const eventAt = lastLeanEventAt(directory)
    const changed = changedAfterCheck(directory, gate)
    return {
      ok: true, runId, ...state,
      in_flight: coordinators.has(directory),
      stopped: draftingRunStopped(state),
      pending_requests: pending.length,
      queued_answer_ids: [...queuedAnswerIDs(directory)],
      updates: leanUserUpdates(directory),
      open_items: currentOpenItems(directory),
      open_questions: questions.filter((question) => question.status !== "answered"),
      questions,
      gate, plan, documents: deliverables, reviews, changes, apply,
      register: issueRegister(directory),
      changed_after_check: changed,
      last_progress_at: eventAt && eventAt > state.updated_at ? eventAt : state.updated_at,
      request: (readLeanText(directory, "request.md") ?? "").trim() || null,
      ...(gate ? {
        // 交付后律师改稿：旧审查结果不再冒充当前执行就绪，只保留 changed_after_check 披露。
        execution_ready: Boolean(gate.execution_ready) && !changed, gate_stale: Boolean(changed), authority: gate.authority,
      } : {}),
    }
  }

  function archivePrevious(directory, previous) {
    const archiveRoot = path.join(runsRoot, "_archive")
    mkdirSync(archiveRoot, { recursive: true })
    const stamp = `${String(previous.created_at ?? Date.now()).replace(/[^A-Za-z0-9_-]/g, "")}-${String(previous.owner_session_id ?? "run").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24)}-${Date.now()}`
    try { renameSync(leanDir(directory), path.join(archiveRoot, stamp)) } catch { /* 旧目录已不在则不阻断新 run */ }
  }

  function launch(directory, sessions) {
    const queuedAtLaunch = new Set(pendingLeanRequests(directory))
    const pause = new AbortController()
    const coordinator = { pause, stopped: Promise.resolve(), queuedAtPause: new Set() }
    coordinators.set(directory, coordinator)
    const deps = {
      sessions,
      registerDeliverable: registerDeliverable ?? defaultRegisterDeliverable,
      pause: pause.signal,
    }
    coordinator.stopped = runLean(directory, deps)
      .then(() => undefined, (error) => {
        console.error("lean drafting run stopped", { run_ref: matterRelative(directory, directory), message: error?.message ?? String(error) })
        const state = readLeanState(directory)
        if (state?.status === "running") {
          writeLeanState(directory, { ...state, status: "failed", stop_reason: `Drafting stopped by a runtime error: ${matterRelative(directory, error?.message ?? String(error))}` })
        }
      })
      .finally(() => {
        if (coordinators.get(directory) === coordinator) coordinators.delete(directory)
        running.delete(directory)
        const state = readLeanState(directory)
        const pending = pendingLeanRequests(directory)
        if (state?.status !== "stopped" && !pause.signal.aborted
          && pending.some((name) => !queuedAtLaunch.has(name) && !coordinator.queuedAtPause.has(name))) {
          launch(directory, makeSessions(directory))
        }
      })
    return coordinator
  }

  function refuseStopped(state) {
    if (state && draftingRunStopped(state)) {
      throw new DraftingRunsError("This draft was stopped. Send a new drafting request to start a new draft.", "lean_run_stopped", 409)
    }
  }

  function mapQuestionError(error, directory) {
    if (error instanceof LeanQuestionError) {
      const status = error.code === "not_found" ? 404 : error.code === "invalid_answer" ? 400 : 409
      return new DraftingRunsError(error.message, error.code, status)
    }
    return error
  }

  const service = {
    runsRoot,

    async start(input = {}) {
      const requestText = typeof input.request === "string" ? input.request.trim() : ""
      if (!requestText || requestText.length > 50_000) throw new DraftingRunsError("request must contain 1-50,000 characters.", "invalid_request", 400)
      const runId = input.runId !== undefined ? String(input.runId).trim() : `run-${randomUUID()}`
      if (!SAFE_RUN_ID.test(runId)) throw new DraftingRunsError("runId must be a safe id of 1-80 characters.", "invalid_run_id", 400)
      const directory = runDirOf(runId)
      if (coordinators.has(directory)) throw new DraftingRunsError("A lean drafting run is already in progress for this run.", "lean_run_in_progress", 409)
      const previous = readLeanState(directory)
      if (previous && !["completed", "failed"].includes(previous.status)) {
        throw new DraftingRunsError("This run has not finished; continue it or answer its questions instead of starting another.", "lean_run_awaiting_continue", 409)
      }
      if (!previous && leanStateExists(directory)) throw new DraftingRunsError("This run's lean drafting state cannot be read.", "drafting_profile_conflict", 409)
      const model = normalizeModel(input.model)
      const sessions = makeSessions(directory)
      running.add(directory)
      let ownerSessionID
      try {
        if (previous) archivePrevious(directory, previous)
        ownerSessionID = await sessions.createSession({
          directory, agent: "lean-drafting-owner", title: "Lean drafting", model: model ?? null,
          metadata: { redline_role: "lean-drafting-owner", lean_run_id: runId },
        })
        initLeanState(directory, {
          runId, caseId: str(input.caseId), documentId: str(input.documentId),
          sourceRevision: Number.isSafeInteger(input.sourceRevision) ? input.sourceRevision : null,
          request: requestText, materials: Array.isArray(input.materials) ? sanitizeMaterials(input.materials) : [],
          ownerSessionID, model: model ?? null,
          workingDraft: typeof input.workingDraft === "string" ? input.workingDraft : undefined,
          chatInstructions: typeof input.chatInstructions === "string" ? input.chatInstructions : undefined,
        })
      } catch (error) {
        running.delete(directory)
        if (error instanceof DraftingRunsError) throw error
        throw new DraftingRunsError(`Could not start lean drafting run: ${error?.message ?? error}`, "lean_start_failed", 502)
      }
      launch(runDirOf(runId), sessions)
      return { ok: true, profile: "lean", mode: "started", runId, ownerSessionID, status: statusOfRun(directory, runId) }
    },

    async status(input = {}) {
      const runId = str(input.runId)
      if (!SAFE_RUN_ID.test(runId)) throw new DraftingRunsError("runId is required.", "invalid_run_id", 400)
      const status = statusOfRun(runDirOf(runId), runId)
      if (!status) throw new DraftingRunsError("This run has no lean drafting run.", "lean_run_not_found", 404)
      return status
    },

    async list(input = {}) {
      const caseId = str(input.caseId)
      const items = []
      for (const name of existsSync(runsRoot) ? readdirSync(runsRoot, { withFileTypes: true }) : []) {
        if (!name.isDirectory() || !SAFE_RUN_ID.test(name.name)) continue
        const directory = path.join(runsRoot, name.name)
        const state = readLeanState(directory)
        if (!state) continue
        if (caseId && state.case_id !== caseId) continue
        const gate = readLeanJson(directory, "gate.json") ?? null
        items.push({
          runId: name.name, request: (readLeanText(directory, "request.md") ?? "").trim().slice(0, 500),
          status: state.status, case_id: state.case_id, document_id: state.document_id,
          created_at: state.created_at, updated_at: state.updated_at,
          in_flight: coordinators.has(directory), stopped: draftingRunStopped(state),
          gate_status: gate?.status ?? null, owner_session_id: state.owner_session_id,
        })
      }
      items.sort((left, right) => String(right.updated_at).localeCompare(String(left.updated_at)))
      return { ok: true, items }
    },

    async resume(input = {}) {
      const runId = str(input.runId)
      if (!SAFE_RUN_ID.test(runId)) throw new DraftingRunsError("runId is required.", "invalid_run_id", 400)
      const directory = runDirOf(runId)
      if (!leanStateExists(directory)) throw new DraftingRunsError("This run has no lean drafting run.", "lean_run_not_found", 404)
      const state = readLeanState(directory)
      refuseStopped(state)
      let model
      if (input.model !== undefined) {
        if (!isLeanModel(input.model)) throw new DraftingRunsError("Continue names a model by its providerID and modelID.", "invalid_model", 400)
        model = { providerID: input.model.providerID.trim(), modelID: input.model.modelID.trim() }
      }
      const queued = enqueueLeanRequest(directory, { kind: "continue", ...(model ? { model } : {}) })
      if (!coordinators.has(directory)) { running.add(directory); launch(directory, makeSessions(directory)) }
      return { ok: true, profile: "lean", mode: "queued", request_id: queued.id, runId, status: statusOfRun(directory, runId) }
    },

    async answer(input = {}) {
      const runId = str(input.runId)
      if (!SAFE_RUN_ID.test(runId)) throw new DraftingRunsError("runId is required.", "invalid_run_id", 400)
      const directory = runDirOf(runId)
      if (!leanStateExists(directory)) throw new DraftingRunsError("This run has no lean drafting run.", "lean_run_not_found", 404)
      const state = readLeanState(directory)
      refuseStopped(state)
      const questionId = str(input.question_id ?? input.questionId)
      if (!questionId) throw new DraftingRunsError("question_id is required.", "invalid_question", 400)
      const given = ["answer", "option_id", "decide_for_me"].filter((key) => key in input)
      if (given.length !== 1 || ("option_id" in input && typeof input.option_id !== "string")
        || ("decide_for_me" in input && input.decide_for_me !== true)) {
        throw new DraftingRunsError("Send exactly one of answer text, option_id or decide_for_me: true.", "invalid_answer", 400)
      }
      const form = "decide_for_me" in input ? { adopt: true } : "option_id" in input ? { option_id: input.option_id } : { text: typeof input.answer === "string" ? input.answer : "" }
      const question = readQuestions(directory).find((row) => row.id === questionId)
      const effective = question && queuedAnswerIDs(directory).has(question.id) ? { ...question, status: "answered" } : question
      try { answerWith(effective, form) } catch (error) { throw mapQuestionError(error, directory) }
      const queued = enqueueLeanRequest(directory, "adopt" in form
        ? { kind: "answer", question_id: questionId, adopt: true }
        : "option_id" in form ? { kind: "answer", question_id: questionId, option_id: form.option_id }
          : { kind: "answer", question_id: questionId, answer: validateAnswerText(form.text) })
      if (!coordinators.has(directory)) { running.add(directory); launch(directory, makeSessions(directory)) }
      return { ok: true, profile: "lean", mode: "queued", request_id: queued.id, runId, status: statusOfRun(directory, runId) }
    },

    async update(input = {}) {
      const runId = str(input.runId)
      if (!SAFE_RUN_ID.test(runId)) throw new DraftingRunsError("runId is required.", "invalid_run_id", 400)
      const directory = runDirOf(runId)
      const state = readLeanState(directory)
      if (!state) throw new DraftingRunsError("This run has no lean drafting run.", "lean_run_not_found", 404)
      if (input.ownerSessionID !== undefined && input.ownerSessionID !== state.owner_session_id) {
        throw new DraftingRunsError("The active drafting run changed. Reload before sending this update.", "lean_run_changed", 409)
      }
      refuseStopped(state)
      if (state.status === "completed") throw new DraftingRunsError("This update was not sent: this draft is complete. Keep further changes for a later amendment.", "lean_update_too_late", 409)
      const text = typeof input.text === "string" ? input.text.replace(/\r\n?/g, "\n").trim() : ""
      if (!text || text.length > 20_000) throw new DraftingRunsError("An update must contain 1-20,000 characters.", "invalid_update", 400)
      const queued = enqueueLeanRequest(directory, { kind: "update", text })
      if (!coordinators.has(directory)) { running.add(directory); launch(directory, makeSessions(directory)) }
      return { ok: true, profile: "lean", mode: "queued", request_id: queued.id, runId, status: statusOfRun(directory, runId) }
    },

    async pause(input = {}) {
      const runId = str(input.runId)
      if (!SAFE_RUN_ID.test(runId)) throw new DraftingRunsError("runId is required.", "invalid_run_id", 400)
      const directory = runDirOf(runId)
      const state = readLeanState(directory)
      if (!state) throw new DraftingRunsError("This run has no lean drafting run.", "lean_run_not_found", 404)
      if (input.ownerSessionID !== undefined && input.ownerSessionID !== state.owner_session_id) {
        throw new DraftingRunsError("The active drafting run changed. Reload before pausing it.", "lean_run_changed", 409)
      }
      const coordinator = coordinators.get(directory)
      if (!coordinator) throw new DraftingRunsError("This drafting run is not working, so there is nothing to pause.", "lean_run_not_working", 409)
      if (!coordinator.pause.signal.aborted) {
        coordinator.queuedAtPause = new Set(pendingLeanRequests(directory))
        coordinator.pause.abort()
      }
      let timer
      const settled = await Promise.race([
        coordinator.stopped.then(() => true),
        new Promise((resolve) => { timer = setTimeout(() => resolve(false), Number(input.settleMs ?? settleMs)) }),
      ])
      clearTimeout(timer)
      return { ok: true, profile: "lean", mode: settled ? "paused" : "pausing", runId, status: statusOfRun(directory, runId) }
    },

    async stop(input = {}) {
      const runId = str(input.runId)
      if (!SAFE_RUN_ID.test(runId)) throw new DraftingRunsError("runId is required.", "invalid_run_id", 400)
      const directory = runDirOf(runId)
      const state = readLeanState(directory)
      if (!state) throw new DraftingRunsError("This run has no lean drafting run.", "lean_run_not_found", 404)
      if (input.ownerSessionID !== undefined && input.ownerSessionID !== state.owner_session_id) {
        throw new DraftingRunsError("The active drafting run changed. Reload before stopping it.", "lean_run_changed", 409)
      }
      if (state.status === "stopped") return { ok: true, profile: "lean", mode: "stopped", runId, status: statusOfRun(directory, runId) }
      if (state.status === "completed") throw new DraftingRunsError("This drafting run has already finished, so there is nothing to stop.", "lean_run_not_stoppable", 409)
      const coordinator = coordinators.get(directory)
      if (coordinator) {
        coordinator.queuedAtPause = new Set(pendingLeanRequests(directory))
        if (!coordinator.pause.signal.aborted) coordinator.pause.abort()
        let timer
        await Promise.race([
          coordinator.stopped.then(() => true),
          new Promise((resolve) => { timer = setTimeout(() => resolve(false), Number(input.settleMs ?? settleMs)) }),
        ])
        clearTimeout(timer)
      }
      const current = readLeanState(directory) ?? state
      if (current.status === "completed") throw new DraftingRunsError("This drafting run has already finished, so there is nothing to stop.", "lean_run_not_stoppable", 409)
      stopLeanRun(directory, current)
      return { ok: true, profile: "lean", mode: "stopped", runId, status: statusOfRun(directory, runId) }
    },

    statusOf: (runId) => statusOfRun(runDirOf(runId), runId),
    directoryOf: (runId) => runDirOf(runId),
    isRunning: (runId) => coordinators.has(runDirOf(runId)),
    async idle(runId, timeoutMs = 15_000) {
      const directory = runDirOf(runId)
      const deadline = Date.now() + timeoutMs
      while (coordinators.has(directory) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10))
      return !coordinators.has(directory)
    },
  }
  return service
}

export function mountDraftingRuns(ctx, { apiRoute, json, service }) {
  if (!service) throw new Error("mountDraftingRuns requires a service instance")
  apiRoute("/drafting-runs/start", ["POST"], async (request) => json(await service.start((await request.json()) ?? {})))
  apiRoute("/drafting-runs/status", ["GET", "HEAD"], async (request) => {
    const query = Object.fromEntries(new URL(request.url).searchParams)
    return json(await service.status({ runId: query.runId }))
  })
  apiRoute("/drafting-runs/list", ["GET", "HEAD"], async (request) => {
    const query = Object.fromEntries(new URL(request.url).searchParams)
    return json(await service.list({ caseId: query.caseId }))
  })
  apiRoute("/drafting-runs/resume", ["POST"], async (request) => json(await service.resume((await request.json()) ?? {}), 202))
  apiRoute("/drafting-runs/answer", ["POST"], async (request) => json(await service.answer((await request.json()) ?? {}), 202))
  apiRoute("/drafting-runs/update", ["POST"], async (request) => json(await service.update((await request.json()) ?? {}), 202))
  apiRoute("/drafting-runs/pause", ["POST"], async (request) => {
    const result = await service.pause((await request.json()) ?? {})
    return json(result, result.mode === "paused" ? 200 : 202)
  })
  apiRoute("/drafting-runs/stop", ["POST"], async (request) => json(await service.stop((await request.json()) ?? {})))
  return service
}

// ---------------------------------------------------------------------------
// A0950：文档→现 thread/turn 与基准 revision 链接（docs 同库表，不复制正文/工具结果）
// ---------------------------------------------------------------------------
export function createDocumentAiSessionsService({ db, docs, request, pollMs } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS doc_ai_sessions (
    document_id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL DEFAULT '',
    thread_id TEXT NOT NULL,
    last_turn_id TEXT NOT NULL DEFAULT '',
    base_revision INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  )`)
  const nowIso = () => new Date().toISOString()
  const rowOf = (documentId) => db.prepare("SELECT document_id AS documentId, case_id AS caseId, thread_id AS threadId, last_turn_id AS lastTurnId, base_revision AS baseRevision, updated_at AS updatedAt FROM doc_ai_sessions WHERE document_id = ?").get(str(documentId))

  function documentOf(documentId, caseId, signal) {
    let document
    try { document = docs.getDocument(str(documentId)) } catch { document = undefined }
    if (!document || document.deleted_at) throw new DraftingRunsError("文书不存在或已删除", "document_not_found", 404)
    if (caseId && document.case_id && document.case_id !== caseId) throw new DraftingRunsError("案卷与文书归属不匹配，拒绝串案恢复", "case_mismatch", 403)
    return document
  }

  async function fetchThread(threadId, signal) {
    if (typeof request !== "function") return undefined
    try {
      const value = await request(`/v1/threads/${encodeURIComponent(threadId)}`, undefined, undefined, signal)
      return value && (value.id === threadId || value.thread?.id === threadId || Array.isArray(value.turns)) ? value : undefined
    } catch { return undefined }
  }

  return {
    async bind(input = {}, options = {}) {
      const document = documentOf(input.documentId, str(input.caseId), options.signal)
      if (input.caseId !== undefined && str(input.caseId) !== "" && document.case_id !== "" && document.case_id !== str(input.caseId)) {
        throw new DraftingRunsError("案卷与文书归属不匹配", "case_mismatch", 403)
      }
      const threadId = str(input.threadId)
      if (!threadId || threadId.length > 160) throw new DraftingRunsError("threadId is required", "invalid_thread_id", 400)
      const baseRevision = input.baseRevision === undefined || input.baseRevision === null ? document.revision : Number(input.baseRevision)
      if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) throw new DraftingRunsError("baseRevision must be a positive integer", "invalid_revision", 400)
      if (typeof request === "function") {
        const thread = await fetchThread(threadId, options.signal)
        if (!thread) throw new DraftingRunsError("Pi thread not found for binding", "thread_not_found", 404)
      }
      const caseId = str(input.caseId) || document.case_id || ""
      const lastTurnId = str(input.lastTurnId ?? input.last_turn_id)
      db.prepare(`INSERT INTO doc_ai_sessions (document_id, case_id, thread_id, last_turn_id, base_revision, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(document_id) DO UPDATE SET case_id=excluded.case_id, thread_id=excluded.thread_id,
          last_turn_id=excluded.last_turn_id, base_revision=excluded.base_revision, updated_at=excluded.updated_at`)
        .run(document.id, caseId, threadId, lastTurnId, baseRevision, nowIso())
      return { ok: true, link: rowOf(document.id), document: { id: document.id, revision: document.revision, case_id: document.case_id, title: document.title } }
    },

    async get(input = {}, options = {}) {
      const document = documentOf(input.documentId, str(input.caseId), options.signal)
      const link = rowOf(document.id)
      if (!link) return { ok: true, linked: false, document: { id: document.id, revision: document.revision, case_id: document.case_id, title: document.title } }
      if (link.caseId && document.case_id && link.caseId !== document.case_id) {
        throw new DraftingRunsError("案卷与文书归属不匹配，拒绝串案恢复", "case_mismatch", 403)
      }
      const revisionChanged = Number(link.baseRevision) !== Number(document.revision)
      // 只读现 thread：queued 保持 queued，不自行开跑新 turn。
      const thread = await fetchThread(link.threadId, options.signal)
      const turns = Array.isArray(thread?.turns) ? thread.turns.map((turn) => ({
        id: turn.id, status: turn.status, items: Array.isArray(turn.items) ? turn.items : [],
        ...(turn.error ? { error: turn.error } : {}),
      })) : []
      return {
        ok: true, linked: true, link, resumable: !revisionChanged,
        ...(revisionChanged ? {
          code: "document_revision_changed",
          reason: "文档基准 revision 已变更：不自动恢复覆盖当前原件；请重读当前版本后由用户合并。",
          currentRevision: document.revision, baseRevision: link.baseRevision,
        } : {}),
        document: { id: document.id, revision: document.revision, case_id: document.case_id, title: document.title },
        thread: thread ? {
          id: thread.id ?? link.threadId, status: thread.status ?? null,
          turns, latestAssistantText: thread.latestAssistantText ?? "", pendingTurnIds: thread.pendingTurnIds ?? [],
          queued: turns.some((turn) => turn.status === "queued") || thread.status === "queued",
          ...(thread.runningTurnId ? { runningTurnId: thread.runningTurnId } : {}),
        } : null,
      }
    },

    async continueTurn(input = {}, options = {}) {
      const document = documentOf(input.documentId, str(input.caseId), options.signal)
      const link = rowOf(document.id)
      if (!link) throw new DraftingRunsError("该文书尚未绑定 AI 会话", "ai_session_not_linked", 404)
      if (link.caseId && document.case_id && link.caseId !== document.case_id) throw new DraftingRunsError("案卷与文书归属不匹配，拒绝串案恢复", "case_mismatch", 403)
      if (Number(link.baseRevision) !== Number(document.revision)) {
        throw new DraftingRunsError("文档基准 revision 已变更：不自动旧稿覆盖，请重读当前版本后由用户合并。", "document_revision_changed", 409)
      }
      if (typeof request !== "function") throw new DraftingRunsError("Pi runtime is not connected", "runtime_unavailable", 503)
      const note = str(input.note ?? input.text)
      if (note.length > 20_000) throw new DraftingRunsError("note must be at most 20,000 characters", "invalid_note", 400)
      const prompt = [
        `Continue the interrupted drafting task from turn ${link.lastTurnId || "previous"} on this same thread.`,
        `The document is at revision ${document.revision}. Already-successful tool writes are not re-executed; reuse their recorded results.`,
        note ? `Lawyer note:\n${note}` : "",
      ].filter(Boolean).join("\n")
      const turn = await request(`/v1/threads/${encodeURIComponent(link.threadId)}/turns`, {
        prompt, displayText: "Continue drafting", mode: "agent", clientRequestId: randomUUID(), queue: true,
      }, undefined, options.signal)
      const turnId = turn?.turnId ?? turn?.id
      if (typeof turnId !== "string" || !turnId) throw new DraftingRunsError("Pi did not return a real turnId", "turn_not_created", 502)
      db.prepare("UPDATE doc_ai_sessions SET last_turn_id = ?, base_revision = ?, updated_at = ? WHERE document_id = ?")
        .run(turnId, document.revision, nowIso(), document.id)
      return {
        ok: true, threadId: link.threadId, turnId, referencedTurnId: link.lastTurnId || null,
        baseRevision: document.revision, replayedWrites: false,
      }
    },
  }
}

export function mountDocumentAiSessions(ctx, { apiRoute, json, service }) {
  apiRoute("/drafting/ai-sessions/bind", ["POST"], async (request) => json(await service.bind((await request.json()) ?? {}, { signal: request.signal })))
  apiRoute("/drafting/ai-sessions/get", ["GET", "HEAD"], async (request) => {
    const query = Object.fromEntries(new URL(request.url).searchParams)
    return json(await service.get({ documentId: query.documentId ?? query.id, caseId: query.caseId }, { signal: request.signal }))
  })
  apiRoute("/drafting/ai-sessions/continue", ["POST"], async (request) => json(await service.continueTurn((await request.json()) ?? {}, { signal: request.signal })))
  return service
}
