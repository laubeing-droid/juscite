// P03-W10（A0177/U0231/A0182）：docs 插件合同 Track Changes 审查流水线服务。
import { randomUUID } from 'node:crypto'
import { DEFAULT_REVIEW_AUTHOR } from './shared/constants.js'
import { fail, nowIso, str } from './shared/utils.js'

const STANCES = ['C', 'D']
const DEPTHS = ['Light', 'Standard', 'Full']
export const REVIEW_BATCH_PARAGRAPHS = 20

const rowOf = (db, id) => {
  const row = db.prepare('SELECT * FROM docx_contract_reviews WHERE id=?').get(String(id ?? ''))
  if (!row) fail('合同审查任务不存在', 404)
  return row
}
const batchesOf = (db, id) => db.prepare('SELECT * FROM docx_contract_review_batches WHERE review_id=? ORDER BY part_no').all(String(id ?? ''))
const issuesOf = (db, id) => batchesOf(db, id).flatMap((b) => JSON.parse(b.result_json || '[]'))

const presentReview = (db, row) => ({
  id: row.id, documentId: row.document_id, baseRevision: row.base_revision, stance: row.stance, depth: row.depth,
  checks: JSON.parse(row.checks_json || '[]'), format: row.format, status: row.status, batchCursor: row.batch_cursor,
  createdAt: row.created_at, updatedAt: row.updated_at,
  batches: batchesOf(db, row.id).map((b) => ({
    id: b.id, partNo: b.part_no, startPara: b.start_para, endPara: b.end_para,
    paragraphSpan: b.paragraph_span, status: b.status, error: b.error, issues: JSON.parse(b.result_json || '[]'),
  })),
  issues: issuesOf(db, row.id),
})

const touchReview = (db, id, patch = {}) => {
  const row = rowOf(db, id)
  db.prepare('UPDATE docx_contract_reviews SET status=?,batch_cursor=?,updated_at=? WHERE id=?')
    .run(patch.status ?? row.status, patch.batchCursor !== undefined ? patch.batchCursor : row.batch_cursor, nowIso(), row.id)
}

async function readParagraphs(db, docx, documentId, revision) {
  try {
    const read = await docx.read({ document_id: documentId, revision })
    if (Array.isArray(read.paragraphs) && read.paragraphs.length) return read.paragraphs
  } catch {}
  const ver = db.prepare('SELECT content FROM doc_versions WHERE document_id=? AND revision=? ORDER BY revision DESC LIMIT 1').get(documentId, revision)
  return str(ver?.content).split(/\n+/).map((p) => p.trim()).filter(Boolean)
}

function sanitizeIssues(raw, batch) {
  if (!Array.isArray(raw)) throw new Error('批审查结果不是 issues 数组，按失败计')
  return raw.map((issue, idx) => {
    const quote = str(issue?.quote), reason = str(issue?.reason)
    if (!quote) throw new Error(`第 ${idx + 1} 条意见缺逐字原文（quote），按失败计`)
    if (!reason) throw new Error(`第 ${idx + 1} 条意见缺风险理由/依据（reason），按失败计`)
    return {
      id: `${batch.id}:issue:${idx}`, quote, replacement: typeof issue?.replacement === 'string' ? issue.replacement : '',
      reason, occurrence: Number.isSafeInteger(issue?.occurrence) && issue.occurrence >= 1 ? issue.occurrence : 1,
      contextBefore: typeof issue?.contextBefore === 'string' ? issue.contextBefore : '',
      contextAfter: typeof issue?.contextAfter === 'string' ? issue.contextAfter : '',
      severity: ['high', 'medium', 'low'].includes(issue?.severity) ? issue.severity : 'unknown',
      partNo: batch.part_no, paragraphSpan: batch.paragraph_span,
    }
  })
}

const toEdit = (issue) => ({
  find: issue.quote, replace: issue.replacement,
  ...(issue.contextBefore ? { context_before: issue.contextBefore } : {}),
  ...(issue.contextAfter ? { context_after: issue.contextAfter } : {}),
})

function markProposals(db, reviewId, proposalIds, status) {
  const now = nowIso()
  for (const batch of batchesOf(db, reviewId)) {
    const issues = JSON.parse(batch.result_json || '[]')
    let changed = false
    for (const issue of issues) if (proposalIds.includes(issue.id)) { issue.proposalStatus = status; changed = true }
    if (changed) db.prepare('UPDATE docx_contract_review_batches SET result_json=?,updated_at=? WHERE id=?').run(JSON.stringify(issues), now, batch.id)
  }
}

