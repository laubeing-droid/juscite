import { h, Fragment, useState, useEffect, useCallback, control, cardBox, homeRequest } from './api.js'

const p13Request = (path, body) => homeRequest('juscite-workspace/' + path, body)
const USAGE_REASON = { price_unknown: '单价未知', currency_unknown: '汇率/币种未知', usage_unknown: '用量未知', usage_partial: '部分用量未知' }
const FIXED_BILLING_LINE = '金额为估算，以服务商账单为准；取消后已发出的请求仍可能计费'
const STATUS_LABELS = { authenticated: '已认证', auth_denied: '认证被拒', unknown: '未知（未绿）', unavailable: '不可用/未配置' }

export function UsageAnalyticsPanel({ onSelectThread } = {}) {
  const [data, setData] = useState(null), [occupancy, setOccupancy] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    setBusy(true); setError('')
    try {
      const [analytics, occ] = await Promise.all([p13Request('usage/analytics'), p13Request('usage/task-occupancy').catch(f => ({ ok: false, error: f.message }))])
      setData(analytics); setOccupancy(occ)
    } catch (f) { setError(f.message) } finally { setBusy(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  const openThread = threadId => { if (!threadId) return; if (typeof onSelectThread === 'function') onSelectThread(threadId); else window.dispatchEvent(new CustomEvent('juscite:open-thread', { detail: { threadId } })) }
  const money = est => est?.byCurrency?.length ? est.byCurrency.map(r => r.amount + ' ' + r.currency).join(' · ') : '无可累加的已定价调用（未计入项单列，不显示 0 元合计）'
  const tbl = (title, rows, keyField) => h('div', { 'data-usage-group': title }, h('h4', null, title),
    h('table', null, h('thead', null, h('tr', null, [keyField, '调用', '输入', '输出', 'cacheRead 单列', '合计（不含 cacheRead）', '未计入'].map(l => h('th', { key: l }, l)))),
      h('tbody', null, (rows || []).map((r, i) => h('tr', { key: String(r[keyField] ?? i) }, h('td', null, String(r[keyField] ?? '')), h('td', null, r.modelCalls), h('td', null, r.inputTokens), h('td', null, r.outputTokens), h('td', null, r.cacheReadTokens), h('td', null, r.totalTokens), h('td', null, r.unknownCount))))))
  return h('section', { 'data-usage-analytics': '', style: cardBox }, h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '用量'),
    h('p', { 'data-billing-note': 'fixed' }, FIXED_BILLING_LINE),
    h('button', { type: 'button', style: control, disabled: busy, onClick: () => void load() }, busy ? '正在刷新…' : '刷新用量'),
    error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
    data && h(Fragment, null,
      h('div', { 'data-usage-estimated': '', style: { marginTop: 12 } }, h('strong', null, '估算合计：'), money(data.estimatedTotal), data.estimatedTotal?.mixedCurrency ? '（多币种分列，不合并）' : ''),
      h('div', { 'data-usage-unknown': '', style: { marginTop: 12 } }, h('strong', null, '未计入（' + (data.unknownCount ?? 0) + '）：'),
        (data.unknownItems || []).length === 0 ? '无' : h('ul', null, data.unknownItems.map((it, i) => h('li', { key: (it.key || '') + i }, (it.model || '未知模型') + ' · ' + (USAGE_REASON[it.reason] || it.reason) + '（不显示为 0）')))),
      h('p', { style: { color: 'var(--ds-text-muted)' } }, data.billingNote || ''),
      h('div', { 'data-usage-trends': '' }, tbl('按日', data.groups?.day, 'date'), tbl('按模型', data.groups?.model, 'model'), tbl('按任务', data.groups?.task, 'purpose')),
      h('div', { 'data-usage-top-tasks': '' }, h('h4', null, 'Top 任务'),
        h('ul', null, (data.groups?.task || []).slice().sort((a, b) => b.modelCalls - a.modelCalls).map(r => h('li', { key: r.purpose }, h('button', { type: 'button', style: control, onClick: () => openThread(r.threadIds?.[0]) }, '打开真实会话：' + r.purpose + ' · ' + r.modelCalls + ' 次')))))),
    occupancy?.ok && h('div', { 'data-usage-occupancy': '' }, h('h4', null, '任务占用条（回合 / 视频 / 解析 / 索引）'),
      h('ul', null, (occupancy.owners || []).map(r => h('li', { key: r.owner }, r.owner + ' · ' + r.status + ' · ' + r.count + (r.recovery ? ' · 恢复：' + r.recovery : ''))))))
}

export function ModelRolesPanel() {
  const [state, setState] = useState(null), [roles, setRoles] = useState({}), [notice, setNotice] = useState(''), [error, setError] = useState('')
  const load = useCallback(async () => { try { const v = await p13Request('model-roles'); setState(v); setRoles(v.roles || {}); setError('') } catch (f) { setError(f.message) } }, [])
  useEffect(() => { void load() }, [load])
  const models = state?.models || [], levels = state?.thinkingLevels || ['off', 'low', 'high', 'max']
  const setRole = (role, patch) => setRoles(p => ({ ...p, [role]: { modelId: null, thinkingLevel: null, ...(p?.[role] || {}), ...patch } }))
  const save = async () => { try { const v = await p13Request('model-roles', { roles }); setState(p => ({ ...p, roles: v.roles })); setNotice('角色配置已保存（只存 workspace 配置域，不含密钥）') } catch (f) { setError(f.message) } }
  return h('section', { 'data-model-roles': '', style: cardBox }, h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '模型角色'),
    h('p', { style: { color: 'var(--ds-text-muted)' } }, '三个角色分别选择模型目录 ID 与思考档位（off/low/high/max）；未设沿当前所选模型；不支持的档位不可调并以 thinking_unsupported 具名报错。'),
    error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error), notice && h('p', { role: 'status' }, notice),
    [['agent', '智能体'], ['vision', '视觉扫描'], ['materialAnalysis', '材料分析']].map(([role, label]) => {
      const cur = roles?.[role] || {}
      return h('div', { key: role, style: { marginTop: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } }, h('strong', null, label),
        h('select', { 'aria-label': label + ' 模型', style: control, value: cur.modelId || '', onChange: e => setRole(role, { modelId: e.target.value || null }) }, h('option', { value: '' }, '未设（沿当前所选模型）'), models.map((m, i) => h('option', { key: i, value: m.modelID }, (m.providerID ? m.providerID + '/' : '') + m.modelID))),
        h('select', { 'aria-label': label + ' 思考档位', style: control, value: cur.thinkingLevel || '', onChange: e => setRole(role, { thinkingLevel: e.target.value || null }) }, h('option', { value: '' }, '缺省（off）'), levels.map(l => h('option', { key: l, value: l }, l))))
    }),
    h('div', { style: { marginTop: 12 } }, h('button', { type: 'button', style: control, onClick: () => void load() }, '刷新模型目录'), h('button', { type: 'button', style: { ...control, marginLeft: 8 }, onClick: () => void save() }, '保存角色配置')))
}

