import { h, Fragment, useState, useEffect, control, homeRequest, WS_ROOT } from './api.js'
import { privacyMessages, openPrivacyUrl, downloadPrivateBytes, encodePrivateBytes } from './privacy-core.js'

const COMPLIANCE_ERRORS = {
  compliance_not_configured: '尚未接入本产品的合规资源与私有 Python。',
  compliance_runtime_missing: '合规运行资源缺失，请修复本机安装。',
  compliance_current_review_required: '这是一条历史记录，须使用当前引擎重新复核。',
  compliance_task_not_found: '未找到此合规任务。',
  compliance_worker_failed: '本机审查未完成。原始异常未写入工具或日志，请核对本机资源后重新提交。',
}
const COMPLIANCE_STATUS = { pending: '排队中', running: '本机处理中', review_required: '待人工复核签署', completed: '已生成本机产物', failed: '未完成', cancelled: '已取消', historical: '历史记录（只读）' }
const COMPLIANCE_FILES = { report: '审查报告 JSON', report_md: '审查报告 Markdown', remediation: '整改建议', evidence: '证据清单', sdk_pack: 'SDK 核对包', cross_border_pack: '跨境核对包', privacy_pack: '隐私政策核对包', code_suggestions: '代码建议' }

async function complianceRequest(action, body) {
  const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(WS_ROOT + '/compliance/' + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  const value = JSON.parse(response.body)
  if (value.rules?.length && response.status === 413) throw Error('以下条目超过材料或上下文上限，未审查。请拆分后重试。' + value.rules.map(r => r.id + ' (' + r.code + ')').join('、'))
  if (value.error === 'compliance_material_version_changed') throw Error('原件版本已变化，旧任务不能继续。请更新材料及版本后重新执行。')
  if (!response.ok || value.ok === false) throw Error(privacyMessages[value.error] || COMPLIANCE_ERRORS[value.error] || value.error || '合规操作未完成，请核对当前状态。')
  return value
}

function AssessmentDraftForm({ a, draft, setDraft, busy, call, btn }) {
  const field = (key, label, type = 'text', required = true) => h('label', null, label,
    h(type === 'textarea' ? 'textarea' : 'input', {
      'aria-label': label, name: key, required, disabled: busy, value: draft[key],
      onChange: e => setDraft({ ...draft, [key]: e.target.value }), ...(type === 'textarea' ? { rows: 3, autoFocus: key === 'text' } : { type }),
    }))
  return h('form', {
    'aria-label': '编辑评估条目',
    onSubmit: async e => { e.preventDefault(); if (await call(draft.action, draft)) setDraft(null) },
    onKeyDown: e => { if (e.key === 'Escape' && !busy) setDraft(null) },
  }, draft.action === 'remedy'
    ? h(Fragment, null, field('text', '整改措施', 'textarea'), field('owner', '负责人'), field('due', '截止日期', 'date'), field('evidenceId', '实际完成证据文书 ID（选填）', 'text', false), field('opinion', '复核意见', 'textarea', false))
    : h(Fragment, null, field('text', draft.kind === 'rules' ? '规则条款' : '待回答问题', 'textarea'),
      a.materials.map((m, i) => h('label', { key: m.id }, h('input', { type: 'checkbox', disabled: busy || i === 0, checked: draft.documentIds.includes(m.id), onChange: e => setDraft({ ...draft, documentIds: e.target.checked ? [...draft.documentIds, m.id] : draft.documentIds.filter(k => k !== m.id) }) }), m.title + ' v' + m.revision))),
  h('button', { type: 'submit', disabled: busy }, draft.action === 'remedy' ? '确认加入本案待办' : '保存条目'), btn('取消编辑', () => setDraft(null), busy))
}

function AssessmentDetail({ a, executing, reconnecting, source, setSource, busy, draft, btn, call, edit, remedy, openSource }) {
  return h('div', null,
    h('p', null, '分析：' + (a.analysis === 'completed' ? '已完成' : '部分完成 / 待核') + ' ｜ 规则符合候选得分：' + (a.score ?? '未知') + ' ｜ 法律适用核验：UNKNOWN'),
    btn('新增规则', () => edit('rules')), btn('新增问题', () => edit('questions')), btn('执行待查项', () => call('start', { requestKey: crypto.randomUUID() }), busy || a.running || !!draft),
    a.run && h('section', { 'aria-label': '逐项运行记录' },
      a.run.error && h('p', { role: 'alert' }, a.run.error === 'compliance_material_version_changed' ? '原件版本已变化，旧结果不再适用，请更新材料。' : '已停止，原因 ' + a.run.error),
      h('p', null, '事件序号 ' + a.run.sequence + ' · ' + a.run.status + ' · 已完成 ' + a.run.done + '/' + a.run.total + ' · 失败 ' + a.run.failed + (reconnecting ? ' · 断线重连中' : '')),
      a.run.details.map(r => h('p', { key: r.id }, r.id + ' · ' + r.status + (r.error ? ' · ' + r.error : ''))),
      ['interrupted', 'partial', 'cancelled'].includes(a.run.status) && btn('仅重试未完成项', () => call('retry', { runId: a.run.runId, sourceRevision: a.run.sourceRevision }))),
    (executing || a.running) && btn('停止评估', () => call('stop', { runId: a.run?.runId }), false),
    btn('刷新', () => call('get')), btn('生成阶段报告', () => call('report')),
    a.reportId && btn('打开阶段报告', () => openSource({ id: a.reportId })),
    source && h('aside', null, h('h3', null, source.title + ' v' + source.revision), btn('关闭原文', () => setSource(null)), h('pre', { style: { whiteSpace: 'pre-wrap' } }, source.content)),
    [...a.rules, ...a.questions].map(row => h('article', { key: row.id },
      h('strong', null, (row.kind === 'rules' ? '规则' : '问题') + ' v' + row.version + ' ' + row.text),
      h('p', null, row.materials.map(m => h('button', { type: 'button', key: m.id, onClick: () => openSource(m) }, m.title + ' v' + m.revision))),
      h('p', null, row.stale ? '已过期 · 待重查' : row.result?.status === 'failed' ? '失败 · ' + (row.result.error || '原文未匹配') : row.result?.answer || ({ compliant: '符合候选', non_compliant: '不符候选', partial: '部分符合候选' }[row.result?.statusCandidate] || '待分析')),
      h('p', null, row.result?.summary, ' ', row.result?.reasoning),
      btn('编辑', () => edit(row.kind, row)), btn('删除', () => call('remove', { kind: row.kind, itemId: row.id })), btn('重跑', () => call('execute', { kind: row.kind, itemId: row.id })),
      row.result?.status === 'done' && !row.stale && btn('选择整改行动', () => remedy(row)))),
    h('details', null, h('summary', null, '逐条历史、引文回验与整改记录'), h('pre', { style: { whiteSpace: 'pre-wrap' } }, JSON.stringify({ history: a.history, actions: a.actions }, null, 2))))
}

function AssessmentEditor({ tasks, initialCase, load }) {
  const [caseId, setCase] = useState(initialCase || ''), [docs, setDocs] = useState([]), [ids, setIds] = useState([])
  const [id, setId] = useState(''), [a, set] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState(null), [executing, setExecuting] = useState(false), [source, setSource] = useState(null), [reconnecting, setReconnecting] = useState(false)
  useEffect(() => {
    if (!a?.run || !a.running || !id) return
    let live = true, timer, cursor = a.run.sequence
    const poll = async () => {
      try {
        const { assessment: { events, run } } = await complianceRequest('assessment', { id, action: 'reconnect', runId: a.run.runId, afterSequence: cursor })
        if (!live) return
        if (events.length || run.status !== 'running') { const latest = await complianceRequest('assessment', { id, action: 'get' }); if (!live) return; cursor = latest.assessment.run.sequence; set(latest.assessment) }
        setReconnecting(false); setError(''); if (run.status !== 'running') return
      } catch (e) { if (!live) return; setReconnecting(true); setError(e.message) }
      timer = setTimeout(poll, 1000)
    }
    void poll(); return () => { live = false; clearTimeout(timer) }
  }, [id, a?.run?.runId, a?.running])
  useEffect(() => {
    if (!executing) return
    let live = true
    const timer = setInterval(async () => { try { const v = await complianceRequest('assessment', { id, action: 'get' }); if (live && v.assessment.running) set(v.assessment) } catch (e) { if (live) setError(e.message) } }, 1000)
    return () => { live = false; clearInterval(timer) }
  }, [id, executing])
  const openSource = async m => { try { const { document } = await homeRequest('juscite-docs/documents/get?' + new URLSearchParams({ id: m.id, ...(m.revision ? { revision: m.revision } : {}) })); if (document.case_id !== caseId) throw Error('文书不属于当前案件'); setSource(document) } catch (e) { setError(e.message) } }
  const btn = (label, click, disabled = busy || !!draft) => h('button', { type: 'button', onClick: click, disabled }, label)
  const call = async (action, extra = {}) => {
    if (action === 'execute') setExecuting(true)
    if (action === 'get' || action === 'create') setSource(null)
    setBusy(true); setError('')
    try {
      const { assessment: value } = await complianceRequest('assessment', { action, id, ...extra })
      if (action === 'stop') { setBusy(false); set((await complianceRequest('assessment', { id, action: 'get' })).assessment); return }
      set(value); setCase(value.caseId); setId(value.id || extra.id || id); setIds(value.materials.map(m => m.id))
      if (['get', 'create'].includes(action)) await load()
      return true
    } catch (e) { setError(e.message) } finally { if (action !== 'stop') setBusy(false); if (action === 'execute') setExecuting(false) }
  }
  const choose = async () => { if (!caseId.trim()) return setError('请填写案件编号'); try { setDocs((await homeRequest('juscite-docs/documents?limit=200&caseId=' + encodeURIComponent(caseId))).documents) } catch (e) { setError(e.message) } }
  const edit = (kind, row) => setDraft({ action: 'upsert', kind, itemId: row?.id, text: row?.text || '', documentIds: row ? row.materials.map(m => m.id) : ids })
  const remedy = row => setDraft({ action: 'remedy', kind: row.kind, itemId: row.id, text: '', owner: '', due: '', evidenceId: '', opinion: '' })
  return h('section', null, h('h2', null, '规则评估与整改'),
    draft && h(AssessmentDraftForm, { a, draft, setDraft, busy, call, btn }),
    h('select', { value: id, disabled: busy || !!draft, 'aria-label': '评估作业', onChange: e => { setDocs([]); setIds([]); set(null); setId(e.target.value); if (e.target.value) void call('get', { id: e.target.value }) } },
      h('option', { value: '' }, '新建评估'), tasks.filter(t => t.product_type === 'assessment').map(t => h('option', { key: t.id, value: t.id }, t.id + ' · ' + t.created_at))),
    h('input', { 'aria-label': '案件编号', placeholder: '案件编号', value: caseId, disabled: !!id || busy, onChange: e => { setCase(e.target.value); setDocs([]); setIds([]) } }),
    btn('读取本案文书', choose),
    docs.length > 0 && h('div', null, h('p', null, '首选为主文件，后选为支撑文件。更新材料后可勾选子集编辑条款。'),
      docs.map(d => h('label', { key: d.id }, h('input', { type: 'checkbox', checked: ids.includes(d.id), onChange: e => setIds(e.target.checked ? [...ids, d.id] : ids.filter(k => k !== d.id)) }), d.title + ' v' + d.revision + (ids[0] === d.id ? '（主文件）' : ''))),
      btn(id ? '更新材料及版本' : '创建评估', () => call(id ? 'materials' : 'create', { caseId, documentIds: ids }), busy || !!draft || !ids.length)),
    error && h('p', { role: 'alert' }, error),
    a && h(AssessmentDetail, { a, executing, reconnecting, source, setSource, busy, draft, btn, call, edit, remedy, openSource }))
}

export function CompliancePage({ navigationTarget } = {}) {
  const [mode, setMode] = useState('review'), [inputMode, setInputMode] = useState('text'), [text, setText] = useState(''), [files, setFiles] = useState([]), [name, setName] = useState(''), [reviewType, setReviewType] = useState('document'), [format, setFormat] = useState('md')
  const [tasks, setTasks] = useState([]), [selected, setSelected] = useState(null), [environment, setEnvironment] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const load = async () => { const v = await complianceRequest('tasks'); setTasks(v.tasks); try { setEnvironment(await complianceRequest('environment')) } catch (f) { setEnvironment({ configured: false }); setError(f.message) } }
  useEffect(() => { void load().catch(f => setError(f.message)) }, [])
  useEffect(() => { if (navigationTarget?.sourceId) void complianceRequest('task?id=' + encodeURIComponent(navigationTarget.sourceId)).then(setSelected, f => setError(f.message)) }, [navigationTarget?.sourceId])
  useEffect(() => {
    if (!selected?.task || !['pending', 'running', 'review_required'].includes(selected.task.status)) return
    let live = true
    const timer = setInterval(() => { void complianceRequest('task?id=' + encodeURIComponent(selected.task.id)).then(async v => { if (!live) return; setSelected(v); if (!['pending', 'running', 'review_required'].includes(v.task.status)) { const list = await complianceRequest('tasks'); if (live) setTasks(list.tasks) } }, f => { if (live) setError(f.message) }) }, 1500)
    return () => { live = false; clearInterval(timer) }
  }, [selected?.task?.id, selected?.task?.status])
  const run = async action => { setBusy(true); setError(''); setNotice(''); try { await action() } catch (f) { setError(f.message) } finally { setBusy(false) } }
  const btn = (label, action, extra = {}) => h('button', { type: 'button', className: 'juscite-privacy-button', disabled: busy, onClick: () => run(action), ...extra }, label)
  const submit = async () => {
    const payload = { mode, documentName: name || '本机合规材料', reviewType, outputFormat: format, ...(navigationTarget?.caseId ? { caseId: navigationTarget.caseId } : {}) }
    if (inputMode === 'text') payload.inputText = text
    else { if (!files.length) throw Error('请选择需要在本机处理的材料。'); if (files.length > 50) throw Error('每批最多50份材料。'); payload.files = []; for (const file of files) { if (file.size > 20 * 1024 * 1024) throw Error('每份文件最多20 MB。'); payload.files.push({ name: file.name, dataBase64: encodePrivateBytes(new Uint8Array(await file.arrayBuffer())) }) } }
    const v = await complianceRequest('tasks', payload); setSelected(v); setText(''); setFiles([]); await load(); setNotice(mode === 'desensitize' ? '已提交当前独立复核；逐份人工签署前不能领取。' : '已提交本机审查；审查产物仍须人工核对，不能当作法律结论。')
  }
  return h('main', { className: 'juscite-privacy-page', 'data-compliance-page': '' }, h('header', { className: 'juscite-privacy-heading' }, h('div', null, h('h1', null, '数据合规与本机脱敏'), h('p', null, '审查报告留在本机；脱敏材料先人工复核签署，再主动领取。')), btn('刷新合规任务', load)),
    error && h('p', { role: 'alert', className: 'juscite-privacy-error' }, error), notice && h('p', { role: 'status', className: 'juscite-privacy-feedback' }, notice),
    h('div', { className: 'juscite-privacy-columns' }, h('section', null, h('h2', null, '新建本机处理'), h('form', { onSubmit: e => { e.preventDefault(); void run(submit) } },
      h('label', null, '处理方式', h('select', { style: control, value: mode, onChange: e => setMode(e.target.value), 'aria-label': '合规处理方式' }, h('option', { value: 'review' }, '数据合规审查'), h('option', { value: 'desensitize' }, '人工复核脱敏'))),
      h('label', null, '材料名称', h('input', { style: control, value: name, onChange: e => setName(e.target.value), 'aria-label': '合规材料名称' })),
      h('label', null, '输入方式', h('select', { style: control, value: inputMode, onChange: e => setInputMode(e.target.value), 'aria-label': '合规输入方式' }, h('option', { value: 'text' }, '粘贴文字'), h('option', { value: 'files' }, '文件 / 批量材料'))),
      inputMode === 'text' ? h('label', null, '材料文字', h('textarea', { rows: 10, value: text, maxLength: 100000, onChange: e => setText(e.target.value), 'aria-label': '合规材料文字' })) : h('label', null, '选择本机文件', h('input', { type: 'file', multiple: true, onChange: e => setFiles([...e.target.files]), 'aria-label': '合规本机文件' }), h('span', null, files.length + ' 份材料；每份最多20 MB，每批最多50份。')),
      mode === 'review' && h(Fragment, null, h('label', null, '审查类型', h('select', { style: control, value: reviewType, onChange: e => setReviewType(e.target.value) }, h('option', { value: 'document' }, '文档'), h('option', { value: 'code' }, '代码'))), h('label', null, '期望产物格式', h('select', { style: control, value: format, onChange: e => setFormat(e.target.value) }, ['md', 'docx', 'pdf', 'txt'].map(v => h('option', { key: v, value: v }, v))))),
      h('p', { className: 'juscite-privacy-help' }, mode === 'review' ? '本机 worker 可调用当前会话所授权的模型；开启隐私保护会由同一出站闸拒绝模型请求。兜底结果会明确标注，不冒充完整审查。' : '脱敏复用当前本机引擎和同一规则拥有者，不采用旧 worker 的未签脱敏输出。缺少 NER 时能复核但不能签署交付。'),
      h('button', { type: 'submit', className: 'juscite-privacy-button primary', disabled: busy || (inputMode === 'text' ? !text.trim() : !files.length) || (mode === 'review' && !environment?.configured) }, busy ? '正在提交…' : '提交本机处理'))),
    h(AssessmentEditor, { tasks, initialCase: navigationTarget?.caseId, load }),
    h('section', null, h('h2', null, '当前任务'), !selected ? h('p', { className: 'juscite-privacy-empty' }, '提交新材料，或从下方选择已有任务。') : h(Fragment, null, h('h3', { 'aria-live': 'polite' }, COMPLIANCE_STATUS[selected.task.status] || '状态未确认'), h('p', null, selected.task.document_name), h('p', { className: 'juscite-privacy-job' }, selected.task.id), selected.task.partial && h('p', { role: 'alert' }, '当前是本机兜底审查，未完成完整审查流水线；请核对报告中的限制。'), selected.task.error && h('p', { role: 'alert' }, '本轮处理未完成：' + selected.task.error), selected.task.legacy ? h('p', null, '历史状态只读，不作为当前签署证明。请重新提交原件到当前本机复核。') : h(Fragment, null,
      btn('刷新当前任务', async () => setSelected(await complianceRequest('task?id=' + selected.task.id))), selected.task.product_type === 'desensitize' && btn('核验签署并领取材料', async () => { const v = await complianceRequest('collect', { id: selected.task.id }); setSelected(v); setNotice(v.task.deliveryAvailable ? '全部材料已签署，可逐份本机领取。' : '尚有未签署材料，不能交付。') }),
      selected.reviews?.map(it => h('div', { key: it.source.id }, h('h3', null, it.source.displayName), h('p', null, COMPLIANCE_STATUS[it.review?.status] || it.review?.status || '尚未复核'), it.review?.reviewUrl && btn('打开本机复核 ' + it.source.displayName, () => openPrivacyUrl(it.review.reviewUrl)))),
      selected.deliveries?.map(it => h('div', { key: it.source.id }, h('p', null, it.source.displayName), it.delivery.downloadUrl && btn('领取 ' + it.source.displayName, () => openPrivacyUrl(it.delivery.downloadUrl)))),
      (selected.task.downloadable_file_keys || []).map(k => btn('保存 ' + (COMPLIANCE_FILES[k] || k), async () => { if (typeof window.dsGui.downloadDataComplianceFile !== 'function') throw Error('当前桌面版本没有本机产物保存入口。'); const v = await window.dsGui.downloadDataComplianceFile(selected.task.id, k); if (v?.cancelled) return; if (v?.ok !== true || typeof v.dataBase64 !== 'string' || typeof v.filename !== 'string') throw Error('本机文件下载未完成，没有有效产物回执。'); downloadPrivateBytes(Uint8Array.from(atob(v.dataBase64), c => c.charCodeAt(0)), v.filename); setNotice('已交给本机浏览器保存，请核对所选下载位置。') }, { key: k })),
      btn('取消并删除当前任务', async () => { if (!confirm('取消本机处理并删除这条处理任务？已登记的来源仍保留。')) return; await complianceRequest('task-delete', { id: selected.task.id }); setSelected(null); await load(); setNotice('自有处理进程已退出，任务已删除。') }))))),
    h('section', { style: { marginTop: 28 } }, h('h2', null, '本机处理记录'), tasks.length ? h('div', { style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', textAlign: 'left' } }, h('thead', null, h('tr', null, ['材料', '方式', '状态', '创建时间', '操作'].map(l => h('th', { key: l }, l)))), h('tbody', null, tasks.map(t => h('tr', { key: t.id }, h('td', null, t.document_name), h('td', null, t.product_type === 'desensitize' ? '人工复核脱敏' : '合规审查'), h('td', null, COMPLIANCE_STATUS[t.status] || t.status), h('td', null, new Date(t.created_at).toLocaleString()), h('td', null, btn('查看 ' + t.document_name, async () => setSelected(await complianceRequest('task?id=' + t.id))))))))) : h('p', null, '暂无处理记录。')))
}
