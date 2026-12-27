import React from 'react'

const h = React.createElement
const { useState, useEffect } = React
const group = (...children) => h('div', { className: 'jc-fields' }, ...children)
const line = (...children) => h('div', { className: 'jc-actions', style: { padding: '6px 0', flexWrap: 'wrap' } }, ...children)
const btn = (label, onClick, disabled = false) => h('button', { type: 'button', onClick, disabled }, label)
const box = (title, ...children) => h('fieldset', { style: { margin: '10px 0', minWidth: 0, border: '1px solid var(--ds-border)', borderRadius: 8 } }, h('legend', null, title), ...children)
const orders = [['fees_first', '先费用、利息、本金'], ['principal_first', '先本金、利息、费用']]
const basis = ['360', '365', 'actual'].map(k => [k, k])
const status = { invoiced: '已开票', uninvoiced: '未开票', partial: '部分开票', reversed_pending: '冲红待重开', open: '计时中', stopped: '已停止', released: '已解冻', paused: '暂停', billed: '已入账', pending: '付款准备', paid: '已付', failed: '失败', issued: '已出账', void: '已作废' }
const kinds = { income: '律师费实收', expense: '支出', expenditure: '垫付', escrow: '代管', client_recovery: '客户回款' }
const decimal = v => { const n = BigInt(v), s = String(n < 0n ? -n : n).padStart(3, '0'); return (n < 0n ? '-' : '') + s.slice(0, -2) + '.' + s.slice(-2) }
const ref = row => ({ documentId: row.doc_fid, revision: row.doc_revision, wiki_id: row.wiki_id })
const keyOf = r => r.documentId + '@' + r.revision
const options = (list, fn) => list.map(r => [r.id, fn(r)])
const query = object => new URLSearchParams(object).toString()
const browse = (list, draw) => list.map(r => h('div', { key: r.id, style: { borderTop: '1px solid var(--ds-border)' } }, draw(r)))
const entryLabel = r => r.received_on + ' · ' + (r.receipt_key || '冲正') + ' · ' + decimal(r.amount_cents) + ' 元'
const voucherLabel = r => r.number + ' · ' + decimal(r.amount_cents) + ' 元 · ' + r.doc_fid
const claimLabel = r => r.name + ' · ' + (r.computable ? r.total_yuan + ' 元' : '缺基准，无法计算')

function input(label, value, change, type = 'text') {
  const attrs = { 'aria-label': label, value: value ?? '', onChange: e => change(e.target.value) }
  return h('label', null, label, Array.isArray(type) ? h('select', attrs, h('option', { value: '' }, '请选择'), type.map(([v, t]) => h('option', { value: v, key: v }, t))) : h('input', { ...attrs, type }))
}
function rows(items, change, draw, add, seed = {}) {
  return h('div', null, items.map((row, i) => {
    const edit = (k, v) => change(items.map((r, j) => i === j ? { ...r, [k]: v } : r))
    return h('div', { key: i }, draw(row, (k, t, type) => input(t, row[k], v => edit(k, v), type), edit, i), btn('移除第 ' + (i + 1) + ' 项', () => change(items.filter((_, j) => j !== i))))
  }), btn(add, () => change([...items, seed])))
}
function download({ filename, content }) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(content), c => c.charCodeAt(0))], { type: 'application/octet-stream' }))
  a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 15000)
}

