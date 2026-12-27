import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import path from 'node:path'
import { str } from '../shared/utils.js'
import {
  answerWith, currentOpenItems, initLeanState, leanDir, LeanQuestionError,
  leanStateExists, matterRelative, readLeanJson, readLeanState, readLeanText,
  readQuestions, validateAnswerText, writeLeanState, writeLeanText,
} from '../upstream/ooxml-redline/core/workflows/lean/state.js'
import {
  draftingRunStopped, enqueueLeanRequest, isLeanModel, leanUserUpdates,
  pendingLeanRequests, queuedAnswerIDs,
} from '../upstream/ooxml-redline/core/workflows/lean/requests.js'
import { runLean, stopLeanRun } from '../upstream/ooxml-redline/core/workflows/lean/runner.js'
import { readLeanPlan } from '../upstream/ooxml-redline/core/workflows/lean/plan.js'
import { issueRegister } from '../upstream/ooxml-redline/core/workflows/lean/register.js'
import { lastLeanEventAt } from '../upstream/ooxml-redline/core/workflows/lean/events.js'
import {
  DRAFTING_MATERIAL_BUDGET, DraftingRunsError, normalizeModel,
  planDraftingMaterials, SAFE_RUN_ID, sanitizeMaterials, sha256,
} from './runs-materials.js'

const mapQuestionError = (err) => (err instanceof LeanQuestionError
  ? new DraftingRunsError(err.message, err.code, err.code === 'not_found' ? 404 : err.code === 'invalid_answer' ? 400 : 409)
  : err)

const refuseStopped = (state) => {
  if (state && draftingRunStopped(state)) throw new DraftingRunsError('This draft was stopped. Send a new drafting request to start a new draft.', 'lean_run_stopped', 409)
}

export async function defaultRegisterDeliverable(docs, item) {
  const contentSha = sha256(item.content)
  if (!docs) return { ok: false, skipped: true, contentSha }
  const previous = (readLeanJson(item.directory, 'deliverables.json')?.items ?? []).find((r) => r.key === item.key)
  if (item.canonical && item.documentId) {
    const current = docs.getDocument(item.documentId)
    if (current.deleted_at) return { ok: false, conflict: { code: 'document_deleted', documentId: current.id }, documentId: current.id, revision: current.revision, contentSha }
    if (item.expectedRevision !== undefined && item.expectedRevision !== null && Number(item.expectedRevision) !== current.revision) {
      return { ok: false, conflict: { code: 'document_revision_changed', expectedRevision: item.expectedRevision, currentRevision: current.revision }, documentId: current.id, revision: current.revision, contentSha }
    }
    try {
      const updated = docs.updateDocument(item.documentId, { expected_revision: item.expectedRevision ?? current.revision, content: item.content, note: `lean drafting run ${item.runId ?? ''}`.trim() })
      return { ok: true, documentId: updated.id, revision: updated.revision, contentSha, created: false }
    } catch (error) {
      return { ok: false, conflict: { code: error?.code ?? 'document_update_conflict', reason: error?.message ?? String(error) }, documentId: current.id, revision: current.revision, contentSha }
    }
  }
  if (previous?.documentId) {
    let current
    try { current = docs.getDocument(previous.documentId) } catch { current = undefined }
    if (current && !current.deleted_at) {
      if (current.revision === previous.revision && sha256(current.content) === contentSha) return { ok: true, documentId: current.id, revision: current.revision, contentSha, created: false }
      if (current.revision !== previous.revision && sha256(current.content) !== contentSha) {
        return { ok: false, conflict: { code: 'document_revision_changed', documentId: current.id, expectedRevision: previous.revision, currentRevision: current.revision }, documentId: current.id, revision: current.revision, contentSha }
      }
      try {
        const updated = docs.updateDocument(previous.documentId, { expected_revision: current.revision, content: item.content, note: `lean drafting run ${item.runId ?? ''} (rerun)`.trim() })
        return { ok: true, documentId: updated.id, revision: updated.revision, contentSha, created: false }
      } catch (error) {
        return { ok: false, conflict: { code: error?.code ?? 'document_update_conflict', reason: error?.message ?? String(error) }, documentId: current.id, revision: current.revision, contentSha }
      }
    }
  }
  const created = docs.createDocument({ title: item.title, kind: item.kind ?? '合同', case_id: item.caseId ?? '', content: item.content, artifact_role: 'deliverable', source_of: item.sourceOf ?? '', deliverable_batch: item.batch ?? '' })
  return { ok: true, documentId: created.id, revision: created.revision, contentSha, created: true }
}

