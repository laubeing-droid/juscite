// 来源：ooxml-redline ooxmlRedline/workflows/lean/stages.ts（GPL-3.0，20261206 克隆）改接。
// 保原阶段名/问题 ID 门控/未知事实不编造/并行 review/issue register 语义；原
// OpenCode 会话端口改由 session-port.js 的 Pi 端口提供。单文书 run 阶段顺序：
// intake → spine → research → plan → draft → reviews → change → apply → gate。
import { readLeanText, readLeanState, readQuestions, writeQuestions, readOpenItems, writeOpenItems, writeLeanText, hashStageInputs, LEAN_STAGES, MODEL_QUESTION_KINDS } from "./state.js"

export const LEAN_PROMPT_VERSION = "lean-32-change-contracts"
export const LEAN_MAX_RETRIES = 3
export const LEAN_MAX_SUBSTANTIVE_REPAIRS = 3
export const STEP_SESSION_TITLE = "Lean drafting"
export const REVIEW_BRANCHES = ["review", "review-wording", "review-independent"]
export const LEAN_STAGE_AGENTS = {
  intake: "lean-intake", spine: "lean-spine", research: "lean-research", plan: "lean-plan", draft: "lean-draft",
  reviews: "lean-review", "review-wording": "lean-review-wording", "review-independent": "lean-review-independent",
}
export const LEAN_READ_TOOLS = ["read", "search-document", "read-document", "read-record", "verify-quote"]
export const LEAN_CHILD_PERMISSIONS = [
  { action: "*", resource: "*", effect: "deny" },
  ...LEAN_READ_TOOLS.map((action) => ({ action, resource: "*", effect: "allow" })),
]

export function stageKind(stage) {
  if (["intake", "spine", "research", "plan", "draft"].includes(stage)) return "model"
  if (stage === "reviews") return "parallel"
  return "deterministic"
}

export function stepOutputs(step) {
  const map = {
    intake: ["intake.json"],
    spine: ["spine.json"],
    research: ["research.json", "research-context.txt"],
    plan: ["plan.json"],
    draft: ["draft/draft.md", "draft/paragraphs.json", "draft/draft.json"],
    reviews: ["reviews/reviews.json", ...REVIEW_BRANCHES.map((branch) => `reviews/${branch}.json`)],
    change: ["changes.json"],
    apply: ["apply.json", "deliverables.json", "drafting-notes.md"],
    gate: ["gate.json", "register.json"],
  }
  return map[step] ?? []
}

export function stepSessionTitle(directory, step, detail = step) {
  return `${STEP_SESSION_TITLE}: ${detail}`
}

export function stageDraftingPreferences() { return "" }