export function ExecutionInput({ field, value, onChange }) {
  const pay = field.key === 'repayments'
  const renderRates = (list, set) => rows(list, set, (r, f) => group(f('from', '起日', 'date'), f('to', '止日', 'date'), f('era', '使用本机利率（留空则手填）', [['LPR', 'LPR']]), r.era ? f('tenor', '期限') : f('annual_rate_percent', '年利率 %'), !r.era && f('rate_source', '利率依据')), '增加利率段')
  const list = value ? JSON.parse(value) : pay ? [] : [{}], set = v => onChange(JSON.stringify(v))
  if (field.key === 'segments') return renderRates(list, set)
  return rows(list, set, (r, f, edit, i) => pay ? group(f('date', '还款日', 'date'), f('amount_cents', '金额（分）'), f('caseId', '分配案号（空则待分）'), f('receipt_id', '流水号'), f('allocation', '单笔顺序（可继承）', orders)) : box('第 ' + (i + 1) + ' 案 · 含首不含尾', group(f('caseId', '分配案号'), f('label', '名称'), f('principal_yuan', '本金（元）'), f('fee_yuan', '费用（元）'), f('year_days', '本案年日数（可继承）', basis), f('delay_days_from', '迟延起日', 'date'), f('delay_days_to', '迟延止日', 'date'), f('delay_rate_locked', '确认日万分比', [['1.75', '1.75（仅试算）']])), renderRates(r.rate_segments || [{}], l => edit('rate_segments', l))), pay ? '增加还款' : '增加执行案')
}

export function ExecutionSteps({ result }) {
  const describe = b => '本 ' + b.principal_yuan + ' · 息 ' + b.interest_yuan + ' · 费 ' + b.cost_yuan
  return box('逐案清偿 · 未分配 ' + result.unallocated_yuan + ' 元', result.cases.map(c => h('div', { key: c.caseId }, h('strong', null, c.caseId + ' ' + (c.label || '') + ' · ' + describe(c) + ' · 加倍 ' + c.delayed_yuan), c.steps.map((s, i) => h('p', { key: i }, s.date + ' ' + (s.receipt || '') + ' 还款 ' + s.amount_yuan + ' 元，' + describe(s.before) + ' → ' + describe(s.after))), c.interestSegments.map((s, i) => h('p', { key: 'r' + i }, s.from + ' 至 ' + s.to + ' 一般利息 ' + s.interest_yuan + ' 元，据 ' + JSON.stringify(s.rate_source))), c.doubleSegments.map((s, i) => h('p', { key: 'd' + i }, s.from + ' 至 ' + s.to + ' 加倍基数 ' + s.principal_yuan + ' 元，计 ' + s.interest_yuan + ' 元')))))
}

