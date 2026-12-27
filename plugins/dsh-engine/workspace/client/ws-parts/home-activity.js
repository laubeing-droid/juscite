import { h, useState, useEffect, useRef, homeRequest, fmtMoney } from './api.js'
import { privacyCases } from './privacy-core.js'

const TASK_KNOWN_STATUS = ['running', 'stopping', 'queued', 'succeeded', 'completed', 'failed', 'cancelled', 'aborted', 'interrupted', 'draft', 'partial', 'stale']
const SEARCH_SCOPE_NOTE = '公开网页联网搜索 · 来源与摘要属不可信外部内容 · 摘要为生成概括非原文 · 不等于法条原文或法律结论（本地法律库/授权案卷另行读取）'

export function HomeTrend({ rows, series, money = false, label }) {
  if (!rows) return h('p', null, '此来源暂不可读取，未用零值补齐趋势。')
  if (!rows.length) return h('p', null, '此日期范围没有已登记数据。')
  const amount = v => money ? BigInt(String(v || '0').replace('.', '')) : BigInt(v || 0)
  const maximum = rows.reduce((max, row) => series.reduce((m, it) => amount(row[it.key]) > m ? amount(row[it.key]) : m, max), 0n) || 1n
  const xy = (row, idx, key) => [36 + (rows.length === 1 ? 250 : idx * 500 / (rows.length - 1)), 112 - Number(amount(row[key]) * 9000n / maximum) / 100]
  return h('figure', { className: 'juscite-home-trend', 'aria-label': label },
    h('svg', { viewBox: '0 0 572 146', role: 'img', 'aria-label': label },
      [22, 67, 112].map(y => h('line', { key: y, x1: 36, x2: 536, y1: y, y2: y, stroke: 'currentColor', opacity: 0.12 })),
      series.map((it, idx) => h('g', { key: it.key },
        money && h('polygon', { points: '36,112 ' + rows.map((r, i) => xy(r, i, it.key).join(',')).join(' ') + ' 536,112', fill: 'currentColor', opacity: 0.08 }),
        h('polyline', { points: rows.map((r, i) => xy(r, i, it.key).join(',')).join(' '), fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeDasharray: idx ? '5 4' : undefined, opacity: idx ? 0.45 : 1 }),
        rows.map((r, i) => h('circle', { key: i, cx: xy(r, i, it.key)[0], cy: xy(r, i, it.key)[1], r: 3, fill: 'currentColor' }, h('title', null, r.month + ' ' + it.label + ' ' + (money ? fmtMoney(r[it.key]) + ' 元' : r[it.key])))))),
      rows.map((r, i) => h('text', { key: r.month, x: xy(r, i, series[0].key)[0], y: 138, textAnchor: 'middle', fill: 'currentColor', fontSize: 11 }, r.month.slice(2)))),
    h('figcaption', null, series.map((it, i) => h('span', { key: it.key }, (i ? '┄ ' : '━ ') + it.label))),
    h('details', null, h('summary', null, '查看精确数值'), h('table', null,
      h('thead', null, h('tr', null, h('th', null, '月份'), series.map(it => h('th', { key: it.key }, it.label + (money ? '（元）' : ''))))),
      h('tbody', null, rows.map(r => h('tr', { key: r.month }, h('td', null, r.month), series.map(it => h('td', { key: it.key }, money ? fmtMoney(r[it.key]) : r[it.key]))))))))
}

export function materialCoverageLine(cov) {
  return '已检 ' + Number(cov?.indexed ?? 0) + '/共 ' + Number(cov?.eligible ?? cov?.total ?? 0)
    + '（未索引 ' + Number(cov?.pending ?? 0) + '、待OCR ' + Number(cov?.needsOCR ?? cov?.needs_ocr ?? 0)
    + '、失败 ' + Number(cov?.failed ?? 0) + '）'
}

