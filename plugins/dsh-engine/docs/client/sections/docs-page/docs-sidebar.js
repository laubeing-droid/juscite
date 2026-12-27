import React from 'react'
import { api, h } from '../client-core.js'
import { ApprovalReviewPage } from '../../approval-review.js'
import { EditCardsSection, EditCardsSectionContext } from '../../edit-cards-section.tsx'
import { DocumentHistory } from '../doc-panels.js'
import { DocAiPanel, intentChips } from '../doc-ai-panel.js'
import { MatrixPage } from '../matrix-page.js'
import { MatrixReviewPage } from '../matrix-review-page.js'
import { ExtractsPage } from '../extracts-page.js'
import { AdversarialPanel, ProofreadPanel, QualityReviewPanel } from '../quality-panels.js'
import { CitationPanel, renderChangeRequestPanel, renderNegotiationPanel, renderReviewSnapshotPanel } from '../case-notes-citations.js'
import { importHtmlToSession, renderBulkScopePanel, renderClauseHistoryPanel, renderComparePanel, renderExchangesPanel, renderMarkupPanel, renderPatchPreview, renderProposalsPanel, renderReferenceFormatPanel, renderRegistryPanel, renderReviewsPanel, renderStructuralPanel, renderTrackedPanel, renderTurnGroups } from '../review-panels.js'
import { renderDeliverySetPanel, renderInsightPanel, renderMemoView, renderStanceConfirmPanel, renderVerifyReportView } from '../litigation-review-panels.js'
import { selectionTools } from '../word-selection.js'

const beforeOf = (row) => row.deletedText ?? row.replacement?.deleted?.excerpt ?? ''
const afterOf = (row) => row.insertedText ?? row.replacement?.inserted?.excerpt ?? ''
const verdictLabels = { accept: '建议接受', review: '待审', reject: '建议拒绝' }
const verdictStyles = { accept: '#1a7f37', review: '#8a6d3b', reject: 'var(--ds-danger)' }

