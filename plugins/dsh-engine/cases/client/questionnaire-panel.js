import { many, media, validate } from '../question-types.js'
import { daNewEditor, daStartNewSearch, undo } from './vendor/docassemble/cm6.js'
import { InterviewTablePanel, MlTrainingPanel } from './questionnaire-tools.js'
import { InterviewAuthoringPanel } from './interview-authoring.js'
import { base64ToBytes, readFileBase64 } from './helpers/client-io.js'

const React = require('react')
const { useState, useEffect } = React
const h = React.createElement
const row = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBlock: 10 }
const show = value => value == null ? '未填' : typeof value === 'boolean' ? value ? '是' : '否' : String(value)
const selected = async file => ({ name: file.name, base64: await readFileBase64(file, 4500000, '请选非空文件，每件最多 4.5 MB', undefined, true) })

function FieldControl({ f, value, set, error }) {
  const t = f.datatype
  const attrs = { 'aria-label': f.label || f.key, style: { padding: 6, minWidth: 180 } }
  if (media(t)) return h('input', { ...attrs, type: 'file', multiple: many(t),
    ...(['camera', 'user', 'environment'].includes(t) ? { accept: 'image/*', capture: t === 'camera' ? 'environment' : t } : {}),
    onChange: e => { const files = Array.from(e.target.files); set(Promise.all(files.map(selected)).then(rows => many(t) ? rows : rows[0], e => { error(e); return e })) } })
  if (t === 'settrue') return h('input', { ...attrs, type: 'checkbox', checked: value === true, onChange: e => set(e.target.checked) })
  const choices = t === 'boolean' || t === 'threestate' ? [{ label: '是', value: f.sign !== -1 }, { label: '否', value: f.sign === -1 },
    ...t === 'threestate' ? [{ label: '不确定', value: null }] : []] : f.choices
  if (choices) {
    if (many(t) || ['radio', 'object_radio'].includes(t)) return h('span', null, choices.map(c =>
      h('label', { key: c.value }, h('input', { type: many(t) ? 'checkbox' : 'radio', name: f.key,
        checked: many(t) ? !!value?.includes(c.value) : value === c.value,
        onChange: e => set(!many(t) ? c.value : e.target.checked ? [...(value || []), c.value] : value.filter(v => v !== c.value)) }), c.label)))
    return h('select', { ...attrs, value: choices.findIndex(c => c.value === value), onChange: e => set(choices[e.target.value]?.value) },
      h('option', { value: -1 }, '请选择'), choices.map((c, i) => h('option', { key: i, value: i }, c.label)))
  }
  const type = ({ date: 'date', datetime: 'datetime-local', time: 'time', email: 'email', password: 'password', range: 'range' })[t] || 'text'
  return h('span', null, h(t === 'area' ? 'textarea' : 'input', { ...attrs, type, value: value ?? '', onChange: e => set(e.target.value),
    min: f.min, max: f.max, step: f.step, maxLength: f.maxlength ? Number(f.maxlength) : undefined,
    inputMode: ['integer', 'number', 'currency'].includes(t) ? 'decimal' : undefined }), t === 'range' && show(value))
}

function ReviewList({ items, act, button }) {
  return h('table', { style: { width: '100%', textAlign: 'left' } }, h('tbody', null, items.map((r, i) =>
    h('tr', { key: i }, h('th', null, r.label), h('td', null, r.reason || show(r.value)),
      h('td', null, r.extras && button(r.remove != null ? '删除此项' : '修改', () => act(r.extras.action)))))))
}

const languages = { zh: '中文', en: 'English', es: 'Español', de: 'Deutsch' }
const requestKey = () => crypto.getRandomValues(new Uint32Array(4)).join('-')

