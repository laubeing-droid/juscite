import React from 'react'
import { h } from './client-core.js'

const { useEffect, useState } = React

export function renderDraftingRunPanel({ run, runs = [], busy = false, onStart, onResume, onPause, onStop, onAnswer, onUpdate, onRefresh, recovery, onContinueRecovery, startText = '', onStartText, caseId = '', onCaseId } = {}) {
  const statusLabel = { pending: '待办', running: '进行中', done: '完成', failed: '失败', blocked: '阻塞' }
  const stages = run?.stages ? Object.entries(run.stages) : [], questions = (run?.questions || []).filter((q) => q.status !== 'answered')
  const gateNote = run?.gate ? ('门禁：' + run.gate.status + (run.gate.execution_ready ? ' · execution_ready（仅程序结果，不授予代签/代发/对外提交权限）' : ' · 未通过')) : '门禁尚未生成'
  const recoveryBlock = recovery ? h('div', { className: 'jd-change' }, h('strong', null, '断电恢复 · 同文档会话'),
    h('p', { className: 'jd-muted' }, recovery.linked === false ? '尚未绑定该文档的 AI 会话。' : ('线程 ' + (recovery.link?.threadId || '') + ' · 基准 r' + (recovery.link?.baseRevision ?? '?'))),
    recovery.linked && recovery.thread ? h('p', { className: 'jd-muted' }, '线程状态 ' + (recovery.thread.status || '') + ' · 回合：' + (recovery.thread.turns || []).map((t) => t.id + '=' + t.status + (t.items?.some((it) => ['assistant_text', 'tool_result', 'tool_call'].includes(it.kind)) ? '(有正文/工具结果)' : '')).join('、') + (recovery.thread.queued ? ' · queued 不自行开跑' : '')) : null,
    recovery.linked && recovery.resumable === false ? h('p', { role: 'alert' }, '不可直接恢复：' + (recovery.reason || recovery.code || '文档或版本不匹配')) : null,
    recovery.linked && recovery.resumable && onContinueRecovery ? h('button', { type: 'button', disabled: busy, onClick: () => onContinueRecovery(recovery.link) }, '继续同线程（引用上一回合）') : null) : null
  return h('section', { className: 'jd-stage', 'aria-label': '起草运行' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '起草运行（多阶段）'),
      h('div', { className: 'jd-actions' }, onRefresh && h('button', { type: 'button', disabled: busy, onClick: onRefresh }, '刷新状态'), onStart && h('button', { type: 'button', disabled: busy, onClick: () => onStart({ request: startText, caseId }) }, '启动起草 run'), run && run.status === 'blocked' && onResume && h('button', { type: 'button', disabled: busy, onClick: () => onResume(run.runId) }, '继续/恢复'), run && run.in_flight && onPause && h('button', { type: 'button', disabled: busy, onClick: () => onPause(run.runId) }, '暂停'), run && !['completed', 'stopped'].includes(run.status) && onStop && h('button', { type: 'button', disabled: busy, onClick: () => onStop(run.runId) }, '停止'))),
    h('p', { className: 'jd-muted' }, '每个 run 单写者协调器；问题需答复后才推进受影响阶段；阶段产物与 issue register 落 run 目录与 docs 库。'),
    onStart && h('div', { className: 'jd-actions' }, h('input', { placeholder: '起草委托/需求（合成或真实）', value: startText, onChange: (e) => onStartText && onStartText(e.target.value), style: { minWidth: 240 } }), h('input', { placeholder: '案卷 id（可选）', value: caseId, onChange: (e) => onCaseId && onCaseId(e.target.value), style: { width: 140 } })),
    run ? h('div', null,
      h('p', { className: 'jd-muted' }, 'run ' + (run.runId || '') + ' · 状态 ' + run.status + (run.in_flight ? ' · 运行中' : '') + (run.stopped ? ' · 已停止（旧 run 不可继续）' : '') + ' · 待处理请求 ' + (run.pending_requests ?? 0)),
      h('p', { className: 'jd-muted' }, gateNote),
      run.changed_after_check ? h('p', { role: 'alert' }, '交付后律师已改稿（changed_after_check）：' + (run.changed_after_check.documents || []).join('、') + ' ——旧审查结果不重新冒充当前。') : null,
      stages.length > 0 && h('ul', null, stages.map(([s, r]) => h('li', { key: s }, s + ' · ' + (statusLabel[r?.status] || r?.status || 'pending') + (r?.outputs?.length ? ' · 产物 ' + r.outputs.join(', ') : '')))),
      questions.map((q) => h('div', { key: q.id, className: 'jd-change' }, h('strong', null, q.id + ' [' + (q.kind || 'fact') + ']'), h('p', null, q.question),
        h('div', { className: 'jd-actions' }, (q.options || []).map((o) => h('button', { key: o.id, type: 'button', disabled: busy, onClick: () => onAnswer && onAnswer(q.id, { option_id: o.id }) }, o.text)), onAnswer && h('button', { type: 'button', disabled: busy, onClick: () => onAnswer(q.id, { decide_for_me: true }) }, '按推荐决定')),
        onAnswer && h('form', { onSubmit: (e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get('answer'); if (v) onAnswer(q.id, { answer: String(v) }) } }, h('input', { name: 'answer', placeholder: '填写答复（律师原话）', style: { width: '100%' } }), h('button', { type: 'submit', disabled: busy }, '答复该问题')))),
      onUpdate && run.status !== 'completed' && run.status !== 'stopped' && h('form', { onSubmit: (e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get('text'); if (v) onUpdate(run.runId, { text: String(v) }) } }, h('input', { name: 'text', placeholder: '补充/更新事实或指示（会变更输入并重跑受影响阶段）', style: { width: '100%' } }), h('button', { type: 'submit', disabled: busy }, '发送更新')))
      : h('p', { className: 'jd-muted' }, runs.length ? '选择下方 run 查看状态。' : '尚无起草 run。'),
    runs.length > 0 && h('details', null, h('summary', null, '全部 run（' + runs.length + '）'), runs.map((r) => h('p', { key: r.runId, className: 'jd-muted' }, r.runId + ' · ' + r.status + ' · ' + (r.updated_at || '')))),
    recoveryBlock)
}

