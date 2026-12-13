import React from 'react'

const h = React.createElement
const button = 'rounded-md border border-ds-border px-2 py-1 disabled:opacity-60'
const field = 'rounded-md border border-ds-border bg-ds-surface px-2 py-1'

export function CaseBriefCard({ request, onInsert }) {
  const [form, setForm] = React.useState({ citation: '', sourceRef: '', jurisdiction: 'US', model: '', sourceConsent: false, modelConsent: false })
  const [matched, setMatched] = React.useState(null)
  const [brief, setBrief] = React.useState(null)
  const [status, setStatus] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const session = React.useRef(null)
  const active = React.useRef(null)
  const cancelCurrent = React.useCallback(() => {
    const task = active.current
    active.current = null
    task?.controller.abort()
    if (task?.generating) request('casebrief/cancel', task.input).catch(error => setStatus(error.message))
  }, [request])
  React.useEffect(() => cancelCurrent, [cancelCurrent])
  const update = (key, value) => {
    cancelCurrent()
    if (['citation', 'sourceRef', 'sourceConsent', 'jurisdiction'].includes(key)) setMatched(null)
    setBrief(null)
    setBusy(false)
    setStatus('')
    setForm(current => ({ ...current, [key]: value }))
  }
  const loadCaseBrief = async generating => {
    cancelCurrent()
    setBusy(true)
    setStatus('')
    setBrief(null)
    if (!generating) setMatched(null)
    const controller = new AbortController()
    session.current ??= crypto.randomUUID()
    const input = { ...form, sessionId: session.current, requestId: crypto.randomUUID() }
    const task = { controller, input, generating }
    active.current = task
    try {
      const value = await request(generating ? 'casebrief/generate' : 'casebrief/lookup', input)
      if (active.current !== task || controller.signal.aborted) return
      if (generating) setBrief(value)
      else setMatched(value)
    } catch (error) {
      if (active.current === task) setStatus(error.message)
    } finally {
      if (active.current === task) {
        active.current = null
        setBusy(false)
      }
    }
  }
  const input = (key, label) => h('label', null, label,
    h('input', { className: field, value: form[key], onChange: event => update(key, event.target.value) }))
  const consent = (key, label) => h('label', null,
    h('input', { type: 'checkbox', checked: form[key], onChange: event => update(key, event.target.checked) }), label)
  return h('section', null, h('h2', null, '案例简报'),
    h('label', null, '法域', h('select', { value: form.jurisdiction, onChange: event => update('jurisdiction', event.target.value) },
      ...['US', 'EU', 'CN'].map(domain => h('option', { key: domain }, domain)))),
    input('citation', '案例引注'), input('sourceRef', '选定原文（文书编号@版本）'),
    consent('sourceConsent', '我有权使用选定版本的案例原文'),
    h('button', { type: 'button', className: button, disabled: busy || !form.sourceConsent,
      onClick: () => loadCaseBrief(false) }, '定位引注'),
    matched && h('p', null, matched.sourceVersion.title, ' · r', matched.sourceVersion.revision,
      ' · 原文偏移 ', matched.sourceVersion.offset, matched.generationAvailable ? '' : ' · 严格结构化输出不可用'),
    input('model', '生成模型'), consent('modelConsent', '同意将选定原文用于本次生成'),
    h('button', { type: 'button', className: button,
      disabled: busy || !matched?.generationAvailable || !form.modelConsent || !form.model,
      onClick: () => loadCaseBrief(true) }, '生成简报'),
    busy && h('button', { type: 'button', className: button, onClick: () => {
      cancelCurrent(); setBusy(false); setStatus('已取消')
    } }, '取消'),
    status && h('p', { role: 'status' }, status),
    brief && h('article', null, h('p', null, brief.sourceVersion.title, ' · r', brief.sourceVersion.revision),
      ...Object.entries(brief.sections).map(([name, text]) => h('p', { key: name }, h('strong', null, name), ' ', text)),
      onInsert && h('button', { type: 'button', className: button,
        onClick: () => Promise.resolve().then(() => onInsert(brief)).catch(error => setStatus(error.message)) }, '插入到光标')))
}
