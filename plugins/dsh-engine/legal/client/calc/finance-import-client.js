import React from 'react'

const { useState, useEffect, useRef, createElement: h } = React
const key = () => crypto.randomUUID()
const centsText = value => value == null ? '未识别' : value + ' 分'
const input = (label, value, update, type = 'text') => h('label', null, label, h('input', { type, value, onChange: e => update(e.target.value) }))

function PreviewSection({ invoice, preview, fixes, fix, submit, button }) {
  const bankRow = (row, i) => {
    const value = fixes[i] || row, change = patch => fix(old => ({ ...old, [i]: { ...value, reviewed: true, ...patch } }))
    return h('tr', { key: i }, h('td', null, h('details', null, h('summary', null, row.sheet + ' · 第 ' + row.row + ' 行'), h('pre', null, JSON.stringify(row.raw, null, 2)))),
      h('td', null, row.account, ' · ', row.counterparty, ' · ', row.currency),
      h('td', null, h('select', { 'aria-label': '方向', value: value.direction, onChange: e => change({ direction: e.target.value }) }, h('option', { value: 'unknown' }, '待核'), h('option', { value: 'inflow' }, '收入'), h('option', { value: 'outflow' }, '支出'))),
      h('td', null, input('日期', value.date || '', date => change({ date }), 'date')),
      h('td', null, input('金额（分）', value.amountCents || '', amountCents => change({ amountCents }))),
      h('td', null, ({ needs_review: '待核', duplicate: '重复', imported: '可导入' })[row.status], row.warnings.join(' · '), row.status === 'needs_review' && h('label', null, h('input', { type: 'checkbox', checked: !!value.reviewed, onChange: e => change({ reviewed: e.target.checked }) }), '已逐项复核')))
  }
  const draft = (d, i) => h('article', { key: i }, h('h3', null, d.number + ' · ' + d.date), h('p', null, d.seller_name + ' → ' + d.buyer_name + ' · ' + d.member),
    h('table', null, h('caption', null, '明细'), h('tbody', null, d.lines.map((r, k) => h('tr', { key: k }, h('td', null, r.name), h('td', null, centsText(r.netCents)), h('td', null, '税率 ' + r.rate), h('td', null, centsText(r.taxCents)))))),
    h('table', null, h('caption', null, '汇总'), h('tbody', null, h('tr', null, h('td', null, '不含税 ' + centsText(d.netCents)), h('td', null, '税额 ' + centsText(d.taxCents)), h('td', null, '价税合计 ' + centsText(d.amountCents))))),
    h('p', { role: 'alert', style: { color: 'var(--ds-danger,red)' } }, d.issues.join(' · ')),
    h('p', null, '税务查验、签章状态均未知。'),
    h('details', null, h('summary', null, '原 XML 节点'), h('pre', null, JSON.stringify(d.nodes, null, 2))),
    button('确认第 ' + (i + 1) + ' 张入账', () => submit(i), !!d.issues.length))
  return h('section', null, h('p', null, preview.filename + ' · 原件版本 ' + preview.revision),
    invoice ? preview.drafts.map(draft) : h(React.Fragment, null,
      h('p', null, '原表分币种统计（最小单位，含待核及重复行）。实际对手以原件为准，未推断借贷合意或现金交付。'),
      ...preview.summary.map(s => h('p', { key: s.currency }, s.currency + ' 收入 ' + s.inflow + ' · 支出 ' + s.outflow + ' · 方向待核 ' + s.unknown)),
      preview.changed && h('p', null, '来源已修订，未逐行复核的记录只进待核。'),
      h('table', null, h('tbody', null, preview.rows.map(bankRow))), button('确认导入', () => submit())))
}

