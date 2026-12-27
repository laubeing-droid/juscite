/* Extracted panel module: panel-group-21.js */
import { api, button, color, control, h, useRef, useState } from './shared-ui.js'

const OA_ACTIONS = [['create-draft', '立案草稿（create-draft）'], ['sync-fields', '合同三字段同步（sync-fields）'], ['lookup-case-guid', '案号查 GUID（只读）'], ['stamp-archive', '盖章与归档（stamp-archive）'], ['open-oa', '半自动打开 OA（open-oa）'], ['conflict-check', '利冲预检（conflict-check）']]
const renderOaPreview = ({ previewData, selectedCaseType, setSelectedCaseType, selectedClientId, setSelectedClientId, selectedGuid, setSelectedGuid, selectedRevision, setSelectedRevision, createAndConfirm }) => h('div', { 'data-oa-preview': true, style: { padding: 8, background: color.card, borderRadius: 6, marginBottom: 8 } },
  h('p', null, `快照哈希：${String(previewData.snapshotHash || '').slice(0, 12)} · 缺项：${(previewData.snapshot?.missingFields || []).join('、') || '无'}`),
  previewData.snapshot?.requiresCaseTypeSelection && h('label', null, '案型（必选）：',
    h('input', { value: selectedCaseType, onChange: (e) => setSelectedCaseType(e.target.value), placeholder: 'civil_first 等', style: control })),
  previewData.snapshot?.requiresClientSelection && h('label', null, '客户候选（必选）：',
    h('select', { value: selectedClientId, onChange: (e) => setSelectedClientId(e.target.value), style: control },
      h('option', { value: '' }, '请选择'),
      (previewData.snapshot.clientCandidates || []).map((c) => h('option', { key: c.id, value: c.id }, `${c.name} (${c.idNumber || c.id})`)))),
  previewData.snapshot?.requiresGuidSelection && h('label', null, 'GUID 候选（必选）：',
    h('select', { value: selectedGuid, onChange: (e) => setSelectedGuid(e.target.value), style: control },
      h('option', { value: '' }, '请选择'),
      (previewData.snapshot.guidCandidates || []).map((g) => h('option', { key: g.guid, value: g.guid }, `${g.caseNo || ''} ${g.guid}`)))),
  previewData.snapshot?.requiresRevisionSelection && h('label', null, '上传文书 revision（必选）：',
    h('input', { type: 'number', value: selectedRevision, onChange: (e) => setSelectedRevision(e.target.value), style: control })),
  button('确认并执行', createAndConfirm))
