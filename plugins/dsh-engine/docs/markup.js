// P03-W03（A0112）+ P03-W08（A0131）：对方 markup 导入与处置、批注操作族。
import { addCommentReplies, replyInitials } from './upstream/ooxml-redline/docx-comment-replies.js'
import { applyMarkupDecisions, MarkupDecisionError } from './upstream/ooxml-redline/markup-decisions.js'
import { commentReferences, counterpartyItems, readDocxMarkup } from './upstream/ooxml-redline/docx-markup.js'
import {
  commentDoneFlag, deleteBodyCommentCopies, documentProtectionOf, insertRationaleComment,
  maxCommentId, RATIONALE_FORBIDDEN_SCOPES, RATIONALE_SCOPE_LABELS, resolvedStateOf, setCommentResolved,
} from './docx/markup-xml.js'
import { fail, nowIso } from './shared/utils.js'

const named = (message, code, status = 400) => { throw Object.assign(new Error(message), { docsStatus: status, code, reasonCode: code }) }
const DECISIONS = new Set(['accept', 'reject', 'hold'])
const actorOf = input => String(input?.by ?? '用户').trim() || '用户'
const outcomeDto = (id, status, reason = '') => ({ id: String(id ?? ''), status, reason: String(reason ?? '') })

const revisionDto = (documentId, revision, markup, items) => ({
  documentId, revision,
  revisions: markup.revisions.map(r => ({
    id: r.id, kind: r.kind, family: r.family, author: r.author, date: r.date, text: r.text,
    scope: r.scope, locations: r.locations, status: r.status, diagnostic: r.diagnostic, findings: r.findings,
  })),
  comments: markup.comments.map(r => ({
    id: r.id, author: r.author, initials: r.initials, date: r.date, text: r.text, parent: r.parent,
    resolved: r.resolved, quote: r.quote, paragraph: r.paragraph, label: r.label, scope: r.scope, detached: r.detached, findings: r.findings,
  })),
  authors: markup.authors, counterparty: items,
  idNamespace: 'docxodus-rev2（仅供 markup-decide/markup-replies 与侧栏卡循环使用；不是 OnlyOffice revision-ID）',
})

async function readMarkupOrFail(bytes) {
  try { return await readDocxMarkup(bytes) }
  catch { named('对方修订与批注无法读取：请在 Word/主编辑器中打开人工处理', 'markup_unreadable', 422) }
}

function parseDecisionsInput(input) {
  const decisionsMap = new Map()
  const hasReplies = Array.isArray(input?.replies) && input.replies.length > 0
  if ((!Array.isArray(input?.items) || !input.items.length) && !hasReplies) named('请提供逐条决定（items）', 'invalid_decisions')
  for (const row of input.items) {
    const id = row && typeof row === 'object' ? row.id : undefined
    const decision = row && typeof row === 'object' ? row.decision : undefined
    if (typeof id !== 'string' || !id || decisionsMap.has(id) || typeof decision !== 'string' || !DECISIONS.has(decision)) {
      named('每条决定需要 markup 清单里的 id 与 accept/reject/hold', 'invalid_decisions')
    }
    decisionsMap.set(id, decision)
  }
  const decided = [...decisionsMap.values()].some(d => d !== 'hold')
  if (!decided && !hasReplies) named('至少接受或拒绝一处修订，或给出回复；hold 项保持原样', 'nothing_decided', 422)
  return { decisionsMap, decided, hasReplies }
}

async function applyRepliesToBytes(appliedBytes, markup, input, decided, actor) {
  const replies = Array.isArray(input?.replies) ? input.replies : []
  for (const reply of replies) {
    const root = markup.comments.find(c => c.id === Number(reply?.thread))
    if (!root) named('该评论已不在文档中：请刷新清单后重试', 'thread_not_found', 409)
    if (root.parent !== null) named('请回复开启该线程的根评论', 'thread_not_root', 409)
    if (root.resolved) named('该线程已解决，不再接受回复；请在 Word 中重新打开后答复', 'thread_resolved', 409)
    if (root.detached) named('该评论锚定文本已不在文档中，不再接受回复', 'thread_detached', 409)
  }
  const placed = decided && replies.length ? commentReferences(appliedBytes) : undefined
  if (placed && replies.find(r => !placed.has(Number(r.thread)))) {
    named('你的决定移除了该评论锚定的文本，回复无法保存：保留该修订或去掉这条回复', 'anchor_removed', 422)
  }
  if (!replies.length) return { bytes: appliedBytes, added: [] }
  try {
    return await addCommentReplies(appliedBytes, replies.map(r => ({ thread: Number(r.thread), text: String(r.text ?? '') })),
      { author: actor, initials: replyInitials(actor), date: nowIso() })
  } catch (error) {
    if (error && typeof error.code === 'string' && ['thread_not_found', 'thread_not_root', 'empty_reply', 'unattributed_reply', 'reply_failed', 'reply_not_threaded'].includes(error.code)) {
      named(error.message, error.code, error.code === 'empty_reply' || error.code === 'unattributed_reply' ? 422 : 409)
    }
    named('回复无法写入：未写入任何内容；请刷新清单后重试', 'reply_failed', 409)
  }
}

