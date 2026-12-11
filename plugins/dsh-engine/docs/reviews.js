/** Review locks, optimistic concurrency, undo and revision-plan prechecks on the same docs database. */
// P03-W05（A0074/A0075）：审查锁/乐观并发/撤销与修订核验前置——doc-heuristics acquireReviewLock/
// undoReviewResult/revisionIneligibleReason/validateContractRevisionPlan 逻辑按本仓 docs 主库
// 事务适配（来源仓库/版本/改法登记见 plugins/dsh-engine/PROVENANCE.md P03-W05 节；按
// 主审集中令本文件不设文件头来源声明）。锁=同库 docx_review_locks 原子 INSERT OR REPLACE
// 抢 token、释放按 token 匹配才删；撤销在 SAVEPOINT 内校验后恢复 DOCX 原件/section 意见
// 到同版；核验前置五类具名原因以实际 DOCX 读面定位（不信模型自报 offset）。
import { createHash, randomUUID } from 'node:crypto'

const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }

export function createReviewsService({ db, docs, docx }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_review_locks (
    document_id TEXT PRIMARY KEY, token TEXT NOT NULL, holder TEXT NOT NULL, acquired_at TEXT);
    CREATE TABLE IF NOT EXISTS docx_reviews (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, base_revision INTEGER NOT NULL,
    input_json TEXT NOT NULL, result_json TEXT NOT NULL, issue_seq INTEGER NOT NULL, status TEXT NOT NULL,
    created_at TEXT, updated_at TEXT)`)
  const transaction = work => {
    db.exec('SAVEPOINT reviews_write')
    try { const result = work(); db.exec('RELEASE reviews_write'); return result }
    catch (error) { db.exec('ROLLBACK TO reviews_write'); db.exec('RELEASE reviews_write'); throw error }
  }
  const reviewRowOf = id => db.prepare('SELECT * FROM docx_reviews WHERE id=?').get(String(id || '')) ?? null
  const readableReview = row => ({ id: row.id, document_id: row.document_id, base_revision: row.base_revision,
    issue_seq: row.issue_seq, status: row.status, created_at: row.created_at, updated_at: row.updated_at,
    result: JSON.parse(row.result_json || '{}') })
  // A0075：定位/待定内容的共享判据——建议与改文里的显式待定标记（【…待/协商/确认…】）。
  const pendingMarkers = text => String(text || '').match(/【[^】]*(?:待|协商|确认)[^】]*】/g) ?? []

  // A0074 acquireReviewLock：原子 INSERT OR REPLACE 抢 token（同文一把审查锁）。
  const acquireReviewLock = input => {
    const documentId = String(input?.documentId ?? '').trim()
    const holder = String(input?.holder ?? '').trim()
    if (!documentId || !holder) fail('审查锁需要 documentId 与 holder')
    const token = randomUUID(), now = new Date().toISOString()
    db.prepare('INSERT OR REPLACE INTO docx_review_locks (document_id, token, holder, acquired_at) VALUES (?,?,?,?)')
      .run(documentId, token, holder, now)
    return { ok: true, document_id: documentId, token, holder, acquired_at: now }
  }
  // 释放按 token 匹配才删：旧持有者不能误放后到者的锁（与原 Symbol token 释放同语义）。
  const releaseReviewLock = input => {
    const gone = db.prepare('DELETE FROM docx_review_locks WHERE document_id=? AND token=?')
      .run(String(input?.documentId ?? ''), String(input?.token ?? '')).changes
    return { ok: true, released: gone > 0 }
  }
  // A0074 nextIssueSeq 保序：撤销不重置序号，后续审查 issue_seq 只增不减。
  const nextIssueSeq = documentId =>
    (db.prepare('SELECT MAX(issue_seq) AS top FROM docx_reviews WHERE document_id=?').get(String(documentId || ''))?.top || 0) + 1

  // A0075 revisionIneligibleReason({documentId,revision,find,context,suggestion,replace})：
  // 重复短语未唯一定位/缺 suggestion/超范围/含新增待定内容 → 具名原因（意见卡 comment-only，
  // 不写正文）；'' = 可写。定位走实际 DOCX 读面（accepted 视图段文本），不信自报 offset。
  const revisionIneligibleReason = async input => {
    const find = typeof input.find === 'string' ? input.find.trim() : ''
    if (find === '') return '原文尚未取得唯一核验定位：未提供定位短语，仅出意见卡不写正文'
    const read = await docx.read({ document_id: String(input.documentId), revision: input.revision })
    const paragraphs = read.editableCoordinates || []
    let occurrences = 0, contextHit = false
    for (const text of paragraphs) {
      const line = String(text ?? '')
      let at = line.indexOf(find)
      while (at >= 0) { occurrences += 1; at = line.indexOf(find, at + find.length) }
      if (!contextHit && typeof input.context === 'string' && input.context.trim() !== '' && line.includes(find) && line.includes(input.context.trim())) contextHit = true
    }
    if (occurrences === 0) return '原文尚未取得唯一核验定位：当前版本未能定位该短语，仅出意见卡不写正文'
    if (occurrences > 1) return '重复短语未唯一定位（出现 ' + occurrences + ' 处）：仅出意见卡，不写正文'
    if (typeof input.context === 'string' && input.context.trim() !== '' && !contextHit) return '改文超出已核验意见范围：上下文与定位不吻合，仅出意见卡不写正文'
    if (typeof input.suggestion !== 'string' || input.suggestion.trim() === '') return '尚无具体修改建议：仅出意见卡不写正文'
    if (typeof input.replace === 'string' && input.replace.trim() !== '') {
      const original = pendingMarkers(input.suggestion)
      const introduced = pendingMarkers(input.replace).find(marker => !original.includes(marker))
      if (introduced) return '改文引入审核建议之外的待定内容（' + introduced + '）：仅出意见卡不写正文'
    }
    return ''
  }

  // A0074/A0075 precheck：逐项出可写性（含关联组传播：关联一项失败则同组仅意见卡）。
  // 只读不写——返回 {items:[{issueId, eligible, reason}]}。
  const precheck = async input => {
    const documentId = String(input?.documentId ?? '')
    const revision = input?.revision === undefined ? undefined : Number(input.revision)
    if (!Array.isArray(input?.items) || !input.items.length) fail('precheck 需要至少一项审查意见')
    const items = []
    for (const item of input.items) {
      items.push({ issueId: String(item?.issueId ?? ('issue-' + (items.length + 1))),
        relatedIds: Array.isArray(item?.relatedIds) ? item.relatedIds.map(String) : [],
        reason: await revisionIneligibleReason({ documentId, revision, find: item?.find, context: item?.context,
          suggestion: item?.suggestion, replace: item?.replace }) })
    }
    // 关联传播：同组意见需一起应用，一项失败则关联项也只出意见卡。
    const failed = new Map(items.filter(row => row.reason).map(row => [row.issueId, row.reason]))
    for (const item of items) {
      if (item.reason) continue
      const blocker = item.relatedIds.map(id => failed.get(id)).find(Boolean)
      if (blocker) item.reason = '关联一项失败（' + blocker + '）：同组意见需一起应用，本项仅出意见卡不写正文'
    }
    return { ok: true, document_id: documentId, revision, items: items.map(row => ({ issueId: row.issueId, eligible: row.reason === '', reason: row.reason || '' })) }
  }

  // A0074 submitReview（路由 /reviews/lock＝提交时先抢锁）：乐观并发——
  // ①同基版只受理一条（另一窗口提交具名拒绝）；②基版过期整批拒绝并提示重读；
  // ③生成中替换输入：旧 generating 审查转 stale，陈旧审查不再可落库。
  const submitReview = input => {
    const documentId = String(input?.documentId ?? '').trim()
    const expectedRevision = Number(input?.expectedRevision)
    const holder = String(input?.holder ?? '').trim()
    if (!documentId) fail('提交审查需要 documentId')
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) fail('提交审查需要读取时的文书版本（expectedRevision）')
    if (!holder) fail('提交审查需要 holder（操作方标识）')
    const items = Array.isArray(input?.items) ? input.items : []
    const lock = acquireReviewLock({ documentId, holder })
    try {
      const document = docx.open({ documentId }).document
      if (document.revision !== expectedRevision) fail('文书已有新版本（当前 r' + document.revision + '，提交基版 r' + expectedRevision + '）：请重新读取后再提交审查', 409)
      const now = new Date().toISOString()
      const row = transaction(() => {
        const existing = db.prepare("SELECT id FROM docx_reviews WHERE document_id=? AND base_revision=? AND status IN ('generating','applied','comment_only')")
          .get(documentId, expectedRevision)
        if (existing) fail('该基版（r' + expectedRevision + '）已有审查提交（' + existing.id + '）：同一基版只受理一条，请刷新后核对另一窗口的审查', 409)
        db.prepare("UPDATE docx_reviews SET status='stale', updated_at=? WHERE document_id=? AND status='generating'").run(now, documentId)
        const snapshot = docx.open({ documentId, revision: expectedRevision })
        const inputJson = JSON.stringify({ contentBase64: snapshot.contentBase64, items,
          inputHash: createHash('sha256').update(snapshot.contentBase64 + '\n' + JSON.stringify(items)).digest('hex') })
        const id = randomUUID()
        db.prepare(`INSERT INTO docx_reviews (id, document_id, base_revision, input_json, result_json, issue_seq, status, created_at, updated_at)
          VALUES (?,?,?,?,?,?,?,?,?)`).run(id, documentId, expectedRevision, inputJson, '{}', nextIssueSeq(documentId), 'generating', now, now)
        return reviewRowOf(id)
      })
      return { ok: true, review: readableReview(row) }
    } finally { releaseReviewLock({ documentId, token: lock.token }) }
  }

  // A0075 validateContractRevisionPlan：写入前跑核验前置（revisionIneligibleReason + 关联
  // 传播），可写项转 docx_edit（引擎）执行；不可写项只出意见卡（不写正文）。
  // input：{documentId, revision, issues:[{id,find,context,suggestion,relatedIds}], plan:{version,items},
  //         author?, reviewId?}。reviewId 给出时校验审查仍在 generating 且基版吻合（生成中替换
  // 输入后的陈旧审查具名拒绝，不落库）。
  const validateContractRevisionPlan = async input => {
    const documentId = String(input?.documentId ?? '')
    const revision = Number(input?.revision)
    if (!Number.isSafeInteger(revision) || revision < 1) fail('写入审查需要基版 revision')
    const issues = Array.isArray(input?.issues) ? input.issues : []
    const plan = input?.plan
    if (!plan || plan.version !== 1 || !Array.isArray(plan.items)) fail('修订方案格式不完整，请重试导出')
    let review = null
    if (input?.reviewId !== undefined && input?.reviewId !== null && input?.reviewId !== '') {
      review = reviewRowOf(input.reviewId)
      if (!review) fail('审查记录不存在（' + String(input.reviewId) + '）', 404)
      if (review.status === 'stale') fail('审查输入已更换：该陈旧审查不落库，请按新输入重新提交', 409)
      if (review.status !== 'generating') fail('该审查已处理（' + review.status + '）：不能重复写入', 409)
      if (review.base_revision !== revision) fail('审查基版（r' + review.base_revision + '）与写入基版（r' + revision + '）不一致：请按审查时的基版写入', 409)
    }
    const document = docx.open({ documentId }).document
    if (document.revision !== revision) fail('文书已有新版本（当前 r' + document.revision + '，写入基版 r' + revision + '）：请重新读取后再写入', 409)
    const reasons = new Map()
    for (const issue of issues) {
      const id = String(issue?.id ?? '')
      reasons.set(id, await revisionIneligibleReason({ documentId, revision, find: issue?.find,
        context: issue?.context, suggestion: issue?.suggestion, replace: undefined }))
    }
    const items = []
    for (const issue of issues) {
      const id = String(issue?.id ?? '')
      if (reasons.get(id)) { items.push({ issueId: id, edits: [], commentOnly: true, reason: reasons.get(id) }); continue }
      const blocker = (Array.isArray(issue?.relatedIds) ? issue.relatedIds : []).map(String).map(related => reasons.get(related)).find(Boolean)
      if (blocker) { items.push({ issueId: id, edits: [], commentOnly: true, reason: '关联一项失败（' + blocker + '）：同组意见需一起应用，本项仅出意见卡不写正文' }); continue }
      const rows = plan.items.filter(row => String(row?.issueId ?? '') === id)
      if (rows.length !== 1) { items.push({ issueId: id, edits: [], commentOnly: true, reason: '未取得唯一完整改文，未写入正文' }); continue }
      const rawEdits = rows[0].edits
      if (!Array.isArray(rawEdits) || rawEdits.length > 8) { items.push({ issueId: id, edits: [], commentOnly: true, reason: '改文结构无效，未写入正文' }); continue }
      if (!rawEdits.length) { items.push({ issueId: id, edits: [], commentOnly: true, reason: typeof rows[0].reason === 'string' && rows[0].reason.trim() ? rows[0].reason.slice(0, 500) : '建议尚不能直接写入正文' }); continue }
      const engineEdits = [], rejected = []
      for (const edit of rawEdits) {
        const kind = edit?.kind ?? 'replace'
        const target = typeof edit?.target === 'string' ? edit.target : ''
        const content = typeof edit?.content === 'string' ? edit.content : ''
        const find = String(issue.find ?? '')
        if (!target || (find !== '' && !find.includes(target))) { rejected.push('改文超出已核验意见范围'); continue }
        if (kind === 'replace' && !content.trim()) { rejected.push('改文内容与操作不一致'); continue }
        if (kind === 'delete' && content !== '') { rejected.push('改文内容与操作不一致'); continue }
        const original = pendingMarkers(issue.suggestion)
        const introduced = pendingMarkers(content).find(marker => !original.includes(marker))
        if (introduced) { rejected.push('改文引入审核建议之外的待定内容（' + introduced + '）'); continue }
        engineEdits.push(kind === 'delete' ? { find: target, replace: '' }
          : kind === 'insert_after' ? { type: 'insert_paragraph', anchor: target, position: 'after', text: content }
            : { find: target, replace: content })
      }
      if (rejected.length || !engineEdits.length) { items.push({ issueId: id, edits: [], commentOnly: true, reason: rejected[0] || '建议与原文一致，无需生成修订' }); continue }
      items.push({ issueId: id, edits: engineEdits, commentOnly: false, reason: '' })
    }
    const writable = items.filter(row => !row.commentOnly).flatMap(row => row.edits)
    let result = null, applied = false
    // 写入面整段包 SAVEPOINT：docx.edit（其内嵌 docx_write）与审查行状态更新同生共死，
    // 中途 SQL 失败整体回滚不分叉（原件与审查行保持一致）。
    db.exec('SAVEPOINT reviews_apply')
    try {
      if (writable.length) {
        result = await docx.edit({ document_id: documentId, expected_revision: revision,
          author: String(input?.author ?? '审查意见'), edits: writable })
        if ((result.errors || []).length) {
          // 引擎逐项具名拒绝的条目转意见卡，不伪造全部成功。
          for (const row of items) if (!row.commentOnly) { row.commentOnly = true; row.reason = '引擎未写入（' + String((result.errors[0] || {}).reason || '写入被拒绝') + '）：仅出意见卡不写正文'; row.edits = [] }
        }
      }
      applied = Boolean(result && (result.status === 'applied' || result.status === 'partial') && result.revision !== revision)
      const now = new Date().toISOString()
      if (review) {
        const resultJson = JSON.stringify({ items, revision: applied ? result.revision : document.revision,
          engine: result ? result.status : 'comment_only', applied })
        db.prepare('UPDATE docx_reviews SET status=?, result_json=?, updated_at=? WHERE id=?')
          .run(applied ? 'applied' : 'comment_only', resultJson, now, review.id)
        review = reviewRowOf(review.id)
      }
      db.exec('RELEASE reviews_apply')
    } catch (error) { db.exec('ROLLBACK TO reviews_apply'); db.exec('RELEASE reviews_apply'); throw error }
    return { ok: true, version: 1, items, applied, revision: applied ? result.revision : document.revision,
      review: review ? readableReview(review) : null }
  }

  // A0074 undoReviewResult：SAVEPOINT 内校验后恢复 DOCX 原件/section 意见到同版。
  // 已再编辑（他人已推进）/旧快照（审查后又推进过）/重复撤销 → 具名拒绝；中途 SQL 失败
  // 整体回滚不分叉（docx.save 的嵌套 SAVEPOINT 同受本 SAVEPOINT 管辖）。
  const undoReviewResult = input => {
    const row = reviewRowOf(input?.reviewId)
    if (!row) fail('审查记录不存在', 404)
    const expectedRevision = Number(input?.expectedRevision)
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) fail('撤销需要当前文书版本（expectedRevision）')
    return transaction(() => {
      if (row.status === 'generating') fail('审查仍在处理中：不能撤销', 409)
      if (row.status === 'stale') fail('审查输入已更换：该陈旧审查不可撤销', 409)
      if (row.status === 'comment_only') fail('该审查只出意见卡未写正文：无需撤销', 409)
      if (row.status !== 'applied') fail('该修改已不能撤销（当前状态 ' + row.status + '）：已撤销过或快照过期', 409)
      const current = docx.open({ documentId: row.document_id }).document.revision
      if (current !== expectedRevision) fail('文书已再编辑（当前 r' + current + '，撤销基线 r' + expectedRevision + '）：撤销会覆盖之后的修改，已拒绝', 409)
      if (current !== row.base_revision + 1) fail('该修改已不能撤销：审查应用后原件已推进到 r' + current + '（快照过期）', 409)
      const snapshot = JSON.parse(row.input_json)
      const result = JSON.parse(row.result_json || '{}')
      const restored = docx.save({ documentId: row.document_id, expectedRevision: current,
        contentBase64: snapshot.contentBase64, note: '撤销审查 ' + row.id + '：恢复基版 r' + row.base_revision + ' 的原件快照（section 意见同版回退）' })
      result.restoredRevision = restored.revision
      const now = new Date().toISOString()
      db.prepare("UPDATE docx_reviews SET status='undone', result_json=?, updated_at=? WHERE id=?").run(JSON.stringify(result), now, row.id)
      return { ok: true, revision: restored.revision, review: readableReview(reviewRowOf(row.id)) }
    })
  }

  return {
    acquireReviewLock,
    releaseReviewLock,
    nextIssueSeq,
    revisionIneligibleReason,
    precheck,
    submitReview,
    validateContractRevisionPlan,
    undoReviewResult,
  }
}