function AgentPromptForm({ s, ed, onAskAgent }) {
  const onSubmit = (event) => {
    event.preventDefault()
    s.act(async () => {
      const drafting = event.nativeEvent.submitter?.value === 'draft', scope = s.draftScope.current
      if (s.dirtyRef.current) await ed.save()
      if (scope !== s.draftScope.current) throw new Error('当前文书已切换，请重新提交')
      const entry = s.documentRef.current
      if (drafting) {
        const task = await api('documents/drafting', { documentId: entry.id, revision: entry.revision, instructions: s.agentRequest.trim(), model: s.draftModel.trim(), confirmed: true })
        if (scope !== s.draftScope.current || s.documentRef.current?.id !== entry.id || s.documentRef.current.revision !== entry.revision || s.dirtyRef.current) throw new Error('文书已变化，请重新起草')
        s.setGeneratedDraft({ ...task, id: entry.id, revision: entry.revision }); return
      }
      if (!onAskAgent) throw new Error('当前工作台尚未接入文书对话')
      try { await api('docx/open?documentId=' + encodeURIComponent(entry.id) + '&revision=' + encodeURIComponent(entry.revision)) }
      catch { if (s.alive.current) s.setError('所选版本不可读（r' + entry.revision + '）：已停止发送，不退回旧件。'); return }
      const readable = await api('documents/context/readable?id=' + encodeURIComponent(entry.id)).catch(() => ({ contexts: [] }))
      const contextDocuments = (readable.contexts || []).map((r) => ({ document_id: r.contextDocumentId, title: r.filename }))
      const selectionRef = s.selectionLive?.text ? { anchor: s.selectionLive.anchor || null, length: Array.from(String(s.selectionLive.text)).length } : null
      const payload = { documentId: entry.id, revision: entry.revision, scope: 'selected_ref', context_documents: contextDocuments, ...(selectionRef ? { selection: selectionRef } : {}) }
      await onAskAgent('处理当前文书：' + JSON.stringify(payload) + '\n先用docx_read读取所选版本原件（所选版本不可读时显式报缺口，不退回旧版）；按需读取已挂上下文；如本条要求修改，用docx_edit写入原生Word修订到同一 docs 文书，保留其余内容和格式。\n用户要求：' + s.agentRequest.trim())
      s.setAgentRequest('')
    })
  }
  return h('form', { onSubmit },
    h('label', null, '告诉 Agent 要做什么', h('textarea', { value: s.agentRequest, required: true, rows: 3, style: { width: '100%', font: 'inherit' }, onChange: (e) => { s.setAgentRequest(e.target.value); s.setIntentDismissed(false); s.setIntentPending(null) }, placeholder: '例如：核对金额和交付日期，提出逐项修改建议' })),
    s.agentRequest.trim() && !s.intentDismissed && h('div', { 'data-intent-chips': true, className: 'jd-actions', 'aria-label': '意图建议' },
      intentChips(s.agentRequest).map((chip, i) => h('button', { key: i, type: 'button', 'data-intent-action': chip.action, 'data-intent-tool': chip.tool, disabled: s.busy || !s.current, onClick: () => { s.setIntentPending(chip.requiresConfirm ? chip : null); if (!chip.requiresConfirm || chip.action === 'ask') ed.executeIntentChip(chip) } }, chip.label + (chip.requiresConfirm ? ' · 需确认' : ''))),
      h('button', { type: 'button', 'data-intent-dismiss': true, onClick: () => { s.setIntentDismissed(true); s.setIntentPending(null) } }, '关闭建议')),
    s.intentPending && h('div', { 'data-intent-confirm': s.intentPending.action, className: 'jd-actions' },
      h('span', { className: 'jd-muted' }, '确认执行「' + s.intentPending.label + '」？未确认不修改原稿。'),
      h('button', { type: 'button', disabled: s.busy || !s.current, 'data-intent-confirm-yes': s.intentPending.action, onClick: () => { const p = s.intentPending; s.setIntentPending(null); ed.executeIntentChip(p) } }, '确认'),
      h('button', { type: 'button', 'data-intent-confirm-no': true, onClick: () => s.setIntentPending(null) }, '取消')),
    h('button', { type: 'submit', disabled: s.busy || !s.current || !s.agentRequest.trim() }, '让 Agent 协助这份文书'),
    h('label', null, '本次起草模型', h('input', { value: s.draftModel, placeholder: 'AI 设置中的模型 ID', onChange: (e) => s.setDraftModel(e.target.value) })),
    h('p', { className: 'jd-muted' }, '点击起草会将当前文书、要求及格式约定发送给所选模型。本案约定优先，其次为个人约定。没有可用偏好时沿用文书格式。'),
    h('button', { type: 'submit', value: 'draft', disabled: s.busy || !s.current || !s.agentRequest.trim() || !s.draftModel.trim() }, '按偏好起草'))
}