async function runDecisions({ docx, baseRevisionOf, bytesOf }, input, exec = {}) {
  const { document, baseRevision } = baseRevisionOf(input, '决定需要有效基准版本（baseRevision）', '基准版本已过期：请刷新 markup 清单后重新决定')
  const { decisionsMap, decided } = parseDecisionsInput(input)
  const bytes = bytesOf(document, baseRevision)
  const markup = await readMarkupOrFail(bytes)
  let applied = { bytes, outcomes: markup.revisions.map(({ id }) => ({ id, decision: 'hold', outcome: 'held' })) }
  if (decided) {
    try { applied = await applyMarkupDecisions(bytes, decisionsMap) } catch (error) {
      if (error instanceof MarkupDecisionError) named(error.message, error.code, 409)
      named('决定无法应用：未写入任何内容；请刷新清单后重试，或在 Word 中人工处理', 'decision_failed', 409)
    }
  }
  const actor = actorOf(input)
  const replied = await applyRepliesToBytes(applied.bytes, markup, input, decided, actor)
  if (exec?.signal?.aborted) named('markup 决定已取消（未写入任何内容）', 'cancelled', 499)
  const rows = applied.outcomes.map(({ id, decision, outcome }) => {
    const f = markup.revisions.find(r => r.id === id) ?? {}
    return { id, kind: f.kind ?? '', family: f.family ?? '', author: f.author ?? '', date: f.date ?? null, decision, outcome }
  })
  const count = (d, o = 'applied') => rows.filter(r => r.decision === d && r.outcome === o).length
  const counts = { accepted: count('accept'), rejected: count('reject'), held: count('hold', 'held'), consumed: rows.filter(r => r.outcome === 'consumed').length }
  const saved = docx.save({
    documentId: document.id, expectedRevision: baseRevision, contentBase64: Buffer.from(replied.bytes).toString('base64'), note: '对方修订处置',
    changes: rows.filter(r => r.decision !== 'hold' && r.outcome === 'applied').map(r => ({
      before: '', after: r.id, author: r.author || actor, status: r.decision === 'accept' ? 'accepted' : 'rejected',
      changeIds: [r.id], reason: `markup ${r.kind}/${r.family} → ${r.decision}（${r.outcome}）`,
    })),
  })
  return {
    ok: true, document: saved.document, revision: saved.revision, counts, decisions: rows, replies: replied.added,
    label: `Tracked changes decided: ${counts.accepted} accepted, ${counts.rejected} rejected, ${counts.held} left tracked`
      + (counts.consumed ? `, ${counts.consumed} resolved with another change` : '') + (replied.added.length ? `; ${replied.added.length} replies added` : ''),
  }
}

