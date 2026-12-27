/* CaseApplication root panel (split across case-app-sections.js and case-app-tabs.js). */
import { IntentSuggestBar, QuickSearchPanel } from '../intent-search.js'
import { WorkProducts } from '../work-products.js'
import { AnalysisTools } from './panel-group-01.js'
import { ExecutionPanel } from './panel-group-02.js'
import { AccessPanel, CasePlaybook, CaseThreads, JurisdictionSelectRegion, WallsPanel } from './panel-group-04.js'
import { AssistantActionBar } from './panel-group-06.js'
import { renderAiReviewList, renderTelemetrySection } from './panel-group-07.js'
import { AnalysisOverviewPanel, PreparationChecklist, locateOpinionSourceTarget } from './panel-group-08.js'
import { RelationsPanoramaSection } from './panel-group-09.js'
import { ConflictFindings } from './panel-group-11.js'
import { CaseBlockersBanner } from './panel-group-14.js'
import { React, api, button, centsOf, centsTextOf, color, fresh, h, money, useEffect, useRef, useState } from './shared-ui.js'
import { CaseActionsStrip, CaseConflictsAndCoverage, CaseFormSection, CaseListSection } from './case-app-sections.js'
import { CaseDetailTabs } from './case-app-tabs.js'

const superseded = () => Object.assign(new Error('案件视图已切换'), { code: 'view_superseded' })

