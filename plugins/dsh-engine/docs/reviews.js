/** Review locks, optimistic concurrency, undo and revision-plan prechecks on the same docs database. */
import { createHash, randomUUID } from 'node:crypto'
import { fail, nowIso } from './shared/utils.js'

const pendingMarkers = (text) => String(text || '').match(/【[^】]*(?:待|协商|确认)[^】]*】/g) ?? []
const reviewRowOf = (db, id) => db.prepare('SELECT * FROM docx_reviews WHERE id=?').get(String(id || '')) ?? null
const readableReview = (row) => ({
  id: row.id, document_id: row.document_id, base_revision: row.base_revision, issue_seq: row.issue_seq,
  status: row.status, created_at: row.created_at, updated_at: row.updated_at, result: JSON.parse(row.result_json || '{}'),
})

function withSavepoint(db, name, work) {
  db.exec(`SAVEPOINT ${name}`)
  try { const res = work(); db.exec(`RELEASE ${name}`); return res }
  catch (err) { db.exec(`ROLLBACK TO ${name}`); db.exec(`RELEASE ${name}`); throw err }
}

function acquireReviewLock(db, input) {
  const documentId = String(input?.documentId ?? '').trim(), holder = String(input?.holder ?? '').trim()
  if (!documentId || !holder) fail('审查锁需要 documentId 与 holder')
  const token = randomUUID(), now = nowIso()
  db.prepare('INSERT OR REPLACE INTO docx_review_locks (document_id, token, holder, acquired_at) VALUES (?,?,?,?)').run(documentId, token, holder, now)
  return { ok: true, document_id: documentId, token, holder, acquired_at: now }
}

function releaseReviewLock(db, input) {
  const gone = db.prepare('DELETE FROM docx_review_locks WHERE document_id=? AND token=?').run(String(input?.documentId ?? ''), String(input?.token ?? '')).changes
  return { ok: true, released: gone > 0 }
}

const nextIssueSeq = (db, documentId) => (db.prepare('SELECT MAX(issue_seq) AS top FROM docx_reviews WHERE document_id=?').get(String(documentId || ''))?.top || 0) + 1

async function revisionIneligibleReason(docx, input) {
  const find = typeof input.find === 'string' ? input.find.trim() : ''
  if (find === '') return '原文尚未取得唯一核验定位：未提供定位短语，仅出意见卡不写正文'
  const read = await docx.read({ document_id: String(input.documentId), revision: input.revision })
  let occurrences = 0, contextHit = false
  const ctx = typeof input.context === 'string' ? input.context.trim() : ''
  for (const text of read.editableCoordinates || []) {
    const line = String(text ?? '')
    for (let at = line.indexOf(find); at >= 0; at = line.indexOf(find, at + find.length)) occurrences += 1
    if (!contextHit && ctx !== '' && line.includes(find) && line.includes(ctx)) contextHit = true
  }
  if (occurrences === 0) return '原文尚未取得唯一核验定位：当前版本未能定位该短语，仅出意见卡不写正文'
  if (occurrences > 1) return `重复短语未唯一定位（出现 ${occurrences} 处）：仅出意见卡，不写正文`
  if (ctx !== '' && !contextHit) return '改文超出已核验意见范围：上下文与定位不吻合，仅出意见卡不写正文'
  if (typeof input.suggestion !== 'string' || input.suggestion.trim() === '') return '尚无具体修改建议：仅出意见卡不写正文'
  if (typeof input.replace === 'string' && input.replace.trim() !== '') {
    const original = pendingMarkers(input.suggestion)
    const introduced = pendingMarkers(input.replace).find((m) => !original.includes(m))
    if (introduced) return `改文引入审核建议之外的待定内容（${introduced}）：仅出意见卡不写正文`
  }
  return ''
}