export function counterReplyOutgoingText(draft) { return !draft ? '' : String(draft.text ?? '').replace(/\r\n?/g, '\n').trim() }

export function renderCounterReplyCard({ draft, changeText = '', onChangeText, onDraft, onChange, onInsert, busy = false, commentId = '', onCommentIdChange, playbookText = '', onPlaybookText, documentId = '' } = {}) {
  const text = counterReplyOutgoingText(draft)
  return h('section', { className: 'jd-stage', 'aria-label': '答复草拟卡' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '对方修订答复草拟'),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy || !String(changeText).trim(), onClick: () => onDraft && onDraft({ changeText, playbookText }) }, '草拟 margin 回复'),
        h('button', { type: 'button', disabled: busy || !text || !String(commentId).trim() || !documentId, onClick: () => onInsert && onInsert({ documentId, commentId, text }) }, '插入真实批注线程（不改正文）'))),
    h('p', { className: 'jd-muted' }, '只写批注不改正文；内部底线备注不进入外发文本；无完整授权规则快照时不声称 grounded。'),
    onChangeText && h('textarea', { rows: 2, placeholder: '对方修订/批注文本（合成或真实）', value: changeText, onChange: (e) => onChangeText(e.target.value), style: { width: '100%' } }),
    onPlaybookText && h('textarea', { rows: 2, placeholder: '可选：授权 rung 快照 JSON（标准/备选/底线，每项 authorized/source）', value: playbookText, onChange: (e) => onPlaybookText(e.target.value), style: { width: '100%' } }),
    draft ? h('div', { className: 'jd-change' },
      h('div', { className: 'jd-change-meta' }, h('strong', null, draft.partial ? '流断草稿 · partial · 可编辑' : '答复草稿'), h('span', null, '计数 ' + (draft.word_count ?? 0) + ' ' + (draft.unit || ''))),
      h('textarea', { rows: 4, value: draft.text ?? '', onChange: (e) => onChange && onChange(e.target.value), style: { width: '100%' } }),
      h('p', { className: 'jd-muted' }, draft.grounded ? ('依据可查：' + (draft.used_rung?.label || '') + ' · source=' + (draft.source || '')) : ('未声称 grounded：' + (draft.grounding || 'ungrounded'))),
      draft.missing?.length ? h('p', { className: 'jd-muted' }, '缺 ' + draft.missing.join('、') + '，不编造。') : null,
      draft.partial ? h('p', { className: 'jd-muted' }, '流断半句请继续编辑后再插入（未标 send-ready）。') : null,
      draft.internal_note_forwarded === false ? h('p', { className: 'jd-muted' }, '内部底线备注未外发。') : null) : h('p', { className: 'jd-muted' }, '尚无草稿。'),
    onCommentIdChange && h('input', { placeholder: '目标批注线程根 commentId', value: commentId, onChange: (e) => onCommentIdChange(e.target.value) }))
}