function ClaimsTab({ data, caseId, call, form, f, edit, post, action, source, filePicker, common, items, components, parts, allocate, preview, offer }) {
  const { claims, parties } = data, selected = claims.find(c => c.id === form.ledger)
  const claim = { ...common, ledgerId: selected?.id, expectedRevision: selected?.revision, receiptId: form.receiptKey, order: form.order, parts, handling: form.handling }
  const schedule = (list, replace) => rows(list, replace, (r, fld, ed) => box('计息规则 · 截止日不含当日', group(fld('effective_from', '生效日', 'date'), fld('effective_to', '截止日', 'date'), fld('basis', '年日数', basis), fld('rate_source', '计息依据'), fld('legal_basis', '法律依据'), fld('rate_percent', '约定年利率 %')), h('label', null, h('input', { type: 'checkbox', checked: !!r.variable, onChange: e => ed('variable', e.target.checked) }), '按变动基准计算'), r.variable && rows(r.reference || [], l => ed('reference', l), (v, g) => group(g('from', '基准日', 'date'), g('rate_percent', '基准 %'), g('source', '基准来源')), '增加基准')), '增加计息规则')
  return h('div', null, filePicker,
    h('details', null, h('summary', null, '新建债权账'), group(f('name', '账名'), f('parent', '上级账', options(claims, claimLabel)), f('confirm', '依据出处')),
      rows(items, components, (r, fld, ed) => box('分量', group(fld('label', '分量名称'), fld('partyId', '当事人', options(parties, p => p.name)), fld('principal_yuan', '本金（元）'), fld('interest_yuan', '初始利息（元）'), fld('cost_yuan', '费用（元）'), fld('opened_on', '起算日', 'date'), fld('closed_on', '计息截止日', 'date')), schedule(r.rules || [], v => ed('rules', v))), '增加债权分量', { cost_yuan: '0', interest_yuan: '0' }),
      action('确认所选来源并建账', async () => { const c = await post('claims/save', { name: form.name, confirmed: true, confirmed_source: form.confirm, parentId: form.parent, components: items.map(r => ({ ...r, doc: common.doc })) }); components([]); edit('ledger', c.ledger.id) })),
    f('ledger', '查阅债权账', options(claims, claimLabel)),
    selected && box(claimLabel(selected), selected.confirmed_source,
      browse(selected.components, c => h('div', null, line(c.label, '本金 ' + c.principal_yuan, '利息 ' + (c.computable ? c.interest_yuan : '待补'), '费用 ' + c.cost_yuan, source(c)), c.periods.map(p => h('div', { key: p.from }, p.from + ' 至 ' + p.to + ' · ' + p.days + ' / ' + p.basis + ' 天 · ' + p.rate_percent + '% · ' + p.interest_yuan + ' 元 · ' + p.rate_source)))),
      line(...['csv', 'docx'].map(format => action('导出 ' + format, async () => download(await call('claims/statement?' + query({ caseId, ledgerId: selected.id, expectedRevision: selected.revision, basisDate: data.date, format })))))),
      group(f('date', '业务日期', 'date'), f('amount', '本次金额（元）'), f('receiptKey', '银行回单号'), f('order', '分配顺序', orders), f('handling', '超付处理', [['unallocated', '留待分配'], ['refund_pending', '待退款']]), f('reason', '登记或更正依据')),
      rows(parts, v => { allocate(v); offer(null) }, (r, g) => group(g('componentId', '指定分量', options(selected.components, c => c.label)), g('target', '指定科目', [['principal', '本金'], ['interest', '利息'], ['cost', '费用']]), g('amount_yuan', '指定分配额（元）')), '手工指定分配'),
      action('预览分配', async () => offer((await call('claims/preview', { caseId, ...claim })).preview)),
      preview && box('待确认 · 未分配 ' + decimal(preview.unallocated_cents) + ' 元', preview.allocations.map((r, i) => h('div', { key: i }, selected.components.find(c => c.id === r.componentId)?.label + ' ' + ({ interest: '利息', cost: '费用', principal: '本金' })[r.target] + ' ' + decimal(r.amount_cents) + ' 元')), action('确认回单与分配', () => post('claims/confirm', { ...claim, preview, confirmed: true })), btn('取消分配', () => offer(null))),
      browse(selected.entries, e => line(e.occurred_on, e.allocation_target, decimal(e.amount_cents) + ' 元', source(e), !e.ref_entry_id && action('冲正分配', () => post('claims/reverse', { ...claim, entryId: e.id, reason: form.reason }))))))
}

