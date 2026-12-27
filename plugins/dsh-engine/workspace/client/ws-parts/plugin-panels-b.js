import { h, useState, useEffect, useRef, control, wsRequest, apiRequest, API_ROOT } from './api.js'
import { ConversationExportDialog } from '../components/ConversationExportDialog.js'
import { attachMentionPicker } from '../../mentions-client.js'

function ManagedClassifyTable({ plan, checked, setChecked, busy, doApply, doOverrideCategory }) {
  return h('div', { 'data-classify-plan': '', style: { marginTop: 14, borderTop: '1px solid var(--ds-border)', paddingTop: 10 } },
    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 } },
      h('strong', null, `13 类归类方案（${plan.id}） · ${plan.modelNotice || ''}`),
      h('button', { type: 'button', style: control, disabled: busy, onClick: () => doApply(false) }, '应用选中'),
      plan.summary?.failed > 0 && h('button', { type: 'button', style: control, disabled: busy, onClick: () => doApply(true) }, '重试失败项')),
    h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 } },
      h('thead', null, h('tr', null, ['选', '源', '目标', '类别', '理由', '方法', '结果'].map(t => h('th', { key: t, style: { textAlign: 'left', borderBottom: '1px solid var(--ds-border)', padding: 4 } }, t)))),
      h('tbody', null, (plan.items || []).map(row => h('tr', { key: row.path },
        h('td', { style: { padding: 4 } }, h('input', { type: 'checkbox', disabled: row.status === 'moved' || row.status === 'skipped', checked: !!checked[row.path], onChange: e => setChecked(p => ({ ...p, [row.path]: e.target.checked })) })),
        h('td', { style: { padding: 4 } }, row.from), h('td', { style: { padding: 4 } }, row.to),
        h('td', { style: { padding: 4 } }, row.status === 'moved' ? row.category : h('select', { value: row.category, onChange: e => doOverrideCategory(row.path, e.target.value), style: control }, (plan.candidateCategories || []).map(c => h('option', { key: c, value: c }, c)))),
        h('td', { style: { padding: 4 } }, row.reason), h('td', { style: { padding: 4 } }, row.method), h('td', { style: { padding: 4 } }, row.status + (row.error ? ` (${row.error})` : '')))))))
}