function MaterialSearchResults({ result, coverage, onNavigate }) {
  const open = hit => hit.type === 'contact' ? onNavigate('case-parties', { sourceId: hit.sourceDocumentId })
    : onNavigate('juscite-cases-workbench', { caseId: hit.caseId, ...(hit.type === 'document' ? { sourceId: hit.sourceDocumentId, view: 'evidence' } : {}) })
  return h('div', null,
    coverage && h('p', { role: 'status', 'data-material-coverage': '' }, materialCoverageLine(coverage)),
    result?.meta.degradedPaths.length > 0 && h('p', { role: 'status' }, '当前不可用通路：' + result.meta.degradedPaths.join('、')),
    result?.applied && h('p', { role: 'status' }, '附加召回：' + result.expandedQuery),
    result?.items.length === 0 && h('p', null, coverage ? materialCoverageLine(coverage) + '；已检范围内没有命中，未索引/待OCR/失败部分未检，不能据此认定没有此类材料。' : '没有符合条件的材料。'),
    result?.items.length > 0 && h('ul', null, result.items.map(hit => h('li', { key: hit.chunkId || hit.type + hit.sourceDocumentId },
      (hit.caseId && hit.domain !== 'legal' && hit.domain !== 'precedent') || hit.type === 'contact' ? h('button', { type: 'button', onClick: () => open(hit) }, hit.documentTitle) : h('strong', null, hit.documentTitle),
      hit.type === 'document' && (hit.page == null ? h('span', { role: 'status' }, ' · 页索引缺失')
        : hit.domain === 'case' && hit.document && hit.revision
          ? h('button', { type: 'button', 'data-material-page-anchor': hit.page, onClick: () => onNavigate('juscite-knowledge', { caseId: hit.caseId, sourceId: hit.chunkId, materialAnchor: { revision: hit.revision, page: hit.page, candidate: hit.candidate } }) }, '第 ' + hit.page + ' 页')
          : h('span', null, ' · 第 ' + hit.page + ' 页')),
      hit.sourceRevision && h('span', null, ' · 版本 ' + hit.sourceRevision),
      hit.adjacent && h('span', null, ' · 邻页'),
      hit.candidate && !hit.adjacent && h('span', null, ' · 定位候选'),
      hit.rankingExplanation?.exactAmountCents.length > 0 && h('span', null, ' · 精确金额匹配'),
      hit.content && h('p', null, hit.content)))))
}