function TimesheetTab({ data, today, form, f, update, post, action, call, load, timeUrl, selectBill, bill }) {
  const { time } = data, cfg = { rate_yuan: form.rate, interval_minutes: Number(form.interval) }, preset = time.templates.find(t => t.id === form.template)
  const position = { ...cfg, description: form.description, started_at: form.start ? Date.parse(form.start) : undefined, stopped_at: form.end ? Date.parse(form.end) : undefined, actor: form.worker || undefined, templateId: preset?.id, templateRevision: preset?.revision, parallel: form.parallel === 'yes' }
  const record = (op, r) => post('timesheet/' + op, { ...position, id: r?.id, expectedRevision: r?.revision || 0, operationId: crypto.randomUUID(), invoiceId: bill?.id, invoiceRevision: bill?.revision })
  return h('div', null,
    box('按人和时段筛选 · 结束不含当日', group(f('actor', '人员编号'), f('from', '起日', 'datetime-local'), f('to', '止日', 'datetime-local')), line(action('查询工时', load), ...['xlsx', 'docx'].map(fmt => action('导出工时 ' + fmt, async () => download(await call(timeUrl + '&format=' + fmt)))))),
    box('计时与补录 · 留空时间按当前时刻', group(f('rate', '小时单价（元）'), f('interval', '计费档（分钟）'), f('label', '新模板名称'), f('template', '计费模板', options(time.templates, t => t.label + ' · ' + decimal(t.hourly_cents) + ' 元 / 小时 · ' + t.interval_minutes + ' 分钟')), f('description', '工作内容'), f('worker', '代记人员编号（限管理员）'), f('start', '开始或续计', 'datetime-local'), f('end', '结束或暂停', 'datetime-local'), f('parallel', '同时计时', [['yes', '允许并行计时']]), selectBill),
      line(action('另存计价模板', () => post('timesheet/template', { ...cfg, label: form.label })), action('开始计时', () => record('start')), action('补录工时', () => record('update')), btn('取消编辑', () => update({ basisDate: data.date, date: today })))),
    h('strong', null, '有效计费 ' + time.total_yuan + ' 元'),
    browse(time.items, r => box(status[r.position_status] + ' · ' + r.description, line(r.actor, new Date(r.started_at).toLocaleString(), r.stopped_at && new Date(r.stopped_at).toLocaleString(), r.hourly_yuan + ' 元 / 小时，' + r.interval_minutes + ' 分钟档'), line('实际 ' + r.raw_ms / 60000 + ' 分', '计费 ' + r.billed_ms / 60000 + ' 分', '进位 ' + r.rounded_ms / 60000 + ' 分，差额 ' + r.rounding_yuan + ' 元', '合计 ' + r.amount_yuan + ' 元'),
      line(...(['open', 'paused'].includes(r.position_status) ? [[r.position_status === 'open' ? 'pause' : 'resume', r.position_status === 'open' ? '暂停' : '续计'], ['stop', '停止']] : r.invoice_id ? [] : [['update', '按表单更正'], ['link-invoice', '计入所选账单']]).map(([op, l]) => action(l, () => record(op, r)))))))
}