export function ProviderManagementPanel() {
  const [data, setData] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [form, setForm] = useState({ label: '', baseUrl: '' })
  const load = useCallback(async () => { try { setData(await p13Request('providers')); setError('') } catch (f) { setError(f.message) } }, [])
  useEffect(() => { void load() }, [load])
  const act = async body => { try { const v = await p13Request('providers', body); setNotice('已处理：' + body.action + (v.error ? '（' + v.error + '）' : '')); setError(''); await load() } catch (f) { setError(f.message) } }
  const providers = [...(data?.added || []), ...(data?.custom || [])]
  return h('section', { 'data-provider-management': '', style: cardBox }, h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '服务商'),
    h('p', { style: { color: 'var(--ds-text-muted)' } }, '服务商管理：添加/改名/启用停用/模型启停/默认/刷新来源/恢复来源。登录/取消/登出按钮与挑战文本不在此区（归「连接器与模型凭据」区块）。'),
    error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error), notice && h('p', { role: 'status' }, notice),
    data && h(Fragment, null, h('p', null, '默认服务商：' + (data.defaultProviderId || '未设')),
      providers.length === 0 ? h('p', null, '尚未登记服务商（或 settings-book 读面不可用）。') : h('ul', null, providers.map(row => h('li', { key: row.id },
        (row.label || row.id) + ' · ' + row.baseUrl + ' · ' + (row.enabled === false ? '已禁用' : '启用'),
        ' ' + h('button', { type: 'button', style: control, onClick: () => void act({ action: row.enabled === false ? 'enable' : 'disable', providerId: row.id }) }, row.enabled === false ? '启用' : '停用'),
        ' ' + h('button', { type: 'button', style: control, onClick: () => void act({ action: 'default', providerId: row.id }) }, '设为默认'),
        ' ' + h('button', { type: 'button', style: control, onClick: () => void act({ action: 'sync', providerId: row.id }) }, '刷新来源'),
        ' ' + h('button', { type: 'button', style: control, onClick: () => void act({ action: 'restore', providerId: row.id }) }, '恢复来源'),
        ' ' + h('button', { type: 'button', style: control, onClick: () => void act({ action: 'remove', providerId: row.id }) }, '移除'),
        Object.entries(data.models?.[row.id]?.models || {}).map(([modelId, model]) => h('div', { key: modelId, style: { marginLeft: 12 } },
          modelId + ' · ' + (model.enabled === false ? '模型停用' : '模型启用'),
          ' ' + h('button', { type: 'button', style: control, onClick: () => void act({ action: model.enabled === false ? 'modelEnable' : 'modelDisable', providerId: row.id, modelId }) }, model.enabled === false ? '启用模型' : '停用模型'),
          Object.keys(model.manual || {}).length ? ' · 手改参数（来源刷新不覆盖）' : '')),
        h('form', { key: 'rename-' + row.id, onSubmit: e => { e.preventDefault(); const v = e.currentTarget.elements.label.value; if (v.trim()) void act({ action: 'rename', providerId: row.id, label: v }) } }, h('input', { name: 'label', placeholder: '新名称', style: control }), h('button', { type: 'submit', style: control }, '改名')))))),
    h('form', { 'aria-label': '添加服务商', style: { marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }, onSubmit: e => { e.preventDefault(); void act({ action: 'add', label: form.label, baseUrl: form.baseUrl }) } },
      h('input', { 'aria-label': '服务商名称', placeholder: '服务商名称', style: control, value: form.label, onChange: e => setForm({ ...form, label: e.target.value }) }),
      h('input', { 'aria-label': '服务商 Base URL', placeholder: 'https://…', style: control, value: form.baseUrl, onChange: e => setForm({ ...form, baseUrl: e.target.value }) }),
      h('button', { type: 'submit', style: control }, '添加服务商')),
    h('button', { type: 'button', style: { ...control, marginTop: 8 }, onClick: () => void load() }, '刷新服务商'))
}