async function runAddRationale({ docx, baseRevisionOf, bytesOf }, input, exec = {}) {
  const { document, baseRevision } = baseRevisionOf(input)
  const items = Array.isArray(input?.items) ? input.items : []
  if (!items.length) named('请提供逐条理由（items）', 'invalid_rationale')
  const actor = actorOf(input), date = nowIso(), initials = replyInitials(actor), bytes = bytesOf(document, baseRevision)
  const protection = documentProtectionOf(bytes)
  if (protection) named(protection.reason + '：未写入任何内容', 'document_protected', 423)
  const markup = await readMarkupOrFail(bytes)
  const outcomes = [], commentsAdded = []
  let working = bytes
  for (const item of items) {
    const changeId = item && typeof item === 'object' ? item.changeId : undefined
    const rationale = item && typeof item === 'object' ? String(item.rationale ?? '').trim() : ''
    if (typeof changeId !== 'string' || !changeId || !rationale) { outcomes.push(outcomeDto(changeId ?? '', 'failed_target', '每条理由需要 markup 清单里的修订 id 与非空 rationale')); continue }
    const revision = markup.revisions.find(r => r.id === changeId)
    if (!revision) { outcomes.push(outcomeDto(changeId, 'failed_target', '目标修订不存在（可能已被接受/拒绝或清单过期）')); continue }
    if (RATIONALE_FORBIDDEN_SCOPES.has(revision.scope)) { outcomes.push(outcomeDto(changeId, 'failed_protected', `目标在${RATIONALE_SCOPE_LABELS[revision.scope] || revision.scope}，Word 不允许在该区域写批注`)); continue }
    try {
      const commentId = maxCommentId(working) + 1
      working = insertRationaleComment({ bytes: working, target: { kind: revision.kind, author: revision.author, text: revision.text }, commentId, author: actor, initials, date, rationale })
      outcomes.push(outcomeDto(changeId, 'inserted', '')); commentsAdded.push({ changeId, commentId })
    } catch (error) { outcomes.push(outcomeDto(changeId, 'failed_target', String(error?.message || error || '理由批注写入失败'))) }
  }
  if (exec?.signal?.aborted) named('理由批注已取消（未写入任何内容）', 'cancelled', 499)
  const inserted = outcomes.filter(r => r.status === 'inserted').length
  const failedTarget = outcomes.filter(r => r.status === 'failed_target').length
  const failedProtected = outcomes.filter(r => r.status === 'failed_protected').length
  if (!inserted) return { ok: true, inserted: 0, failedTarget, failedProtected, outcomes, comments: commentsAdded, revision: baseRevision }
  const saved = docx.save({
    documentId: document.id, expectedRevision: baseRevision, contentBase64: Buffer.from(working).toString('base64'), note: '审查理由批注',
    changes: commentsAdded.map(r => ({ before: '', after: r.changeId, author: actor, status: 'commented', changeIds: [r.changeId], reason: `修订卡理由批注 #${r.commentId}（rationale 不混正文）` })),
  })
  return { ok: true, document: saved.document, revision: saved.revision, inserted, failedTarget, failedProtected, outcomes, comments: commentsAdded }
}

async function runResolveOne({ docx, baseRevisionOf, bytesOf }, input, exec = {}) {
  const { document, baseRevision } = baseRevisionOf(input)
  const resolved = input?.resolved === undefined ? true : Boolean(input.resolved), bytes = bytesOf(document, baseRevision)
  const root = (await readMarkupOrFail(bytes)).comments.find(r => String(r.id) === String(input?.commentId ?? ''))
  if (!root) named('该评论已不在文档中：请刷新清单后重试', 'comment_not_found', 404)
  let next
  try { next = setCommentResolved({ bytes, commentId: root.id, resolved }) }
  catch (error) { named(String(error?.message || error || '解决状态写入失败'), 'resolve_failed', 422) }
  if (resolvedStateOf(next.bytes, next.paraId) !== resolved) named('解决状态未能写入：未保存任何内容', 'resolve_failed', 409)
  if (exec?.signal?.aborted) named('批注解决已取消（未写入任何内容）', 'cancelled', 499)
  const saved = docx.save({
    documentId: document.id, expectedRevision: baseRevision, contentBase64: Buffer.from(next.bytes).toString('base64'),
    note: resolved ? '批注标记解决' : '批注重新打开',
    changes: [{ before: '', after: String(root.id), author: actorOf(input), status: 'saved', changeIds: [String(root.id)], reason: `${resolved ? '解决' : '重开'}批注 #${root.id}` }],
  })
  return { ok: true, document: saved.document, revision: saved.revision, id: String(root.id), status: resolved ? 'resolved' : 'reopened', reason: '' }
}

async function runReplyOne({ docx, baseRevisionOf, bytesOf }, input, exec = {}) {
  const { document, baseRevision } = baseRevisionOf(input)
  const text = String(input?.text ?? '').trim(), wantedId = String(input?.commentId ?? '')
  if (!text) return { ok: true, id: wantedId, status: 'failed_target', reason: '回复内容为空' }
  const bytes = bytesOf(document, baseRevision)
  let markup
  try { markup = await readDocxMarkup(bytes) }
  catch { return { ok: true, id: wantedId, status: 'failed_target', reason: '对方修订与批注无法读取：请在 Word/主编辑器中打开人工处理' } }
  const root = markup.comments.find(r => String(r.id) === wantedId)
  if (!root) return { ok: true, id: wantedId, status: 'failed_target', reason: '该评论已不在文档中：请刷新清单后重试' }
  if (root.parent !== null) return { ok: true, id: root.id, status: 'failed_target', reason: '请回复开启该线程的根评论' }
  if (root.resolved === true || commentDoneFlag(bytes, root.id)) return { ok: true, id: root.id, status: 'failed_target', reason: '该线程已解决，不再接受回复' }
  if (root.detached) return { ok: true, id: root.id, status: 'failed_target', reason: '该评论锚定文本已不在文档中，不再接受回复' }
  const actor = actorOf(input)
  let replied
  try { replied = await addCommentReplies(bytes, [{ thread: root.id, text }], { author: actor, initials: replyInitials(actor), date: nowIso() }) }
  catch (error) { return { ok: true, id: root.id, status: 'failed_target', reason: String(error?.message || error || '回复无法写入') } }
  if (exec?.signal?.aborted) named('批注回复已取消（未写入任何内容）', 'cancelled', 499)
  const added = replied.added[0]
  const saved = docx.save({
    documentId: document.id, expectedRevision: baseRevision, contentBase64: Buffer.from(replied.bytes).toString('base64'), note: '批注回复',
    changes: [{ before: '', after: String(added.id), author: actor, status: 'replied', changeIds: [String(root.id)], reason: `回复批注 #${root.id} → #${added.id}` }],
  })
  return { ok: true, document: saved.document, revision: saved.revision, id: String(added.id), status: 'inserted', reason: '', thread: String(root.id) }
}