async function precheckReview(docx, input) {
  const documentId = String(input?.documentId ?? ''), revision = input?.revision === undefined ? undefined : Number(input.revision)
  if (!Array.isArray(input?.items) || !input.items.length) fail('precheck 需要至少一项审查意见')
  const items = []
  for (const item of input.items) {
    items.push({
      issueId: String(item?.issueId ?? `issue-${items.length + 1}`),
      relatedIds: Array.isArray(item?.relatedIds) ? item.relatedIds.map(String) : [],
      reason: await revisionIneligibleReason(docx, { documentId, revision, find: item?.find, context: item?.context, suggestion: item?.suggestion, replace: item?.replace }),
    })
  }
  const failed = new Map(items.filter((r) => r.reason).map((r) => [r.issueId, r.reason]))
  for (const item of items) {
    if (item.reason) continue
    const blocker = item.relatedIds.map((id) => failed.get(id)).find(Boolean)
    if (blocker) item.reason = `关联一项失败（${blocker}）：同组意见需一起应用，本项仅出意见卡不写正文`
  }
  return { ok: true, document_id: documentId, revision, items: items.map((r) => ({ issueId: r.issueId, eligible: r.reason === '', reason: r.reason || '' })) }
}

function submitReview(db, docx, input) {
  const documentId = String(input?.documentId ?? '').trim(), expectedRevision = Number(input?.expectedRevision), holder = String(input?.holder ?? '').trim()
  if (!documentId) fail('提交审查需要 documentId')
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) fail('提交审查需要读取时的文书版本（expectedRevision）')
  if (!holder) fail('提交审查需要 holder（操作方标识）')
  const items = Array.isArray(input?.items) ? input.items : [], lock = acquireReviewLock(db, { documentId, holder })
  try {
    const document = docx.open({ documentId }).document
    if (document.revision !== expectedRevision) fail(`文书已有新版本（当前 r${document.revision}，提交基版 r${expectedRevision}）：请重新读取后再提交审查`, 409)
    const now = nowIso()
    const row = withSavepoint(db, 'reviews_write', () => {
      const existing = db.prepare("SELECT id FROM docx_reviews WHERE document_id=? AND base_revision=? AND status IN ('generating','applied','comment_only')").get(documentId, expectedRevision)
      if (existing) fail(`该基版（r${expectedRevision}）已有审查提交（${existing.id}）：同一基版只受理一条，请刷新后核对另一窗口的审查`, 409)
      db.prepare("UPDATE docx_reviews SET status='stale', updated_at=? WHERE document_id=? AND status='generating'").run(now, documentId)
      const snapshot = docx.open({ documentId, revision: expectedRevision })
      const inputJson = JSON.stringify({ contentBase64: snapshot.contentBase64, items, inputHash: createHash('sha256').update(`${snapshot.contentBase64}\n${JSON.stringify(items)}`).digest('hex') })
      const id = randomUUID()
      db.prepare('INSERT INTO docx_reviews (id, document_id, base_revision, input_json, result_json, issue_seq, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(id, documentId, expectedRevision, inputJson, '{}', nextIssueSeq(db, documentId), 'generating', now, now)
      return reviewRowOf(db, id)
    })
    return { ok: true, review: readableReview(row) }
  } finally { releaseReviewLock(db, { documentId, token: lock.token }) }
}

