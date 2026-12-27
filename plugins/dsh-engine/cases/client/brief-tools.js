/* P03-W14（A0953/A1220）：案件简报更正链面板与结构化报告按钮（只追加本包组件，不改前包组件）。 */
import { pluginRequest } from './helpers/client-io.js'
import { BOX, ROW, CTRL, styledBtn, useAsyncAction } from './helpers/client-ui.js'

const rowStyle = { ...ROW, margin: '6px 0' }
const btn = (h, label, onClick, disabled = false, more = {}) => styledBtn(h, label, onClick, disabled, CTRL, more)
const SOURCE_KINDS = [['source_fact', '资料原文'], ['statement', '当事人陈述'], ['court_finding', '裁判认定'], ['counsel_judgment', '律师判断']]
const STATUS_LABEL = { active: '当前生效', superseded: '已被后续替代', revoked: '已撤销' }
const docsRequest = (path, body) => pluginRequest('docs' + path, body, { fallback: '文书服务操作未完成', parseError: '文书服务未返回可读响应' })

function collectBriefPoints(brief) {
  const points = []
  for (const [i, section] of (brief?.content?.sections || []).entries()) {
    for (const [j, point] of (section.points || []).entries()) {
      points.push({ fieldPath: 'sections[' + i + '].points[' + j + ']', label: section.title + ' · 条目 ' + (j + 1), text: typeof point === 'string' ? point : String(point?.text || '') })
    }
  }
  return points
}

function useBriefCorrection(React, caseId, api) {
  const { useState, useEffect, useCallback } = React
  const [brief, setBrief] = useState(null)
  const [edits, setEdits] = useState({ headRevision: 0, chain: [], edits: [] })
  const [editing, setEditing] = useState(null)
  const { busy, error, notice, setError, setNotice, act } = useAsyncAction(useState)
  const load = useCallback(async () => {
    try {
      setBrief((await api('/analysis/briefing', { caseId, action: 'read' })).briefing || null)
      setEdits(await api('/brief-edits/list?caseId=' + encodeURIComponent(caseId)))
    } catch (e) { setError(e.message) }
  }, [api, caseId])
  useEffect(() => { setBrief(null); setEditing(null); setError(''); setNotice(''); void load() }, [load])
  const run = (task, message) => act(async () => { const value = await task(); await load(); return value }, message)
  const briefId = brief?.id || edits.brief?.id || ''
  const submit = async () => {
    if (!editing) return
    const value = await run(() => api('/brief-edits/apply', {
      caseId, briefId, fieldPath: editing.fieldPath, newValue: editing.value,
      reason: editing.reason, sourceKind: editing.sourceKind, expectedRevision: edits.headRevision,
    }), result => result.changed ? ('已更正并生成版本 v' + result.revision + (result.supersedes ? '（替代前一条）' : '')) : '内容未变化，不新增版本')
    if (value?.changed) setEditing(null)
  }
  const revoke = item => run(() => api('/brief-edits/revoke', {
    caseId, briefId, correctionId: item.id, expectedRevision: edits.headRevision,
  }), value => value.notOverwritten ? '已撤销该更正（后续改动未被覆盖）' : '已撤销并回填原文')
  return { brief, edits, editing, setEditing, busy, error, notice, submit, revoke }
}

function renderEditForm(h, editing, setEditing, submit, busy) {
  return h('div', { 'data-brief-edit-form': editing.fieldPath, style: { ...BOX, background: 'var(--ds-panel)' } },
    h('textarea', { 'aria-label': '修改后的内容', value: editing.value, rows: 2, style: { ...CTRL, width: '100%' }, onChange: e => setEditing({ ...editing, value: e.target.value }) }),
    h('input', { 'aria-label': '更正原因', placeholder: '填写更正原因（留痕）', value: editing.reason, style: { ...CTRL, flex: '1 1 200px' }, onChange: e => setEditing({ ...editing, reason: e.target.value }) }),
    h('div', { role: 'radiogroup', 'aria-label': '更正来源' }, SOURCE_KINDS.map(([value, label]) =>
      h('label', { key: value, style: { marginRight: 10 } }, h('input', { type: 'radio', name: 'brief-source', checked: editing.sourceKind === value, onChange: () => setEditing({ ...editing, sourceKind: value }) }), label))),
    btn(h, '提交更正', submit, busy || !editing.value.trim() || !editing.reason.trim(), { 'data-brief-submit': true }),
    btn(h, '取消', () => setEditing(null), busy))
}