function changedAfterCheck(docs, gate) {
  if (!gate || !Array.isArray(gate.deliverables) || !gate.deliverables.length) return null
  const changed = [], missing = []
  for (const row of gate.deliverables) {
    if (!row.documentId) continue
    let current
    try { current = docs.getDocument(row.documentId) } catch { current = undefined }
    if (!current || current.deleted_at) { missing.push(row.title || row.key); continue }
    if (Number(current.revision) !== Number(row.revision) || sha256(String(current.content ?? '')) !== String(row.contentSha ?? '')) changed.push(row.title || row.key)
  }
  return changed.length || missing.length ? { since: gate.checked_at ?? null, documents: changed, missing } : null
}

export function statusOfRun(c, directory, runId) {
  const state = readLeanState(directory)
  if (!state) return undefined
  const gate = readLeanJson(directory, 'gate.json') ?? null
  const questions = readQuestions(directory), eventAt = lastLeanEventAt(directory), changed = changedAfterCheck(c.docs, gate)
  return {
    ok: true, runId, ...state,
    material_coverage: readLeanJson(directory, 'material-coverage.json') ?? null,
    in_flight: c.coordinators.has(directory), stopped: draftingRunStopped(state),
    pending_requests: pendingLeanRequests(directory).length, queued_answer_ids: [...queuedAnswerIDs(directory)],
    updates: leanUserUpdates(directory), open_items: currentOpenItems(directory),
    open_questions: questions.filter((q) => q.status !== 'answered'), questions, gate,
    plan: readLeanPlan(directory) ?? null, documents: readLeanJson(directory, 'deliverables.json')?.items ?? [],
    reviews: readLeanJson(directory, 'reviews/reviews.json') ?? null, changes: readLeanJson(directory, 'changes.json') ?? null,
    apply: readLeanJson(directory, 'apply.json') ?? null, register: issueRegister(directory),
    changed_after_check: changed, last_progress_at: eventAt && eventAt > state.updated_at ? eventAt : state.updated_at,
    request: (readLeanText(directory, 'request.md') ?? '').trim() || null,
    ...(gate ? { execution_ready: Boolean(gate.execution_ready) && !changed, gate_stale: Boolean(changed), authority: gate.authority } : {}),
  }
}

export function launchCoordinator(c, directory, sessions) {
  const queuedAtLaunch = new Set(pendingLeanRequests(directory)), pause = new AbortController()
  const coordinator = { pause, stopped: Promise.resolve(), queuedAtPause: new Set() }
  c.coordinators.set(directory, coordinator)
  const deps = { sessions, registerDeliverable: c.registerDeliverable, pause: pause.signal }
  coordinator.stopped = runLean(directory, deps)
    .then(() => undefined, (error) => {
      console.error('lean drafting run stopped', { run_ref: matterRelative(directory, directory), message: error?.message ?? String(error) })
      const state = readLeanState(directory)
      if (state?.status === 'running') writeLeanState(directory, { ...state, status: 'failed', stop_reason: `Drafting stopped by a runtime error: ${matterRelative(directory, error?.message ?? String(error))}` })
    })
    .finally(() => {
      if (c.coordinators.get(directory) === coordinator) c.coordinators.delete(directory)
      c.running.delete(directory)
      const state = readLeanState(directory), pending = pendingLeanRequests(directory)
      if (state?.status !== 'stopped' && !pause.signal.aborted && pending.some((n) => !queuedAtLaunch.has(n) && !coordinator.queuedAtPause.has(n))) {
        launchCoordinator(c, directory, c.makeSessions(directory))
      }
    })
  return coordinator
}