function RegisteredItemsSection({ invoice, items, active, mark, propose, call, caseId, refresh, set, button }) {
  return h(React.Fragment, null, h('h2', null, '已登记记录'), ...items.map(row => h('article', { key: row.id },
    invoice ? h('p', null, row.number + ' · ' + centsText(row.amount_cents) + ' · 余额 ' + centsText(row.balanceCents) + ' · ' + (row.document ? row.document.docID + ' 版本 ' + row.document.revision + ' 第 ' + (row.document.idx + 1) + ' 张' : '内部账单'))
      : h(React.Fragment, null, h('p', null, row.account + ' · ' + row.value_date + ' · ' + centsText(row.amount_cents) + ' · ' + (row.status === 'imported' ? '已导入' : '待核')),
        button(row.source_id + ' · ' + row.sheet + ' 第 ' + row.row + ' 行', () => mark(active === row.id ? null : row.id)),
        active === row.id && h('pre', null, row.source_revision + '\n' + JSON.stringify(JSON.parse(row.raw_json), null, 2)),
        row.status === 'imported' && row.remainingCents !== '0' && h(React.Fragment, null,
          row.direction === 'inflow' && button('生成核销提案', () => propose(row)),
          ...Object.entries(row.direction === 'inflow' ? { income: '收入', collection: '代收' } : { expense: '支出', disbursement: '代付' }).map(([kind, label]) =>
            button('登记剩余为' + label, async () => { await call('bank/apply', { txnId: row.id, expectedRevision: row.revision, kind, amountCents: row.remainingCents, confirm: true, operationId: key() }); await refresh(caseId); set(null) })))))))
}