async function resumeReview(db, docx, input) {
  const row = rowOf(db, input.reviewId)
  if (typeof input.execute !== 'function') fail('审查执行器未接线（execute），任务保持待跑不冒称已审')
  const pending = batchesOf(db, row.id).filter((b) => b.status !== 'completed')
  if (!pending.length) { touchReview(db, row.id, { status: 'completed' }); return presentReview(db, rowOf(db, row.id)) }
  const paragraphs = await readParagraphs(db, docx, row.document_id, row.base_revision)
  touchReview(db, row.id, { status: 'running' })
  for (const batch of pending) {
    db.prepare("UPDATE docx_contract_review_batches SET status='running',error='',updated_at=? WHERE id=?").run(nowIso(), batch.id)
    try {
      const raw = input.execute({
        batch: { partNo: batch.part_no, startPara: batch.start_para, endPara: batch.end_para, paragraphSpan: batch.paragraph_span },
        stance: row.stance, depth: row.depth, checks: JSON.parse(row.checks_json || '[]'),
        paragraphs: paragraphs.slice(batch.start_para, batch.end_para),
      })
      db.prepare("UPDATE docx_contract_review_batches SET status='completed',result_json=?,error='',updated_at=? WHERE id=?")
        .run(JSON.stringify(sanitizeIssues(raw, batch)), nowIso(), batch.id)
    } catch (error) {
      db.prepare("UPDATE docx_contract_review_batches SET status='failed',error=?,updated_at=? WHERE id=?").run(String(error.message || error), nowIso(), batch.id)
      touchReview(db, row.id, { status: 'partial', batchCursor: batch.part_no })
    }
  }
  const remaining = batchesOf(db, row.id).filter((b) => b.status !== 'completed')
  touchReview(db, row.id, { status: remaining.length ? 'partial' : 'completed', batchCursor: remaining.length ? remaining[0].part_no : row.batch_cursor })
  return presentReview(db, rowOf(db, row.id))
}

async function runReview(db, docs, docx, input) {
  const document = docs.getDocument(str(input.documentId))
  if (!document) fail('文书不存在', 404)
  if (!STANCES.includes(input.stance)) fail('立场只允许 C/D（主张方/抗辩方）')
  if (!DEPTHS.includes(input.depth)) fail('审查尺度只允许 Light/Standard/Full')
  if (input.checks !== undefined && !Array.isArray(input.checks)) fail('检查维度须为清单')
  const checks = (input.checks ?? []).map((v) => str(v)).filter(Boolean)
  const baseRevision = input.revision === undefined || input.revision === null ? document.revision : Number(input.revision)
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) fail('基准版本无效')
  if (document.revision !== baseRevision) fail(`文书当前为 r${document.revision}，请求基于 r${baseRevision}；请按当前版本重新发起`, 409)
  const paragraphs = await readParagraphs(db, docx, document.id, baseRevision)
  if (!paragraphs.length) fail('文书无段落可审，未建任务')
  const id = `creview_${randomUUID()}`, now = nowIso()
  db.prepare('INSERT INTO docx_contract_reviews(id,document_id,base_revision,stance,depth,checks_json,format,status,batch_cursor,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, document.id, baseRevision, input.stance, input.depth, JSON.stringify(checks), str(input.format) || 'docx', 'running', 0, now, now)
  const ins = db.prepare('INSERT INTO docx_contract_review_batches(id,review_id,part_no,start_para,end_para,paragraph_span,status,updated_at) VALUES(?,?,?,?,?,?,?,?)')
  for (let start = 0, partNo = 0; start < paragraphs.length; start += REVIEW_BATCH_PARAGRAPHS, partNo++) {
    const end = Math.min(start + REVIEW_BATCH_PARAGRAPHS, paragraphs.length)
    ins.run(`${id}:batch:${partNo}`, id, partNo, start, end, `第 ${start + 1}–${end} 段`, 'queued', now)
  }
  return { ...(input.execute ? await resumeReview(db, docx, { reviewId: id, execute: input.execute }) : presentReview(db, rowOf(db, id))), created: true }
}

async function acceptProposal(db, docs, docx, input) {
  const row = rowOf(db, input.reviewId), expectedRevision = Number(input.expectedRevision)
  if (!Number.isSafeInteger(expectedRevision)) fail('须给出 expectedRevision（CAS 基线）')
  const document = docs.getDocument(row.document_id)
  if (document.revision !== expectedRevision) fail(`文书已升版（任务基准 r${row.base_revision}，请求基线 r${expectedRevision}，当前 r${document.revision}）；拒绝旧版 apply，请按当前版本重审`, 409)
  if (row.base_revision !== expectedRevision) fail(`任务基于 r${row.base_revision} 建档，请求基线 r${expectedRevision} 不符；拒绝跨版本接受`, 409)
  const issue = issuesOf(db, row.id).find((it) => it.id === String(input.proposalId))
  if (!issue) fail('建议不存在或已被处置，请刷新核对', 404)
  const result = await docx.edit({ document_id: row.document_id, expected_revision: expectedRevision, author: DEFAULT_REVIEW_AUTHOR, edits: [toEdit(issue)] })
  if (result.status === 'not_applied') fail(`建议未能应用：${result.errors?.[0]?.reason || '原文未唯一定位（可能已修改或出现多处）'}；请人工定位后处置（本条建议保留）`, 409)
  markProposals(db, row.id, [issue.id], 'accepted')
  return { ok: true, revision: result.revision, proposalId: issue.id, changeIds: result.changes?.[0]?.wIds ?? [] }
}

