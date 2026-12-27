import { escapeHtml, h } from './client-core.js'
import { serializeTrackChanges } from './docx-editor.js'
import { collapseSpace, documentProtectionState, findRanges, officeError, officeUnknownError, safeRangeText, WORD_SEARCH_LIMIT } from './word-search.js'

export function clauseBlocks(text) {
  const blocks = String(text ?? '').split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p.length > 0)
  return blocks.length > 0 ? blocks : [String(text ?? '').trim()]
}
export function buildDraftHtml(draft) {
  return `<h1>${escapeHtml(String(draft.name ?? ''))}</h1>${clauseBlocks(draft.body).map((p) => `<p>${escapeHtml(p)}</p>`).join('')}`
}

export async function richInsert(native, block, { anchorTable = 'inner', save: saveCurrent } = {}) {
  const api = typeof native === 'function' ? native() : native
  if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
  const protection = documentProtectionState(api); if (protection) throw officeError(protection.kind, protection.reason)
  const name = String(block?.name ?? '').trim(), bodyText = String(block?.body ?? '').trim(), anchorQuery = String(block?.anchor ?? '').trim()
  if (!name) throw officeError('unsupported', 'richInsert 需要条款名（name）')
  if (!anchorQuery) throw officeError('unsupported', 'richInsert 需要锚点查询（anchor）')
  const located = findRanges(api, anchorQuery)
  if (located.status !== 'found') throw located.status === 'ambiguous' ? officeError('anchor_ambiguous', '锚点文本出现 ' + located.candidates.length + ' 处（拒绝歧义锚，不选首项）') : officeError('not_found', '锚点文本未找到')
  if (located.scope !== 'body') throw officeError('unsupported', '锚点在' + located.scope + '等非正文故事（拒绝跨故事插入）')
  let anchor = located.range.GetParagraph()
  if (!anchor || typeof anchor.InsertParagraph !== 'function') throw officeError('unsupported', '编辑器未提供 ApiParagraph.InsertParagraph 面')
  if (typeof anchor.GetParentTable === 'function') {
    let table = anchor.GetParentTable()
    if (table) {
      if (anchorTable === 'outer') while (typeof table.GetParentTable === 'function' && table.GetParentTable()) table = table.GetParentTable()
      const after = typeof table.GetNext === 'function' ? table.GetNext() : null
      if (!after || typeof after.GetClassType !== 'function' || after.GetClassType() !== 'paragraph') throw officeError('unsupported', '表之后没有可锚定的正文段（不插入，避免破坏表格几何）')
      anchor = after
    }
  }
  const blocks = clauseBlocks(bodyText).filter(Boolean)
  if (!blocks.length) throw officeError('unsupported', 'richInsert 需要非空条款正文（body）')
  const fontNames = typeof anchor.GetFontNames === 'function' ? (anchor.GetFontNames() || []).filter(Boolean) : []
  const font = fontNames.length === 1 ? fontNames[0] : null, numbering = typeof anchor.GetNumbering === 'function' ? anchor.GetNumbering() : null
  const created = await serializeTrackChanges(api, 'suggesting', async () => {
    const inserted = []; let cursor = anchor
    for (const line of [name, ...blocks]) { const next = cursor.InsertParagraph(line, 'after', true); if (!next) throw officeUnknownError('条款插入', new Error('编辑器未返回新段落')); inserted.push(next); cursor = next }
    if (numbering && typeof inserted[0].SetNumbering === 'function') inserted[0].SetNumbering(numbering)
    if (typeof inserted[0].SetBold === 'function') inserted[0].SetBold(true)
    if (font && typeof inserted[0].SetFontFamily === 'function') for (const p of inserted) p.SetFontFamily(font)
    if (typeof cursor.Select === 'function') cursor.Select()
    return inserted
  })
  if (typeof saveCurrent === 'function') await saveCurrent()
  return { ok: true, inserted: created.length, numbered: Boolean(numbering), font, tracked: true, anchorScope: 'body', html: buildDraftHtml({ name, body: bodyText }) }
}