function useDraftingRunState(api, current, caseId) {
  const [runs, setRuns] = useState([]), [run, setRun] = useState(null), [recovery, setRecovery] = useState(null), [counterDraft, setCounterDraft] = useState(null), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const draftKey = 'juscite:counter-draft:' + ((current && current.id) || 'none')
  const refreshStatus = async (id) => { if (!id) return null; const v = await api('drafting-runs/status?runId=' + encodeURIComponent(id)); if (v && v.ok) setRun(v); return v }
  const refreshAll = async (targetId) => {
    try {
      const list = await api('drafting-runs/list' + (caseId ? '?caseId=' + encodeURIComponent(caseId) : '')); setRuns(list.items || [])
      const chosen = targetId || (run && run.runId) || (list.items?.[0]?.runId) || ''
      if (chosen) await refreshStatus(chosen)
      if (current && current.id) { const v = await api('drafting/ai-sessions/get?documentId=' + encodeURIComponent(current.id)); if (v && v.ok) setRecovery(v) }
    } catch (e) { setNotice(e.message || String(e)) }
  }
  useEffect(() => { try { const s = sessionStorage.getItem(draftKey); if (s) setCounterDraft(JSON.parse(s)) } catch {} void refreshAll() }, [current && current.id])
  useEffect(() => { if (!run || !run.in_flight) return undefined; const t = setInterval(() => { refreshStatus(run.runId).catch(() => {}) }, 1500); return () => clearInterval(t) }, [run && run.runId, run && run.in_flight])
  const act = async (work) => { setBusy(true); try { const msg = await work(); if (msg) setNotice(msg) } catch (e) { setNotice(e.message || String(e)) } finally { setBusy(false) } }
  const saveCounterDraft = (next) => { setCounterDraft(next); try { sessionStorage.setItem(draftKey, JSON.stringify(next)) } catch {} }
  return { runs, run, setRun, recovery, counterDraft, saveCounterDraft, notice, busy, act, refreshAll }
}