function AuthorEditor({ initial, post, run, btn, download, busy, close }) {
  const [revision, setRevision] = useState(initial.definitionRevision)
  const [target, setTarget] = useState('en'), [readOnly, lock] = useState(false)
  const [notice, report] = useState(''), [term, search] = useState('')
  const editors = React.useRef({}), container = React.useRef(null)
  useEffect(() => {
    const views = editors.current
    for (const mode of ['yaml', 'python']) {
      const parent = container.current.querySelector('[data-mode="' + mode + '"]')
      const bundle = daNewEditor(parent, initial[mode], mode === 'python' ? 'py' : 'yaml', 'default', true)
      bundle.ev.contentDOM.setAttribute('aria-label', mode + ' 草稿'); views[mode] = bundle
    }
    return () => { for (const view of Object.values(views)) view.ev.destroy(); editors.current = {} }
  }, [initial])
  const call = (op, data = {}) => post(op, { definition: initial.definition, expectedDefinitionRevision: revision, requestId: requestKey(), ...data })
  const saved = r => {
    if (r.errors) { report(r.errors.map(x => '第 ' + x.row + ' 行 · ' + x.reason).join('\n')); return }
    setRevision(r.definitionRevision)
    report('已保存定义 ' + r.definitionRevision + '。当前会话保留旧版，重新开始才使用新译本。')
  }
  return h('section', { ref: container, 'aria-label': '问卷作者区' },
    h('h4', null, '问卷作者区 · 最新定义 ' + revision),
    h('p', null, '只保存草稿，YAML 和 Python 不会执行。翻译使用随包问卷原文。'),
    h('style', null, '.question-code{max-height:18rem;overflow:auto;border:1px solid #8886}.question-code.cm-full-screen{position:fixed;inset:0;max-height:none;z-index:10000;background:Canvas;color:CanvasText}'),
    h('div', { style: row }, h('input', { 'aria-label': '查找内容', placeholder: '查找内容', value: term, onChange: e => search(e.target.value) }),
      btn(readOnly ? '恢复编辑' : '切为只读', () => { for (const v of Object.values(editors.current)) readOnly ? v.enable() : v.disable(); lock(!readOnly) })),
    ['yaml', 'python'].map(mode => h('div', { key: mode },
      h('div', { style: row }, h('strong', null, mode === 'yaml' ? 'YAML' : 'Python'),
        btn('查找 ' + mode, () => daStartNewSearch(editors.current[mode].ev, term), !term),
        btn('撤销 ' + mode, () => undo(editors.current[mode].ev), readOnly)),
      h('div', { 'data-mode': mode, className: 'question-code' }))),
    h('div', { style: row }, btn('保存草稿', () => run(async () => {
      saved(await call('definitions/save', Object.fromEntries(Object.entries(editors.current).map(([key, bundle]) => [key, bundle.ev.state.doc.toString()]))))
    }), readOnly), btn('关闭作者区', close)),
    h('div', { style: row }, h('select', { 'aria-label': '翻译目标语言', value: target, disabled: busy, onChange: e => setTarget(e.target.value) },
      ['en', 'es', 'de'].map(code => h('option', { key: code, value: code }, languages[code]))),
      btn('导出翻译工作簿', () => run(async () => download(await call('translation_export', { language: target })))),
      h('label', null, '导入译文并生成新版 ', h('input', { type: 'file', accept: '.xlsx', disabled: busy, onChange: e => {
        const file = e.target.files[0]; e.target.value = ''
        if (file) run(async () => saved(await call('translation_import', { language: target, ...await selected(file) })))
      } }))),
    notice && h('p', { role: 'status', style: { whiteSpace: 'pre-wrap' } }, notice))
}

function DocassembleBar({ current, author, setAuthor, busy, btn, update, post, run, download }) {
  return h('div', null,
    h('div', { style: row }, h('label', null, '问卷语言 ', h('select', { value: current.locale?.language || 'zh', disabled: busy, onChange: e => update('set_language', { language: e.target.value }) },
      Object.entries(languages).map(([code, label]) => h('option', { key: code, value: code }, label)))),
      !author && btn('问卷作者区', () => run(async () => setAuthor(await post('author', { requestId: requestKey(), definition: current.definition }))))),
    current.locale?.fallback && h('p', null, current.locale.fallback),
    current.locale?.translated === false && h('p', null, '当前定义没有该语言译文，显示原文。'),
    h('p', { style: { color: 'var(--ds-text-muted)' } }, '作者侧包导出入口：问卷项目包导出（受控 ZIP）由作者区项目/包清单负责，本面板不提供导出界面。'),
    Object.entries(current.locale?.amounts || {}).map(([key, v]) => h('p', { key }, (key === 'fee' ? '费用' : '收入') + ' · ' + v.raw + ' ' + v.currency + ' · ' + v.display + '（未换汇）')),
    author && h(AuthorEditor, { initial: author, post, run, btn, download, busy, close: () => setAuthor(null) }))
}

