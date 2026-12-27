/* Extracted panel module: panel-group-06.js */
import { assistantActionsFor, buildAssistantActionInput, buildAssistantActionPrompt, assistantPreviewOf, canApplyAssistantPreview } from '../ai-actions.js'
import { api, button, color, control, downloadContractFile, h, leadCell, primaryControl, useEffect, useState } from './shared-ui.js'

async function interruptPiTurn(threadId) {
    const request = window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest
    if (!request) throw new Error('运行时请求通道不可用')
    if (!threadId) throw new Error('当前没有活动会话线程，无法中断 Pi 回合')
    const detail = JSON.parse((await request('/v1/threads/' + encodeURIComponent(threadId), 'GET')).body || '{}')
    const turnId = detail.runningTurnId || (Array.isArray(detail.pendingTurnIds) ? detail.pendingTurnIds[0] : '')
    if (!turnId) throw new Error('当前没有运行中/排队中的 Pi 回合')
    await request('/v1/threads/' + encodeURIComponent(threadId) + '/turns/' + encodeURIComponent(turnId) + '/interrupt', 'POST', JSON.stringify({ reason: 'user-stop' }))
    return turnId
  }
function AssistantActionMenu({ groups, action, params, setParams, preview, busy, onChoose, onSend, onCancelParam, onInterrupt, onApply, onCancelPreview }) {
    return h('div', { 'data-ai-action-menu': true },
      groups.map(group => h('div', { key: group.id, 'data-ai-action-group': group.id, style: { marginTop: 8 } },
        h('strong', null, group.label),
        h('div', { className: 'nonlit-actions' },
          group.actions.map(row => h('button', { key: row.id, type: 'button', style: { ...control, opacity: row.disabled ? .55 : 1 }, 'data-ai-action': row.id, 'data-ai-action-disabled': row.disabled ? 'true' : 'false', 'aria-label': 'AI 动作 ' + row.label, disabled: busy || row.disabled, title: row.disabled ? row.disabledReason : row.description, onClick: () => onChoose(row.id) },
            row.label + (row.disabled ? '（' + row.disabledReason + '）' : '')))))),
      action && h('form', { 'data-ai-param-form': action.id, style: { marginTop: 10, display: 'grid', gap: 8 }, onSubmit: event => { event.preventDefault(); onSend() } },
        h('p', null, action.label + ' · 来源 ' + action.sourceId + '@r' + action.sourceRevision + '（仅本次选定版本）'),
        h('p', { className: 'nonlit-muted' }, action.description),
        h('textarea', { rows: 2, 'aria-label': 'AI 动作参数 JSON（可改）', value: params, style: { width: '100%', font: 'inherit' }, onChange: event => setParams(event.target.value) }),
        h('div', { className: 'nonlit-actions' },
          h('button', { type: 'submit', style: primaryControl, disabled: busy, 'data-ai-send': action.id }, '生成预览（不改原稿）'),
          h('button', { type: 'button', style: control, disabled: busy, 'data-ai-param-cancel': true, onClick: onCancelParam }, '取消参数'),
          h('button', { type: 'button', style: control, disabled: busy, 'data-ai-interrupt': true, onClick: onInterrupt }, '取消进行中 Pi 回合'))),
      preview && h('div', { 'data-ai-preview': true, 'data-ai-preview-status': preview.status, style: { marginTop: 10, padding: 10, border: '1px solid var(--ds-border)', borderRadius: 6 } },
        h('strong', null, 'AI 结果预览卡 · ' + preview.actionId + ' · 源 ' + preview.sourceId + '@r' + preview.revision + ' · 尚未写入'),
        preview.candidate && h('pre', { style: { whiteSpace: 'pre-wrap', maxHeight: 220, overflow: 'auto' } }, JSON.stringify(preview.candidate, null, 2)),
        preview.text && h('p', { style: { whiteSpace: 'pre-wrap' } }, preview.text),
        h('div', { className: 'nonlit-actions' },
          h('button', { type: 'button', style: primaryControl, disabled: busy || preview.applied, 'data-ai-apply': true, onClick: onApply }, preview.applied ? '已应用' : '应用（写 owner CRUD/现版本）'),
          h('button', { type: 'button', style: control, disabled: busy || preview.applied, 'data-ai-preview-cancel': true, onClick: onCancelPreview }, '取消应用'))))
  }