export function headWindow(s) {
  const t = String(s ?? '').trim(); if (t.length <= WORD_SEARCH_LIMIT) return t
  const slice = t.slice(0, WORD_SEARCH_LIMIT), lastSpace = slice.lastIndexOf(' ')
  return lastSpace > 40 ? slice.slice(0, lastSpace) : slice
}
export function tailWindow(s) {
  const t = String(s ?? '').trim(); if (t.length <= WORD_SEARCH_LIMIT) return t
  const slice = t.slice(t.length - WORD_SEARCH_LIMIT), firstSpace = slice.indexOf(' ')
  return firstSpace >= 0 && firstSpace < slice.length - 40 ? slice.slice(firstSpace + 1) : slice
}
export function anchorMatches(found, expected) {
  const norm = (x) => String(x ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
  const a = norm(found), b = norm(expected)
  return Boolean(a && b && a === b)
}
export function locateClauseRangeLocal(native, query, clauseName) {
  const api = typeof native === 'function' ? native() : native
  if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
  const ambiguous = (l) => officeError('anchor_ambiguous', '「' + (clauseName || '条款') + '」原文出现 ' + l.candidates.length + ' 处，未唯一定位（不选首项）；请人工定位后处置')
  const missing = (r) => officeError('anchor_not_found', '未能在文档中定位「' + (clauseName || '条款') + '」原文（' + r + '）；未写入，请人工处理')
  if (query.length <= WORD_SEARCH_LIMIT && !/[\r\n]/.test(query)) {
    const l = findRanges(api, query); if (l.status === 'ambiguous') throw ambiguous(l); if (l.status !== 'found') throw missing('全文检索未命中'); return l
  }
  const lines = query.split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean)
  const heads = findRanges(api, headWindow(lines[0] ?? query)); if (heads.status === 'ambiguous') throw ambiguous(heads); if (heads.status !== 'found') throw missing('head 窗口未命中')
  const tails = findRanges(api, tailWindow(lines[lines.length - 1] ?? query)); if (tails.status === 'ambiguous') throw ambiguous(tails); if (tails.status !== 'found') throw missing('tail 窗口未命中')
  return heads
}
export async function applyRedline(proposal, { native, apply } = {}) {
  const query = String(proposal?.quote ?? '').trim()
  if (!query) throw officeError('anchor_not_found', '该建议没有锚定原文（quote 为空），未写入')
  const located = locateClauseRangeLocal(native, query, proposal?.clauseName)
  if (typeof located.range?.GetText === 'function' && !anchorMatches(safeRangeText(located.range), query)) throw officeError('anchor_not_found', '定位区间与建议原文不一致（head/tail 复核未通过），未写入')
  if (typeof apply !== 'function') throw new Error('缺少应用通道（docx_edit 未接线），复核已通过但未写入')
  return await apply({ find: query, replace: String(proposal?.replacement ?? ''), ...(proposal?.contextBefore ? { context_before: proposal.contextBefore } : {}), ...(proposal?.contextAfter ? { context_after: proposal.contextAfter } : {}) }, proposal?.expectedRevision)
}
export function ladderCard(clause, { onInsert, busy } = {}) {
  const rungs = Array.isArray(clause?.rungs) ? clause.rungs : []
  const priorityBadge = (p) => ({ preferred: ['首选', '#277244'], fallback: ['让步位', '#8a6d3b'], dealBreaker: ['底线·不得低于', 'var(--ds-danger)'] }[p] || [p || '未分级', 'var(--ds-border)'])
  return h('article', { className: 'jd-change', 'data-ladder-card': clause?.id || '', 'data-ladder-priority': clause?.priority || '' },
    h('div', { className: 'jd-change-meta' }, h('strong', null, clause?.title || '未命名条款'), h('span', null, priorityBadge(clause?.priority)[0] + (clause?.clauseKey ? ' · ' + clause.clauseKey : ''))),
    !rungs.length && h('p', { className: 'jd-muted' }, '该条款还没有让步梯级。'),
    rungs.map((rung, i) => {
      const [label, tone] = priorityBadge(rung.priority), insertable = rung.priority !== 'dealBreaker' && typeof onInsert === 'function'
      return h('div', { className: 'jd-rung', key: i, 'data-rung-priority': rung.priority || 'fallback', 'data-rung-insertable': insertable ? '1' : '0', style: { borderTop: '1px solid var(--ds-border)', paddingTop: 8, marginTop: 8 } },
        h('div', { className: 'jd-change-meta' }, h('span', { style: { color: tone } }, '梯级 ' + (i + 1) + ' · ' + label),
          insertable ? h('button', { type: 'button', disabled: Boolean(busy), 'data-rung-insert': String(i), onClick: () => onInsert(rung) }, '插入（写为独立修订）') : h('button', { type: 'button', disabled: true, title: '底线只呈现，不提供正文插入' }, '底线（不可插入）')),
        h('p', null, rung.text || ''))
    }))
}

