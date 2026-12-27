import { h, Fragment, useState, useEffect, useRef, useCallback } from './api.js'
import { researchApi, css } from './research-shared.js'

const STATUS_COLOR = { running: '#2878bd', draft: '#667538', failed: '#c04742', partial: '#ad651b', stale: '#9b549c', succeeded: '#287961' }
const STATUS_TEXT = { running: '进行中', draft: '草稿待核', failed: '失败', partial: '部分完成', stale: '来源已变化', queued: '等待', skipped: '跳过', succeeded: '阶段完成' }
const renderStatus = s => h('strong', { style: { color: STATUS_COLOR[s] || 'inherit' } }, STATUS_TEXT[s] || s)

function DurableRunCard({ run, artifact, confirmRevision, button, action }) {
  const canRetry = !run.eventFailures.length && !(run.mode === 'translate' && run.reportDocId) && (['failed', 'partial', 'stale'].includes(run.status) || confirmRevision)
  return h('article', { className: 'jr-panel' },
    h('h3', null, run.request, ' ', renderStatus(run.status)),
    h('p', null, run.error || '材料、译文和法律效力待律师复核。'),
    run.interrupted && button('核实中断前费用后，确认恢复', () => action('research/run', { resumeRunId: run.id, confirmRestart: true })),
    run.status === 'running' && !run.interrupted && button('停止作业', () => action('research/stop', { runId: run.id })),
    canRetry && button(confirmRevision ? '确认按新版本重跑（可能产生费用）' : '从未完成阶段重试', () => action('research/run', { resumeRunId: run.id, confirmRevision })),
    run.stages.map((s, i) => h('details', { key: i }, h('summary', null, s.name, ' ', renderStatus(s.status)),
      h('p', null, s.error, ' · ', s.fallback ? '已回退' : '未回退'),
      s.artifactIds.map((id, n) => h('div', { key: id }, button((s.failedArtifactId === id ? '失败草稿' : '阶段产物') + ' ' + (n + 1), () => action('research/artifact?runId=' + run.id + '&artifactId=' + id)))))),
    artifact && h('pre', null, JSON.stringify(artifact, null, 2)),
    run.partialReport && h('details', null, h('summary', null, '已得草稿'), h('pre', null, run.partialReport)),
    run.candidates.map(c => h('article', { key: c.id }, h('p', null, c.name, ' · ', c.span.join('–'), ' · ', c.quote),
      c.status === 'pending' ? ['accept', 'reject'].map(decision => h('span', { key: decision }, button(decision === 'accept' ? '采纳' : '驳回', () => action('research/confirm-candidates', { runId: run.id, id: c.id, decision })))) : c.fid || '已驳回')),
    run.segments && h('table', null, h('thead', null, h('tr', null, h('th', null, '原文'), h('th', null, '译稿'), h('th', null, '未核项'))),
      h('tbody', null, run.segments.map(s => h('tr', { key: s.index }, h('td', null, s.index, ' ', s.source), h('td', null, s.translation || '未译'), h('td', null, s.unverified.join('、')))))),
    run.reportDocId ? h('p', null, '文书编号 ', run.reportDocId)
      : run.segments && button('保存到新文书', () => action('translate/save', { jobId: run.id, sourceRevision: run.sourceRevision, previewVersion: run.completedAt }), run.status === 'running' || !run.segments.some(s => s.translation)))
}

