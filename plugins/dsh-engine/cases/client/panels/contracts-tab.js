/* Extracted panel module: contracts-tab.js (decomposed into <=60L sub-components). */
import { FolderBindingPanel, SupplementaryPanel, w08BlankForm, w08CategoryLabel, w08FormOfRow, w08StageLabel } from './panel-group-16.js'
import { api, button, color, control, h, leadCell, primaryControl, useEffect, useState } from './shared-ui.js'

function ContractFormPanel({ form, setForm, clients, cases, disabled, submitForm }) {
  const updateStage = (idx, patch) => setForm((f) => ({ ...f, stages: f.stages.map((s, i) => (i === idx ? { ...s, ...patch } : s)) }))
  return h('form', { 'data-contract-form': true, onSubmit: submitForm, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, marginBottom: 12 } },
    h('h4', { style: { margin: '0 0 8px' } }, form.id ? '编辑合同 ' + form.id : '新建合同'),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
      h('input', { 'aria-label': '合同标题', placeholder: '合同标题', required: true, value: form.title, onChange: (e) => setForm({ ...form, title: e.target.value }), style: control }),
      h('select', { 'aria-label': '合同类别', value: form.category, onChange: (e) => setForm({ ...form, category: e.target.value }), style: control }, [['retainer', '律师委托/收费合同（retainer）'], ['enterprise_trade', '企业交易合同（A0022 域）']].map(([v, t]) => h('option', { key: v, value: v }, t))),
      h('select', { 'aria-label': '委托客户', required: true, value: form.clientId, onChange: (e) => setForm({ ...form, clientId: e.target.value }), style: control }, [['', '选择客户'], ...clients.map((c) => [c.id, c.name])].map(([v, t]) => h('option', { key: v, value: v }, t))),
      h('select', { 'aria-label': '关联案件（可空）', value: form.caseId, onChange: (e) => setForm({ ...form, caseId: e.target.value }), style: control }, [['', '不关联案件'], ...cases.map((c) => [c.id, c.title || c.id])].map(([v, t]) => h('option', { key: v, value: v }, t)))),
    form.category === 'enterprise_trade'
      ? h('p', { 'data-contract-domain-note': 'enterprise_trade', style: { color: color.muted } }, '企业交易合同归 A0022 交易义务域：律师费/风险比例/代理阶段/律所 OA 字段不适用并保持为空，仅共享事项与文书稳定 ID。')
      : h('div', null,
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 } },
          h('input', { 'aria-label': '固定费 fixed_amount', placeholder: '固定费（十进制字符串，如 12000.00）', value: form.fixedAmount, onChange: (e) => setForm({ ...form, fixedAmount: e.target.value }), style: control }),
          h('input', { 'aria-label': '风险比例 risk_rate', placeholder: '风险比例（如 0.15）', value: form.riskRate, onChange: (e) => setForm({ ...form, riskRate: e.target.value }), style: control }),
          h('input', { 'aria-label': '律所 OA URL', placeholder: '律所 OA URL', value: form.lawFirmOaUrl, onChange: (e) => setForm({ ...form, lawFirmOaUrl: e.target.value }), style: control }),
          h('input', { 'aria-label': '律所 OA 案号', placeholder: '律所 OA 案号', value: form.lawFirmOaCaseNumber, onChange: (e) => setForm({ ...form, lawFirmOaCaseNumber: e.target.value }), style: control }),
          h('input', { 'aria-label': '律所 OA GUID', placeholder: '律所 OA GUID', value: form.lawFirmOaGuid, onChange: (e) => setForm({ ...form, lawFirmOaGuid: e.target.value }), style: control })),
        h('div', { 'data-contract-stages': true, style: { marginTop: 8 } },
          h('strong', null, '代理阶段 representation_stages（delivered_confirmed 必须人工点确认；有交付文件只落 delivered_file）'),
          form.stages.map((st, idx) => h('div', { key: idx, style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', margin: '4px 0' } },
            h('input', { 'aria-label': '阶段名称', placeholder: '阶段名称', value: st.name, onChange: (e) => updateStage(idx, { name: e.target.value }), style: control }),
            h('select', { 'aria-label': '阶段状态', value: st.status, onChange: (e) => updateStage(idx, { status: e.target.value }), style: control }, Object.entries(w08StageLabel).map(([v, t]) => h('option', { key: v, value: v }, t))),
            h('label', null, h('input', { type: 'checkbox', checked: st.deliveredFile === true, onChange: (e) => updateStage(idx, { deliveredFile: e.target.checked }) }), '有交付文件'),
            st.status === 'delivered_confirmed' && h('label', null, h('input', { type: 'checkbox', checked: st.manualConfirm === true, onChange: (e) => updateStage(idx, { manualConfirm: e.target.checked }) }), '人工确认'),
            button('移除', () => setForm({ ...form, stages: form.stages.filter((_, i) => i !== idx) }), disabled))),
          button('添加阶段', () => setForm({ ...form, stages: [...form.stages, { name: '', status: 'planned', manualConfirm: false, deliveredFile: false }] }), disabled))),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 } },
      h('input', { 'aria-label': '关联文书 documentId', placeholder: '关联 docs 文书 ID（只填引用）', value: form.documentId, onChange: (e) => setForm({ ...form, documentId: e.target.value }), style: control }),
      h('input', { 'aria-label': '关联文书版本', placeholder: '文书版本 revision', value: form.documentRevision, onChange: (e) => setForm({ ...form, documentRevision: e.target.value }), style: control }),
      !form.id && h('input', { 'aria-label': '新建后绑定目录', placeholder: '新建后绑定目录（可选，延迟绑定）', value: form.deferredRoot, onChange: (e) => setForm({ ...form, deferredRoot: e.target.value }), style: control })),
    h('div', { style: { display: 'flex', gap: 8, marginTop: 8 } }, h('button', { type: 'submit', disabled, style: primaryControl }, form.id ? '保存修改（带 expectedRevision）' : '创建合同'), button('取消', () => setForm(null), disabled)))
}

