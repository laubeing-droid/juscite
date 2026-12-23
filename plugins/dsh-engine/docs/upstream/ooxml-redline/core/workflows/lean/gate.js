// 来源：ooxml-redline ooxmlRedline/workflows/lean/gate.ts（GPL-3.0，20261206 克隆）改接。
// 终局门：确定性程序结果，不授代签/代发/对外提交权限。未回答问题、应改未改的修订、
// 交付冲突都 blocked；withheld/deferred/recommendation/question(已答) 如实披露不冒充已解决。
import { readLeanJson, readLeanState, readQuestions, writeLeanText } from "./state.js"
import { issueRegister } from "./register.js"

export function finalGate(directory, stateInput) {
  const state = stateInput ?? readLeanState(directory)
  const questions = readQuestions(directory)
  const changes = readLeanJson(directory, "changes.json") ?? { findings: [], amendments: [] }
  const apply = readLeanJson(directory, "apply.json") ?? { applied: [], unapplied: [], conflicts: [] }
  const reviews = readLeanJson(directory, "reviews/reviews.json") ?? { findings: [] }
  const deliverables = readLeanJson(directory, "deliverables.json") ?? { items: [] }
  const openQuestions = questions.filter((question) => question.status !== "answered")
  const findings = Array.isArray(changes.findings) && changes.findings.length ? changes.findings : (reviews.findings ?? [])
  const unappliedAmended = (apply.unapplied ?? []).filter((row) => {
    const finding = findings.find((item) => item.id === row.finding_id)
    return !finding || finding.disposition === "amended" || finding.disposition === "applied"
  })
  const conflicts = Array.isArray(apply.conflicts) ? apply.conflicts : []
  const blocking = []
  for (const question of openQuestions) {
    blocking.push({ kind: "question", ref: { question_id: question.id }, detail: `Unanswered question ${question.id}: ${question.question}` })
  }
  for (const row of unappliedAmended) {
    blocking.push({ kind: "unapplied_amendment", ref: { amendment_id: row.id, finding_id: row.finding_id }, detail: `Amendment ${row.id} could not be applied: ${row.reason ?? "unapplied"}` })
  }
  for (const conflict of conflicts) {
    blocking.push({ kind: "conflict", ref: { deliverable: conflict.key ?? "body" }, detail: String(conflict.reason ?? conflict.code ?? "delivery conflict") })
  }
  const priorStagesDone = ["intake", "spine", "research", "plan", "draft", "reviews", "change", "apply"].every((step) => state?.stages?.[step]?.status === "done")
  const checks = {
    stages_done: priorStagesDone,
    questions_answered: openQuestions.length === 0,
    amendments_applied: unappliedAmended.length === 0,
    no_conflicts: conflicts.length === 0,
    deliverables_registered: Array.isArray(deliverables.items) && deliverables.items.length > 0,
    findings_disclosed: true,
  }
  const status = blocking.length || !priorStagesDone ? "blocked" : "passed"
  const checkedAt = new Date().toISOString()
  const register = issueRegister(directory)
  const gate = {
    status,
    execution_ready: status === "passed",
    checked_at: checkedAt,
    checks,
    blocking,
    authority: {
      grants_authority: false, may_sign: false, may_send: false, may_file: false, may_submit: false,
      note: "gate.execution_ready is a program outcome only; it does not authorize signing, sending, filing or external submission",
    },
    deliverables: (deliverables.items ?? []).map((row) => ({
      key: row.key, title: row.title ?? "", documentId: row.documentId ?? null, revision: row.revision ?? null, contentSha: row.contentSha ?? "",
    })),
    counts: {
      findings: findings.length,
      applied: (apply.applied ?? []).length,
      unapplied: (apply.unapplied ?? []).length,
      withheld: findings.filter((row) => row.disposition === "withheld").length,
      deferred: findings.filter((row) => row.disposition === "deferred").length,
      question: findings.filter((row) => row.disposition === "question").length,
      recommendation: findings.filter((row) => row.disposition === "recommendation").length,
    },
  }
  writeLeanText(directory, "gate.json", `${JSON.stringify(gate, null, 2)}\n`)
  writeLeanText(directory, "register.json", `${JSON.stringify({ generated_at: checkedAt, entries: register.entries }, null, 2)}\n`)
  return gate
}

export function deliveredNotes(directory) {
  return readLeanJson(directory, "apply.json")?.notes ?? ""
}
