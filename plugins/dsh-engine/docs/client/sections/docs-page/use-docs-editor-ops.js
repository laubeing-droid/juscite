import React from 'react'
import { api, apiCases, buildChatAttachment, fetchDocxOpen, fromBase64, invalidateDocxBytesCache, MIME, OFFICE_LABELS, officeFileTypeOf, officeKindOf, toBase64, verifyFrozenLocator, zipMagicOk } from '../client-core.js'
import { createDocxEditor, scheduleIdleSave } from '../docx-editor.js'
import { intentChipRequest } from '../doc-ai-panel.js'
import { bookmarkNameFor, findRanges, goToBookmark, safeRangeText } from '../word-search.js'
import { applyRedline, createSelectionToolRunner, headWindow, replySelectionComment, richInsert, useSelectionSafe } from '../word-selection.js'

const { useEffect } = React
const beforeOf = (row) => row.deletedText ?? row.replacement?.deleted?.excerpt ?? ''
const afterOf = (row) => row.insertedText ?? row.replacement?.inserted?.excerpt ?? ''
const proposalIdOf = (row) => row.proposalId || row.id

function createSelectionOps(s, { onAskAgent }) {
  if (!s.selectionRunner.current) s.selectionRunner.current = createSelectionToolRunner({ askAgent: onAskAgent, readSnapshot: () => (s.editor.current?.nativeApi ? useSelectionSafe(s.editor.current.nativeApi, s.documentRef.current) : null), notify: (p) => { if (s.alive.current) s.setSelectionTool((st) => ({ ...st, ...p })) } })
  const runSelectionTool = (tool) => s.act(() => s.selectionRunner.current.run(tool))
  const cancelSelectionTool = () => s.selectionRunner.current.cancel()
  const applySelectionRewrite = () => s.act(() => s.selectionRunner.current.applyRewrite(s.selectionTool.result, { readCurrent: () => (s.editor.current?.nativeApi ? useSelectionSafe(s.editor.current.nativeApi, s.documentRef.current) : null), notify: (p) => { if (s.alive.current) s.setSelectionTool((st) => ({ ...st, ...p })) }, entry: s.documentRef.current }).then((a) => { if (a && s.alive.current) s.setNotice('改写已提交 docx_edit：写入独立原生修订，可在修订审阅中接受/拒绝') }))
  const applySelectionComment = (result) => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书')
    const list = await api('markup-list?documentId=' + encodeURIComponent(s.documentRef.current.id))
    const outcome = await replySelectionComment({ comments: list.comments || [], result: result ?? s.selectionTool.result, reply: async ({ thread, text }) => { const w = await api('markup-replies', { documentId: s.documentRef.current.id, baseRevision: s.documentRef.current.revision, replies: [{ thread, text }] }); return { id: w.replies?.[0]?.id ?? thread, status: 'inserted', reason: '', revision: w.revision } } })
    if (outcome.status !== 'inserted') throw new Error(outcome.reason || '落批注未完成')
    if (s.alive.current) s.setNotice('已落批注：回复批注 #' + outcome.id + '（线程 #' + (outcome.thread ?? '?') + '）· 版本 r' + (outcome.revision ?? '?'))
  })
  return { runSelectionTool, cancelSelectionTool, applySelectionRewrite, applySelectionComment }
}

function createCardFeedbackOps(s) {
  const sendCardFeedback = async (row, rating) => {
    const rid = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null
    if (!rid) { if (s.alive.current) s.setRedlineFeedback((st) => ({ ...st, [proposalIdOf(row)]: 'unsaved' })); throw new Error('当前没有关联审查任务（先在 cases 发起审查）；反馈未保存') }
    try { const r = await apiCases('contract-reviews/feedback', { reviewId: rid, proposalId: proposalIdOf(row), rating, note: s.cardNote[proposalIdOf(row)] ?? '' }); if (s.alive.current) s.setRedlineFeedback((st) => ({ ...st, [proposalIdOf(row)]: 'saved' })); return r }
    catch (f) { if (s.alive.current) s.setRedlineFeedback((st) => ({ ...st, [proposalIdOf(row)]: 'unsaved' })); throw f }
  }
  const saveCardNote = async (row) => {
    const rid = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null, note = (s.cardNote[proposalIdOf(row)] ?? '').trim()
    if (!rid || !note) { if (s.alive.current) s.setRedlineFeedback((st) => ({ ...st, [proposalIdOf(row) + ':note']: 'unsaved' })); throw new Error(!rid ? '当前没有关联审查任务；备注未保存' : '备注内容为空，未保存') }
    try { const r = await apiCases('contract-reviews/internal-note', { reviewId: rid, note: '【' + proposalIdOf(row) + '】' + note }); if (s.alive.current) s.setRedlineFeedback((st) => ({ ...st, [proposalIdOf(row) + ':note']: 'saved' })); return r }
    catch (f) { if (s.alive.current) s.setRedlineFeedback((st) => ({ ...st, [proposalIdOf(row) + ':note']: 'unsaved' })); throw f }
  }
  return { sendCardFeedback, saveCardNote }
}