function renderBriefCorrection(h, state) {
  const { brief, edits, editing, setEditing, busy, error, notice, submit, revoke } = state
  const points = collectBriefPoints(brief)
  const timeline = Array.isArray(brief?.content?.timeline) ? brief.content.timeline : []
  return h('section', { 'data-brief-correction': true, 'aria-label': '案件简报更正链', style: BOX },
    h('h3', null, '案件简报更正链'),
    h('p', null, '仅对简报条目留痕更正；每条须选来源并填写原因。原上下文随链保存，撤销不覆盖后续改动。'),
    error && h('p', { role: 'alert', 'data-brief-error': true }, error),
    notice && h('p', { role: 'status', 'data-brief-notice': true }, notice),
    !brief && h('p', null, '尚无案件简报，可先在简报卡生成。'),
    brief && h('p', { 'data-brief-id': brief.id }, '当前简报 ' + brief.id + ' · 更正链版本 v' + edits.headRevision),
    points.map(item => h('div', { key: item.fieldPath, 'data-brief-item': item.fieldPath, style: rowStyle },
      h('span', { style: { flex: '1 1 240px' } }, item.label + '：' + item.text),
      btn(h, '更正', () => setEditing({ fieldPath: item.fieldPath, value: item.text, reason: '', sourceKind: 'source_fact' }), busy || !brief, { 'data-brief-edit': item.fieldPath }))),
    timeline.map(item => h('div', { key: item.id, 'data-brief-timeline-fact': item.id, style: rowStyle },
      h('span', { style: { flex: '1 1 240px' } }, '事实 ' + item.id + ' · ' + (item.dateOrPeriod || '') + ' · ' + (item.event || '')),
      btn(h, '更正事件', () => setEditing({ fieldPath: 'timeline[' + item.id + '].event', value: item.event || '', reason: '', sourceKind: 'source_fact' }), busy || !brief, { 'data-brief-timeline-edit': item.id }))),
    editing && renderEditForm(h, editing, setEditing, submit, busy),
    h('h4', null, '更正链视图'),
    (edits.chain || []).length === 0 && h('p', null, '暂无更正记录。'),
    (edits.chain || []).map(item => h('article', { key: item.id, 'data-brief-chain-item': item.id, 'data-brief-status': item.status, style: { borderTop: '1px solid var(--ds-border)', padding: '8px 0' } },
      h('strong', null, '[' + (STATUS_LABEL[item.status] || item.status) + ']'),
      h('span', null, ' ' + (item.sourceLabel || item.sourceKind) + ' · ' + item.fieldPath + ' · ' + item.reason),
      h('p', { 'data-brief-before': true }, '原上下文：' + item.oldValue + ' → ' + item.newValue),
      item.contextBefore?.sectionTitle && h('small', null, '所在小节：' + item.contextBefore.sectionTitle + ' · '),
      h('small', null, (item.operator ? '操作者 ' + item.operator + ' · ' : '') + new Date(item.createdAt).toLocaleString()),
      item.status !== 'revoked' && btn(h, '撤销', () => revoke(item), busy, { 'data-brief-revoke': item.id }))))
}