export function AssistantActionBar({ api, onAskAgent, source, revision, modelCapabilities = {}, threadId, onApply }) {
    const [open, setOpen] = useState(false), [actionId, setActionId] = useState(''), [params, setParams] = useState('{}')
    const [preview, setPreview] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
    const groups = assistantActionsFor({ modelCapabilities, source, revision })
    const allActions = groups.flatMap(group => group.actions)
    const action = allActions.find(row => row.id === actionId) || null
    const run = async fn => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (failure) { setError(failure.message || String(failure)) } finally { setBusy(false) } }
    const chosen = id => {
      const found = allActions.find(row => row.id === id)
      if (!found || found.disabled) { setError(found ? found.disabledReason : '动作不可用'); return }
      setActionId(id); setParams('{}'); setPreview(null); setError(''); setNotice('')
    }
    const send = () => run(async () => {
      if (!action) throw new Error('先选择一个 AI 动作')
      if (action.disabled) throw new Error(action.disabledReason)
      if (typeof onAskAgent !== 'function') throw new Error('侧会话通道未接入')
      let parsed; try { parsed = params.trim() ? JSON.parse(params) : {} } catch { throw new Error('参数不是合法 JSON（可修改或取消）') }
      const input = buildAssistantActionInput(action.id, { source, params: parsed })
      const reply = await onAskAgent(buildAssistantActionPrompt(input))
      const candidate = reply && typeof reply === 'object' ? reply : null
      setPreview(assistantPreviewOf({ input, reply: candidate, candidateText: candidate && typeof candidate.text === 'string' ? candidate.text : '' }))
      setNotice('AI 结果已入预览卡（尚未应用；需点「应用」写入）')
    })
    const apply = () => run(async () => {
      const verdict = canApplyAssistantPreview(preview, { userConfirmed: true, currentSource: source, currentRevision: revision })
      if (!verdict.ok) throw new Error(verdict.error)
      if (!onApply) throw new Error('当前页尚未接入 owner CRUD 应用入口')
      const result = await onApply(preview)
      setPreview(current => current ? { ...current, applied: true, status: 'applied', applyResult: result ?? null } : current)
      setNotice('已应用到 owner CRUD/现版本（预览卡标记已应用）')
    })
    const interrupt = () => run(async () => setNotice('已用现真实 Pi interrupt 取消回合 ' + await interruptPiTurn(threadId) + '（不保留后台假成功）'))
    return h('section', { 'data-ai-actions': true, 'aria-label': 'AI 动作', style: { padding: 12, border: '1px solid var(--ds-border)', borderRadius: 6, margin: '12px 0' } },
      h('div', { className: 'nonlit-actions' },
        h('strong', null, 'AI 动作'),
        h('button', { type: 'button', style: control, 'data-ai-actions-toggle': true, onClick: () => setOpen(value => !value) }, open ? '收起 AI 动作' : 'AI 动作'),
        h('span', { className: 'nonlit-muted' }, source?.id ? ('来源 ' + source.id + '@r' + source.revision) : '未选定来源')),
      open && h(AssistantActionMenu, { groups, action, params, setParams, preview, busy, onChoose: chosen, onSend: send, onCancelParam: () => { setActionId(''); setPreview(null); setError('') }, onInterrupt: interrupt, onApply: apply, onCancelPreview: () => { setPreview(null); setNotice('已取消应用：预览草稿未写入') } }),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice))
  }