export const FILL_TOKEN_LIMIT = 255
export function fillExactRanges(api, needle) {
  const doc = api.GetDocument(), verbatim = (r) => { try { return r.GetText() === needle } catch { return false } }, hits = []
  try { hits.push(...(doc.Search(needle, true) || []).filter(verbatim)) } catch {}
  let sections = []; try { sections = doc.GetSections() || [] } catch {}
  for (const section of sections) {
    for (const method of ['GetHeader', 'GetFooter']) {
      let c = null; try { c = section[method]('default', false) } catch {}
      if (!c || typeof c.GetElementsCount !== 'function') continue
      let count = 0; try { count = c.GetElementsCount() } catch {}
      for (let i = 0; i < count; i++) { const p = c.GetElement(i); if (p && typeof p.Search === 'function') try { hits.push(...(p.Search(needle, true) || []).filter(verbatim)) } catch {} }
    }
  }
  for (const method of ['GetFootnotesFirstParagraphs', 'GetEndNotesFirstParagraphs']) {
    let ranges = []; try { ranges = doc[method]() || [] } catch {}
    for (const sr of ranges) if (sr && typeof sr.Search === 'function') try { hits.push(...(sr.Search(needle, true) || []).filter(verbatim)) } catch {}
  }
  return hits
}

export async function fillTokens(native, fills, { tracking = true, onProgress, signal, save: saveCurrent } = {}) {
  const api = typeof native === 'function' ? native() : native
  if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
  const items = Array.isArray(fills) ? fills : []; if (!items.length) throw officeError('unsupported', 'fillTokens 需要逐 token 填值（{token,value}）')
  const protection = documentProtectionState(api); if (protection) throw officeError(protection.kind, protection.reason)
  const result = { applied: 0, cleared: 0, missing: [], items: [], cancelled: false }
  await serializeTrackChanges(api, tracking ? 'suggesting' : null, async () => {
    let done = 0
    for (const fill of items) {
      const token = fill && typeof fill === 'object' ? String(fill.token ?? '') : '', value = fill && typeof fill === 'object' ? (fill.value == null ? '' : String(fill.value)) : ''
      if (signal?.aborted) { result.cancelled = true; result.items.push({ token, status: 'cancelled', reason: '已取消：停止于该 token 之前' }); done++; continue }
      if (!token) { result.items.push({ token, status: 'failed', reason: 'token 为空' }); onProgress?.(++done, items.length); continue }
      if (token.length > FILL_TOKEN_LIMIT) { result.items.push({ token: token.slice(0, 24) + '…', status: 'failed_toolong', reason: '占位符长 ' + token.length + ' 字符（上限 ' + FILL_TOKEN_LIMIT + '），如实报出不悄悄丢弃' }); onProgress?.(++done, items.length); continue }
      let ranges = []; try { ranges = fillExactRanges(api, token) } catch {}
      if (!ranges.length) { result.missing.push(token); result.items.push({ token, status: 'missing', reason: '全 scope 未找到该占位符' }); onProgress?.(++done, items.length); continue }
      const cleared = value === ''; let replaced = 0, failure = null
      for (const r of ranges) {
        try { r.Delete(); if (!cleared) r.AddText(value); replaced++ }
        catch (err) { const st = documentProtectionState(api); failure = st ? { status: 'failed_protected', reason: st.reason } : { status: 'failed', reason: '替换失败：' + String((err && err.message) || err) }; break }
      }
      if (failure) result.items.push({ token, ...failure, replaced })
      else if (cleared) { result.cleared += replaced; result.items.push({ token, status: 'cleared', cleared: replaced, reason: '空值清除（与 missing 区分）' }) }
      else { result.applied += replaced; result.items.push({ token, status: 'applied', replaced }) }
      onProgress?.(++done, items.length)
    }
  })
  if (typeof saveCurrent === 'function') { const saved = await saveCurrent(); if (saved && saved.revision !== undefined) result.revision = saved.revision }
  return result
}

export const JUSCITE_CONTROL_TAG = 'juscite'
const CONTROL_FIELD_PATTERNS = { date: [/\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/g, /\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/g], amount: [/￥\s?[\d,]+(?:\.\d+)?(?:\s*元)?/g, /人民币\s?[\d,]+(?:\.\d+)?\s*元/g], term: [/[“][^”]{1,40}[”]/g] }
export function tagControls(native, rules, { tag = JUSCITE_CONTROL_TAG } = {}) {
  const api = typeof native === 'function' ? native() : native
  if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
  const doc = api.GetDocument(); if (typeof doc.GetAllContentControls !== 'function') throw officeError('unsupported', '编辑器未提供 GetAllContentControls 面')
  const controls = doc.GetAllContentControls() || [], wanted = Array.isArray(rules) ? rules.map((r) => String((r && r.kind) ?? r)).filter(Boolean) : Object.keys(CONTROL_FIELD_PATTERNS)
  const perType = {}, counters = new Map(), items = []; let tagged = 0, skippedThirdParty = 0, already = 0
  for (const kind of wanted) perType[kind] = 0
  for (let index = 0; index < controls.length; index++) {
    const c = controls[index], text = typeof c.GetText === 'function' ? String(c.GetText() ?? '') : '', curTag = typeof c.GetTag === 'function' ? String(c.GetTag() ?? '') : ''
    if (curTag === tag) { already++; items.push({ index, status: 'already', tag }); continue }
    if (curTag) { skippedThirdParty++; items.push({ index, status: 'skipped_third_party', tag: curTag, reason: '第三方控件不改' }); continue }
    const match = wanted.find((k) => (counters.get(k) || 0) < 50 && (CONTROL_FIELD_PATTERNS[k] || []).some((p) => new RegExp(p.source, p.flags).test(text)))
    if (!match) { items.push({ index, status: 'skipped_unmatched', reason: '无匹配字段类型' }); continue }
    const alias = 'juscite-' + match + '-' + ((counters.get(match) || 0) + 1)
    try { c.SetTag(tag); if (typeof c.SetAlias === 'function') c.SetAlias(alias) }
    catch (f) { items.push({ index, status: 'failed', reason: 'SetTag 失败：' + String((f && f.message) || f) }); continue }
    counters.set(match, (counters.get(match) || 0) + 1); perType[match]++; tagged++; items.push({ index, status: 'tagged', kind: match, tag, alias })
  }
  return { tagged, skippedThirdParty, already, perType, items, tag }
}