function CaseDetailArticle(p) {
  const { selected, evidence, setForm, caseRequest, activeThreadId, onSelectThread, onAskAgent, onNavigateApplication, analysisFocus, setAnalysisFocus, setTab, locateOpinionSource, bindMemoryForSession, memoryBindBusy, memoryBindNotice, navigateCaseLink, busy, run, open, setError, setNotice } = p
  const cid = selected.case.id
  const showClosure = ['closed', 'archived'].includes(selected.case.case_status) || selected.closure?.fee || selected.case.closureFee?.id
  return h('article', { style: { marginTop: 24, borderTop: `1px solid ${color.border}`, paddingTop: 18 } },
    h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 12 } },
      h('h2', { style: { margin: 0, fontSize: 18 } }, selected.case.title),
      button('编辑', () => setForm({ ...selected.case, amount: money(selected.case.amount_cents), agency_fee: selected.case.agency_fee_cents ? money(selected.case.agency_fee_cents) : '', conflictReviewed: false, conflictReason: '' }), busy)),
    h('p', { style: { color: color.muted } }, `${selected.case.caseNo || '尚无案号'} · ${selected.case.party || '委托人待补充'} · ${selected.case.court || '受理机关待确认'}`),
    h(WorkProducts, { key: cid, caseId: cid, api: caseRequest, evidence }),
    h(RelationsPanoramaSection, { key: 'relations-' + cid, caseId: cid, api }),
    h(renderTelemetrySection, { key: 'telemetry-' + cid, caseId: cid, api: caseRequest }),
    h(renderAiReviewList, { key: 'ai-reviews-' + cid, caseId: cid, api: caseRequest }),
    h(PreparationChecklist, { key: 'prep-' + cid, caseId: cid, onNavigateApplication, onOpenNotes: () => setTab('notes'), onOpenAnalysis: () => setAnalysisFocus((n) => n + 1) }),
    h(AnalysisOverviewPanel, { key: 'analysis-overview-' + cid, caseId: cid, api: caseRequest, onOpenCase: (id) => run(() => open(id)), onLocateSource: locateOpinionSource, focusToken: analysisFocus, eventLimit: 50 }),
    h(CaseConflictsAndCoverage, p),
    h(AssistantActionBar, {
      key: 'case-ai-' + cid, api, onAskAgent, source: { kind: 'case', id: cid, revision: selected.case.revision, title: selected.case.title },
      revision: selected.case.revision, modelCapabilities: { vision: false, modelConfigured: true }, threadId: activeThreadId,
      onApply: async (preview) => {
        if (preview.sourceId !== cid) throw new Error('来源已切换，未应用')
        if (Number(preview.revision) !== Number(selected.case.revision)) throw new Error('版本冲突：当前 r' + selected.case.revision + '，预览基于 r' + preview.revision + '；未覆盖')
        const cand = preview.candidate && typeof preview.candidate === 'object' ? preview.candidate : {}, text = typeof preview.text === 'string' ? preview.text.trim() : ''
        const notes = typeof cand.notes === 'string' ? cand.notes : (text ? ((selected.case.notes ? selected.case.notes + '\n' : '') + text) : null)
        if (notes === null) throw new Error('预览没有可应用的字段候选（仅预览，未写入）')
        const saved = await caseRequest('/workbench/save', { ...selected.case, notes, expectedRevision: preview.revision })
        await open(cid); return saved
      },
    }),
    h(CaseActionsStrip, { selected, busy, memoryBindBusy, memoryBindNotice, bindMemoryForSession, onNavigateApplication, setError, setNotice }),
    h(ExecutionPanel, { caseId: cid, key: cid, navigate: navigateCaseLink }),
    showClosure && h('section', { 'aria-label': '案件结案代理费', style: { padding: 14, border: '1px solid var(--ds-border)', borderRadius: 6, margin: '14px 0' } },
      h('h3', { style: { marginTop: 0 } }, '结案代理费'),
      h('p', null, '主档约定：' + (selected.case.agency_fee_cents === '' ? '尚未确认' : money(selected.case.agency_fee_cents) + '元') + ' · 结案日期：' + (selected.case.closed_on || '尚未登记')),
      selected.closure?.partial?.fee && h('p', { role: 'note', style: { color: color.danger } }, selected.closure.partial.fee),
      selected.closure?.fee ? h('div', null, h('p', { 'aria-label': '实际案件代理费' }, `${money(selected.closure.fee.amount_cents)}元 · ${selected.closure.fee.status === 'received' ? '已收，实际到账日 ' + selected.closure.fee.received_on : '待收'}`), button('打开案件费用台账', () => { if (!onNavigateApplication?.('juscite-revenue', { sourceId: selected.closure.fee.id, caseId: cid })) setError('费用台账入口暂不可用，请刷新应用入口。') }, busy))
        : selected.case.closed_on && !selected.closure?.fee_deleted && button('重试结案代理费入账', () => run(async () => { const r = await caseRequest('/workbench/closure-fee', { id: cid }); await open(cid); setNotice(r.partial?.fee || '案件来源费用已关联，重复提交不会增加记录。') }), busy),
      h('p', { style: { color: color.muted } }, '标的额与代理费分别登记。实际到账、人工改账和删除由唯一费用台账保存；重复结案不覆盖这些记录。')),
    button('核查本案引文', () => { if (!onNavigateApplication?.('juscite-cases-workbench', { caseId: cid }, { id: crypto.randomUUID(), kind: 'checkCitations', payload: { caseId: cid } })) setError('案件引文材料入口不可用') }, busy),
    h(JurisdictionSelectRegion, { key: 'jurisdiction-' + cid, caseId: cid, onAskAgent }),
    h(CasePlaybook, { key: 'playbook-' + cid, caseId: cid }),
    h(CaseThreads, { key: cid, caseId: cid, activeThreadId, onSelectThread }),
    h(CaseBlockersBanner, { key: 'blockers-' + cid, caseId: cid }),
    h(CaseDetailTabs, p))
}

