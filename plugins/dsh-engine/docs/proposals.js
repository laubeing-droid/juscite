/**
 * Juscite docs — 提案去重服务（P02-W10 / U0070）。
 *
 * Agent 对同一文书可能在不同轮次重复提出同一处建议（相同 anchor+kind），也可能在
 * 同一轮里对四处不同位置提出金额相同的建议。本服务把提案作为独立记录落库（沿
 * docx_changes/原件版本语义：document_id + base_revision + before/after/author/
 * reason/call_id/created_at），并做三件去重/核验：
 *
 *   1. 幂等去重：相同 document_id + anchor + kind 的 pending 提案不重复建卡
 *      （同 base_revision 直接返回已有行，响应标 deduped）；
 *   2. base_revision 重核：同 anchor+kind 但 base_revision 变化 → 旧行标记
 *      recheck（须重核），新行以新 base_revision 入库，不静默沿用旧定位；
 *   3. 批表格回读失败：登记时带 readBack 失败的提案标 verification='partial'
 *      （部分验证未完成），不标全成功。
 *
 * anchor 是调用方给定的定位锚（段落/上下文摘要），服务层只做原样比较：
 * 同一作者四处相同金额建议只要 anchor 不同就各自独立定位、独立接受/拒绝。
 * 不复制来源 JSON 存储；存储用现 docs SQLite（表 docx_proposals）。
 *
 * HTTP（挂现 apiRoute，认证沿 docs 同一通道）：
 *   POST /api/juscite-docs/proposals/register  登记提案（去重后）
 *   GET  /api/juscite-docs/proposals           列待建议（pending/recheck）
 *   POST /api/juscite-docs/proposals/decide    接受/拒绝（revision 校验）
 *
 * @module @juscite/dsh-docs/proposals
 */

const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }

const PROPOSAL_STATUSES = ['pending', 'recheck', 'accepted', 'rejected']