function createRedlineCardOps(s, { onAskAgent, refreshTracked, save }) {
  const editedAfterOf = (row) => s.redlineEdits[proposalIdOf(row)] ?? afterOf(row) ?? ''
  const applyProposalRedline = (row) => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书'); if (typeof onAskAgent !== 'function') throw new Error('当前工作台尚未接入文书对话（docx_edit 通道未接线），未写入')
    const quote = beforeOf(row); if (!quote) throw new Error('该卡没有原文锚（插入类修订请用插入面），未写入')
    const applied = await applyRedline({ quote, replacement: editedAfterOf(row), clauseName: row.author || '条款', expectedRevision: s.documentRef.current.revision, ...(row.contextBefore ? { contextBefore: row.contextBefore } : {}), ...(row.contextAfter ? { contextAfter: row.contextAfter } : {}) }, {
      native: () => s.editor.current?.nativeApi,
      apply: async (edit, rev) => {
        const reply = await onAskAgent(['【红线建议·应用】（用户已显式确认；写入独立 Word 原生修订，可在修订审阅中拒绝恢复）', '文书 ' + s.documentRef.current.id + '@r' + rev, '用 docx_edit 写一条独立修订：author=juscite、expected_revision=' + rev + '，find 必须唯一命中后整段替换：', 'find：' + JSON.stringify(edit.find), 'replace：' + JSON.stringify(edit.replace), edit.context_before ? 'context_before：' + JSON.stringify(edit.context_before) : '', edit.context_after ? 'context_after：' + JSON.stringify(edit.context_after) : ''].filter(Boolean).join('\n'))
        const payload = reply && typeof reply === 'object' ? (reply.payload && typeof reply.payload === 'object' ? reply.payload : reply) : null
        if (!payload || payload.revision === undefined) throw new Error('docx_edit 通道未返回真实版本（未确认写入；请在修订审阅核对）')
        return payload
      },
    })
    await refreshTracked(); if (s.alive.current) s.setNotice('建议已提交 docx_edit（r' + (applied?.revision ?? '?') + '）：写入独立原生修订，仍待决直到真接受/拒绝'); return applied
  })
  const regenProposal = (row) => s.act(async () => {
    if (typeof onAskAgent !== 'function') throw new Error('当前工作台尚未接入文书对话，无法重生成')
    const quote = beforeOf(row); if (!quote) throw new Error('该卡没有原文锚，无法重生成')
    const edited = editedAfterOf(row)
    const reply = await onAskAgent(['【建议重生成】（只产出新建议文本，不写原件；应用仍须用户显式点击）', '文书 ' + (s.documentRef.current?.id ?? '未记录') + '@r' + (s.documentRef.current?.revision ?? '?'), '原文：' + JSON.stringify(quote), edited ? '律师已手改当前建议（重生成请参考其意图，不直接沿用旧建议）：' + JSON.stringify(edited) : '当前无手改建议。', '输出契约：rewrite{before,after,reason}（契约全文见 docx_clause_fix/references/selection-tools.md）'].join('\n'))
    const payload = reply && typeof reply === 'object' ? (reply.payload && typeof reply.payload === 'object' ? reply.payload : reply) : null
    if (!payload || typeof payload.after !== 'string') throw new Error('重生成未返回结构结果（结构结果卡经 Agent 会话面回传后在此显示；本卡草稿未改动）')
    if (s.alive.current) { s.setRedlineEdits((st) => ({ ...st, [proposalIdOf(row)]: payload.after })); s.setNotice('已重生成本卡建议草稿：其他卡的律师编辑不受影响；应用仍须显式点击') }
  })
  const locateProposalText = (row) => s.act(() => {
    if (!s.editor.current?.nativeApi) throw new Error('先打开文书'); const quote = beforeOf(row); if (!quote) throw new Error('该卡没有原文锚，无法定位')
    const q = quote.length > 255 || /[\r\n]/.test(quote) ? headWindow(quote.split(/\r\n|\r|\n/)[0] ?? quote) : quote, located = findRanges(s.editor.current.nativeApi, q)
    if (located.status !== 'found') { if (s.alive.current) s.setNotice('定位失败：' + (located.status === 'ambiguous' ? '原文出现 ' + located.candidates.length + ' 处，未唯一定位（不选首项）' : '原文未找到（可能已被其他修订改动）') + '——只出意见卡，不写入'); return { status: located.status } }
    located.range?.Select?.(); if (s.alive.current) s.setNotice('已定位到原文（' + (located.scope || 'body') + '）'); return { status: 'found' }
  })
  const saveAsClauseCard = (row) => s.act(async () => {
    const body = editedAfterOf(row); if (!body || !body.trim()) throw new Error('卡内建议文本为空，未保存')
    const r = await api('clauses/create', { title: (s.documentRef.current?.title || '条款') + ' · ' + new Date().toISOString().slice(0, 10), body, sourceDocumentId: s.documentRef.current?.id ?? '', sourceRevision: s.documentRef.current?.revision ?? null })
    if (s.alive.current) { s.setClauseSaved(r); s.setNotice('已存条款库：' + r.clauseKey + '（可再显式追加 playbook）') }
    return r
  })
  const appendClauseToPlaybook = (clause) => s.act(async () => {
    if (!clause?.id) throw new Error('先保存条款再追加 playbook')
    const r = await apiCases('contract-reviews/append-playbook', { clauseId: clause.id, clauseKey: clause.clauseKey, edited: clause.body, priority: clause.priority === 'dealBreaker' ? 'dealBreaker' : 'fallback', sourceDocumentId: clause.sourceDocumentId ?? '', sourceRevision: clause.sourceRevision ?? null })
    if (s.alive.current) s.setNotice('已追加 playbook（' + r.appended + ' 条新增' + (r.skipped ? '，' + r.skipped + ' 条重复跳过' : '') + '）：来源与版本已随条目保存'); return r
  })
  const insertRung = (clause) => s.act(async (rung) => {
    if (!s.documentRef.current) throw new Error('先打开文书'); if (!rung?.text) throw new Error('梯级文本为空，未插入')
    const sel = useSelectionSafe(s.editor.current?.nativeApi, s.documentRef.current); if (!sel?.text) throw new Error('先在正文中选中插入锚段（梯级插入锚定当前选区），未插入')
    s.setLadderBusy(true)
    try { const r = await richInsert(s.editor.current?.nativeApi, { name: clause.title || '条款', body: rung.text, anchor: sel.text }, { save }); if (s.alive.current) s.setNotice('梯级已插入为独立原生修订（' + r.inserted + ' 段）：仍待决，可在修订审阅单独拒绝'); return r }
    finally { if (s.alive.current) s.setLadderBusy(false) }
  })
  return { applyProposalRedline, regenProposal, locateProposalText, saveAsClauseCard, appendClauseToPlaybook, ...createCardFeedbackOps(s), insertRung }
}