async function chronologyDocsApi(caseId, path, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-docs' + path, 'POST', JSON.stringify({ caseId, ...body }))
    let result; try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
    if (!response.ok) { const err = new Error(typeof result.error === 'string' ? result.error : '操作未完成'); err.status = response.status; throw err }
    return result
  }
function ChronologyProposals({ proposals, busy, onDecide }) {
    if (!proposals.length) return null
    return h('div', { style: { marginBottom: 12 } },
      h('strong', null, '提案（律师逐条裁决；pending 不进事件）'),
      proposals.map(p => h('div', { key: p.id, style: { borderTop: '1px solid ' + color.border, padding: '8px 0' } },
        h('div', null, h('strong', null, p.kind), ' · ' + p.status + ' · ' + p.reason),
        p.events.map(e => h('div', { key: e.id, style: { color: color.muted } }, '→ ' + e.title + (e.disputed ? '（冲突保留两说）' : ''))),
        ['pending', 'deferred'].includes(p.status) && h('div', { style: { marginTop: 4 } },
          button('Accept', () => onDecide(p.id, 'accept'), busy), ' ',
          button('Keep（无改）', () => onDecide(p.id, 'keep'), busy), ' ',
          button('Defer（仍待办）', () => onDecide(p.id, 'defer'), busy)))))
  }
function ChronologyEventsTable({ events, coverage, busy, onToggleReview }) {
    return h('table', { style: { width: '100%', borderCollapse: 'collapse', marginTop: 6 }, 'aria-label': '编年史事件' },
      h('thead', null, h('tr', null, ['日期（精度）', '事件/叙述', '全文引文（精确 span）', '来源覆盖/冲突/review'].map(t => h('th', { key: t, style: leadCell }, t)))),
      h('tbody', null, events.map(e => h('tr', { key: e.id },
        h('td', { style: leadCell }, (e.date.start || e.date.original || '未定') + '（' + e.date.precision + '）'),
        h('td', { style: leadCell }, h('strong', null, e.title), h('div', null, e.detail), e.dispute ? h('div', { style: { color: color.danger } }, '冲突：' + e.dispute) : null),
        h('td', { style: leadCell }, e.accounts.flatMap(a => a.evidence.map((ev, i) => h('div', { key: i, style: { borderBottom: '1px dotted ' + color.border } },
          '「' + (ev.excerpt || '（摘录因来源变化省略）') + '」',
          h('div', { style: { color: color.muted } }, ev.documentName + ' · 字符 ' + ev.charStart + '–' + ev.charEnd + ' · ' + ev.freshness))))),
        h('td', { style: leadCell },
          (coverage || []).filter(c => e.accounts.some(a => a.evidence.some(ev => ev.sourceId === c.sourceId))).map((c, i) => h('div', { key: i }, c.documentName + '：' + c.status)),
          (e.reviewed ? '已 review' : '未 review'), ' ',
          button(e.reviewed ? '取消 review' : '标记 review', () => onToggleReview(e), busy))))))
  }
