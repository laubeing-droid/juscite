/* P03-W14（A0953/A1220）：案件简报更正链面板与结构化报告按钮（只追加本包组件，不改前包组件）。 */
export function createBriefTools(React) {
const { createElement: h, useState, useEffect, useCallback } = React
const box = { border: '1px solid var(--ds-border)', borderRadius: 8, padding: 12, margin: '10px 0', overflowWrap: 'anywhere' }
const row = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '6px 0' }
const control = { font: 'inherit', border: '1px solid var(--ds-border)', borderRadius: 6, padding: '6px 8px', minHeight: 32 }
const btn = (label, onClick, disabled = false, more = {}) => h('button', { type: 'button', onClick, disabled, style: { ...control, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.55 : 1 }, ...more }, label)
const SOURCE_KINDS = [['source_fact', '资料原文'], ['statement', '当事人陈述'], ['court_finding', '裁判认定'], ['counsel_judgment', '律师判断']]
const STATUS_LABEL = { active: '当前生效', superseded: '已被后续替代', revoked: '已撤销' }

function BriefCorrection({ caseId, api }) {
  const [brief, setBrief] = useState(null)
  const [edits, setEdits] = useState({ headRevision: 0, chain: [], edits: [] })
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const load = useCallback(async () => {
    try {
      const briefRead = await api('/analysis/briefing', { caseId, action: 'read' })
      setBrief(briefRead.briefing || null)
      const list = await api('/brief-edits/list?caseId=' + encodeURIComponent(caseId))
      setEdits(list)
    } catch (e) { setError(e.message) }
  }, [api, caseId])
  useEffect(() => { setBrief(null); setEditing(null); setError(''); setNotice(''); void load() }, [load])
  async function run(task, message) {
    setBusy(true); setError(''); setNotice('')
    try {
      const value = await task()
      setNotice(typeof message === 'function' ? message(value) : message)
      await load()
      return value
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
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
  const points = []
  for (const [i, section] of (brief?.content?.sections || []).entries()) {
    for (const [j, point] of (section.points || []).entries()) {
      points.push({ fieldPath: 'sections[' + i + '].points[' + j + ']', label: section.title + ' · 条目 ' + (j + 1), text: typeof point === 'string' ? point : String(point?.text || '') })
    }
  }
  const timeline = Array.isArray(brief?.content?.timeline) ? brief.content.timeline : []
  const editForm = fieldPath => h('div', { 'data-brief-edit-form': fieldPath, style: { ...box, background: 'var(--ds-panel)' } },
    h('textarea', { 'aria-label': '修改后的内容', value: editing.value, rows: 2, style: { ...control, width: '100%' }, onChange: e => setEditing({ ...editing, value: e.target.value }) }),
    h('input', { 'aria-label': '更正原因', placeholder: '填写更正原因（留痕）', value: editing.reason, style: { ...control, flex: '1 1 200px' }, onChange: e => setEditing({ ...editing, reason: e.target.value }) }),
    h('div', { role: 'radiogroup', 'aria-label': '更正来源' }, SOURCE_KINDS.map(([value, label]) =>
      h('label', { key: value, style: { marginRight: 10 } }, h('input', { type: 'radio', name: 'brief-source', checked: editing.sourceKind === value, onChange: () => setEditing({ ...editing, sourceKind: value }) }), label))),
    btn('提交更正', submit, busy || !editing.value.trim() || !editing.reason.trim(), { 'data-brief-submit': true }),
    btn('取消', () => setEditing(null), busy))
  return h('section', { 'data-brief-correction': true, 'aria-label': '案件简报更正链', style: box },
    h('h3', null, '案件简报更正链'),
    h('p', null, '仅对简报条目留痕更正；每条须选来源并填写原因。原上下文随链保存，撤销不覆盖后续改动。'),
    error && h('p', { role: 'alert', 'data-brief-error': true }, error),
    notice && h('p', { role: 'status', 'data-brief-notice': true }, notice),
    !brief && h('p', null, '尚无案件简报，可先在简报卡生成。'),
    brief && h('p', { 'data-brief-id': brief.id }, '当前简报 ' + brief.id + ' · 更正链版本 v' + edits.headRevision),
    points.map(item => h('div', { key: item.fieldPath, 'data-brief-item': item.fieldPath, style: row },
      h('span', { style: { flex: '1 1 240px' } }, item.label + '：' + item.text),
      btn('更正', () => setEditing({ fieldPath: item.fieldPath, value: item.text, reason: '', sourceKind: 'source_fact' }), busy || !brief, { 'data-brief-edit': item.fieldPath }))),
    timeline.map(item => h('div', { key: item.id, 'data-brief-timeline-fact': item.id, style: row },
      h('span', { style: { flex: '1 1 240px' } }, '事实 ' + item.id + ' · ' + (item.dateOrPeriod || '') + ' · ' + (item.event || '')),
      btn('更正事件', () => setEditing({ fieldPath: 'timeline[' + item.id + '].event', value: item.event || '', reason: '', sourceKind: 'source_fact' }), busy || !brief, { 'data-brief-timeline-edit': item.id }))),
    editing && editForm(editing.fieldPath),
    h('h4', null, '更正链视图'),
    (edits.chain || []).length === 0 && h('p', null, '暂无更正记录。'),
    (edits.chain || []).map(item => h('article', { key: item.id, 'data-brief-chain-item': item.id, 'data-brief-status': item.status, style: { borderTop: '1px solid var(--ds-border)', padding: '8px 0' } },
      h('strong', null, '[' + (STATUS_LABEL[item.status] || item.status) + ']'),
      h('span', null, ' ' + (item.sourceLabel || item.sourceKind) + ' · ' + item.fieldPath + ' · ' + item.reason),
      h('p', { 'data-brief-before': true }, '原上下文：' + item.oldValue + ' → ' + item.newValue),
      item.contextBefore?.sectionTitle && h('small', null, '所在小节：' + item.contextBefore.sectionTitle + ' · '),
      h('small', null, (item.operator ? '操作者 ' + item.operator + ' · ' : '') + new Date(item.createdAt).toLocaleString()),
      item.status !== 'revoked' && btn('撤销', () => revoke(item), busy, { 'data-brief-revoke': item.id }))))
}

async function docsRequest(path, body) {
  const request = window.jusciteRuntimeRequest || window.dsGui.runtimeRequest
  const response = await request('/v1/dsh/plugin-api/api/juscite-docs' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  let result
  try { result = JSON.parse(response.body || '{}') } catch { throw new Error('文书服务未返回可读响应') }
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : result.error?.message || result.message || '文书服务操作未完成')
  return result
}

function OpinionButton({ caseId, api }) {
  const [payload, setPayload] = useState('{"facts":[],"issues":[],"analyses":[],"legal_basis":[],"recommendations":[]}')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [result, setResult] = useState(null)
  const [doc, setDoc] = useState(null)
  const openDocument = async documentId => {
    const value = await docsRequest('/documents/get?id=' + encodeURIComponent(documentId))
    setDoc(value.document || null)
    return value.document
  }
  const loadFromBrief = async () => {
    setError(''); setNotice('')
    try {
      const read = await api('/analysis/briefing', { caseId, action: 'read' })
      const content = read.briefing?.content
      const facts = content?.summary ? [{ text: content.summary, confirmed: true }] : []
      const issues = (content?.sections || []).slice(0, 5).map(section => ({ title: section.title, description: (section.points || []).join('；'), confirmed: false }))
      setPayload(JSON.stringify({ facts, issues, legal_basis: [], analyses: [], recommendations: [] }, null, 2))
      setNotice('已从当前简报载入候选输入（未确认项会作为缺口明示，不冒充已核）')
    } catch (e) { setError(e.message) }
  }
  const generate = async () => {
    let confirmedInputs
    try { confirmedInputs = JSON.parse(payload) } catch { setError('已确认输入须为合法 JSON'); return }
    setBusy(true); setError(''); setNotice(''); setDoc(null)
    try {
      const value = await api('/analysis/opinion', { caseId, confirmedInputs })
      setResult(value)
      const opened = await openDocument(value.documentId)
      setNotice(opened ? ('已生成并打开文书 ' + opened.id + ' v' + opened.revision + '（仅按已确认输入组稿，法律依据未核验）')
        : ('已生成结构化法律报告 ' + value.documentId + ' v' + value.revision))
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return h('section', { 'data-opinion-panel': true, 'aria-label': '结构化法律分析报告', style: box },
    h('h3', null, '结构化法律分析报告'),
    h('p', null, '仅按已确认输入组稿；缺法源/未确认输入在草稿缺口清单明示，不把标题齐全说成法律已核。'),
    h('textarea', { 'aria-label': '已确认输入 JSON', rows: 4, style: { ...control, width: '100%' }, value: payload, onChange: e => setPayload(e.target.value), 'data-opinion-input': true }),
    h('div', { style: row },
      btn('从简报载入已确认输入', loadFromBrief, busy, { 'data-opinion-load': true }),
      btn('生成结构化报告', generate, busy, { 'data-opinion-button': true })),
    error && h('p', { role: 'alert', 'data-opinion-error': true }, error),
    notice && h('p', { role: 'status', 'data-opinion-notice': true }, notice),
    result && h('div', { 'data-opinion-result': result.documentId },
      h('p', null, '文书 ' + result.documentId + ' · 版本 v' + result.revision + ' · 源 revision ' + result.source?.sourceRevision),
      h('p', null, '缺口 ' + (result.gaps?.length || 0) + ' 项' + ((result.gaps || []).length ? '：' + result.gaps.map(g => g.kind + (g.issue ? '(' + g.issue + ')' : '')).join('、') : '')),
      btn('打开生成文书', () => openDocument(result.documentId).catch(e => setError(e.message)), busy, { 'data-opinion-open': true })),
    doc && h('article', { 'data-opinion-document': doc.id, style: { borderTop: '1px solid var(--ds-border)', paddingTop: 8 } },
      h('strong', null, doc.title + ' · v' + doc.revision),
      h('pre', { style: { whiteSpace: 'pre-wrap', maxHeight: 260, overflow: 'auto' } }, doc.content)))
}
return { BriefCorrection, OpinionButton }
}