function ContractsTable({ rows, expanded, history, toggleExpand, setForm, setError, setNotice, run, call, requestApi, load, disabled }) {
  return h('div', { style: { overflowX: 'auto' } }, h('table', { 'data-contracts-table': true },
    h('thead', null, h('tr', null, ['编号', '标题', '类别/分域', '客户', '关联案件', '收费与代理阶段', '操作'].map((l) => h('th', { key: l, style: leadCell }, l)))),
    h('tbody', null, rows.length === 0 ? h('tr', null, h('td', { colSpan: 7, style: { padding: 8, color: color.muted } }, '暂无合同。')) :
      rows.flatMap((row) => {
        const main = h('tr', { key: row.id, 'data-contract-row': row.id, 'data-contract-category': row.category },
          h('td', { style: leadCell }, row.contractNo + (row.archived ? ' · 已归档' : '')),
          h('td', { style: leadCell }, row.title),
          h('td', { style: leadCell }, w08CategoryLabel[row.category] || row.category),
          h('td', { style: leadCell }, row.clientName || row.clientId),
          h('td', { style: leadCell }, row.caseId || '未关联'),
          h('td', { style: leadCell, 'data-contract-fee-domain': row.category === 'retainer' ? 'lawyer_retainer' : 'enterprise_trade_a0022' },
            row.category === 'retainer' ? `固定费 ${row.fixedAmount || '未填'} · 风险比例 ${row.riskRate || '未填'} · 阶段 ${(row.representationStages || []).map((s) => `${s.name}(${w08StageLabel[s.status] || s.status})`).join('、') || '无'}` : 'A0022 企业交易域 · 律师费/风险比例/代理阶段不适用（字段留空）'),
          h('td', { style: leadCell },
            button('展开明细', () => toggleExpand(row.id), disabled, { 'data-contract-expand': row.id }),
            button('编辑', () => { setForm(w08FormOfRow(row)); setError(''); setNotice('') }, disabled),
            button('删除', () => run(() => call('/contracts/retainer/delete', { id: row.id, expectedRevision: row.revision }), '合同已删除'), disabled, { 'data-contract-delete': row.id })))
        if (expanded !== row.id) return [main]
        return [main, h('tr', { key: row.id + '-detail', 'data-contract-detail': row.id },
          h('td', { colSpan: 7, style: { padding: 10, borderBottom: `1px solid ${color.border}` } },
            h('p', null, '主合同参与方（独立于补充协议参与方）：' + ((row.parties || []).map((p) => p.role + ':' + p.name).join('、') || '无')),
            h('div', { 'data-contract-history': row.id }, h('strong', null, '变更历史 contract_history'),
              !(history[row.id] || []).length ? h('p', { style: { color: color.muted } }, '暂无历史。')
                : h('ul', null, (history[row.id] || []).map((hr) => h('li', { key: hr.id, style: { marginBottom: 6 } }, `${new Date(hr.createdAt).toLocaleString()} · ${hr.changedBy} · 旧风险比例 ${hr.before?.riskRate ?? ''} / 旧固定费 ${hr.before?.fixedAmount ?? ''} / 旧阶段 ${JSON.stringify(hr.before?.representationStages || [])} → 新风险比例 ${hr.after?.riskRate ?? ''} / 新固定费 ${hr.after?.fixedAmount ?? ''} / 新阶段 ${JSON.stringify(hr.after?.representationStages || [])}`)))),
            h(SupplementaryPanel, { contract: row, api: requestApi, onChanged: () => load(), busy: disabled }),
            h(FolderBindingPanel, { contract: row, api: requestApi, onChanged: () => load(), busy: disabled })))]
      }))))
}