async function openCaseBundle(id, nodeId, { navigationTarget, navigationRef, viewRequest, selected, caseRequest, setLocalNode, setReceipts, setSource, setSelected, setEvidence, setForm, setLinks, setNodeEditing, setEditingParty, setNotePanel, setConflictOpenId, setConflictDetail, setCoverage, setCoverageForm, setWaiverOpen, setEvidenceFocus, setParties, setNoteExtras, setTab }) {
  if (navigationRef.current !== navigationTarget) throw superseded()
  const seq = ++viewRequest.current
  setLocalNode(nodeId || ''); setReceipts([]); setSource('')
  if (selected?.case.id !== id) { setSelected(null); setEvidence([]) }
  setForm(null); setLinks(null); setNodeEditing(null); setEditingParty(null); setNotePanel(null)
  setConflictOpenId(null); setConflictDetail(null); setCoverage(null); setCoverageForm(null); setWaiverOpen(false); setEvidenceFocus(null)
  const [detail, files, aggregate] = await Promise.all([
    caseRequest('/workbench/case?id=' + encodeURIComponent(id)),
    caseRequest('/evidence?caseId=' + encodeURIComponent(id)).catch(async (error) => {
      if (seq !== viewRequest.current || error.code === 'view_superseded') throw superseded()
      if ([401, 403, 404].includes(error.status)) { setSelected(null); setEvidence([]) }
      try { await caseRequest('/materials/read-error', { caseId: id, area: 'evidence' }) } catch (a) { throw new Error('证据读取失败，错误记录未写入。' + a.message) }
      throw new Error('证据读取失败，请重新载入。' + error.message)
    }),
    caseRequest('/cases/detail?id=' + encodeURIComponent(id)),
  ])
  if (seq !== viewRequest.current) throw superseded()
  const actualFiles = files.items || files.evidence || [], isNode = nodeId && detail.nodes.some((n) => n.id === nodeId && n.caseId === id), isEv = nodeId && actualFiles.some((f) => f.id === nodeId && f.caseId === id)
  if (nodeId && !isNode && !isEv) throw new Error('定位节点或材料不属于该案件或已移除，请从来源复核。')
  const closure = ['closed', 'archived'].includes(detail.case.case_status) || detail.case.closureFee?.id ? await caseRequest('/workbench/closure-fee?id=' + encodeURIComponent(id)) : null
  if (seq !== viewRequest.current) throw superseded()
  setSelected({ ...detail, closure, conflicts: aggregate?.conflicts || [] }); setParties(detail.parties); setEvidence(aggregate.evidence || actualFiles); setForm(null)
  const associated = await caseRequest('/workbench/links?caseId=' + encodeURIComponent(id))
  if (seq !== viewRequest.current) throw superseded(); setLinks(associated)
  caseRequest('/workbench/calendar-coverage?caseIds=' + encodeURIComponent(id)).then((v) => { if (seq === viewRequest.current) setCoverage(v.coverage?.[0] || null) }).catch((e) => { if (seq === viewRequest.current) setCoverage({ unavailable: true, reason: e.message }) })
  const noteItems = await Promise.all(detail.notes.map((n) => caseRequest('/notes/item?id=' + encodeURIComponent(n.id)).then((r) => [n.id, r]).catch(() => [n.id, null])))
  if (seq !== viewRequest.current) throw superseded()
  setNoteExtras(Object.fromEntries(noteItems.filter((pair) => pair[1])))
  if (nodeId) setTab(isNode ? 'nodes' : 'evidence')
}

async function saveCaseForm({ form, viewRequest, caseRequest, refresh, open, setNotice }) {
  if (form.id && ['closed', 'archived'].includes(form.case_status)) {
    const seq = viewRequest.current, report = await caseRequest('/workbench/closure-preflight?id=' + encodeURIComponent(form.id))
    if (seq !== viewRequest.current || report.caseId !== form.id) throw superseded()
    const lines = Object.entries({ tasks: '待办', deadlines: '期限', hearings: '庭期', fees: '费用', mail: '未读邮件' }).map(([k, l]) => {
      const c = report.checks[k]
      return l + ' · ' + (c.available ? c.total + ' 项\n' + c.items.map((r) => (r.overdue ? '逾期 ' : '') + r.id + ' ' + (r.title || '')).join('\n') : '未核：' + c.reason)
    })
    if (form.agency_fee === '') lines.push('约定代理费尚未确认，不自动入账。')
    if (!window.confirm(['结案预检', ...lines, report.scope, '确认保存？'].join('\n'))) return
  }
  if (!form.id && (form.firstNote || '').trim()) {
    const bundled = await caseRequest('/cases/bundle', { title: form.title, party: form.party, opponent: form.opponent, firstNote: form.firstNote })
    await refresh(); await open(bundled.case.id); setNotice('案件已建档（含首条办案笔记）'); return
  }
  const result = await caseRequest('/workbench/save', { ...form, amount_cents: centsOf(form.amount), agency_fee_cents: form.agency_fee === '' ? '' : centsTextOf(form.agency_fee, '代理费'), ...(form.id ? { expectedRevision: form.revision } : {}) })
  await refresh(); await open(result.case.id); setNotice('案件已保存')
}