export function ServiceStatusPanel() {
  const [cached, setCached] = useState(null), [month, setMonth] = useState(null), [ocr, setOcr] = useState(null), [readiness, setReadiness] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const load = useCallback(async () => {
    const settled = await Promise.allSettled([p13Request('provider-status/cached'), p13Request('provider-status/month'), p13Request('provider-status/ocr'), p13Request('readiness')])
    const val = i => settled[i].status === 'fulfilled' ? settled[i].value : { ok: false, error: settled[i].reason?.message || 'unavailable' }
    setCached(val(0)); setMonth(val(1)); setOcr(val(2)); setReadiness(val(3)); setError(settled.every(it => it.status === 'rejected') ? '服务状态读取失败' : '')
  }, [])
  useEffect(() => { void load() }, [load])
  const refreshBalance = async () => { try { setNotice(''); const v = await p13Request('provider-status/refresh', {}); setCached(v); setNotice(v.refresh_error ? '刷新失败，保留旧值：' + (v.refresh_error.message || v.refresh_error.code) : '余额已刷新'); await load() } catch (f) { setError(f.message) } }
  const verify = async engine => { try { setNotice(''); const v = await p13Request('provider-status/ocr/verify', { engine }); setNotice(engine + ' 探针：' + v.state); await load() } catch (f) { setError(f.message) } }
  return h('section', { 'data-service-status': '', style: cardBox }, h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '服务状态'),
    h('p', { style: { color: 'var(--ds-text-muted)' } }, '手动刷新：探针只验证连通与凭据、不携带案件数据、不声明生成质量或 strict 支持；元典积分只来自真实 MCP 回执。'),
    error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error), notice && h('p', { role: 'status' }, notice),
    h('div', { 'data-status-balance': '' }, h('h4', null, '元典余额 / 积分快照'),
      cached?.ok && cached.pointBalance !== undefined
        ? h('p', null, '积分：' + cached.pointBalance + ' · 计数：' + (cached.countUnknown || cached.count === null ? '未知' : cached.count) + (cached.stale ? ' · 旧值（刷新错误：' + (cached.refresh_error?.message || cached.refresh_error?.code || 'error') + '）' : '') + (cached.delta ? ' · 差额 ' + cached.delta + '（' + cached.deltaKind + '）' : ''))
        : h('p', null, '尚无余额快照：' + (cached?.error || cached?.errorCode || '未刷新')),
      h('button', { type: 'button', style: control, onClick: () => void refreshBalance() }, '刷新余额（手动）'),
      month?.ok && h('div', { 'data-status-month': '' }, h('h4', null, '月度差额'),
        (month.months || []).length === 0 ? h('p', null, '本月暂无快照') : h('ul', null, month.months.map(r => h('li', { key: r.month }, r.month + ' · 快照 ' + r.snapshots + ' · 差额 ' + (r.delta ?? '—') + ' · 上升 ' + r.increases + ' / 下降 ' + r.decreases + ' / 重置 ' + r.resets + ' · 费用 ' + r.cost))),
        h('p', { style: { color: 'var(--ds-text-muted)' } }, month.note || ''))),
    h('div', { 'data-status-ocr': '' }, h('h4', null, 'OCR 服务探针'),
      Object.entries(ocr?.probes || {}).length === 0 ? h('p', null, '尚无探针结果（请在点击后验证）') : h('ul', null, Object.entries(ocr.probes).map(([eng, r]) => h('li', { key: eng }, eng + ' · ' + (STATUS_LABELS[r.state] || r.state) + (r.code ? ' · ' + r.code : '')))),
      ['user-endpoint', 'mineru', 'paddle-vl'].map(eng => h('button', { key: eng, type: 'button', style: { ...control, marginRight: 8 }, onClick: () => void verify(eng) }, '验证 ' + eng)),
      ocr?.modelList && h('p', { style: { color: 'var(--ds-text-muted)' } }, ocr.modelList.note || '')),
    h('div', { 'data-status-readiness': '' }, h('h4', null, '就绪分组（docs / knowledge / 法库 / video / 模型）'),
      readiness && h(Fragment, null, h('p', null, '整体：' + readiness.state + (readiness.degraded ? '（degraded，其余工作区仍可用）' : '')), h('ul', null, (readiness.groups || []).map(g => h('li', { key: g.owner }, g.owner + ' · ' + g.state + (g.recovery ? ' · 恢复：' + g.recovery : '')))))),
    h('button', { type: 'button', style: control, onClick: () => void load() }, '手动刷新状态'))
}

