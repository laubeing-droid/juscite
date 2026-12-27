/** DunningPanel & InvoicePanel extracted from calc-client-source.js. */
import React from 'react'

const h = React.createElement
const { useState, useEffect } = React
const button = (text, action, disabled, props = {}) => h('button', { type: 'button', onClick: action, disabled, ...props }, text)
const financeRow = (...children) => h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 10, marginBlock: 12 } }, ...children)
const localDate = () => new Date().toLocaleDateString('sv-SE')

function saveFinanceFile(name, bytes) {
  const url = URL.createObjectURL(new Blob([bytes]))
  const link = document.createElement('a')
  link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function useFinance(call, css, initial) {
  const [setup, load] = useState({ cases: [], fees: [], stages: [], pools: [], templates: [] })
  const [state, set] = useState(initial), [error, report] = useState(''), [busy, lock] = useState(false)
  const change = (key, v) => set(s => ({ ...s, [key]: v }))
  const run = async task => { report(''); lock(true); try { await task() } catch (e) { report(e.message) } finally { lock(false) } }
  const refresh = async () => load(await call('finance/setup'))
  useEffect(() => { run(refresh) }, [])
  const field = (key, label, type = 'text') => h('label', null, label, h(type === 'textarea' ? 'textarea' : 'input', { type, value: state[key] ?? '', onChange: e => change(key, e.target.value) }))
  const select = (key, label, items) => h('label', null, label, h('select', { value: state[key] || '', onChange: e => change(key, e.target.value) }, h('option', { value: '' }, '请选择'), ...items.map(it => h('option', { key: it.id, value: it.id }, it.name || it.title || it.id))))
  const act = (title, fn, disabled = false) => button(title, () => run(fn), busy || disabled)
  const page = (title, ...children) => h('main', { className: 'jc-calc', 'aria-label': title }, h('style', null, css), h('h1', null, title), error && h('p', { role: 'alert' }, error), ...children)
  return { setup, field, select, act, page, state, set, change, refresh, run }
}

export function DunningPanel({ call, css }) {
  const { setup, field, select, act, page, state: s, set, change, refresh, run } = useFinance(call, css, { at: localDate(), date: localDate(), period: '7', sequence: '1', charge_cents: '0' })
  const [result, display] = useState(null), [preview, show] = useState(null)
  const ledger = setup.fees.find(i => i.id === s.ledgerId), stage = setup.stages.find(i => i.id === s.stageId), base = { caseId: ledger?.case_id, ledgerId: s.ledgerId }
  const read = async () => display(await call('dunning/status?' + new URLSearchParams({ ...base, at: s.at })))
  useEffect(() => { display(null); show(null); if (ledger) run(read) }, [s.ledgerId, s.at])
  const edit = row => set(p => ({ ...p, editing: row.id, version: row.revision, name: row.name, period: row.period, sequence: row.sequence, charge_cents: row.charge_cents, template: row.template, templateId: row.templateId, triggersDefault: row.triggersDefault }))
  const save = async () => { await call('dunning/stages', { name: s.name, id: s.editing, expectedRevision: s.version, sequence: Number(s.sequence), period: Number(s.period), template: s.template, templateId: s.templateId, charge_cents: s.charge_cents, triggersDefault: s.triggersDefault }); change('editing', undefined); await refresh() }
  const register = async (row, channel) => { await call('dunning/events', { ...base, operationId: row.operations[0]?.id || row.id, channel, draftId: row.id, revision: row.revision, sentDate: s.date, jobId: s.jobId, confirm: true }); await read() }
  const review = async (ev, kind) => { await call('dunning/review', { ...base, operationId: ev.operationId, kind, date: s.date, basis: s.basis, confirm: true }); await read() }
  const status = result?.status
  return page('分级催告', h('p', null, '仅依据费用记录拟稿。债权余额、期间依据和违约认定均待核，不会自动寄送或入账。'),
    setup.manager && h('details', null, h('summary', null, '阶段设置'),
      financeRow(field('name', '阶段名称'), field('sequence', '序号', 'number'), field('period', '期间天数', 'number'), field('charge_cents', '建议费用（分）')),
      financeRow(field('template', '文稿正文（可用 {{name}}、{{amount}}、{{period}}）', 'textarea'), field('templateId', '文书模板 ID（优先，可选）'),
        h('label', null, h('input', { type: 'checkbox', checked: !!s.triggersDefault, onChange: e => change('triggersDefault', e.target.checked) }), '提出起息复核'),
        act(s.editing ? '保存新版本' : '新增阶段', save), s.editing && button('取消编辑', () => change('editing', undefined))),
      ...setup.stages.map(item => h('div', { key: item.id }, financeRow(item.sequence + ' · ' + item.name + ' v' + item.revision, item.enabled ? '启用' : '停用', button('编辑', () => edit(item)), act(item.enabled ? '停用' : '恢复', async () => { await call('dunning/stages', { ...item, expectedRevision: item.revision, enabled: !item.enabled }); await refresh() }))))),
    financeRow(select('ledgerId', '来源费用', setup.fees.map(f => ({ ...f, name: (setup.cases.find(c => c.id === f.case_id)?.title || f.case_id) + ' / ' + f.name }))), field('at', '复算截止日', 'date'), act('复算', read, !ledger)),
    status && h('p', { role: 'status' }, '最近发出 ' + (status.lastStage?.name || '无') + ' · ' + (status.lastStageOverdue ? '超过设置期间' : '未超设置期间') + ' · 下一阶段 ' + (status.nextStage?.name || '无') + ' · 债权余额 ' + status.claimBalance),
    financeRow(select('stageId', '拟稿阶段', setup.stages.filter(i => i.enabled)), act('生成 DOCX 草稿', async () => { const r = await call('dunning/draft', { ...base, stageId: stage.id, stageRevision: stage.revision }); show(r.draft.content); await read() }, !stage || !ledger)),
    preview && h('pre', { style: { whiteSpace: 'pre-wrap' } }, preview),
    financeRow(field('date', '纸件发出或复核日期', 'date'), field('jobId', '已确认发信任务 ID'), field('basis', '签收或复核依据')),
    ...((result?.drafts || []).map(d => h('section', { key: d.id }, financeRow(d.stage.name, d.document_id + ' r' + d.revision, d.operations[0]?.state || '草稿', act('下载该版本', async () => { const f = await call('dunning/original?' + new URLSearchParams({ ...base, draftId: d.id })); saveFinanceFile(d.stage.name + '-r' + d.revision + '.docx', Uint8Array.from(atob(f.contentBase64), c => c.charCodeAt(0))) }), !d.operations.length && act('确认纸件已发出', () => register(d, 'paper')), d.operations[0]?.state !== 'sent' && act('核对发信记录', () => register(d, 'mail'), !s.jobId))))),
    h('h2', null, '发出与复核历史'),
    ...((status?.sentStages || []).map(e => h('section', { key: e.id }, financeRow(e.sentDate, e.name, e.channel, '设置到期日 ' + e.dueDate, '建议费用 ' + e.charge_cents + ' 分', '法律效果 UNKNOWN'),
      financeRow(...['receipt', 'charge', 'interest'].filter(k => k === 'receipt' || (k === 'charge' ? e.charge : e.triggersDefault)).map(k => {
        const note = e.reviews.find(n => n.kind === k), label = { receipt: '签收', charge: '费用建议', interest: '起息建议' }[k]
        return note ? h('span', { key: k }, label + ' · ' + note.recorded_on + ' · ' + note.basis) : act('登记' + label, () => review(e, k), !s.basis)
      }))))))
}

function InvoiceListSection({ call, setup, field, select, act, s, change, result, filter, list, run }) {
  const status = async (row, st) => { await call('invoices/state', { id: row.id, status: st, reason: s.reason, paidOn: s.paidOn, expectedRevision: row.revision }); await list() }
  const download = async row => { const f = await call('invoices/original?id=' + row.id); saveFinanceFile(f.filename, Uint8Array.from(atob(f.base64), c => c.charCodeAt(0))) }
  return h(React.Fragment, null,
    h('h2', null, '账单检索与汇总'),
    financeRow(select('filterCase', '筛选案件', setup.cases), field('q', '案号、名称或票号'), select('status', '状态', ['issued', 'paid', 'void'].map((id, i) => ({ id, name: ['已出账', '已付款', '已作废'][i] }))), field('from', '起始日', 'date'), field('to', '截止日', 'date'), act('查询账单', () => list()), act('导出筛选结果', async () => saveFinanceFile('内部账单.json', JSON.stringify(await call('invoices/export?' + filter()), null, 2)))),
    result && financeRow(result.count + ' 笔 · 有效金额 ' + result.total_cents + ' 分', ...Object.entries(result.summary).map(([k, x]) => k + ' ' + x.count + ' 笔 ' + x.amount_cents + ' 分'), act('上一页', () => list(result.offset - 30), !result.offset), act('下一页', () => list(result.offset + 30), result.offset + 30 >= result.count)),
    financeRow(field('reason', '付款或作废依据'), field('paidOn', '实收日期', 'date'), field('taxNo', '税票原件号码（20 位）')),
    ...((result?.items || []).map(row => h('article', { key: row.id }, financeRow(h('strong', null, row.number), row.case_title, row.case_no, row.issued_on, row.amount_cents + ' 分', row.status, row.change?.reason,
      row.status === 'issued' && act('登记已付款', () => status(row, 'paid'), !s.reason), row.status === 'issued' && act('作废保号', () => status(row, 'void'), !s.reason),
      row.tax ? act('下载税票 ' + row.tax.tax_no, () => download(row)) : row.status !== 'void' && h('label', null, '导入税票原件 ', h('input', {
        type: 'file', disabled: !/^\d{20}$/.test(s.taxNo || ''),
        onChange: e => { const file = e.target.files[0]; if (file) run(async () => { const bytes = new Uint8Array(await file.arrayBuffer()); let raw = ''; for (let i = 0; i < bytes.length; i += 32768) raw += String.fromCharCode(...bytes.subarray(i, i + 32768)); await call('invoices/tax', { id: row.id, taxNo: s.taxNo, filename: file.name, base64: btoa(raw), expectedRevision: row.revision }); change('taxNo', ''); await list() }) },
      }))),
      ...row.positions.map((p, i) => h('p', { key: i }, p.name + ' v' + p.revision + ' · ' + p.unit_cents + ' 分 × ' + p.numerator + '/' + p.denominator + ' · ' + p.tax_note))))))
}

export function InvoicePanel({ call, css }) {
  const { setup, field, select, act, page, state: s, set, change, refresh, run } = useFinance(call, css, { pattern: 'J-yyyymm-nnnn', issuedOn: localDate(), paidOn: localDate(), numerator: '1', denominator: '1', startIndex: '1' })
  const [preview, show] = useState(null), [result, display] = useState(null), [positions, cart] = useState([]), [operation, renew] = useState(() => crypto.randomUUID())
  const pool = setup.pools.find(p => p.id === s.poolId), template = setup.templates.find(t => t.id === s.templateId)
  const filter = () => new URLSearchParams({ q: s.q || '', status: s.status || '', from: s.from || '', to: s.to || '', caseId: s.filterCase || '' })
  const list = async (offset = 0) => display({ ...await call('invoices?' + filter() + '&offset=' + offset), offset })
  useEffect(() => { run(list) }, [])
  const grant = async revoke => { await call('invoices/grant', { poolId: pool.id, principal: s.principal, revoke }); await refresh() }
  const issue = async () => { await call('invoices/next', { caseId: s.caseId, poolId: pool.id, poolRevision: pool.revision, positions, operationId: operation, issuedOn: s.issuedOn, confirm: true }); renew(crypto.randomUUID()); cart([]); show(null); await refresh(); await list() }
  return page('内部账单', h('p', null, '内部取号不代表开具税务发票。登记付款以实际回单为准，税票仅支持按原件导入。'),
    setup.manager && h('details', null, h('summary', null, '编号池和收费项目'),
      financeRow(field('poolName', '池名称'), field('pattern', '编号规则'), field('startIndex', '起始序号', 'number'), act('预览规则', async () => show(await call('invoices/preview?' + new URLSearchParams({ pattern: s.pattern, startIndex: s.startIndex, issuedOn: s.issuedOn, poolId: s.editPool || '' })))), act(s.editPool ? '保存编号规则' : '新建编号池', async () => { const r = await call('invoices/pools', { name: s.poolName, pattern: s.pattern, startIndex: Number(s.startIndex), id: s.editPool, expectedRevision: s.poolVersion }); set({ ...s, poolId: r.pool.id, editPool: undefined }); await refresh() }), s.editPool && button('取消编辑编号规则', () => change('editPool', undefined))),
      h('small', null, 'yyyy 年 · mm 月 · dd 日 · nnn 起连续序号 · r 随机数字 · c 随机字母'),
      financeRow(field('itemName', '收费项目'), field('unit', '单价（分）'), field('taxNote', '税率说明'), act(s.editTemplate ? '更新收费项目' : '新增收费项目', async () => { const r = await call('invoices/templates', { name: s.itemName, unit_cents: s.unit, taxNote: s.taxNote, id: s.editTemplate, expectedRevision: s.itemVersion }); set({ ...s, templateId: r.template.id, editTemplate: undefined }); await refresh() }), s.editTemplate && button('取消编辑项目', () => change('editTemplate', undefined)))),
    financeRow(select('poolId', '编号池', setup.pools), field('issuedOn', '开单日', 'date'), act('预览下一批编号', async () => show(await call('invoices/preview?' + new URLSearchParams({ poolId: pool.id, issuedOn: s.issuedOn }))), !pool)),
    preview && h('p', { role: 'status' }, '示例（不占号） ' + preview.examples.join(' · ')),
    pool && setup.manager && financeRow(button('编辑规则', () => set({ ...s, editPool: pool.id, poolVersion: pool.revision, poolName: pool.name, pattern: pool.pattern })), '已授权 ' + pool.grants.join('、'), field('principal', '成员 ID'), act('授权取号', () => grant(false)), act('撤销授权', () => grant(true))),
    financeRow(select('caseId', '关联案件', setup.cases), select('templateId', '收费模板', setup.templates), template && setup.manager && button('编辑项目', () => set({ ...s, editTemplate: template.id, itemVersion: template.revision, itemName: template.name, unit: template.unit_cents, taxNote: template.tax_note }))),
    financeRow(field('numerator', '数量分子'), field('denominator', '数量分母'), button('加入明细', () => cart([...positions, { templateId: template.id, name: template.name, unit: template.unit_cents, revision: template.revision, numerator: s.numerator, denominator: s.denominator }]), !template)),
    ...positions.map((p, i) => h('div', { key: i }, financeRow(p.name + ' v' + p.revision, p.unit + ' 分 × ' + p.numerator + '/' + p.denominator, button('移除', () => cart(positions.filter((_, n) => n !== i)))))),
    act('确认出账并取号', issue, !pool || !s.caseId || !positions.length || !pool.grants.includes(setup.principal)),
    h(InvoiceListSection, { call, setup, field, select, act, s, change, result, filter, list, run }))
}