export function DurableResearch({ request }) {
  const [runs, setRuns] = useState([]), [run, setRun] = useState(), [error, setError] = useState(''), [artifact, setArtifact] = useState()
  const [form, setForm] = useState({ mode: 'single', query: '', caseId: '', documents: '', text: '', model: '', targetLang: '英语', glossary: '' })
  const [busy, setBusy] = useState(false), [confirmRevision, setRevision] = useState('')
  const active = useRef(0)
  const call = (path, body) => request('juscite-workspace/' + path, body)
  const refresh = async () => setRuns((await call('research/runs')).runs)
  useEffect(() => { refresh().catch(e => setError(e.message)); return () => { active.current++ } }, [])
  useEffect(() => {
    if (run?.status !== 'running' || run.interrupted) return
    let disposed = false, timer
    const poll = async () => {
      try {
        const next = (await call('research/run?id=' + run.id)).run
        if (disposed) return
        setRun(next)
        if (next.status === 'running') timer = setTimeout(poll, 600)
        else await refresh()
      } catch (e) { if (!disposed) setError(e.message) }
    }
    timer = setTimeout(poll, 300)
    return () => { disposed = true; clearTimeout(timer) }
  }, [run?.id, run?.status])
  async function action(path, body) {
    const ticket = ++active.current
    setBusy(true); setError(''); setArtifact(null); setRevision('')
    try {
      const value = await call(path, body)
      if (active.current !== ticket) return
      if (value.run) setRun(value.run)
      if (value.artifact) setArtifact(value.artifact)
      await refresh()
    } catch (e) {
      if (active.current !== ticket) return
      setError(e.message)
      if (e.code === 'source_stale') setRevision(e.payload.revision)
    } finally { if (active.current === ticket) setBusy(false) }
  }
  const field = (key, label, area = false) => h('label', null, label, h(area ? 'textarea' : 'input', { value: form[key], rows: area ? 4 : undefined, onChange: event => setForm({ ...form, [key]: event.target.value }) }))
  const button = (label, fn, disabled = false) => h('button', { type: 'button', disabled: busy || disabled, onClick: fn }, label)
  const mode = form.mode, documentIds = form.documents.split(/[,，\s]+/).filter(Boolean)
  return h('section', { className: 'juscite-research' }, h('style', null, css),
    h('h2', null, '深研任务与法律翻译'),
    h('div', { className: 'jr-scope' }, h('select', { 'aria-label': '工作模式', value: mode, onChange: e => setForm({ ...form, mode: e.target.value }) },
      h('option', { value: 'single' }, '单代理研究'), h('option', { value: 'strict' }, '严格模式'), h('option', { value: 'translate' }, '逐段翻译')), field('caseId', '案件编号（可选）')),
    mode === 'translate'
      ? h(Fragment, null, h('div', { className: 'jr-scope' }, field('model', '已配置的模型编号'), field('targetLang', '目标语言'), field('glossary', '术语表')),
        field('text', '每段一行，空行标记未译', true),
        button('开始翻译并预览', () => action('translate', { model: form.model, targetLang: form.targetLang, caseId: form.caseId, glossary: form.glossary, segments: form.text.split(/\r?\n/) }), !form.text.trim() || !form.model.trim()))
      : h(Fragment, null, field('documents', '文书编号（可选，逗号分隔）'), field('query', '研究问题', true),
        button('启动研究', () => action('research/run', { query: form.query, mode, caseId: form.caseId, documentIds }), !form.query.trim())),
    error && h('p', { role: 'alert' }, error),
    h('ul', null, runs.map(r => h('li', { key: r.id }, renderStatus(r.status), ' ', button(r.request, () => action('research/run?id=' + r.id))))),
    run && h(DurableRunCard, { run, artifact, confirmRevision, button, action }))
}

const P13W07_STAGE_LABELS = new Set(['范围', '检索', '事实整理', '审校', '草稿', '保存', '核验', '委托', '处理中'])
const p13w07Label = value => (P13W07_STAGE_LABELS.has(value) ? value : '处理中')
const p13w07Time = value => {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('zh-CN', { hour12: false })
}