async function settleCoordinator(coordinator, ms) {
  let timer
  const settled = await Promise.race([coordinator.stopped.then(() => true), new Promise((r) => { timer = setTimeout(() => r(false), ms) })])
  clearTimeout(timer)
  return settled
}

export async function startRun(c, input = {}) {
  const requestText = typeof input.request === 'string' ? input.request.trim() : ''
  if (!requestText || requestText.length > 50_000) throw new DraftingRunsError('request must contain 1-50,000 characters.', 'invalid_request', 400)
  const runId = input.runId !== undefined ? String(input.runId).trim() : `run-${randomUUID()}`
  if (!SAFE_RUN_ID.test(runId)) throw new DraftingRunsError('runId must be a safe id of 1-80 characters.', 'invalid_run_id', 400)
  const directory = c.runDirOf(runId)
  if (c.coordinators.has(directory)) throw new DraftingRunsError('A lean drafting run is already in progress for this run.', 'lean_run_in_progress', 409)
  const previous = readLeanState(directory)
  if (previous && !['completed', 'failed'].includes(previous.status)) throw new DraftingRunsError('This run has not finished; continue it or answer its questions instead of starting another.', 'lean_run_awaiting_continue', 409)
  if (!previous && leanStateExists(directory)) throw new DraftingRunsError("This run's lean drafting state cannot be read.", 'drafting_profile_conflict', 409)
  const model = normalizeModel(input.model), sessions = c.makeSessions(directory)
  c.running.add(directory)
  let ownerSessionID
  try {
    if (previous) {
      const archiveRoot = path.join(c.runsRoot, '_archive')
      mkdirSync(archiveRoot, { recursive: true })
      const stamp = `${String(previous.created_at ?? Date.now()).replace(/[^A-Za-z0-9_-]/g, '')}-${String(previous.owner_session_id ?? 'run').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24)}-${Date.now()}`
      try { renameSync(leanDir(directory), path.join(archiveRoot, stamp)) } catch {}
    }
    const rawMaterials = Array.isArray(input.materials) ? sanitizeMaterials(input.materials) : []
    const budget = Number.isFinite(Number(input.materialBudget)) && Number(input.materialBudget) > 0 ? Math.trunc(Number(input.materialBudget)) : DRAFTING_MATERIAL_BUDGET
    const materialPlan = planDraftingMaterials(rawMaterials, { budget })
    ownerSessionID = await sessions.createSession({ directory, agent: 'lean-drafting-owner', title: 'Lean drafting', model: model ?? null, metadata: { lean_role: 'lean-drafting-owner', lean_run_id: runId } })
    initLeanState(directory, {
      runId, caseId: str(input.caseId), documentId: str(input.documentId),
      sourceRevision: Number.isSafeInteger(input.sourceRevision) ? input.sourceRevision : null, request: requestText,
      materials: materialPlan.segments.map((r) => ({ id: r.id, name: r.name, fid: r.fid, revision: r.revision, text: r.promptText, complete: r.complete, omitted: r.omitted, coverage: r.ranges })),
      ownerSessionID, model: model ?? null,
      workingDraft: typeof input.workingDraft === 'string' ? input.workingDraft : undefined,
      chatInstructions: typeof input.chatInstructions === 'string' ? input.chatInstructions : undefined,
    })
    writeLeanText(directory, 'material-coverage.json', JSON.stringify({ budget: materialPlan.budget, totalChars: materialPlan.totalChars, usedChars: materialPlan.usedChars, complete: materialPlan.complete, coverage: materialPlan.coverage, unread: materialPlan.unread, omitted: materialPlan.omitted }, null, 2) + '\n')
  } catch (error) {
    c.running.delete(directory)
    if (error instanceof DraftingRunsError) throw error
    throw new DraftingRunsError(`Could not start lean drafting run: ${error?.message ?? error}`, 'lean_start_failed', 502)
  }
  launchCoordinator(c, directory, sessions)
  return { ok: true, profile: 'lean', mode: 'started', runId, ownerSessionID, status: statusOfRun(c, directory, runId) }
}