function Workbench({ invoice, style, call }) {
  const [cases, load] = useState([]), [caseId, choose] = useState(''), [preview, show] = useState(null), [file, pick] = useState(null)
  const [fixes, fix] = useState({}), [items, list] = useState([]), [proposal, set] = useState(null), [amounts, allocate] = useState({})
  const [busy, lock] = useState(false), [message, tell] = useState(''), [active, mark] = useState(null)
  const [options, configure] = useState({ skip: 0, tail: 0, delimiter: ',', decimal: '.', perspective: 'statement' }), [mapping, map] = useState('{}'), [directions, define] = useState('{}'), pending = useRef('')
  const run = async task => { tell(''); lock(true); try { await task() } catch (e) { tell(e.message) } finally { lock(false) } }
  const button = (label, action, disabled = false) => h('button', { type: 'button', disabled: disabled || busy, onClick: () => run(action) }, label)
  useEffect(() => { run(async () => load((await call('finance/setup')).cases)) }, [])
  const refresh = async id => { if (id) list((await call((invoice ? 'invoices' : 'bank/txns') + '?caseId=' + encodeURIComponent(id))).items) }
  const discard = async () => { const id = pending.current || preview?.previewId; pending.current = ''; show(null); fix({}); if (id) await call('finance/import/cancel', { previewId: id }) }
  const inspect = async () => {
    if (preview) await discard()
    const requestId = key(); pending.current = requestId
    try {
      if (file.size > (invoice ? 20 : 50) * 1024 * 1024) throw Error('文件过大')
      const bytes = new Uint8Array(await file.arrayBuffer()); let text = ''
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
      if (pending.current !== requestId) return
      const res = await call(invoice ? 'invoices/preview' : 'bank/import/preview', { caseId, filename: file.name, base64: btoa(text), requestId, ...(!invoice ? { options: { ...options, columns: JSON.parse(mapping), directions: JSON.parse(directions) } } : {}) })
      if (pending.current === requestId) { show(res); fix({}); mark(null) }
    } finally { pending.current = '' }
  }
  const submit = async index => {
    const res = await call(invoice ? 'invoices/confirm' : 'bank/import/confirm', { caseId, previewId: preview.previewId, revision: preview.revision, confirm: true, index, corrections: Object.values(fixes) })
    if (!invoice || preview.drafts.length === 1) show(null)
    tell(invoice ? (res.created ? '已登记 ' : '已登记过 ') + res.invoice.number + '，未查验税务或签章状态' : '新增 ' + res.inserted + ' 条，重复 ' + res.duplicate + ' 条，待核 ' + res.needs_review + ' 条')
    await refresh(caseId)
  }
  const propose = async row => { set({ ...(await call('bank/writeoff/propose', { txnId: row.id })), txnId: row.id, operationId: key() }); allocate({}) }
  const writeoff = async () => {
    const res = await call('bank/writeoff/confirm', { txnId: proposal.txnId, expectedRevision: proposal.expectedRevision, allocations: proposal.candidates.filter(c => amounts[c.id]).map(c => ({ proposalId: c.id, expectedRevision: c.expectedRevision, amountCents: amounts[c.id] })), operationId: proposal.operationId, confirm: true })
    tell('核销后各单余额（分） ' + res.bills.map(b => b.balanceCents).join('、')); set(null); await refresh(caseId)
  }
  return h('div', { className: 'jc-calc' }, h('style', null, style), h('h1', null, invoice ? '发票解析' : '流水导入'),
    h('label', null, '所属案件', h('select', { value: caseId, disabled: busy || !!preview, onChange: e => { const id = e.target.value; choose(id); set(null); list([]); mark(null); run(() => refresh(id)) } }, h('option', { value: '' }, '请选择'), ...cases.map(c => h('option', { key: c.id, value: c.id }, c.title)))),
    h('label', null, '选择本机文件', h('input', { type: 'file', disabled: busy || !!preview, accept: invoice ? '.xml,.ofd,.pdf' : '.csv,.xlsx,.xls', onChange: e => pick(e.target.files[0]) })),
    !invoice && h('details', null, h('summary', null, '方向、格式和列映射'),
      h('label', null, '账户视角', h('select', { value: options.perspective, onChange: e => configure({ ...options, perspective: e.target.value }) }, h('option', { value: 'statement' }, '银行对账单（贷为收入）'), h('option', { value: 'ledger' }, '企业存款账（借为收入）'))),
      h('label', null, h('input', { type: 'checkbox', checked: !!options.signed, onChange: e => configure({ ...options, signed: e.target.checked }) }), '无方向列时正数为收入'),
      ...['skip', 'tail', 'decimal', 'delimiter'].map((k, i) => input(['跳过开头行数', '忽略末尾行数', '小数点', '分隔符'][i], options[k], v => configure({ ...options, [k]: i < 2 ? Number(v) : v }), i < 2 ? 'number' : 'text')),
      input('列名映射，例如 {"amount":"发生金额"}', mapping, map), input('方向映射，例如 {"收":"inflow"}', directions, define)),
    button('解析预览', inspect, !caseId || !file || !!preview),
    (preview || busy) && h('button', { type: 'button', onClick: () => discard().catch(e => tell(e.message)) }, '放弃预览'),
    h('p', { role: 'status' }, message),
    preview && h(PreviewSection, { invoice, preview, fixes, fix, submit, button }),
    proposal && h('section', null, h('h2', null, '核销候选 · ' + proposal.source.sheet + ' 第 ' + proposal.source.row + ' 行'), h('p', null, '仅作本地登记，不发起转账。分配上限 ' + centsText(proposal.remainingCents)), ...proposal.candidates.map(c => h('div', { key: c.id }, input(c.number + ' · 余额 ' + centsText(c.balanceCents) + ' · ' + (c.reasons.join('、') || '同案手工分配') + '，本次分配（分）', amounts[c.id] || '', v => allocate({ ...amounts, [c.id]: v })), button('驳回', async () => { await call('bank/writeoff/confirm', { txnId: proposal.txnId, decision: 'reject', proposalId: c.id }); set({ ...proposal, candidates: proposal.candidates.filter(r => r.id !== c.id) }) }))), button('确认核销分配', writeoff)),
    h(RegisteredItemsSection, { invoice, items, active, mark, propose, call, caseId, refresh, set, button }))
}
export function BankImportPanel(props) { return h(Workbench, props) }
export function InvoicePreviewPanel(props) { return h(Workbench, { ...props, invoice: true }) }