export function ContractsTab({ api: requestApi, defaultCaseId, busy: parentBusy } = {}) {
  const call = requestApi || api
  const [rows, setRows] = useState([]), [clients, setClients] = useState([]), [cases, setCases] = useState([])
  const [q, setQ] = useState(''), [category, setCategory] = useState(''), [archived, setArchived] = useState('')
  const [form, setForm] = useState(null), [expanded, setExpanded] = useState(''), [history, setHistory] = useState({})
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [localBusy, setLocalBusy] = useState(false)
  const load = async () => {
    const p = new URLSearchParams(); if (q.trim()) p.set('q', q.trim()); if (category) p.set('category', category); if (archived) p.set('archived', archived)
    setRows((await call('/contracts/retainer' + (p.toString() ? '?' + p.toString() : ''))).contracts || [])
  }
  useEffect(() => { Promise.all([call('/clients/profiles?page=1&pageSize=200').then((v) => setClients(v.records || [])).catch(() => {}), call('/workbench/cases?page=1&pageSize=50').then((v) => setCases(v.cases || [])).catch(() => {})]) }, [])
  useEffect(() => { load().catch((e) => setError(e.message)) }, [q, category, archived])
  const run = async (fn, ok) => { setLocalBusy(true); setError(''); setNotice(''); try { await fn(); if (ok) setNotice(ok); await load() } catch (e) { setError(e.status === 409 ? '操作冲突（409，请刷新核对后重试）：' + e.message : e.message); try { await load() } catch {} } finally { setLocalBusy(false) } }
  const disabled = parentBusy || localBusy
  const submitForm = (event) => {
    event.preventDefault(); if (!form) return
    const stages = form.stages.filter((s) => String(s.name || '').trim()).map((s) => ({ name: s.name.trim(), status: s.status, ...(s.status === 'delivered_confirmed' ? { manualConfirm: s.manualConfirm === true } : {}), ...(s.deliveredFile ? { deliveredFile: true } : {}) }))
    const isRet = form.category === 'retainer'
    const body = { category: form.category, title: form.title, clientId: form.clientId, caseId: form.caseId, fixedAmount: isRet ? form.fixedAmount : '', riskRate: isRet ? form.riskRate : '', representationStages: isRet ? stages : [], lawFirmOaUrl: isRet ? form.lawFirmOaUrl : '', lawFirmOaCaseNumber: isRet ? form.lawFirmOaCaseNumber : '', lawFirmOaGuid: isRet ? form.lawFirmOaGuid : '', documentId: form.documentId, ...(String(form.documentId).trim() ? { documentRevision: Number(form.documentRevision) } : {}), changedBy: '律师', manualConfirm: stages.some((s) => s.status === 'delivered_confirmed' && s.manualConfirm === true) }
    run(async () => {
      if (form.id) { await call('/contracts/retainer/update', { ...body, id: form.id, expectedRevision: form.expectedRevision }); setNotice('合同已更新（旧版本已入历史）') }
      else {
        if (form.deferredRoot.trim()) body.deferredBinding = { rootPath: form.deferredRoot.trim() }
        const res = await call('/contracts/retainer', body)
        setNotice(res.binding && !res.binding.ok ? `合同已建（${res.contract.id}），但绑定失败：${res.binding.error?.message || '未知错误'}；可仅重试绑定，不另造合同/目录` : res.binding?.ok ? `合同已建（${res.contract.id}）并绑定目录：${res.binding.binding?.rootPath || ''}` : `合同已建：${res.contract.contractNo} · ${res.contract.id}`)
      }
      setForm(null)
    })
  }
  const toggleExpand = async (id) => {
    if (expanded === id) { setExpanded(''); return }
    setExpanded(id); setError('')
    try { const v = await call('/contracts/retainer/history?contractId=' + encodeURIComponent(id)); setHistory((h) => ({ ...h, [id]: v.history || [] })) } catch (e) { setError(e.message) }
  }
  return h('section', { 'data-contracts-tab': true, style: { padding: '8px 0' } },
    h('h3', { style: { margin: '0 0 8px', fontSize: 14 } }, '合同台账（律师委托/收费合同 · 企业交易合同 A0022 分域）'),
    h('p', { style: { color: color.muted } }, '律师委托/收费合同登记固定费、风险比例、代理阶段与律所 OA 字段并发号留历史；企业交易合同归 A0022 域，不混用律师费字段；合同可挂补充协议、绑定目录并扫描入卷。'),
    error && h('p', { role: 'alert', style: { color: color.danger } }, error), notice && h('p', { role: 'status' }, notice),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 } },
      h('input', { 'aria-label': '合同搜索', placeholder: '搜索编号/标题/客户/OA 案号', value: q, onChange: (e) => setQ(e.target.value), style: control }),
      h('select', { 'aria-label': '合同类别筛选', value: category, onChange: (e) => setCategory(e.target.value), style: control }, [['', '全部类别'], ['retainer', '律师委托/收费合同'], ['enterprise_trade', '企业交易合同（A0022）']].map(([v, t]) => h('option', { key: v, value: v }, t))),
      h('select', { 'aria-label': '归档筛选', value: archived, onChange: (e) => setArchived(e.target.value), style: control }, [['', '全部归档状态'], ['0', '未归档'], ['1', '已归档']].map(([v, t]) => h('option', { key: v, value: v }, t))),
      button('新建合同', () => { setForm(w08BlankForm(defaultCaseId)); setError(''); setNotice('') }, disabled),
      button('刷新', () => run(() => Promise.resolve()), disabled)),
    form && h(ContractFormPanel, { form, setForm, clients, cases, disabled, submitForm }),
    h(ContractsTable, { rows, expanded, history, toggleExpand, setForm, setError, setNotice, run, call, requestApi, load, disabled }))
}
