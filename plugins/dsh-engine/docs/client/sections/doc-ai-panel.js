import React from 'react'
import { h } from './client-core.js'
import { createRevisionRun, createRevisionRunTransport, createClientToolCallOwner } from '../revision-run.js'
import { buildEnvelope, validateEnvelope } from '../../editor-context.mjs'
import { CaseNoteDialog } from './case-notes-citations.js'

const { useEffect, useRef, useState } = React

const INTENT_STRONG_EDIT = new Set(['redline', 'rewrite', 'reword', 'revise', 'redraft', 'amend', 'strike', 'tighten', 'soften', 'strengthen', 'weaken', 'narrow', 'broaden'])
const INTENT_OBJECTY_EDIT = new Set(['change', 'edit', 'modify', 'cap', 'update', 'adjust', 'add', 'insert', 'remove', 'delete', 'make', 'limit', 'extend', 'shorten'])
const INTENT_LEGAL_OBJECT = /\b(clause|section|provision|paragraph|language|term|wording|indemn|liabilit|warrant|termination|confidential|non-?compete|non-?solicit|governing law|jurisdiction|carve-?out|cap|renewal|assignment|arbitration|indemnity)\b/i
const INTENT_NAV_CUE = /^\s*(take me to|go to|jump to|scroll to|find the|show me the|where is the|where is|locate)\b\s*/i
const INTENT_CLEAN_CUE = /\b(clean copy|clean version|send-?ready copy|finali[sz]e (?:the )?(?:document|contract|draft)|accept everything and (?:remove|strip|delete) (?:the )?comments)\b/i
const INTENT_ACCEPT_CUE = /\baccept (?:all|every|the) (?:tracked )?(?:changes|edits|revisions|redlines)\b/i
const INTENT_COMMENT_CUE = /^\s*(?:comment on|add a (?:note|comment) (?:to|on)|leave a (?:note|comment) (?:on|about)|flag(?: the)?)\s+/i
const ZH_CLEAN_CUE = /(?:生成|导出|给我|要|制作|做一份|来一份).{0,8}(?:清洁副本|清洁版|清洁稿|无修订版|定稿版|干净版)|(?:清洁副本|清洁版|清洁稿|无修订版)(?:导出|下载)?/
const ZH_ACCEPT_CUE = /(?:接受|同意|通过)(?:所有|全部|这些|全部这些)?(?:的)?(?:修订|修改|改动|变更|红线)/
const ZH_COMMENT_CUE = /^\s*(?:请)?(?:给|在|对|把)?\s*(.{1,40}?)\s*(?:加|写|添加|留|打)(?:一条|一个|个)?(?:批注|评论|注释)[：:，,]?\s*(.*)$/
const ZH_NAV_CUE = /^\s*(?:请)?(?:定位|跳转到?|转到|找到|查找|搜索|查看|显示)\s*(.+?)\s*[？?。]?\s*$/
const ZH_EDIT_CUE = /^\s*(?:请)?(?:修改|改写|改成|改为|替换|删除|删掉|去掉|删去|插入|增加|添加|补上|调整|润色|精简|缩短|扩写)/
const ZH_EDIT_BA = /(?:把|将).{1,60}?(?:改成|改为|替换为|换成|修改为|调整为|调成|变更为|删除|删掉|去掉|删去)/
const INTENT_VAGUE_TARGET = /^(?:任何|所有|全部|一些)?\s*(?:问题|风险|毛病|隐患|漏洞|疑点|事项|issues?|problems?|risks?|concerns?|anything|everything)(?:吗|呢)?[？?。]?$/i

