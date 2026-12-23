// 来源：ooxml-redline ooxmlRedline/workflows/lean/state.ts（GPL-3.0，20261206 克隆）。
// 施工适配：Bun 写盘改 Node fs 原子写；run 目录在 docs dataDir 的 drafting-runs/<runId> 下；
// 保原状态 schema/阶段命名/questions/open items/单写者语义，删原 Bun SQLite/FFI 拥有者叶子。
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs"
import path from "node:path"
import { readDurableJson, writeDurableBytes } from "./durable-json.js"

export const REVIEW_STAGES = ["review", "review-wording", "review-independent"]
export const LEAN_STAGES = ["intake", "spine", "research", "plan", "draft", "reviews", "change", "apply", "gate"]
export const LEAN_STATE_SCHEMA = "juscite.lean.state/2"
export const LEAN_QUESTIONS_SCHEMA = "juscite.lean.questions/2"
export const WORKING_DRAFT = "working-draft.md"
export const QUESTION_KIND_CONTRACT = 'Give each question a "kind": "fact" when it asks for a fact about the matter that only the lawyer can supply or confirm, "instruction" when it asks what the lawyer\'s instructions mean or require, "judgment" when it asks for a choice the instructions and sources leave to professional judgment.'
export const MODEL_QUESTION_KINDS = ["fact", "instruction", "judgment"]

export class LeanQuestionError extends Error {
  constructor(message, code = "invalid_answer") {
    super(message)
    this.name = "LeanQuestionError"
    this.code = code
  }
}

export function isReviewStage(stage) {
  return stage === "reviews" || REVIEW_STAGES.includes(stage)
}

export function leanDir(directory) {
  return path.join(directory, ".juscite-lean", "lean")
}

export function leanFile(directory, name) {
  return path.join(leanDir(directory), name)
}

export function emptyStage() {
  return {
    status: "pending", input_sha: null, outputs: [], session_id: null, attempts: 0, calls: 0,
    feedback: [], started_at: null, finished_at: null,
  }
}

function nowIso() { return new Date().toISOString() }

export function readLeanState(directory) {
  const value = readDurableJson(leanFile(directory, "state.json"))
  if (!record(value) || value.schema !== LEAN_STATE_SCHEMA || value.profile !== "lean" || !record(value.stages)) return undefined
  return value
}

export function leanStateExists(directory) {
  return existsSync(leanFile(directory, "state.json"))
}

export function writeLeanState(directory, state) {
  const next = { ...state, revision: Number(state.revision ?? 0) + 1, updated_at: nowIso() }
  writeLeanText(directory, "state.json", `${JSON.stringify(next, null, 2)}\n`)
  return next
}

export function updateLeanStage(directory, state, step, patch) {
  return writeLeanState(directory, { ...state, stages: { ...state.stages, [step]: { ...(state.stages[step] ?? emptyStage()), ...patch } } })
}

export function syncLeanSteps(directory, state) {
  const stages = {}
  for (const step of LEAN_STAGES) stages[step] = state.stages[step] ?? emptyStage()
  for (const [step, value] of Object.entries(state.stages)) if (!(step in stages)) stages[step] = value
  return writeLeanState(directory, { ...state, stages })
}

export function initLeanState(directory, input) {
  mkdirSync(leanDir(directory), { recursive: true })
  const timestamp = nowIso()
  const state = {
    schema: LEAN_STATE_SCHEMA, profile: "lean", revision: 0,
    status: "running", stop_reason: null,
    run_id: input.runId ?? null,
    case_id: input.caseId ?? "",
    document_id: input.documentId ?? "",
    source_revision: input.sourceRevision ?? null,
    owner_session_id: input.ownerSessionID,
    model: input.model ?? null,
    request: String(input.request ?? ""),
    materials: Array.isArray(input.materials) ? input.materials : [],
    created_at: timestamp, updated_at: timestamp,
    stages: Object.fromEntries(LEAN_STAGES.map((step) => [step, emptyStage()])),
  }
  writeLeanText(directory, "request.md", `${String(input.request ?? "").trim()}\n`)
  if (typeof input.workingDraft === "string" && input.workingDraft.trim()) writeLeanText(directory, WORKING_DRAFT, input.workingDraft)
  if (input.chatInstructions) {
    writeLeanText(directory, "updated-notes.md", `<!-- chat-instructions -->\n${String(input.chatInstructions).trim()}\n\n`)
  }
  writeQuestions(directory, [])
  writeOpenItems(directory, [])
  const written = writeLeanState(directory, state)
  return written
}

export function readLeanJson(directory, name) {
  return readDurableJson(leanFile(directory, name))
}