export function createProposalService({ db, docs }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_proposals (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL, anchor TEXT NOT NULL,
    kind TEXT NOT NULL, before_text TEXT NOT NULL DEFAULT '', after_text TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending',
    base_revision INTEGER NOT NULL, revision INTEGER, verification TEXT NOT NULL DEFAULT 'verified',
    verification_error TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
    call_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS idx_docx_proposals_document ON docx_proposals(document_id, status, seq)`)

  // docId/revision 限定：文书必须真实存在（getDocument 对缺失/回收站已具名 404）。
  const documentOf = id => docs.getDocument(String(id || ''))
  // 事务包装与 docx.js 同款（node:sqlite 无内建 transaction）。
  const transaction = work => {
    db.exec('BEGIN IMMEDIATE')
    try { const result = work(); db.exec('COMMIT'); return result }
    catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const rowOf = seq => db.prepare('SELECT * FROM docx_proposals WHERE seq=?').get(Number(seq))
  const toItem = row => ({
    id: String(row.seq), document_id: row.document_id, anchor: row.anchor, kind: row.kind,
    before: row.before_text, after: row.after_text, author: row.author, status: row.status,
    base_revision: row.base_revision, revision: row.revision, verification: row.verification,
    verification_error: row.verification_error, reason: row.reason, call_id: row.call_id,
    created_at: row.created_at,
  })

  /** 登记（去重）一条提案：相同 anchor+kind 的 pending 幂等不重复建；变 base_revision 重核。 */
  const registerProposal = input => {
    const documentId = String(input?.documentId ?? input?.document_id ?? '')
    if (documentId === '') fail('缺少文书 id（documentId）')
    const document = documentOf(documentId)
    const anchor = String(input?.anchor ?? '').trim()
    if (anchor === '') fail('缺少提案定位锚（anchor）')
    const kind = String(input?.kind ?? '').trim()
    if (kind === '') fail('缺少提案类别（kind）')
    const baseRevision = Number(input?.baseRevision ?? input?.base_revision)
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) fail('提案需带有效的来源版本（baseRevision）')
    const before = String(input?.before ?? ''), after = String(input?.after ?? '')
    const author = String(input?.author ?? 'Juscite Agent'), reason = String(input?.reason ?? '')
    const callId = String(input?.callId ?? '')
    // 批表格修改回读失败：verification='partial'（部分验证未完成），不标全成功。
    const readBackOk = input?.readBack === undefined || input?.readBack === null ? true : input?.readBack?.ok !== false
    const verification = readBackOk ? 'verified' : 'partial'
    const verificationError = readBackOk ? '' : String(input?.readBack?.error ?? '批表格回读未完成，无法确认全部生效')
    const existing = db.prepare("SELECT * FROM docx_proposals WHERE document_id=? AND anchor=? AND kind=? AND status IN ('pending','recheck') ORDER BY seq DESC LIMIT 1")
      .get(documentId, anchor, kind)
    const timestamp = new Date().toISOString()
    if (existing && Number(existing.base_revision) === baseRevision) {
      // 幂等：同 anchor+kind 同 base_revision 的 pending 提案不重复建卡。
      return { ok: true, deduped: true, proposal: toItem(existing) }
    }
    const id = transaction(() => {
      if (existing) {
        // 变 base_revision 须重核：旧行标 recheck（不再当可用待建议），新行按新版本入库。
        db.prepare("UPDATE docx_proposals SET status='recheck', updated_at=? WHERE seq=?").run(timestamp, existing.seq)
      }
      const result = db.prepare(`INSERT INTO docx_proposals
        (document_id,anchor,kind,before_text,after_text,author,status,base_revision,revision,verification,verification_error,reason,call_id,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(documentId, anchor, kind, before, after, author, 'pending', baseRevision, document.revision,
          verification, verificationError, reason, callId, timestamp)
      return result.lastInsertRowid
    })
    return { ok: true, deduped: false, reverified: Boolean(existing), proposal: toItem(rowOf(id)) }
  }

  /** 列待建议（pending/recheck；includeResolved=1 时带 accepted/rejected）。 */
  const listPendingProposals = input => {
    const documentId = String(input?.documentId ?? input?.document_id ?? '')
    if (documentId === '') fail('缺少文书 id（documentId）')
    const document = documentOf(documentId)
    const includeResolved = input?.includeResolved === true || input?.includeResolved === '1'
    const scope = includeResolved ? "('pending','recheck','accepted','rejected')" : "('pending','recheck')"
    const rows = db.prepare(`SELECT * FROM docx_proposals WHERE document_id=? AND status IN ${scope} ORDER BY seq LIMIT 500`)
      .all(documentId)
    return { ok: true, document_id: documentId, revision: document.revision,
      pending_count: rows.filter(row => row.status === 'pending').length,
      recheck_count: rows.filter(row => row.status === 'recheck').length,
      items: rows.map(toItem) }
  }

  /** 接受/拒绝一条提案（revision 校验沿 docx/changes/ack 同款：版本推进必须重读）。 */
  const decide = input => {
    const documentId = String(input?.documentId ?? input?.document_id ?? '')
    const document = documentOf(documentId)
    const action = String(input?.action ?? '')
    if (!['accept', 'reject'].includes(action)) fail('需要 accept/reject 动作')
    const row = rowOf(input?.id)
    if (!row || row.document_id !== documentId) fail('提案不存在', 404)
    if (row.status !== 'pending' && row.status !== 'recheck') fail('提案已处理，不能重复决定', 409)
    if (Number(input?.revision) !== document.revision) fail('文书已有新版本，请重新核对提案状态', 409)
    db.prepare('UPDATE docx_proposals SET status=?, revision=?, updated_at=? WHERE seq=?')
      .run(action === 'accept' ? 'accepted' : 'rejected', document.revision, new Date().toISOString(), row.seq)
    return { ok: true, proposal: toItem(rowOf(row.seq)), document, revision: document.revision }
  }

  return { registerProposal, listPendingProposals, decide, PROPOSAL_STATUSES }
}

/** 挂 /proposals/* 路由（现 apiRoute；认证沿 docs 同一通道）。 */
export function mountProposals(ctx, { db, apiRoute, json, docs }) {
  const service = createProposalService({ db, docs })
  apiRoute('/proposals/register', ['POST'], async request => json(service.registerProposal(await request.json())))
  apiRoute('/proposals', ['GET', 'HEAD'], async request => json(service.listPendingProposals(Object.fromEntries(new URL(request.url).searchParams))))
  apiRoute('/proposals/decide', ['POST'], async request => json(service.decide(await request.json())))
  return service
}