export function OaWorkflowPanel({ api: requestApi, caseId = '', retainerId = '' } = {}) {
    const call = requestApi || api
    const [action, setAction] = useState('create-draft'), [site, setSite] = useState('default'), [previewData, setPreviewData] = useState(null), [jobs, setJobs] = useState([])
    const [selectedCaseType, setSelectedCaseType] = useState(''), [selectedClientId, setSelectedClientId] = useState(''), [selectedGuid, setSelectedGuid] = useState(''), [selectedRevision, setSelectedRevision] = useState('')
    const [error, setError] = useState(''), [notice, setNotice] = useState('')
    const loadJobs = async () => { try { setJobs((await call('/oa/jobs/list' + (caseId ? `?caseId=${encodeURIComponent(caseId)}` : ''))).jobs || []) } catch (e) { setError(e.message) } }
    const doPreview = async () => { setError(''); setNotice(''); try { setPreviewData(await call('/oa/preview', { action, caseId, retainerId, site })) } catch (e) { setError(e.message) } }
    const createAndConfirm = async () => {
      if (!previewData?.snapshotHash) return
      setError(''); setNotice('')
      try {
        const rev = selectedRevision ? Number(selectedRevision) : undefined
        const created = await call('/oa/jobs', { action, caseId, retainerId, site, selectedClientId, selectedGuid, selectedRevision: rev })
        await call('/oa/jobs/confirm', { id: created.job.id, expectedSnapshotHash: previewData.snapshotHash, selectedCaseType: selectedCaseType || undefined, selectedClientId: selectedClientId || undefined, selectedGuid: selectedGuid || undefined, selectedRevision: rev })
        setNotice(`已提交任务 ${created.job.id}`); await loadJobs()
      } catch (e) { setError(e.message) }
    }
    const cancel = async (id) => { setError(''); try { await call('/oa/jobs/cancel', { id }); await loadJobs() } catch (e) { setError(e.message) } }
    const pendingVerify = jobs.filter((j) => j.status === 'pending_verify')
    return h('section', { 'data-p11-w54-oa-panel': true, style: { border: `1px solid ${color.border}`, borderRadius: 8, padding: 12, marginTop: 12 } },
      h('h3', null, '律所 OA（草稿 / 字段同步 / 盖章归档 / 利冲预检）'),
      h('p', { role: 'note', style: { color: color.muted } }, '对外法院提交须在 OA/官方界面人工完成。凭据仅存本机钥匙串。'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        h('select', { value: action, onChange: (e) => { setAction(e.target.value); setPreviewData(null) }, style: control },
          OA_ACTIONS.map(([v, l]) => h('option', { key: v, value: v }, l))),
        h('input', { value: site, onChange: (e) => setSite(e.target.value), placeholder: '站点标识', style: control }),
        button('预览确认快照（零写入）', doPreview), button('刷新任务列表', loadJobs)),
      previewData && renderOaPreview({ previewData, selectedCaseType, setSelectedCaseType, selectedClientId, setSelectedClientId, selectedGuid, setSelectedGuid, selectedRevision, setSelectedRevision, createAndConfirm }),
      pendingVerify.length > 0 && h('div', { 'data-oa-pending-verify': true, style: { padding: 8, border: `1px solid ${color.danger}`, borderRadius: 6, marginBottom: 8 } },
        h('strong', null, `待核清单（${pendingVerify.length}）：响应不明，严禁自动重发`),
        pendingVerify.map((j) => h('p', { key: j.id }, `${j.id} · ${j.action} · ${j.error?.message || 'pending_verify'}`))),
      jobs.length > 0 && h('ul', { 'data-oa-job-list': true },
        jobs.map((j) => h('li', { key: j.id },
          `${j.id} · ${j.action} · ${j.status}${j.fallbackMode ? `（可转 ${j.fallbackMode}）` : ''} `,
          j.receipt && h('span', null, '回执已记录 '),
          ['waiting_confirm', 'queued', 'running'].includes(j.status) && button('取消', () => cancel(j.id))))),
      notice && h('p', { role: 'status' }, notice), error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }
export function ProjectFoldersTree({ api: requestApi, projectId } = {}) {
    const call = requestApi || api
    const [folders, setFolders] = useState([]), [docs, setDocs] = useState([]), [title, setTitle] = useState('')
    const [docId, setDocId] = useState(''), [docRev, setDocRev] = useState('1'), [error, setError] = useState('')
    const load = async () => {
      if (!projectId) return
      setError('')
      try {
        const q = encodeURIComponent(projectId)
        const [fRes, dRes] = await Promise.all([call(`/nonlit/projects/folders/tree?project_id=${q}`), call(`/nonlit/projects/documents/list?project_id=${q}`)])
        setFolders(fRes.folders || []); setDocs(dRes.documents || [])
      } catch (e) { setError(e.message) }
    }
    const run = async (fn) => { setError(''); try { await fn(); await load() } catch (e) { setError(e.message) } }
    const addFolder = () => projectId && title.trim() && run(async () => { await call('/nonlit/projects/folders/create', { project_id: projectId, title: title.trim() }); setTitle('') })
    const linkDoc = () => projectId && docId.trim() && run(async () => { await call('/nonlit/projects/documents/link', { project_id: projectId, document_id: docId.trim(), document_revision: Number(docRev) || 1 }); setDocId('') })
    const copyDoc = (sourceId) => run(() => call('/nonlit/projects/documents/copy', { project_id: projectId, document_id: sourceId }))
    const moveFolder = (folderId, parentId) => run(() => call('/nonlit/projects/folders/move', { id: folderId, parent_id: parentId || null }))
    return h('section', { 'data-p12-w50-folders': true },
      h('h4', null, '项目资料夹与文书空间'),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
        h('input', { value: title, onChange: (e) => setTitle(e.target.value), placeholder: '新资料夹名', style: control }),
        button('新建资料夹', addFolder), button('刷新', load)),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
        h('input', { value: docId, onChange: (e) => setDocId(e.target.value), placeholder: '关联 documentId', style: control }),
        h('input', { type: 'number', value: docRev, onChange: (e) => setDocRev(e.target.value), style: { ...control, width: 72 } }),
        button('关联现文书', linkDoc)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('ul', null, folders.map((f) => h('li', { key: f.id },
        f.title, ' ',
        h('select', { value: f.parent_id || '', onChange: (e) => moveFolder(f.id, e.target.value), style: control },
          h('option', { value: '' }, '顶层'),
          folders.filter((o) => o.id !== f.id).map((o) => h('option', { key: o.id, value: o.id }, `移入 ${o.title}`)))))),
      h('ul', null, docs.map((d) => h('li', { key: d.id },
        `${d.document_id} r${d.document_revision} [${d.link_kind === 'copied' ? '独立副本' : '关联'}] `,
        d.link_kind === 'linked' && button('复制为独立稿', () => copyDoc(d.document_id))))))
  }