export function MaterialSearch({ caseId, onNavigate }) {
  const [scope, setScope] = useState('current_case'), [query, setQuery] = useState(''), [result, setResult] = useState(null)
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [coverage, setCoverage] = useState(null), [scenario, setScenario] = useState('')
  const [cases, setCases] = useState(null), [chosenCase, setChosenCase] = useState(''), activeCase = caseId || chosenCase, revision = useRef(0)
  useEffect(() => { revision.current++; setResult(null); setCoverage(null); setBusy(false); return () => { revision.current++ } }, [activeCase])
  useEffect(() => {
    if (caseId || scope !== 'current_case' || cases) return
    let live = true; privacyCases().then(rows => { if (live) setCases(rows) }).catch(f => { if (live) setError(f.message) })
    return () => { live = false }
  }, [caseId, scope, cases])
  const search = async e => {
    e.preventDefault(); const id = ++revision.current
    setBusy(true); setError(''); setResult(null); setCoverage(null)
    try {
      const payload = await homeRequest('juscite-knowledge/materials/search', { query, scope, ...(scope === 'current_case' ? { caseId: activeCase } : {}), pageDiversity: true, ...(scenario ? { scenario } : {}) })
      if (id === revision.current) setResult(payload)
      if (scope === 'current_case' && activeCase) {
        try { const cov = await homeRequest('juscite-workspace/materials/coverage?' + new URLSearchParams({ caseId: activeCase, scope: 'all', q: query })); if (id === revision.current) setCoverage(cov) }
        catch { if (id === revision.current) setCoverage(null) }
      }
    } catch (f) { if (id === revision.current) setError(f.message) }
    finally { if (id === revision.current) setBusy(false) }
  }
  const resetFilter = fn => e => { revision.current++; fn(e.target.value); setResult(null); setCoverage(null); setBusy(false); setError('') }
  return h('section', { className: 'juscite-home-card', 'aria-label': '材料检索' }, h('h2', null, '材料检索'),
    h('form', { onSubmit: search },
      h('label', null, '范围', h('select', { value: scope, onChange: resetFilter(setScope) }, h('option', { value: 'current_case' }, '本案件'), h('option', { value: 'all' }, '全部资料'))),
      scope === 'current_case' && !caseId && cases?.length > 0 && h('label', null, '案件', h('select', { value: chosenCase, onChange: e => setChosenCase(e.target.value) }, h('option', { value: '' }, '选择案件'), cases.map(r => h('option', { key: r.id, value: r.id }, r.title)))),
      h('label', null, '检索词', h('input', { required: true, value: query, maxLength: 1000, onChange: e => setQuery(e.target.value) })),
      h('label', null, '扩词场景', h('select', { value: scenario, onChange: resetFilter(setScenario) }, h('option', { value: '' }, '普通检索'), h('option', { value: 'criminal-finance' }, '刑事融资'))),
      h('button', { type: 'submit', disabled: busy || !query.trim() || (scope === 'current_case' && !activeCase) }, busy ? '检索中…' : '检索')),
    scope === 'current_case' && cases?.length === 0 && h('p', null, '没有可供检索的案件。'),
    error && h('p', { role: 'alert' }, error),
    h(MaterialSearchResults, { result, coverage, onNavigate }))
}

export function taskHistoryView(task) {
  const status = String(task?.status ?? ''), question = typeof task?.question === 'string' ? task.question.trim() : ''
  const gap = !task || !TASK_KNOWN_STATUS.includes(status) || !(question !== '' && (task?.hasBody === undefined || task?.hasBody === true))
  const map = { running: '进行中 · 状态卡', queued: '进行中 · 状态卡', stopping: '停止中 · 状态卡', succeeded: '已完成 · 待律师复核', completed: '已完成 · 待律师复核', failed: '失败 · 未完成', cancelled: '已停止 · 未完成', aborted: '已停止 · 未完成', interrupted: '已中断 · 未完成' }
  const statusLabel = gap ? '状态未知/正文缺口' : (map[status] || ('未完成 · ' + status))
  const documents = (Array.isArray(task?.documents) ? task.documents : []).map(d => ({ documentId: String(d?.documentId ?? d?.document_id ?? d?.id ?? ''), title: String(d?.title ?? d?.filename ?? ''), revision: d?.revision ?? null }))
  return { status, statusLabel, gap, done: !gap && (status === 'succeeded' || status === 'completed'), documents, question }
}

export function sessionActivityView(events = [], queueItems = []) {
  const isFail = s => ['failed', 'error', 'aborted', 'cancelled'].includes(String(s ?? ''))
  const rows = []
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || typeof ev !== 'object') continue
    const action = String(ev.action ?? ''), failed = isFail(ev.status), status = String(ev.status ?? ''), at = ev.at ?? ''
    if (action === 'turn') rows.push({ kind: 'generation', label: '生成', detail: 'thread/turn · ' + String(ev.turnId ?? ''), failed, status, at })
    else if (/^document_(?:create|update|restore_version)$/.test(action)) rows.push({ kind: 'save', label: '实际保存', detail: 'DOCS 版本 ' + String(ev.documentId || '未知文书') + '@r' + String(ev.revision ?? '未知'), failed, status, at, documentId: ev.documentId ?? '', revision: ev.revision ?? null })
    else if (/export/i.test(action)) rows.push({ kind: 'export', label: '导出', detail: (ev.documentId ? 'DOCS 版本 ' + ev.documentId + '@r' + (ev.revision ?? '未知') : action) + ' · ' + status, failed, status, at })
    else rows.push({ kind: 'other', label: action || '活动', detail: status, failed, status, at })
  }
  rows.sort((a, b) => String(b.at).localeCompare(String(a.at)))
  const queued = (Array.isArray(queueItems) ? queueItems : []).filter(it => it && it.status === 'queued').map(it => ({ kind: 'queued', label: '已入队待续跑', detail: String(it.text ?? '').slice(0, 80), clientRequestId: it.clientRequestId ?? '', status: 'queued', at: it.createdAt ?? '' }))
  return { rows, queued }
}