function renderReviewChangeCard({ row, resolved, s, ed, rev, button, isFirstVisible }) {
  const key = row.proposalId || row.id
  const stateLabel = !resolved ? '待审阅' : row.proposalId !== undefined ? (row.decision === 'accept' ? '已接受（原生）' : '已拒绝（原生）') : (row.decision === 'accept' ? '已应用待审阅' : '已拒绝')
  const proposal = s.proposals.find((it) => it.id === row.proposalId)
  const mark = ((proposal && (proposal.changeIds || proposal.change_ids)) || []).map((id) => s.triageMarks.get(String(id))).find(Boolean)
  const triageBadge = mark ? h('button', { type: 'button', 'data-triage-verdict': mark.verdict, title: mark.reason || 'cases 分诊结论', onClick: rev.openTriageReview, style: { border: '1px solid ' + (verdictStyles[mark.verdict] || 'var(--ds-border)'), color: verdictStyles[mark.verdict] || 'inherit', borderRadius: 4, padding: '0 6px', fontSize: 12, marginLeft: 8, cursor: 'pointer' } }, 'AI:' + (verdictLabels[mark.verdict] || mark.verdict)) : null
  const marks = []
  if (s.redlineFeedback[key] === 'saved') marks.push(h('span', { key: 'fb', 'data-feedback-saved': '1' }, '· 反馈已保存'))
  if (s.redlineFeedback[key] === 'unsaved') marks.push(h('span', { key: 'fb', 'data-feedback-unsaved': '1', style: { color: 'var(--ds-danger)' } }, '· 反馈未保存'))
  if (s.redlineFeedback[key + ':note'] === 'saved') marks.push(h('span', { key: 'nt', 'data-note-saved': '1' }, '· 备注已保存'))
  if (s.redlineFeedback[key + ':note'] === 'unsaved') marks.push(h('span', { key: 'nt', 'data-note-unsaved': '1', style: { color: 'var(--ds-danger)' } }, '· 备注未保存'))
  const loc = [row.paragraphIndex != null && row.paragraphIndex >= 0 ? '第 ' + (row.paragraphIndex + 1) + ' 段' : '', (row.baseRevision ?? s.current?.revision) != null ? '基于版本 ' + (row.baseRevision ?? s.current?.revision) : ''].filter(Boolean).join(' · ')
  const editVal = s.redlineEdits[key] ?? afterOf(row) ?? ''
  return h('article', { className: 'jd-change', key: row.id, 'data-change-id': row.id, 'data-author': row.author || '未记作者', 'data-paragraph-index': row.paragraphIndex ?? '', 'data-base-revision': row.baseRevision ?? s.current?.revision ?? '', 'data-card-state': stateLabel },
    h('div', { className: 'jd-change-meta' }, h('strong', null, row.author || '原文修订'), h('span', null, stateLabel), triageBadge, ...marks),
    loc && h('div', { className: 'jd-change-loc' }, loc),
    (row.author || row.type || row.date) && h('div', { className: 'jd-change-detail' }, '作者 ' + (row.author || '未记录') + ' · ' + ({ ins: '插入', del: '删除', insertion: '插入', deletion: '删除', formatting: '格式' }[row.type] || (row.type || '类型未记录')) + ' · 日期 ' + (row.date || '未记录')),
    h('div', { className: 'jd-before' }, h('small', null, '修改前'), h('p', null, beforeOf(row) || (row.type === 'insert' ? '（插入）' : '（格式或结构修订）'))),
    h('div', { className: 'jd-after' }, h('small', null, '修改后（可编辑建议）'),
      resolved ? h('p', null, afterOf(row) || (row.type === 'delete' ? '（删除）' : row.excerpt || '（格式或结构修订）'))
        : h('textarea', { 'data-proposal-edit': key, value: editVal, rows: Math.min(6, Math.max(2, Math.ceil((editVal.length || 1) / 40))), onChange: (e) => s.setRedlineEdits((st) => ({ ...st, [key]: e.target.value })), style: { width: '100%', font: 'inherit', padding: 6 } })),
    !resolved && h('div', { className: 'jd-cr-row' },
      h('input', { type: 'text', 'data-card-note': key, placeholder: '内部备注（不进外发件）', value: s.cardNote[key] ?? '', onChange: (e) => s.setCardNote((st) => ({ ...st, [key]: e.target.value })), style: { flex: 1 } }),
      h('button', { type: 'button', disabled: s.busy, 'data-card-note-save': '1', onClick: () => s.act(() => ed.saveCardNote(row)) }, '存备注'),
      h('button', { type: 'button', disabled: s.busy, 'data-card-feedback-like': '1', title: '质量反馈（不改变修订状态）', onClick: () => s.act(() => ed.sendCardFeedback(row, 'like')) }, '👍'),
      h('button', { type: 'button', disabled: s.busy, 'data-card-feedback-dislike': '1', title: '质量反馈（不改变修订状态；不自动拒绝）', onClick: () => s.act(() => ed.sendCardFeedback(row, 'dislike')) }, '👎')),
    !resolved && h('div', { className: 'jd-actions' },
      button('定位', () => s.act(() => (beforeOf(row) ? ed.locateProposalText(row) : s.editor.current.locate(row.nativeIds?.at(-1) || row.id)))),
      button('改后应用（写独立修订）', () => ed.applyProposalRedline(row), { 'data-card-apply-redline': '1' }),
      button('重生成建议', () => ed.regenProposal(row), { 'data-card-regen': '1' }),
      button('存为条款', () => ed.saveAsClauseCard(row), { 'data-card-save-clause': '1' }),
      button('接受', () => s.act(() => ed.decide(row, 'accept'))), button('拒绝', () => s.act(() => ed.decide(row, 'reject')))),
    !resolved && s.clauseSaved && isFirstVisible && h('div', { className: 'jd-cr-row', 'data-clause-saved': s.clauseSaved.clauseKey || '1' },
      h('span', { className: 'jd-muted' }, '已存条款 ' + (s.clauseSaved.clauseKey || '') + '（r' + (s.clauseSaved.sourceRevision ?? '?') + '）'),
      h('button', { type: 'button', disabled: s.busy, 'data-clause-append-playbook': '1', onClick: () => ed.appendClauseToPlaybook(s.clauseSaved) }, '追加 playbook')))
}