export function ChronologyPanel({ caseId }) {
    const [state, setState] = useState(null), [preflight, setPreflight] = useState(null)
    const [privilege, setPrivilege] = useState(''), [runMode, setRunMode] = useState('initial')
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
    const [previewRows, setPreviewRows] = useState(null), [exportState, setExportState] = useState(null)
    const run = async fn => { setBusy(true); setError(''); try { await fn() } catch (e) { setError((e.status === 409 ? '来源或版本已变（409），已有状态保留：' : '') + e.message) } finally { setBusy(false) } }
    const load = () => run(async () => setState(await api('/chronology/state?caseId=' + encodeURIComponent(caseId))))
    useEffect(() => { load() }, [caseId])
    if (!state) return h('p', { style: { color: color.muted } }, error || '正在读取编年史…')
    const events = (state.events || []).filter(e => !e.supersededBy?.length), proposals = state.proposals || []
    const post = (path, body) => api(path, { caseId, ...body })
    const decide = (id, decision) => run(async () => { await post('/chronology/proposals/decision', { proposalId: id, decision, expectedRevision: state.revision }); await load() })
    const batchAdditions = () => run(async () => {
      const ids = proposals.filter(p => p.status === 'pending' && p.kind === 'addition').map(p => p.id)
      await post('/chronology/proposals/batch', { proposalIds: ids, expectedRevision: state.revision }); setNotice('批量仅简单 addition：' + ids.length + ' 条'); await load()
    })
    const doRun = () => run(async () => {
      // prepare 每次清空 privilege：privilege 必须在本次显式重选（授权场景）。
      if (!privilege) throw new Error('先重选 privilege（每次 initial/refresh/resume 都要重选）')
      await post('/chronology/run', { expectedRevision: state.revision, privilege, mode: runMode }); setNotice('运行已启动（每段成功即落库）'); await load()
    })
    const doStop = () => run(async () => { await post('/chronology/run/stop', { expectedRevision: state.revision }); setNotice('已请求停止；已落段保留、无伪 complete'); await load() })
    const exportPreview = () => run(async () => {
      const value = await chronologyDocsApi(caseId, '/chronology-export/preview', { expectedRevision: state.revision, scope: 'all-visible', includeHidden: false })
      setExportState(value.snapshot); setNotice('预览已生成（' + value.snapshot.events.length + ' 条，警告 ' + value.snapshot.warnings.length + ' 条）')
    })
    const exportFinal = () => run(async () => {
      const value = await chronologyDocsApi(caseId, '/chronology-export/export', { expectedRevision: state.revision, scope: 'all-visible', includeHidden: false })
      downloadContractFile(value); setNotice('正式导出完成：' + value.filename + '（文档 r' + value.documentRevision + '）')
    })
    const toggleReview = e => run(async () => { await post('/chronology/actions', { expectedRevision: state.revision, action: { type: 'review', eventId: e.id, reviewed: !e.reviewed } }); await load() })
    return h('div', { 'data-chronology': true },
      h('p', { style: { color: color.muted } }, '编年史：每条回对应精确 span；重复句无 occurrence 拒；写 proposal 不等于人批准；prepare 每次清空 privilege，失联错误可重读。'),
      error && h('p', { role: 'alert' }, error, ' ', button('重读', load, busy)),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 } },
        button('preflight', () => run(async () => setPreflight(await api('/chronology/preflight?caseId=' + encodeURIComponent(caseId)))), busy),
        button('assess', () => run(async () => { await post('/chronology/assess', {}); await load() }), busy),
        h('select', { style: control, value: privilege, onChange: e => setPrivilege(e.target.value) },
          h('option', { key: 'none', value: '' }, 'privilege（每次运行前重选）'),
          ['all-cleared', 'mixed', 'stop'].map(v => h('option', { key: v, value: v }, v))),
        h('select', { style: control, value: runMode, onChange: e => setRunMode(e.target.value) },
          ['initial', 'refresh', 'resume'].map(v => h('option', { key: v, value: v }, { initial: 'initial', refresh: 'refresh', resume: 'resume（仅跑失败段）' }[v]))),
        button('run', doRun, busy || !privilege), button('stop', doStop, busy),
        button('仅简单 addition 批量', batchAdditions, busy), button('预览导出', exportPreview, busy), button('正式导出', exportFinal, busy),
        h('span', { style: { color: color.muted, alignSelf: 'center' } }, '编年史 r' + state.revision + (state.run ? ' · run ' + state.run.status : ''))),
      preflight && h('div', { style: { border: '1px solid ' + color.border, borderRadius: 6, padding: 8, marginBottom: 8 } },
        h('strong', null, 'preflight'),
        h('p', null, '源 ' + preflight.sources.length + ' 件 · 预计分节 ' + preflight.estimatedSections + ' · 模型 ' + (preflight.model ? preflight.model.providerID + '/' + preflight.model.modelID : '未配置')),
        h('p', { style: { color: color.muted } }, preflight.workExplanation)),
      exportState && h('div', { 'data-chronology-export-preview': true, style: { border: '1px solid ' + color.border, borderRadius: 6, padding: 8, marginBottom: 8 } },
        h('strong', null, '导出预览 · ' + exportState.events.length + '/' + exportState.totalEvents + ' 条 · revision ' + exportState.revision),
        exportState.warnings.map((w, i) => h('p', { key: i, style: { color: color.muted } }, '· ' + w))),
      h(ChronologyProposals, { proposals, busy, onDecide: decide }),
      previewRows && h('div', { style: { border: '1px solid ' + color.border, borderRadius: 6, padding: 8, marginBottom: 8 } },
        h('strong', null, 'merge/split 预览'), button('关闭预览', () => setPreviewRows(null), busy),
        previewRows.map(e => h('p', { key: e.id }, e.title + ' · 账户 ' + e.accounts.length + ' 条'))),
      h('strong', null, '事件'),
      h(ChronologyEventsTable, { events, coverage: state.coverage, busy, onToggleReview: toggleReview }),
      notice && h('p', { role: 'status' }, notice))
  }
