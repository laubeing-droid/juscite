// 来源：ooxml-redline ooxmlRedline/workflows/lean/register.ts（GPL-3.0，20261206 克隆）改接。
// Issue register：由 reviews findings + changes plan + apply 结果 + questions 状态派生，
// 逐原 finding 给 applied/unapplied/withheld/deferred/question/recommendation 与理由；
// 不把 finding 正文带入交付（仅留存本 run 记录视图）。
import { readLeanJson, readQuestions } from "./state.js"

export function issueRegister(directory) {
  const changes = readLeanJson(directory, "changes.json") ?? { findings: [], amendments: [] }
  const apply = readLeanJson(directory, "apply.json") ?? { applied: [], unapplied: [] }
  const reviews = readLeanJson(directory, "reviews/reviews.json") ?? { findings: [] }
  const questions = new Map(readQuestions(directory).map((question) => [question.id, question]))
  const findings = Array.isArray(changes.findings) && changes.findings.length ? changes.findings : (reviews.findings ?? [])
  const amendments = Array.isArray(changes.amendments) ? changes.amendments : []
  const applied = new Map((apply.applied ?? []).map((row) => [row.id, row]))
  const unapplied = new Map((apply.unapplied ?? []).map((row) => [row.id, row]))

  const entries = findings.map((finding) => {
    const id = String(finding.id ?? "")
    const linked = amendments.filter((row) => row.finding_id === id || row.id === finding.amendment_id)
    const amendmentRows = linked.map((amendment) => ({
      id: String(amendment.id), pid: String(amendment.pid ?? finding.pid ?? ""),
      outcome: applied.has(amendment.id) ? "applied" : unapplied.has(amendment.id) ? "unapplied" : "pending",
      ...(unapplied.has(amendment.id) ? { reason: unapplied.get(amendment.id).reason ?? "unapplied" } : {}),
    }))
    let status = "recommendation"
    let reason = String(finding.reason ?? "")
    let question
    if (finding.disposition === "withheld") { status = "withheld"; reason = reason || "withheld by review disposition" }
    else if (finding.disposition === "deferred") { status = "deferred"; reason = reason || "deferred to a later stage" }
    else if (finding.disposition === "question" || finding.question_id) {
      const qid = finding.question_id ?? `q-${id}`
      const row = questions.get(qid)
      question = { id: qid, status: row?.status ?? "open", ...(row?.answer ? { answer: row.answer } : {}) }
      status = "question"
      reason = reason || String(finding.question ?? "") || "question for the lawyer"
    } else if (finding.disposition === "recommendation") {
      status = "recommendation"; reason = reason || "recommendation only; no body change"
    } else if (linked.length) {
      const outcomes = amendmentRows.map((row) => row.outcome)
      if (outcomes.includes("applied")) { status = "applied"; reason = reason || `amendment ${amendmentRows.find((row) => row.outcome === "applied").id} applied` }
      else if (outcomes.includes("unapplied")) {
        status = "unapplied"
        const failed = amendmentRows.find((row) => row.outcome === "unapplied")
        reason = reason || `amendment ${failed.id} unapplied: ${failed.reason}`
      } else { status = "unapplied"; reason = reason || "amendment not applied" }
    } else if (finding.disposition === "amended") {
      status = "unapplied"; reason = reason || "amendment has no applied change row"
    } else {
      status = "unapplied"; reason = reason || "no amendment recorded"
    }
    const original = { applied: "amended", unapplied: "not_amended", withheld: "held_back", deferred: "deferred", question: "question", recommendation: "recommendation" }[status] ?? "unadjudicated"
    return {
      id, document: finding.document ?? "d1", raised_in: finding.raised_in ?? "reviews", stage: finding.branch ?? finding.stage ?? "review",
      origin: "review", basis: finding.basis ?? "practice", finding: String(finding.issue ?? ""),
      ...(finding.replacement !== undefined ? { instead: String(finding.replacement) } : {}),
      disposition: original, status, reason,
      ...(question ? { question } : {}),
      amendments: amendmentRows,
    }
  })
  return { entries }
}