function DocsSidebarMidPanels({ s, ed, rev, onAskAgent }) {
  return h(React.Fragment, null,
    renderReviewsPanel({ busy: s.busy, hasCurrent: !!s.current, reviewInput: s.reviewInput, onReviewInput: s.setReviewInput, onPrecheck: rev.precheckReview, onSubmit: rev.submitReviewInputs, onUndo: rev.undoReview, contractStale: s.contractReviewStale }),
    renderStanceConfirmPanel({ busy: s.busy, hasCurrent: !!s.current, current: s.current, stance: s.current ? s.stanceByDoc[s.current.id] : null, onStanceChange: rev.onStanceChange, onStanceConfirm: rev.onStanceConfirm }),
    renderDeliverySetPanel({ busy: s.busy, hasCurrent: !!s.current, current: s.current, delivery: s.deliverySet, selectedCount: s.tracked.filter((r) => s.bulk.checked[r.id]).length, onExport: rev.exportDeliverySet, onRedux: rev.runRedlineReduction, redux: s.reduxTable }),
    renderMemoView({ busy: s.busy, hasCurrent: !!s.current, current: s.current, memo: s.memoView, onJump: rev.jumpToMemoAnchor }),
    renderVerifyReportView({ busy: s.busy, hasCurrent: !!s.current, report: s.verifyReport, onRun: rev.runVerifyGates }),
    renderInsightPanel({ busy: s.busy, hasCurrent: !!s.current, insights: s.insightState, onGenerate: rev.generateInsights, onConfirmTask: rev.confirmInsightTask }),
    s.showProofread && s.current && h(ProofreadPanel, { key: 'p04w12-proofread', current: s.current, onAskAgent, busy: s.busy, act: s.act, locateText: ed.p04w12LocateText }),
    s.showQualityReview && s.current && h(QualityReviewPanel, { key: 'p04w12-quality', current: s.current, busy: s.busy, act: s.act }),
    s.showAdversarial && s.current && h(AdversarialPanel, { key: 'p04w12-adversarial', current: s.current, onAskAgent, editor: s.editor, busy: s.busy, act: s.act, api }),
    renderReviewSnapshotPanel({ busy: s.busy, hasCurrent: !!s.current, snap: s.snap, onWrite: rev.writeReviewSnapshot, onRead: rev.readReviewSnapshotState }),
    renderChangeRequestPanel({ busy: s.busy, hasCurrent: !!s.current, form: s.crForm, onForm: s.setCrForm, pending: s.crPending, onCreate: rev.createChangeRequest, onDecide: rev.decideChangeRequest, onRefresh: rev.refreshChangeRequests }),
    renderNegotiationPanel({ busy: s.busy, hasCurrent: !!s.current, form: s.negForm, onForm: s.setNegForm, rows: s.negRows, contracts: s.negContracts, candidate: s.negCandidate, onLoadContracts: rev.loadNegContracts, onRound: rev.recordNegRound, onRefresh: rev.refreshNegRows, onProject: rev.projectNegotiation, onReadCandidate: rev.readNegCandidate }),
    renderTurnGroups({ busy: s.busy, proposals: s.proposals, onDownload: rev.downloadTurnFinal }),
    renderExchangesPanel({ busy: s.busy, hasCurrent: !!s.current, exchanges: s.exchanges, form: s.exchangeForm, onForm: s.setExchangeForm, input: s.exchangeInput, onPrepare: rev.prepareExchange, onSent: rev.registerExchangeSent, onInspect: rev.inspectReturn, onReceipt: rev.registerReturn, onAdopt: rev.adoptReturn, onRelink: rev.relinkReturn, onRefresh: rev.refreshExchanges }),
    renderClauseHistoryPanel({ busy: s.busy, hasCurrent: !!s.current, query: s.historyQuery, onQuery: s.setHistoryQuery, onSearch: rev.queryClauseHistory, onOpenSource: rev.openHistorySource }),
    renderMarkupPanel({ busy: s.busy, hasCurrent: !!s.current, items: s.markupItems, decisions: s.markupDecide, onDecision: rev.setMarkupDecision, onRefresh: rev.refreshMarkup, onDecide: rev.decideMarkup }),
    renderRegistryPanel({ busy: s.busy, hasCurrent: !!s.current, registry: s.registry, onForm: (v) => s.setRegistry((st) => ({ ...st, form: v })), onRefresh: rev.refreshRegistry, onRegister: rev.registerProposals, onApply: rev.applyProposals }))
}