export function StageTraceList({ stages = [] }) {
  const rows = Array.isArray(stages) ? stages : []
  return h('details', { className: 'jr-panel', 'data-stage-trace': '' },
    h('summary', null, '阶段进度（固定标签与时间，可折叠） · ' + rows.length + ' 段'),
    rows.length === 0 ? h('p', { className: 'jr-muted' }, '尚无阶段记录。')
      : h('ol', { className: 'jr-gaps' }, rows.map((stage, index) => h('li', { key: index, 'data-stage-label': p13w07Label(stage?.label) },
        h('strong', null, p13w07Label(stage?.label)), ' · ', String(stage?.state ?? '处理中'),
        p13w07Time(stage?.at) ? ' · ' + p13w07Time(stage?.at) : '',
        p13w07Time(stage?.endedAt) ? ' – ' + p13w07Time(stage.endedAt) : ''))))
}

export function QualityGapPanel({ quality = null, draft = '', onOpenDraft }) {
  const gaps = Array.isArray(quality?.gaps) ? quality.gaps : []
  const body = typeof draft === 'string' ? draft : ''
  return h('section', { className: 'jr-panel', 'data-quality-panel': quality?.status ?? '' },
    h('h3', null, '质量门'),
    h('p', { role: 'status' }, '状态：' + (quality?.status ?? '未评估') + ' · ' + (quality?.verified ? '已核验' : '未标已核验')),
    gaps.length > 0
      ? h('div', null, h('h4', null, '具名缺口（' + gaps.length + '）'),
        h('ul', { className: 'jr-gaps', 'data-quality-gaps': '' }, gaps.map((gap, index) => h('li', { key: index, 'data-gap-code': gap?.code ?? '' },
          h('code', null, String(gap?.code ?? 'gap')), ' · ', String(gap?.message ?? '')))))
      : h('p', { className: 'jr-muted' }, '无缺口。'),
    body.trim() !== '' && h('details', { 'data-draft-openable': '' },
      h('summary', null, '打开草稿正文（失败/取消稿仍保留）'),
      onOpenDraft && h('button', { type: 'button', onClick: () => onOpenDraft(body) }, '载入草稿'),
      h('pre', null, body)))
}