export function P12W50ProjectThreadsPanel({ api: requestApi, projectId } = {}) {
    const call = requestApi || api
    const [threads, setThreads] = useState([])
    const [threadId, setThreadId] = useState('')
    const [error, setError] = useState('')
    const load = async () => {
      if (!projectId) return
      try { const res = await call(`/nonlit/projects/threads/list?project_id=${encodeURIComponent(projectId)}`); setThreads(res.threads || []) }
      catch (e) { setError(e.message) }
    }
    const attach = async () => {
      if (!projectId || !threadId.trim()) return
      try { await call('/nonlit/projects/threads/attach', { project_id: projectId, thread_id: threadId.trim() }); setThreadId(''); await load() }
      catch (e) { setError(e.message) }
    }
    const detach = async (tid) => {
      try { await call('/nonlit/projects/threads/detach', { project_id: projectId, thread_id: tid }); await load() }
      catch (e) { setError(e.message) }
    }
    return h('section', { 'data-p12-w50-threads': true },
      h('h4', null, '项目对话（关联 Pi 会话）'),
      h('div', { style: { display: 'flex', gap: 6, marginBottom: 6 } },
        h('input', { value: threadId, onChange: (e) => setThreadId(e.target.value), placeholder: '现有 threadId', style: control }),
        button('关联当前会话', attach),
        button('刷新', load)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      h('ul', null, threads.map((t) => h('li', { key: t.id },
        `${t.thread_id} · 引用 ${(t.selected_refs || []).length} `,
        button('取消关联', () => detach(t.thread_id))))))
  }
export function MatterContextForm({ api: requestApi, projectId } = {}) {
    const call = requestApi || api
    const [ctxView, setCtxView] = useState(null)
    const [jurisdictions, setJurisdictions] = useState('')
    const [playbookId, setPlaybookId] = useState('')
    const [posture, setPosture] = useState('')
    const [error, setError] = useState('')
    const load = async () => {
      if (!projectId) return
      try {
        const res = await call(`/nonlit/projects/context?project_id=${encodeURIComponent(projectId)}`)
        setCtxView(res)
        setJurisdictions((res.effective?.jurisdictions || []).join(','))
        setPlaybookId(res.effective?.playbookId || '')
        setPosture(res.effective?.posture || '')
      } catch (e) { setError(e.message) }
    }
    const save = async () => {
      if (!projectId) return
      setError('')
      try {
        const res = await call('/nonlit/projects/context', {
          project_id: projectId,
          context: { jurisdictions: jurisdictions.split(',').map((s) => s.trim()).filter(Boolean), playbookId: playbookId.trim(), posture },
        })
        setCtxView(res)
      } catch (e) { setError(e.message) }
    }
    return h('section', { 'data-p12-w50-context': true },
      h('h4', null, 'Matter 上下文'),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        h('input', { value: jurisdictions, onChange: (e) => setJurisdictions(e.target.value), placeholder: '法域（逗号分隔）', style: control }),
        h('input', { value: playbookId, onChange: (e) => setPlaybookId(e.target.value), placeholder: 'playbookId', style: control }),
        h('select', { value: posture, onChange: (e) => setPosture(e.target.value), style: control },
          h('option', { value: '' }, '默认姿态'),
          h('option', { value: 'client-favorable' }, 'client-favorable'),
          h('option', { value: 'balanced' }, 'balanced'),
          h('option', { value: 'conservative' }, 'conservative')),
        button('读取', load),
        button('保存覆盖', save)),
      ctxView && h('p', { style: { color: color.muted } },
        `继承字段：${Object.entries(ctxView.inherited || {}).filter(([, v]) => v).map(([k]) => k).join('、') || '无'} · 覆盖字段：${Object.entries(ctxView.overridden || {}).filter(([, v]) => v).map(([k]) => k).join('、') || '无'}`),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }
export function ProjectWorkspacePanel({ api: requestApi, projectId } = {}) {
    const call = requestApi || api
    const [ws, setWs] = useState(null)
    const [rid, setRid] = useState('')
    const [error, setError] = useState('')
    const load = async () => {
      if (!projectId) return
      try { setWs(await call(`/nonlit/projects/workspace?project_id=${encodeURIComponent(projectId)}`)) }
      catch (e) { setError(e.message) }
    }
    const saveDeliv = async () => {
      if (!projectId || !rid.trim()) return
      try { await call('/nonlit/projects/workspace/save', { project_id: projectId, resource_kind: 'deliverable', resource_id: rid.trim() }); setRid(''); await load() }
      catch (e) { setError(e.message) }
    }
    const archive = async () => {
      if (!projectId) return
      try { await call('/nonlit/projects/workspace/archive', { project_id: projectId }); await load() }
      catch (e) { setError(e.message) }
    }
    return h('section', { 'data-p12-w50-workspace': true },
      h('h4', null, 'AI 事务工作区（资料 / 成品 / 会话）'),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        h('input', { value: rid, onChange: (e) => setRid(e.target.value), placeholder: '成品 docs ID', style: control }),
        button('保存为成品', saveDeliv),
        button('归档工作区（不删原件）', archive),
        button('刷新', load)),
      ws && h('p', null, `状态：${ws.archive_status} · 资料 ${ws.materials?.length || 0} · 成品 ${ws.deliverables?.length || 0} · 会话 ${ws.threads?.length || 0}`),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error))
  }