function createSaveOpenOps(s, { postOpenRefreshes }) {
  async function save() {
    if (!s.editor.current || !s.documentRef.current) return
    if (s.savePromise.current) return s.savePromise.current
    s.savePromise.current = (async () => {
      const entry = s.documentRef.current, seq = s.changeSequence.current, kind = s.editor.current.kind || officeKindOf(entry.title), bytes = await s.editor.current.save()
      if (!zipMagicOk(bytes)) throw new Error('编辑器返回的不是有效 Office 容器（ZIP 头缺失），已拒绝保存，原主档未改')
      const r = await api('docx/save', { documentId: entry.id, expectedRevision: entry.revision, contentBase64: toBase64(bytes), expectedFormat: kind })
      s.documentRef.current = r.document || { ...entry, revision: r.revision }; s.dirtyRef.current = s.changeSequence.current !== seq
      if (s.changeSequence.current === seq) s.salvagedBytes.current = null
      if (s.alive.current) { s.setCurrent(s.documentRef.current); s.setDirty(s.dirtyRef.current); s.setNotice('已保存 ' + kind.toUpperCase() + ' · 版本 ' + s.documentRef.current.revision) }
    })()
    try { return await s.savePromise.current } finally { s.savePromise.current = undefined }
  }
  async function open(id, discard = false, revision, sourceNote = '已打开原 DOCX', clientRequestId) {
    const listRow = s.documents.find((r) => r.id === id)
    if (listRow && listRow.source_mode === 'text_only') { if (s.alive.current) { s.setEditorFailure(null); s.setNotice('该文书为纯文本来源（无 DOCX 原件）：非 Word 模式不加载 Office 编辑器') } return }
    if (s.dirtyRef.current && !discard) await save()
    if (s.documentRef.current?.id && s.documentRef.current.id !== id) invalidateDocxBytesCache(s.documentRef.current.id)
    const seq = ++s.openSequence.current, result = await fetchDocxOpen(id, revision, api, clientRequestId)
    if (!s.alive.current || s.openSequence.current !== seq || (s.caseRef.current && result.document.case_id !== s.caseRef.current)) return
    if (s.editor.current && s.dirtyRef.current && !discard && s.salvagedBytes.current === null) try { s.salvagedBytes.current = { id, bytes: await s.editor.current.save() } } catch {}
    s.editor.current?.destroy(); s.editor.current = null
    if (s.documentRef.current?.id !== id) { s.cursor.current = '0'; s.setProposals([]); s.setHistory([]); s.salvagedBytes.current = null }
    s.setNative([]); s.setExternalRevision(null); s.setIntentBookmarks([])
    s.documentRef.current = result.document; s.setCurrent(result.document); s.setSelected(result.document.id)
    const salvage = s.salvagedBytes.current && s.salvagedBytes.current.id === id ? s.salvagedBytes.current.bytes : null, openKind = result.format || officeKindOf(result.document?.title)
    try {
      const knob = Number(window.__DOCX_READY_TIMEOUT_MS__)
      s.editor.current = await createDocxEditor({ element: s.mount.current, toolbar: s.toolbar.current, bytes: salvage ? new Uint8Array(salvage) : fromBase64(result.contentBase64), filename: result.document.title, assetBase: s.assetBase, fileType: openKind, readyTimeoutMs: Number.isFinite(knob) && knob > 0 ? knob : 60000, onChange: s.changed, onChanges: (v) => { if (s.alive.current) s.setNative([...v.items]) }, onError: (f) => { if (s.alive.current) s.setError(f.message) } })
    } catch (f) { if (s.alive.current) s.setEditorFailure({ code: f.code || 'document_open_failed', detail: f.detail || f.message, documentId: id }); return }
    s.setEditorFailure(null); s.dirtyRef.current = false; s.setDirty(false); s.setMode('editing')
    if (salvage) { s.salvagedBytes.current = null; s.changed(); sourceNote += '（已带回重开前未保存草稿，保存后落库）' }
    s.setNotice(openKind === 'docx' ? sourceNote : '已按 ' + OFFICE_LABELS[openKind] + '（' + officeFileTypeOf(openKind) + '）打开 · 保存前校验容器与 revision')
    postOpenRefreshes(id)
  }
  async function saveAsCopy() {
    if (!s.editor.current || !s.documentRef.current) return
    const kind = s.editor.current.kind || officeKindOf(s.documentRef.current.title), bytes = await s.editor.current.save()
    if (!zipMagicOk(bytes)) throw new Error('编辑器返回的不是有效 Office 容器（ZIP 头缺失），未另存')
    const r = await api('docx/import', { filename: (s.documentRef.current.title || '文书').replace(/\.(docx|xlsx|pptx)$/i, '') + '（本地副本）.' + kind, contentBase64: toBase64(bytes) })
    await s.refresh(); await open(r.document.id, true); if (s.alive.current) s.setNotice('已另存为本地副本 · 版本 ' + r.document.revision)
  }
  return { save, open, saveAsCopy }
}