function CaseFinanceBody({ tab, data, caseId, today, navigate, form, f, edit, update, post, action, source, filePicker, common, selectBill, bill, call, load, timeUrl, show, items, components, parts, allocate, preview, offer }) {
  const { contracts, entries, invoices, payments, bills, claims } = data, relevant = r => !form.contract || r.contract_id === form.contract
  const contract = f('contract', '委托合同', options(contracts, c => c.name)), amount = f('amount', '本次金额（元）'), date = f('date', '业务日期', 'date'), reason = f('reason', '登记或更正依据')
  const receipts = entries.filter(r => r.entry_kind === 'income' && !r.source_entry_id && relevant(r)), receipt = receipts.find(r => r.id === form.receipt), voucherList = invoices.filter(relevant)
  const entryRows = list => browse(list, r => line(h('span', { style: { color: r.entry_kind === 'client_recovery' ? 'var(--ds-accent)' : undefined } }, kinds[r.entry_kind] + ' ' + entryLabel(r) + ' ' + (status[r.status] || '') + ' ' + (r.notes || []).join(' ')), source(r), ['收支往来', '客户回款'].includes(tab) && !r.source_entry_id && action('登记冲正', () => post('account/reverse', { entryId: r.id, expectedRevision: r.revision, date: form.date, reason: form.reason })), tab === '收支往来' && !r.source_entry_id && action('付款准备', () => post('payment/save', { entryId: r.id, amount_yuan: form.amount, date: form.date, state: 'pending', reason: form.reason }))))
  if (tab === '案件财务四层') {
    const paymentRows = browse(payments, p => line(p.occurred_on, status[p.state], decimal(p.amount_cents) + ' 元', p.reason, source(entries.find(e => e.id === p.entry_id)), ...(p.state === 'pending' ? ['paid', 'failed'] : p.state === 'failed' ? ['pending'] : []).map(st => action('登记' + status[st], () => post('payment/save', { id: p.id, expectedRevision: p.revision, state: st, reason: form.reason, date: form.date })))))
    return h('div', null, box('凭证及账单', browse(bills, b => line('内部账单 ' + b.number, status[b.status], decimal(b.amount_cents) + ' 元', btn('账单明细', () => navigate?.('calc-invoices', { caseId, sourceId: b.id })))), browse(invoices, i => line(voucherLabel(i), source(i)))), box('往来', line(...Object.entries(data.totals).map(([k, v]) => kinds[k] + ' ' + v + ' 元')), entryRows(entries)), box('付款登记（仅线下凭据）', line(reason, date), paymentRows), box('债权 · 每账单列', browse(claims, r => line(claimLabel(r), btn('余额明细', () => { edit('ledger', r.id); show('债权账') })))))
  }
  if (tab === '客户回款' || tab === '收支往来') {
    const client = tab === '客户回款', recoveries = entries.filter(r => relevant(r) && r.entry_kind === 'client_recovery' && !r.source_entry_id && !entries.some(x => x.source_entry_id === r.id))
    const chosen = recoveries.find(r => r.id === form.recovery), terms = chosen && contracts.find(x => x.id === chosen.contract_id)
    return h('div', null, filePicker, group(contract, amount, date, f('occurred', '发生日', 'date'), f('receiptKey', '流水号'), client ? '客户回款不计入律师费实收' : f('kind', '往来类别', Object.entries(kinds).filter(([k]) => k !== 'client_recovery')), selectBill, f('ledger', '关联债权账（不自动抵充）', options(claims, claimLabel)), reason), action('登记往来', () => post('account/save', { ...common, kind: client ? 'client_recovery' : form.kind, receiptKey: form.receiptKey, occurred_on: form.occurred, received_on: form.date, invoiceId: form.bill, ledgerId: form.ledger })), entryRows(entries.filter(r => relevant(r) && (r.entry_kind === 'client_recovery') === client)), client && box('风险收费核对 · 仅查看', f('recovery', '选定实际回款', options(recoveries, entryLabel)), terms && h('div', null, line(terms.name + ' v' + terms.revision, entryLabel(chosen), source(chosen)), h('p', null, terms.notes || '合同备注缺失，收费条款待核'), h('p', null, '合同依据 ' + (terms.legal_basis || '待核') + ' · 来源 ' + (terms.source || '待核'))), '须律师核实条款及原件，系统不扣费、不开票、不对外发送。'))
  }
  if (tab === '发票') {
    const voucher = { ...common, entryId: receipt?.id, entryRevision: receipt?.revision, kind_relation: form.relation, issued_on: form.date, number: form.number, originalId: form.original || undefined }
    return h('div', null, filePicker, group(contract, f('receipt', '收款记录', options(receipts, entryLabel)), f('relation', '原件归属', [['contract', '合同'], ['receipt', '收款']]), amount, date, f('number', '票号'), f('original', '冲红或重开对应原票', options(voucherList, voucherLabel))), line(action('登记蓝票', () => post('invoices/save', { ...voucher, originalId: undefined })), action('冲红', () => post('invoices/save', { ...voucher, red: true })), action('重开', () => post('invoice/reissue', voucher))), entryRows(receipts), browse(voucherList, i => { const linked = receipts.find(e => e.invoice_ids.includes(i.id)), e = linked || receipt; return line(i.issued_on, voucherLabel(i), source(i), linked && entryLabel(linked), action(linked ? '解除关联' : '关联所选收款', () => post(linked ? 'invoice/unlink' : 'invoice/link', { id: i.id, expectedRevision: i.revision, entryId: e.id, entryRevision: e.revision }), !e)) }))
  }
  if (tab === '债权账') return h(ClaimsTab, { data, caseId, call, form, f, edit, post, action, source, filePicker, common, items, components, parts, allocate, preview, offer })
  if (tab === '工时') return h(TimesheetTab, { data, today, form, f, update, post, action, call, load, timeUrl, selectBill, bill })
  return null
}