export function UsageQuotaPanel() {
  const [data, setData] = useState(null), [error, setError] = useState('')
  const load = useCallback(async () => { try { setData(await p13Request('usage/summary')); setError('') } catch (f) { setError(f.message) } }, [])
  useEffect(() => { void load() }, [load])
  const val = r => r === 'UNKNOWN' ? 'UNKNOWN（未报 0）' : r, docs = data?.docs, cases = data?.cases
  return h('section', { 'data-usage-quota': '', style: cardBox }, h('h2', { style: { fontSize: 20, fontWeight: 600 } }, '用量配额'),
    h('p', { style: { color: 'var(--ds-text-muted)' } }, '只汇总各 owner 现有事实计数，不扫私密正文、不复制业务数据；默认不引入购买配额。'),
    error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, error),
    h('button', { type: 'button', style: control, onClick: () => void load() }, '刷新配额统计'),
    docs && h('div', null, h('h4', null, '文书 / 模板 / 原件 / 派生'), docs.state === 'UNKNOWN' ? h('p', null, 'UNKNOWN（未报 0）：' + (docs.reason || '')) : h('ul', null,
      h('li', null, '模板：' + (docs.templates?.count ?? 0) + ' 个 · ' + (docs.templates?.bytes ?? 0) + ' 字节（' + (docs.templates?.note || '') + '）'),
      h('li', null, '原件：' + (docs.originals?.count ?? 0) + ' 个 · ' + (docs.originals?.bytes ?? 0) + ' 字节'),
      h('li', null, '派生：' + (docs.derived?.count ?? 0) + ' 个 · ' + (docs.derived?.bytes ?? 0) + ' 字节'))),
    cases && h('div', null, h('h4', null, '案件邮件发送计数'), cases.state === 'UNKNOWN' ? h('p', null, 'UNKNOWN（未报 0）：' + (cases.reason || '')) : h('p', null, '发送成功 ' + val(cases.sent) + ' · 部分 ' + val(cases.partial) + ' · unknown ' + val(cases.unknown) + ' · 失败 ' + val(cases.failed)), h('p', { style: { color: 'var(--ds-text-muted)' } }, cases.note || '')),
    data?.quotaNote && h('p', { style: { color: 'var(--ds-text-muted)' } }, data.quotaNote))
}