export function DraftingRunPanel({ api, current } = {}) {
  const [requestText, setRequestText] = useState(''), [caseId, setCaseId] = useState((current && current.case_id) || '')
  const [counterChange, setCounterChange] = useState(''), [counterPlaybook, setCounterPlaybook] = useState(''), [counterCommentId, setCounterCommentId] = useState('')
  const { runs, run, setRun, recovery, counterDraft, saveCounterDraft, notice, busy, act, refreshAll } = useDraftingRunState(api, current, caseId)
  const runAction = (action, body) => act(async () => { const v = await api('drafting-runs/' + action, body); await refreshAll(body.runId); return v && v.mode ? ('已提交：' + action + ' · ' + v.mode) : '' })
  return h('div', null, notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
    renderDraftingRunPanel({
      run, runs, busy, recovery, startText: requestText, onStartText: setRequestText, caseId, onCaseId: setCaseId,
      onRefresh: () => act(async () => { await refreshAll(); return '已刷新起草 run 状态' }),
      onStart: (body) => act(async () => { const v = await api('drafting-runs/start', { request: String(body.request || '').trim() || ('起草：' + ((current && current.title) || '当前文书')), caseId, documentId: (current && current.id) || '', sourceRevision: current && current.revision, materials: [], model: null }); if (v && v.runId) { setRun(v.status || null); await refreshAll(v.runId) } return '起草 run 已启动：' + (v && v.runId) }),
      onResume: (id) => runAction('resume', { runId: id }), onPause: (id) => runAction('pause', { runId: id }), onStop: (id) => runAction('stop', { runId: id }),
      onAnswer: (qId, p) => runAction('answer', { runId: run && run.runId, question_id: qId, ...p }), onUpdate: (id, p) => runAction('update', { runId: id, ...p }),
      onContinueRecovery: () => act(async () => { await api('drafting/ai-sessions/continue', { documentId: current && current.id, caseId, note: '' }); await refreshAll(); return '已继续同线程（引用上一回合，不重播已成功写入）' }),
    }),
    renderCounterReplyCard({
      draft: counterDraft, changeText: counterChange, onChangeText: setCounterChange, playbookText: counterPlaybook, onPlaybookText: setCounterPlaybook, commentId: counterCommentId, onCommentIdChange: setCounterCommentId, documentId: (current && current.id) || '', busy,
      onDraft: (body) => act(async () => { let playbook = null; if (String(body.playbookText || '').trim()) { try { playbook = JSON.parse(body.playbookText) } catch { throw new Error('授权 rung 快照不是合法 JSON') } } const v = await api('drafting/counter-reply', { changeText: body.changeText, playbook, model: undefined }); if (v && v.ok) saveCounterDraft(v); return v && v.partial ? '流断草稿已保留为 partial，可继续编辑' : '答复草稿已生成（未自动发送、未改正文）' }),
      onChange: (nextText) => saveCounterDraft({ ...(counterDraft || {}), text: nextText }),
      onInsert: (body) => act(async () => { if (!counterCommentId.trim()) throw new Error('请填写目标批注线程根 commentId'); const v = await api('drafting/counter-reply/insert', { documentId: body.documentId, commentId: counterCommentId.trim(), text: counterReplyOutgoingText(counterDraft), baseRevision: current && current.revision }); return v && v.status === 'inserted' ? ('已写入批注线程 #' + (v.thread || '') + '（新版本 r' + v.revision + '；正文投影未变=' + v.body_projection_unchanged + '）') : ((v && v.reason) || '批注回复未写入') }),
    }))
}

const SECTION_STATUS_TEXT = { queued: '排队', running: '进行中', done: '已成品', failed: '失败', cancelled: '已取消' }
function DraftJobDetail({ active, busy, cancel, resumeNext, retry }) {
  return h('div', { className: 'jd-change' },
    h('div', { className: 'jd-change-meta' }, h('strong', null, '任务 ' + active.draftId), h('span', null, (active.progress ? '第 ' + active.progress.stepIndex + '/' + active.progress.totalSteps + ' 步 · ' : '') + active.status + (active.threadId ? ' · thread ' + active.threadId.slice(0, 12) + '…' : ''))),
    active.error && h('p', { className: 'jd-error', role: 'alert' }, active.error),
    h('div', { className: 'jd-actions' },
      ['queued', 'running'].includes(active.status) && h('button', { type: 'button', disabled: busy, onClick: cancel }, '取消（确认后台停止）'),
      ['failed', 'interrupted', 'cancelled'].includes(active.status) && h('button', { type: 'button', disabled: busy, onClick: resumeNext }, '显式续作（首个未完成节）')),
    (active.sections || []).map((s) => h('div', { key: s.index, className: 'jd-actions' },
      h('span', null, '第' + (s.index + 1) + '节 ' + s.title + ' · ' + (SECTION_STATUS_TEXT[s.status] || s.status) + (s.status === 'done' ? ' · ' + (s.resultChars || 0) + ' 字 · authorities ' + ((s.authorities || []).length) + ' · issues ' + ((s.issues || []).length) + (s.documentRevision ? ' · 落库 r' + s.documentRevision : '') : '') + (s.error ? ' · ' + s.error : '')),
      ['failed', 'cancelled', 'interrupted'].includes(active.status) && s.status !== 'done' && h('button', { type: 'button', disabled: busy, onClick: () => retry(s.index) }, '重试该节'))))
}

