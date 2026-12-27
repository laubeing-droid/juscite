/* Extracted panel module: panel-group-08.js */
import { ANALYSIS_DECISION_LABEL, ANALYSIS_STATUS_LABEL, EventStreamList } from './panel-group-07.js'
import { StaleMarkChip } from './panel-group-10.js'
import { api, button, color, control, h, useEffect, useRef, useState } from './shared-ui.js'

function AnalysisCountsBar({ overview }) {
    const counts = overview.counts?.runs || { pending: 0, reviewed: 0, bridge_missing: 0, failed: 0 }
    return h('div', { 'data-analysis-counts': true, style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 } },
      h('span', { 'data-analysis-count': 'pending' }, '待核 ' + counts.pending),
      h('span', { 'data-analysis-count': 'reviewed' }, '已复核 ' + counts.reviewed),
      h('span', { 'data-analysis-count': 'bridge_missing' }, '桥未接 ' + counts.bridge_missing),
      h('span', { 'data-analysis-count': 'failed' }, '失败 ' + counts.failed),
      (overview.coverage?.partial || []).length > 0 && h('span', { role: 'note', style: { color: color.danger } }, '部分来源不可用：' + overview.coverage.partial.join('、')),
      h('span', { style: { color: color.muted } }, overview.scope))
  }
function AnalysisRunRow({ row, caseId, staleMark, open, docId, busy, onToggle, onRefresh, onPublish, onLocateSource, onDocId }) {
    const stale = row.stale === true
    const opinionSource = row.source || (row.result && typeof row.result === 'object' ? row.result.source : null)
    const opinionBlocks = row.blocks ?? (row.result && typeof row.result === 'object' ? row.result.blocks : null)
    return h('div', { 'data-analysis-run': row.id, 'data-run-stale': stale ? 'true' : 'false', 'data-run-status': row.status, style: { padding: '8px 0', borderBottom: '1px solid var(--ds-border)' } },
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
        h('strong', null, row.kind),
        h('span', { 'data-run-badge': row.status }, ANALYSIS_STATUS_LABEL[row.status] || row.status),
        stale && h('span', { 'data-run-stale-badge': true, style: { background: '#fff3b0', color: '#6b5300', padding: '1px 6px', borderRadius: 4 } }, '输入已变化'),
        h(StaleMarkChip, { mark: staleMark, onRefresh, busy }),
        row.published && h('span', { 'data-run-published': true }, '已发布定稿'),
        h('span', { style: { color: color.muted } }, new Date(row.createdAt).toLocaleString()),
        button(open ? '收起' : '展开', onToggle, false, { 'data-run-toggle': row.id }),
        button('发布为律师定稿', onPublish, busy || stale, { 'data-run-publish': row.id }),
        opinionSource && onLocateSource && button('定位来源', () => onLocateSource({ id: row.id, caseId: row.caseId || caseId, source: opinionSource, blocks: opinionBlocks }), false, { 'data-locate-source': row.id }),
        h('input', { 'aria-label': '文书ID（可选）', placeholder: '文书ID（可选）', value: docId, style: { ...control, minWidth: 120 }, onChange: (e) => onDocId(e.target.value) })),
      open && h('div', { 'data-run-detail': row.id, style: { marginTop: 8 } },
        row.parse_error && h('p', { role: 'note', style: { color: color.danger } }, '结果解析失败：' + String(row.result ?? '')),
        h('p', null, '建议：' + (row.suggestion ?? '—')),
        h('p', null, '定稿：' + (row.finalText ?? '—')),
        h('p', null, '决定：' + (ANALYSIS_DECISION_LABEL[row.decision] || row.decision || '—')),
        h('p', null, '理由：' + (row.reason || '—')),
        h('p', { style: { color: color.muted } }, '输入基准版本：' + row.basisRevision + ' · 复核：' + (row.reviewed ? '是' : '否') + ' · 发布：' + (row.published ? '是' : '否'))))
  }
