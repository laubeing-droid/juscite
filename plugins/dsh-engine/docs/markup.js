// P03-W03（A0112）：对方 markup 导入与处置。
// 按记录卡 take：A115 同 pinned/core
// 无头运算仅供 Host 与 Agent；客户端主正文仍 OnlyOffice 原生 cards/对象定位
// （本文件只出 Host JSON DTO，不造第二编辑器）；不把 Docxodus rev2 ID 当
// OnlyOffice revision-ID（DTO 的 id 只在本包 decide/replies 回传内循环使用）。
// 原逻辑保留：hold 项不被连带；无法独立则整个操作不写版（任一 refusal 拒整批）；
// 不支持的单元返回具体 diagnostic，原件仍能主编辑器打开人工编辑；同名作者的
// 对方改动仍可见且不算我方批准（本服务无「我方作者」名单，默认全可见）；
// 决定事件与 new revision 绑定当前 save 事务（P03-W04 锁/信号边界一致）。
import { addCommentReplies, replyInitials } from './upstream/redline/docx-comment-replies.js'
import { applyMarkupDecisions, MarkupDecisionError } from './upstream/redline/markup-decisions.js'
import { commentReferences, counterpartyItems, readDocxMarkup } from './upstream/redline/docx-markup.js'

const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }
const named = (message, code, status = 400) => { const error = new Error(message); error.docsStatus = status; error.code = code; error.reasonCode = code; throw error }
const DECISIONS = new Set(['accept', 'reject', 'hold'])
const REPLY_LIMIT = 4000