function str(value, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback
}
function record(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
function safeId(value) {
  const text = str(value)
  return /^[A-Za-z0-9_.-]{1,80}$/.test(text) ? text : ""
}
function stringList(value) {
  if (!Array.isArray(value)) return []
  return value.map((row) => (typeof row === "string" ? row.trim() : str(row?.text ?? row?.detail ?? ""))).filter(Boolean)
}

export function parseJsonObject(text) {
  let source = String(text ?? "").trim()
  const thinkEnd = source.lastIndexOf("</think>")
  if (thinkEnd >= 0) source = source.slice(thinkEnd + "</think>".length).trim()
  if (source.startsWith("```json")) source = source.slice(7).trim()
  else if (source.startsWith("```")) source = source.slice(3).trim()
  const fence = source.lastIndexOf("```")
  if (fence >= 0) source = source.slice(0, fence).trim()
  const start = source.indexOf("{")
  const end = source.lastIndexOf("}")
  if (start < 0 || end <= start) throw new Error("reply contains no JSON object")
  return JSON.parse(source.slice(start, end + 1))
}

const UNKNOWN_MARKERS = ["____", "待核实", "待补", "未提供", "未知", "待确认", "待填"]

export function hasUnknownMarker(text) {
  return UNKNOWN_MARKERS.some((marker) => String(text ?? "").includes(marker))
}

export function unknownIssues(unknowns, text, where) {
  const issues = []
  const lines = String(text ?? "").split("\n").filter((line) => !/^\s{0,3}#{1,6}\s/.test(line))
  const list = stringList(unknowns)
  for (const item of list) {
    if (item.length < 2 || !String(text ?? "").includes(item)) continue
    const hit = lines.find((line) => line.includes(item) && !hasUnknownMarker(line))
    if (hit) issues.push(`${where}: unknown fact "${item}" appears as a definite statement: ${hit.trim().slice(0, 120)}`)
  }
  return issues
}

export function stageInputs(directory, step) {
  const state = readLeanState(directory)
  const stateIndex = LEAN_STAGES.indexOf(step)
  const answers = readQuestions(directory)
    .filter((question) => question.status === "answered" && LEAN_STAGES.indexOf(question.stage) < stateIndex)
    .map((question) => ({ id: question.id, stage: question.stage, question: question.question, answer: question.answer, answer_kind: question.answer_kind }))
  const priorFiles = {
    intake: [],
    spine: ["intake.json"],
    research: ["spine.json"],
    plan: ["spine.json", "research.json"],
    draft: ["plan.json", "spine.json", "research.json"],
    reviews: ["draft/draft.md", "plan.json", "spine.json", "research.json"],
    change: ["reviews/reviews.json", "draft/draft.md", "plan.json"],
    apply: ["changes.json", "draft/draft.md"],
    gate: ["apply.json", "changes.json", "reviews/reviews.json", "draft/draft.md", "deliverables.json"],
  }[step] ?? []
  const inputs = [
    { name: "request", bytes: readLeanText(directory, "request.md") ?? "" },
    { name: "materials", bytes: JSON.stringify(state?.materials ?? []) },
    { name: "updates", bytes: readLeanText(directory, "updated-notes.md") ?? "" },
    { name: "working-draft", bytes: readLeanText(directory, "working-draft.md") ?? "" },
    { name: "answers", bytes: JSON.stringify(answers) },
  ]
  for (const file of priorFiles) inputs.push({ name: `prior:${file}`, bytes: readLeanText(directory, file) ?? "MISSING" })
  return inputs
}

export function stageInputSha(directory, step) {
  return hashStageInputs(step, LEAN_PROMPT_VERSION, stageInputs(directory, step))
}

function normalizeOptions(rawOptions) {
  if (!Array.isArray(rawOptions)) return []
  const options = []
  for (const [index, row] of rawOptions.entries()) {
    const text = typeof row === "string" ? row.trim() : str(row?.text ?? row?.label)
    if (!text) continue
    const id = safeId(row?.id) || `o${index + 1}`
    options.push({ id, text, ...(row?.recommended === true ? { recommended: true } : {}) })
  }
  return options
}

export function normalizeQuestions(directory, stage, rawQuestions) {
  const existing = readQuestions(directory)
  const ids = new Set(existing.map((question) => question.id))
  const created = []
  let seq = existing.length
  for (const raw of Array.isArray(rawQuestions) ? rawQuestions : []) {
    if (!record(raw)) continue
    const questionText = str(raw.question ?? raw.text ?? raw.q ?? raw.issue)
    if (!questionText) continue
    let id = safeId(raw.id) || `q-${stage}-${++seq}`
    while (ids.has(id)) id = `${id}-${++seq}`
    if (existing.some((row) => row.id === id)) continue
    const options = normalizeOptions(raw.options)
    const kind = MODEL_QUESTION_KINDS.includes(raw.kind) ? raw.kind : "fact"
    const question = {
      id, stage, question: questionText, context: str(raw.context), status: "open", kind,
      asked_at: new Date().toISOString(),
      ...(options.length ? { options } : {}),
    }
    const recommended = options.find((option) => option.recommended)
    if (recommended) {
      question.advice = { options, recommendation: { option: recommended.id, rationale: str(raw.rationale ?? raw.recommendation_rationale), basis: [] } }
    }
    existing.push(question)
    ids.add(id)
    created.push(question)
  }
  if (created.length) writeQuestions(directory, existing)
  return created
}

function fail(issues) { return { ok: false, issues } }

export function acceptStageReply(directory, stage, reply, options = {}) {
  let value
  try { value = parseJsonObject(reply) } catch (error) { return fail([`reply is not a valid JSON object: ${String(error?.message ?? error)}`]) }
  if (!record(value)) return fail(["reply must be a JSON object"])
  const state = options.state ?? readLeanState(directory) ?? {}
  const intake = stage === "intake" ? undefined : (readLeanText(directory, "intake.json") ? JSON.parse(readLeanText(directory, "intake.json")) : undefined)
  const unknowns = intake?.unknowns ?? []

  if (stage === "intake") {
    const issues = []
    if (typeof value.summary !== "string") issues.push("intake.summary must be a string")
    if (!Array.isArray(value.facts)) issues.push("intake.facts must be an array")
    if (!Array.isArray(value.unknowns)) issues.push("intake.unknowns must be an array")
    if (value.conflicts !== undefined && !Array.isArray(value.conflicts)) issues.push("intake.conflicts must be an array")
    if (issues.length) return fail(issues)
    const facts = value.facts.filter(record).map((row, index) => ({
      id: safeId(row.id) || `f${index + 1}`, text: str(row.text), ...(row.source ? { source: row.source } : {}),
      status: ["supplied", "provisional", "unknown"].includes(row.status) ? row.status : "supplied",
    })).filter((row) => row.text)
    const unknownList = stringList(value.unknowns)
    if (value.unknowns.length && !unknownList.length) return fail(["intake.unknowns entries must be non-empty strings"])
    const created = normalizeQuestions(directory, stage, value.questions)
    const output = { summary: value.summary.trim(), facts, unknowns: unknownList, conflicts: stringList(value.conflicts), question_ids: created.map((q) => q.id) }
    writeLeanText(directory, "intake.json", `${JSON.stringify(output, null, 2)}\n`)
    return { ok: true, outputs: ["intake.json"], questions: created }
  }

  if (stage === "spine") {
    if (!Array.isArray(value.entries) || !value.entries.length) return fail(["spine.entries must be a non-empty array"])
    const issues = []
    const entries = []
    value.entries.forEach((row, index) => {
      if (!record(row)) { issues.push(`spine.entries[${index}] must be an object`); return }
      const text = str(row.text)
      if (!text) { issues.push(`spine.entries[${index}].text is required`); return }
      const unknown = row.unknown === true
      if (unknown && !hasUnknownMarker(text)) issues.push(`spine entry ${safeId(row.id) || index + 1} marks an unknown fact as definite; keep a ____ or 待核实 marker`)
      entries.push({ id: safeId(row.id) || `s${index + 1}`, text, unknown, ...(Array.isArray(row.sources) ? { sources: row.sources.filter(record) } : {}) })
    })
    issues.push(...unknownIssues(unknowns, entries.map((entry) => entry.text).join("\n"), "spine"))
    if (issues.length) return fail(issues)
    const openItems = Array.isArray(value.open_items) ? value.open_items.filter(record).map((row, index) => ({
      id: safeId(row.id) || `spine-open-${index + 1}`, stage, kind: str(row.kind, "open"), detail: str(row.detail), status: "open",
    })) : []
    if (openItems.length) writeOpenItems(directory, [...readOpenItems(directory), ...openItems])
    writeLeanText(directory, "spine.json", `${JSON.stringify({ entries, open_items: openItems }, null, 2)}\n`)
    return { ok: true, outputs: ["spine.json"] }
  }

  if (stage === "research") {
    if (!Array.isArray(value.notes)) return fail(["research.notes must be an array"])
    const issues = []
    const notes = []
    value.notes.forEach((row, index) => {
      if (!record(row)) { issues.push(`research.notes[${index}] must be an object`); return }
      const claim = str(row.claim)
      if (!claim) { issues.push(`research.notes[${index}].claim is required`); return }
      if (!["supported", "unsupported", "unknown"].includes(row.status)) { issues.push(`research.notes[${index}].status must be supported, unsupported or unknown`); return }
      notes.push({ id: safeId(row.id) || `r${index + 1}`, claim, source: str(row.source ?? row.source_id), status: row.status })
    })
    issues.push(...unknownIssues(unknowns, notes.map((note) => note.claim).join("\n"), "research"))
    if (issues.length) return fail(issues)
    const gaps = stringList(value.gaps)
    writeLeanText(directory, "research.json", `${JSON.stringify({ notes, gaps }, null, 2)}\n`)
    writeLeanText(directory, "research-context.txt", `${notes.map((note) => `${note.id} [${note.status}] ${note.claim}${note.source ? ` (source: ${note.source})` : ""}`).join("\n")}${gaps.length ? `\nGAPS:\n${gaps.map((gap) => `- ${gap}`).join("\n")}` : ""}\n`)
    return { ok: true, outputs: ["research.json", "research-context.txt"] }
  }

  if (stage === "plan") {
    if (!Array.isArray(value.documents) || !value.documents.length) return fail(["plan.documents must be a non-empty array"])
    const issues = []
    const documents = []
    value.documents.forEach((row, index) => {
      if (!record(row)) { issues.push(`plan.documents[${index}] must be an object`); return }
      const title = str(row.title)
      if (!title) { issues.push(`plan.documents[${index}].title is required`); return }
      documents.push({ id: safeId(row.id) || `d${index + 1}`, title, purpose: str(row.purpose), parts: stringList(row.parts) })
    })
    if (issues.length) return fail(issues)
    writeLeanText(directory, "plan.json", `${JSON.stringify({ acting_for: str(value.acting_for), posture: str(value.posture), plan_notes: str(value.plan_notes), documents }, null, 2)}\n`)
    return { ok: true, outputs: ["plan.json"] }
  }

  if (stage === "draft") {
    const draftMd = typeof value.draft_md === "string" ? value.draft_md : ""
    if (!draftMd.trim()) return fail(["draft.draft_md must be a non-empty complete document body; an empty JSON object is not a completed draft"])
    const issues = []
    if (unknowns.length && !hasUnknownMarker(draftMd)) issues.push("draft must keep ____ / 待核实 markers for unknown facts")
    issues.push(...unknownIssues(unknowns, draftMd, "draft"))
    if (value.assumptions !== undefined && !Array.isArray(value.assumptions)) issues.push("draft.assumptions must be an array")
    if (value.missing_info !== undefined && !Array.isArray(value.missing_info)) issues.push("draft.missing_info must be an array")
    if (issues.length) return fail(issues)
    const created = normalizeQuestions(directory, stage, value.questions)
    const paragraphs = draftMd.split(/\n{2,}/).map((text, index) => ({ pid: `p${index + 1}`, text: text.trim() })).filter((row) => row.text)
    writeLeanText(directory, "draft/draft.md", draftMd.endsWith("\n") ? draftMd : `${draftMd}\n`)
    writeLeanText(directory, "draft/paragraphs.json", `${JSON.stringify(paragraphs, null, 2)}\n`)
    writeLeanText(directory, "draft/draft.json", `${JSON.stringify({ assumptions: stringList(value.assumptions), missing_info: stringList(value.missing_info), question_ids: created.map((q) => q.id) }, null, 2)}\n`)
    return { ok: true, outputs: ["draft/draft.md", "draft/paragraphs.json", "draft/draft.json"], questions: created }
  }

  return fail([`stage ${stage} has no direct reply contract`])
}

export function acceptReviewBranch(reply, branch) {
  let value
  try { value = parseJsonObject(reply) } catch (error) { return fail([`${branch}: reply is not a valid JSON object: ${String(error?.message ?? error)}`]) }
  if (!record(value) || !Array.isArray(value.findings)) return fail([`${branch}: findings must be an array`])
  const issues = []
  const findings = []
  value.findings.forEach((row, index) => {
    const at = `${branch}.findings[${index}]`
    if (!record(row)) { issues.push(`${at} must be an object`); return }
    const issue = str(row.issue)
    if (!issue) { issues.push(`${at}.issue is required`); return }
    let disposition = str(row.disposition)
    if (!disposition) disposition = (str(row.before_quote) && typeof row.replacement === "string") ? "amended" : "recommendation"
    if (!["amended", "withheld", "deferred", "question", "recommendation"].includes(disposition)) { issues.push(`${at}.disposition is not one of amended/withheld/deferred/question/recommendation`); return }
    if (disposition === "amended") {
      if (!str(row.before_quote)) { issues.push(`${at}.before_quote is required for an amended finding`); return }
      if (typeof row.replacement !== "string") { issues.push(`${at}.replacement must be a string for an amended finding`); return }
    }
    if (["withheld", "deferred", "question", "recommendation"].includes(disposition) && !str(row.reason) && !str(row.question)) {
      issues.push(`${at}.reason is required for a ${disposition} finding`); return
    }
    findings.push({
      id: safeId(row.id) || `f-${branch}-${index + 1}`,
      branch, pid: str(row.pid), issue, analysis: str(row.analysis), disposition,
      ...(disposition === "amended" ? { before_quote: str(row.before_quote), replacement: row.replacement } : {}),
      ...(str(row.reason) ? { reason: str(row.reason) } : {}),
      ...(str(row.question) ? { question: str(row.question) } : {}),
    })
  })
  if (issues.length) return fail(issues)
  return { ok: true, branch, summary: str(value.summary), findings }
}

export function mergeReviewFindings(directory, branchResults) {
  const findings = []
  const seen = new Set()
  for (const branch of REVIEW_BRANCHES) {
    const result = branchResults.find((row) => row.branch === branch)
    writeLeanText(directory, `reviews/${branch}.json`, `${JSON.stringify({ branch, summary: result.summary, findings: result.findings }, null, 2)}\n`)
    for (const finding of result.findings) {
      let id = finding.id
      while (seen.has(id)) id = `${id}-2`
      seen.add(id)
      findings.push({ ...finding, id })
    }
  }
  writeLeanText(directory, "reviews/reviews.json", `${JSON.stringify({ branches: Object.fromEntries(branchResults.map((row) => [row.branch, { summary: row.summary, findings: row.findings }])), findings }, null, 2)}\n`)
  return findings
}