export function classifyIntent(text) {
  const t = String(text == null ? '' : text).trim()
  if (!t) return { action: 'ask' }
  const lower = t.toLowerCase()
  if (INTENT_CLEAN_CUE.test(lower) || ZH_CLEAN_CUE.test(t)) return { action: 'cleanCopy' }
  if (INTENT_ACCEPT_CUE.test(lower) || ZH_ACCEPT_CUE.test(t)) return { action: 'accept' }
  const cm = t.match(INTENT_COMMENT_CUE)
  if (cm) {
    const rest = t.slice(cm[0].length).trim(), colon = rest.indexOf(':')
    let target = (colon >= 0 ? rest.slice(0, colon) : rest).replace(/^(the|a|an)\s+/i, '').replace(/\s+(clause|section|provision|paragraph)\b/i, '').replace(/[?.!]+\s*$/, '').trim()
    const note = colon >= 0 ? rest.slice(colon + 1).trim() : ''
    if (target.length >= 3 && !/^(any|all)?\s*(issues?|problems?|risks?|concerns?|red flags?|anything|everything)$/i.test(target)) return { action: 'comment', target, note: note || 'Flagged for review.' }
  }
  const zcm = t.match(ZH_COMMENT_CUE)
  if (zcm) {
    const target = zcm[1].replace(/^(的|第)/, '').trim(), note = (zcm[2] || '').trim()
    if (target.length >= 2 && !INTENT_VAGUE_TARGET.test(target) && !/^(所有|全部|任何|一切)/.test(target)) return { action: 'comment', target, note: note || '标记待复核。' }
  }
  const nav = t.match(INTENT_NAV_CUE)
  if (nav) {
    const target = t.slice(nav[0].length).replace(/^(the|a|an)\s+/i, '').replace(/\s+(clause|section|provision|paragraph)\b/i, '').replace(/[?.!]+\s*$/, '').trim()
    if (target.length >= 3) return { action: 'navigate', target }
  }
  if (!ZH_EDIT_BA.test(t) && !ZH_EDIT_CUE.test(t)) {
    const znav = t.match(ZH_NAV_CUE)
    if (znav) {
      const target = znav[1].replace(/^(第[一二三四五六七八九十百千0-9]+条的?|的)/, '').replace(/[?.!。]+$/, '').trim()
      if (target.length >= 2 && !INTENT_VAGUE_TARGET.test(target)) return { action: 'navigate', target }
    }
  }
  const fw = (lower.split(/\s+/)[0] || '').replace(/[^a-z-]/g, '')
  if (INTENT_STRONG_EDIT.has(fw) || (INTENT_OBJECTY_EDIT.has(fw) && INTENT_LEGAL_OBJECT.test(lower)) || /\bredline\b/i.test(lower) || ZH_EDIT_BA.test(t) || ZH_EDIT_CUE.test(t)) return { action: 'edit' }
  return { action: 'ask' }
}

export function intentChips(text) {
  const intent = classifyIntent(text)
  if (intent.action === 'edit') return [{ ...intent, label: '修改（docx_edit 写原生修订，需确认）', tool: 'docx_edit', requiresConfirm: true }]
  if (intent.action === 'navigate') return [{ ...intent, label: '定位「' + intent.target + '」（docx_read）', tool: 'docx_read', requiresConfirm: false }]
  if (intent.action === 'comment') return [{ ...intent, label: '批注「' + intent.target + '」（markup 回复，需确认）', tool: 'markup-replies', requiresConfirm: true }]
  if (intent.action === 'accept') return [{ ...intent, label: '接受修订（docx/decide，需确认）', tool: 'docx/decide', requiresConfirm: true }]
  if (intent.action === 'cleanCopy') return [{ ...intent, label: '生成清洁副本（/review/revisions 导出，需确认）', tool: 'review/revisions', requiresConfirm: true }]
  return [{ ...intent, label: '直接提问（保持 ask，不自动执行）', tool: 'ask', requiresConfirm: false }]
}

export const INTENT_ACTION_TOOLS = { navigate: 'docx_read', edit: 'docx_edit', comment: 'markup-replies', accept: 'docx/decide', cleanCopy: 'review/revisions', ask: 'ask' }

export function intentChipRequest(chip, context = {}) {
  const doc = context.documentId ? ('文书 ' + context.documentId + '@r' + context.revision) : '当前文书'
  const raw = String(context.text == null ? '' : context.text).trim()
  if (chip.action === 'navigate') return '【意图·定位】' + doc + '：请用 docx_read 读取并按原文定位「' + chip.target + '」；只定位，不改正文。'
  if (chip.action === 'edit') return '【意图·修改·用户已确认】' + doc + '：请先用 docx_read 核对当前版本，再用 docx_edit 写入原生 Word 修订；不改其他内容。用户要求：' + raw
  if (chip.action === 'comment') return '【意图·批注·用户已确认】' + doc + '：请用 markup 回复/批注通道在「' + chip.target + '」落批注：' + (chip.note || '标记待复核。') + '；不改正文。'
  if (chip.action === 'accept') return '【意图·接受修订·用户已确认】' + doc + '：按逐项/明确批次确认接受全部修订（经 /docx/decide）。'
  if (chip.action === 'cleanCopy') return '【意图·清洁副本·用户已确认】' + doc + '：经 /review/revisions 导出无未决修订/批注的清洁副本（不改原件）。'
  return null
}