function FolderTreeNodes({ nodes, depth = 0, editing, setEditing, editName, setEditName, moveTo, setMoveTo, disabled, optionsFor, onCreateChild, onDelete, onRename, onMove }) {
    return (nodes || []).map((node) => h('div', { key: node.id, style: { marginLeft: depth * 16, padding: '6px 0', borderBottom: '1px solid var(--ds-border)' } },
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
        h('span', { 'data-folder-id': node.id, 'data-folder-name': node.name }, node.name),
        h('small', { style: { color: color.muted } }, node.id),
        button('新建子夹', () => onCreateChild(node.id), disabled, { 'data-folder-create-child': node.id }),
        button('重命名', () => { setEditing({ id: node.id, mode: 'rename' }); setEditName(node.name) }, disabled, { 'data-folder-rename': node.id }),
        button('移动', () => { setEditing({ id: node.id, mode: 'move' }); setMoveTo(node.parentId || '') }, disabled, { 'data-folder-move': node.id }),
        button('删除', () => onDelete(node.id), disabled, { 'data-folder-delete': node.id })),
      editing?.id === node.id && editing.mode === 'rename' && h('form', { style: { display: 'flex', gap: 8, marginTop: 6 }, onSubmit: (e) => { e.preventDefault(); if (editName.trim()) onRename(node.id) } },
        h('input', { 'aria-label': '文件夹新名称', value: editName, onChange: (e) => setEditName(e.target.value), style: control, required: true }),
        h('button', { type: 'submit', disabled, style: primaryControl }, '保存名称'), button('取消', () => setEditing(null), disabled)),
      editing?.id === node.id && editing.mode === 'move' && h('form', { style: { display: 'flex', gap: 8, marginTop: 6 }, onSubmit: (e) => { e.preventDefault(); onMove(node.id) } },
        h('select', { 'aria-label': '目标父文件夹', value: moveTo, onChange: (e) => setMoveTo(e.target.value), style: control }, optionsFor(node.id)),
        h('button', { type: 'submit', disabled, style: primaryControl }, '保存移动'), button('取消', () => setEditing(null), disabled)),
      h(FolderTreeNodes, { nodes: node.children, depth: depth + 1, editing, setEditing, editName, setEditName, moveTo, setMoveTo, disabled, optionsFor, onCreateChild, onDelete, onRename, onMove })))
  }