export function CaseFinance({ call, caseId, today, refresh, navigate }) {
  const [tab, show] = useState('案件财务四层'), [data, set] = useState(), [note, say] = useState(''), [error, warn] = useState('')
  const [busy, lock] = useState(false), [form, update] = useState({ date: today, basisDate: today }), [preview, offer] = useState()
  const [items, components] = useState([]), [parts, allocate] = useState([])
  const docs = '/v1/dsh/plugin-api/api/juscite-docs/source-versions', scope = { caseId, wiki_id: '@finance' }
  const edit = (k, v) => { offer(null); update(p => ({ ...p, [k]: v })) }
  const f = (k, l, t) => input(l, form[k], v => edit(k, v), t)
  const timeUrl = 'timesheet/list?' + query({ caseId, actor: form.actor || '', from: form.from ? Date.parse(form.from) : '', to: form.to ? Date.parse(form.to) : '' })
  const load = async () => { const [st, time, files] = await Promise.all([call('case-finance?' + query({ caseId, basisDate: form.basisDate })), call(timeUrl), call(docs, { action: 'list', ...scope })]); set({ ...st, time, files: files.items.filter(r => r.source_kind === 'original') }) }
  const run = async fn => { lock(true); say(''); warn(''); try { await fn() } catch (e) { warn(e.message); set(undefined) } finally { lock(false) } }
  useEffect(() => { run(load) }, [])
  const action = (t, fn, disabled) => btn(t, () => run(fn), busy || disabled)
  const nav = line(...['案件财务四层', '收支往来', '发票', '客户回款', '债权账', '工时'].map(name => btn(name, () => { show(name); offer(null); say('') }, name === tab)), f('basisDate', '查看截至', 'date'), action('刷新财务', async () => { offer(null); await load() }))
  if (!data) return box('本案财务', nav, error && h('p', { role: 'alert' }, error))
  const doc = data.files.find(x => keyOf(x) === form.doc)
  const post = async (path, q) => { const r = await call(path, { caseId, expectedRevision: 0, ...q }); offer(null); say(r.duplicate ? '按内容或流水去重，已登记 ' + (r.invoice?.doc_fid || r.entry?.id) : r.numberConflict ? '同号不同内容，两份原件均已保留，请人工核对。' : '登记完成'); await load(); await refresh(); return r }
  const source = row => action(row.sourceState === 'stale' ? '原件版本已变更' : '取原件 v' + row.doc_revision, async () => download(await call('finance/original?' + query({ caseId, ...ref(row) }))), row.sourceState === 'stale')
  const filePicker = line(h('label', null, '材料入库（上限 10 MiB）', h('input', { type: 'file', onChange: e => { const file = e.target.files[0]; if (!file) return; e.target.value = ''; run(async () => { if (file.size > 10 * 1024 * 1024) throw Error('超过 10 MiB'); const content = await new Promise((ok, no) => { const rd = new FileReader(); rd.onload = () => ok(rd.result.split(',')[1]); rd.onerror = () => no(rd.error); rd.readAsDataURL(file) }); const row = await call(docs, { ...scope, action: 'write', filename: file.name, source_kind: 'original', content }); edit('doc', keyOf(row)); await load() }) } })), f('doc', '凭证原件', data.files.map(r => [keyOf(r), r.filename + ' · ' + r.documentId + ' v' + r.revision])))
  const common = { doc: doc && { ...scope, documentId: doc.documentId, revision: doc.revision }, date: form.date, amount_yuan: form.amount, contractId: form.contract }
  const selectBill = f('bill', '内部账单', options(data.bills.filter(x => x.status !== 'void'), x => x.number + ' · ' + decimal(x.amount_cents))), bill = data.bills.find(x => x.id === form.bill)
  return box('本案财务', h('fieldset', { disabled: busy, style: { padding: 0, border: 0, minWidth: 0 } }, nav, h('p', { className: 'jc-muted' }, data.date + ' · ' + data.boundary), note && h('p', { role: 'status' }, note), h(CaseFinanceBody, { tab, data, caseId, today, navigate, form, f, edit, update, post, action, source, filePicker, common, selectBill, bill, call, load, timeUrl, show, items, components, parts, allocate, preview, offer })))
}
