// P03-W10（A0177/U0231/A0182）：docs 插件合同 Track Changes 审查流水线服务。
// 多来源综合（业主 2026-12-08 取材方式综合优化成一套，不逐家堆砌）：
// - element-templates element-templatesHybridSystem（MIT）backend/apps/contract_review：typo/审查 20 段批处理、
//   批状态可重跑不重复计费段、意见格式错按失败不按零风险（review_service.py/
//   contract_reviewer.py/typo_checker.py 方法语义）；
// - agentor-ref（MIT）ai-lawyer-contract-review：立场/尺度 schema（C/D 方、
//   Light/Standard/Full、PIPL/三观维度；contract_analyzer.py 分析面语义）；
// - case-access-ref（AGPL-3.0）backend/src/lib/docxTrackedChangeResolution.ts：锚定
//   逻辑仅复用现已修版本（docx.js applyDocxEdits 即 W04 落地版，本文件不复制第二份）；
// - workflow-schema-workflows（Apache-2.0）contract-markup SKILL：清洁稿是派生副本、对方旧修订
//   不被隐式接受、内部策略不进对外件（原则约束，主体行为随 W11）。
// 审查回合执行器由挂载方注入（现 Pi 通道），本文件只做任务/批状态机与确定性定位，
// 不引第二模型。登记见 plugins/dsh-engine/PROVENANCE.md「docs 包 P03-W10」节。

import { randomUUID } from 'node:crypto'

const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)
const invalid = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }

// A0177 立场/尺度 schema：C=代表主张/请求方审阅立场，D=代表被请求/抗辩方；
// depth 三档 Light/Standard/Full；checks 为检查维度清单（PIPL 数据合规、三观分析等，
// 由 SKILL 资产引用，服务端只校验形态不猜维度）。
const STANCES = ['C', 'D']
const DEPTHS = ['Light', 'Standard', 'Full']
// element-templates 20 段批处理切分常数。
export const REVIEW_BATCH_PARAGRAPHS = 20