export function DraftJobsPanel({ api, current } = {}) {
  const docId = current ? current.id : ''
  const [jobs, setJobs] = useState([]), [active, setActive] = useState(null), [sectionsText, setSectionsText] = useState(''), [busy, setBusy] = useState(false), [notice, setNotice] = useState('')
  const refresh = async (draftId) => {
    if (!docId) return
    const list = await api('draft-jobs/get?documentId=' + encodeURIComponent(docId)); setJobs(list.items || [])
    const chosen = draftId || active?.draftId || list.items?.[0]?.draftId || ''
    if (chosen) { const job = await api('draft-jobs/get?draftId=' + encodeURIComponent(chosen)); if (job && job.ok) setActive(job) }
  }
  useEffect(() => { setActive(null); setNotice(''); if (docId) refresh().catch((f) => setNotice(f.message || String(f))) }, [docId])
  useEffect(() => {
    const id = active && active.draftId; if (!id || !['queued', 'running'].includes(active.status)) return undefined
    const timer = setInterval(() => { api('draft-jobs/get?draftId=' + encodeURIComponent(id)).then((j) => { if (j && j.ok) setActive(j) }).catch(() => {}) }, 2000)
    return () => clearInterval(timer)
  }, [active && active.draftId, active && active.status])
  const act = async (work) => { setBusy(true); try { const msg = await work(); if (msg) setNotice(msg) } catch (f) { setNotice(f.message || String(f)) } finally { setBusy(false) } }
  const start = () => act(async () => {
    const sections = String(sectionsText || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const sep = l.indexOf('|'); return sep > 0 ? { title: l.slice(0, sep).trim(), prompt: l.slice(sep + 1).trim() } : { title: '', prompt: l } })
    if (!sections.length) throw new Error('请先按行填写各节（节标题|提示词）')
    const job = await api('draft-jobs/start', { documentId: docId, caseId: (current && current.case_id) || '', sections }); await refresh(job.draftId)
    return '起草任务已启动：' + job.draftId + '（关页后台继续；重开自动续接显示）'
  })
  const cancel = () => act(async () => { const v = await api('draft-jobs/cancel', { draftId: active.draftId }); await refresh(active.draftId); return v && v.cancelled ? '已确认后台停止（cancelled）' : ('取消未确认：' + (v?.reason || 'cancel_unconfirmed') + '（后台状态以轮询为准）') })
  const retry = (index) => act(async () => { await api('draft-jobs/retry', { draftId: active.draftId, sectionIndex: index }); await refresh(active.draftId); return '已重跑第 ' + (index + 1) + ' 节（已成品节保留不动）' })
  const resumeNext = () => act(async () => { const idx = (active.sections || []).findIndex((s) => s.status !== 'done'); if (idx < 0) throw new Error('没有未完成的节'); await api('draft-jobs/retry', { draftId: active.draftId, sectionIndex: idx }); await refresh(active.draftId); return '显式续作：从第 ' + (idx + 1) + ' 节继续（不自动重跑整件）' })
  return h('section', { className: 'jd-stage', 'aria-label': '协议起草任务' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '协议起草任务（关页后台继续）'), h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || !docId || !String(sectionsText).trim(), onClick: start }, '启动逐节起草'), h('button', { type: 'button', disabled: busy || !docId, onClick: () => act(async () => { await refresh(); return '已刷新任务列表' }) }, '刷新'))),
    h('p', { className: 'jd-muted' }, '每行一节（节标题|提示词）。任务与逐节成品落文书库同库；断开轮询不会重复启动；DOCX 原件不能作为逐节目标。'),
    h('textarea', { rows: 3, placeholder: '第一节|起草当事人与标的条款…\n第二节|起草付款与违约条款…', value: sectionsText, onChange: (e) => setSectionsText(e.target.value), style: { width: '100%' } }),
    notice && h('p', { role: 'status' }, notice), h('h3', null, '任务列表 ', h('span', null, jobs.length)),
    !jobs.length && h('p', { className: 'jd-muted' }, '当前文书还没有起草任务。'),
    jobs.map((j) => h('button', { key: j.draftId, type: 'button', style: { marginRight: 8, fontWeight: active && active.draftId === j.draftId ? 'bold' : 'normal' }, onClick: () => act(async () => { await refresh(j.draftId); return '' }) }, j.draftId.slice(0, 14) + '… · ' + (j.progress ? j.progress.label : j.status) + ' · ' + j.status)),
    active && h(DraftJobDetail, { active, busy, cancel, resumeNext, retry }))
}