function CaseFormTools({ current, migration, templates, T, selectedDocs, L, suggestions, G, Grant, screen, caseId, btn, update, run, get, post, M }) {
  return h('div', null, btn('预览定义更新', () => update('migrate')),
    migration && h('div', null, h('p', null, '删除、类型变化或需重填字段：' + (migration.diff.map(d => d.key).join('、') || '无')),
      btn('确认迁移至 ' + migration.version, () => update('migrate', { confirmVersion: migration.version }))),
    btn('选择两份文书提取候选', () => run(async () => T(await get('templates')))),
    templates && h('div', { style: row }, templates.documents.map(d => h('label', { key: d.id }, h('input', { type: 'checkbox',
      checked: selectedDocs.some(i => i.id === d.id), onChange: e => { L(e.target.checked ? [...selectedDocs, d] : selectedDocs.filter(i => i.id !== d.id)); G([]) } }), d.title + ' v' + d.revision)),
      btn('授权 AI 读取两份文书的候选', () => run(async () => {
        const r = await post('suggest', { documents: selectedDocs, shareCandidates: true })
        G(r.candidates); Grant(r.token)
        M('仅限当前受控回合手动提供给 interview_suggest，两分钟内一次有效 · ' + JSON.stringify({ caseId, sessionId: current.sessionId, expectedRevision: current.revision, token: r.token }))
      }), selectedDocs.length !== 2),
      btn('本地提取', () => run(async () => G((await post('suggest', { documents: selectedDocs })).candidates)), selectedDocs.length !== 2)),
    suggestions.map((c, i) => h('p', { key: i }, c.key + '：' + c.value + ' · ' + c.documentId + ' v' + c.revision + ' 第 ' + c.line + ' 行 ',
      btn('确认此值', () => update('accept', { ...c, confirm: true, documents: selectedDocs }), screen.fields[0]?.key !== c.key))))
}