export function AnalysisOverviewPanel({ caseId, api: requestApi, onOpenCase, focusToken = 0, eventLimit = 50, onLocateSource, updates = [] }) {
    const request = requestApi || api, PAGE = 20
    const [overview, setOverview] = useState(null), [runs, setRuns] = useState(null), [offset, setOffset] = useState(0)
    const [expanded, setExpanded] = useState(''), [docIds, setDocIds] = useState({}), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    // P13-W52（C014）：/analysis/stale 陈旧标注按 requestId 对齐到行。
    const [staleMarks, setStaleMarks] = useState({})
    const sectionRef = useRef(null), seq = useRef(0)
    const load = async (nextOffset = offset) => {
      const token = ++seq.current; setError('')
      try {
        const [ov, rv, sv] = await Promise.all([
          request('/analysis/overview?id=' + encodeURIComponent(caseId)),
          request('/analysis/runs?caseId=' + encodeURIComponent(caseId) + '&limit=' + PAGE + (nextOffset > 0 ? '&offset=' + nextOffset : '')),
          request('/analysis/stale?caseId=' + encodeURIComponent(caseId)),
        ])
        if (token !== seq.current) return
        setOverview(ov); setRuns(rv); setStaleMarks(Object.fromEntries(((sv && sv.results) || []).map((row) => [row.id, row])))
      } catch (e) { if (token === seq.current) setError(e.message) }
    }
    const runAct = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    // P13-W52（C014）：「刷新此产物」＝用户显式触发走现复核重跑路径（案件画像抽取 reaggregate）；无自动重算，旧结果行保留可回查。
    const refreshRun = (row) => runAct(async () => { await request('/extraction/reaggregate', { caseId }); setNotice('已提交显式重跑（' + row.id + ' 所在分析族）；旧结果版本保留可回查。'); await load(offset) })
    const publish = (row) => runAct(async () => {
      const result = await request('/analysis/publish', { caseId, requestId: row.id, confirm: true, expectedRevision: overview?.case?.revision, ...(docIds[row.id]?.trim() ? { documentId: docIds[row.id].trim() } : {}) })
      setNotice('已登记发布：' + result.id); await load(offset)
    }) // 409「未经人工复核」/「输入基准已陈旧」原样显示
    useEffect(() => { setOverview(null); setRuns(null); setOffset(0); setExpanded(''); setNotice(''); setError(''); load(0); return () => { seq.current++ } }, [caseId])
    // P13-W51（U0346）：同案更新先本地按 id 分派（异案整批拒绝、已删行不复活），随后立即重取服务端权威列表覆盖。
    useEffect(() => {
      if (!Array.isArray(updates) || updates.length === 0) return
      setRuns((current) => current ? { ...current, runs: applyCaseUpdateList(caseId, current.runs || [], updates) } : current)
      load(offset)
    }, [updates, caseId])
    useEffect(() => { if (focusToken > 0) { try { sectionRef.current?.scrollIntoView?.({ block: 'start' }) } catch { /* jsdom 无滚动 */ } } }, [focusToken])
    const goto = (next) => { setOffset(next); load(next) }
    const rows = runs?.runs || [], total = runs?.total ?? rows.length, pageNo = Math.floor(offset / PAGE) + 1
    return h('section', { ref: sectionRef, 'data-analysis-overview': true, 'aria-label': '分析', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } },
      h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, '分析'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      overview && h(AnalysisCountsBar, { overview }),
      !runs ? (!error && h('p', { style: { color: color.muted } }, '正在读取分析运行…')) :
      rows.length === 0 ? h('p', { style: { color: color.muted } }, '本案尚无 AI 分析运行。') :
      h('div', null, rows.map((row) => h(AnalysisRunRow, {
        key: row.id, row, caseId, staleMark: staleMarks[row.id], open: expanded === row.id, docId: docIds[row.id] || '', busy,
        onToggle: () => setExpanded(expanded === row.id ? '' : row.id), onRefresh: () => refreshRun(row), onPublish: () => publish(row),
        onLocateSource, onDocId: (v) => setDocIds((old) => ({ ...old, [row.id]: v })),
      }))),
      runs && h('div', { 'data-analysis-pagination': true, style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 } },
        button('上一页', () => goto(Math.max(0, offset - PAGE)), busy || offset <= 0, { 'data-runs-prev': true }),
        h('span', { 'data-runs-page': true }, '第 ' + pageNo + ' 页 · 共 ' + total + ' 条'),
        button('下一页', () => goto(offset + PAGE), busy || offset + PAGE >= total, { 'data-runs-next': true })),
      h(EventStreamList, { caseId, api: request, onOpenCase, limit: eventLimit }))
  }