function evaluatePlanIssue(issue, reasons, planItems) {
  const id = String(issue?.id ?? '')
  if (reasons.get(id)) return { issueId: id, edits: [], commentOnly: true, reason: reasons.get(id) }
  const blocker = (Array.isArray(issue?.relatedIds) ? issue.relatedIds : []).map(String).map((r) => reasons.get(r)).find(Boolean)
  if (blocker) return { issueId: id, edits: [], commentOnly: true, reason: `关联一项失败（${blocker}）：同组意见需一起应用，本项仅出意见卡不写正文` }
  const rows = planItems.filter((r) => String(r?.issueId ?? '') === id)
  if (rows.length !== 1) return { issueId: id, edits: [], commentOnly: true, reason: '未取得唯一完整改文，未写入正文' }
  const rawEdits = rows[0].edits
  if (!Array.isArray(rawEdits) || rawEdits.length > 8) return { issueId: id, edits: [], commentOnly: true, reason: '改文结构无效，未写入正文' }
  if (!rawEdits.length) return { issueId: id, edits: [], commentOnly: true, reason: typeof rows[0].reason === 'string' && rows[0].reason.trim() ? rows[0].reason.slice(0, 500) : '建议尚不能直接写入正文' }
  const engineEdits = [], rejected = [], find = String(issue.find ?? ''), original = pendingMarkers(issue.suggestion)
  for (const edit of rawEdits) {
    const kind = edit?.kind ?? 'replace', target = typeof edit?.target === 'string' ? edit.target : '', content = typeof edit?.content === 'string' ? edit.content : ''
    if (!target || (find !== '' && !find.includes(target))) { rejected.push('改文超出已核验意见范围'); continue }
    if ((kind === 'replace' && !content.trim()) || (kind === 'delete' && content !== '')) { rejected.push('改文内容与操作不一致'); continue }
    const introduced = pendingMarkers(content).find((m) => !original.includes(m))
    if (introduced) { rejected.push(`改文引入审核建议之外的待定内容（${introduced}）`); continue }
    engineEdits.push(kind === 'delete' ? { find: target, replace: '' } : kind === 'insert_after' ? { type: 'insert_paragraph', anchor: target, position: 'after', text: content } : { find: target, replace: content })
  }
  return rejected.length || !engineEdits.length
    ? { issueId: id, edits: [], commentOnly: true, reason: rejected[0] || '建议与原文一致，无需生成修订' }
    : { issueId: id, edits: engineEdits, commentOnly: false, reason: '' }
}

async function validateContractRevisionPlan(db, docx, input) {
  const documentId = String(input?.documentId ?? ''), revision = Number(input?.revision)
  if (!Number.isSafeInteger(revision) || revision < 1) fail('写入审查需要基版 revision')
  const issues = Array.isArray(input?.issues) ? input.issues : [], plan = input?.plan
  if (!plan || plan.version !== 1 || !Array.isArray(plan.items)) fail('修订方案格式不完整，请重试导出')
  let review = null
  if (input?.reviewId !== undefined && input?.reviewId !== null && input?.reviewId !== '') {
    review = reviewRowOf(db, input.reviewId)
    if (!review) fail(`审查记录不存在（${String(input.reviewId)}）`, 404)
    if (review.status === 'stale') fail('审查输入已更换：该陈旧审查不落库，请按新输入重新提交', 409)
    if (review.status !== 'generating') fail(`该审查已处理（${review.status}）：不能重复写入`, 409)
    if (review.base_revision !== revision) fail(`审查基版（r${review.base_revision}）与写入基版（r${revision}）不一致：请按审查时的基版写入`, 409)
  }
  const document = docx.open({ documentId }).document
  if (document.revision !== revision) fail(`文书已有新版本（当前 r${document.revision}，写入基版 r${revision}）：请重新读取后再写入`, 409)
  const reasons = new Map()
  for (const issue of issues) reasons.set(String(issue?.id ?? ''), await revisionIneligibleReason(docx, { documentId, revision, find: issue?.find, context: issue?.context, suggestion: issue?.suggestion, replace: undefined }))
  const items = issues.map((issue) => evaluatePlanIssue(issue, reasons, plan.items))
  const writable = items.filter((r) => !r.commentOnly).flatMap((r) => r.edits)
  let result = null, applied = false
  db.exec('SAVEPOINT reviews_apply')
  try {
    if (writable.length) {
      result = await docx.edit({ document_id: documentId, expected_revision: revision, author: String(input?.author ?? '审查意见'), edits: writable })
      if ((result.errors || []).length) {
        for (const r of items) if (!r.commentOnly) { r.commentOnly = true; r.reason = `引擎未写入（${String((result.errors[0] || {}).reason || '写入被拒绝')}）：仅出意见卡不写正文`; r.edits = [] }
      }
    }
    applied = Boolean(result && (result.status === 'applied' || result.status === 'partial') && result.revision !== revision)
    if (review) {
      const resultJson = JSON.stringify({ items, revision: applied ? result.revision : document.revision, engine: result ? result.status : 'comment_only', applied })
      db.prepare('UPDATE docx_reviews SET status=?, result_json=?, updated_at=? WHERE id=?').run(applied ? 'applied' : 'comment_only', resultJson, nowIso(), review.id)
      review = reviewRowOf(db, review.id)
    }
    db.exec('RELEASE reviews_apply')
  } catch (err) { db.exec('ROLLBACK TO reviews_apply'); db.exec('RELEASE reviews_apply'); throw err }
  return { ok: true, version: 1, items, applied, revision: applied ? result.revision : document.revision, review: review ? readableReview(review) : null }
}