function ActiveSessionView({ current, screen, answers, A, history, H, material, Material, evidence, grant, Grant, role, Role, migration, templates, T, selectedDocs, L, suggestions, G, busy, btn, update, run, get, post, download, send, useSnapshot, error, M, R, caseId, api }) {
  return h('div', null,
    h('p', null, current.title + ' · 定义 ' + current.version + ' · 第 ' + current.revision + ' 版'),
    h('h4', null, screen.title), screen.subtitle && h('p', { style: { whiteSpace: 'pre-wrap' } }, screen.subtitle),
    h('div', { style: { display: 'flex', justifyContent: 'flex-end' } },
      h(SpeakButton, { api, sessionId: current.sessionId, questionRevision: current.revision, phrase: [screen.title, screen.subtitle || ''].filter(Boolean).join(' ') })),
    screen.fields.map(f => h('div', { key: f.key, style: row }, h('span', null, (f.label || screen.title) + (f.required ? ' *' : '')),
      h(FieldControl, { f, value: answers[f.key], set: v => A(a => ({ ...a, [f.key]: v })), error }))),
    current.table ? h(InterviewTablePanel, { current, btn, update, run, post, download, busy, requestKey }) : screen.review && h(ReviewList, { items: screen.review, act: token => update('action', { token }), button: btn }),
    current.deleted?.length > 0 && h('details', null, h('summary', null, '查看已删除原行'), current.deleted.map(r => h('p', { key: r.rowItemId }, '删除前 v' + r.revision + ' · ' + r.name + ' · ' + r.address))),
    h(MlTrainingPanel, { current, btn, busy, post, run, update, download, requestKey, R, answers }),
    h('div', { style: row }, btn('回退', () => update('back'), !current.canBack),
      !screen.complete && btn(screen.kind === 'review' ? (screen.resume ? '继续访谈' : '确认完成') : '保存并继续', send),
      screen.complete && btn('下载事实表', () => run(async () => download(await post('sessions/download')))),
      screen.complete && btn('确认另存文书', () => run(async () => { await post('save', { confirm: true }); useSnapshot(await get('sessions/list', { sessionId: current.sessionId })); M('已存入本案文书') }))),
    screen.kind === 'review' && h('select', { 'aria-label': '确认材料锚', value: material, onChange: e => Material(e.target.value) },
      h('option', { value: '' }, '可选 · 对照本案材料'), evidence.filter(e => e.sha256).map(e => h('option', { key: e.id, value: e.id }, e.name))),
    current.evidence && btn('取回对照材料 ' + current.evidence.name, () => run(async () => download(await post('file', { evidenceId: current.evidence.id })))),
    grant && btn('撤销本次候选授权', () => run(async () => { await post('stop', { token: grant }); Grant(null); M('已撤销') })),
    current.files.map(f => btn('取回 ' + f.name, () => run(async () => download(await post('file', { fileId: f.id, revision: current.revision }))), false, f.id)),
    Object.keys(current.source || {}).map(key => btn('核对 ' + key + ' 的文书原行', () => run(async () => { const s = await post('source', { key }); M(s.title + ' v' + s.revision + ' 第 ' + s.line + ' 行 · ' + s.text) }), false, key)),
    current.documents.map(d => h('p', { key: d.basis }, '文书 ' + d.document_id + ' · 依据第 ' + d.basis + ' 版' + (d.stale ? ' · 已过期' : ''))),
    screen.complete && h('div', { style: row }, h('select', { 'aria-label': '主体角色', value: role, onChange: e => Role(e.target.value) },
      ['party', '原告', '被告', '第三人'].map(r => h('option', { key: r, value: r }, r === 'party' ? '一般当事人' : r))),
      Object.keys(current.answers).filter(k => k === 'name' || k.endsWith('.name.text')).map(key => btn('确认新增主体 ' + current.answers[key], () => update('party', { key, role, confirm: true }), false, key))),
    current.definition.startsWith('case_form:') && h(CaseFormTools, { current, migration, templates, T, selectedDocs, L, suggestions, G, Grant, screen, caseId, btn, update, run, get, post, M }),
    h('div', { style: row }, '查看历史版本', h('select', { 'aria-label': '查看历史版本', value: history?.revision || '', onChange: e => { const rev = e.target.value; if (!rev) H(null); else run(async () => H(await get('history', { sessionId: current.sessionId, revision: rev }))) } },
      h('option', { value: '' }, '选择版本'), Array.from({ length: current.revision }, (_, i) => h('option', { key: i, value: i + 1 }, i + 1)))),
    history && history.files.map(f => btn('取回旧版 ' + f.name, () => run(async () => download(await post('file', { fileId: f.id, revision: history.revision }))), false, f.id)),
    history && h('pre', { style: { whiteSpace: 'pre-wrap' } }, JSON.stringify(history.answers, null, 2)),
    h(RunDetailsPane, { key: 'run-details-' + current.sessionId + ':' + current.revision, api, sessionId: current.sessionId, revision: current.revision }),
    h(ActionWaitscreen, { key: 'jobs-' + current.sessionId, api, sessionId: current.sessionId, revision: current.revision }),
    h(ChatPane, { key: 'chat-' + current.sessionId, api, sessionId: current.sessionId }))
}