export function DocsSidebar({ s, ed, io, rev, button, onAskAgent, changePreview, onPatchDecision, onNavigateApplication, reviewRows, resolvedRows }) {
  const visibleReviewRows = s.authorFilter === '' ? reviewRows : reviewRows.filter((r) => (r.author || '未记作者') === s.authorFilter)
  const pasteHtml = () => s.act(async () => {
    const src = prompt('粘贴要导入的 HTML（本地白名单净化，不发网络请求）') || ''; if (!src.trim()) throw new Error('缺少 HTML 内容')
    const res = await importHtmlToSession({ html: src, documentId: s.documentRef.current?.id, revision: s.documentRef.current?.revision }); if (s.alive.current) s.setHtmlPreview(res)
  })
  const decideServiceProposal = (row, action) => s.act(async () => {
    const r = await api('proposals/decide', { documentId: s.documentRef.current.id, id: row.id, action, revision: s.documentRef.current.revision })
    await s.refreshServiceProposals()
    if (s.alive.current) s.setNotice(action === 'accept' ? '已接受提案 · ' + r.proposal.id + '（Agent 按同一原件链写原生修订）' : '已拒绝提案 · ' + r.proposal.id)
  })
  return h('aside', { className: 'jd-review', 'aria-label': 'Agent 与原文修订' },
    s.selected && h(DocumentHistory, { id: s.selected, key: s.selected + '@' + (s.current?.revision || 0) }),
    h(DocAiPanel, { key: 'doc-ai-' + (s.current ? s.current.id : 'none'), api, current: s.current, onAskAgent, onLocateSection: ed.locateSection, selectionLive: s.selectionLive }),
    h(MatrixPage, { key: 'matrix-page', api, current: s.current }),
    h(MatrixReviewPage, { key: 'matrix-review-page', api, current: s.current }),
    h(ExtractsPage, { key: 'extracts-page', api, current: s.current }),
    h(ApprovalReviewPage, { key: s.current ? s.current.id + '@' + s.current.revision : s.caseId, api, current: s.current, dirty: s.dirty }),
    h(AgentPromptForm, { s, ed, onAskAgent }),
    s.current && s.generatedDraft?.id === s.current.id && s.generatedDraft.revision === s.current.revision && !s.dirty && h('section', { className: 'jd-stage', 'aria-label': '待核对草稿' }, h('strong', null, '待核对草稿 · 未写入原件'), s.generatedDraft.unavailable && h('p', null, '偏好服务不可用，本次已按默认格式起草。'), h('textarea', { rows: 10, readOnly: true, style: { width: '100%' }, value: s.generatedDraft.text }), h('button', { type: 'button', onClick: () => s.setGeneratedDraft(null) }, '关闭草稿')),
    h('section', { className: 'jd-stage', 'aria-label': 'HTML 导入/粘贴' }, h('div', { className: 'jd-stage-head' }, h('h2', null, 'HTML 导入/粘贴'), button('粘贴 HTML 净化预览', pasteHtml)), s.htmlPreview && h('div', { className: 'jd-html-preview' }, h('p', { className: 'jd-muted' }, s.htmlPreview.note), h('p', { className: 'jd-muted' }, '本地图片 data ' + s.htmlPreview.images.localData + ' 张 · 显式 https ' + s.htmlPreview.images.remoteHttps + ' 张（离线不发请求）'), h('div', { className: 'jd-html-body', dangerouslySetInnerHTML: { __html: s.htmlPreview.html } }))),
    renderProposalsPanel({ proposals: s.serviceProposals, nativeRows: s.native, busy: s.busy, onAccept: (r) => decideServiceProposal(r, 'accept'), onReject: (r) => decideServiceProposal(r, 'reject') }),
    s.current && h(CitationPanel, { key: s.current.id + ':' + s.current.revision, editor: s.editor, changed: s.changed, caseId: s.current.case_id, busy: s.busy }),
    selectionTools({ selection: s.selectionLive, state: s.selectionTool, onRun: ed.runSelectionTool, onApply: ed.applySelectionRewrite, onCancel: ed.cancelSelectionTool, onComment: s.documentRef.current ? ed.applySelectionComment : undefined }),
    renderStructuralPanel({ busy: s.busy, hasCurrent: !!s.current, items: s.structuralItems, onApply: rev.applyStructural, onDecide: rev.decideStructural }),
    renderComparePanel({ busy: s.busy, hasCurrent: !!s.current, compare: s.compare, onCompare: () => s.act(io.compareReference), onSaveResult: () => io.saveCompareResult(false), onOpenResult: () => io.saveCompareResult(true), onCancelCompare: io.cancelCompare }),
    renderReferenceFormatPanel({ busy: s.busy, hasCurrent: !!s.current, form: s.refFormat, result: s.refFormat.result, onForm: s.setRefFormat, onPick: () => s.act(io.pickReferenceFormat) }),
    renderPatchPreview({ preview: changePreview, busy: s.busy, onDecide: onPatchDecision ?? io.defaultPatchDecision }),
    renderTrackedPanel({ busy: s.busy, items: s.tracked, scope: s.trackedScope, bulk: s.bulk, onBulk: s.setBulk, onDecide: rev.bulkDecide }),
    renderBulkScopePanel({ busy: s.busy, bulk: s.bulk, progress: s.bulkProgress, onBulkScope: rev.bulkDecideByScope }),
    h('div', { 'data-docs-review-panel': '', ref: s.reviewIntentTarget },
      h('button', { type: 'button', disabled: !s.current || s.busy, onClick: () => rev.navigateDocumentIntent('reviewContract') }, '打开本版审查'),
      h('button', { type: 'button', disabled: !s.current || s.busy, onClick: () => rev.navigateDocumentIntent('reviewPreset') }, '定位审查预设'),
      h('button', { type: 'button', disabled: !s.current || s.busy, onClick: () => rev.navigateDocumentIntent('draft') }, '打开本版起草'),
      h('button', { type: 'button', disabled: !s.current || s.busy, onClick: () => void s.act(async () => { const names = s.editor.current?.nativeApi?.()?.GetDocument()?.GetAllBookmarksNames?.() ?? []; s.setIntentBookmarks(names); if (!names.length) s.setNotice('本版文书没有已保存的条款书签。') }) }, '读取本版条款书签'),
      s.intentBookmarks.length > 0 && h('label', null, '定位条款书签 ', h('select', { disabled: s.busy, value: '', onChange: (e) => { if (e.target.value) rev.navigateDocumentIntent('focusClause', { clauseId: e.target.value, bookmark: e.target.value }) } }, h('option', { value: '' }, '选择现有书签'), ...s.intentBookmarks.map((b) => h('option', { key: b, value: b }, b)))),
      h('button', { type: 'button', disabled: !s.current || s.busy || !s.selectionLive?.text, onClick: () => onNavigateApplication?.('workspace-home', { caseId: s.caseId }, { id: crypto.randomUUID(), kind: 'selectionTool', payload: { selection: s.selectionLive.text, reference: { docId: s.current.id, revision: s.current.revision } } }) }, '把选区带入工作台')),
    h(DocsSidebarMidPanels, { s, ed, rev, onAskAgent }),
    h('div', { className: 'jd-actions', 'data-author-filter': '1' },
      h('select', { value: s.authorFilter, disabled: s.busy, 'aria-label': '按作者筛选修订', onChange: (e) => s.setAuthorFilter(e.target.value) }, h('option', { value: '', key: '' }, '全部作者（' + reviewRows.length + '）'), [...new Set(reviewRows.map((r) => r.author || '未记作者'))].map((n) => h('option', { value: n, key: n }, n + '（' + reviewRows.filter((r) => (r.author || '未记作者') === n).length + '）'))),
      h('span', { className: 'jd-muted', 'data-review-count': visibleReviewRows.length + '/' + reviewRows.length }, '显示 ' + visibleReviewRows.length + '/' + reviewRows.length + ' 项')),
    h('h2', null, '修订审阅 ', h('span', null, visibleReviewRows.length)), h('p', { className: 'jd-muted' }, 'Agent 的修改以原生 Word 修订写入，保存后仍可在 Word 中审阅。'),
    s.proposals.filter((r) => r.status === 'pending' || r.revision > (s.current?.revision || 0)).map((r) => h('article', { key: r.id, className: 'jd-change' }, h('strong', null, r.author || 'Agent'), h('span', null, ' · 等待载入最新版本'), h('small', null, '修改前'), h('p', null, r.before), h('small', null, '修改后'), h('p', null, r.after))),
    h(EditCardsSectionContext.Provider, { value: { onDecide: (row, verb) => ed.decide(row, verb), onSave: () => ed.save(), onError: (info) => { if (s.alive.current) s.setError(info.message) } } },
      h(EditCardsSection, { pending: visibleReviewRows, cards: visibleReviewRows.map((row, idx) => renderReviewChangeCard({ row, resolved: false, s, ed, rev, button, isFirstVisible: idx === 0 })), resolvedCount: resolvedRows.length })),
    !visibleReviewRows.length && h('p', { className: 'jd-muted' }, '当前没有待审阅修订。'),
    resolvedRows.length > 0 && h('details', null, h('summary', null, '已处理 ' + resolvedRows.length + ' 项'), resolvedRows.map((row) => renderReviewChangeCard({ row, resolved: true, s, ed, rev, button, isFirstVisible: false }))))
}