export function ProjectWorkbenchTab({ api: requestApi, projectId } = {}) {
    return h('div', { 'data-p12-w50-workbench': true, style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 } },
      h('div', null,
        h(MatterContextForm, { api: requestApi, projectId }),
        h(ProjectFoldersTree, { api: requestApi, projectId })),
      h('div', null,
        h(P12W50ProjectThreadsPanel, { api: requestApi, projectId }),
        h(ProjectWorkspacePanel, { api: requestApi, projectId })))
  }
export function CaseDocDrawer({ caseId, documents = [], error = '', onNavigateApplication } = {}) {
    const [open, setOpen] = useState(false)
    const triggerRef = useRef(null)
    const close = () => { setOpen(false); triggerRef.current?.focus?.() }
    return h('div', { 'data-p12-w50-doc-drawer': true },
      h('button', { type: 'button', ref: triggerRef, onClick: () => setOpen((v) => !v), style: control }, open ? '收起文档抽屉' : `文档抽屉（${documents.length}）`),
      open && h('aside', { role: 'region', 'aria-label': '案件文档抽屉', style: { border: `1px solid ${color.border}`, padding: 10, marginTop: 6, background: color.card } },
        button('关闭', close),
        error && h('p', { role: 'alert', style: { color: color.danger } }, error),
        h('ul', null, documents.map((d) => h('li', { key: `${d.id}:${d.revision || 1}` },
          button(`${d.title || d.id} r${d.revision || 1}`, () => onNavigateApplication?.({ caseId, documentId: d.id, revision: d.revision || 1 })))))))
  }