function createReceiveDecideOps(s, { save, open }) {
  async function receive() {
    if (!s.editor.current || !s.documentRef.current || s.operation.current || s.savePromise.current) return
    s.operation.current = true
    try {
      const r = await api('docx/changes?documentId=' + encodeURIComponent(s.documentRef.current.id) + '&after=' + encodeURIComponent(s.cursor.current))
      const incoming = Math.max(s.documentRef.current.revision, r.revision || 0, ...(r.items || []).map((x) => Number(x.revision) || 0))
      if (incoming > s.documentRef.current.revision) {
        if (s.dirtyRef.current) { s.setExternalRevision(incoming); s.setError('Agent 已保存更新版本。本地还有未保存编辑，可「另存为副本」保留本地内容，或载入最新版本。') }
        else await open(s.documentRef.current.id)
        s.refreshRenditions().catch(() => {})
      }
      for (const row of r.items || []) { if (!s.alive.current) return; s.setProposals((rows) => [...rows.filter((o) => o.id !== row.id), row]) }
      if (r.cursor !== undefined) s.cursor.current = r.cursor
      s.refreshServiceProposals().catch(() => {})
    } finally { s.operation.current = false }
  }
  async function decide(row, decision) {
    s.operation.current = true
    try {
      for (const id of row.nativeIds || [row.id]) await s.editor.current.decide(id, decision)
      s.changed(); await save()
      const srcIds = [row.id, row.sourceIds?.wordIdInsert, row.sourceIds?.wordIdDelete, ...(row.sourceIds?.wordIdOther || [])]
      const cands = s.proposals.filter((it) => it.id === row.proposalId || (it.changeIds || it.change_ids || []).some((id) => srcIds.includes(String(id))))
      const proposal = cands.length === 1 ? cands[0] : undefined
      if (proposal) {
        await api('docx/changes/ack', { documentId: s.documentRef.current.id, id: proposal.id, status: decision === 'accept' ? 'accepted' : 'rejected', revision: s.documentRef.current.revision, changeIds: proposal.changeIds || proposal.change_ids })
        s.setProposals((rows) => rows.map((it) => (it.id === proposal.id ? { ...it, status: decision === 'accept' ? 'accepted' : 'rejected' } : it)))
      }
      s.setHistory((rows) => [...rows, { ...row, decision }])
    } finally { s.operation.current = false }
  }
  const refreshExternalEditSessions = async () => { if (!s.documentRef.current) return; const r = await api('external-edit/status?documentId=' + encodeURIComponent(s.documentRef.current.id)); if (s.alive.current) s.setExtSessions(r.sessions || []) }
  const recoverExternalSession = (row) => s.act(async () => { await api('external-edit/recover', { id: row.id }); await refreshExternalEditSessions(); await open(s.documentRef.current.id, true); if (s.alive.current) s.setNotice('已恢复会话：只载入已保存内容；副本中尚未回库的修改仍由观察器继续接管') })
  const discardExternalSession = (row) => s.act(async () => { await api('external-edit/finish', { id: row.id, discard: true }); await refreshExternalEditSessions(); if (s.alive.current) s.setNotice('已丢弃外部编辑副本（文档版本不受影响）') })
  const downloadOriginal = (docId) => s.act(async () => { const r = await fetchDocxOpen(docId), url = URL.createObjectURL(new Blob([fromBase64(r.contentBase64)], { type: MIME })), a = document.createElement('a'); a.href = url; a.download = r.filename || (s.documentRef.current?.title || '文书') + '.docx'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); if (s.alive.current) s.setNotice('已下载现原件 ' + (r.filename || docId)) })
  const retryEditorMount = () => s.act(async () => { if (!s.editorFailure?.documentId) throw new Error('没有可重试的文书'); await open(s.editorFailure.documentId, false) })
  return { receive, decide, refreshExternalEditSessions, recoverExternalSession, discardExternalSession, downloadOriginal, retryEditorMount }
}