function undoReviewResult(db, docx, input) {
  const row = reviewRowOf(db, input?.reviewId)
  if (!row) fail('审查记录不存在', 404)
  const expectedRevision = Number(input?.expectedRevision)
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) fail('撤销需要当前文书版本（expectedRevision）')
  return withSavepoint(db, 'reviews_write', () => {
    if (row.status === 'generating') fail('审查仍在处理中：不能撤销', 409)
    if (row.status === 'stale') fail('审查输入已更换：该陈旧审查不可撤销', 409)
    if (row.status === 'comment_only') fail('该审查只出意见卡未写正文：无需撤销', 409)
    if (row.status !== 'applied') fail(`该修改已不能撤销（当前状态 ${row.status}）：已撤销过或快照过期`, 409)
    const current = docx.open({ documentId: row.document_id }).document.revision
    if (current !== expectedRevision) fail(`文书已再编辑（当前 r${current}，撤销基线 r${expectedRevision}）：撤销会覆盖之后的修改，已拒绝`, 409)
    if (current !== row.base_revision + 1) fail(`该修改已不能撤销：审查应用后原件已推进到 r${current}（快照过期）`, 409)
    const snapshot = JSON.parse(row.input_json), result = JSON.parse(row.result_json || '{}')
    const restored = docx.save({ documentId: row.document_id, expectedRevision: current, contentBase64: snapshot.contentBase64, note: `撤销审查 ${row.id}：恢复基版 r${row.base_revision} 的原件快照（section 意见同版回退）` })
    result.restoredRevision = restored.revision
    db.prepare("UPDATE docx_reviews SET status='undone', result_json=?, updated_at=? WHERE id=?").run(JSON.stringify(result), nowIso(), row.id)
    return { ok: true, revision: restored.revision, review: readableReview(reviewRowOf(db, row.id)) }
  })
}

export function createReviewsService({ db, docx }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_review_locks (document_id TEXT PRIMARY KEY, token TEXT NOT NULL, holder TEXT NOT NULL, acquired_at TEXT);
    CREATE TABLE IF NOT EXISTS docx_reviews (id TEXT PRIMARY KEY, document_id TEXT NOT NULL, base_revision INTEGER NOT NULL, input_json TEXT NOT NULL, result_json TEXT NOT NULL, issue_seq INTEGER NOT NULL, status TEXT NOT NULL, created_at TEXT, updated_at TEXT)`)
  return {
    acquireReviewLock: (input) => acquireReviewLock(db, input),
    releaseReviewLock: (input) => releaseReviewLock(db, input),
    nextIssueSeq: (documentId) => nextIssueSeq(db, documentId),
    revisionIneligibleReason: (input) => revisionIneligibleReason(docx, input),
    precheck: (input) => precheckReview(docx, input),
    submitReview: (input) => submitReview(db, docx, input),
    validateContractRevisionPlan: (input) => validateContractRevisionPlan(db, docx, input),
    undoReviewResult: (input) => undoReviewResult(db, docx, input),
  }
}