export function createMarkupService({ docs, docx }) {
  const documentOf = id => { const v = docs.getDocument(String(id || '')); if (v.deleted_at) fail('文书在回收站，请先恢复', 409); return v }
  const bytesOf = (doc, rev) => Buffer.from(docx.open({ documentId: doc.id, ...(rev === undefined || rev === null || rev === '' ? {} : { revision: Number(rev) }) }).contentBase64, 'base64')
  const baseRevisionOf = (input, invalidMsg = '操作需要有效基准版本（baseRevision）', staleMsg = '基准版本已过期：请刷新 markup 清单后重新操作') => {
    const document = documentOf(input?.documentId)
    const baseRevision = input?.baseRevision === undefined || input?.baseRevision === null ? document.revision : Number(input.baseRevision)
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) named(invalidMsg, 'invalid_base_revision')
    if (baseRevision !== document.revision) named(staleMsg, 'base_changed', 409)
    return { document, baseRevision }
  }
  const env = { docx, baseRevisionOf, bytesOf }
  const decisions = (input, exec) => runDecisions(env, input, exec)
  return {
    async list(input) {
      const doc = documentOf(input?.documentId), rev = input?.revision === undefined || input?.revision === null || input?.revision === '' ? doc.revision : Number(input.revision)
      const markup = await readDocxMarkup(bytesOf(doc, rev))
      const items = counterpartyItems({ name: doc.title, sha256: '' }, markup, Array.isArray(input?.ourAuthors) ? input.ourAuthors : [])
      return { ok: true, ...revisionDto(doc.id, rev, markup, items) }
    },
    decisions,
    async replies(input) {
      if (!Array.isArray(input?.replies) || !input.replies.length) named('请提供至少一条回复（thread+text）', 'invalid_replies')
      return decisions({ ...input, items: [], mode: 'replies-only' }, {})
    },
    revisionDto, outcomeDto,
    addRationale: (input, exec) => runAddRationale(env, input, exec),
    async locate(input) {
      const doc = documentOf(input?.documentId), markup = await readMarkupOrFail(bytesOf(doc, input?.revision))
      const comment = markup.comments.find(r => String(r.id) === String(input?.commentId ?? ''))
      if (!comment) named('该评论已不在文档中：请刷新清单后重试', 'comment_not_found', 404)
      return { ok: true, revision: input?.revision === undefined || input?.revision === null || input?.revision === '' ? doc.revision : Number(input.revision), comment }
    },
    resolveOne: (input, exec) => runResolveOne(env, input, exec),
    replyOne: (input, exec) => runReplyOne(env, input, exec),
    async deleteAll(input, exec = {}) {
      const { document, baseRevision } = baseRevisionOf(input), scope = input?.scope === undefined ? 'body' : String(input.scope)
      if (scope !== 'body') named('全删批注仅支持正文范围（scope=body）：页眉/脚注批注不在本入口清理', 'scope_unsupported', 422)
      const outcome = deleteBodyCommentCopies(bytesOf(document, baseRevision))
      if (exec?.signal?.aborted) named('全删批注已取消（未写入任何内容）', 'cancelled', 499)
      if (!outcome.removed.length) return { ok: true, scope, removed: 0, clean: true, leftover: [], revision: baseRevision, document }
      const saved = docx.save({
        documentId: document.id, expectedRevision: baseRevision, contentBase64: Buffer.from(outcome.bytes).toString('base64'), note: '清除正文批注副本',
        changes: [{ before: '', after: '', author: actorOf(input), status: 'saved', changeIds: outcome.removed, reason: `全删正文批注 ${outcome.removed.length} 条（scope=body）` }],
      })
      return { ok: true, scope, removed: outcome.removed.length, clean: outcome.clean, leftover: outcome.leftover, document: saved.document, revision: saved.revision }
    },
  }
}