export function ManagedMaterialsPanel() {
  const [caseId, setCaseId] = useState(''), [items, setItems] = useState([]), [selected, setSelected] = useState(''), [content, setContent] = useState('')
  const [targetPath, setTargetPath] = useState(''), [receipts, setReceipts] = useState([]), [plan, setPlan] = useState(null), [checked, setChecked] = useState({})
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const addReceipt = r => setReceipts(p => [{ at: new Date().toLocaleTimeString(), ...r }, ...p].slice(0, 20))
  const runBusy = async fn => { setBusy(true); setError(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const loadTree = () => runBusy(async () => { const qs = caseId.trim() ? `?caseId=${encodeURIComponent(caseId.trim())}` : ''; setItems((await wsRequest('/materials/tree' + qs)).items || []) })
  const doWrite = () => targetPath.trim() && runBusy(async () => { const r = await wsRequest('/materials/write', { caseId: caseId.trim() || undefined, path: targetPath.trim(), content }); addReceipt(r); setNotice('已写入 ' + r.path); await loadTree() })
  const doMove = () => selected && targetPath.trim() && runBusy(async () => { const r = await wsRequest('/materials/move', { caseId: caseId.trim() || undefined, from: selected, to: targetPath.trim(), strict: true }); addReceipt(r); setNotice('已移动 ' + r.from + ' → ' + r.to); await loadTree() })
  const doDelete = () => selected && window.confirm(`确认删除受管对象 ${selected}？（仅允许空目录或无引用文件）`) && runBusy(async () => { const r = await wsRequest('/materials/delete', { caseId: caseId.trim() || undefined, path: selected, confirmed: true }); addReceipt(r); setSelected(''); setNotice('已删除 ' + r.path); await loadTree() })
  const doPlan = () => runBusy(async () => { const d = await wsRequest('/materials/classify-plan', { caseId: caseId.trim() || undefined, useModel: false }); setPlan(d.plan); setChecked({}); setNotice('已生成规划（默认零移动）') })
  const doApply = (onlyFailed = false) => {
    if (!plan) return
    const only = onlyFailed ? undefined : Object.keys(checked).filter(k => checked[k])
    if (!onlyFailed && (!only || !only.length)) { setError('请先勾选要应用的条目'); return }
    void runBusy(async () => { const d = await wsRequest('/materials/classify-apply', { planId: plan.id, only, onlyFailed }); setPlan(d.plan); for (const r of d.results || []) addReceipt(r); setNotice(`归档完成：成功 ${d.summary?.moved ?? 0}，失败 ${d.summary?.failed ?? 0}`); await loadTree() })
  }
  const doOverrideCategory = async (path, category) => { if (!plan) return; try { setPlan((await wsRequest('/materials/classify-plan', { action: 'update', planId: plan.id, path, category })).plan) } catch (e) { setError(e.message) } }
  useEffect(() => { void loadTree() }, [])
  return h('section', { 'data-managed-materials': '', style: { padding: 12 } }, h('h2', null, '受管资料树与自动分类归档'),
    error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error), notice && h('p', { role: 'status', style: { color: 'var(--ds-text-muted)' } }, notice),
    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 } },
      h('input', { 'aria-label': '案件 ID（可空使用默认受管根）', placeholder: '案件 ID（留空用默认受管根）', value: caseId, onChange: e => setCaseId(e.target.value), style: control }),
      h('button', { type: 'button', style: control, disabled: busy, onClick: loadTree }, '刷新资料树'), h('button', { type: 'button', style: control, disabled: busy, onClick: doPlan }, '生成归类方案')),
    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: 12 } },
      h('div', { 'data-materials-tree': '' }, h('strong', null, `受管条目（${items.length}）`),
        h('ul', { style: { listStyle: 'none', paddingLeft: 0, maxHeight: 260, overflow: 'auto' } }, items.map(it => h('li', { key: it.path }, h('button', { type: 'button', style: { ...control, width: '100%', textAlign: 'left', marginTop: 4, fontWeight: selected === it.path ? 600 : 400 }, onClick: () => setSelected(it.path) }, `${it.kind === 'folder' ? '📁 ' : '📄 '}${it.path}`))))),
      h('div', null, h('strong', null, `当前选中：${selected || '（未选）'}`), h('div', { style: { display: 'grid', gap: 6, marginTop: 6 } },
        h('input', { 'aria-label': '目标相对路径', placeholder: '目标相对路径（写或移动）', value: targetPath, onChange: e => setTargetPath(e.target.value), style: control }),
        h('textarea', { 'aria-label': '文本内容', placeholder: '写入 UTF-8 文本（不含 NUL）', value: content, onChange: e => setContent(e.target.value), style: { ...control, minHeight: 60 } }),
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } }, h('button', { type: 'button', style: control, disabled: busy, onClick: doWrite }, '写入'), h('button', { type: 'button', style: control, disabled: busy || !selected, onClick: doMove }, '移动选中'), h('button', { type: 'button', style: control, disabled: busy || !selected, onClick: doDelete }, '删除选中'))))),
    plan && h(ManagedClassifyTable, { plan, checked, setChecked, busy, doApply, doOverrideCategory }),
    receipts.length > 0 && h('div', { 'data-materials-receipts': '', style: { marginTop: 10 } }, h('strong', { style: { fontSize: 12 } }, '逐件回执'),
      h('ul', { style: { paddingLeft: 18, fontSize: 12 } }, receipts.map((r, i) => h('li', { key: i }, `${r.at} · ${r.path || r.from || ''} · ${r.ok ? '成功' : '失败：' + (r.error || '')}`)))))
}