// ---------------------------------------------------------------------------
// P03-W03（A0113）：amendments 修订登记（createProposalsService）。
// 来源：ooxml-redline（GPL-3.0）ooxmlRedline/lib/redlines.ts 的 conflictingRedlines/
// supersedeRedlines 规则与 table-row-proposal.ts 的 compatibility 语义、
// services/ingest/src/db.ts 的 PreparedChanges DTO（redline_ids+open_items），
// 按记录卡 take「同库冻结提案/批次open_items与原冲突完整函数薄接」转录到现
// docs DB。原 redlines 表/Bun DB/canonicalArtifactIdentity 路径身份不搬；上面
// P02-W10 的去重提案面（docx_proposals）保留不动——两套职责不同：U0070 是
// Agent 待建议去重队列（anchor+kind 幂等），本表（docx_amendment_proposals）是
// 修订登记（冻结提案/取代/成套应用），不互相取代（施工单备注同款语义）。
//
// 状态闭集（A0113）：prepared → applied_native_pending → accepted_native；
// rejected / superseded 独立。取代不是律师否决：superseded 与 rejected 分列。
// 同段冲突规则（redlines.ts conflictingRedlines 转录）：同 target（段锚）下
//   · 整段（kind='clause'）新提案取代同段全部旧项并标 superseded；
//   · 独立 phrase 并存（find 不重叠）；
//   · 相同 find 不同 occurrence 不相互误杀（冻结 target+occurrence 后判实际重叠）。
//   · 兼容规则（table-row-proposal assertRedlineProposalCompatibility 语义）：
//     本表只登记文字提案（phrase/clause），结构性提案仍走 structural-proposals
//     既有面；两类互不挤占。
// 应用（apply）：同 baseRevision 下成套应用，绑定 docx.save 事务（SAVEPOINT 嵌套，
// 与 docx.js P02-W01 可嵌套事务共存）；版本写入失败时提案仍 prepared、无成功事件。
// 应用进 tracked 原件 = applied_native_pending（不称律师已接受）；律师对原生修订
// 作出接受/拒绝决定后（docx_changes 同 change_ids 状态行）视图分别呈
// accepted_native / rejected——原 accepted 语义仅对应应用进原件的那一步。
const REGISTRY_STATUSES = ['prepared', 'applied_native_pending', 'accepted_native', 'rejected', 'superseded']

// 原冲突函数转录（ooxmlRedline/lib/redlines.ts conflictingRedlines）：同段锚下整段
// 取代一切；phrase 按 find 文本包含判重叠；occurrence 不同不误杀。原 anchor_id
// 是 Docxodus 段 token（同段同 token）；本表 target 为文本段锚——同段判据取
// 「锚相等或互为包含」（整段锚包含片段锚），clause 锚=整段原文。
export function conflictingRedlines(pending, next) {
  return pending.filter(row => {
    const sameParagraph = row.target === next.target
      || String(row.target).includes(next.target) || String(next.target).includes(row.target)
    if (!sameParagraph) return false
    if (row.kind === 'clause' || next.kind === 'clause') return true
    // phrase 同段：相同 occurrence 才判 find 重叠；不同 occurrence 不误杀。
    if (Number(row.occurrence ?? 0) !== Number(next.occurrence ?? 0)) return false
    const existing = String(row.find_text ?? '').trim()
    const incoming = String(next.find_text ?? '').trim()
    return existing !== '' && incoming !== '' && (existing.includes(incoming) || incoming.includes(existing))
  })
}