export function listRuns(c, input = {}) {
  const caseId = str(input.caseId), items = []
  for (const name of existsSync(c.runsRoot) ? readdirSync(c.runsRoot, { withFileTypes: true }) : []) {
    if (!name.isDirectory() || !SAFE_RUN_ID.test(name.name)) continue
    const directory = path.join(c.runsRoot, name.name), state = readLeanState(directory)
    if (!state || (caseId && state.case_id !== caseId)) continue
    const gate = readLeanJson(directory, 'gate.json') ?? null
    items.push({
      runId: name.name, request: (readLeanText(directory, 'request.md') ?? '').trim().slice(0, 500),
      status: state.status, case_id: state.case_id, document_id: state.document_id,
      created_at: state.created_at, updated_at: state.updated_at, in_flight: c.coordinators.has(directory),
      stopped: draftingRunStopped(state), gate_status: gate?.status ?? null, owner_session_id: state.owner_session_id,
    })
  }
  items.sort((l, r) => String(r.updated_at).localeCompare(String(l.updated_at)))
  return { ok: true, items }
}

function requireRunState(c, input, needState = true) {
  const runId = str(input.runId)
  if (!SAFE_RUN_ID.test(runId)) throw new DraftingRunsError('runId is required.', 'invalid_run_id', 400)
  const directory = c.runDirOf(runId)
  if (!leanStateExists(directory)) throw new DraftingRunsError('This run has no lean drafting run.', 'lean_run_not_found', 404)
  const state = readLeanState(directory)
  if (needState && !state) throw new DraftingRunsError('This run has no lean drafting run.', 'lean_run_not_found', 404)
  return { runId, directory, state }
}

export function resumeRun(c, input = {}) {
  const { runId, directory, state } = requireRunState(c, input, false)
  refuseStopped(state)
  let model
  if (input.model !== undefined) {
    if (!isLeanModel(input.model)) throw new DraftingRunsError('Continue names a model by its providerID and modelID.', 'invalid_model', 400)
    model = { providerID: input.model.providerID.trim(), modelID: input.model.modelID.trim() }
  }
  const queued = enqueueLeanRequest(directory, { kind: 'continue', ...(model ? { model } : {}) })
  if (!c.coordinators.has(directory)) { c.running.add(directory); launchCoordinator(c, directory, c.makeSessions(directory)) }
  return { ok: true, profile: 'lean', mode: 'queued', request_id: queued.id, runId, status: statusOfRun(c, directory, runId) }
}

export function answerRun(c, input = {}) {
  const { runId, directory, state } = requireRunState(c, input, false)
  refuseStopped(state)
  const questionId = str(input.question_id ?? input.questionId)
  if (!questionId) throw new DraftingRunsError('question_id is required.', 'invalid_question', 400)
  const given = ['answer', 'option_id', 'decide_for_me'].filter((k) => k in input)
  if (given.length !== 1 || ('option_id' in input && typeof input.option_id !== 'string') || ('decide_for_me' in input && input.decide_for_me !== true)) {
    throw new DraftingRunsError('Send exactly one of answer text, option_id or decide_for_me: true.', 'invalid_answer', 400)
  }
  const form = 'decide_for_me' in input ? { adopt: true } : 'option_id' in input ? { option_id: input.option_id } : { text: typeof input.answer === 'string' ? input.answer : '' }
  const q = readQuestions(directory).find((r) => r.id === questionId)
  const eff = q && queuedAnswerIDs(directory).has(q.id) ? { ...q, status: 'answered' } : q
  try { answerWith(eff, form) } catch (err) { throw mapQuestionError(err) }
  const queued = enqueueLeanRequest(directory, 'adopt' in form ? { kind: 'answer', question_id: questionId, adopt: true }
    : 'option_id' in form ? { kind: 'answer', question_id: questionId, option_id: form.option_id }
      : { kind: 'answer', question_id: questionId, answer: validateAnswerText(form.text) })
  if (!c.coordinators.has(directory)) { c.running.add(directory); launchCoordinator(c, directory, c.makeSessions(directory)) }
  return { ok: true, profile: 'lean', mode: 'queued', request_id: queued.id, runId, status: statusOfRun(c, directory, runId) }
}