const PREPARATION_STEPS = [
    { key: 'facts', label: '事实整理', page: 'juscite-cases-workbench', target: { view: 'facts' } },
    { key: 'issues', label: '争点梳理', page: 'juscite-knowledge', target: {} },
    { key: 'research', label: '类案研究', page: 'juscite-knowledge', target: {} },
    { key: 'contract', label: '合同/文件审查', page: 'case-nonlit', target: {} },
    { key: 'draft', label: '文书初稿', page: 'docs-writing', target: {} },
    { key: 'evidence', label: '证据核对', page: 'juscite-cases-workbench', target: { view: 'evidence' } },
    { key: 'deadline', label: '期限核对', page: 'butler-deadlines', target: {} },
    { key: 'notes', label: '沟通记录', local: 'notes' },
    { key: 'closing', label: '结案评估', local: 'analysis' },
  ]
export function PreparationChecklist({ caseId, onNavigateApplication, onOpenNotes, onOpenAnalysis }) {
    const [unavailable, setUnavailable] = useState({})
    const [notice, setNotice] = useState('')
    const [lastNav, setLastNav] = useState(null)
    const click = (step) => {
      if (step.local === 'notes') { onOpenNotes?.(); setNotice('已切换到本页「办案笔记」页签'); return }
      if (step.local === 'analysis') { onOpenAnalysis?.(); setNotice('已定位到本页「分析」区块'); return }
      const target = { caseId, ...(step.target || {}) }
      if (!onNavigateApplication?.(step.page, target)) {
        setUnavailable((old) => ({ ...old, [step.key]: true }))
        setNotice(step.label + '：入口未接入')
        return
      }
      setLastNav({ key: step.key, page: step.page })
      setNotice('已打开「' + step.label + '」入口')
    }
    return h('section', { 'data-preparation-checklist': true, 'aria-label': '办理准备', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } },
      h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, '办理准备'),
      h('p', { style: { color: color.muted } }, '每一步只触发该步拥有者的入口；未接入的步骤不影响其余步骤与直接写文书。'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } }, PREPARATION_STEPS.map((step) => {
        const missing = unavailable[step.key] === true
        return button(step.label + (missing ? '（入口未接入）' : ''), () => click(step), missing, {
          key: step.key, 'data-prep-step': step.key,
          'data-prep-unavailable': missing ? 'true' : 'false',
          'aria-label': '办理准备 ' + step.label + (missing ? ' 入口未接入' : ''),
        })
      })),
      notice && h('p', { role: 'status', 'data-prep-notice': true }, notice),
      lastNav && h('span', { 'data-prep-last-nav': lastNav.key, style: { display: 'none' } }, lastNav.page))
  }
export function applyCaseUpdateList(currentCaseId, rows, updates) {
    const current = Array.isArray(rows) ? rows : []
    const list = Array.isArray(updates) ? updates : []
    if (typeof currentCaseId !== 'string' || currentCaseId === '') return current
    for (const update of list) {
      if (!update || typeof update !== 'object') continue
      const caseId = update.caseId ?? update.case_id ?? update.row?.caseId ?? update.row?.case_id
      if (typeof caseId === 'string' && caseId !== '' && caseId !== currentCaseId) return current
    }
    const out = current.slice()
    for (const update of list) {
      if (!update || typeof update !== 'object' || !update.row || typeof update.row !== 'object') continue
      const row = update.row
      if (typeof row.id !== 'string' || row.id === '') continue
      const at = out.findIndex((item) => item && item.id === row.id)
      if (update.op === 'updated') {
        if (at >= 0) out[at] = row
      } else if (update.op === 'added') {
        if (at < 0) out.push(row)
      }
    }
    return out
  }