export function IngestionMonitorTab() {
  const [sources, setSources] = useState([]), [sourceFilter, setSourceFilter] = useState(''), [statusFilter, setStatusFilter] = useState(''), [page, setPage] = useState(1)
  const [data, setData] = useState({ items: [], total: 0, page: 1, pageSize: 20, originalDocCount: 0, derivedCount: 0 }), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const kbCall = (suffix, body) => apiRequest(API_ROOT + 'juscite-knowledge' + suffix, body || {})
  const load = async (targetPage = page) => {
    setBusy(true); setError('')
    try {
      const [sRes, jRes] = await Promise.all([kbCall('/materials/sources', { action: 'list' }), kbCall('/materials/jobs', { sourceId: sourceFilter || undefined, status: statusFilter || undefined, page: targetPage, pageSize: 20 })])
      setSources(Array.isArray(sRes.items) ? sRes.items : []); setData(jRes)
    } catch (err) { setError(String(err?.message || err)) } finally { setBusy(false) }
  }
  useEffect(() => { void load(page) }, [sourceFilter, statusFilter, page])
  const retryJob = async jobId => { setBusy(true); setError(''); try { await kbCall('/materials/jobs/retry', { job_id: jobId }); await load(page) } catch (err) { setError(String(err?.message || err)); setBusy(false) } }
  const fmtU = (v, unit = '') => (v === null || v === undefined ? '未知' : `${v}${unit}`)
  return h('section', { 'data-p12-w20-ingestion-monitor': '', style: { padding: 12, fontSize: 12 } }, h('h3', { style: { margin: '0 0 8px' } }, '摄取监视'),
    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 } },
      h('select', { value: sourceFilter, onChange: e => { setSourceFilter(e.target.value); setPage(1) }, 'aria-label': '来源筛选' }, h('option', { value: '' }, '全部来源'), sources.map(s => h('option', { key: s.id, value: s.id }, `${s.name}${s.active ? '' : '（已停用）'}`))),
      h('select', { value: statusFilter, onChange: e => { setStatusFilter(e.target.value); setPage(1) }, 'aria-label': '状态筛选' }, [['', '全部状态'], ['queued', '排队中'], ['running', '运行中'], ['completed', '已完成'], ['failed', '失败'], ['interrupted', '已中断']].map(([v, l]) => h('option', { key: v, value: v }, l))),
      h('button', { type: 'button', disabled: busy, onClick: () => load(page) }, busy ? '刷新中…' : '刷新'),
      h('span', { 'data-ingestion-summary': '' }, `总计 ${data.total ?? 0} · 原件 ${data.originalDocCount ?? 0} · 派生 ${data.derivedCount ?? 0}`)),
    error && h('p', { role: 'alert', style: { color: 'var(--ds-danger, #c43c35)' } }, error),
    h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 11.5 } },
      h('thead', null, h('tr', null, ['来源', '批次', '文件', '版本', '状态', '页数', '尺寸', '起止', '耗时', '错误', '操作'].map(t => h('th', { key: t, style: { textAlign: 'left', borderBottom: '1px solid var(--ds-border)', padding: 4 } }, t)))),
      h('tbody', null, (data.items || []).map(r => h('tr', { key: r.id, 'data-ingestion-job-status': r.status },
        h('td', { style: { padding: 4 } }, r.source_id), h('td', { style: { padding: 4 } }, r.batch_id), h('td', { style: { padding: 4 } }, r.filename || r.doc_id), h('td', { style: { padding: 4 } }, r.version),
        h('td', { style: { padding: 4 } }, r.status), h('td', { style: { padding: 4 } }, fmtU(r.pages)), h('td', { style: { padding: 4 } }, fmtU(r.bytes, ' B')), h('td', { style: { padding: 4 } }, `${r.started_at || '未知'} ~ ${r.finished_at || '未知'}`),
        h('td', { style: { padding: 4 } }, fmtU(r.duration_ms, ' ms')), h('td', { style: { padding: 4 } }, r.error || ''),
        h('td', { style: { padding: 4 } }, r.status === 'failed' ? h('button', { type: 'button', 'data-ingestion-retry': r.id, disabled: busy, onClick: () => retryJob(r.id) }, '重试') : '—'))))),
    h('div', { style: { display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' } },
      h('button', { type: 'button', disabled: busy || page <= 1, onClick: () => setPage(page - 1) }, '上一页'), h('span', null, `第 ${data.page || page} 页`),
      h('button', { type: 'button', disabled: busy || (page * (data.pageSize || 20)) >= (data.total || 0), onClick: () => setPage(page + 1) }, '下一页')))
}

export function ExportTransfersPanel() {
  const [tasks, setTasks] = useState([]), [error, setError] = useState('')
  const load = () => wsRequest('/transfers/tasks', undefined, '导出任务操作失败').then(res => setTasks(res.tasks || [])).catch(e => setError(e.message))
  useEffect(() => { load() }, [])
  return h('section', { 'data-p11-w07-transfers': true, style: { padding: 12 } }, h('h3', null, '导出 / 下载任务（手动触发，非全局队列）'),
    error && h('p', { role: 'alert' }, error), h('button', { type: 'button', onClick: load }, '刷新任务'),
    h('ul', null, tasks.map(t => h('li', { key: t.id }, `${t.id} · ${t.status} · ${t.completedItems}/${t.totalItems} · ${t.dir}`,
      t.status === 'blocked' && h('span', null, `（占位持有者：${t.holder || '未知'}，请更换文件名）`),
      h('button', { type: 'button', onClick: () => wsRequest('/transfers/task-cancel', { id: t.id }, '导出任务操作失败').then(load).catch(e => setError(e.message)) }, '取消'),
      h('button', { type: 'button', onClick: () => wsRequest('/transfers/retry', { id: t.id }, '导出任务操作失败').then(load).catch(e => setError(e.message)) }, '重试失败项')))))
}