function useDocRevisionStream({ docId, thread, activeTurnId, turnId, status, revisionRunRef, toolOwnerRef, setRunProjection, setStatus, setError, refreshThread }) {
  useEffect(() => {
    const threadId = thread && thread.threadId
    if (!docId || !threadId || !activeTurnId) return undefined
    if (status !== 'running' && status !== 'queued' && !turnId) return undefined
    if (revisionRunRef.current) { try { revisionRunRef.current.dispose() } catch {} revisionRunRef.current = null }
    if (!toolOwnerRef.current) toolOwnerRef.current = createClientToolCallOwner({ execute: async ({ callId }) => ({ callId, acknowledged: true }) })
    const requestJson = async (path, method) => {
      const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(path, method, undefined)
      const value = JSON.parse(response.body)
      if (!response.ok || value.ok === false) throw new Error(value.error || value.message || '运行流事件回放失败')
      return value
    }
    const run = createRevisionRun({
      threadId, turnId: activeTurnId, fromSeq: 1, documentId: docId,
      transport: createRevisionRunTransport({ requestJson, pollMs: 500 }), clientToolCallOwner: toolOwnerRef.current,
      onFrame: () => { const st = run.getState(); setRunProjection({ status: st.status, nextFromSeq: st.nextFromSeq, terminal: st.terminal }) },
      onTerminal: (terminal) => {
        setRunProjection({ status: terminal.status, nextFromSeq: run.getCursor(), terminal })
        setStatus(terminal.status === 'cancelled' ? 'aborted' : terminal.status === 'completed' ? 'completed' : terminal.status === 'failed' ? 'failed' : 'error')
        refreshThread(false).catch(() => {}); run.detach()
      },
      onError: (f) => { if (f && f.message) setError(f.message) },
    })
    revisionRunRef.current = run; run.attach()
    return () => { try { run.dispose() } catch {} if (revisionRunRef.current === run) revisionRunRef.current = null }
  }, [docId, thread && thread.threadId, activeTurnId, turnId])
}

async function prepareSideFreeze({ api, docId, revision, selectionLive, attachedFreezeRef }) {
  if (!selectionLive || !selectionLive.text) throw new Error('先在正文中选中要送入侧栏的材料')
  if (selectionLive.documentId && selectionLive.documentId !== docId) throw new Error('选区不属于当前文书，拒绝送入')
  if (selectionLive.revision != null && selectionLive.revision !== revision) throw new Error('选区版本已过期，拒绝送入')
  const read = await api('docx/read?documentId=' + encodeURIComponent(docId))
  const full = String(read.text ?? ''), target = String(selectionLive.text), first = full.indexOf(target)
  if (first < 0) throw new Error('当前版本正文未找到该选区文字，拒绝送入')
  if (full.indexOf(target, first + 1) >= 0) throw new Error('选区文字在当前版本出现多处，未唯一定位，拒绝送入')
  const start = Array.from(full.slice(0, first)).length, end = start + Array.from(target).length
  const anchorSeed = String(selectionLive.anchor || '')
  let anchorHash = 5381
  for (let i = 0; i < anchorSeed.length; i++) anchorHash = ((anchorHash * 33) ^ anchorSeed.charCodeAt(i)) >>> 0
  const anchorId = 'sel_' + revision + '_' + anchorHash.toString(16) + '_' + start + '_' + end
  const envelope = buildEnvelope({ documentId: docId, revision, intent: '分析所选材料', selection: { anchorId, start, end, text: target, documentId: docId, revision } })
  validateEnvelope(envelope, { expectedDocumentId: docId, currentRevision: revision })
  const prev = attachedFreezeRef.current
  if (prev && prev.frozenRefId) api('docx/side/cancel', { documentId: docId, frozenRefId: prev.frozenRefId }).catch(() => {})
  const result = await api('docx/side/prepare', { documentId: docId, baseRevision: revision, intent: '分析所选材料', selection: { anchorId, start, end, text: target } })
  if (result.ok === false) throw new Error(result.error || '封套送入失败')
  return { frozenRefId: result.frozenRefId, envelope: result.envelope || envelope, start, end, anchorId, revision }
}