function useOpinionPanel(React, caseId, api) {
  const { useState } = React
  const [payload, setPayload] = useState('{"facts":[],"issues":[],"analyses":[],"legal_basis":[],"recommendations":[]}')
  const [result, setResult] = useState(null)
  const [doc, setDoc] = useState(null)
  const { busy, error, notice, setError, setNotice, act } = useAsyncAction(useState)
  const openDocument = async documentId => {
    const value = await docsRequest('/documents/get?id=' + encodeURIComponent(documentId))
    setDoc(value.document || null)
    return value.document
  }
  const loadFromBrief = async () => {
    setError(''); setNotice('')
    try {
      const content = (await api('/analysis/briefing', { caseId, action: 'read' })).briefing?.content
      const facts = content?.summary ? [{ text: content.summary, confirmed: true }] : []
      const issues = (content?.sections || []).slice(0, 5).map(s => ({ title: s.title, description: (s.points || []).join('；'), confirmed: false }))
      setPayload(JSON.stringify({ facts, issues, legal_basis: [], analyses: [], recommendations: [] }, null, 2))
      setNotice('已从当前简报载入候选输入（未确认项会作为缺口明示，不冒充已核）')
    } catch (e) { setError(e.message) }
  }
  const generate = async () => {
    let confirmedInputs
    try { confirmedInputs = JSON.parse(payload) } catch { setError('已确认输入须为合法 JSON'); return }
    setDoc(null)
    await act(async () => {
      const value = await api('/analysis/opinion', { caseId, confirmedInputs })
      setResult(value)
      return { value, opened: await openDocument(value.documentId) }
    }, ({ value, opened }) => opened ? ('已生成并打开文书 ' + opened.id + ' v' + opened.revision + '（仅按已确认输入组稿，法律依据未核验）')
      : ('已生成结构化法律报告 ' + value.documentId + ' v' + value.revision))
  }
  return { payload, setPayload, busy, error, notice, result, doc, openDocument, loadFromBrief, generate, setError }
}

function renderOpinionPanel(h, s) {
  return h('section', { 'data-opinion-panel': true, 'aria-label': '结构化法律分析报告', style: BOX },
    h('h3', null, '结构化法律分析报告'),
    h('p', null, '仅按已确认输入组稿；缺法源/未确认输入在草稿缺口清单明示，不把标题齐全说成法律已核。'),
    h('textarea', { 'aria-label': '已确认输入 JSON', rows: 4, style: { ...CTRL, width: '100%' }, value: s.payload, onChange: e => s.setPayload(e.target.value), 'data-opinion-input': true }),
    h('div', { style: rowStyle },
      btn(h, '从简报载入已确认输入', s.loadFromBrief, s.busy, { 'data-opinion-load': true }),
      btn(h, '生成结构化报告', s.generate, s.busy, { 'data-opinion-button': true })),
    s.error && h('p', { role: 'alert', 'data-opinion-error': true }, s.error),
    s.notice && h('p', { role: 'status', 'data-opinion-notice': true }, s.notice),
    s.result && h('div', { 'data-opinion-result': s.result.documentId },
      h('p', null, '文书 ' + s.result.documentId + ' · 版本 v' + s.result.revision + ' · 源 revision ' + s.result.source?.sourceRevision),
      h('p', null, '缺口 ' + (s.result.gaps?.length || 0) + ' 项' + ((s.result.gaps || []).length ? '：' + s.result.gaps.map(g => g.kind + (g.issue ? '(' + g.issue + ')' : '')).join('、') : '')),
      btn(h, '打开生成文书', () => s.openDocument(s.result.documentId).catch(e => s.setError(e.message)), s.busy, { 'data-opinion-open': true })),
    s.doc && h('article', { 'data-opinion-document': s.doc.id, style: { borderTop: '1px solid var(--ds-border)', paddingTop: 8 } },
      h('strong', null, s.doc.title + ' · v' + s.doc.revision),
      h('pre', { style: { whiteSpace: 'pre-wrap', maxHeight: 260, overflow: 'auto' } }, s.doc.content)))
}

export function createBriefTools(React) {
  function BriefCorrection({ caseId, api }) {
    return renderBriefCorrection(React.createElement, useBriefCorrection(React, caseId, api))
  }
  function OpinionButton({ caseId, api }) {
    return renderOpinionPanel(React.createElement, useOpinionPanel(React, caseId, api))
  }
  return { BriefCorrection, OpinionButton }
}