export function InterviewsPanel({ api, button, caseId, download, evidence, activeThreadId }) {
  const [defs, D] = useState([]), [sessions, S] = useState([]), [current, C] = useState(), [answers, A] = useState({})
  const [history, H] = useState(), [busy, B] = useState(false), [message, M] = useState(''), [requestId, R] = useState()
  const [templates, T] = useState(), [migration, P] = useState(), [selectedDocs, L] = useState([]), [suggestions, G] = useState([])
  const [material, Material] = useState(''), [grant, Grant] = useState(), [author, setAuthor] = useState(), [role, Role] = useState('party')
  const get = (op, q = {}) => api('/interviews/' + op + '?' + new URLSearchParams({ caseId, ...q }))
  const post = (op, q) => api('/interviews/' + op, { caseId, sessionId: current?.sessionId, expectedRevision: current?.revision ?? 0, ...q })
  const refresh = async () => S((await get('sessions/list')).items), error = e => M(e.message)
  const run = async fn => { M(''); B(true); try { await fn() } catch (e) { error(e) } finally { B(false); R(null) } }
  const useSnapshot = s => { P(null); C(s); H(null); G([]); Material(''); A(Object.fromEntries(s.screen.fields.filter(f => Object.hasOwn(s.answers, f.key)).map(f => [f.key, s.answers[f.key]]))) }
  const update = (op, data = {}) => run(async () => {
    const reqId = requestKey(); R(reqId)
    const next = await post(op, { requestId: reqId, ...data })
    if (next.preview) { P(next); return }
    if (op === 'set_language') { C(next); H(null) } else { setAuthor(null); useSnapshot(next) }
    await refresh()
  })
  const open = sessionId => run(async () => { useSnapshot(await get('sessions/list', { sessionId })); setAuthor(null) })
  useEffect(() => { run(async () => { D((await get('definitions')).items); await refresh() }) }, [caseId])
  const btn = (label, fn, disabled = false, key = label) => button(label, fn, disabled || busy, { key }), screen = current?.screen
  const start = d => btn(d.title + (d.available === false ? '（组件不可用）' : ''), () => update('sessions/start', { expectedRevision: 0, definition: d.id }), d.available === false, d.id)
  const send = async () => {
    try {
      const values = Object.fromEntries(await Promise.all(screen.fields.map(async f => {
        const value = await answers[f.key]
        if (value instanceof Error) throw value
        if (!media(f.datatype)) validate(f, value)
        return [f.key, value]
      })))
      const source = evidence.find(e => e.id === material)
      update('answer', { values, evidence: source && { id: source.id, sha256: source.sha256 } })
    } catch (e) { error(e) }
  }
  return h('section', { 'aria-label': '要素式问卷', style: { padding: 16, border: '1px solid var(--ds-border)', borderRadius: 10, marginBottom: 20 } },
    h('h3', null, '要素式问卷'),
    h(InterviewAuthoringPanel, { FieldControl, caseId, api, button, download, activeThreadId }),
    h('div', { style: row }, defs.map(start), btn('选择文书模板', () => run(async () => T(await get('templates'))))),
    templates && h('div', { style: row }, templates.items.map(start)),
    sessions.length > 0 && h('div', { style: row }, h('strong', null, '继续作答'), sessions.map(s => btn((defs.find(d => d.id === s.definition)?.title || s.definition) + ' · v' + s.revision, () => open(s.id), false, s.id))),
    busy && h('p', { role: 'status' }, '正在处理… ', requestId && button('停止', () => post('stop', { requestId }).catch(error))),
    message && h('p', { role: 'alert' }, message),
    current?.engine === 'docassemble-1.10.18' && h(DocassembleBar, { current, author, setAuthor, busy, btn, update, post, run, download }),
    current && h(ActiveSessionView, { key: current.sessionId + ':' + current.revision, current, screen, answers, A, history, H, material, Material, evidence, grant, Grant, role, Role, migration, templates, T, selectedDocs, L, suggestions, G, busy, btn, update, run, get, post, download, send, useSnapshot, error, M, R, caseId, api }))
}

/* ── P13-W130：问卷域薄补 UI（运行详情/后台动作等待屏/协作消息/朗读）── */
const panelUuid = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function' ? Array.from(crypto.getRandomValues(new Uint8Array(16))) : Array.from({ length: 16 }, () => Math.floor(Math.random() * 256))
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.map(b => b.toString(16).padStart(2, '0')).join('')
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20)
}
const looksLikePath = value => value === '' || /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])*$/.test(value)
const showSerializable = value => Object.hasOwn(value, 'value') ? JSON.stringify(value.value) : '（未定义）'