function useCaseEffects({ navigationTarget, pendingIntent, runApplicationIntent, ackApplicationIntent, form, setForm, setLawyerProfiles, setQuickOpen, filterCases, open, run, setTab, setNotice, setFilters, viewRequest, runRequest, setBusy, setLinks, setNodeEditing, setCourtFilter, setRoleFilter, setQuery, setStatus, setSelected, setError }) {
  useEffect(() => {
    const onKey = (e) => { if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k') { e.preventDefault?.(); setQuickOpen(true) } }
    if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('keydown', onKey)
    return () => { if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('keydown', onKey) }
  }, [])
  useEffect(() => {
    const id = navigationTarget?.caseId || navigationTarget?.sourceId
    if (id && !pendingIntent) run(async () => { await open(id, navigationTarget?.caseId ? navigationTarget?.sourceId : undefined); if (typeof navigationTarget?.view === 'string' && navigationTarget.view) setTab(navigationTarget.view) })
  }, [navigationTarget])
  useEffect(() => {
    if (!pendingIntent) return
    runApplicationIntent?.(pendingIntent, () => {
      const { id, kind, payload } = pendingIntent
      void run(async () => {
        try {
          if (kind === 'filterCases') { filterCases({ dueWindow: payload.dueWindow || '', month: payload.month || '', monthField: payload.monthField || '', asOf: payload.asOf }); return }
          if (kind !== 'checkCitations') throw new Error('案件页不支持此动作')
          if (typeof payload.caseId !== 'string' || !payload.caseId) throw new Error('缺少案件编号')
          await open(payload.caseId, payload.sourceId); setTab('evidence'); setNotice('已打开本案材料。请选择文书进入引文核对。')
        } finally { ackApplicationIntent?.(id) }
      })
    })
  }, [pendingIntent])
  useEffect(() => {
    if (!navigationTarget?.filters) return
    setFilters((f) => ({ sort: f.sort, order: f.order, asOf: f.asOf })); viewRequest.current++
    if (runRequest.current > 0) { runRequest.current++; setBusy(false) }
    setLinks(null); setNodeEditing(null); setCourtFilter(typeof navigationTarget.filters.court === 'string' ? navigationTarget.filters.court : '')
    setRoleFilter(typeof navigationTarget.filters.ourRole === 'string' ? navigationTarget.filters.ourRole : '')
    setQuery(''); setStatus(''); setSelected(null); setForm(null); setError('')
  }, [navigationTarget])
  useEffect(() => {
    const req = form && (window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest)
    if (!req) return
    req('/v1/dsh/plugin-api/api/juscite-workspace/profile/profiles', 'GET').then((res) => {
      if (!res?.ok) return
      const data = JSON.parse(res.body), active = (data.profiles || []).filter((p) => p.active !== false)
      setLawyerProfiles(active)
      if (!form.id && !form.profileId && data.defaultProfileId) {
        const def = active.find((p) => p.id === data.defaultProfileId)
        if (def) setForm((prev) => (prev && !prev.profileId ? { ...prev, profileId: def.id, profileSnapshot: { profileId: def.id, revision: def.revision, name: def.name, role: def.role, firm: def.firm, license: def.license } } : prev))
      }
    }).catch(() => {})
  }, [Boolean(form)])
}

function runBindMemory(caseId, activeThreadId, { setMemoryBindBusy, setError, setNotice, setMemoryBindNotice }) {
  if (!caseId) return
  if (!activeThreadId) { setMemoryBindNotice(''); setError('当前没有进行中的会话线程，无法绑定记忆。'); return }
  setMemoryBindBusy(true); setError(''); setNotice(''); setMemoryBindNotice('')
  api('/workbench/case?id=' + encodeURIComponent(caseId))
    .then(() => (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-memory/thread/bind', 'POST', JSON.stringify({ threadId: activeThreadId, caseId })))
    .then((res) => { let r = {}; try { r = JSON.parse(res.body || '{}') } catch {} if (!res.ok) throw new Error(typeof r.error === 'string' ? r.error : (r.error?.message || r.message || '记忆绑定未完成')); setMemoryBindBusy(false); setMemoryBindNotice('已绑定当前会话到本案（绑定版本 ' + (r.bindingRevision ?? '') + '）；新线程将召回本案背景。') })
    .catch((e) => { setMemoryBindBusy(false); setError(e.message) })
}

function runLocateOpinion({ cid, opinion, viewRequest, caseRequest, setEvidence, setError, setEvidenceFocus, setTab }) {
  if (!cid) return
  const seq = viewRequest.current
  void locateOpinionSourceTarget({ caseId: cid, opinion, isCurrent: () => seq === viewRequest.current, loadEvidence: (id) => caseRequest('/evidence?caseId=' + encodeURIComponent(id)) })
    .then((o) => { if (o.reason === 'superseded' || seq !== viewRequest.current) return; if (!o.ok) { setEvidenceFocus(null); setError(o.error || '来源材料不在本案/已失，未跳转'); return } setEvidence(o.evidence); setError(''); setEvidenceFocus(o.target); setTab('evidence') }, (e) => { if (seq === viewRequest.current) setError(e.message) })
}

export function CaseApplication({ navigationTarget, onNavigateApplication, activeThreadId, onSelectThread, onAskAgent, pendingIntent, ackApplicationIntent, runApplicationIntent, hasPage, hasActiveInterview } = {}) {
  const [rows, setRows] = useState([]), [procedures, setProcedures] = useState({}), [query, setQuery] = useState(''), [status, setStatus] = useState('')
  const [courtFilter, setCourtFilter] = useState(''), [roleFilter, setRoleFilter] = useState(''), [selected, setSelected] = useState(null), [form, setForm] = useState(null)
  const [tab, setTab] = useState('nodes'), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(true)
  const [parties, setParties] = useState([]), [evidence, setEvidence] = useState([]), [note, setNote] = useState(''), [source, setSource] = useState(''), [nodeName, setNodeName] = useState('')
  const [conflictCheck, setConflictCheck] = useState(null), [links, setLinks] = useState(null), [nodeEditing, setNodeEditing] = useState(null)
  const [trashRows, setTrashRows] = useState(null), [editingParty, setEditingParty] = useState(null), [noteExtras, setNoteExtras] = useState({}), [notePanel, setNotePanel] = useState(null), [noteBody, setNoteBody] = useState(''), [noteMaterial, setNoteMaterial] = useState('')
  const [conflictOpenId, setConflictOpenId] = useState(null), [conflictDetail, setConflictDetail] = useState(null)
  const [coverage, setCoverage] = useState(null), [coverageForm, setCoverageForm] = useState(null), [waiverOpen, setWaiverOpen] = useState(false), [waiverText, setWaiverText] = useState('')
  const [analysisFocus, setAnalysisFocus] = useState(0), [evidenceFocus, setEvidenceFocus] = useState(null), [quickOpen, setQuickOpen] = useState(false)
  const [importReceipts, setImportReceipts] = useState([]), [moveTargets, setMoveTargets] = useState({}), [lawyerProfiles, setLawyerProfiles] = useState([])
  const [filters, setFilters] = useState({ sort: 'updated', order: 'desc', asOf: new Date().toLocaleDateString('sv-SE') }), [applied, setApplied] = useState(null), [receipts, setReceipts] = useState([]), [localNode, setLocalNode] = useState('')
  const [page, setPage] = useState(1), [total, setTotal] = useState(0), [trashMode, setTrashMode] = useState(false), [memoryBindBusy, setMemoryBindBusy] = useState(false), [memoryBindNotice, setMemoryBindNotice] = useState('')
  const viewRequest = useRef(0), navigationRef = useRef(navigationTarget), runRequest = useRef(0), targetNodeRef = useRef(null), targetEvidenceRef = useRef(null), listSeq = useRef(0)
  navigationRef.current = navigationTarget
  const caseRequest = async (path, body) => { const intent = navigationTarget; if (navigationRef.current !== intent) throw superseded(); const v = await api(path, body); if (navigationRef.current !== intent) throw superseded(); return v }
  const filterCases = (next) => { viewRequest.current++; setSelected(null); setForm(null); setTrashRows(null); setLinks(null); setQuery(''); setStatus(''); setCourtFilter(''); setRoleFilter(''); setFilters({ sort: filters.sort, order: filters.order, asOf: filters.asOf, ...next }) }
  const targetNodeId = localNode || (selected?.case.id === navigationTarget?.caseId ? navigationTarget?.sourceId || '' : ''), activeEvidenceFocus = evidenceFocus && evidenceFocus.caseId === selected?.case.id ? evidenceFocus : null
  useEffect(() => { if (targetNodeId) targetNodeRef.current?.scrollIntoView({ block: 'center' }) }, [targetNodeId, selected?.case.id])
  useEffect(() => { if (targetNodeId || activeEvidenceFocus?.evidenceId) { try { targetEvidenceRef.current?.scrollIntoView({ block: 'center' }) } catch {} } }, [targetNodeId, activeEvidenceFocus?.evidenceId, selected?.case.id, tab])
  const refresh = async () => {
    const seq = ++listSeq.current, params = { ...filters, page: String(page), pageSize: '20', ...(query ? { q: query } : {}), ...(status ? { status } : {}), ...(courtFilter ? { court: courtFilter } : {}), ...(roleFilter ? { our_role: roleFilter } : {}), ...(trashMode ? { lifecycle: 'trash' } : {}) }
    const result = await api('/workbench/cases?' + new URLSearchParams(params))
    if (seq === listSeq.current) { setRows(result.cases); setApplied(result.applied); setTotal(typeof result.total === 'number' ? result.total : result.cases.length) }
  }
  useEffect(() => { setPage(1) }, [query, status, courtFilter, roleFilter, trashMode, filters])
  useEffect(() => { let active = true; setRows([]); setApplied(null); Promise.all([api('/workbench/meta'), refresh()]).then(([meta]) => { if (active) { setProcedures(meta.procedures); setBusy(false) } }).catch((e) => { if (active) { setError(e.message); setBusy(false) } }); return () => { active = false; listSeq.current++ } }, [filters, page, trashMode, query, status, courtFilter, roleFilter])
  const run = async (fn) => { const intent = navigationTarget, runId = ++runRequest.current; setBusy(true); setError(''); setNotice(''); setConflictCheck(null); try { await fn() } catch (e) { if (e.code !== 'view_superseded' && navigationRef.current === intent && runId === runRequest.current) { setError(e.message); setConflictCheck(e.payload?.check || null) } } finally { if (navigationRef.current === intent && runId === runRequest.current) setBusy(false) } }
  const open = (id, nodeId) => openCaseBundle(id, nodeId, { navigationTarget, navigationRef, viewRequest, selected, caseRequest, setLocalNode, setReceipts, setSource, setSelected, setEvidence, setForm, setLinks, setNodeEditing, setEditingParty, setNotePanel, setConflictOpenId, setConflictDetail, setCoverage, setCoverageForm, setWaiverOpen, setEvidenceFocus, setParties, setNoteExtras, setTab })
  useCaseEffects({ navigationTarget, pendingIntent, runApplicationIntent, ackApplicationIntent, form, setForm, setLawyerProfiles, setQuickOpen, filterCases, open, run, setTab, setNotice, setFilters, viewRequest, runRequest, setBusy, setLinks, setNodeEditing, setCourtFilter, setRoleFilter, setQuery, setStatus, setSelected, setError })
  const registerFiles = (paths) => run(async () => { const id = selected.case.id, seq = viewRequest.current, results = []; for (const fromPath of paths) { if (viewRequest.current !== seq) throw superseded(); try { results.push({ fromPath, row: await caseRequest('/evidence', { caseId: id, fromPath, name: fromPath.split(/[\\/]/).at(-1) }) }) } catch (e) { if (e.code === 'view_superseded') throw e; results.push({ fromPath, error: e.message }) } } if (viewRequest.current !== seq) throw superseded(); setEvidence((old) => [...results.filter((x) => x.row).map((x) => x.row), ...old]); setReceipts((old) => [...results, ...old.filter((r) => !paths.includes(r.fromPath))]); setSource('') })
  const save = () => run(() => saveCaseForm({ form, viewRequest, caseRequest, refresh, open, setNotice }))
  const navigateCaseLink = (pg, target) => { if (!onNavigateApplication?.(pg, target)) setError('关联应用入口暂不可用，请刷新应用入口。') }
  const locateOpinionSource = (opinion) => runLocateOpinion({ cid: selected?.case.id, opinion, viewRequest, caseRequest, setEvidence, setError, setEvidenceFocus, setTab })
  const bindMemoryForSession = () => runBindMemory(selected?.case?.id, activeThreadId, { setMemoryBindBusy, setError, setNotice, setMemoryBindNotice })
  const commitNodeState = (node, st) => run(async () => { const r = await caseRequest('/workbench/node-state', { caseId: selected.case.id, nodeId: node.id, status: st, expectedRevision: selected.case.revision }); await open(selected.case.id); setNotice(r.partial?.task || (r.taskSync?.reason === 'manual_state_preserved' ? '节点状态已保存；关联待办保持用户手动状态。' : '节点状态已保存，法律期限状态独立保留。')) })
  const moveNode = (node, move) => run(async () => { await caseRequest('/workbench/node', { caseId: selected.case.id, nodeId: node.id, expectedRevision: selected.case.revision, move }); await open(selected.case.id); setNotice('节点顺序已保存。') })
  const visible = rows.filter((r) => (!status || r.case_status === status) && (!courtFilter || r.court === courtFilter) && (!roleFilter || r.our_role === roleFilter) && (!query || [r.title, r.caseNo, r.party, r.court, r.owner].some((v) => String(v || '').toLowerCase().includes(query.toLowerCase()))))
  const listTotal = total || rows.length, totalPages = Math.max(1, Math.ceil(listTotal / 20))
  return h('section', { 'data-cases-workbench': true, style: { padding: 24, color: color.text, height: '100%', overflow: 'auto', background: color.background, fontSize: 13 } },
    h('header', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 20 } },
      h('div', null, h('h1', { style: { margin: '0 0 5px', fontSize: 22, fontWeight: 600 } }, '案件'), h('span', { style: { color: color.muted } }, `${visible.length} 件${visible.length !== rows.length ? ` / 全部 ${rows.length} 件` : ''} · 本机保存`)),
      h('div', { style: { display: 'flex', gap: 8 } }, button('快捷搜索', () => setQuickOpen(true), false, { 'data-open-quick-search': true, 'aria-label': '快捷搜索案件' }), button('刷新', () => run(async () => { await refresh(); if (selected && !form) await open(selected.case.id) }), busy), button('新建案件', () => { setForm(fresh()); setConflictCheck(null); setError(''); setNotice('') }, busy))),
    h('div', { 'data-intent-bar-mount': true }, h(IntentSuggestBar, { api, caseId: selected?.case?.id || navigationTarget?.caseId || '', hasActiveInterview: hasActiveInterview === true, hasPage, onNavigateApplication, onError: (m) => setError(m) })),
    h(QuickSearchPanel, { open: quickOpen, onClose: () => setQuickOpen(false), api, onOpen: (id) => { setQuickOpen(false); run(() => open(id)) } }),
    error && h('div', { role: 'alert', style: { color: color.danger, marginBottom: 12 } }, error), notice && h('div', { role: 'status', style: { marginBottom: 12 } }, notice),
    h(AnalysisTools, { refresh }), h(AccessPanel, { caseId: selected?.case.id, refresh }), h(WallsPanel, { key: selected?.case.id || 'outside', caseId: selected?.case.id, refresh: async () => { setSelected(null); await refresh() } }),
    conflictCheck && h(ConflictFindings, { check: conflictCheck }),
    form ? h(CaseFormSection, { form, setForm, procedures, lawyerProfiles, busy, save, setConflictCheck, setError })
      : h(React.Fragment, null,
        h(CaseListSection, { rows, visible, procedures, filters, setFilters, applied, filterCases, courtFilter, setCourtFilter, roleFilter, setRoleFilter, query, setQuery, status, setStatus, trashMode, setTrashMode, trashRows, setTrashRows, page, setPage, listTotal, totalPages, selected, listSeq, busy, run, open, refresh, caseRequest, onNavigateApplication, setError, setNotice }),
        selected && h(CaseDetailArticle, { selected, procedures, parties, evidence, setEvidence, links, tab, setTab, setForm, caseRequest, activeThreadId, onSelectThread, onAskAgent, onNavigateApplication, analysisFocus, setAnalysisFocus, locateOpinionSource, bindMemoryForSession, memoryBindBusy, memoryBindNotice, navigateCaseLink, busy, run, open, setError, setNotice, conflictOpenId, setConflictOpenId, conflictDetail, setConflictDetail, coverage, coverageForm, setCoverageForm, waiverOpen, setWaiverOpen, waiverText, setWaiverText, nodeName, setNodeName, nodeEditing, setNodeEditing, targetNodeId, targetNodeRef, commitNodeState, moveNode, editingParty, setEditingParty, source, setSource, receipts, registerFiles, importReceipts, setImportReceipts, moveTargets, setMoveTargets, activeEvidenceFocus, targetEvidenceRef, note, setNote, noteExtras, notePanel, setNotePanel, noteBody, setNoteBody, noteMaterial, setNoteMaterial })))
}