export function CourtAccountsPanel() {
  const [accounts, setAccounts] = useState([]), [jobs, setJobs] = useState([]), [account, setAccount] = useState(''), [secret, setSecret] = useState('')
  const [scope, setScope] = useState('private'), [selectedIds, setSelectedIds] = useState([]), [batch, setBatch] = useState(null), [error, setError] = useState('')
  const run = async fn => { setError(''); try { await fn() } catch (e) { setError(e.message) } }
  const load = () => run(async () => { const [a, j] = await Promise.all([wsRequest('/integrations/accounts'), wsRequest('/court-sms/jobs')]); setAccounts(a.accounts || []); setJobs(j.jobs || []) })
  useEffect(() => { void load() }, [])
  const addAccount = () => run(async () => { await wsRequest('/integrations/accounts', { provider: 'court_zxfw', account, secret, scope }); setAccount(''); setSecret(''); await load() })
  const removeAccount = id => run(async () => { await wsRequest('/integrations/accounts/delete', { id }); await load() })
  const startBatch = () => run(async () => { setBatch((await wsRequest('/integrations/login/batch', { accountIds: selectedIds.slice(0, 5) })).batch); await load() })
  const cancelBatch = () => batch?.id && run(async () => { setBatch((await wsRequest('/integrations/login/cancel', { id: batch.id })).batch) })
  return h('section', { 'data-p11-w55-court-accounts': true, style: { padding: 12, fontSize: 12 } }, h('h3', null, '法院站点账号（court_zxfw）'),
    h('p', { role: 'note' }, '密码仅存本机钥匙串引用，日志与任务表不包含密码或 token 前缀；无自动登录插件时保持人工登录会话。'), error && h('p', { role: 'alert' }, error),
    h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
      h('input', { value: account, onChange: e => setAccount(e.target.value), placeholder: '一张网账号' }),
      h('input', { type: 'password', value: secret, onChange: e => setSecret(e.target.value), placeholder: '密码（仅入钥匙串）', autoComplete: 'new-password' }),
      h('select', { value: scope, onChange: e => setScope(e.target.value) }, h('option', { value: 'private' }, '仅自己可见'), h('option', { value: 'team-visible' }, '团队可见（他人不可改）')),
      h('button', { type: 'button', onClick: addAccount, disabled: !account }, '保存账号'), h('button', { type: 'button', onClick: startBatch, disabled: !selectedIds.length }, '批量登录（≤5 账号）'),
      batch?.id && h('button', { type: 'button', onClick: cancelBatch }, '取消批登录')),
    h('ul', null, accounts.map(a => h('li', { key: a.id },
      h('input', { type: 'checkbox', checked: selectedIds.includes(a.id), onChange: e => setSelectedIds(cur => e.target.checked ? [...cur, a.id] : cur.filter(x => x !== a.id)) }),
      ` ${a.account} · ${a.provider} · ${a.scope} · 成功率 ${(a.successRate * 100).toFixed(0)}%（${a.successCount}/${a.attemptCount}）· 最近：${a.lastResult || '未尝试'} `,
      a.manualLoginUrl && h('a', { href: a.manualLoginUrl, target: '_blank', rel: 'noreferrer' }, '打开真实登录页 '),
      a.canEdit && h('button', { type: 'button', onClick: () => removeAccount(a.id) }, '删除')))),
    batch && h('div', { 'data-p11-w55-batch-status': true }, `批次 ${batch.id} · ${batch.status} · 项数 ${(batch.items || []).length}`),
    h('h4', { style: { marginTop: 12 } }, '送达下载任务'), h('button', { type: 'button', onClick: load }, '刷新下载任务'),
    h('ul', null, jobs.map(j => h('li', { key: j.id }, `${j.id} · ${j.status} · 接收 ${j.receivedAt || '未知'} · 送达认定 ${j.legalServiceConfirmed ? j.legalServiceDate : '待人工核定'} `,
      (j.status === 'failed' || j.status === 'partial') && h('button', { type: 'button', onClick: () => wsRequest('/court-sms/jobs/retry', { id: j.id }).then(load).catch(e => setError(e.message)) }, '重试失败项')))))
}