export function AiSessionResumePanel({ api, current } = {}) {
  const docId = current ? current.id : ''
  const [session, setSession] = useState(null), [thread, setThread] = useState(null), [busy, setBusy] = useState(false), [notice, setNotice] = useState('')
  useEffect(() => { setSession(null); setThread(null); setNotice(''); if (docId) api('doc-ai-session/get?documentId=' + encodeURIComponent(docId)).then((v) => { if (v && v.ok) setSession(v) }).catch((f) => setNotice(f.message || String(f))) }, [docId])
  const open = async () => {
    setBusy(true)
    try {
      if (session.resumable === false) { setNotice('冲突提示：文档基准 r' + session.link.baseRevision + '，当前 r' + session.document.revision + '——文档已变更，请先核对当前版本再合并，不自动重跑。'); return }
      const req = window.jusciteRuntimeRequest || (window.dsGui && window.dsGui.runtimeRequest)
      const res = await req('/v1/threads/' + encodeURIComponent(session.link.threadId), 'GET', undefined), val = JSON.parse(res.body)
      if (!res.ok) throw new Error(val.message || val.error || '线程读取失败')
      setThread(val && Array.isArray(val.turns) ? val : (val && val.thread) || null); setNotice('')
    } catch (f) { setNotice(f.message || String(f)) } finally { setBusy(false) }
  }
  const aborted = thread && (thread.turns || []).filter((r) => r.status === 'aborted')
  return h('section', { className: 'jd-stage', 'aria-label': 'AI 会话恢复' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, 'AI 会话恢复'), session && session.linked && h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: open }, '回到上次会话'))),
    !docId && h('p', { className: 'jd-muted' }, '先打开一份文书。'), docId && !session && h('p', { className: 'jd-muted' }, '正在读取会话链接…'),
    session && !session.linked && h('p', { className: 'jd-muted' }, '该文书还没有绑定的 AI 会话（发起起草任务或侧栏对话后自动绑定）。'),
    session && session.linked && h('p', { className: 'jd-muted' }, 'thread ' + session.link.threadId + ' · 基准 r' + session.link.baseRevision + ' · 当前 r' + session.document.revision + (session.resumable === false ? '（基准已变更：恢复前先核对冲突）' : '')),
    notice && h('p', { role: 'status' }, notice),
    thread && h('div', { className: 'jd-change' },
      h('div', { className: 'jd-change-meta' }, h('strong', null, '会话 ' + (thread.id || session.link.threadId)), h('span', null, '回合 ' + ((thread.turns || []).length) + ' · 基准 r' + session.link.baseRevision)),
      (thread.turns || []).map((r) => h('p', { key: r.id, className: r.status === 'aborted' ? 'jd-error' : 'jd-muted' }, r.id + ' · ' + r.status + (r.status === 'aborted' ? '（上次中断，可在此继续）' : ''))),
      (!aborted || !aborted.length) && h('p', { className: 'jd-muted' }, '该会话没有 aborted 回合；已完成的回合内容在同线程继续可用。')))
}
