// Local CaseBriefCard component (removes cross-plugin import from ../../legal/client/casebrief-card.js).
import React from 'react'

const h = React.createElement
const BTN = 'rounded-md border border-ds-border px-2 py-1 disabled:opacity-60'
const FLD = 'rounded-md border border-ds-border bg-ds-surface px-2 py-1'

function renderBriefArticle(brief, onInsert, setStatus) {
  return h(
    'article',
    null,
    h('p', null, brief.sourceVersion.title, ' · r', brief.sourceVersion.revision),
    ...Object.entries(brief.sections).map(([name, text]) => h('p', { key: name }, h('strong', null, name), ' ', text)),
    onInsert && h('button', {
      type: 'button', className: BTN,
      onClick: () => Promise.resolve().then(() => onInsert(brief)).catch((e) => setStatus(e.message)),
    }, '插入到光标'),
  )
}

function useCaseBriefState(request) {
  const [form, setForm] = React.useState({ citation: '', sourceRef: '', jurisdiction: 'US', model: '', sourceConsent: false, modelConsent: false })
  const [matched, setMatched] = React.useState(null)
  const [brief, setBrief] = React.useState(null)
  const [status, setStatus] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const session = React.useRef(null), active = React.useRef(null)
  const cancelCurrent = React.useCallback(() => {
    const task = active.current; active.current = null
    task?.controller.abort()
    if (task?.generating) request('casebrief/cancel', task.input).catch((e) => setStatus(e.message))
  }, [request])
  React.useEffect(() => cancelCurrent, [cancelCurrent])
  const update = (key, value) => {
    cancelCurrent()
    if (['citation', 'sourceRef', 'sourceConsent', 'jurisdiction'].includes(key)) setMatched(null)
    setBrief(null); setBusy(false); setStatus('')
    setForm((cur) => ({ ...cur, [key]: value }))
  }
  const loadCaseBrief = async (generating) => {
    cancelCurrent(); setBusy(true); setStatus(''); setBrief(null)
    if (!generating) setMatched(null)
    const controller = new AbortController()
    session.current ??= crypto.randomUUID()
    const input = { ...form, sessionId: session.current, requestId: crypto.randomUUID() }
    const task = { controller, input, generating }
    active.current = task
    try {
      const value = await request(generating ? 'casebrief/generate' : 'casebrief/lookup', input)
      if (active.current !== task || controller.signal.aborted) return
      if (generating) setBrief(value); else setMatched(value)
    } catch (e) { if (active.current === task) setStatus(e.message) }
    finally { if (active.current === task) { active.current = null; setBusy(false) } }
  }
  return { form, matched, brief, status, busy, setBusy, setStatus, cancelCurrent, update, loadCaseBrief }
}

export function CaseBriefCard({ request, onInsert }) {
  const s = useCaseBriefState(request)
  const input = (key, label) => h('label', null, label, h('input', { className: FLD, value: s.form[key], onChange: (e) => s.update(key, e.target.value) }))
  const consent = (key, label) => h('label', null, h('input', { type: 'checkbox', checked: s.form[key], onChange: (e) => s.update(key, e.target.checked) }), label)
  return h('section', null, h('h2', null, '案例简报'),
    h('label', null, '法域', h('select', { value: s.form.jurisdiction, onChange: (e) => s.update('jurisdiction', e.target.value) }, ...['US', 'EU', 'CN'].map((d) => h('option', { key: d }, d)))),
    input('citation', '案例引注'), input('sourceRef', '选定原文（文书编号@版本）'),
    consent('sourceConsent', '我有权使用选定版本的案例原文'),
    h('button', { type: 'button', className: BTN, disabled: s.busy || !s.form.sourceConsent, onClick: () => s.loadCaseBrief(false) }, '定位引注'),
    s.matched && h('p', null, s.matched.sourceVersion.title, ' · r', s.matched.sourceVersion.revision, ' · 原文偏移 ', s.matched.sourceVersion.offset, s.matched.generationAvailable ? '' : ' · 严格结构化输出不可用'),
    input('model', '生成模型'), consent('modelConsent', '同意将选定原文用于本次生成'),
    h('button', { type: 'button', className: BTN, disabled: s.busy || !s.matched?.generationAvailable || !s.form.modelConsent || !s.form.model, onClick: () => s.loadCaseBrief(true) }, '生成简报'),
    s.busy && h('button', { type: 'button', className: BTN, onClick: () => { s.cancelCurrent(); s.setBusy(false); s.setStatus('已取消') } }, '取消'),
    s.status && h('p', { role: 'status' }, s.status),
    s.brief && renderBriefArticle(s.brief, onInsert, s.setStatus))
}