export function searchEnginesView(engines = []) {
  return (Array.isArray(engines) ? engines : []).map(e => ({
    id: String(e?.id ?? ''), label: String(e?.label ?? e?.id ?? ''), available: e?.available === true,
    statusText: e?.available === true ? '可用' : '不可用（' + String(e?.reason || 'unavailable') + '）', requiresKey: e?.requiresKey === true,
  }))
}

export function searchDisplay(result, engines = []) {
  const engineList = searchEnginesView(engines)
  if (!result) return { executed: false, searched: false, headline: '尚未执行搜索（不宣称已搜）', engineLabel: '', scopeNote: SEARCH_SCOPE_NOTE, sources: [], empty: false, error: '', generatedSummary: '', engineList }
  const executed = result.executed === true && result.searched !== false, engineLabel = String(result.engineLabel || result.engine || '')
  return {
    executed, searched: executed, headline: (executed ? '已搜索' : '未执行搜索（不宣称已搜）') + ' · 引擎：' + engineLabel,
    engineLabel, scopeNote: result.scope?.note || SEARCH_SCOPE_NOTE, sources: Array.isArray(result.sources) ? result.sources : [], empty: result.empty === true,
    error: result.ok === false ? '未执行/失败：' + String(result.error_code || 'failed') + (result.error ? ' · ' + String(result.error) : '') : '',
    generatedSummary: typeof result.generatedSummary === 'string' ? result.generatedSummary : '', truncated: result.truncated === true, engineList,
  }
}

export function WorkspaceTaskHistoryPanel({ request = homeRequest, caseId = '', onNavigateApplication } = {}) {
  const [tasks, setTasks] = useState(null), [selected, setSelected] = useState(null), [error, setError] = useState('')
  const load = async () => { try { const v = await request('juscite-workspace/research/tasks' + (caseId ? '?caseId=' + encodeURIComponent(caseId) : '')); setTasks(Array.isArray(v.tasks) ? v.tasks : []); setError('') } catch (f) { setError(f.message) } }
  useEffect(() => { void load() }, [caseId])
  const open = async taskId => { try { setSelected((await request('juscite-workspace/research/tasks?taskId=' + encodeURIComponent(taskId))).task || null); setError('') } catch (f) { setError(f.message) } }
  const selView = selected ? taskHistoryView(selected) : null
  return h('section', { className: 'juscite-home-card', 'aria-label': '任务历史', 'data-task-history': '' },
    h('header', { className: 'juscite-home-row' }, h('h2', null, '任务历史'), h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void load() }, '刷新任务历史')),
    h('p', { className: 'juscite-home-muted' }, '按 taskId 恢复所选问题与原件版本；沿用现有运行记录，不生成第二会话库。'),
    error && h('p', { role: 'alert', className: 'juscite-home-error' }, error),
    tasks === null ? h('p', { className: 'juscite-home-muted' }, '正在读取任务历史…') : tasks.length === 0 ? h('p', { className: 'juscite-home-muted' }, '暂无任务记录。')
      : h('ul', null, tasks.map(t => { const v = taskHistoryView(t); return h('li', { key: t.taskId, 'data-task-id': t.taskId, 'data-task-status': t.status }, h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void open(t.taskId) }, (t.question || '（无问题正文）').slice(0, 80)), h('span', { 'data-task-status-label': '' }, v.statusLabel), v.gap && h('span', { 'data-task-gap': '' }, ' · 状态未知/正文缺口')) })),
    selected && h('article', { 'data-task-detail': selected.taskId, 'data-task-detail-status': selView.statusLabel },
      h('h3', null, '任务 ' + selected.taskId + ' · ' + selView.statusLabel), h('p', null, '所选问题：' + (selView.question || '（正文缺口）')),
      selView.gap && h('p', { role: 'status' }, '状态未知/正文缺口（不当完成）'),
      selView.documents.length === 0 ? h('p', null, '原件版本缺口：未记录所选原件或版本。')
        : h('ul', null, selView.documents.map(doc => h('li', { key: doc.documentId, 'data-task-document': doc.documentId }, (doc.title || doc.documentId) + ' · 版本 ' + (doc.revision ?? '未知'),
          onNavigateApplication && h('button', { type: 'button', className: 'juscite-home-button', onClick: () => onNavigateApplication('docs-writing', { caseId: selected.caseId || caseId }, { id: crypto.randomUUID(), kind: 'draft', payload: { docId: doc.documentId, revision: doc.revision } }) }, '打开原件版本'))))))
}

