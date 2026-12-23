// 来源：ooxml-redline ooxmlRedline/workflows/lean/requests.ts（GPL-3.0，20261206 克隆）。
// 单写者请求队列：Continue/answer/update 只追加唯一请求文件；协调器是 run 状态唯一写者，
// 在阶段边界 drain。原 linkSync 原子入队改 Node 独占写（wx）保留不覆盖语义。
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { readDurableJson } from "./durable-json.js"
import { appendLeanEvent } from "./events.js"
import { answerQuestion, leanDir, LeanQuestionError, readLeanJson, readLeanState, readLeanText, writeLeanText } from "./state.js"

export class LeanRequestConflictError extends Error {
  constructor(message, code) { super(message); this.name = "LeanRequestConflictError"; this.code = code }
}

const sequence = { next: 0 }

export function requestsDir(directory) {
  return path.join(leanDir(directory), "requests")
}

export function enqueueLeanRequest(directory, request) {
  const dir = requestsDir(directory)
  mkdirSync(path.join(dir, ".incoming"), { recursive: true })
  const id = `${String(Date.now()).padStart(15, "0")}-${String(sequence.next++ % 1_000_000).padStart(6, "0")}-${randomUUID().slice(0, 8)}`
  const stored = { ...request, id, received_at: new Date().toISOString() }
  const target = path.join(dir, `${id}.json`)
  writeFileSync(target, `${JSON.stringify(stored)}\n`, { flag: "wx", mode: 0o600 })
  appendLeanEvent(directory, { stage: "run", event: "request_received", request_id: id, kind: request.kind })
  return stored
}

export function pendingLeanRequests(directory) {
  const dir = requestsDir(directory)
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((name) => name.endsWith(".json")).toSorted()
}

export function queuedAnswerIDs(directory) {
  return new Set(pendingLeanRequests(directory).flatMap((name) => {
    const request = readDurableJson(path.join(requestsDir(directory), name))
    return isAnswer(request) ? [request.question_id] : []
  }))
}

function writeDone(directory, name, value) {
  const doneDir = path.join(requestsDir(directory), "done")
  mkdirSync(doneDir, { recursive: true })
  const request = readDurableJson(path.join(requestsDir(directory), name))
  const outcome = value.outcome
  writeLeanText(directory, path.join("requests", "done", name), `${JSON.stringify({
    ...(record(request) ? request : { invalid: true }), outcome, processed_at: new Date().toISOString(),
  }, null, 2)}\n`)
  const src = path.join(requestsDir(directory), name)
  if (existsSync(src)) unlinkSync(src)
  void doneDir
  appendLeanEvent(directory, { stage: "run", event: "request_processed", request_id: name.replace(/\.json$/, ""), outcome: outcome?.status })
}

function processRequest(directory, request, stopped) {
  if (isUpdate(request) && typeof request.id === "string") {
    const text = String(request.text ?? "").replace(/\r\n?/g, "\n").trim()
    if (!text || text.length > 20_000) return { status: "rejected", detail: "invalid_update" }
    const previous = readLeanText(directory, "updated-notes.md") ?? ""
    const marker = `<!-- update:${request.id} -->`
    if (!previous.includes(marker)) writeLeanText(directory, "updated-notes.md", `${previous}${marker}\n${text}\n\n`)
    return { status: "included" }
  }
  if (isClarification(request) && typeof request.id === "string") {
    const text = String(request.text ?? "").replace(/\r\n?/g, "\n").trim()
    if (!text || text.length > 20_000) return { status: "rejected", detail: "invalid_clarification" }
    const previous = readLeanText(directory, "updated-notes.md") ?? ""
    const marker = `<!-- clarification:${request.id} -->`
    if (!previous.includes(marker)) writeLeanText(directory, "updated-notes.md", `${previous}${marker}\n${text}\n\n`)
    return { status: "clarification_included" }
  }
  if (isChecklistRefinement(request)) return { status: "rejected", detail: "Checklist refinement is not part of this lean drafting host." }
  if (isAnswer(request)) {
    try {
      const received = typeof request.id === "string" && typeof request.received_at === "string" ? { id: request.id, at: request.received_at } : undefined
      answerQuestion(directory, request.question_id, "answer" in request ? { text: request.answer } : "option_id" in request ? { option_id: request.option_id } : { adopt: true }, undefined, received)
      return { status: "answered" }
    } catch (error) {
      if (error instanceof LeanQuestionError) return { status: "rejected", detail: `${error.code}: ${error.message}` }
      throw error
    }
  }
  if (!isContinue(request)) return { status: "rejected", detail: "unreadable request" }
  if (stopped?.status === "stopped") return { status: "rejected", detail: "This draft was stopped." }
  return { status: "resume" }
}