export function derivedWorkspaceStatusView(result) {
  if (!result) return { state: 'idle', label: '尚未保存为文书', reportDocId: '', latestRevision: null, retryable: false, error: '' }
  if (result.conflict) return { state: 'conflict', label: '冲突保稿', reportDocId: result.reportDocId || '', latestRevision: result.latestRevision ?? null, retryable: false, error: result.error || '' }
  if (result.saved === true || result.status === 'saved') return { state: 'saved', label: '已存为文书 ' + String(result.reportDocId || ''), reportDocId: result.reportDocId || '', latestRevision: result.revision ?? null, retryable: false, error: '' }
  if (result.partial === true || result.status === 'partial') return { state: 'partial', label: '保存失败重试', reportDocId: result.reportDocId || '', latestRevision: null, retryable: true, error: result.error || '' }
  if (result.status === 'cancelled') return { state: 'cancelled', label: '已取消，保草稿', reportDocId: '', latestRevision: null, retryable: false, error: '' }
  return { state: 'draft', label: '草稿待核', reportDocId: result.reportDocId || '', latestRevision: null, retryable: false, error: result.error || '' }
}

function DerivedDeliveryBox({ delivery, lastDelivery, busy, caseId, jobId, saveDraft }) {
  const [draftTitle, setDraftTitle] = useState('研究报告'), [draftContent, setDraftContent] = useState('')
  const view = derivedWorkspaceStatusView(delivery)
  return h('div', { 'data-research-delivery': view.state, style: { marginTop: 10 } },
    h('h4', null, '研究稿保存状态'), h('p', { role: 'status' }, view.label + (view.error ? '：' + view.error : '')),
    h('label', null, '研究稿标题', h('input', { value: draftTitle, onChange: e => setDraftTitle(e.target.value) })),
    h('label', null, '研究稿正文', h('textarea', { rows: 3, value: draftContent, onChange: e => setDraftContent(e.target.value) })),
    h('button', { type: 'button', disabled: busy || !draftContent.trim(), onClick: () => void saveDraft({ jobId, title: draftTitle, content: draftContent, caseId, message: '保存为文件' }) }, '保存研究稿到文书'),
    view.retryable && h('button', { type: 'button', disabled: busy, onClick: () => lastDelivery && void saveDraft(lastDelivery) }, '重试'))
}