function createLocateAndIntentOps(s, { onAskAgent, refreshTracked }) {
  const freezeSelectionAndAttach = () => s.act(async () => {
    if (!s.editor.current || !s.documentRef.current) throw new Error('先打开文书并载入编辑器（编辑器不可用时仅只读，不假称可引用选区）')
    const snap = s.editor.current.freezeSelection?.(s.documentRef.current); if (!snap) throw new Error('当前编辑器不支持冻结选区')
    const attachment = buildChatAttachment(snap, '请基于冻结选区回答'); s.setFrozenSelection({ ...snap, attachment })
    if (typeof onAskAgent === 'function') await onAskAgent(attachment)
    if (s.alive.current) s.setNotice('已冻结选区并作为聊天附件发送（locator 绑定 r' + (snap.revision ?? '?') + '）')
  })
  const locateFrozenSelection = () => s.act(async () => {
    if (!s.frozenSelection) throw new Error('没有冻结选区')
    const conflict = verifyFrozenLocator(s.frozenSelection, s.documentRef.current, s.editor.current?.freezeSelection?.(s.documentRef.current))
    if (conflict) throw new Error('回跳定位冲突：' + conflict + '（未跳转，不假称定位正确）')
    const loc = s.frozenSelection.locator
    if (loc.type === 'docx' && typeof s.editor.current?.nativeApi === 'function') { const l = findRanges(s.editor.current.nativeApi, s.frozenSelection.text || ''); if (!l || l.status !== 'found' || typeof l.range?.Select !== 'function') throw new Error('Word 选区已无法唯一回跳'); l.range.Select() }
    else if (loc.type === 'xlsx' && typeof s.editor.current?.nativeApi === 'function') { const nat = s.editor.current.nativeApi(); if (typeof nat.asc_selectRange === 'function' && loc.range) nat.asc_selectRange(loc.range) }
    if (s.alive.current) s.setNotice('已定位到冻结选区（' + (loc.type === 'xlsx' ? (loc.sheet + '!' + loc.range) : loc.type === 'pptx' ? ('第' + loc.slide + '页 ' + (loc.object || loc.text || '')) : 'Word 选区') + '）')
  })
  const executeIntentChip = (chip) => s.act(async () => {
    const entry = s.documentRef.current; if (!entry) throw new Error('先打开文书')
    if (chip.action === 'ask') { if (s.alive.current) s.setNotice('模糊提问保持 ask：请直接在输入框发送，不会自动执行任何动作。'); return }
    if (chip.action === 'accept') { const ids = ((await api('docx/tracked-changes?documentId=' + encodeURIComponent(entry.id))).items || []).map((it) => String(it.id)); if (!ids.length) throw new Error('当前没有待决修订可接受'); const r = await api('docx/decide', { document_id: entry.id, expected_revision: entry.revision, action: 'accept', change_ids: ids }); await refreshTracked(); if (s.alive.current) s.setNotice('已按明确批次接受修订（' + ids.length + ' 项）· r' + r.revision); return }
    if (chip.action === 'cleanCopy') { const r = await api('review/revisions', { text: String(entry.content || ''), edits: [], author: 'Juscite 清洁副本' }), url = URL.createObjectURL(new Blob([fromBase64(r.base64 || '')], { type: MIME })), a = document.createElement('a'); a.href = url; a.download = r.filename || '清洁副本.docx'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); if (s.alive.current) s.setNotice('已导出清洁副本（未改动原件）：' + (r.filename || '清洁副本.docx')); return }
    if (typeof onAskAgent !== 'function') throw new Error('当前工作台尚未接入文书对话')
    await onAskAgent(intentChipRequest(chip, { documentId: entry.id, revision: entry.revision, text: s.agentRequest }))
    if (chip.action === 'edit') { await refreshTracked().catch(() => {}); if (s.alive.current) s.setNotice('已把修改意图提交 docx_edit（需在修订审阅核对/拒绝）') }
    else if (s.alive.current) s.setNotice(chip.action === 'navigate' ? '已提交定位（docx_read，只读）' : '已提交批注意图（markup 回复，不改正文）')
  })
  const locateSection = (sec) => s.act(async () => {
    if (!s.editor.current?.nativeApi) throw new Error('先打开文书'); const q = String(sec.quote || sec.title || '').trim(); if (!q) throw new Error('该分段没有可定位的原文')
    const l = findRanges(s.editor.current.nativeApi, q); if (l.status !== 'found') throw new Error(l.status === 'ambiguous' ? '原文出现 ' + l.candidates.length + ' 处，未唯一定位（不选首项）' : '原文未找到')
    l.range?.Select?.(); if (s.alive.current) s.setNotice('已定位分段 #' + (sec.seq + 1) + ' · ' + sec.title + '（r' + sec.baseRevision + '）')
  })
  const p04w12LocateText = (quote) => {
    if (!s.editor.current?.nativeApi) return { status: 'limit', reason: '编辑器未就绪（先打开文书）' }
    const q = String(quote ?? '').trim(); if (!q) return { status: 'not_found', reason: '该发现没有可定位原文' }
    const l = findRanges(s.editor.current.nativeApi, q)
    if (l.status === 'found') { l.range?.Select?.(); return { status: 'found' } }
    return l.status === 'ambiguous' ? { status: 'ambiguous', reason: '原文出现 ' + l.candidates.length + ' 处，未唯一定位（不选首项）' } : { status: 'not_found', reason: '原文未找到' }
  }
  return { freezeSelectionAndAttach, locateFrozenSelection, executeIntentChip, locateSection, p04w12LocateText }
}