export function createMarkupService({ db, docs, docx }) {
  const documentOf = id => {
    const value = docs.getDocument(String(id || ''))
    if (value.deleted_at) fail('文书在回收站，请先恢复', 409)
    return value
  }
  const bytesOf = (document, revision) => {
    const opened = docx.open({ documentId: document.id, ...(revision === undefined || revision === null || revision === '' ? {} : { revision: Number(revision) }) })
    return Buffer.from(opened.contentBase64, 'base64')
  }
  const revisionDto = (documentId, revision, markup, items) => ({
    documentId, revision,
    revisions: markup.revisions.map(row => ({ id: row.id, kind: row.kind, family: row.family, author: row.author,
      date: row.date, text: row.text, scope: row.scope, locations: row.locations, status: row.status,
      diagnostic: row.diagnostic, findings: row.findings })),
    comments: markup.comments.map(row => ({ id: row.id, author: row.author, initials: row.initials, date: row.date,
      text: row.text, parent: row.parent, resolved: row.resolved, quote: row.quote, paragraph: row.paragraph,
      label: row.label, scope: row.scope, detached: row.detached, findings: row.findings })),
    authors: markup.authors,
    counterparty: items,
    // Docxodus rev2 ID 只在本包 decide/replies 间循环使用；客户端定位仍走
    // OnlyOffice 原生对象（DTO 不冒充 OnlyOffice revision-ID）。
    idNamespace: 'docxodus-rev2（仅供 markup-decide/markup-replies 与侧栏卡循环使用；不是 OnlyOffice revision-ID）',
  })

  // list({documentId, revision})：对方修订/批注真实 kind/family/位置（读面，零存储）。
  const list = async input => {
    const document = documentOf(input?.documentId)
    const revision = input?.revision === undefined || input?.revision === null || input?.revision === '' ? document.revision : Number(input.revision)
    let bytes
    try { bytes = bytesOf(document, revision) }
    catch (error) { throw error }
    const markup = await readDocxMarkup(bytes)
    // 按作者筛选只是显示：无我方名单=全部改动可见；模型 triage 另行（此处无模型）。
    const items = counterpartyItems({ name: document.title, sha256: '' }, markup, Array.isArray(input?.ourAuthors) ? input.ourAuthors : [])
    return { ok: true, ...revisionDto(document.id, revision, markup, items) }
  }

  // decisions({documentId, baseRevision, items}, exec)：decideInOrder 在 baseRevision
  // 原件 bytes 上预演——hold 项不被连带，无法独立则整个操作不写版；通过后走
  // docx.save 同库提交（决定事件与 new revision 绑定同一次保存）；exec.signal 取消
  // 在入事务前检查（取消后不写版）。
  const decisions = async (input, exec = {}) => {
    const document = documentOf(input?.documentId)
    const baseRevision = input?.baseRevision === undefined || input?.baseRevision === null ? document.revision : Number(input.baseRevision)
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) named('决定需要有效基准版本（baseRevision）', 'invalid_base_revision')
    if (baseRevision !== document.revision) named('基准版本已过期：请刷新 markup 清单后重新决定', 'base_changed', 409)
    const decisionsMap = new Map()
    const hasReplies = Array.isArray(input?.replies) && input.replies.length > 0
    if ((!Array.isArray(input?.items) || !input.items.length) && !hasReplies) named('请提供逐条决定（items）', 'invalid_decisions')
    for (const row of input.items) {
      const id = row && typeof row === 'object' ? row.id : undefined
      const decision = row && typeof row === 'object' ? row.decision : undefined
      if (typeof id !== 'string' || !id || decisionsMap.has(id) || typeof decision !== 'string' || !DECISIONS.has(decision))
        named('每条决定需要 markup 清单里的 id 与 accept/reject/hold', 'invalid_decisions')
      decisionsMap.set(id, decision)
    }
    const decided = [...decisionsMap.values()].some(decision => decision !== 'hold')
    if (!decided && !(Array.isArray(input?.replies) && input.replies.length))
      named('至少接受或拒绝一处修订，或给出回复；hold 项保持原样', 'nothing_decided', 422)
    const bytes = bytesOf(document, baseRevision)
    let markup
    try { markup = await readDocxMarkup(bytes) }
    catch { named('对方修订与批注无法读取：请在 Word/主编辑器中打开人工处理', 'markup_unreadable', 422) }
    // 回复目标核验（closedThread 转录）：根评论、未 resolved、未 detached。
    for (const reply of Array.isArray(input?.replies) ? input.replies : []) {
      const root = markup.comments.find(comment => comment.id === Number(reply?.thread))
      if (!root) named('该评论已不在文档中：请刷新清单后重试', 'thread_not_found', 409)
      if (root.parent !== null) named('请回复开启该线程的根评论', 'thread_not_root', 409)
      if (root.resolved) named('该线程已解决，不再接受回复；请在 Word 中重新打开后答复', 'thread_resolved', 409)
      if (root.detached) named('该评论锚定文本已不在文档中，不再接受回复', 'thread_detached', 409)
    }
    // 预演：任一 refusal 拒整批（原语义：任何 refusal refuses the whole set）。
    let applied = { bytes, outcomes: markup.revisions.map(({ id }) => ({ id, decision: 'hold', outcome: 'held' })) }
    if (decided) try {
      applied = await applyMarkupDecisions(bytes, decisionsMap)
    } catch (error) {
      if (error instanceof MarkupDecisionError)
        named(error.message, error.code, 409)
      named('决定无法应用：未写入任何内容；请刷新清单后重试，或在 Word 中人工处理', 'decision_failed', 409)
    }
    // 决定移除评论锚 → 该线程的回复不得错回附近（anchor_removed 具名拒）。
    const placed = decided && input.replies?.length ? commentReferences(applied.bytes) : undefined
    const removed = placed && input.replies?.find(reply => !placed.has(Number(reply.thread)))
    if (removed) named('你的决定移除了该评论锚定的文本，回复无法保存：保留该修订或去掉这条回复', 'anchor_removed', 422)
    let replied = { bytes: applied.bytes, added: [] }
    const actor = String(input?.by ?? '用户').trim() || '用户'
    if (Array.isArray(input?.replies) && input.replies.length) try {
      replied = await addCommentReplies(applied.bytes, input.replies.map(reply => ({ thread: Number(reply.thread), text: String(reply.text ?? '') })),
        { author: actor, initials: replyInitials(actor), date: new Date().toISOString() })
    } catch (error) {
      if (error && typeof error.code === 'string' && ['thread_not_found', 'thread_not_root', 'empty_reply', 'unattributed_reply', 'reply_failed', 'reply_not_threaded'].includes(error.code))
        named(error.message, error.code, error.code === 'empty_reply' || error.code === 'unattributed_reply' ? 422 : 409)
      named('回复无法写入：未写入任何内容；请刷新清单后重试', 'reply_failed', 409)
    }
    if (exec?.signal?.aborted) named('markup 决定已取消（未写入任何内容）', 'cancelled', 499)
    // 决定事件与 new revision 绑定：一次 docx.save 提交（保存失败则事件与版本均不变）。
    const rows = applied.outcomes.map(({ id, decision, outcome }) => {
      const found = markup.revisions.find(revision => revision.id === id) ?? {}
      return { id, kind: found.kind ?? '', family: found.family ?? '', author: found.author ?? '', date: found.date ?? null, decision, outcome }
    })
    const count = (decision, outcome = 'applied') => rows.filter(row => row.decision === decision && row.outcome === outcome).length
    const counts = { accepted: count('accept'), rejected: count('reject'), held: count('hold', 'held'), consumed: rows.filter(row => row.outcome === 'consumed').length }
    const saved = docx.save({ documentId: document.id, expectedRevision: baseRevision,
      contentBase64: Buffer.from(replied.bytes).toString('base64'), note: '对方修订处置',
      changes: rows.filter(row => row.decision !== 'hold' && row.outcome === 'applied').map(row => ({
        before: '', after: row.id, author: row.author || actor, status: row.decision === 'accept' ? 'accepted' : 'rejected',
        changeIds: [row.id], reason: `markup ${row.kind}/${row.family} → ${row.decision}（${row.outcome}）` })) })
    return { ok: true, document: saved.document, revision: saved.revision, counts, decisions: rows,
      replies: replied.added, label: `Tracked changes decided: ${counts.accepted} accepted, ${counts.rejected} rejected, ${counts.held} left tracked`
        + (counts.consumed ? `, ${counts.consumed} resolved with another change` : '') + (replied.added.length ? `; ${replied.added.length} replies added` : '') }
  }

  // replies({documentId, baseRevision, replies})：纯回复（不动修订）——同一
  // save 入口提交；docx-comment-replies.js 已含回读核验（同线程/字面保留）。
  const replies = async input => {
    if (!Array.isArray(input?.replies) || !input.replies.length) named('请提供至少一条回复（thread+text）', 'invalid_replies')
    return decisions({ ...input, items: [], mode: 'replies-only' }, {})
  }

  return { list, decisions, replies, revisionDto }
}