async function acceptProposals(db, docs, docx, input) {
  const row = rowOf(db, input.reviewId), expectedRevision = Number(input.expectedRevision)
  const document = docs.getDocument(row.document_id)
  if (document.revision !== expectedRevision) fail(`文书已升版（当前 r${document.revision}）；拒绝旧版批量 apply`, 409)
  const wanted = Array.isArray(input.proposalIds) ? input.proposalIds.map(String) : []
  if (!wanted.length || new Set(wanted).size !== wanted.length) fail('请给出不重复的建议清单（不自动全接）')
  const known = new Map(issuesOf(db, row.id).map((it) => [it.id, it]))
  const unknown = wanted.filter((id) => !known.has(id))
  if (unknown.length) fail(`以下建议不存在或已处置：${unknown.join(', ')}`, 404)
  const result = await docx.edit({ document_id: row.document_id, expected_revision: expectedRevision, author: DEFAULT_REVIEW_AUTHOR, edits: wanted.map((id) => toEdit(known.get(id))) })
  const applied = result.changes ?? [], failed = result.errors ?? []
  const appliedIds = applied.map((c) => wanted[c.index]).filter(Boolean)
  markProposals(db, row.id, appliedIds, 'accepted')
  return {
    ok: result.status === 'applied', status: result.status, revision: result.revision,
    successCount: applied.length, failureCount: failed.length + (wanted.length - applied.length - failed.length),
    appliedProposalIds: appliedIds, failedProposalIds: wanted.filter((id) => !appliedIds.includes(id)), errors: failed,
  }
}

function exportReviewSet(db, input) {
  const row = rowOf(db, input.reviewId), value = presentReview(db, row), revision = row.base_revision
  const skipped = value.batches.filter((b) => b.status !== 'completed').map((b) => ({ partNo: b.part_no, paragraphSpan: b.paragraph_span, status: b.status, error: b.error }))
  const rows = value.issues.map((i) => ({ Priority: i.severity === 'high' ? 'Must-have' : i.severity, Location: i.paragraphSpan, Change: `${i.quote} → ${i.replacement || '（删除）'}`, Rationale: i.reason, Fallback: i.fallback ?? '' }))
  return {
    ok: true, reviewId: row.id, revision,
    deliverables: {
      opinion: { revision, columns: ['Priority', 'Location', 'Change', 'Rationale', 'Fallback'], rows, skippedInOpinion: skipped, issues: value.issues },
      edits: value.issues.filter((i) => i.proposalStatus !== 'accepted').map((i) => ({ id: i.id, ...toEdit(i) })),
      derivedCopyNote: '清洁稿是派生副本；对方既有修订不被隐式接受；内部策略字段不出现在对外件',
    },
  }
}

export function createDocContractReviews({ db, docs, docx }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_contract_reviews(id TEXT PRIMARY KEY, document_id TEXT NOT NULL, base_revision INTEGER NOT NULL, stance TEXT NOT NULL, depth TEXT NOT NULL, checks_json TEXT NOT NULL DEFAULT '[]', format TEXT NOT NULL DEFAULT 'docx', status TEXT NOT NULL DEFAULT 'queued', batch_cursor INTEGER NOT NULL DEFAULT 0, created_at TEXT, updated_at TEXT);
    CREATE TABLE IF NOT EXISTS docx_contract_review_batches(id TEXT PRIMARY KEY, review_id TEXT NOT NULL, part_no INTEGER NOT NULL, start_para INTEGER NOT NULL, end_para INTEGER NOT NULL, paragraph_span TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'queued', result_json TEXT NOT NULL DEFAULT '[]', error TEXT NOT NULL DEFAULT '', updated_at TEXT);
    CREATE INDEX IF NOT EXISTS docx_contract_review_batches_owner ON docx_contract_review_batches(review_id, part_no)`)
  return {
    runReview: (input) => runReview(db, docs, docx, input),
    resume: (input) => resumeReview(db, docx, input),
    acceptProposal: (input) => acceptProposal(db, docs, docx, input),
    acceptProposals: (input) => acceptProposals(db, docs, docx, input),
    exportReviewSet: (input) => exportReviewSet(db, input),
    get: (id) => presentReview(db, rowOf(db, id)),
  }
}