export function ConversationExportTrigger({ threadId = '', conversationTitle = '当前会话', answers = [], label = '导出会话', pdfAvailable = false } = {}) {
  const [open, setOpen] = useState(false)
  return h('div', { 'data-p05-w22-export-trigger': true, 'data-p06-w53-export-trigger': true, style: { display: 'inline-block' } },
    h('button', { type: 'button', onClick: () => setOpen(true) }, label),
    h(ConversationExportDialog, { open, threadId, conversationTitle, answers, pdfAvailable, onClose: () => setOpen(false) }))
}

export function DirectoryStatsAndMentionsPanel() {
  const [caseId, setCaseId] = useState(''), [stats, setStats] = useState(null), [proj, setProj] = useState(null), [noteText, setNoteText] = useState(''), [inserted, setInserted] = useState([]), [err, setErr] = useState('')
  const noteRef = useRef(null)
  const callWs = path => wsRequest(path, undefined, (d, r) => d.code ? `${d.code}: ${d.error || ''}` : (d.error || `HTTP ${r.status}`))
  useEffect(() => {
    if (!noteRef.current) return
    const picker = attachMentionPicker(noteRef.current, {
      fetchMentions: (q, { signal }) => fetch(`/v1/dsh/plugin-api/api/juscite-workspace/mentions?caseId=${encodeURIComponent(caseId.trim())}&q=${encodeURIComponent(q)}`, { signal }).then(r => r.json()),
      onInsert: ({ item, value }) => { setNoteText(value); setInserted(cur => [...cur, item]) },
    })
    return () => picker.destroy()
  }, [caseId])
  const loadStats = async () => { setErr(''); try { setStats(await callWs(`/documents/stats?caseId=${encodeURIComponent(caseId.trim())}`)) } catch (e) { setErr(e.message) } }
  const openProjection = async () => { setErr(''); setProj(null); try { setProj(await callWs(`/research?caseId=${encodeURIComponent(caseId.trim())}`)) } catch (e) { setErr(e.message) } }
  return h('section', { 'data-p12-w17-stats-panel': true, style: { padding: 12, fontSize: 12 } }, h('h3', null, '目录统计直答与研究投影'),
    h('div', { style: { display: 'flex', gap: 6, marginBottom: 8 } },
      h('input', { value: caseId, onChange: e => setCaseId(e.target.value), placeholder: '案件 ID' }),
      h('button', { type: 'button', onClick: loadStats, disabled: !caseId.trim() }, '统计目录（零模型）'),
      h('button', { type: 'button', onClick: openProjection, disabled: !caseId.trim() }, '打开研究投影')),
    err && h('p', { role: 'alert', 'data-p12-w17-error': true }, err),
    stats && h('div', { 'data-p12-w17-stats-card': true, style: { border: '1px solid #cbd5e1', borderRadius: 6, padding: 8, marginBottom: 8 } },
      h('div', null, `fsEntries=${stats.fsEntries} / materials=${stats.materials} / evidenceItems=${stats.evidenceItems}`),
      h('div', null, `已解析页数：${stats.parsedPages} 页｜未知页数材料：${stats.unknownPages} 份（不计为 0）｜排除派生稿：${stats.derivedExcluded} 份`),
      h('div', { role: 'note', style: { opacity: 0.75, marginTop: 4 } }, stats.disclaimer || '本统计仅反映当前目录与已登记元数据分母，不证明完整阅卷。')),
    proj?.projection && h('div', { 'data-p12-w17-research-projection': true, style: { marginBottom: 8 } }, `投影 ID：${proj.projection.pageId}（只读，仅由案号派生）`),
    h('label', null, '笔记 @提及输入（中文 IME 安全）：'),
    h('textarea', { ref: noteRef, 'data-p12-w17-mention-input': true, rows: 3, value: noteText, onChange: e => setNoteText(e.target.value), placeholder: '输入 @ 搜索案件/文书/证据/材料/笔记/助手', style: { width: '100%', marginTop: 4 } }),
    inserted.length > 0 && h('div', null, inserted.map(it => h('a', { key: it.key || `${it.type}:${it.id}`, href: it.url, style: { marginRight: 8 } }, `[${it.type}] ${it.label}`))))
}