export function CaseFoldersTree({ caseId, expectedRevision, api: requestApi, onChanged, busy }) {
    const call = requestApi || api
    const [data, setData] = useState(null), [templates, setTemplates] = useState([]), [templateId, setTemplateId] = useState('')
    const [name, setName] = useState(''), [parentId, setParentId] = useState(''), [editing, setEditing] = useState(null)
    const [editName, setEditName] = useState(''), [moveTo, setMoveTo] = useState('')
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [localBusy, setLocalBusy] = useState(false)
    const load = async () => { try { setData(await call('/folders?caseId=' + encodeURIComponent(caseId))); setError('') } catch (e) { setError(e.message) } }
    const loadTemplates = async () => { try { setTemplates((await call('/templates')).templates || []) } catch (e) { setError(e.message) } }
    useEffect(() => { setData(null); setEditing(null); setError(''); setNotice(''); load(); loadTemplates() }, [caseId])
    const run = async (fn, ok) => {
      setLocalBusy(true); setError(''); setNotice('')
      try {
        const value = await fn()
        if (value && value.tree) setData(value)
        if (ok) setNotice(typeof ok === 'function' ? ok(value) : ok)
        setEditing(null); if (onChanged) await onChanged()
      } catch (e) {
        if (e.status === 409 || e.payload?.code === 'revision_conflict') { setError('案件版本已变化，请刷新后重试：' + e.message); if (onChanged) await onChanged() }
        else setError(e.message)
      } finally { setLocalBusy(false) }
    }
    const disabled = busy || localBusy, folders = data?.folders || []
    const optionsFor = (excludeId) => [h('option', { key: 'root', value: '' }, '顶层')].concat(folders.filter((row) => row.id !== excludeId).map((row) => h('option', { key: row.id, value: row.id }, row.name + ' · ' + row.id.slice(-6))))
    const startEdit = (val) => { setEditing(val); setError('') }
    return h('section', { 'data-case-folders': true, style: { padding: '8px 0' } },
      h('h3', { style: { margin: '0 0 8px', fontSize: 14 } }, '案卷夹'),
      h('p', { style: { color: color.muted } }, `逻辑案卷树（${folders.length} 夹）；同父下同名唯一，套用模板只补缺，不删自建夹、不动原件。`),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 } },
        h('input', { 'aria-label': '新文件夹名称', placeholder: '新文件夹名称', value: name, onChange: (e) => setName(e.target.value), style: control }),
        h('select', { 'aria-label': '新建父文件夹', value: parentId, onChange: (e) => setParentId(e.target.value), style: control }, optionsFor(null)),
        button('新建文件夹', () => { if (!name.trim()) { setError('请填写文件夹名称'); return } run(() => call('/folders/create', { caseId, parentId: parentId || null, name: name.trim(), expectedRevision }), '文件夹已新建') }, disabled || !name.trim(), { 'data-folder-create-root': true }),
        h('select', { 'aria-label': '选择夹模板', value: templateId, onChange: (e) => setTemplateId(e.target.value), style: control }, [h('option', { key: 'none', value: '' }, '选择夹模板')].concat(templates.map((tpl) => h('option', { key: tpl.id, value: tpl.id }, tpl.name)))),
        button('套用模板', () => { if (!templateId) { setError('请先选择夹模板'); return } run(() => call('/folders/apply-template', { caseId, templateId, expectedRevision }), (value) => `模板已套用：新增 ${value?.createdCount ?? 0} 夹`) }, disabled || !templateId, { 'data-folder-apply-template': true })),
      !data ? h('p', { style: { color: color.muted } }, '正在读取案卷夹…') : folders.length === 0 ? h('p', { style: { color: color.muted } }, '暂无案卷夹。')
        : h(FolderTreeNodes, { nodes: data.tree || [], editing, setEditing: startEdit, editName, setEditName, moveTo, setMoveTo, disabled, optionsFor,
          onCreateChild: (id) => { setParentId(id); setName(''); setEditing(null); setError('') },
          onDelete: (folderId) => run(() => call('/folders/delete', { caseId, folderId, expectedRevision }), '文件夹已删除（夹内原件未动）'),
          onRename: (folderId) => run(() => call('/folders/rename', { caseId, folderId, name: editName, expectedRevision }), '文件夹已重命名'),
          onMove: (folderId) => run(() => call('/folders/move', { caseId, folderId, parentId: moveTo || null, expectedRevision }), '文件夹已移动，folderID 不变') }))
  }
