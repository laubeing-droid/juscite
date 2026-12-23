// 来源：ooxml-redline ooxmlRedline/workflows/lean/prompts.ts（GPL-3.0，20261206 克隆）改接。
// 阶段名/问题门控/未知事实不编造/并行评审与 issue register 语义保留；本迁移端为单文书
// run（intake→spine→research→plan→draft→reviews→change→apply→gate），原 prompt
// 文本按现业务重新精简，输出契约见各 stage 说明与 stages.js 校验。
import { readQuestions, readLeanText } from "./state.js"

export function answeredQuestionsText(directory, beforeStep) {
  const questions = readQuestions(directory).filter((question) => question.status === "answered")
  if (!questions.length) return "(none)"
  return questions.map((question) => `- ${question.id} [${question.stage}] Q: ${question.question}\n  A: ${question.answer ?? ""}`).join("\n")
}

export function materialsText(state) {
  const materials = Array.isArray(state?.materials) ? state.materials : []
  if (!materials.length) return "(none)"
  return materials.map((row, index) => `### MATERIAL ${row.id ?? index + 1}: ${row.name ?? row.title ?? "material"}\n${String(row.text ?? row.content ?? "")}`).join("\n\n")
}

function updatesText(directory) {
  return (readLeanText(directory, "updated-notes.md") ?? "").trim() || "(none)"
}

function retryBlock(options) {
  const feedback = Array.isArray(options?.feedback) ? options.feedback.filter(Boolean) : []
  if (!feedback.length) return ""
  return `\nRETRY REQUIREMENT (your previous reply failed deterministic checks; fix every issue and return the complete JSON again):\n${feedback.map((issue, index) => `${index + 1}. ${issue}`).join("\n")}\n`
}

function contextBlock(directory, state, stage, options) {
  return [
    `LEAN_STAGE=${stage}`,
    `PROMPT_VERSION=${options?.promptVersion ?? "lean-32-change-contracts"}`,
    "",
    "## Lawyer request",
    String(state?.request ?? readLeanText(directory, "request.md") ?? "").trim(),
    "",
    "## Lawyer updates / clarifications",
    updatesText(directory),
    "",
    "## Lawyer answers to earlier questions",
    answeredQuestionsText(directory, stage),
    "",
    "## Source materials (synthetic / case materials)",
    materialsText(state),
    ...(options?.prior ? ["", "## Prior stage products", options.prior] : []),
    retryBlock(options),
  ].join("\n")
}

const COMMON = [
  "You are a read-only drafting stage of a lean legal drafting run. You never execute tools.",
  "Return ONLY one JSON object. Do not wrap it in markdown fences or add prose.",
  "Unknown facts must never become definite statements: keep them as ____ or 待核实 and list them in unknowns/missing_info.",
  "Do not invent authority, facts, numbers, parties or dates not given by the lawyer or the source materials.",
].join("\n")

export function stagePrompt(directory, state, stage, options = {}) {
  const prior = options.prior ?? ""
  const context = contextBlock(directory, state, stage, { ...options, prior })
  const instructions = {
    intake: [
      COMMON,
      "",
      "Task (intake): read the lawyer request and the source materials. Extract sourced facts, list unknowns, list conflicts between materials, and ask any questions only the lawyer can answer (give each a stable kind: fact/instruction/judgment; options o1.. optional).",
      'Return JSON: {"summary": string, "facts": [{"id": string, "text": string, "source": {"material_id": string, "quote": string}, "status": "supplied"|"provisional"|"unknown"}], "unknowns": [string], "conflicts": [string], "questions": [{"id"?: string, "question": string, "context"?: string, "kind": "fact"|"instruction"|"judgment", "options"?: [{"id"?: string, "text": string, "recommended"?: boolean}]}]}',
    ].join("\n"),
    spine: [
      COMMON,
      "",
      "Task (spine): build the argument/issue spine from intake, the request and the sources. Each entry states one point with source support; an unknown entry must keep a ____ / 待核实 marker and unknown:true.",
      'Return JSON: {"entries": [{"id": string, "text": string, "sources": [{"source_id"?: string, "quote"?: string}], "unknown"?: boolean}], "open_items"?: [{"id": string, "kind": string, "detail": string}]}',
    ].join("\n"),
    research: [
      COMMON,
      "",
      "Task (research): resolve the spine's legal/factual questions against the provided materials only. Mark each note status supported/unsupported/unknown; gaps list what cannot be established from the given sources.",
      'Return JSON: {"notes": [{"id": string, "claim": string, "source": string, "status": "supported"|"unsupported"|"unknown"}], "gaps": [string]}',
    ].join("\n"),
    plan: [
      COMMON,
      "",
      "Task (plan): outline the document(s) to draft. Each document needs a safe id, title, purpose and clause outline; do not draft the full body yet.",
      'Return JSON: {"acting_for": string, "posture": string, "plan_notes": string, "documents": [{"id": string, "title": string, "purpose": string, "parts": [string]}]}',
    ].join("\n"),
    draft: [
      COMMON,
      "",
      "Task (draft): write the complete document body in Markdown from the plan, spine, research and lawyer answers. Use clear, legally precise wording; missing facts stay ____ and are listed in missing_info; assumptions are listed in assumptions.",
      "If a question blocks a specific clause, include it in questions and do not guess the answer.",
      'Return JSON: {"draft_md": string, "assumptions": [string], "missing_info": [string], "questions"?: [{"id"?: string, "question": string, "context"?: string, "kind": "fact"|"instruction"|"judgment", "options"?: [{"id"?: string, "text": string, "recommended"?: boolean}]}]}',
    ].join("\n"),
  }[stage]
  return `${instructions}\n\n${context}`
}

const BRANCH_FOCUS = {
  review: "substantive legal risk, missing or contradictory clauses, ungrounded assertions",
  "review-wording": "ambiguous wording, inconsistent defined terms, drafting clarity",
  "review-independent": "independent cross-check of the whole draft against the spine, sources and lawyer answers",
}

export function reviewPrompt(directory, state, branch, options = {}) {
  const context = contextBlock(directory, state, "reviews", options)
  return [
    COMMON,
    "",
    `Task (reviews): review the draft as branch ${branch}, focusing on ${BRANCH_FOCUS[branch] ?? branch}.`,
    "Each finding has a disposition. Use exactly one of:",
    '- "amended": you propose an exact body replacement; include before_quote (exact text present in draft) and replacement.',
    '- "withheld": you decided not to amend; include a concrete reason.',
    '- "deferred": amendment deferred to a later stage; include a concrete reason.',
    '- "question": needs the lawyer; include question text and a concrete reason.',
    '- "recommendation": advisory only; include a concrete reason.',
    'Return JSON: {"summary"?: string, "findings": [{"id"?: string, "pid"?: string, "issue": string, "analysis"?: string, "disposition": "amended"|"withheld"|"deferred"|"question"|"recommendation", "before_quote"?: string, "replacement"?: string, "reason"?: string, "question"?: string}]}',
    `LEAN_REVIEW_BRANCH=${branch}`,
    "",
    context,
  ].join("\n")
}

export function retryPrompt() { return "" }