export function buildReferenceFreshness(snapshot, current, results) {
    const now = current && typeof current === 'object' ? current : {}
    const caseId = typeof now.caseId === 'string' ? now.caseId : ''
    const refs = Array.isArray(now.refs)
      ? now.refs.filter((ref) => ref && typeof ref.evidenceId === 'string' && ref.evidenceId !== '')
      : []
    if (refs.length === 0) return { allowed: true, snapshotValid: false, stale: [], message: '', query: '' }
    const normalized = refs.map((ref) => ({ evidenceId: ref.evidenceId, revision: ref.revision, ...(typeof ref.name === 'string' && ref.name ? { name: ref.name } : {}) }))
    const prev = snapshot && typeof snapshot === 'object' ? snapshot : null
    const snapshotValid = !!prev && prev.caseId === caseId && prev.revision === now.revision
      && Array.isArray(prev.refs) && prev.refs.length === normalized.length
      && prev.refs.every((ref, index) => ref && ref.evidenceId === normalized[index].evidenceId && ref.revision === normalized[index].revision)
    if (!snapshotValid) {
      return { allowed: false, snapshotValid: false, stale: normalized.map((ref) => ({ ...ref, stale: true })), message: '案件或引用已变化，请重新选择引用', query: '' }
    }
    const query = 'caseId=' + encodeURIComponent(caseId) + '&refs=' + encodeURIComponent(JSON.stringify(normalized.map(({ evidenceId, revision }) => ({ evidenceId, revision }))))
    if (!Array.isArray(results)) return { allowed: false, snapshotValid: true, stale: [], message: '', query }
    const freshById = new Map(results.filter((row) => row && typeof row.evidenceId === 'string').map((row) => [row.evidenceId, row.fresh === true]))
    const stale = normalized.filter((ref) => freshById.get(ref.evidenceId) !== true)
    if (stale.length > 0) {
      return { allowed: false, snapshotValid: true, stale, message: '引用已变化：' + stale.map((ref) => ref.name || ref.evidenceId).join('、') + '，请重新选择', query }
    }
    return { allowed: true, snapshotValid: true, stale: [], message: '', query }
  }
export async function verifyReferenceFreshness({ api: requestApi, snapshot, current }) {
    const request = requestApi || api
    let outcome = buildReferenceFreshness(snapshot, current)
    if (outcome.allowed || !outcome.snapshotValid) return outcome
    const response = await request('/workbench/freshness?' + outcome.query)
    return buildReferenceFreshness(snapshot, current, response?.results)
  }