function DocAiTurnsAndSections({ turns, changes, sections, busy, current, docId, revision, noteDraft, setNoteDraft, onLocateSection, setQuestion }) {
  const itemPrefix = { user_message: '问：', assistant_text: '答：', assistant_reasoning: '推理摘要（可见）：', error: '错误：' }
  return h(React.Fragment, null,
    h('div', { 'data-doc-chat-turns': true },
      !turns.length && h('p', { className: 'jd-muted' }, '尚无本文书对话（普通 web 聊天不混列）。'),
      turns.map((turn) => h('article', { className: 'jd-change', key: turn.id, 'data-doc-chat-turn': turn.id, 'data-turn-status': turn.status },
        h('div', { className: 'jd-change-meta' }, h('strong', null, '回合 ' + turn.id), h('span', null, turn.status + (turn.document && turn.document.revision ? ' · 快照 r' + turn.document.revision : ''))),
        (turn.items || []).map((item) => item.kind === 'assistant_text'
          ? h('div', { key: item.id, 'data-chat-item-kind': item.kind, className: 'jd-actions' },
            h('p', { style: { flex: '1 1 auto', margin: '3px 0' } }, '答：' + (item.text || item.message || item.displayText || '')),
            h('button', { type: 'button', disabled: busy || !current, 'data-save-case-note': turn.id, onClick: () => setNoteDraft({ text: String(item.text || item.message || item.displayText || '') }) }, '存为案件备注'))
          : h('p', { key: item.id, 'data-chat-item-kind': item.kind, className: item.kind === 'assistant_reasoning' ? 'jd-muted' : '' }, (itemPrefix[item.kind] || item.kind + '：') + (item.text || item.message || item.displayText || '')))))),
    noteDraft && h(CaseNoteDialog, { documentId: docId, revision, text: noteDraft.text, onClose: () => setNoteDraft(null) }),
    h('div', { 'data-doc-chat-changes': true },
      h('h2', null, '修订理由与人工决议 ', h('span', null, changes.length)),
      !changes.length && h('p', { className: 'jd-muted' }, '尚无修订记录。'),
      changes.slice(-10).map((row) => h('p', { className: 'jd-muted', key: row.id, 'data-change-status': row.status }, 'r' + row.revision + ' · ' + row.author + ' · ' + row.status + ' · ' + (row.reason || (row.before || '') + ' → ' + (row.after || '')) + (row.turnId ? ' · turn ' + row.turnId : '')))),
    h('div', { 'data-doc-sections': true },
      h('h2', null, '文书分段投影 ', h('span', null, sections.length)),
      !sections.length && h('p', { className: 'jd-muted' }, '尚无分段投影（原件仍是 canonical，不转 Markdown 主稿）。'),
      sections.map((s) => h('div', { className: 'jd-actions', key: s.seq, 'data-doc-section': s.seq },
        h('button', { type: 'button', disabled: busy, 'data-section-locate': s.seq, onClick: () => onLocateSection && onLocateSection(s) }, '#' + (s.seq + 1) + ' ' + s.title + '（r' + s.baseRevision + '）'),
        h('button', { type: 'button', disabled: busy, 'data-section-ask': s.seq, onClick: () => setQuestion('针对分段「' + s.title + '」（r' + s.baseRevision + '）：' + String(s.text || '').slice(0, 800) + ' 请就这一段回答：') }, '就此段提问')))))
}