export function createDocContractReviews({ db, docs, docx }) {
  // 批切分的段落来源：有 DOCX 原件走 docx.read（async，须 await）；text_only 文书
  //（无字节）回退 doc_versions.content 按行切段——两形态都只读不写。
  const readParagraphs = async (documentId, revision) => {
    try {
      const read = await docx.read({ document_id: documentId, revision })
      if (Array.isArray(read.paragraphs) && read.paragraphs.length) return read.paragraphs
    } catch { /* text_only 无 DOCX 字节：回退文本内容 */ }
    const version = db.prepare('SELECT content FROM doc_versions WHERE document_id=? AND revision=? ORDER BY revision DESC LIMIT 1').get(documentId, revision)
    return str(version?.content).split(/\n+/).map(paragraph => paragraph.trim()).filter(Boolean)
  }
  db.exec(`CREATE TABLE IF NOT EXISTS docx_contract_reviews(id TEXT PRIMARY KEY, document_id TEXT NOT NULL, base_revision INTEGER NOT NULL,
    stance TEXT NOT NULL, depth TEXT NOT NULL, checks_json TEXT NOT NULL DEFAULT '[]', format TEXT NOT NULL DEFAULT 'docx',
    status TEXT NOT NULL DEFAULT 'queued', batch_cursor INTEGER NOT NULL DEFAULT 0, created_at TEXT, updated_at TEXT);
    CREATE TABLE IF NOT EXISTS docx_contract_review_batches(id TEXT PRIMARY KEY, review_id TEXT NOT NULL, part_no INTEGER NOT NULL,
    start_para INTEGER NOT NULL, end_para INTEGER NOT NULL, paragraph_span TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued', result_json TEXT NOT NULL DEFAULT '[]', error TEXT NOT NULL DEFAULT '', updated_at TEXT);
    CREATE INDEX IF NOT EXISTS docx_contract_review_batches_owner ON docx_contract_review_batches(review_id, part_no)`)

  const rowOf = id => {
    const row = db.prepare('SELECT * FROM docx_contract_reviews WHERE id=?').get(String(id ?? ''))
    if (!row) invalid('合同审查任务不存在', 404)
    return row
  }
  const batchesOf = id => db.prepare('SELECT * FROM docx_contract_review_batches WHERE review_id=? ORDER BY part_no').all(String(id ?? ''))
  const issuesOf = id => batchesOf(id).flatMap(batch => JSON.parse(batch.result_json || '[]'))
  const present = row => ({
    id: row.id, documentId: row.document_id, baseRevision: row.base_revision, stance: row.stance, depth: row.depth,
    checks: JSON.parse(row.checks_json || '[]'), format: row.format, status: row.status, batchCursor: row.batch_cursor,
    createdAt: row.created_at, updatedAt: row.updated_at,
    batches: batchesOf(row.id).map(batch => ({ id: batch.id, partNo: batch.part_no, startPara: batch.start_para, endPara: batch.end_para,
      paragraphSpan: batch.paragraph_span, status: batch.status, error: batch.error,
      issues: JSON.parse(batch.result_json || '[]') })),
    issues: issuesOf(row.id),
  })
  const touch = (id, patch = {}) => {
    const row = rowOf(id)
    const cursor = patch.batchCursor !== undefined ? patch.batchCursor : row.batch_cursor
    db.prepare('UPDATE docx_contract_reviews SET status=?,batch_cursor=?,updated_at=? WHERE id=?')
      .run(patch.status ?? row.status, cursor, new Date().toISOString(), row.id)
  }

  // 每条意见的确定性校验：quote 逐字非空、replacement/reason 字符串、建议齐全
  // （U0231：comment_text 风险后果/建议/依据——reason 承载依据与后果，缺则该条拒收）。
  // 形状错/缺条款按失败计（batch error），不显示零风险。
  const sanitizeIssues = (raw, batch) => {
    if (!Array.isArray(raw)) throw new Error('批审查结果不是 issues 数组，按失败计')
    return raw.map((issue, index) => {
      const quote = str(issue?.quote)
      const replacement = typeof issue?.replacement === 'string' ? issue.replacement : ''
      const reason = str(issue?.reason)
      if (!quote) throw new Error(`第 ${index + 1} 条意见缺逐字原文（quote），按失败计`)
      if (!reason) throw new Error(`第 ${index + 1} 条意见缺风险理由/依据（reason），按失败计`)
      const contextBefore = typeof issue?.contextBefore === 'string' ? issue.contextBefore : ''
      const contextAfter = typeof issue?.contextAfter === 'string' ? issue.contextAfter : ''
      const occurrence = Number.isSafeInteger(issue?.occurrence) && issue.occurrence >= 1 ? issue.occurrence : 1
      return { id: `${batch.id}:issue:${index}`, quote, replacement, reason, occurrence, contextBefore, contextAfter,
        severity: ['high', 'medium', 'low'].includes(issue?.severity) ? issue.severity : 'unknown',
        partNo: batch.part_no, paragraphSpan: batch.paragraph_span }
    })
  }

  // 20 段批切分（element-templates typo 批处理常数）：按段落序每 20 段一批，段落文本从 docx.read
  // 的 paragraphs 读取；PDF/DOCX/TXT/扫描图均已由既有导入链转成 docs 文书+解析段，
  // OCR 来源的批照常出意见（format 记录来源形态，不假称 PDF 已 tracked 修改）。
  const sliceBatches = (id, paragraphs) => {
    let partNo = 0
    const now = new Date().toISOString()
    const insert = db.prepare('INSERT INTO docx_contract_review_batches(id,review_id,part_no,start_para,end_para,paragraph_span,status,updated_at) VALUES(?,?,?,?,?,?,?,?)')
    for (let start = 0; start < paragraphs.length; start += REVIEW_BATCH_PARAGRAPHS) {
      const end = Math.min(start + REVIEW_BATCH_PARAGRAPHS, paragraphs.length)
      insert.run(`${id}:batch:${partNo}`, id, partNo, start, end, `第 ${start + 1}–${end} 段`, 'queued', now)
      partNo++
    }
    if (partNo === 0) invalid('文书无段落可审，未建任务')
    return partNo
  }

  // A0177：建审查任务并跑批。executeBatch({batch,stance,depth,checks,paragraphs}) 由
  // 挂载方注入（接线现 Pi 通道；探针注入合成执行器）；未注入时任务停在 queued（不
  // 冒称已审查）。一批失败：该批 failed、任务 partial——重跑只跑非 completed 批，
  // 已完成批不重跑（不重复计费段）。
  const runReview = async input => {
    const document = docs.getDocument(str(input.documentId))
    if (!document) invalid('文书不存在', 404)
    if (!STANCES.includes(input.stance)) invalid('立场只允许 C/D（主张方/抗辩方）')
    if (!DEPTHS.includes(input.depth)) invalid('审查尺度只允许 Light/Standard/Full')
    if (input.checks !== undefined && !Array.isArray(input.checks)) invalid('检查维度须为清单')
    const checks = (input.checks ?? []).map(value => str(value)).filter(Boolean)
    const baseRevision = input.revision === undefined || input.revision === null ? document.revision : Number(input.revision)
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) invalid('基准版本无效')
    if (document.revision !== baseRevision) invalid(`文书当前为 r${document.revision}，请求基于 r${baseRevision}；请按当前版本重新发起`, 409)
    const paragraphs = await readParagraphs(document.id, baseRevision)
    const id = `creview_${randomUUID()}`
    const now = new Date().toISOString()
    const format = str(input.format) || 'docx'
    db.prepare('INSERT INTO docx_contract_reviews(id,document_id,base_revision,stance,depth,checks_json,format,status,batch_cursor,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, document.id, baseRevision, input.stance, input.depth, JSON.stringify(checks), format, 'running', 0, now, now)
    sliceBatches(id, paragraphs)
    return { ...(input.execute ? await resume({ reviewId: id, execute: input.execute }) : present(rowOf(id))), created: true }
  }

  // 批执行状态机：queued→running→completed/failed。failed 批任务标 partial；
  // 全 completed 才 completed。batch_cursor 推进到首个未完成批（重跑起点）。
  const resume = async input => {
    const row = rowOf(input.reviewId)
    if (typeof input.execute !== 'function') invalid('审查执行器未接线（execute），任务保持待跑不冒称已审')
    const pending = batchesOf(row.id).filter(batch => batch.status !== 'completed')
    if (!pending.length) { touch(row.id, { status: 'completed' }); return present(rowOf(row.id)) }
    const paragraphs = await readParagraphs(row.document_id, row.base_revision)
    touch(row.id, { status: 'running' })
    for (const batch of pending) {
      db.prepare("UPDATE docx_contract_review_batches SET status='running',error='',updated_at=? WHERE id=?").run(new Date().toISOString(), batch.id)
      try {
        const raw = input.execute({ batch: { partNo: batch.part_no, startPara: batch.start_para, endPara: batch.end_para, paragraphSpan: batch.paragraph_span },
          stance: row.stance, depth: row.depth, checks: JSON.parse(row.checks_json || '[]'),
          paragraphs: paragraphs.slice(batch.start_para, batch.end_para) })
        const issues = sanitizeIssues(raw, batch)
        db.prepare("UPDATE docx_contract_review_batches SET status='completed',result_json=?,error='',updated_at=? WHERE id=?")
          .run(JSON.stringify(issues), new Date().toISOString(), batch.id)
      } catch (error) {
        db.prepare("UPDATE docx_contract_review_batches SET status='failed',error=?,updated_at=? WHERE id=?")
          .run(String(error.message || error), new Date().toISOString(), batch.id)
        touch(row.id, { status: 'partial', batchCursor: batch.part_no })
      }
    }
    const remaining = batchesOf(row.id).filter(batch => batch.status !== 'completed')
    touch(row.id, { status: remaining.length ? 'partial' : 'completed', batchCursor: remaining.length ? remaining[0].part_no : row.batch_cursor })
    return present(rowOf(row.id))
  }

  // A0182/U0298：接受一条建议——走现 docx_edit 写面（docx.edit 即 W04 落地版）逐条
  // 定位（quote 唯一命中；重复原文由 contextBefore/contextAfter 冻结上下文区分）；
  // expectedRevision CAS：等待期间 baseline 变更（文书已升版）拒绝旧版 409，不动原件。
  const acceptProposal = async input => {
    const row = rowOf(input.reviewId)
    const expectedRevision = Number(input.expectedRevision)
    if (!Number.isSafeInteger(expectedRevision)) invalid('须给出 expectedRevision（CAS 基线）')
    const document = docs.getDocument(row.document_id)
    if (document.revision !== expectedRevision) invalid(`文书已升版（任务基准 r${row.base_revision}，请求基线 r${expectedRevision}，当前 r${document.revision}）；拒绝旧版 apply，请按当前版本重审`, 409)
    if (row.base_revision !== expectedRevision) invalid(`任务基于 r${row.base_revision} 建档，请求基线 r${expectedRevision} 不符；拒绝跨版本接受`, 409)
    const issue = issuesOf(row.id).find(item => item.id === String(input.proposalId))
    if (!issue) invalid('建议不存在或已被处置，请刷新核对', 404)
    const edit = { find: issue.quote, replace: issue.replacement,
      ...(issue.contextBefore ? { context_before: issue.contextBefore } : {}),
      ...(issue.contextAfter ? { context_after: issue.contextAfter } : {}) }
    const result = await docx.edit({ document_id: row.document_id, expected_revision: expectedRevision,
      author: 'Juscite Review', edits: [edit] })
    if (result.status === 'not_applied') {
      const reason = result.errors?.[0]?.reason || '原文未唯一定位（可能已修改或出现多处）'
      invalid(`建议未能应用：${reason}；请人工定位后处置（本条建议保留）`, 409)
    }
    markProposals(row.id, [issue.id], 'accepted')
    return { ok: true, revision: result.revision, proposalId: issue.id, changeIds: result.changes?.[0]?.wIds ?? [] }
  }

  // U0298/A0177：批量实际处置——只动所选，逐条独立定位；返回实际成功/失败数量
  //（不自动按 AI 结论全接；旧修订不被隐式接受——docx.edit 撞未决修订具名拒绝）。
  const acceptProposals = async input => {
    const row = rowOf(input.reviewId)
    const expectedRevision = Number(input.expectedRevision)
    const document = docs.getDocument(row.document_id)
    if (document.revision !== expectedRevision) invalid(`文书已升版（当前 r${document.revision}）；拒绝旧版批量 apply`, 409)
    const wanted = Array.isArray(input.proposalIds) ? input.proposalIds.map(String) : []
    if (!wanted.length || new Set(wanted).size !== wanted.length) invalid('请给出不重复的建议清单（不自动全接）')
    const known = new Map(issuesOf(row.id).map(item => [item.id, item]))
    const unknown = wanted.filter(id => !known.has(id))
    if (unknown.length) invalid('以下建议不存在或已处置：' + unknown.join(', '), 404)
    const edits = wanted.map(id => { const issue = known.get(id); return { find: issue.quote, replace: issue.replacement,
      ...(issue.contextBefore ? { context_before: issue.contextBefore } : {}),
      ...(issue.contextAfter ? { context_after: issue.contextAfter } : {}) } })
    const result = await docx.edit({ document_id: row.document_id, expected_revision: expectedRevision,
      author: 'Juscite Review', edits })
    const applied = result.changes ?? []
    const failed = result.errors ?? []
    const appliedIds = applied.map(change => wanted[change.index]).filter(Boolean)
    markProposals(row.id, appliedIds, 'accepted')
    return { ok: result.status === 'applied', status: result.status, revision: result.revision,
      successCount: applied.length, failureCount: failed.length + (wanted.length - applied.length - failed.length),
      appliedProposalIds: appliedIds, failedProposalIds: wanted.filter(id => !appliedIds.includes(id)), errors: failed }
  }

  // 批内建议状态落库（accepted/dismissed；原文未动前不冒称已接受）。
  const markProposals = (reviewId, proposalIds, status) => {
    const now = new Date().toISOString()
    for (const batch of batchesOf(reviewId)) {
      const issues = JSON.parse(batch.result_json || '[]')
      let changed = false
      for (const issue of issues) if (proposalIds.includes(issue.id)) { issue.proposalStatus = status; changed = true }
      if (changed) db.prepare('UPDATE docx_contract_review_batches SET result_json=?,updated_at=? WHERE id=?').run(JSON.stringify(issues), now, batch.id)
    }
  }

  // U0231/A0177：同 revision 成套导出——意见书（全部意见含被跳过批的说明）+ 修订
  // edits 清单 + 五列变更表数据，全部冻结在同一 base_revision。deliveries.exportReviewSet
  //（P03-W52 交付面）就绪后由挂载方注入 exporter 替换内置成套组装。
  const exportReviewSet = input => {
    const row = rowOf(input.reviewId)
    const value = present(row)
    const revision = row.base_revision
    const skipped = value.batches.filter(batch => batch.status !== 'completed')
      .map(batch => ({ partNo: batch.part_no, paragraphSpan: batch.paragraph_span, status: batch.status, error: batch.error }))
    const columns = ['Priority', 'Location', 'Change', 'Rationale', 'Fallback']
    const rows = value.issues.map(issue => ({ Priority: issue.severity === 'high' ? 'Must-have' : issue.severity,
      Location: issue.paragraphSpan, Change: `${issue.quote} → ${issue.replacement || '（删除）'}`,
      Rationale: issue.reason, Fallback: issue.fallback ?? '' }))
    const deliverables = {
      opinion: { revision, columns, rows,
        skippedInOpinion: skipped, // 全部 skipped 仍入意见书（不假称零风险）
        issues: value.issues },
      edits: value.issues.filter(issue => issue.proposalStatus !== 'accepted').map(issue => ({ id: issue.id,
        find: issue.quote, replace: issue.replacement,
        ...(issue.contextBefore ? { context_before: issue.contextBefore } : {}),
        ...(issue.contextAfter ? { context_after: issue.contextAfter } : {}) })),
      derivedCopyNote: '清洁稿是派生副本；对方既有修订不被隐式接受；内部策略字段不出现在对外件',
    }
    return { ok: true, reviewId: row.id, revision, deliverables }
  }

  const get = id => present(rowOf(id))
  return { runReview, resume, acceptProposal, acceptProposals, exportReviewSet, get }
}