export function lockControls(native, ids, { lock = true, tag = JUSCITE_CONTROL_TAG } = {}) {
  const api = typeof native === 'function' ? native() : native
  if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
  const doc = api.GetDocument(); if (typeof doc.GetAllContentControls !== 'function') throw officeError('unsupported', '编辑器未提供 GetAllContentControls 面')
  const wanted = new Set((Array.isArray(ids) ? ids : []).map(String)), items = [], seen = new Set(); let locked = 0, unlocked = 0
  for (const c of doc.GetAllContentControls() || []) {
    if ((typeof c.GetTag === 'function' ? String(c.GetTag() ?? '') : '') !== tag) continue
    const alias = typeof c.GetAlias === 'function' ? String(c.GetAlias() ?? '') : ''
    if (!wanted.has(alias)) continue
    seen.add(alias)
    if (typeof c.SetLock !== 'function') { items.push({ id: alias, status: 'failed', reason: '编辑器未提供 Sdt SetLock 面' }); continue }
    try { c.SetLock(lock ? 'sdtContentLocked' : 'unlocked') } catch (f) { items.push({ id: alias, status: 'failed', reason: 'SetLock 失败：' + String((f && f.message) || f) }); continue }
    if (lock) locked++; else unlocked++; items.push({ id: alias, status: lock ? 'locked' : 'unlocked', tag })
  }
  return { locked, unlocked, notOwned: [...wanted].filter((id) => !seen.has(id)), items, tag }
}

export function resolveCommentThreadForSelection(comments, selectionText) {
  const normalized = collapseSpace(String(selectionText ?? ''))
  if (!normalized) return { status: 'empty' }
  const roots = (Array.isArray(comments) ? comments : []).filter((r) => r && r.parent === null && !r.detached && r.resolved !== true)
  const threadIds = [...new Set(roots.filter((r) => { const q = collapseSpace(String(r.quote ?? '')); return q && (q === normalized || q.includes(normalized) || normalized.includes(q)) }).map((r) => String(r.id)))]
  return threadIds.length === 1 ? { status: 'found', commentId: threadIds[0] } : threadIds.length === 0 ? { status: 'not_found' } : { status: 'ambiguous', candidates: threadIds.length }
}

export async function replySelectionComment({ comments, result, reply }) {
  const draft = String(result?.payload?.comment ?? '').trim()
  if (!draft) return { id: '', status: 'failed_target', reason: '解释结果没有批注稿，无可落批注' }
  const thread = resolveCommentThreadForSelection(comments, result?.snapshot?.text)
  if (thread.status === 'empty') return { id: '', status: 'failed_target', reason: '解释快照没有选区文本，无法定位要回复的批注' }
  if (thread.status === 'not_found') return { id: '', status: 'failed_target', reason: '选区处没有可回复的批注：请先把批注锚在该选区' }
  if (thread.status === 'ambiguous') return { id: '', status: 'failed_target', reason: '选区处有 ' + thread.candidates + ' 个批注线程，未唯一定位（不选首项）' }
  try {
    const outcome = await reply({ thread: thread.commentId, text: draft })
    if (!outcome || outcome.status !== 'inserted') return { id: String(thread.commentId), status: 'failed_target', reason: String(outcome?.reason || '回复未写入') }
    return { id: String(outcome.id), status: 'inserted', reason: '', thread: String(thread.commentId), revision: outcome.revision }
  } catch (f) { return { id: String(thread.commentId), status: 'failed_target', reason: String((f && f.message) || f || '回复无法写入') } }
}