export function ReferenceFreshnessBar({ caseId, revision, api: requestApi, initialRefs = [], onSend }) {
    const request = requestApi || api
    const initial = Array.isArray(initialRefs) ? initialRefs : []
    const [refs, setRefs] = useState(initial)
    const [snapshot, setSnapshot] = useState(initial.length ? { caseId, revision, refs: initial } : null)
    const [draft, setDraft] = useState('')
    const [staleIds, setStaleIds] = useState([])
    const [message, setMessage] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const activeSnapshot = snapshot && snapshot.caseId === caseId && snapshot.revision === revision ? snapshot : null
    const selectReferences = (next) => {
      const picked = Array.isArray(next) ? next : []
      setRefs(picked); setSnapshot({ caseId, revision, refs: picked }); setStaleIds([]); setMessage(''); setNotice('')
    }
    const send = async () => {
      if (busy) return
      setBusy(true); setMessage(''); setNotice(''); setStaleIds([])
      try {
        const outcome = await verifyReferenceFreshness({ api: request, snapshot: activeSnapshot, current: { caseId, revision, refs } })
        if (!outcome.allowed) {
          setStaleIds(outcome.stale.map((ref) => ref.evidenceId))
          setMessage(outcome.message || '引用已变化，请重新选择')
          return
        }
        onSend?.({ caseId, revision, refs, draft })
        setNotice('已发送（引用新鲜度通过）')
      } catch (error) {
        setMessage(error.message)
      } finally {
        setBusy(false)
      }
    }
    return h('section', { 'data-reference-freshness': true, 'aria-label': '引用新鲜度', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('strong', null, '引用与发送检查'),
      h('div', { 'data-reference-chips': true, style: { display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0' } },
        refs.map((ref) => {
          const broken = staleIds.includes(ref.evidenceId) || (refs.length > 0 && snapshot !== null && !activeSnapshot)
          return h('span', { key: ref.evidenceId, 'data-reference-chip': ref.evidenceId, 'data-reference-stale': broken ? 'true' : 'false', style: { padding: '2px 6px', borderRadius: 4, border: '1px solid ' + (broken ? color.danger : color.border), color: broken ? color.danger : undefined } }, (ref.name || ref.evidenceId) + (broken ? '（已变化）' : ''))
        })),
      h('textarea', { 'aria-label': '发送草稿', value: draft, rows: 2, style: { ...control, width: '100%' }, onChange: (event) => setDraft(event.target.value) }),
      message && h('p', { role: 'alert', 'data-reference-message': true, style: { color: color.danger } }, message),
      notice && h('p', { role: 'status', 'data-reference-notice': true }, notice),
      h('div', { style: { display: 'flex', gap: 8, marginTop: 6 } },
        button('发送', send, busy, { 'data-reference-send': true }),
        refs.length > 0 && button('重建引用快照', () => selectReferences(refs.map((ref) => ({ ...ref }))), busy, { 'data-reference-rebuild': true })))
  }
export function resolveOpinionSource(opinion, evidenceRows) {
    const source = opinion?.source
    if (!source || typeof source !== 'object' || typeof source.evidenceId !== 'string' || !source.evidenceId) {
      return { ok: false, reason: 'invalid', error: '', evidenceId: '', page: null, blockId: '', blockRecorded: false, label: '', target: null }
    }
    const page = Number.isFinite(Number(source.page)) ? Number(source.page) : 0
    const blockId = typeof source.blockId === 'string' ? source.blockId : ''
    const rows = Array.isArray(evidenceRows) ? evidenceRows : []
    if (!rows.some((row) => row && row.id === source.evidenceId)) {
      return { ok: false, reason: 'missing', error: '来源材料不在本案/已失，未跳转', evidenceId: source.evidenceId, page, blockId, blockRecorded: false, label: '', target: null }
    }
    const index = opinion?.blocks ?? opinion?.blockIndex ?? null
    const blockRecorded = blockId !== '' && (Array.isArray(index)
      ? index.some((block) => block && (block.blockId === blockId || block.id === blockId))
      : !!index && typeof index === 'object' && Object.hasOwn(index, blockId))
    const marker = source.block ?? source.blockIndex ?? blockId
    const label = blockRecorded ? `第 ${page} 页·块 ${marker}` : `第 ${page} 页（仅页级）`
    return { ok: true, reason: 'ok', error: '', evidenceId: source.evidenceId, page, blockId, blockRecorded, label,
      target: { caseId: opinion?.caseId || '', evidenceId: source.evidenceId, page, blockId, blockRecorded, label } }
  }
export async function locateOpinionSourceTarget({ caseId, opinion, loadEvidence, isCurrent }) {
    const current = typeof isCurrent === 'function' ? isCurrent : () => true
    const source = opinion?.source
    if (!source || typeof source !== 'object' || typeof source.evidenceId !== 'string' || !source.evidenceId) return { ok: false, reason: 'invalid', error: '' }
    if (opinion?.caseId && caseId && opinion.caseId !== caseId) return { ok: false, reason: 'other_case', error: '来源材料不在本案/已失，未跳转' }
    if (!current()) return { ok: false, reason: 'superseded', error: '' }
    const value = await loadEvidence(caseId)
    if (!current()) return { ok: false, reason: 'superseded', error: '' }
    const rows = Array.isArray(value) ? value : (Array.isArray(value?.evidence) ? value.evidence : Array.isArray(value?.items) ? value.items : [])
    const resolved = resolveOpinionSource({ ...opinion, caseId: opinion?.caseId || caseId }, rows)
    return { ...resolved, evidence: rows }
  }