export function SessionActivityPanel({ request = homeRequest, threadId = '' } = {}) {
  const [tid, setTid] = useState(threadId || ''), [events, setEvents] = useState(null), [queue, setQueue] = useState([]), [notice, setNotice] = useState('')
  const load = async (idValue = tid) => {
    if (!idValue) { setEvents(null); setQueue([]); return }
    try {
      const [tl, q] = await Promise.all([request('juscite-workspace/sessions/timeline', { threadId: idValue }), request('juscite-workspace/sessions/queue?threadId=' + encodeURIComponent(idValue))])
      setEvents(Array.isArray(tl.events) ? tl.events : []); setQueue(Array.isArray(q.items) ? q.items : []); setNotice('')
    } catch (f) { setNotice(f.message) }
  }
  useEffect(() => { void load(threadId || tid) }, [threadId])
  const resume = async () => { if (!tid) return; try { const v = await request('juscite-workspace/sessions/queue', { action: 'resume', threadId: tid }); setNotice('已按 FIFO 续跑 ' + (v.delivered?.length ?? 0) + ' 条' + (v.failed?.length ? '；失败 ' + v.failed.length + ' 条（不自动重发）' : '')); await load(tid) } catch (f) { setNotice(f.message) } }
  const view = sessionActivityView(events || [], queue)
  return h('section', { className: 'juscite-home-card', 'aria-label': '会话活动', 'data-session-activity': '' },
    h('header', { className: 'juscite-home-row' }, h('h2', null, '会话活动与待发队列'), h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void load() }, '刷新活动')),
    h('label', null, '会话 ID', h('input', { value: tid, onChange: e => setTid(e.target.value), 'aria-label': '会话活动 ID' }), h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void load() }, '读取该会话活动')),
    h('p', { className: 'juscite-home-muted' }, '按时间显示生成（thread/turn）、实际保存与导出（DOCS 版本）回执；失败项标失败不当成果。'),
    notice && h('p', { role: 'status' }, notice),
    view.queued.length > 0 && h('div', { 'data-pending-queue': '' }, h('h3', null, '待发消息'), view.queued.map(r => h('p', { key: r.clientRequestId, 'data-queue-item': r.clientRequestId }, h('strong', null, r.label + '：'), r.detail)), h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void resume() }, '续跑队列（FIFO）')),
    view.rows.length === 0 ? h('p', { className: 'juscite-home-muted' }, events === null ? '填写会话 ID 后读取活动回执。' : '暂无活动回执。')
      : h('ul', null, view.rows.map((r, i) => h('li', { key: r.at + '-' + i, 'data-activity-kind': r.kind, 'data-activity-failed': r.failed ? '1' : '0' }, h('strong', null, r.label + (r.failed ? ' · 失败（不当成果）' : '')), ' · ', r.detail, r.at ? ' · ' + r.at : ''))))
}