function useCaseAndIntentEffects(s, { save, open, pendingIntent, ackApplicationIntent, runApplicationIntent, onNavigateApplication }) {
  useEffect(() => {
    s.setSelected(''); s.setDocuments([]); s.setBatchIds([]); s.setBatchResult(null); s.setComparisonPage(null); s.setCopyResponse(null); s.zipRequest.current = null
    if (s.caseId && s.documentRef.current?.case_id !== s.caseId) {
      const seq = ++s.openSequence.current
      ;(async () => {
        if (s.dirtyRef.current) await save()
        if (s.caseRef.current !== s.caseId || s.openSequence.current !== seq || s.dirtyRef.current) return
        s.editor.current?.destroy(); s.editor.current = null; s.documentRef.current = null
        s.setCurrent(null); s.setEditorFailure(null); s.setProposals([]); s.setHistory([]); s.setNative([])
      })().catch((e) => { if (s.alive.current) s.setError('上一案件的草稿仍保留。' + e.message) })
    }
    s.refresh().catch((e) => { if (s.alive.current) s.setError(e.message) })
  }, [s.caseId])
  useEffect(() => {
    if (!pendingIntent) return
    runApplicationIntent?.(pendingIntent, () => {
      const { id, kind, payload } = pendingIntent
      void s.act(async () => {
        try {
          if (kind === 'assistantAsk') { if (typeof payload.question !== 'string' || !payload.question.trim()) throw new Error('缺少待确认的研究问题'); if (!onNavigateApplication?.('juscite-legal-research', { caseId: s.caseId }, { id: crypto.randomUUID(), kind, payload })) throw new Error('法规深研入口不可用'); return }
          if (!['reviewContract', 'reviewPreset', 'focusClause', 'draft'].includes(kind)) throw new Error('文书页不支持此动作')
          if (typeof payload.docId !== 'string' || !payload.docId) throw new Error('未提供文书编号。可在当前文书页新建草稿。')
          if (payload.revision !== undefined && (!Number.isSafeInteger(payload.revision) || payload.revision < 1)) throw new Error('文书版本无效')
          const same = s.editor.current && s.documentRef.current?.id === payload.docId && s.documentRef.current.revision === payload.revision
          if (!same) await open(payload.docId, false, payload.revision, undefined, id)
          else if (kind === 'draft') s.setNotice('已定位当前版本，保留未保存的编辑。')
          if (s.documentRef.current?.id !== payload.docId || (payload.revision !== undefined && s.documentRef.current?.revision !== payload.revision)) throw new Error('无法打开所选文书版本。可在当前文书页新建草稿。')
          if (kind === 'draft' && payload.quote) {
            if (typeof payload.quote !== 'string' || !payload.revision || !payload.quote.trim()) throw new Error('引用版本无效')
            const l = findRanges(s.editor.current.nativeApi, payload.quote)
            if (l.status !== 'found' || typeof l.range?.Select !== 'function' || safeRangeText(l.range) !== payload.quote) throw new Error('原文缺失、匹配不唯一或内容已改变')
            l.range.Select(); s.setNotice('已定位本版文书选区')
          }
          if (kind === 'focusClause') {
            if (typeof payload.clauseId !== 'string' || !payload.clauseId) throw new Error('缺少条款定位编号')
            const nat = s.editor.current?.nativeApi, bm = typeof payload.bookmark === 'string' ? payload.bookmark : bookmarkNameFor(payload.clauseId)
            if (!nat || goToBookmark(nat, bm).status !== 'jumped') throw new Error('本版原件未找到所选条款')
          }
          if (kind === 'reviewContract' || kind === 'reviewPreset') { s.reviewIntentTarget.current?.scrollIntoView?.({ block: 'nearest' }); s.setNotice('已打开待审查文书。请核对参数后提交审查。') }
        } finally { ackApplicationIntent?.(id) }
      })
    })
  }, [pendingIntent])
}