function DocAiMatrixBox({ matrix, busy, current, runMatrix, confirmMatrix }) {
  const matrixResult = matrix.result && matrix.result.ok ? matrix.result.result : (matrix.draft && matrix.draft.result)
  const locators = (matrix.result && matrix.result.locators) || (matrix.draft && matrix.draft.locators) || []
  return h('div', { 'data-matrix-panel': true },
    h('h2', null, '文档 AI 三类动作（提取/建议/润色）'),
    h('p', { className: 'jd-muted' }, '结果先为候选/草稿：提取只读；建议按原文精确锚定（重复显示歧义不猜）；润色不自动覆盖，确认后才写现版本（expected_revision CAS）。'),
    h('div', { className: 'jd-actions' }, ['extraction', 'suggestion', 'refinement'].map((t) => h('button', { key: t, type: 'button', disabled: busy || !current, 'data-matrix-run': t, onClick: () => runMatrix(t) }, ({ extraction: '提取要素', suggestion: '修改建议', refinement: '润色草稿' })[t]))),
    matrix.error && h('p', { className: 'jd-error', role: 'alert', 'data-matrix-error': true }, matrix.error + '（保留上次有效稿）'),
    matrixResult && h('pre', { 'data-matrix-result': matrix.type, style: { whiteSpace: 'pre-wrap', maxHeight: 240, overflow: 'auto' } }, JSON.stringify(matrixResult, null, 2)),
    locators.length > 0 && h('div', { 'data-matrix-locators': true }, locators.map((r) => h('p', { key: r.index, className: 'jd-muted', 'data-matrix-locator-status': r.status }, '建议 ' + (r.index + 1) + '：' + r.status + (r.status === 'ambiguous' ? '（' + r.occurrences + ' 处重复，不猜位置）' : '') + ' · 源 r' + r.sourceRevision))),
    matrixResult && (matrix.type === 'refinement' || matrix.type === 'suggestion') && h('div', { className: 'jd-actions' },
      matrix.type === 'refinement' ? h('button', { type: 'button', disabled: busy, 'data-matrix-confirm': true, onClick: () => confirmMatrix() }, '确认应用润色草稿（升版，不自动覆盖）')
        : locators.map((r) => r.status === 'located' && h('button', { key: r.index, type: 'button', disabled: busy, 'data-matrix-confirm': r.index, onClick: () => confirmMatrix(r.index) }, '确认应用建议 ' + (r.index + 1) + '（docx_edit 原生修订）'))))
}

function useDocAiActions({ api, current, docId, revision, selectionLive, attachedFreezeRef, sideMode, question, modelId, activeTurnId, matrix, setBusy, setError, setNotice, setAttachedFreeze, setTurnId, setStatus, setMatrix, refreshThread, refreshSections }) {
  const run = async (work) => {
    setBusy(true); setError(''); setNotice('')
    try { const msg = await work(); if (msg) setNotice(msg) } catch (f) { setError(f.message || String(f)) } finally { setBusy(false) }
  }
  const sendToSidebar = () => run(async () => {
    if (!docId || !current) throw new Error('先打开文书')
    const attached = await prepareSideFreeze({ api, docId, revision, selectionLive, attachedFreezeRef })
    attachedFreezeRef.current = attached; setAttachedFreeze(attached)
    return '已送入当前侧栏（单次封套：选区 ' + attached.start + '–' + attached.end + '，切文书/取消即丢弃）'
  })
  const discardAttached = () => run(async () => {
    const prev = attachedFreezeRef.current; attachedFreezeRef.current = null; setAttachedFreeze(null)
    if (prev && prev.frozenRefId) await api('docx/side/cancel', { documentId: docId, frozenRefId: prev.frozenRefId })
    return '已撤销附送并丢弃本次封套'
  })
  const ask = () => run(async () => {
    if (!docId) throw new Error('先打开文书'); if (!question.trim()) throw new Error('请输入问题')
    const attached = attachedFreezeRef.current
    if (attached) {
      const r = await api('docx/side/ask', { documentId: docId, baseRevision: revision, frozenRefId: attached.frozenRefId, question: question.trim(), mode: sideMode === 'edit' ? 'edit' : 'read_only' })
      if (r.ok === false) throw new Error(r.error || '提问未开始')
      attachedFreezeRef.current = null; setAttachedFreeze(null); setTurnId(r.turnId || ''); setStatus('running'); await refreshThread(false)
      return '已发送到当前侧栏（只所选材料；' + (sideMode === 'edit' ? '定点改稿仅当前文书 docx_read/docx_edit' : '只读分析无工具无记忆') + '）；原提问保留'
    }
    const r = await api('docx/chat/ask', { documentId: docId, revision, question: question.trim(), ...(modelId.trim() ? { model: modelId.trim() } : {}) })
    if (r.ok === false) throw new Error(r.error || '提问未开始')
    setTurnId(r.turnId || ''); setStatus('running'); await refreshThread(false)
    return '已发送到本文书专属会话（原文仅本轮快照；无工具/搜索/记忆）；原提问保留'
  })
  const cancel = () => run(async () => {
    if (!activeTurnId) throw new Error('没有可取消的进行中回合')
    const r = await api('docx/chat/cancel', { documentId: docId, turnId: activeTurnId })
    if (r.ok === false) throw new Error(r.error || '取消失败')
    const frozen = attachedFreezeRef.current; attachedFreezeRef.current = null; setAttachedFreeze(null)
    if (frozen && frozen.frozenRefId) api('docx/side/cancel', { documentId: docId, frozenRefId: frozen.frozenRefId }).catch(() => {})
    setStatus('aborted'); await refreshThread(false); return '已取消该回合（原件与原提问保留）'
  })
  const clear = () => run(async () => {
    const r = await api('docx/chat/clear', { documentId: docId }); if (r.ok === false) throw new Error(r.error || '清空失败')
    await refreshThread(false); await refreshSections(); return '已清空本文书对话（正文版本与分段投影未改动）'
  })
  const runMatrix = (type) => run(async () => {
    if (!docId) throw new Error('先打开文书')
    setMatrix((s) => ({ ...s, busy: true, type, error: '' }))
    try {
      const r = await api('matrix/run', { type, documentId: docId, revision, model: modelId.trim() || 'auto' })
      setMatrix((s) => ({ ...s, busy: false, type, result: r, draft: r.ok ? r : (r.previousDraft || s.draft), error: r.ok ? '' : (r.error || '运行失败') }))
      return r.ok === false ? null : '已生成候选结果（未自动覆盖原件）：' + type
    } catch (f) { setMatrix((s) => ({ ...s, busy: false, error: f.message || String(f) })); return null }
  })
  const confirmMatrix = (index) => run(async () => {
    const type = (matrix.result && matrix.result.type) || matrix.type
    const r = await api('matrix/confirm', { type, documentId: docId, expectedRevision: revision, ...(index !== undefined ? { index } : {}) })
    if (r.ok === false) throw new Error(r.error || '确认失败')
    await refreshSections(); return '已确认应用：' + (r.action || 'applied') + ' · 新版本 r' + r.revision
  })
  return { run, sendToSidebar, discardAttached, ask, cancel, clear, runMatrix, confirmMatrix }
}