export function readLeanText(directory, name) {
  try {
    const file = leanFile(directory, name)
    if (!existsSync(file)) return undefined
    return readFileSync(file, "utf8")
  } catch { return undefined }
}

export function writeLeanText(directory, name, text) {
  writeLeanBytes(directory, name, Buffer.from(String(text), "utf8"))
}

export function writeLeanBytes(directory, name, bytes) {
  const file = leanFile(directory, name)
  mkdirSync(path.dirname(file), { recursive: true })
  writeDurableBytes(file, typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes)
}

export function removeLeanFile(directory, name) {
  const file = leanFile(directory, name)
  try { rmSync(file, { recursive: true, force: true }) } catch { /* 幂等 */ }
}

export function readQuestions(directory) {
  const value = readDurableJson(leanFile(directory, "questions.json"))
  if (Array.isArray(value)) return value
  if (record(value) && Array.isArray(value.questions)) return value.questions
  return []
}

export function writeQuestions(directory, questions) {
  writeLeanText(directory, "questions.json", `${JSON.stringify({ schema: LEAN_QUESTIONS_SCHEMA, questions }, null, 2)}\n`)
  return questions
}

export function readOpenItems(directory) {
  const value = readDurableJson(leanFile(directory, "open-items.json"))
  return Array.isArray(value) ? value : []
}

export function writeOpenItems(directory, items) {
  writeLeanText(directory, "open-items.json", `${JSON.stringify(items, null, 2)}\n`)
  return items
}

export function currentOpenItems(directory) {
  return readOpenItems(directory).filter((item) => item && item.status !== "resolved")
}

export function questionContent(question) {
  if (!question) return ""
  if (question.status === "answered" && typeof question.answer === "string") return question.answer
  return String(question.question ?? "")
}

export function leanSourceVersions() {
  return {}
}

export function matterRelative(directory, text) {
  const root = path.resolve(directory)
  return String(text).replaceAll(`${root}${path.sep}`, "").replaceAll(root, ".")
}

export function hashStageInputs(stage, version, inputs) {
  const hash = createHash("sha256")
  hash.update(String(stage))
  hash.update("\0")
  hash.update(String(version))
  hash.update("\0")
  for (const part of inputs) {
    hash.update(String(part.name))
    hash.update("\0")
    hash.update(typeof part.bytes === "string" ? Buffer.from(part.bytes, "utf8") : Buffer.from(part.bytes ?? []))
    hash.update("\0")
  }
  return hash.digest("hex")
}

export function validateAnswerText(text) {
  const value = String(text ?? "").replace(/\r\n?/g, "\n").trim()
  if (!value || value.length > 20_000) throw new LeanQuestionError("An answer must contain 1-20,000 characters.", "invalid_answer")
  return value
}

/** A queued answer treats the question as answered for admission checks. */
export function answerWith(question, form = {}) {
  if (!question) throw new LeanQuestionError("Question not found.", "not_found")
  if (question.status === "answered") throw new LeanQuestionError("Question is already answered.", "already_answered")
  if (form.adopt === true) {
    const recommended = question.advice?.recommendation?.option
      ?? question.options?.find((option) => option.recommended === true)?.id
      ?? question.options?.find((option) => option.recommended === true)?.text
    if (!recommended) throw new LeanQuestionError("This question has no recommended option to adopt.", "no_recommendation")
    const found = (question.options ?? []).find((option) => option.id === recommended || option.text === recommended)
    if (question.options?.length && !found) throw new LeanQuestionError("The recommended option is not offered by this question.", "invalid_answer")
    return {
      ...question, status: "answered", answer: found ? found.text : String(recommended), answer_kind: "adopted",
      option_id: found ? found.id : String(recommended),
    }
  }
  if (form.option_id !== undefined) {
    const found = (question.options ?? []).find((option) => option.id === form.option_id)
    if (!found) throw new LeanQuestionError("The option is not offered by this question.", "invalid_answer")
    return { ...question, status: "answered", answer: found.text, answer_kind: "option", option_id: found.id }
  }
  const text = validateAnswerText(form.text)
  return { ...question, status: "answered", answer: text, answer_kind: "text" }
}

export function answerQuestion(directory, questionId, form, context, received) {
  const questions = readQuestions(directory)
  const index = questions.findIndex((question) => question.id === questionId)
  if (index < 0) throw new LeanQuestionError("Question not found.", "not_found")
  const answered = answerWith(questions[index], form)
  const next = {
    ...answered,
    answered_at: nowIso(),
    ...(received?.id ? { answer_request_id: received.id } : {}),
    ...(answered.kind === "fact" ? { fact_status: "supplied" } : {}),
  }
  const copy = [...questions]
  copy[index] = next
  writeQuestions(directory, copy)
  return next
}

function record(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