export function DerivedWorkspacePanel({ caseId = '', threadId = '', onNavigateApplication, request = homeRequest, initialDelivery = null } = {}) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [conflict, setConflict] = useState(null)
  const [delivery, setDelivery] = useState(initialDelivery), [lastDelivery, setLastDelivery] = useState(null), [jobId] = useState(() => 'ui-research-' + Date.now())
  const scopeQuery = threadId ? '?threadId=' + encodeURIComponent(threadId) : (caseId ? '?caseId=' + encodeURIComponent(caseId) : '')
  const load = useCallback(async () => { if (!scopeQuery) { setData(null); return null } try { const v = await request('juscite-workspace/derived-workspace/list' + scopeQuery); setData(v); setError(''); return v } catch (f) { setError(f.message); return null } }, [scopeQuery, request])
  useEffect(() => { void load() }, [load])
  const act = async (path, body) => {
    setBusy(true); setConflict(null); setError('')
    try { const v = await request('juscite-workspace/derived-workspace/' + path, body); await load(); return v }
    catch (f) {
      const p = f.payload || {}
      if (f.code === 'document_revision_conflict' || p.revision !== undefined || /已有新版本/.test(String(f.message || ''))) setConflict({ message: f.message, latestRevision: p.revision ?? null, copy: body?.documentId ? { threadId, sourceDocumentId: body.documentId } : null })
      else setError(f.message)
      return null
    } finally { setBusy(false) }
  }
  const saveDraft = async body => {
    setBusy(true); setConflict(null); setError('')
    try {
      const r = await request('juscite-workspace/derived-workspace/deliver', body); setDelivery(r); setLastDelivery(body)
      if (r.conflict) setConflict({ message: r.error || '冲突保稿', latestRevision: r.latestRevision ?? null, copy: r.reportDocId ? { threadId, sourceDocumentId: r.reportDocId, title: String(body.title || '研究报告') + '（另存副本）' } : null })
      return r
    } catch (f) { const r = { ok: false, partial: true, status: 'partial', error: f.message, draft: String(body.content || ''), reportDocId: '' }; setDelivery(r); setLastDelivery(body); setError(f.message); return r }
    finally { setBusy(false) }
  }
  const openDoc = item => { if (!onNavigateApplication?.('docs-writing', { caseId: data?.scope?.case_id || caseId }, { id: crypto.randomUUID(), kind: 'draft', payload: { docId: item.document_id, revision: item.revision } })) setError('文书编辑器入口不可用') }
  return h('section', { className: 'juscite-derived-workspace', 'data-derived-workspace': '', style: { marginTop: 12, padding: 14, border: '1px solid var(--ds-border)', borderRadius: 8 } },
    h('h3', null, '派生成品'), h('p', { className: 'juscite-home-muted' }, '材料与派生成品都存现 docs 文书库：来源原件只读、派生物可写；打开走现文书编辑器（不新增页面）。'),
    error && h('p', { role: 'alert', className: 'juscite-home-error' }, error),
    data && h('p', { 'data-derived-editing-target': data.editing_document_id || '' }, '编辑目标：' + (data.editing_document_id || '未限定') + ' · 另存许可：' + (data.allow_new_workspace_file ? '已允许' : '未允许')),
    data ? (data.items?.length ? h('ul', { 'data-derived-items': data.items.length }, data.items.map(it => h('li', { key: it.document_id, 'data-derived-item': it.document_id, 'data-derived-writable': it.writable ? 'true' : 'false' },
      h('strong', null, it.title || it.document_id), ' · ID ' + it.document_id, ' · 版本 r' + it.revision, ' ', h('span', { 'data-derived-badge': it.writable ? 'writable' : 'readonly' }, it.writable ? '可写' : '只读'),
      it.source_id ? ' · 来源 ' + it.source_id : '', it.editing_target ? ' · 当前编辑目标' : '', ' ', h('button', { type: 'button', disabled: busy, onClick: () => openDoc(it) }, '打开'),
      it.writable ? h(Fragment, null, h('button', { type: 'button', disabled: busy || !threadId, onClick: () => void act('edit-target', { threadId, editingDocumentId: it.document_id, allowNewWorkspaceFile: false }) }, '设为编辑目标'), h('button', { type: 'button', disabled: busy || !threadId, onClick: () => void act('archive', { threadId, documentId: it.document_id }) }, '归档'))
        : h('button', { type: 'button', disabled: busy || !threadId, onClick: () => void act('copy', { threadId, sourceDocumentId: it.document_id, title: it.title + '（派生稿）' }) }, '复制为派生稿')))) : h('p', null, '当前工作区暂无材料或派生成品。')) : h('p', null, '未绑定会话/案件范围。'),
    data && h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } }, h('button', { type: 'button', disabled: busy || !threadId, onClick: () => void act('edit-target', { threadId, editingDocumentId: data.editing_document_id || '', allowNewWorkspaceFile: true }) }, '允许另存新副本'), h('button', { type: 'button', disabled: busy || !threadId, onClick: () => void act('edit-target', { threadId, editingDocumentId: '', allowNewWorkspaceFile: false }) }, '解除编辑目标')),
    conflict && h('div', { role: 'alert', 'data-derived-conflict': '409' }, h('p', null, (conflict.message || '文书已有新版本') + (conflict.latestRevision ? '（最新版本 r' + conflict.latestRevision + '）' : '')), h('button', { type: 'button', disabled: busy, onClick: () => { setConflict(null); void load() } }, '重读'), conflict.copy && h('button', { type: 'button', disabled: busy, onClick: () => void act('copy', conflict.copy) }, '另存副本')),
    h(DerivedDeliveryBox, { delivery, lastDelivery, busy, caseId: data?.scope?.case_id || caseId, jobId, saveDraft }))
}