/** 处理排队请求（答案/更新总是处理；Continue 只在协调器空闲的 settled 状态下处理）。 */
export function drainLeanRequests(directory, stopped) {
  const pending = pendingLeanRequests(directory)
  const state = stopped ?? readLeanState(directory)
  if (state?.status === "stopped") return { answered: 0, updated: 0, repairRound: false }
  let answered = 0
  let updated = 0
  let model
  for (const name of pending) {
    const file = path.join(requestsDir(directory), name)
    const request = readDurableJson(file)
    if (!record(request)) {
      writeDone(directory, name, { outcome: { status: "rejected", detail: "unreadable request" } })
      continue
    }
    if ((isContinue(request) || isClarification(request)) && !stopped) continue
    const outcome = processRequest(directory, request, stopped)
    writeDone(directory, name, { outcome })
    if (outcome.status === "answered") answered += 1
    if (["included", "clarification_included"].includes(outcome.status)) updated += 1
    if (isContinue(request) && outcome.status !== "rejected" && isLeanModel(request.model)) model = request.model
  }
  return { answered, updated, repairRound: false, ...(model ? { model } : {}) }
}

export function blockedGateItems(directory) {
  const gate = readLeanJson(directory, "gate.json")
  if (!record(gate) || gate.status !== "blocked" || !Array.isArray(gate.blocking)) return []
  return gate.blocking
}

export function isContinue(value) {
  return record(value) && value.kind === "continue"
}
export function isLeanModel(value) {
  return record(value) && typeof value.providerID === "string" && !!value.providerID.trim() && typeof value.modelID === "string" && !!value.modelID.trim()
}
export function isAnswer(value) {
  if (!record(value) || value.kind !== "answer" || typeof value.question_id !== "string" || !value.question_id.trim()) return false
  const forms = ["answer", "option_id", "adopt"].filter((key) => key in value)
  return forms.length === 1 && (forms[0] === "adopt" ? value.adopt === true : typeof value[forms[0]] === "string")
}
function isUpdate(value) {
  return record(value) && value.kind === "update" && typeof value.text === "string"
}
function isClarification(value) {
  return record(value) && value.kind === "clarification" && typeof value.text === "string"
}
export function isChecklistRefinement(value) {
  return record(value) && value.kind === "refine_checklist" && Array.isArray(value.parents)
}
export function checklistRefinementSelections() { return [] }
export function checklistRefinableParents() { return [] }
export function leanClarifications() { return [] }
export function declinedChecklistRepair() { return undefined }

export function leanUserUpdates(directory) {
  const dir = requestsDir(directory)
  const doneDir = path.join(dir, "done")
  const pending = pendingLeanRequests(directory).map((name) => ({ value: readDurableJson(path.join(dir, name)), status: "queued" }))
  const done = existsSync(doneDir)
    ? readdirSync(doneDir).filter((name) => name.endsWith(".json")).toSorted().map((name) => ({ value: readDurableJson(path.join(doneDir, name)), status: "included" }))
    : []
  return [...pending, ...done].flatMap(({ value, status }) => {
    if (!record(value) || !(isUpdate(value) || isClarification(value)) || typeof value.id !== "string") return []
    if (status === "queued" || (record(value.outcome) && ["included", "clarification_included"].includes(String(value.outcome.status)))) {
      return [{ id: value.id, text: value.text, status, ...(isClarification(value) ? { kind: "clarification" } : {}) }]
    }
    return []
  }).sort((left, right) => left.id.localeCompare(right.id))
}

export function acceptedLeanUpdates(directory) {
  const doneDir = path.join(requestsDir(directory), "done")
  if (!existsSync(doneDir)) return []
  return readdirSync(doneDir).filter((name) => name.endsWith(".json")).toSorted().flatMap((name) => {
    const value = readDurableJson(path.join(doneDir, name))
    return isUpdate(value) && typeof value.id === "string" && record(value.outcome) && value.outcome.status === "included" && typeof value.received_at === "string"
      ? [{ id: value.id, received_at: value.received_at, text: value.text }] : []
  })
}

export function draftingRunStopped(state) {
  return state?.status === "stopped"
}

export function draftingUpdateAdmission(state) {
  if (!state) return "update"
  if (state.status === "stopped" || state.status === "completed") return "closed"
  return "update"
}

function record(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
