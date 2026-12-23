// 来源：ooxml-redline ooxmlRedline/workflows/lean/apply-stage.ts / change-pipeline.ts（GPL-3.0，
// 20261206 克隆）语义薄转。确定性 change/apply：重复采纳不重复正文；精确 before_quote
// 未命中记 unapplied 原因；apply 只走 deps.registerDeliverable 现 docs CAS 交付。
import { createHash } from "node:crypto"
import { readLeanJson, readLeanText, writeLeanText, readQuestions, writeQuestions } from "./state.js"

export function sha256Text(text) {
  return createHash("sha256").update(String(text ?? ""), "utf8").digest("hex")
}

export function buildChangeStage(directory) {
  const reviews = readLeanJson(directory, "reviews/reviews.json") ?? {}
  const findings = Array.isArray(reviews.findings) ? reviews.findings : []
  const questions = readQuestions(directory)
  const nextQuestions = [...questions]
  const planFindings = []
  const amendments = []
  const byKey = new Map()
  const seenIds = new Set()
  let generated = 0
  for (const finding of findings) {
    let id = String(finding.id ?? "")
    if (!id) id = `f-${++generated}`
    while (seenIds.has(id)) id = `${id}-dup`
    seenIds.add(id)
    let disposition = String(finding.disposition ?? "recommendation")
    const row = { ...finding, id, document: finding.document ?? "d1", raised_in: finding.raised_in ?? "reviews" }
    if (disposition === "amended") {
      const before = String(finding.before_quote ?? "")
      const replacement = String(finding.replacement ?? "")
      const key = `${before}\u0000${replacement}`
      let amendment = byKey.get(key)
      if (!amendment) {
        // 同一 before/replacement 被重复采纳只保留一条修订，正文不重复替换。
        amendment = { id: `a-${id}`, finding_id: id, pid: String(finding.pid ?? ""), before_quote: before, replacement }
        byKey.set(key, amendment)
        amendments.push(amendment)
      }
      row.amendment_id = amendment.id
    } else if (disposition === "question") {
      const qid = String(finding.question_id ?? `q-${id}`)
      if (!nextQuestions.some((question) => question.id === qid)) {
        nextQuestions.push({
          id: qid, stage: "change", question: String(finding.question ?? finding.issue ?? "请确认该发现如何处理"),
          context: String(finding.reason ?? finding.analysis ?? ""), status: "open", kind: "judgment",
          asked_at: new Date().toISOString(),
        })
      }
      row.question_id = qid
      row.reason = String(finding.reason ?? finding.question ?? "question for the lawyer")
    } else if (["withheld", "deferred", "recommendation"].includes(disposition)) {
      row.reason = String(finding.reason ?? `${disposition} by review disposition`)
    } else {
      row.disposition = "recommendation"
      row.reason = String(finding.reason ?? "recommendation only")
    }
    planFindings.push(row)
  }
  if (nextQuestions.length !== questions.length) writeQuestions(directory, nextQuestions)
  const change = {
    findings: planFindings, amendments,
    withheld: planFindings.filter((row) => row.disposition === "withheld"),
    deferred: planFindings.filter((row) => row.disposition === "deferred"),
    recommendations: planFindings.filter((row) => row.disposition === "recommendation"),
  }
  writeLeanText(directory, "changes.json", `${JSON.stringify(change, null, 2)}\n`)
  return change
}

function buildRedlineBody(changes, applied, unapplied) {
  const lines = ["# 审阅稿（修订清单）", ""]
  const appliedByFinding = new Map(applied.map((row) => [row.finding_id, row]))
  const unappliedByFinding = new Map(unapplied.map((row) => [row.finding_id, row]))
  for (const finding of changes.findings ?? []) {
    lines.push(`## ${finding.id} · ${finding.disposition}`)
    lines.push("")
    lines.push(`- 发现：${finding.issue ?? ""}`)
    if (finding.disposition === "amended") {
      lines.push(`- 原文：${finding.before_quote ?? ""}`)
      lines.push(`- 替换：${finding.replacement ?? ""}`)
      const done = appliedByFinding.get(finding.id)
      const failed = unappliedByFinding.get(finding.id)
      lines.push(`- 结果：${done ? "已应用" : failed ? `未应用（${failed.reason}）` : "未记录"}`)
    } else {
      lines.push(`- 理由：${finding.reason ?? ""}`)
    }
    lines.push("")
  }
  return `${lines.join("\n")}\n`
}