export function RunDetailsPane({ api, sessionId, revision }) {
  const [open, setOpen] = useState(false), [loading, setLoading] = useState(false)
  const [data, setData] = useState(null), [error, setError] = useState(''), [path, setPath] = useState(''), [pathError, setPathError] = useState('')
  const validPath = looksLikePath(path)
  const query = async withPath => {
    setLoading(true); setError(''); setPathError('')
    try {
      const params = new URLSearchParams({ sessionId })
      if (revision != null) params.set('revision', String(revision))
      if (withPath && path) params.set('path', path)
      setData(await api('/interviews/debug/variables?' + params.toString()))
    } catch (e) { if (withPath) setPathError(e.message); else setError(e.message) } finally { setLoading(false) }
  }
  if (!sessionId) return null
  const toggle = () => { const next = !open; setOpen(next); if (next && !data && !loading) query(false) }
  const variables = data?.variables || {}, known = Object.entries(variables).filter(([, v]) => v.defined), unknown = Object.entries(variables).filter(([, v]) => !v.defined)
  const variableRow = ([name, info]) => h('tr', { key: name }, h('th', { style: { textAlign: 'left' } }, name), h('td', null, showSerializable(info)),
    h('td', null, [info.definedBy ? '定义题 ' + info.definedBy : '', info.mentionedIn?.length ? '引用题 ' + info.mentionedIn.join(',') : '', info.source ? info.source.file + ':' + info.source.line : ''].filter(Boolean).join(' · ')))
  return h('details', { open, onToggle: toggle, 'data-run-details': true, style: { marginBlock: 8 } },
    h('summary', null, '运行详情'), h('p', { style: { color: 'var(--ds-text-muted)' } }, '内部量与密码类字段已排除'),
    error && h('p', { role: 'alert' }, error),
    data && h('div', null,
      h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 } },
        h('div', null, h('h5', null, '已知变量（' + known.length + '）'), h('table', { 'aria-label': '已知变量' }, h('tbody', null, known.map(variableRow)))),
        h('div', null, h('h5', null, '未定义变量（' + unknown.length + '）'), h('table', { 'aria-label': '未定义变量' }, h('tbody', null, unknown.map(variableRow))))),
      h('p', null, '内部量与密码类字段已排除计数：' + (data.internalExcluded ?? 0)),
      h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
        h('input', { 'aria-label': '变量路径', placeholder: 'a.b 或 a.b[0]', value: path, onChange: e => { setPath(e.target.value); setPathError('') } }),
        h('button', { type: 'button', disabled: loading || !validPath, onClick: () => query(true) }, '查询路径'),
        !validPath && h('span', { role: 'alert' }, '仅接受 a.b 或 a.b[0] 只读路径（拒绝调用/赋值表达式）')),
      pathError && h('p', { role: 'alert' }, pathError),
      data?.expression && h('p', { role: 'status' }, '路径 ' + data.expression.path + '：' + (data.expression.defined ? JSON.stringify(data.expression.value) : '未定义'))))
}

export function ActionWaitscreen({ api, sessionId, revision }) {
  const [actionId, setActionId] = useState('interview.notify-prepare')
  const [job, setJob] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!job || job.status !== 'only_running') return
    let cancelled = false
    const timer = setTimeout(async () => {
      try { const next = await api('/interviews/jobs/get?' + new URLSearchParams({ id: job.id })); if (!cancelled) setJob(next) }
      catch (e) { if (!cancelled) setJob({ ...job, status: 'failed', error: e.message }) }
    }, 2000)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [job])
  if (!sessionId) return null
  const labels = { 'interview.notify-prepare': '通知准备', 'interview.export-draft': '导出草稿', 'interview.validate-answers': '校验答案' }
  const start = async () => {
    setBusy(true); setError('')
    try { setJob(await api('/interviews/jobs/start', { sessionId, actionId, params: {}, expectedRevision: revision })) }
    catch (e) { setError(e.message); setJob(null) } finally { setBusy(false) }
  }
  return h('div', { 'data-action-waitscreen': true, style: { marginBlock: 8 } },
    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
      h('select', { 'aria-label': '后台动作', value: actionId, onChange: e => setActionId(e.target.value), disabled: busy },
        Object.entries(labels).map(([id, label]) => h('option', { key: id, value: id }, label))),
      h('button', { type: 'button', disabled: busy, onClick: start }, '启动后台动作')),
    error && h('p', { role: 'alert' }, error),
    job && h('div', { role: 'status', 'data-job-status': job.status },
      h('strong', null, '等待屏：' + (labels[job.actionId] || job.actionId) + '（' + (job.waitscreen ? 'waitscreen only_running' : job.status) + '）'),
      job.status === 'only_running' && h('p', null, '动作执行中，每 2 秒轮询任务状态…'),
      job.status === 'ready' && h('pre', { style: { whiteSpace: 'pre-wrap' } }, JSON.stringify(job.result)),
      job.status === 'failed' && h('p', { role: 'alert' }, job.error || '动作失败'),
      job.stale && h('p', { 'data-stale': true }, 'stale · 会话版本已变化（当前第 ' + job.sessionRevision + ' 版），结果为旧版本候选')))
}