export function createProposalsService({ db, docs, docx }) {
  const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }
  const named = (message, code, status = 400) => { const error = new Error(message); error.docsStatus = status; error.code = code; error.reasonCode = code; throw error }
  db.exec(`CREATE TABLE IF NOT EXISTS docx_amendment_proposals (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, batch_id TEXT NOT NULL, document_id TEXT NOT NULL,
    base_revision INTEGER NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, occurrence INTEGER NOT NULL DEFAULT 0,
    find_text TEXT NOT NULL DEFAULT '', before_text TEXT NOT NULL DEFAULT '', after_text TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL DEFAULT '', source_refs TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'prepared',
    revision INTEGER, change_ids TEXT NOT NULL DEFAULT '[]', author TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, decided_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_docx_amendment_proposals ON docx_amendment_proposals(document_id, batch_id, status)`)
  db.exec(`CREATE TABLE IF NOT EXISTS docx_amendment_batches (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, batch_id TEXT NOT NULL UNIQUE, document_id TEXT NOT NULL,
    base_revision INTEGER NOT NULL, open_items TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'prepared',
    created_at TEXT NOT NULL, updated_at TEXT)`)
  const documentOf = id => {
    const value = docs.getDocument(String(id || ''))
    if (value.deleted_at) fail('文书在回收站，请先恢复', 409)
    return value
  }
  const transaction = work => {
    db.exec('SAVEPOINT proposals_write')
    try { const result = work(); db.exec('RELEASE proposals_write'); return result }
    catch (error) { db.exec('ROLLBACK TO proposals_write'); db.exec('RELEASE proposals_write'); throw error }
  }
  const batchOf = batchId => db.prepare('SELECT * FROM docx_amendment_batches WHERE batch_id=?').get(String(batchId || ''))
  const toProposal = row => ({
    id: String(row.seq), batchId: row.batch_id, documentId: row.document_id, baseRevision: row.base_revision,
    kind: row.kind, target: row.target, occurrence: row.occurrence, find: row.find_text,
    before: row.before_text, after: row.after_text, reason: row.reason,
    sourceRefs: (() => { try { return JSON.parse(row.source_refs || '[]') } catch { return [] } })(),
    status: row.status, revision: row.revision,
    changeIds: (() => { try { return JSON.parse(row.change_ids || '[]') } catch { return [] } })(),
    author: row.author, created_at: row.created_at, decided_at: row.decided_at,
  })
  const openItemsOf = row => { try { return JSON.parse(row.open_items || '[]') } catch { return [] } }
  const pendingOf = documentId => db.prepare("SELECT * FROM docx_amendment_proposals WHERE document_id=? AND status IN ('prepared','applied_native_pending') ORDER BY seq").all(documentId)

  // register：冻结提案（纯登记，不动原 DOCX 字节/版本）。同段两处独立并存；
  // 整段新提案取代同段旧项并标 superseded；冲突/取代集同事务落定。
  const register = input => {
    const documentId = String(input?.documentId ?? input?.document_id ?? '')
    if (documentId === '') fail('缺少文书 id（documentId）')
    const document = documentOf(documentId)
    const baseRevision = Number(input?.baseRevision ?? input?.base_revision ?? document.revision)
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) fail('提案需带有效来源版本（baseRevision）')
    if (!Array.isArray(input?.items) || !input.items.length) fail('请提供至少一条提案（items）')
    if (input.items.length > 24) fail('一次登记至多 24 条提案')
    const items = input.items.map((item, index) => {
      const where = `第${index + 1}条提案`
      if (!item || typeof item !== 'object') fail(`${where}无效`)
      const kind = String(item.kind ?? 'phrase')
      if (!['phrase', 'clause'].includes(kind)) fail(`${where} 的 kind 只支持 phrase/clause（结构性提案走 structural 面）`)
      const target = String(item.target ?? '').trim()
      if (target === '') fail(`${where} 缺少段锚（target）`)
      const occurrence = Number(item.occurrence ?? 0)
      if (!Number.isSafeInteger(occurrence) || occurrence < 0) fail(`${where} 的 occurrence 无效`)
      const before = String(item.before ?? ''), after = String(item.after ?? ''), find = String(item.find ?? '')
      if (kind === 'phrase' && (before === '' || after === '')) fail(`${where} 需要修改前（before）与修改后（after）原文`)
      if (kind === 'clause' && target === '') fail(`${where} 整段提案需完整段锚`)
      return { kind, target, occurrence, find: find || before, beforeText: before, afterText: after,
        reason: String(item.reason ?? ''), sourceRefs: Array.isArray(item.sourceRefs) ? item.sourceRefs : [],
        author: String(item.author ?? input.author ?? 'Juscite Agent') }
    })
    const timestamp = new Date().toISOString()
    const batchId = input.batchId && String(input.batchId).trim() !== '' ? String(input.batchId).trim() : `batch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    return transaction(() => {
      const pending = pendingOf(documentId)
      const supersededIds = new Set(), conflicts = []
      for (const item of items) {
        for (const row of conflictingRedlines(pending, item)) {
          // 相同 find 不同 occurrence 已在 conflictingRedlines 排除（不误杀）。
          supersededIds.add(row.seq)
          conflicts.push({ superseded: String(row.seq), by: `${item.kind}@${item.target}#${item.occurrence}` })
        }
      }
      db.prepare('INSERT INTO docx_amendment_batches (batch_id, document_id, base_revision, open_items, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
        .run(batchId, documentId, baseRevision, JSON.stringify(input.openItems ?? []), 'prepared', timestamp, timestamp)
      const ids = []
      for (const item of items) {
        const result = db.prepare(`INSERT INTO docx_amendment_proposals
          (batch_id, document_id, base_revision, kind, target, occurrence, find_text, before_text, after_text, reason, source_refs, status, author, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,'prepared',?,?)`)
          .run(batchId, documentId, baseRevision, item.kind, item.target, item.occurrence, item.find, item.beforeText,
            item.afterText, item.reason, JSON.stringify(item.sourceRefs), item.author, timestamp)
        ids.push(String(result.lastInsertRowid))
      }
      for (const seq of supersededIds)
        db.prepare("UPDATE docx_amendment_proposals SET status='superseded', decided_at=? WHERE seq=? AND status IN ('prepared','applied_native_pending')").run(timestamp, seq)
      return { ok: true, batchId, documentId, baseRevision, proposalIds: ids, superseded: [...supersededIds].map(String), conflicts,
        openItems: input.openItems ?? [] }
    })
  }

  // conflicts：返回冲突/取代集（查询面——登记时落定的取代与现存 prepared 项的
  // 两两重叠都可见；取代≠否决，历史理由可查）。
  const conflicts = input => {
    const documentId = String(input?.documentId ?? input?.document_id ?? '')
    const document = documentOf(documentId)
    const batchId = input?.batchId ? String(input.batchId) : null
    const rows = (batchId
      ? db.prepare("SELECT * FROM docx_amendment_proposals WHERE document_id=? AND batch_id=? ORDER BY seq").all(documentId, batchId)
      : db.prepare("SELECT * FROM docx_amendment_proposals WHERE document_id=? AND status IN ('prepared','applied_native_pending','superseded') ORDER BY seq").all(documentId))
    const prepared = rows.filter(row => row.status === 'prepared' || row.status === 'applied_native_pending')
    const superseded = rows.filter(row => row.status === 'superseded')
    const overlapping = []
    for (let left = 0; left < prepared.length; left++) for (let right = left + 1; right < prepared.length; right++) {
      const a = prepared[left], b = prepared[right]
      if (conflictingRedlines([b], a).length) overlapping.push({ left: String(a.seq), right: String(b.seq), reason: '同段同处提案重叠：先应用或决定其一' })
    }
    return { ok: true, documentId: document.id, batchId, conflicts: overlapping,
      superseded: superseded.map(toProposal), prepared: prepared.map(toProposal) }
  }

  // apply：同 baseRevision 下成套应用并绑定 docx.save 事务与事件（SAVEPOINT 嵌套：
  // edit→save 的事务失败时本表更新一并回滚——提案仍 prepared、无成功事件；两窗口
  // CAS 只一成功，另一得具名 409）。应用成功 = applied_native_pending（+ revision
  // 与 change_ids 绑定）；律师对原生修订决定后在 status 视图分别呈 accepted_native/rejected。
  const apply = async input => {
    const documentId = String(input?.documentId ?? input?.document_id ?? '')
    const document = documentOf(documentId)
    const baseRevision = Number(input?.baseRevision ?? input?.base_revision ?? document.revision)
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) fail('应用需带有效基准版本（baseRevision）')
    const batchId = input?.batchId ? String(input.batchId) : null
    const ids = Array.isArray(input?.proposalIds) ? input.proposalIds.map(String) : null
    let rows = batchId
      ? db.prepare("SELECT * FROM docx_amendment_proposals WHERE document_id=? AND batch_id=? AND status='prepared' ORDER BY seq").all(documentId, batchId)
      : db.prepare("SELECT * FROM docx_amendment_proposals WHERE document_id=? AND status='prepared' ORDER BY seq").all(documentId)
    if (ids) rows = rows.filter(row => ids.includes(String(row.seq)))
    if (!rows.length) fail('没有可应用的 prepared 提案')
    if (rows.some(row => Number(row.base_revision) !== baseRevision)) fail('成套应用要求同 baseRevision；请分批应用')
    const timestamp = new Date().toISOString()
    // 先成套应用（edit 内部即 docx.save 的 SAVEPOINT 事务）：edit 的任何失败
    //（故障注入/版本冲突/锁稿）原样上抛——提案状态未动（仍 prepared）、无成功事件；
    // 两窗口 CAS 只一成功，败者同样不动。edit 成功后才写提案状态（SAVEPOINT）；
    // 状态写失败具名上报已发生的 revision，不冒充成功。
    const result = await docx.edit({
      document_id: documentId, expected_revision: baseRevision, author: String(input?.author ?? 'Juscite Agent'),
      edits: rows.map(row => row.kind === 'clause'
        ? { type: 'replace', find: row.target, replace: row.after_text, reason: row.reason }
        : { type: 'replace', find: row.find_text || row.before_text, replace: row.after_text, reason: row.reason }),
    }, {})
    if (!result.changes?.length) fail('成套应用未写入任何修订（定位失败）：提案保持 prepared，请核对原文后重新登记'
      + (Array.isArray(result.errors) && result.errors.length ? '；引擎诊断：' + result.errors.map(row => row && (row.error || row.message || JSON.stringify(row))).join('；') : ''))
    const changeIds = result.changes.flatMap(change => Array.isArray(change.wIds) ? change.wIds : [change.delId, change.insId].filter(Boolean)).map(String)
    const appliedIds = rows.map(row => row.seq)
    try {
      transaction(() => {
        const placeholders = rows.map(() => '?').join(',')
        db.prepare(`UPDATE docx_amendment_proposals SET status='applied_native_pending', revision=?, change_ids=?, decided_at=? WHERE seq IN (${placeholders})`)
          .run(result.revision, JSON.stringify(changeIds), timestamp, ...appliedIds)
        if (batchId) db.prepare("UPDATE docx_amendment_batches SET status='applied', updated_at=? WHERE batch_id=?").run(timestamp, batchId)
      })
    } catch (error) {
      named(`提案状态写入失败（修订 r${result.revision} 已写入原件，提案仍记 prepared）：${error.message}`, 'proposal_state_write_failed', 500)
    }
    return { ok: true, batchId, documentId, baseRevision, applied: appliedIds.map(String),
      revision: result.revision, changeIds, errors: result.errors ?? [],
      note: '提案已按原生修订写入（applied_native_pending）；律师接受/拒绝原生修订后视图转为 accepted_native/rejected' }
  }

  // list：批次 open_items 独立保历史（不照原 latest 覆盖/失败清空）；旧批不可
  // 审计信息不丢；includeAll=1 时含 superseded/rejected 全量。
  const list = input => {
    const documentId = String(input?.documentId ?? input?.document_id ?? '')
    const document = documentOf(documentId)
    const includeAll = input?.includeAll === true || input?.includeAll === '1'
    const batchId = input?.batchId ? String(input.batchId) : null
    const status = input?.status && REGISTRY_STATUSES.includes(String(input.status)) ? String(input.status) : null
    const batches = db.prepare('SELECT * FROM docx_amendment_batches WHERE document_id=? ORDER BY seq DESC LIMIT 100').all(documentId)
    const rows = db.prepare(`SELECT * FROM docx_amendment_proposals WHERE document_id=? ${batchId ? 'AND batch_id=?' : ''} ORDER BY seq`).all(...(batchId ? [documentId, batchId] : [documentId]))
    const visible = includeAll ? rows : rows.filter(row => ['prepared', 'applied_native_pending', 'accepted_native'].includes(row.status))
    return { ok: true, documentId: document.id, revision: document.revision, batchId,
      batches: batches.map(row => ({ batchId: row.batch_id, baseRevision: row.base_revision, status: row.status,
        openItems: openItemsOf(row), created_at: row.created_at, updated_at: row.updated_at })),
      items: visible.filter(row => !status || row.status === status).map(toProposal),
      counts: { prepared: rows.filter(row => row.status === 'prepared').length,
        applied_native_pending: rows.filter(row => row.status === 'applied_native_pending').length,
        accepted_native: rows.filter(row => row.status === 'accepted_native').length,
        rejected: rows.filter(row => row.status === 'rejected').length,
        superseded: rows.filter(row => row.status === 'superseded').length } }
  }

  // status：当前视图可指向最近批；历史理由（reason/source_refs）随行可查。
  // 律师对原生修订的决定（docx_changes 同 change_ids 的 accepted/rejected 行）
  // 折算进视图状态：applied_native_pending→accepted_native / rejected（原 accepted
  // 语义仅对应应用；律师决定单独呈）。
  const status = input => {
    const documentId = String(input?.documentId ?? input?.document_id ?? '')
    const document = documentOf(documentId)
    const batchId = input?.batchId ? String(input.batchId) : (db.prepare('SELECT batch_id FROM docx_amendment_batches WHERE document_id=? ORDER BY seq DESC LIMIT 1').get(documentId)?.batch_id ?? null)
    const decidedSeqs = new Map()
    for (const row of db.prepare("SELECT seq, change_ids, status FROM docx_changes WHERE document_id=? AND status IN ('accepted','rejected') ORDER BY seq").all(documentId)) {
      let ids = []
      try { ids = JSON.parse(row.change_ids || '[]').map(String) } catch { ids = [] }
      for (const id of ids) if (!decidedSeqs.has(id)) decidedSeqs.set(id, row.status)
    }
    const rows = batchId
      ? db.prepare('SELECT * FROM docx_amendment_proposals WHERE document_id=? AND batch_id=? ORDER BY seq').all(documentId, batchId)
      : []
    const view = rows.map(row => {
      const item = toProposal(row)
      if (item.status === 'applied_native_pending') {
        const states = item.changeIds.map(id => decidedSeqs.get(id)).filter(Boolean)
        if (states.length && states.every(value => value === 'accepted')) item.status = 'accepted_native'
        else if (states.length && states.every(value => value === 'rejected')) item.status = 'rejected'
        else if (states.length) item.status = 'applied_native_pending'
      }
      return item
    })
    const batch = batchId ? batchOf(batchId) : null
    return { ok: true, documentId: document.id, revision: document.revision, batchId,
      batch: batch ? { batchId: batch.batch_id, baseRevision: batch.base_revision, status: batch.status,
        openItems: openItemsOf(batch), created_at: batch.created_at, updated_at: batch.updated_at } : null,
      items: view, counts: { prepared: view.filter(row => row.status === 'prepared').length,
        applied_native_pending: view.filter(row => row.status === 'applied_native_pending').length,
        accepted_native: view.filter(row => row.status === 'accepted_native').length,
        rejected: view.filter(row => row.status === 'rejected').length,
        superseded: view.filter(row => row.status === 'superseded').length } }
  }

  return { register, conflicts, apply, list, status, conflictingRedlines }
}

/** 挂 P03-W03 五条路由（施工单接口行连字符样式；/proposals/register 斜杠路径
 * 已被 P02-W10 mountProposals 占用，宿主 duplicate 路由硬失败，本服务不重复注册）。 */
export function mountProposalsService(ctx, { db, apiRoute, json, docs, docx }) {
  const service = createProposalsService({ db, docs, docx })
  apiRoute('/proposals-register', ['POST'], async request => json(service.register(await request.json())))
  apiRoute('/proposals-conflicts', ['GET', 'POST'], async request => json(service.conflicts(Object.fromEntries(new URL(request.url).searchParams))))
  apiRoute('/proposals-apply', ['POST'], async request => json(await service.apply(await request.json())))
  apiRoute('/proposals-list', ['GET', 'HEAD'], async request => json(service.list(Object.fromEntries(new URL(request.url).searchParams))))
  apiRoute('/proposals-status', ['GET', 'HEAD'], async request => json(service.status(Object.fromEntries(new URL(request.url).searchParams))))
  return service
}