export function DelegatePanel({ run = null, roles = [], onChanged = () => {} }) {
  const [pickedRoles, setPickedRoles] = useState([]), [task, setTask] = useState(''), [delegate, setDelegate] = useState(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const frozenSources = Array.isArray(run?.frozen?.sources) ? run.frozen.sources : []
  const chosen = roles.filter(role => pickedRoles.includes(role.roleAssetId))
  async function startDelegate() {
    if (!run?.id || chosen.length === 0 || !task.trim()) return
    setBusy(true); setError('')
    try {
      const role = chosen[0]
      const value = await researchApi('delegate', { runId: run.id, message: '@' + role.name + ' ' + task, roleAssetId: role.roleAssetId, task, boundManifestId: run.manifestId })
      setDelegate(value.delegate); onChanged(value.delegate)
    } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  async function pinDraft() {
    if (!delegate?.delegateId) return
    setBusy(true); setError('')
    try { setDelegate((await researchApi('delegate', { action: 'pin', delegateId: delegate.delegateId })).delegate) }
    catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  return h('section', { className: 'jr-panel', 'data-delegate-panel': '' },
    h('h3', null, '@角色委托（只读本次冻选材料）'),
    h('p', { className: 'jr-muted' }, '仅本次明确选中的真实 roleAssetId 可委托；子回合无用户记忆、不使用未选材料。'),
    h('div', { className: 'jr-scope' }, roles.map(role => h('label', { key: role.roleAssetId, className: 'jr-check' },
      h('input', { type: 'checkbox', checked: pickedRoles.includes(role.roleAssetId), onChange: e => setPickedRoles(e.target.checked ? [...pickedRoles, role.roleAssetId] : pickedRoles.filter(id => id !== role.roleAssetId)) }),
      role.name + (role.slug ? '（' + role.slug + '）' : '')))),
    h('p', { className: 'jr-muted' }, '冻结材料：' + (frozenSources.length ? frozenSources.map(item => item.title + ' v' + item.revision).join('；') : '无')),
    h('label', null, '委托任务', h('input', { value: task, onChange: event => setTask(event.target.value), 'aria-label': '委托任务' })),
    h('button', { type: 'button', disabled: busy || !run?.id || chosen.length === 0 || !task.trim(), onClick: startDelegate }, '委托所选角色'),
    error && h('p', { role: 'alert', className: 'jr-error' }, error),
    delegate && h('div', { 'data-delegate-result': delegate.state },
      h('p', null, '委托状态：' + delegate.state + (delegate.code ? '（' + delegate.code + '）' : '')),
      h('p', null, '子会话：' + (delegate.threadId || '待分配') + ' · 子回合：' + (delegate.turnId || '待分配')),
      delegate.toolCalls?.length > 0 && h('ul', { className: 'jr-gaps' }, delegate.toolCalls.map((call, index) => h('li', { key: index }, call.tool + ' · callId ' + call.callId + (call.isError ? ' · 失败' : '')))),
      delegate.error && h('p', { role: 'alert', className: 'jr-error' }, delegate.error),
      delegate.raw && h('pre', null, delegate.raw),
      delegate.state === 'completed' && !delegate.pinned && h('button', { type: 'button', disabled: busy, onClick: pinDraft }, '明确 pin 到 docs（未 pin 不伪最终消息）'),
      delegate.pinned && h('p', null, '已 pin 文书 ' + delegate.pinned.documentId + ' v' + delegate.pinned.revision + ' · 源 ' + delegate.pinned.sourceThreadId + ' / ' + delegate.pinned.sourceTurnId)))
}

function useAgentRoleOptions(propRoles) {
  const [roleOptions, setRoleOptions] = useState(propRoles)
  useEffect(() => {
    if (propRoles.length > 0) { setRoleOptions(propRoles); return }
    let live = true
    void (async () => {
      try {
        const bridge = window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest
        if (typeof bridge !== 'function') return
        const response = await bridge('/v1/dsh/plugin-api/api/juscite-skills/assets?type=agent', 'GET')
        const rows = (JSON.parse(response.body ?? '{}').assets || []).filter(asset => asset.assetType === 'agent')
        if (live) setRoleOptions(rows.map(asset => ({ roleAssetId: asset.assetId, name: asset.title || asset.assetId, slug: asset.slug ?? asset.assetId })))
      } catch { /* keep empty list when unavailable */ }
    })()
    return () => { live = false }
  }, [])
  return roleOptions
}

function WorkflowRunSection({ run, running, busy, onResume, onCancel }) {
  return h('section', { className: 'jr-panel', 'data-research-workflow': run.state },
    h('h2', null, '作业步骤'),
    h('p', { role: 'status' }, '状态：' + run.state + ' · runId ' + run.id + ' · 续跑次数 ' + (run.resumeCount ?? 0) + ' · 冻结清单 ' + (run.manifestId || '无')),
    run.error && h('p', { role: 'alert', className: 'jr-error' }, run.error),
    h('ol', null, (run.steps ?? []).map(step => h('li', { key: step.stepKey, 'data-step-state': step.state },
      h('strong', null, step.stepKey), ' · ' + step.state + (step.error ? ' · ' + step.error : ''),
      step.piThreadId && step.piTurnId ? ' · ' + step.piThreadId + ' / ' + step.piTurnId : ''))),
    h('div', { style: { display: 'flex', gap: 10 } },
      !running && run.id && h('button', { type: 'button', disabled: busy, onClick: onResume }, '续跑未完成步骤'),
      running && h('button', { type: 'button', disabled: busy, onClick: onCancel }, '停止作业')))
}

export function P13W07ResearchPage(props = {}) {
  const [caseId, setCaseId] = useState(props?.caseId || props?.navigationTarget?.caseId || '')
  const [request, setRequest] = useState(''), [documentIds, setDocumentIds] = useState(''), [strict, setStrict] = useState(false)
  const [run, setRun] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const roles = useAgentRoleOptions(Array.isArray(props.roles) ? props.roles : [])
  const loadRun = useCallback(async runId => {
    try { const value = await researchApi('workflow?id=' + encodeURIComponent(runId)); setRun(value.run); return value.run }
    catch (failure) { setError(failure.message); return null }
  }, [])
  useEffect(() => {
    if (!run?.id || run.state !== 'running') return undefined
    let live = true
    const timer = setInterval(async () => { const value = await loadRun(run.id); if (live && value && value.state !== 'running') clearInterval(timer) }, 700)
    return () => { live = false; clearInterval(timer) }
  }, [run?.id, run?.state, loadRun])
  const runOp = async (fn, msg) => {
    setBusy(true); setError('')
    try { const value = await fn(); setRun(value.run); setNotice(typeof msg === 'function' ? msg(value) : msg) }
    catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  const start = () => runOp(() => researchApi('workflow', {
    caseId, request, mode: strict ? 'strict' : 'normal', roles,
    documentIds: documentIds.split(/[,，\s]+/).map(v => v.trim()).filter(Boolean),
    clientRequestId: 'p13w07-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
  }), v => v.duplicate ? '重复点击已复用同一研究作业（只一个接纳回合）。' : '研究作业已发起：阶段可折叠回看，失败只补未完成步骤。')
  const running = run?.state === 'running'
  return h('main', { className: 'juscite-research', 'aria-label': '研究作业' },
    h('style', null, css),
    h('header', null, h('h1', null, '研究作业'), h('p', { className: 'jr-muted' }, '质量闸 · 阶段 trace · 断点续跑 · @角色委托 · 案件级收口（失败重启只补未完成步骤，不重复花钱）')),
    error && h('p', { role: 'alert', className: 'jr-error' }, error),
    notice && h('p', { role: 'status' }, notice),
    h('section', { className: 'jr-panel' }, h('h2', null, '发起研究作业'),
      h('div', { style: { display: 'grid', gap: 10, maxWidth: 760 } },
        h('label', null, '案件 id', h('input', { value: caseId, onChange: e => setCaseId(e.target.value), disabled: busy || running, 'aria-label': '研究作业案件' })),
        h('label', null, '研究目标/问题', h('textarea', { rows: 3, value: request, onChange: e => setRequest(e.target.value), disabled: busy || running, 'aria-label': '研究目标' })),
        h('label', null, '已选材料 id（逗号分隔）', h('input', { value: documentIds, onChange: e => setDocumentIds(e.target.value), disabled: busy || running, 'aria-label': '已选材料' })),
        h('label', { className: 'jr-check' }, h('input', { type: 'checkbox', checked: strict, onChange: e => setStrict(e.target.checked), disabled: busy || running }), '严格分阶段（缺前置不能进下一步）'),
        h('button', { type: 'button', disabled: busy || running || !caseId.trim() || !request.trim(), onClick: start }, running ? '研究进行中…' : '发起研究作业'))),
    run && h(WorkflowRunSection, { run, running, busy, onResume: () => runOp(() => researchApi('resume', { runId: run.id }), '已校验身份并续跑未完成步骤。'), onCancel: () => runOp(() => researchApi('cancel', { runId: run.id }), '已请求停止并收尾该作业（草稿保留、不标已核验）。') }),
    run && h(StageTraceList, { stages: run.trace ?? [] }),
    run && h(QualityGapPanel, { quality: run.quality, draft: run.draft }),
    run && h(DelegatePanel, { run, roles }))
}

export function registerResearchWorkPage(props = {}) { return h(P13W07ResearchPage, props) }
export function installResearchWorkPage(ctx, components = {}) {
  ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-research', id: 'workspace-research', scope: 'application', category: 'desktop', label: '研究作业', order: 26 },
    props => h(P13W07ResearchPage, { ...props, ...components }))
}