export function ChatPane({ api, sessionId, role }) {
  const [items, setItems] = useState([]), [pending, setPending] = useState([])
  const [draft, setDraft] = useState(''), [error, setError] = useState(''), [serverRole, setRole] = useState(role || '')
  const cursor = React.useRef('')
  useEffect(() => {
    if (!sessionId) return
    let stopped = false, timer
    cursor.current = ''; setItems([]); setPending([]); setRole(role || ''); setError('')
    const tick = async () => {
      try {
        const params = new URLSearchParams({ sessionId })
        if (cursor.current) params.set('after', cursor.current)
        const res = await api('/interviews/chat/list?' + params.toString())
        if (stopped) return
        if (res.role) setRole(res.role)
        if (res.after) cursor.current = res.after
        if (res.items?.length) {
          setItems(old => { const seen = new Set(old.map(m => m.id)); return [...old, ...res.items.filter(m => !seen.has(m.id))] })
          setPending(old => old.filter(p => !res.items.some(m => m.clientMessageId === p.clientMessageId)))
        }
      } catch (e) { if (!stopped) setError(e.message) }
      if (!stopped) timer = setTimeout(tick, 3000)
    }
    tick()
    return () => { stopped = true; clearTimeout(timer) }
  }, [sessionId])
  const readonly = serverRole === 'observer'
  const send = async () => {
    const text = draft.trim()
    if (!text || readonly) return
    const clientMessageId = panelUuid()
    setDraft(''); setError(''); setPending(old => [...old, { clientMessageId, body: text }])
    try { await api('/interviews/chat/post', { sessionId, clientMessageId, body: text }) }
    catch (e) { setPending(old => old.filter(p => p.clientMessageId !== clientMessageId)); setError(e.message); setDraft(text) }
  }
  if (!sessionId) return null
  return h('section', { 'aria-label': '协作消息', 'data-chat-pane': true, style: { marginBlock: 10 } },
    h('h5', null, '协作消息' + (readonly ? ' · 只读观察者' : '')), error && h('p', { role: 'alert' }, error),
    items.length === 0 && pending.length === 0 && h('p', { style: { color: 'var(--ds-text-muted)' } }, '暂无消息'),
    items.map(m => h('p', { key: m.id }, m.actor + '（' + m.role + '）：' + m.body)),
    pending.map(p => h('p', { key: 'pending-' + p.clientMessageId, 'data-pending': true }, p.body + ' · 已提交（待轮询确认）')),
    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
      h('input', { 'aria-label': '消息内容', value: draft, disabled: readonly, placeholder: readonly ? '只读观察者' : '输入消息', onChange: e => setDraft(e.target.value) }),
      h('button', { type: 'button', disabled: readonly || !draft.trim(), onClick: send }, readonly ? '只读观察者' : '发送消息')))
}

export function SpeakButton({ api, sessionId, questionRevision, phrase, language = 'zh-cn', voice = '' }) {
  const [url, setUrl] = useState(''), [loading, setLoading] = useState(false), [error, setError] = useState(''), [unavailable, setUnavailable] = useState('')
  const audio = React.useRef(null), urlRef = React.useRef('')
  const cleanup = () => {
    const el = audio.current
    if (el) { el.pause(); try { el.src = '' } catch {} }
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = '' }
  }
  useEffect(() => { cleanup(); setUrl(''); setUnavailable(''); setError('') }, [questionRevision, sessionId])
  useEffect(() => cleanup, [])
  if (!sessionId) return null
  const speak = async () => {
    if (loading || unavailable) return
    setLoading(true); setError('')
    try {
      const res = await api('/interviews/tts', { sessionId, questionRevision: String(questionRevision), phrase: phrase || '（当前题目）', language: language || 'zh-cn', voice: voice || '' })
      if (res.available === false) { setUnavailable(res.reason || '未配置朗读服务'); return }
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
      urlRef.current = URL.createObjectURL(new Blob([base64ToBytes(res.audioBase64 || '')], { type: res.contentType || 'audio/mpeg' }))
      setUrl(urlRef.current)
    } catch (e) { setError(e.message) } finally { setLoading(false) }
  }
  return h('span', { style: { display: 'inline-flex', gap: 6, alignItems: 'center', 'data-speak-button': true } },
    h('button', { type: 'button', 'aria-label': '朗读本题', disabled: loading || !!unavailable, onClick: speak }, unavailable || (loading ? '朗读中…' : '朗读')),
    error && h('span', { role: 'alert' }, error),
    h('audio', { ref: audio, controls: true, src: url || undefined, 'data-tts-audio': true, style: url ? { height: 32 } : { display: 'none' } }))
}