export function WorkspaceSearchPanel({ request = homeRequest } = {}) {
  const [engines, setEngines] = useState([]), [engine, setEngine] = useState(''), [query, setQuery] = useState(''), [result, setResult] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const load = async () => { try { const v = await request('juscite-workspace/websearch'); setEngines(Array.isArray(v.engines) ? v.engines : []); setEngine(p => p || v.defaultEngine || '') } catch (f) { setError(f.message) } }
  useEffect(() => { void load() }, [])
  const run = async e => { e.preventDefault(); setBusy(true); setError(''); setResult(null); try { setResult(await request('juscite-workspace/websearch', { query, engine })) } catch (f) { setError(f.message) } finally { setBusy(false) } }
  const display = searchDisplay(result, engines)
  return h('section', { className: 'juscite-home-card', 'aria-label': '联网搜索', 'data-search-panel': '' },
    h('header', { className: 'juscite-home-row' }, h('h2', null, '联网搜索'), h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void load() }, '刷新可用引擎')),
    display.engineList.length === 0 ? h('p', { className: 'juscite-home-muted' }, '正在读取可用引擎配置…') : h('ul', { 'data-search-engines': '' }, display.engineList.map(it => h('li', { key: it.id, 'data-search-engine': it.id, 'data-engine-available': it.available ? '1' : '0' }, it.label + '（' + it.id + '）· ' + it.statusText))),
    h('form', { onSubmit: run },
      h('label', null, '引擎', h('select', { value: engine, onChange: e => setEngine(e.target.value), 'aria-label': '联网搜索引擎' }, display.engineList.map(it => h('option', { key: it.id, value: it.id, disabled: !it.available }, it.label + (it.available ? '' : ' · 不可用（' + it.statusText.replace(/^不可用（|）$/g, '') + '）'))))),
      h('label', null, '查询词（不得含案件秘密）', h('input', { value: query, required: true, maxLength: 2000, onChange: e => setQuery(e.target.value), 'aria-label': '联网搜索查询词' })),
      h('button', { type: 'submit', className: 'juscite-home-button', disabled: busy || !query.trim() }, busy ? '搜索中…' : '执行搜索')),
    error && h('p', { role: 'alert', className: 'juscite-home-error' }, error),
    !result && h('p', { 'data-search-not-executed': '', className: 'juscite-home-muted' }, display.headline),
    result && h('section', { 'data-search-results': '', 'data-search-engine-used': String(result.engine ?? ''), 'data-search-executed': display.executed ? '1' : '0' },
      h('p', { role: 'status' }, display.headline), h('p', { 'data-search-scope': '', className: 'juscite-home-muted' }, display.scopeNote),
      display.error && h('p', { role: 'alert', 'data-search-error': String(result.error_code ?? '') }, display.error),
      display.empty && h('p', { 'data-search-empty': '' }, '空结果（该引擎未返回来源）。'),
      display.generatedSummary && h('p', { 'data-search-summary': '' }, '生成概括（非原文，非法律结论）：' + display.generatedSummary),
      display.truncated && h('p', null, '结果超过 12 条已截断明示。'),
      display.sources.length > 0 && h('ul', { 'data-search-sources': '' }, display.sources.map((s, i) => h('li', { key: s.url + i }, h('a', { href: s.url, target: '_blank', rel: 'noreferrer' }, s.title || s.url), h('span', null, ' · ' + s.url), s.snippet && h('p', null, s.snippet))))))
}