function usePollingAndAutosaveEffects(s, { save, receive, refreshStructural, cancelCompare, selectionResult }) {
  useEffect(() => {
    let cancelled = false
    if (!s.current) { s.setContractReviewStale(null); return }
    const lastId = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null
    if (!lastId) { s.setContractReviewStale(null); return }
    apiCases('nonlit/reviews/item?id=' + encodeURIComponent(lastId)).then((v) => {
      const inputs = (() => { try { return JSON.parse(v.review?.inputs_json || '[]') } catch { return [] } })()
      const hit = Array.isArray(inputs) ? inputs.find((it) => it && it.documentId === s.current.id) : null, curRev = s.documentRef.current?.revision
      if (!cancelled) s.setContractReviewStale(hit && hit.revision != null && Number(hit.revision) !== Number(curRev) ? '该审查基于旧版本 revision ' + hit.revision + '（当前 r' + curRev + '），意见可能不再对应现文。' : null)
    }).catch(() => { if (!cancelled) s.setContractReviewStale(null) })
    return () => { cancelled = true }
  }, [s.current?.id, s.current?.revision])
  useEffect(() => { if (selectionResult) s.setSelectionTool((st) => ({ ...st, busy: false, result: selectionResult })) }, [selectionResult])
  useEffect(() => {
    const poll = setInterval(() => {
      const nat = s.editor.current?.nativeApi; if (!nat) { s.setSelectionLive(null); return }
      const next = useSelectionSafe(nat, s.documentRef.current)
      s.setSelectionLive((p) => (p && next && p.documentId === next.documentId && p.revision === next.revision && p.text === next.text && p.anchor === next.anchor ? p : next))
    }, 500)
    poll.unref?.(); return () => clearInterval(poll)
  }, [])
  useEffect(() => {
    s.alive.current = true
    s.refreshStaged().catch((f) => { if (s.alive.current) s.setError(f.message) })
    s.refreshTemplates().catch((f) => { if (s.alive.current) s.setError(f.message) })
    s.refreshOffice().catch(() => { if (s.alive.current) s.setOffice({ candidates: [], counts: { available: 0, available_unverified: 0, incompatible: 0 }, reason: 'LibreOffice 检测不可用', download_url: 'https://www.libreoffice.org/' }) })
    const poll = setInterval(() => { receive().catch((f) => { if (s.alive.current) s.setError(f.message) }) }, 500)
    const stagePoll = setInterval(() => { s.refreshStaged().catch(() => {}) }, 2000)
    const structuralPoll = setInterval(() => { refreshStructural().catch(() => {}) }, 2000)
    const ocrPoll = setInterval(() => { for (const id of [...s.runningOcr.current]) api('ocr/status?id=' + encodeURIComponent(id)).then((r) => { if (!s.alive.current) return; if (r.job && r.job.status !== 'running') s.runningOcr.current.delete(id); s.setOcrJobs((rows) => rows.map((x) => (x.id === id ? { ...x, status: r.job?.status ?? 'unknown' } : x))) }).catch(() => { s.runningOcr.current.delete(id) }) }, 2000)
    const autosave = setInterval(() => { if (s.dirtyRef.current && !s.operation.current) save().catch((f) => { if (s.alive.current) s.setError(f.message) }) }, 30000)
    s.idleSave.current = scheduleIdleSave({ isDirty: () => s.dirtyRef.current, isBusy: () => s.operation.current || Boolean(s.savePromise.current), save: () => save(), onError: (f) => { if (s.alive.current) s.setError(f.message) } })
    const blur = () => { if (s.dirtyRef.current && !s.operation.current) save().catch((f) => { if (s.alive.current) s.setError(f.message) }) }
    const beforeUnload = (e) => { if (s.dirtyRef.current) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('blur', blur); window.addEventListener('beforeunload', beforeUnload)
    return () => { s.alive.current = false; clearInterval(poll); clearInterval(stagePoll); clearInterval(structuralPoll); clearInterval(ocrPoll); clearInterval(autosave); s.idleSave.current?.cancel(); if (s.salvageTimer.current) { clearTimeout(s.salvageTimer.current); s.salvageTimer.current = null } s.salvagedBytes.current = null; window.removeEventListener('blur', blur); window.removeEventListener('beforeunload', beforeUnload); cancelCompare(); invalidateDocxBytesCache(s.documentRef.current?.id); s.editor.current?.destroy() }
  }, [])
}

export function useDocsLifecycleEffects(s, deps) {
  useCaseAndIntentEffects(s, deps)
  usePollingAndAutosaveEffects(s, deps)
}

export function useDocsEditorOps(s, deps) {
  const io = createSaveOpenOps(s, deps)
  return { ...io, ...createReceiveDecideOps(s, io), ...createLocateAndIntentOps(s, deps), ...createSelectionOps(s, deps), ...createRedlineCardOps(s, { ...deps, save: io.save }) }
}