function buildNotes(directory, state, changes, applied, unapplied, draftMeta) {
  const intake = readLeanJson(directory, "intake.json") ?? {}
  const lines = ["# 带问题审阅稿（起草说明）", ""]
  lines.push(`- 起草需求：${String(state?.request ?? "").slice(0, 500)}`)
  lines.push(`- 修订应用：${applied.length} 项；未应用：${unapplied.length} 项`)
  lines.push("")
  if (intake.unknowns?.length) {
    lines.push("## 未知事实（不编造）", "")
    for (const item of intake.unknowns) lines.push(`- ${item}`)
    lines.push("")
  }
  if (draftMeta.assumptions?.length) {
    lines.push("## 起草假设", "")
    for (const item of draftMeta.assumptions) lines.push(`- ${item}`)
    lines.push("")
  }
  if (draftMeta.missing_info?.length) {
    lines.push("## 仍需补充/核实", "")
    for (const item of draftMeta.missing_info) lines.push(`- ${item}`)
    lines.push("")
  }
  lines.push("## 逐项审查发现与处置", "")
  for (const finding of changes.findings ?? []) {
    const status = finding.disposition === "amended"
      ? (applied.some((row) => row.finding_id === finding.id) ? "applied" : "unapplied")
      : finding.disposition
    const reason = finding.reason ?? (status === "applied" ? "修订已应用" : status === "unapplied" ? "修订未应用" : "")
    lines.push(`- ${finding.id} [${status}] ${finding.issue ?? ""}${reason ? ` —— ${reason}` : ""}`)
  }
  lines.push("")
  lines.push("> 本说明为程序产物，不构成法律意见，不授予代签、代发、对外提交权限。")
  return `${lines.join("\n")}\n`
}

export async function applyChanges(directory, state, deps = {}) {
  const draft = readLeanText(directory, "draft/draft.md") ?? ""
  const changes = readLeanJson(directory, "changes.json") ?? { findings: [], amendments: [] }
  const draftMeta = readLeanJson(directory, "draft/draft.json") ?? {}
  const plan = readLeanJson(directory, "plan.json") ?? { documents: [] }
  let content = draft
  const applied = []
  const unapplied = []
  const appliedKeys = new Set()
  for (const amendment of changes.amendments ?? []) {
    const before = String(amendment.before_quote ?? "")
    const replacement = String(amendment.replacement ?? "")
    const key = `${before}\u0000${replacement}`
    if (appliedKeys.has(key)) {
      applied.push({ id: amendment.id, finding_id: amendment.finding_id, pid: amendment.pid ?? "", duplicate: true })
      continue
    }
    if (!before) { unapplied.push({ id: amendment.id, finding_id: amendment.finding_id, reason: "empty_quote" }); continue }
    const index = content.indexOf(before)
    if (index < 0) { unapplied.push({ id: amendment.id, finding_id: amendment.finding_id, reason: "quote_not_found" }); continue }
    content = content.slice(0, index) + replacement + content.slice(index + before.length)
    appliedKeys.add(key)
    applied.push({ id: amendment.id, finding_id: amendment.finding_id, pid: amendment.pid ?? "", index })
  }
  writeLeanText(directory, "applied/draft.md", content.endsWith("\n") ? content : `${content}\n`)
  const notes = buildNotes(directory, state, changes, applied, unapplied, draftMeta)
  const deliverables = []
  const conflicts = []
  const planDoc = plan.documents?.[0] ?? {}
  const baseTitle = String(planDoc.title || "起草文书").trim()
  const registerRow = async (key, title, bodyContent, kind, canonical) => {
    if (typeof deps.registerDeliverable !== "function") return { ok: false, key, title, skipped: true }
    const result = await deps.registerDeliverable({
      directory, key, title, content: bodyContent, kind, canonical,
      documentId: canonical && state?.document_id ? state.document_id : undefined,
      expectedRevision: canonical && state?.document_id ? (state.source_revision ?? undefined) : undefined,
      runId: state?.run_id ?? undefined, caseId: state?.case_id ?? "",
      sourceOf: `lean-drafting-run:${state?.run_id ?? ""}`, batch: `lean-${state?.run_id ?? ""}`,
    })
    if (result?.conflict) conflicts.push({ key, ...result.conflict })
    return result ?? {}
  }
  const bodyResult = await registerRow("body", baseTitle, content, "合同", true)
  deliverables.push({ key: "body", title: baseTitle, contentSha: sha256Text(content), ...bodyResult })
  const redlineTitle = `${baseTitle}（审阅稿）`
  const redlineBody = buildRedlineBody(changes, applied, unapplied)
  const redlineResult = await registerRow("redline", redlineTitle, redlineBody, "审阅稿", false)
  deliverables.push({ key: "redline", title: redlineTitle, contentSha: sha256Text(redlineBody), ...redlineResult })
  const notesTitle = `${baseTitle}（带问题审阅稿）`
  const notesResult = await registerRow("notes", notesTitle, notes, "意见书", false)
  deliverables.push({ key: "notes", title: notesTitle, contentSha: sha256Text(notes), ...notesResult })
  const applyResult = {
    status: "done", applied, unapplied, conflicts,
    content_sha: sha256Text(content), draft_sha: sha256Text(draft),
    notes: notes.slice(0, 4000), updated_at: new Date().toISOString(),
  }
  writeLeanText(directory, "apply.json", `${JSON.stringify(applyResult, null, 2)}\n`)
  writeLeanText(directory, "deliverables.json", `${JSON.stringify({ applied_content_sha: sha256Text(content), items: deliverables }, null, 2)}\n`)
  writeLeanText(directory, "drafting-notes.md", notes)
  return { apply: applyResult, deliverables, notes }
}