export function PluginStatusPanel() {
  const [rows, setRows] = useState(null), [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/client-bundles', 'GET')
        const value = JSON.parse(res.body)
        if (!res.ok) throw new Error('插件状态未请求（' + res.status + '）')
        if (live) setRows((value.bundles || []).map(r => ({ name: r.plugin, status: r.error ? 'failed' : 'enabled', reason: r.error || '' })))
      } catch { if (live) setUnavailable(true) }
    })()
    return () => { live = false }
  }, [])
  const badge = (label, tone) => h('span', { 'data-plugin-badge': label, style: { fontSize: 11, padding: '2px 8px', borderRadius: 10, border: '1px solid ' + (tone === 'failed' ? 'var(--ds-danger)' : 'var(--ds-border)'), color: tone === 'failed' ? 'var(--ds-danger)' : 'var(--ds-text-muted)' } }, label)
  return h('section', { 'data-plugin-status': '', className: 'juscite-home-card', style: { marginBottom: 18 } },
    h('header', { className: 'juscite-home-row' }, h('h2', null, '插件'), h('small', { className: 'juscite-home-muted' }, '自带插件随软件发；启停在壳侧插件管理。')),
    unavailable ? h('p', { role: 'status', 'data-plugin-status-unrequested': '' }, '状态未请求：插件状态接口未返回。')
      : rows === null ? h('p', { className: 'juscite-home-muted' }, '正在读取插件状态…')
        : rows.length ? h('ul', { style: { listStyle: 'none', padding: 0, margin: '8px 0 0' } }, rows.map(r => h('li', { key: r.name, 'data-plugin-row': r.name, 'data-plugin-state': r.status, style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 0', borderTop: '1px solid var(--ds-border)' } }, h('strong', null, r.name), badge(r.status === 'failed' ? 'failed' : 'enabled', r.status), r.status === 'failed' && h('small', { role: 'alert', 'data-plugin-reason': '', style: { overflowWrap: 'anywhere' } }, '归因：' + r.reason))))
          : h('p', { className: 'juscite-home-muted' }, '暂无已挂载插件。'))
}

export function HelpEntry() {
  const [help, setHelp] = useState(null)
  const open = async () => {
    setHelp({ state: 'loading' })
    try {
      const v = await homeRequest('juscite-workspace/community')
      if (v.enabled === false) setHelp({ state: 'none' })
      else setHelp({ state: 'ready', title: v.title || v.content?.title || '', text: v.text || v.content?.text || '', image: v.imageDataUrl || null, remoteImage: v.image || v.content?.image || '' })
    } catch (e) { setHelp({ state: 'error', message: e.message, code: e.code || '' }) }
  }
  const sameOriginImage = url => { try { const t = new URL(url, location.href); return ['http:', 'https:'].includes(t.protocol) && t.origin === location.origin ? t.href : null } catch { return null } }
  const remote = sameOriginImage(help?.remoteImage || '')
  return h('section', { 'data-help-entry': '', style: { marginTop: 18 } },
    h('p', null, h('button', { type: 'button', className: 'juscite-home-button', onClick: open, disabled: help?.state === 'loading' }, '帮助')),
    help?.state === 'loading' && h('p', { role: 'status' }, '正在读取帮助内容…'),
    help?.state === 'none' && h('p', { role: 'status', 'data-help-unconfigured': '' }, '未配置帮助内容。'),
    help?.state === 'error' && h('p', { role: 'alert', 'data-help-error': help.code || '' }, '帮助内容读取未完成：' + (help.code ? help.code + '（' + help.message + '）' : help.message)),
    help?.state === 'ready' && h('article', { 'data-help-ready': '' }, help.title && h('h2', null, help.title), help.text && h('p', null, help.text),
      help.image && h('img', { src: help.image, alt: help.title || '帮助图片', style: { maxWidth: '100%' }, 'data-help-image': 'inline' }),
      help.remoteImage && (remote ? h('img', { src: remote, alt: help.title || '帮助图片', style: { maxWidth: '100%' }, 'data-help-image': 'same-origin' }) : h('p', { role: 'alert', 'data-help-image-rejected': '' }, '帮助图片已拒绝：仅显示与本机帮助同源的 http(s) 图片。'))))
}