export function updateRun(c, input = {}) {
  const { runId, directory, state } = requireRunState(c, input)
  if (input.ownerSessionID !== undefined && input.ownerSessionID !== state.owner_session_id) throw new DraftingRunsError('The active drafting run changed. Reload before sending this update.', 'lean_run_changed', 409)
  refuseStopped(state)
  if (state.status === 'completed') throw new DraftingRunsError('This update was not sent: this draft is complete. Keep further changes for a later amendment.', 'lean_update_too_late', 409)
  const text = typeof input.text === 'string' ? input.text.replace(/\r\n?/g, '\n').trim() : ''
  if (!text || text.length > 20_000) throw new DraftingRunsError('An update must contain 1-20,000 characters.', 'invalid_update', 400)
  const queued = enqueueLeanRequest(directory, { kind: 'update', text })
  if (!c.coordinators.has(directory)) { c.running.add(directory); launchCoordinator(c, directory, c.makeSessions(directory)) }
  return { ok: true, profile: 'lean', mode: 'queued', request_id: queued.id, runId, status: statusOfRun(c, directory, runId) }
}

export async function pauseRun(c, input = {}) {
  const { runId, directory, state } = requireRunState(c, input)
  if (input.ownerSessionID !== undefined && input.ownerSessionID !== state.owner_session_id) throw new DraftingRunsError('The active drafting run changed. Reload before pausing it.', 'lean_run_changed', 409)
  const coordinator = c.coordinators.get(directory)
  if (!coordinator) throw new DraftingRunsError('This drafting run is not working, so there is nothing to pause.', 'lean_run_not_working', 409)
  if (!coordinator.pause.signal.aborted) { coordinator.queuedAtPause = new Set(pendingLeanRequests(directory)); coordinator.pause.abort() }
  const settled = await settleCoordinator(coordinator, Number(input.settleMs ?? c.settleMs))
  return { ok: true, profile: 'lean', mode: settled ? 'paused' : 'pausing', runId, status: statusOfRun(c, directory, runId) }
}

export async function stopRun(c, input = {}) {
  const { runId, directory, state } = requireRunState(c, input)
  if (input.ownerSessionID !== undefined && input.ownerSessionID !== state.owner_session_id) throw new DraftingRunsError('The active drafting run changed. Reload before stopping it.', 'lean_run_changed', 409)
  if (state.status === 'stopped') return { ok: true, profile: 'lean', mode: 'stopped', runId, status: statusOfRun(c, directory, runId) }
  if (state.status === 'completed') throw new DraftingRunsError('This drafting run has already finished, so there is nothing to stop.', 'lean_run_not_stoppable', 409)
  const coordinator = c.coordinators.get(directory)
  if (coordinator) {
    coordinator.queuedAtPause = new Set(pendingLeanRequests(directory))
    if (!coordinator.pause.signal.aborted) coordinator.pause.abort()
    await settleCoordinator(coordinator, Number(input.settleMs ?? c.settleMs))
  }
  const current = readLeanState(directory) ?? state
  if (current.status === 'completed') throw new DraftingRunsError('This drafting run has already finished, so there is nothing to stop.', 'lean_run_not_stoppable', 409)
  stopLeanRun(directory, current)
  return { ok: true, profile: 'lean', mode: 'stopped', runId, status: statusOfRun(c, directory, runId) }
}