export function DocAiPanel({ api, current, onAskAgent, onLocateSection, defaultModel, selectionLive }) {
  const [thread, setThread] = useState(null), [sections, setSections] = useState([]), [question, setQuestion] = useState(''), [status, setStatus] = useState('idle')
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState(''), [turnId, setTurnId] = useState('')
  const [modelId, setModelId] = useState(defaultModel || ''), [matrix, setMatrix] = useState({ type: 'extraction', result: null, draft: null, error: '', busy: false })
  const [attachedFreeze, setAttachedFreeze] = useState(null), [sideMode, setSideMode] = useState('read_only'), [runProjection, setRunProjection] = useState(null), [noteDraft, setNoteDraft] = useState(null)
  const attachedFreezeRef = useRef(null), revisionRunRef = useRef(null), toolOwnerRef = useRef(null)
  const docId = current ? current.id : '', revision = current ? current.revision : undefined
  const activeTurnId = turnId || (((thread && thread.turns) || []).find((r) => r.status === 'running' || r.status === 'queued') || {}).id || ''
  const refreshThread = async (create) => {
    if (!docId) return
    const r = create ? await api('docx/chat/thread', { documentId: docId }) : await api('docx/chat/state?documentId=' + encodeURIComponent(docId))
    if (r && r.ok !== false) { setThread(r); setStatus(r.status || 'idle') } else if (r && r.ok === false) setError(r.error || '读取对话失败')
  }
  const refreshSections = async () => { if (!docId) return; try { setSections((await api('docx/sections?documentId=' + encodeURIComponent(docId))).sections || []) } catch { setSections([]) } }
  useEffect(() => {
    setThread(null); setSections([]); setNotice(''); setError(''); setTurnId(''); setMatrix((s) => ({ ...s, result: null, draft: null, error: '' })); setAttachedFreeze(null); attachedFreezeRef.current = null; setRunProjection(null)
    if (revisionRunRef.current) { try { revisionRunRef.current.dispose() } catch {} revisionRunRef.current = null }
    if (docId) { refreshThread(true).catch((f) => setError(f.message || String(f))); refreshSections() }
    return () => {
      const f = attachedFreezeRef.current; attachedFreezeRef.current = null
      if (f && f.frozenRefId) api('docx/side/cancel', { documentId: docId, frozenRefId: f.frozenRefId }).catch(() => {})
      if (revisionRunRef.current) { try { revisionRunRef.current.dispose() } catch {} revisionRunRef.current = null }
    }
  }, [docId])
  useEffect(() => { if (!docId || status !== 'running') return undefined; const t = setInterval(() => { refreshThread(false).catch(() => {}) }, 500); return () => clearInterval(t) }, [docId, status])
  useDocRevisionStream({ docId, thread, activeTurnId, turnId, status, revisionRunRef, toolOwnerRef, setRunProjection, setStatus, setError, refreshThread })
  const acts = useDocAiActions({ api, current, docId, revision, selectionLive, attachedFreezeRef, sideMode, question, modelId, activeTurnId, matrix, setBusy, setError, setNotice, setAttachedFreeze, setTurnId, setStatus, setMatrix, refreshThread, refreshSections })
  return h('section', { className: 'jd-stage', 'data-doc-ai-panel': true, 'aria-label': '文书 AI 会话与动作' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '文书 AI 会话与动作'), h('p', { className: 'jd-muted' }, '每份文书独立持久对话（切换/重启保留问答、可见推理摘要、修订理由与人工决议）；原文只作本轮待分析材料，无工具/搜索/记忆。')),
    !current && h('p', { className: 'jd-muted' }, '先打开文书。'),
    current && h('div', null,
      h('p', { className: 'jd-muted', 'data-doc-chat-status': status }, '会话状态：' + status + ' · 绑定版本 r' + (thread && thread.boundRevision != null ? thread.boundRevision : revision)),
      runProjection && h('p', { className: 'jd-muted', 'data-doc-chat-run-state': runProjection.status }, '运行流投影：' + runProjection.status + ' · 下一游标 from=' + (runProjection.nextFromSeq || 1) + (runProjection.terminal ? ' · 终态 ' + runProjection.terminal.status : '')),
      h('div', { className: 'jd-actions' }, h('input', { type: 'text', value: modelId, placeholder: '模型 ID（可选）', 'aria-label': '文书对话模型', onChange: (e) => setModelId(e.target.value), style: { width: 180 } }), h('button', { type: 'button', disabled: busy, onClick: () => acts.run(() => refreshThread(false)) }, '刷新对话'), h('button', { type: 'button', disabled: busy, 'data-doc-chat-clear': true, onClick: acts.clear }, '清空本文书对话')),
      h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || !current || !selectionLive || !selectionLive.text, 'data-doc-send-sidebar': true, onClick: acts.sendToSidebar }, '送当前侧栏'),
        attachedFreeze && h('span', { className: 'jd-muted', 'data-doc-freeze-attached': String(attachedFreeze.revision) + ':' + attachedFreeze.start + '-' + attachedFreeze.end }, '已附选区 r' + attachedFreeze.revision + ' · ' + attachedFreeze.start + '–' + attachedFreeze.end + '（单次）'),
        attachedFreeze && h('button', { type: 'button', disabled: busy, 'data-doc-freeze-discard': true, onClick: acts.discardAttached }, '撤销附送'),
        h('label', null, h('input', { type: 'checkbox', checked: sideMode === 'edit', 'data-doc-side-mode': true, onChange: (e) => setSideMode(e.target.checked ? 'edit' : 'read_only') }), ' 定点改稿（仅当前文书 docx_read/docx_edit）')),
      h('textarea', { rows: 2, value: question, 'aria-label': '向本文书提问', 'data-doc-chat-question': true, placeholder: '就这份文书提问（不会自动修改正文）', style: { width: '100%', font: 'inherit' }, onChange: (e) => setQuestion(e.target.value) }),
      h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || !question.trim(), 'data-doc-chat-ask': true, onClick: acts.ask }, '提问'), activeTurnId && h('button', { type: 'button', disabled: busy, 'data-doc-chat-cancel': true, onClick: acts.cancel }, '取消进行中回合')),
      notice && h('p', { className: 'jd-notice', role: 'status' }, notice), error && h('p', { className: 'jd-error', role: 'alert' }, error),
      h(DocAiTurnsAndSections, { turns: (thread && thread.turns) || [], changes: (thread && thread.changes) || [], sections, busy, current, docId, revision, noteDraft, setNoteDraft, onLocateSection, setQuestion }),
      h(DocAiMatrixBox, { matrix, busy, current, runMatrix: acts.runMatrix, confirmMatrix: acts.confirmMatrix }),
      onAskAgent && !thread && h('p', { className: 'jd-muted' }, '侧会话接入就绪：可经现 onAskAgent 通道继续操作。')))
}
