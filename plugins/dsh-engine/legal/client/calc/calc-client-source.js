/* Existing calc plugin's application page; all persistence stays in its host. */
import React from 'react'
import { CaseFinance, ExecutionInput, ExecutionSteps } from './accounting.js'
import { DirectoryFields, ScenarioField, FeeTable, InstalledTools } from './fee-panels.js'
import { BankImportPanel, InvoicePreviewPanel } from './finance-import-client.js'
import { DunningPanel, InvoicePanel } from './finance-panels.js'

const h = React.createElement
const { useState, useEffect, useRef } = React
const API = '/v1/dsh/plugin-api/api/juscite-calc/'
const style = `.jc-calc{height:100%;overflow:auto;padding:24px;color:var(--ds-text);background:var(--ds-background);font:inherit}.jc-calc *{box-sizing:border-box}.jc-calc button,.jc-calc input,.jc-calc select,.jc-calc textarea{font:inherit;color:inherit;border:1px solid var(--ds-border);background:var(--ds-panel);border-radius:6px;padding:8px 10px;min-height:36px}.jc-calc button{cursor:pointer}.jc-calc button:disabled{opacity:.5;cursor:default}.jc-calc button:focus-visible,.jc-calc input:focus-visible,.jc-calc textarea:focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}.jc-calc .jc-muted{color:var(--ds-text-muted);line-height:1.6}.jc-calc .jc-layout{display:grid;grid-template-columns:200px minmax(0,1fr);gap:28px;margin-top:22px}.jc-calc .jc-groups{display:flex;flex-direction:column;gap:5px}.jc-calc .jc-groups button{text-align:left;border-color:transparent;background:transparent}.jc-calc button[aria-pressed=true],.jc-calc button[aria-selected=true]{color:var(--ds-accent);background:var(--ds-accent-soft);border-color:var(--ds-accent)}.jc-calc .jc-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px 18px}.jc-calc label{display:flex;flex-direction:column;gap:7px;line-height:1.5}.jc-calc .jc-wide{grid-column:1/-1}.jc-calc .jc-actions{display:flex;gap:9px;flex-wrap:wrap;align-items:center}.jc-calc .jc-primary{background:var(--ds-accent);color:var(--ds-accent-foreground);border-color:var(--ds-accent)}.jc-calc .jc-result{border-top:2px solid var(--ds-accent);margin-top:24px;padding-top:20px}.jc-calc .jc-values{display:flex;gap:28px;flex-wrap:wrap;font-variant-numeric:tabular-nums}.jc-calc .jc-values b{display:block;font-size:24px;line-height:1.5;font-weight:550}.jc-calc table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}.jc-calc td,.jc-calc th{text-align:left;vertical-align:top;border-bottom:1px solid var(--ds-border);padding:10px 8px;line-height:1.6}.jc-calc th{font-weight:500;color:var(--ds-text-muted)}.jc-calc .jc-rate{display:flex;gap:22px;align-items:center;flex-wrap:wrap;padding:14px 0;border-bottom:1px solid var(--ds-border)}.jc-calc .jc-alert{color:var(--ds-danger);padding:12px 0;white-space:pre-wrap}.jc-calc .jc-law{white-space:pre-wrap;max-height:360px;overflow:auto;padding:16px;border:1px solid var(--ds-border);border-radius:6px}.jc-calc h1{font-size:24px;font-weight:550;margin:0}.jc-calc h2{font-size:18px;font-weight:550}.jc-calc a{color:var(--ds-accent)}@media(max-width:850px){.jc-calc{padding:16px}.jc-calc .jc-layout{grid-template-columns:1fr;gap:18px}.jc-calc .jc-groups{flex-direction:row;overflow-x:auto}.jc-calc .jc-groups button{white-space:nowrap}.jc-calc .jc-fields{grid-template-columns:1fr}}`
const financeStyle = `.jc-calc .jc-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:20px;padding:22px 0;border-block:1px solid var(--ds-border);margin:20px 0}.jc-calc .jc-metrics strong{display:block;font-size:28px;font-weight:550;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;margin:7px 0}.jc-calc .jc-charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:26px}.jc-calc figure{margin:20px 0}.jc-calc .jc-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0}.jc-calc .jc-form{padding:20px;border:1px solid var(--ds-border);border-radius:8px;margin:20px 0}.jc-calc .jc-chart{width:100%;height:auto;max-height:270px;overflow:visible}.jc-calc progress{accent-color:var(--ds-accent);width:100%;height:10px}@media(max-width:1000px){.jc-calc .jc-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.jc-calc .jc-charts{grid-template-columns:1fr}}@media(max-width:520px){.jc-calc .jc-metrics{grid-template-columns:1fr}}`
const labels = {
  principal_plus_interest_yuan: '本息合计（元）', before_uplift_yuan: '上浮前费用（元）',
  pension_uncapped_monthly_yuan: '抚恤金月合计（限额前，元）', pension_maximum_monthly_yuan: '抚恤金月上限（元）',
  simplified_half_yuan: '简易程序减半（元）', total_yuan: '合计（元）', interest_yuan: '利息（元）', n_yuan: '补偿试算（元）', plus_one_yuan: '代通知金试算（元）', overtime_yuan: '加班费（元）', due_date: '试算日期', due: '届满日期', cap_total_yuan: '分段上限合计（元）', words: '人民币大写', days: '日数', inclusive_days: '含首尾日数', months: '补助月数', monthly_yuan: '每月金额（元）', annual_days: '全年年休假天数', entitlement_days: '折算应休天数', remaining_days: '未休天数', total_300_percent_yuan: '含正常工资300%（元）', extra_200_percent_yuan: '另付200%差额（元）', compensation_yuan: '残疾/死亡赔偿金（元）', compensation_years: '赔偿年数', wage_base_yuan: '本人工资基数（元）', monthly_allowance_trial_yuan: '月伤残津贴试算（元）', funeral_yuan: '丧葬补助（元）', lump_sum_yuan: '一次性工亡补助（元）', first_payment_yuan: '首期还款（元）', annual_rate_percent: '年利率（%）', local_medical_trial_yuan: '地方医疗补助试算（元）', local_employment_trial_yuan: '地方就业补助试算（元）', extra_one_times_yuan: '额外一倍（元）', full_two_times_yuan: '两倍合计（元）', dependent_living_expenses_yuan: '被扶养人生活费（元）', principal_yuan: '本金（元）', amount_yuan: '金额（元）', rate_percent: '年利率（%）', start_date: '起始日', end_date: '截止日', month: '期次', payment_yuan: '本期还款（元）', balance_yuan: '余额（元）', claim_yuan: '承担标的额（元）', share_yuan: '分摊费用（元）', name: '名称', label: '项目', expression: '计算式', tier: '时段', hours: '小时', multiplier_percent: '倍率（%）', segment_yuan: '区段金额（元）', loss_yuan: '损失（元）', compulsory_yuan: '交强险赔付（元）', excess_by_responsibility_yuan: '超额按责任比例（元）', taxable_segment_yuan: '本档税基（元）' }
const METHOD_TITLES = { 'interest.execution': '执行利息与清偿分配', 'interest.day_count': '分段计息与日数计算', 'lawyer.quote_scenarios': '律师费报价情景', 'court_fee.divorce': '离婚案件受理费', regular_rate_overtime: '正常时薪与加班差额', 'fee_scale.calculate': '费率表试算', 'tool.invoke': '已装计算工具', 'court_fee.court_fee': '财产案件受理费', 'court_fee.preservation': '保全申请费', 'court_fee.share': '受理费与保全费分摊', 'court_fee.execution': '执行申请费', 'court_fee.payment_order': '支付令申请费', 'court_fee.public_notice': '公示催告申请费', 'interest.segmented': '所给日期与利率分段计息', 'interest.simple': '具名利率单利', 'interest.reference': '按已核LPR/基准节点分段', 'loan.lpr_four_times': '合同日LPR四倍逐笔试算', 'personal_injury.compensation': '人身损害项目试算', 'traffic.allocate': '交强险与超额责任分层', 'civil.penalty': '违约金试算', 'interest.delay': '迟延履行加倍部分利息', 'lawyer.contingency_fee': '风险代理收费上限', 'lawyer.quote': '具名分段律师费报价', 'work_injury.disability': '工伤伤残补助与地方项目', 'work_injury.death': '工亡补助及供养亲属', 'work_injury.nursing': '生活护理费', 'work_injury.suspension': '停工留薪期工资', 'labor.severance': '经济补偿N/N+1/2N', 'labor.wage_arrears': '欠薪差额', 'labor.double_wage': '未签合同二倍工资差额', 'labor.non_compete': '竞业限制补偿参考', 'labor.overtime_parameters': '标准工时加班工资', 'labor.special_overtime': '具名特殊工时周期试算', 'labor.piece_rate': '计件额外报酬', annual_leave: '年休假折算与未休报酬', 'period.generic': '所选规则自然日/工作日期间', 'period.add_days': '纯日历加日', 'period.add_months': '纯日历加月', 'tax.annual': '居民综合所得年度税额', 'loan.repayment': '等额本息/等额本金', 'deposit.simple': '存款单利', 'sentence.term': '已核刑期与折抵日期', 'date.interval': '日期间隔', 'amount.reading': '金额普通读法', 'date.difference': '日历日期差', 'amount.words': '人民币金额大写' }
const methodTitle = (id) => METHOD_TITLES[id] || id
const kindName = { income: '收入', expense: '支出', advance: '垫付款' }
const sourceName = { manual: '手工登记', consultation: '法律咨询费', case: '案件代理费', advance: '垫付款', other: '其他来源' }
const localToday = () => new Date().toLocaleDateString('sv-SE')
const button = (text, action, disabled, props = {}) => h('button', { type: 'button', onClick: action, disabled, ...props }, text)
const centsOf = (value) => { if (!/^\d+(?:\.\d{1,2})?$/.test(String(value))) throw new Error('金额请填写非负数，最多两位小数'); const [w, f = ''] = String(value).split('.'); return (BigInt(w) * 100n + BigInt(f.padEnd(2, '0'))).toString() }
const moneyOf = (value) => { const a = BigInt(value || 0); return `${a / 100n}.${String(a % 100n).padStart(2, '0')}` }
const displayValue = (key, value) => { if (key === '费率' && /^\d+\/\d+$/.test(String(value))) { const [n, d] = value.split('/').map(BigInt); if (d) { const p = n * 10000n / d; return `${p / 100n}.${String(p % 100n).padStart(2, '0')}%` } } return String(value) }
const emptyForm = (fields) => Object.fromEntries(fields.filter((f) => f.type === 'boolean').map((f) => [f.key, false]))
const citationMissing = (ref) => ref.local_missing || (ref.local_reference?.id && ref.local_reference?.paragraphs?.length && ref.local_path ? null : !ref.local_document?.code || !ref.article_codes?.length ? '旧底稿尚无精确版本与条文定位，请重新试算；原底稿保持不变。' : null)

async function call(path, body) {
  const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(path.startsWith('/v1/') ? path : API + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  let data
  try { data = JSON.parse(res.body || '{}') } catch { throw new Error('返回内容无法读取，请重试') }
  if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : data.error?.message || data.message || '操作未完成，请重试')
  return data
}

function fieldValue(field, value) {
  if (field.type === 'boolean') return value === true
  if (field.key === 'repayments' && !value) return []
  if (value === undefined || value === '') return undefined
  if (field.type === 'integer') { if (!/^-?\d+$/.test(value)) throw new Error(`${field.label}请填写整数`); return Number(value) }
  if (field.type === 'json') {
    const parsed = JSON.parse(value)
    if (!Array.isArray(parsed)) return parsed
    return parsed.filter((r) => typeof r === 'string' ? r !== '' : Object.values(r).some((i) => i !== '' && i !== null && i !== undefined)).map((r) => field.key === 'bands' ? { ...r, up_to_yuan: r.up_to_yuan === undefined || r.up_to_yuan === '' ? null : r.up_to_yuan } : r)
  }
  return value
}

function StructuredField({ field, value, onChange, method }) {
  if (['interest.execution', 'interest.day_count'].includes(method)) return h(ExecutionInput, { field, value, onChange })
  if (['lawyer.quote_scenarios', 'court_fee.divorce', 'regular_rate_overtime'].includes(method)) return h(ScenarioField, { field, value, onChange })
  const parsed = value ? JSON.parse(value) : undefined
  if (['holidays', 'makeup'].includes(field.key)) {
    const dates = parsed?.length ? parsed : ['']
    return h('div', { className: 'jc-actions' }, dates.map((d, i) => h('div', { key: i, className: 'jc-actions' }, h('input', { type: 'date', 'aria-label': `${field.label}第${i + 1}日`, value: d, onChange: (e) => onChange(JSON.stringify(dates.map((v, j) => j === i ? e.target.value : v))) }), button('移除此日', () => onChange(JSON.stringify(dates.filter((_, j) => j !== i))), dates.length === 1))), button('增加日期', () => onChange(JSON.stringify([...dates, ''])), false))
  }
  if (field.key === 'rule') {
    const rule = parsed || { name: '调用方确认规则', cat: '期间', unit: 'day', from: 'next', skip: true, law: '', desc: '' }, upd = (k, n) => onChange(JSON.stringify({ ...rule, [k]: n }))
    return h('div', { className: 'jc-fields' }, h('label', null, '期间数量', h('input', { type: 'number', min: 1, 'aria-label': '期间数量', value: rule.n ?? '', placeholder: '15', onChange: (e) => upd('n', e.target.value === '' ? undefined : Number(e.target.value)) })), h('label', null, '日数口径', h('select', { 'aria-label': '日数口径', value: rule.unit, onChange: (e) => upd('unit', e.target.value) }, h('option', { value: 'day' }, '自然日'), h('option', { value: 'work_day' }, '工作日'))), h('label', null, '起算方式', h('select', { 'aria-label': '起算方式', value: rule.from, onChange: (e) => upd('from', e.target.value) }, h('option', { value: 'next' }, '起算日不计入，从次日计'), h('option', { value: 'same' }, '起算日作为第一日'))), h('label', null, '末日休假顺延', h('input', { type: 'checkbox', 'aria-label': '末日休假顺延', checked: rule.skip, onChange: (e) => upd('skip', e.target.checked), style: { alignSelf: 'flex-start', width: 18 } })), h('label', { className: 'jc-wide' }, '已核期间规则依据', h('input', { 'aria-label': '已核期间规则依据', value: rule.law, placeholder: '填写已核法条、裁定或约定', onChange: (e) => upd('law', e.target.value) })))
  }
  const defs = field.key === 'segments' ? [['from', '起始日', 'date'], ['to', '截止日（不含）', 'date'], ['annual_rate_percent', '年利率（%）'], ['rate_source', '利率依据']] : field.key === 'parties' ? [['name', '分摊方名称'], ['amount_yuan', '承担标的金额（元）']] : field.key === 'bands' ? [['up_to_yuan', '本档累计上限（元，最后一档空白表示不限）'], ['rate_percent', '费率（%）']] : method === 'work_injury.death' ? [['relation', '亲属关系', 'relation'], ['orphan_or_solitary', '已核属于孤寡/孤儿', 'boolean']] : [['age', '被扶养人年龄', 'integer'], ['providers', '依法承担扶养义务的人数', 'integer']]
  const rows = parsed?.length ? parsed : [{}], upd = (i, k, n) => onChange(JSON.stringify(rows.map((r, j) => j === i ? { ...r, [k]: n } : r)))
  return h('div', null, rows.map((row, i) => h('div', { key: i, className: 'jc-fields', style: { marginBottom: 12 } }, defs.map(([k, l, t]) => h('label', { key: k }, `${i + 1} · ${l}`, t === 'relation' ? h('select', { 'aria-label': `${field.label}第${i + 1}项${l}`, value: row[k] || '', onChange: (e) => upd(i, k, e.target.value) }, h('option', { value: '' }, '请选择'), h('option', { value: 'spouse' }, '配偶'), h('option', { value: 'other' }, '其他供养亲属')) : h('input', { 'aria-label': `${field.label}第${i + 1}项${l}`, type: t === 'date' ? 'date' : t === 'boolean' ? 'checkbox' : t === 'integer' ? 'number' : 'text', ...(t === 'boolean' ? { checked: row[k] === true } : { value: row[k] ?? '', placeholder: field.example?.[i]?.[k] ?? field.example?.[0]?.[k] ?? '' }), onChange: (e) => upd(i, k, t === 'boolean' ? e.target.checked : t === 'integer' ? (e.target.value === '' ? undefined : Number(e.target.value)) : k === 'up_to_yuan' && e.target.value === '' ? null : e.target.value) }))), button('移除本项', () => onChange(JSON.stringify(rows.filter((_, j) => j !== i))), rows.length === 1))), h('div', { className: 'jc-actions' }, button('增加一项', () => onChange(JSON.stringify([...rows, {}])), false), button('清空此项输入', () => onChange(''), !parsed?.length)))
}

function CalcResultView({ record, busy, exportRecord, showLaw, copyText }) {
  const value = record.result, scalars = Object.entries(value).filter(([k, v]) => record.method !== 'date.interval' && labels[k] && !(k === 'due' && value.due_date === v) && ['string', 'number'].includes(typeof v))
  const rows = value.breakdown || []
  return h('section', { className: 'jc-result', 'aria-label': '试算结果' },
    h('div', { className: 'jc-actions', style: { justifyContent: 'space-between' } }, h('h2', null, '试算结果'), button('导出 XLSX 底稿', () => exportRecord(record.history_id), busy), button('导出 DOCX 底稿', () => exportRecord(record.history_id, 'docx'), busy)),
    record.method === 'interest.execution' && h(ExecutionSteps, { result: value }),
    value.directory && h('p', null, '目录选择（仅供核对） ', value.directory.cause_path?.map(c => c.name + ' · ' + c.id).join(' / '), ' ', value.directory.court?.name, ' ', value.directory.court?.id),
    value.toolId && h('div', null, h('p', null, value.toolId + ' · 版本 ' + value.version + ' · 调用 ' + value.callId + ' · 精度 ' + value.precision + ' · 舍入 ' + value.rounding), h('pre', null, JSON.stringify(value.result, null, 2))),
    value.scale && h('p', null, value.scale.jurisdiction + ' · ' + value.scale.as_of + ' 至 ' + (value.scale.expires_on || '无到期日')),
    value.steps && h('details', null, h('summary', null, '固定报价分档'), value.steps.map((s, i) => h('p', { key: i }, s.segment_yuan + ' 元 · ' + s.expression + ' · ' + s.amount_yuan + ' 元'))),
    h('div', { className: 'jc-values' }, scalars.map(([k, v]) => h('div', { key: k }, h('span', { className: 'jc-muted' }, k === 'total_yuan' && value.currency ? '合计（' + value.currency + '）' : labels[k]), h('b', null, String(v))))),
    record.method === 'work_injury.death' && Array.isArray(value.dependents) && value.dependents.length > 0 &&
      h('section', { 'aria-label': '供养亲属抚恤金' },
        h('h3', null, '供养亲属抚恤金（限额前）'),
        h('ol', null, value.dependents.map((person, index) => h('li', { key: index },
          person.relation === 'spouse' ? '配偶' : '其他供养亲属', ' · ', person.percent, '% · ', person.monthly_yuan, ' 元/月'))),
        value.pension_allocation_required && h('p', { className: 'jc-alert', role: 'alert' },
          '抚恤金月合计超过上限，须依法分配。以上分项为限额前试算金额。')),
    record.method === 'date.interval' && h('div', null, h('p', null, ({ forward: '正向', backward: '反向', same: '同日' })[value.direction] + ' · 相隔 ' + Math.abs(value.days) + ' 天，含 ' + value.weeks + ' 个整周'), h('p', null, '按较早日期起算，满 ' + value.years + ' 年 ' + value.remainingMonths + ' 个月（共 ' + value.months + ' 个整月，约 ' + Number(value.yearsApprox.toFixed(3)) + ' 年）'), h('p', { className: 'jc-muted' }, '天数不是法律期限，期限计算按法定规则另算。')),
    value.reading && h('div', { className: 'jc-actions' }, h('b', null, '普通读法 · ' + value.reading), copyText('普通读法', value.reading)),
    value.words && copyText('财务大写', value.words),
    value.reading && h('p', { className: 'jc-muted' }, '普通读法不是财务大写，票据请用人民币金额大写。'),
    value.refusal && h('p', { className: 'jc-alert' }, value.refusal.text),
    value.basis && typeof value.basis === 'string' && h('p', { className: 'jc-muted' }, value.basis),
    rows.length > 0 && h('div', { style: { overflowX: 'auto', marginTop: 16 } }, h('table', null, h('thead', null, h('tr', null, h('th', null, '步骤'), h('th', null, '计算明细'))), h('tbody', null, rows.map((r, i) => h('tr', { key: i }, h('td', null, i + 1), h('td', null, Object.entries(r).filter(([, v]) => ['string', 'number'].includes(typeof v)).map(([k, v]) => `${labels[k] || k}：${displayValue(k, v)}`).join('；'))))))),
    value.trace && h('ol', null, value.trace.map((line, i) => h('li', { key: i }, line))),
    h('h2', null, '依据与口径'),
    (value.law_references || []).map((ref) => h('div', { key: ref.title, style: { marginBottom: 10 } }, button(`${ref.local_missing ? '本机缺文' : citationMissing(ref) ? '旧引用待定位' : ref.local_reference ? '本机政策原文' : '本机法条'} · ${ref.title}`, () => showLaw(ref), busy || Boolean(citationMissing(ref))), h('span', { className: 'jc-muted', style: { marginLeft: 10 } }, ref.articles), ref.url && h('a', { href: ref.url, target: '_blank', rel: 'noreferrer', style: { marginLeft: 10 } }, '官方原文'), ref.local_reference && h('p', { className: 'jc-muted' }, '政策参考资料，未入 LCCC；仅作原文查阅，不作效力或个案适用认证。'), ref.local_document && h('p', { className: 'jc-muted' }, `镜像版本：公布 ${ref.local_document.promulgated_on || '未载'}；施行 ${ref.local_document.effective_on || '未载'}。适用版本请另核。`), citationMissing(ref) && h('p', { className: 'jc-muted' }, citationMissing(ref)))),
    !value.law_references?.length && h('p', { className: 'jc-muted' }, value.basis?.name || value.ref?.source?.name || '按所给参数进行算术；规则适用与事实由律师确认。',
      value.basis?.articles && ' · ' + value.basis.articles,
      value.basis?.url?.startsWith('https://') && h('a', { href: value.basis.url, target: '_blank', rel: 'noreferrer', style: { marginLeft: 10 } }, '官方原文')),
    value.rate_reference && h('p', { className: 'jc-muted' }, `合同日参考：${value.rate_reference.published_on} 一年期LPR ${value.rate_reference.rate_percent}%；四倍年率${value.annual_rate_percent}%。此项不自动认定司法保护上限适用。`),
    value.conflict_disclosure && h('p', { className: 'jc-muted' }, value.conflict_disclosure), (value.notes || []).map((n, i) => h('p', { key: i, className: 'jc-muted' }, n)),
    h('p', { className: 'jc-muted' }, '金额按结果所示位置四舍五入到分；事实、属地标准和法律适用请复核。'))
}

function CalculatorPage({ activeThreadId } = {}) {
  const extensions = [{ id: 'fee_scale.calculate', name: '费率表' }, { id: 'tool.invoke', name: '已装计算工具' }]
  const [catalog, setCatalog] = useState(null), [group, setGroup] = useState('court_fee'), [method, setMethod] = useState('court_fee.court_fee')
  const [values, setValues] = useState({}), [cases, setCases] = useState([]), [caseId, setCaseId] = useState('')
  const [result, setResult] = useState(null), [history, setHistory] = useState([]), [tab, setTab] = useState('calculate')
  const [rates, setRates] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [law, setLaw] = useState(null)
  const [busy, setBusy] = useState(false), [clearing, setClearing] = useState(false), [loans, setLoans] = useState([{}]), [batch, setBatch] = useState([])
  const stopped = useRef(false), historyRequest = useRef(0), fields = catalog?.methods.find((r) => r.id === method)?.fields || []
  const refreshHistory = async () => { const req = ++historyRequest.current; const d = await call(`history${caseId ? `?case_id=${encodeURIComponent(caseId)}` : ''}`); if (req === historyRequest.current) setHistory(d.records) }
  useEffect(() => {
    let live = true
    call('catalog').then((c) => { if (live) { setCatalog({ ...c, groups: [...c.groups, ...extensions.map(t => ({ ...t, methods: [t.id] }))], methods: [...c.methods, ...extensions.map(t => ({ ...t, fields: [] }))] }); setRates((p) => p || c.rates) } }).catch((e) => live && setError(e.message))
    call('rates?refresh=auto').then((r) => live && setRates(r)).catch((e) => live && setNotice(`报价更新未完成：${e.message}。仍可使用已核参数试算。`))
    call('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases').then((d) => live && setCases(d.cases)).catch((e) => live && setNotice(`案件列表暂不可读：${e.message}。可先不关联案件试算。`))
    return () => { live = false; stopped.current = true }
  }, [])
  useEffect(() => { refreshHistory().catch((e) => setError(e.message)) }, [caseId])
  const run = async (action) => { setBusy(true); setError(''); setNotice(''); try { await action() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  // A saved worksheet belongs to one input revision. A later edit or a
  // rejected call must never leave the previous export next to new values.
  const revision = useRef(0)
  const invalidate = () => {
    revision.current++
    setResult(null); setLaw(null); setBatch([]); setNotice('')
  }
  const editValues = next => { invalidate(); setValues(next) }
  const editLoans = next => { invalidate(); setLoans(next) }
  const choose = (id) => { const entry = catalog.methods.find((r) => r.id === id); setMethod(id); setValues(emptyForm(entry.fields)); setResult(null); setLaw(null); setBatch([]); setError(''); setNotice(''); setLoans([{}]) }
  const exportRecord = (id, type = 'xlsx') => run(async () => { const file = await call(`export?id=${encodeURIComponent(id)}&format=base64&type=${type}`); const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))], { type: file.mime })); const a = document.createElement('a'); a.href = url; a.download = file.filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30_000); setNotice('底稿已导出') })
  const submit = async params => {
    invalidate()
    const submitted = revision.current
    if (method.startsWith('court_fee.') || method === 'fee_scale.calculate') { if (values.cause_id) params.cause_id = values.cause_id; if (values.court_id) params.court_id = values.court_id }
    const value = await call('calculate', { method, params, ...(caseId ? { case_id: caseId } : {}) })
    if (submitted === revision.current) setResult({ ...value, method, params })
    await refreshHistory()
    if (submitted === revision.current) setNotice('试算已保存到本机')
  }
  const calculate = () => run(() => submit(Object.fromEntries(fields.map((f) => [f.key, fieldValue(f, values[f.key])]).filter(([, v]) => v !== undefined))))
  const calculateBatch = () => run(async () => {
    invalidate()
    const submitted = revision.current
    stopped.current = false; const out = []
    for (const [index, input] of loans.entries()) {
      if (stopped.current) break
      const params = { principal_yuan: input.principal_yuan, contract_date: input.contract_date, days: Number(input.days) }
      try { out.push({ ...(await call('calculate', { method: 'loan.lpr_four_times', params, ...(caseId ? { case_id: caseId } : {}) })), params, index }) } catch (e) { out.push({ params, index, error: e.message }) }
      if (submitted !== revision.current) break
      setBatch([...out])
    }
    await refreshHistory(); if (submitted === revision.current) setNotice(stopped.current ? `已停止后续试算，完成的${out.length}笔保留本机底稿` : `已逐笔处理${out.length}笔`)
  })
  const showLaw = (ref) => run(async () => { const submitted = revision.current; setLaw(null); if (citationMissing(ref)) throw Error(citationMissing(ref)); const text = await call(ref.local_path); if (submitted !== revision.current) return; if (text.capped || text.missing?.length || !text.articles?.length) throw Error(`本机缺少《${ref.title}》所引完整条文，请核对法源镜像及适用版本。`); setLaw({ title: text.BT || ref.title, articles: text.articles, policy: text.kind === 'policy_reference', source: text.source, documentNo: text.documentNo, note: text.note }); setNotice(text.kind === 'policy_reference' ? '已读取本机政策参考原文；未入 LCCC，不代表效力或个案适用已核' : '已读取所引本机条文；镜像版本不代表个案适用已核') })
  const choices = { ...(['interest.execution', 'interest.day_count'].includes(method) ? { year_days: [['360', '360'], ['365', '365'], ['actual', '实际年日数']], delay_basis: [['fees_first', '先费息本'], ['principal_first', '先本息费']], date_inclusion: [['both', '含首尾'], ['neither', '均不含'], ['start', '仅含首日']] } : {}), difficulty: [['simple', '简单'], ['normal', '一般'], ['hard', '困难']], paid_posture: [['paid', '已付'], ['unpaid', '未付']] }
  const renderField = (field) => choices[field.key] ? h('label', { key: field.key }, field.label, h('select', { 'aria-label': field.label, value: values[field.key] || '', onChange: e => editValues({ ...values, [field.key]: e.target.value }) }, h('option', { value: '' }, '请选择'), choices[field.key].map(([id, l]) => h('option', { key: id, value: id }, l)))) : field.type === 'json' ? h('fieldset', { key: field.key, className: 'jc-wide', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14 } }, h('legend', null, field.label), h(StructuredField, { field, method, value: values[field.key], onChange: (v) => editValues({ ...values, [field.key]: v }) })) : h('label', { key: field.key }, field.label, field.type === 'boolean' ? h('input', { type: 'checkbox', checked: values[field.key] === true, onChange: (e) => editValues({ ...values, [field.key]: e.target.checked }), 'aria-label': field.label, style: { alignSelf: 'flex-start', width: 18 } }) : h('input', { type: field.type === 'date' ? 'date' : 'text', value: values[field.key] ?? '', placeholder: typeof field.example === 'object' ? JSON.stringify(field.example) : String(field.example), 'aria-label': field.label, disabled: busy, onChange: (e) => { editValues({ ...values, [field.key]: e.target.value }); if (group === 'date') { setResult(null); setNotice(''); setError('') } } }))
  const copyText = (label, text) => button('复制', () => run(async () => { try { await navigator.clipboard.writeText(text); setNotice(label + '已复制') } catch { setNotice(label + '未复制，请手动选择文本复制') } }), busy, { 'aria-label': '复制' + label })
  const latest = rates?.latest
  return h('div', { className: 'jc-calc', 'data-calc-workbench': true }, h('style', null, style),
    h('header', null, h('div', { className: 'jc-actions', style: { justifyContent: 'space-between' } }, h('h1', null, '法律计算器'), h('div', { className: 'jc-actions' }, button('计算', () => setTab('calculate'), false, { 'aria-pressed': tab === 'calculate' }), button('本机历史', () => { setTab('history'); refreshHistory().catch((e) => setError(e.message)) }, false, { 'aria-pressed': tab === 'history' }))), h('p', { className: 'jc-muted', style: { margin: '8px 0' } }, '依据已确认的事实与规则试算，金额、步骤与来源一起保存在本机。'),
      h('div', { className: 'jc-rate', 'aria-label': 'LPR最新报价' }, h('strong', null, '贷款市场报价利率'), h('span', null, latest ? `一年期 ${latest.rates_percent['1y']}%` : '正在读取报价'), h('span', null, latest ? `五年以上 ${latest.rates_percent.over_5y}%` : ''), h('span', { className: 'jc-muted' }, latest ? `公布于 ${latest.published_on}` : ''), button('更新报价', () => run(async () => { await call('rates-refresh', {}); setRates(await call('rates')); setNotice('报价已更新') }), busy)),
      rates?.refresh_error && h('p', { className: 'jc-muted' }, `自动更新未完成，仍显示已有报价：${rates.refresh_error}`)),
    h('div', { style: { maxWidth: 450, marginTop: 16 } }, h('label', null, '关联案件', h('select', { value: caseId, disabled: busy, onChange: (e) => { historyRequest.current++; setHistory([]); setCaseId(e.target.value); invalidate() }, 'aria-label': '关联案件' }, h('option', { value: '' }, '不关联案件（历史显示全部）'), cases.map((r) => h('option', { key: r.id, value: r.id }, r.title))))),
    error && h('div', { role: 'alert', className: 'jc-alert' }, error), notice && h('p', { role: 'status', className: 'jc-muted' }, notice),
    !catalog && !error && h('p', { className: 'jc-muted' }, '正在准备计算器…'),
    catalog && tab === 'calculate' && h('div', { className: 'jc-layout' }, h('nav', { className: 'jc-groups', 'aria-label': '计算器分类' }, catalog.groups.map((item) => button(item.name, () => { setGroup(item.id); choose(item.methods[0]) }, busy, { key: item.id, 'aria-pressed': group === item.id }))),
      h('main', null, h('label', { style: { marginBottom: 18 } }, '计算项目', h('select', { value: method, 'aria-label': '计算项目', disabled: busy, onChange: (e) => choose(e.target.value) }, catalog.groups.find((i) => i.id === group)?.methods.map((id) => h('option', { key: id, value: id }, methodTitle(id))))),
        (method.startsWith('court_fee.') || method === 'fee_scale.calculate') && h(DirectoryFields, { catalog, values, setValues: editValues }),
        method === 'fee_scale.calculate' ? h(FeeTable, { call, run, busy, invalidate, submit: p => run(() => submit(p)) })
          : method === 'tool.invoke' ? h(InstalledTools, { key: JSON.stringify([activeThreadId, caseId]), call, run, busy, invalidate, submit, activeThreadId })
            : method === 'loan.lpr_four_times' ? h('section', null, h('p', { className: 'jc-muted' }, '各笔按合同成立日的一年期 LPR 分别试算四倍年率；法律适用另行确认。'), loans.map((loan, i) => h('div', { key: i, className: 'jc-fields', style: { marginBottom: 18 } }, [['principal_yuan', '本金（元）', '100000.00'], ['contract_date', '合同成立日', '2025-05-20'], ['days', '试算日数', '365']].map(([k, l, ex]) => h('label', { key: k }, `${i + 1} · ${l}`, h('input', { 'aria-label': `第${i + 1}笔${l}`, type: k === 'contract_date' ? 'date' : 'text', value: loan[k] || '', placeholder: ex, onChange: (e) => editLoans(loans.map((r, j) => j === i ? { ...r, [k]: e.target.value } : r)) }))), button('删除本笔', () => editLoans(loans.filter((_, j) => j !== i)), busy || loans.length === 1))), h('div', { className: 'jc-actions' }, button('增加一笔', () => editLoans([...loans, {}]), busy), button('逐笔试算并保存', calculateBatch, busy, { className: 'jc-primary' }), busy && button('停止后续试算', () => { stopped.current = true }, false)), batch.map((r) => h('section', { key: r.index }, h('h2', null, `第${r.index + 1}笔`), r.error ? h('p', { role: 'alert', className: 'jc-alert' }, r.error) : h(CalcResultView, { record: r, busy, exportRecord, showLaw, copyText }))))
              : h('form', { onSubmit: (e) => { e.preventDefault(); calculate() } }, h('div', { className: 'jc-fields' }, fields.map(renderField)), h('div', { className: 'jc-actions', style: { marginTop: 20 } }, h('button', { type: 'submit', className: 'jc-primary', disabled: busy }, busy ? '正在试算…' : '试算并保存'), button('取消编辑', () => { editValues(emptyForm(fields)); setError(''); setNotice('输入已取消，未生成新底稿') }, busy))),
        result && h(CalcResultView, { record: result, busy, exportRecord, showLaw, copyText }),
        law && h('section', { className: 'jc-law', 'aria-label': law.policy ? '本机政策原文' : '本机法条原文' }, h('div', { className: 'jc-actions', style: { justifyContent: 'space-between' } }, h('h2', null, law.title), button('收起条文', () => setLaw(null), false)), law.policy && h('div', { className: 'jc-muted' }, h('p', null, law.note), h('p', null, `${law.documentNo} · 落款 ${law.source.issuedOn}；官方转载 ${law.source.publishedOn}。`), h('p', null, '来源：' + law.source.publisher), h('a', { href: law.source.url, target: '_blank', rel: 'noreferrer' }, '已存正文的官方转载页面')), law.articles.map((a) => h('p', { key: a.contentCode }, a.text))))),
    tab === 'history' && h('section', { style: { marginTop: 24 } }, h('div', { className: 'jc-actions', style: { justifyContent: 'space-between' } }, h('h2', null, caseId ? '本案计算底稿' : '全部本机计算底稿'), button('清空本机历史', () => setClearing(true), busy || !history.length)), clearing && h('div', { role: 'dialog', 'aria-label': '确认清空历史', className: 'jc-actions' }, h('span', null, caseId ? '清空本案计算底稿？其他案件保留。' : '清空全部本机计算底稿？费用台账和利率资料保留。'), button('确认清空', () => run(async () => { await call('history-clear', { confirm: true, ...(caseId ? { case_id: caseId } : {}) }); setClearing(false); setResult(null); await refreshHistory(); setNotice('计算历史已清空') }), busy), button('取消', () => setClearing(false), busy)),
      !history.length ? h('p', { className: 'jc-muted' }, '还没有保存的计算底稿。选好项目试算后会显示在这里。') : h('div', { style: { overflowX: 'auto' } }, h('table', null, h('thead', null, h('tr', null, ['保存时间', '计算项目', '操作'].map((n) => h('th', { key: n }, n)))), h('tbody', null, history.map((row) => h('tr', { key: row.id }, h('td', null, new Date(row.created_at).toLocaleString()), h('td', null, methodTitle(row.method)), h('td', null, h('div', { className: 'jc-actions' }, button('查看底稿', () => { setTab('calculate'); setGroup(catalog.groups.find((i) => i.methods.includes(row.method))?.id || 'court_fee'); setMethod(row.method); setValues(Object.fromEntries(Object.entries(row.params).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? v : String(v)]))); setResult({ result: row.result, history_id: row.id, method: row.method, params: row.params }); setLaw(null) }, busy), button('导出 XLSX', () => exportRecord(row.id), busy))))))))))
}

function MetricCards({ rows }) { return h('div', { className: 'jc-metrics' }, rows.map(([l, v, n]) => h('div', { key: l }, h('span', null, l), h('strong', null, v), n && h('small', { className: 'jc-muted' }, n)))) }
function LineChart({ title, rows, series, unit = '元' }) {
  const num = (r, k) => unit === '元' ? BigInt(centsOf(r[k] || '0')) : BigInt(r[k] || 0)
  const max = rows.reduce((v, r) => series.reduce((c, it) => { const n = num(r, it.key); return n > c ? n : c }, v), 0n)
  const x = (i) => rows.length === 1 ? 430 : 85 + i * 690 / Math.max(1, rows.length - 1), y = (v) => 190 - Number(v * 1000n / (max || 1n)) * 0.16
  const ticks = max < 4n ? Array.from({ length: Number(max) + 1 }, (_, i) => BigInt(i)) : [0n, max / 4n, max / 2n, max * 3n / 4n, max]
  return h('figure', null, h('h2', null, title), h('p', { className: 'jc-muted' }, `单位：${unit}；${series.map((it) => it.name).join(' / ')}`), !rows.length || max === 0n ? h('p', { className: 'jc-muted' }, '本时段暂无可绘制记录，登记到账或办理日期后会显示。') : h('svg', { className: 'jc-chart', viewBox: '0 0 800 230', role: 'img', 'aria-label': title },
    ticks.map((v, i) => h('g', { key: i }, h('line', { x1: 85, x2: 775, y1: y(v), y2: y(v), stroke: 'var(--ds-border)' }), h('text', { x: 75, y: y(v) + 4, textAnchor: 'end', fill: 'var(--ds-text-muted)', fontSize: 12 }, unit === '元' ? moneyOf(v) : String(v)))),
    rows.map((r, i) => h('text', { key: i, x: x(i), y: 215, textAnchor: 'middle', fill: 'var(--ds-text-muted)', fontSize: 12 }, r.month ? r.month.slice(5) + '月' : r.year)),
    series.map((it, i) => h('g', { key: it.key }, h('polyline', { points: rows.map((r, n) => `${x(n)},${y(num(r, it.key))}`).join(' '), fill: 'none', stroke: i ? 'var(--ds-text-muted)' : 'var(--ds-accent)', strokeWidth: 2.5, strokeDasharray: i ? '7 4' : undefined }), rows.map((r, n) => h('circle', { key: n, cx: x(n), cy: y(num(r, it.key)), r: 3.5, fill: i ? 'var(--ds-text-muted)' : 'var(--ds-accent)', tabIndex: 0, 'aria-label': `${r.month || r.year} ${it.name} ${r[it.key]}${unit}` }, h('title', null, `${r.month || r.year} ${it.name} ${r[it.key]}${unit}`)))))))
}
function BarList({ title, rows }) { const max = Math.max(1, ...rows.map((r) => r.count)); return h('section', null, h('h2', null, title), rows.length ? rows.map((r) => h('div', { key: r.label, style: { marginBottom: 14 } }, h('div', { className: 'jc-actions', style: { justifyContent: 'space-between' } }, h('span', null, r.label), h('span', null, `${r.count}件`)), h('progress', { value: r.count, max, 'aria-label': `${r.label} ${r.count}件` }))) : h('p', { className: 'jc-muted' }, '该范围内尚无记录。')) }

function CounterpartyGraphPanel({ call: apiCall, caseId }) {
  const [filters, setFilters] = useState({ counterparty: '', direction: '', currency: '' })
  const [data, setData] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [selected, setSelected] = useState(null), [busy, setBusy] = useState(false)
  const query = () => new URLSearchParams(Object.entries({ ...(caseId ? { case_id: caseId } : {}), ...filters }).filter(([, v]) => v !== '' && v !== undefined && v !== null)).toString()
  const load = async () => { setBusy(true); setError(''); try { setData(await apiCall('ledger/graph' + (query() ? '?' + query() : ''))); setSelected(null) } catch (e) { setError(e.message) } finally { setBusy(false) } }
  useEffect(() => { load() }, [caseId])
  const deliver = async () => { setBusy(true); setError(''); try { const r = await apiCall('ledger/deliver', { filters, caseId: caseId || '', title: '流水台账对手方图谱' }); setNotice('已登记交付：' + (r.delivery?.id || '') + ' · 类型 ' + (r.delivery?.type || 'ledger-graph') + ' · 文档 ' + (r.delivery?.documentId || '—')) } catch (e) { setError(e.message) } finally { setBusy(false) } }
  return h('section', { 'data-counterparty-graph': true, 'aria-label': '对手方图谱', style: { marginBottom: 14, border: '1px solid var(--ds-border)', borderRadius: 6, padding: 12 } },
    h('h2', null, '对手方图谱'), h('p', { className: 'jc-muted' }, '按当前案件全部流水聚合（不把单页当全量）；未知方向单列不并入支出；点击边查看原始材料 sheet/行。'),
    h('div', { className: 'jc-actions', style: { flexWrap: 'wrap' } },
      h('label', null, '对手方', h('input', { 'aria-label': '图谱对手方筛选', value: filters.counterparty, onChange: (e) => setFilters({ ...filters, counterparty: e.target.value }) })),
      h('label', null, '方向', h('select', { 'aria-label': '图谱方向筛选', value: filters.direction, onChange: (e) => setFilters({ ...filters, direction: e.target.value }) }, h('option', { value: '' }, '全部'), h('option', { value: 'inflow' }, '收入'), h('option', { value: 'outflow' }, '支出'), h('option', { value: 'unknown' }, '待核'))),
      h('label', null, '币种', h('input', { 'aria-label': '图谱币种筛选', value: filters.currency, onChange: (e) => setFilters({ ...filters, currency: e.target.value.toUpperCase() }) })),
      h('button', { type: 'button', disabled: busy, onClick: load }, '查询图谱'), h('button', { type: 'button', disabled: busy || !data, onClick: deliver }, '导出交付登记')),
    error && h('p', { role: 'alert', className: 'jc-alert' }, error), notice && h('p', { role: 'status', className: 'jc-muted' }, notice),
    data && h('div', null,
      h('p', { className: 'jc-muted' }, '交易 ' + data.transaction_count + ' 笔 · 节点 ' + data.nodes.length + ' · 边 ' + data.edges.length + (data.boundary ? ' · ' + data.boundary : '')),
      h('table', { 'aria-label': '对手方图谱边' }, h('thead', null, h('tr', null, ['方向', '对手方 / 账户', '币种', '笔数', '金额（元）', '来源（sheet/行）'].map((l) => h('th', { key: l }, l)))), h('tbody', null, data.edges.map((e) => h('tr', { key: e.id, 'data-graph-edge-id': e.id, onClick: () => setSelected(e), style: { cursor: 'pointer' } }, h('td', null, e.unknown_direction ? '待核（未定方向）' : e.direction === 'inflow' ? '收入' : '支出'), h('td', null, e.counterparty + ' / ' + e.account), h('td', null, e.currency), h('td', null, e.count), h('td', null, e.amount_yuan), h('td', null, e.transactions.slice(0, 3).map((tx) => (tx.sheet || '') + ' 第' + tx.row + '行').join('、') + (e.truncated_transactions ? ' …' : '')))))),
      selected && h('div', { 'data-graph-edge-transactions': selected.id, style: { marginTop: 10 } }, h('h3', null, '边交易明细（点击回流水平细）'), h('table', null, h('tbody', null, selected.transactions.map((tx) => h('tr', { key: tx.id, 'data-graph-tx-ref': (tx.sheet || '') + ':' + (tx.row ?? '') }, h('td', null, (tx.sheet || '') + ' 第' + tx.row + '行'), h('td', null, tx.occurredOn), h('td', null, tx.amountYuan + ' ' + tx.currency), h('td', null, tx.counterparty)))))),
      data.summary && h('p', { className: 'jc-muted' }, Object.entries(data.summary.by_currency || {}).map(([cur, it]) => cur + ' 收入 ' + it.inflow_yuan + ' / 支出 ' + it.outflow_yuan + ' / 待核 ' + it.unknown_yuan + ' / 净额 ' + it.net_yuan).join('；'))))
}

function RevenuePage({ navigationTarget, onNavigateApplication } = {}) {
  const [rows, setRows] = useState([]), [summary, setSummary] = useState(null), [cases, setCases] = useState([]), [caseId, setCaseId] = useState('')
  const [tab, setTab] = useState('revenue'), [form, setForm] = useState(null), [receipt, setReceipt] = useState(null), [remove, setRemove] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const request = useRef(0), [locatedFeeId, setLocatedFeeId] = useState('')
  const load = async () => { const seq = ++request.current, q = caseId ? `?case_id=${encodeURIComponent(caseId)}` : ''; const [fees, rev] = await Promise.all([call('fees' + q), call('revenue' + q)]); if (seq === request.current) { setRows(fees.records); setSummary(rev) } }
  useEffect(() => { load().catch((e) => setError(e.message)); call('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases').then((v) => setCases(v.cases)).catch((e) => setError(e.message)) }, [caseId])
  useEffect(() => {
    if (!navigationTarget?.sourceId && navigationTarget?.caseId) { setCaseId(navigationTarget.caseId); return }
    if (!navigationTarget?.sourceId) return
    let active = true
    call('fees').then(async (v) => {
      const row = v.records.find((i) => i.id === navigationTarget.sourceId)
      if (!active) return
      if (!row) { setError('定位费用不存在或已删除，请在来源业务复核。'); return }
      setForm(null); setReceipt(null); setRemove(null); setError(''); setTab('ledger'); setLocatedFeeId(row.id)
      if ((row.case_id || '') !== caseId) { request.current++; setRows([]); setSummary(null); setCaseId(row.case_id || '') } else await load()
      if (active) setNotice('已定位费用：' + row.name)
    }).catch((e) => active && setError(e.message))
    return () => { active = false }
  }, [navigationTarget])
  const run = async (fn) => { setBusy(true); setError(''); try { await fn(); await load() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const change = (k, v) => setForm({ ...form, [k]: v })
  const fresh = () => ({ name: '', amount: '', kind: 'income', status: 'pending', occurred_on: localToday(), received_on: '', paid_on: '', due_on: '', case_id: caseId, source_type: 'manual', source_id: '', notes: '' })
  const save = () => run(async () => { await call('fees/save', { ...form, amount_cents: centsOf(form.amount), ...(form.id ? { expected_revision: form.revision } : {}) }); setForm(null); setNotice('费用已保存，统计已更新') })
  const toggle = (r) => r.status === 'pending' ? setReceipt({ row: r, date: localToday() }) : run(async () => { await call('fees/state', { id: r.id, expected_revision: r.revision, status: 'pending' }); setNotice('已改为待收付，到账趋势已重新计算') })
  const caseName = (id) => cases.find((r) => r.id === id)?.title || (id ? '关联案件暂不可读' : '未关联案件')
  const input = (k, l, t = 'text') => h('label', { key: k }, l, h('input', { type: t, disabled: k === 'source_id' && !!form.source_key, value: form[k] || '', 'aria-label': l, onChange: (e) => change(k, e.target.value) }))
  return h('div', { className: 'jc-calc', 'data-revenue-workbench': true }, h('style', null, style + financeStyle), h('header', null, h('div', { className: 'jc-actions', style: { justifyContent: 'space-between' } }, h('h1', null, '营收分析'), button('登记费用', () => { setForm(fresh()); setError(''); setNotice('') }, busy, { className: 'jc-primary' })), h('p', { className: 'jc-muted' }, '实收按实际到账日；已发生未收回的收入与垫付款分别跟踪。')),
    h('label', { style: { maxWidth: 430, marginTop: 16 } }, '营收案件范围', h('select', { 'aria-label': '营收案件范围', value: caseId, disabled: busy, onChange: (e) => { request.current++; setRows([]); setSummary(null); setCaseId(e.target.value); setForm(null); setReceipt(null); setRemove(null); setNotice(''); setError('') } }, h('option', { value: '' }, '全部案件及未关联费用'), cases.map((r) => h('option', { key: r.id, value: r.id }, r.title)))),
    error && h('p', { role: 'alert', className: 'jc-alert' }, error), notice && h('p', { role: 'status', className: 'jc-muted' }, notice),
    caseId && h(CaseFinance, { key: caseId, caseId, call, today: localToday(), refresh: load, navigate: onNavigateApplication }),
    summary && h(MetricCards, { rows: [['本月已收（元）', summary.cards.month_received_yuan, '律师费等收入，按到账日，不含垫付收回'], ['待收（元）', summary.cards.pending_yuan, `律师费等 ${summary.cards.fee_pending_yuan}；垫付款 ${summary.cards.advance_pending_yuan}`], ['已付（元）', summary.cards.paid_yuan, '累计实际支出与垫付，按付款日'], ['本年已收（元）', summary.cards.year_received_yuan, '律师费等收入，按到账日，不含垫付收回']] }),
    h('div', { className: 'jc-tabs', role: 'tablist', 'aria-label': '营收页面' }, [['revenue', '实收趋势'], ['ledger', '费用台账']].map(([k, l]) => button(l, () => setTab(k), busy, { key: k, role: 'tab', 'aria-selected': k === tab }))),
    form && h('form', { className: 'jc-form', onSubmit: (e) => { e.preventDefault(); save() }, 'aria-label': '费用登记表' }, h('h2', null, form.id ? '编辑费用' : '登记费用'), h('div', { className: 'jc-fields' }, input('name', '费用名目'), input('amount', '费用金额（元）'), h('label', null, '费用类别', h('select', { value: form.kind, disabled: !!form.source_key, 'aria-label': '费用类别', onChange: (e) => setForm({ ...form, kind: e.target.value, status: 'pending', received_on: '', paid_on: e.target.value === 'advance' ? localToday() : '' }) }, Object.entries(kindName).map(([k, l]) => h('option', { key: k, value: k }, l)))), h('label', null, '收付状态', h('select', { value: form.status, 'aria-label': '收付状态', onChange: (e) => setForm({ ...form, status: e.target.value, received_on: e.target.value === 'received' ? localToday() : '', paid_on: e.target.value === 'paid' ? localToday() : form.kind === 'advance' ? form.paid_on : '' }) }, h('option', { value: 'pending' }, form.kind === 'expense' ? '待付' : '待收'), h('option', { value: form.kind === 'expense' ? 'paid' : 'received' }, form.kind === 'expense' ? '已付' : '已收'))), input('occurred_on', '费用发生日', 'date'), input('due_on', form.kind === 'advance' ? '约定垫付回收日（可留空）' : form.kind === 'expense' ? '约定付款日（可留空）' : '约定收款日（可留空）', 'date'), form.status === 'received' && input('received_on', '实际到账日', 'date'), (form.status === 'paid' || form.kind === 'advance') && input('paid_on', '实际付款/垫付日', 'date'), h('label', null, '费用关联案件', h('select', { value: form.case_id, disabled: !!form.source_key && form.source_type === 'case', 'aria-label': '费用关联案件', onChange: (e) => change('case_id', e.target.value) }, h('option', { value: '' }, '不关联案件'), cases.map((r) => h('option', { key: r.id, value: r.id }, r.title)))), h('label', null, '费用来源', h('select', { value: form.source_type, disabled: !!form.source_key, 'aria-label': '费用来源', onChange: (e) => change('source_type', e.target.value) }, Object.entries(sourceName).map(([k, l]) => h('option', { key: k, value: k }, l)))), input('source_id', '来源编号（可留空）'), h('label', { className: 'jc-wide' }, '费用备注', h('textarea', { 'aria-label': '费用备注', value: form.notes, onChange: (e) => change('notes', e.target.value), rows: 2 }))), h('div', { className: 'jc-actions', style: { marginTop: 18 } }, h('button', { className: 'jc-primary', type: 'submit', disabled: busy }, '保存费用'), button('取消登记', () => { setForm(null); setError(''); setNotice('已取消，未新增费用') }, busy))),
    receipt && h('section', { className: 'jc-form', role: 'dialog', 'aria-label': '确认实际收付' }, h('h2', null, receipt.row.kind === 'expense' ? '登记实际付款' : '登记实际到账'), h('p', null, `${receipt.row.name} · ${moneyOf(receipt.row.amount_cents)}元`), h('label', null, '实际收付日期', h('input', { type: 'date', 'aria-label': '实际收付日期', value: receipt.date, onChange: (e) => setReceipt({ ...receipt, date: e.target.value }) })), h('div', { className: 'jc-actions', style: { marginTop: 14 } }, button('确认收付', () => run(async () => { await call('fees/state', { id: receipt.row.id, expected_revision: receipt.row.revision, status: receipt.row.kind === 'expense' ? 'paid' : 'received', ...(receipt.row.kind === 'expense' ? { paid_on: receipt.date } : { received_on: receipt.date }) }); setReceipt(null); setNotice('实际收付已登记，统计已更新') }), busy, { className: 'jc-primary' }), button('取消', () => setReceipt(null), busy))),
    remove && h('section', { className: 'jc-form', role: 'dialog', 'aria-label': '确认删除费用' }, h('p', null, `删除“${remove.name}” ${moneyOf(remove.amount_cents)}元？对应统计将重新计算。`), h('div', { className: 'jc-actions' }, button('确认删除费用', () => run(async () => { await call('fees/delete', { id: remove.id, expected_revision: remove.revision }); setRemove(null); setNotice('费用已删除，统计已更新') }), busy), button('取消', () => setRemove(null), busy))),
    tab === 'revenue' && summary && h('section', null, h(LineChart, { title: '月度实收趋势', rows: summary.months, series: [{ key: 'received_yuan', name: '实收律师费等' }] }), h('p', { className: 'jc-muted' }, summary.paid_basis), !rows.length && h('p', { className: 'jc-muted' }, '还没有费用记录。点击“登记费用”记录第一笔收入、支出或垫付款。')),
    tab === 'ledger' && h('div', { style: { overflowX: 'auto' } }, h(CounterpartyGraphPanel, { call, caseId }), rows.length ? h('table', { 'aria-label': '费用台账' }, h('thead', null, h('tr', null, ['费用名目', '金额（元）', '收付状态 / 日期', '来源 / 案件', '操作'].map((l) => h('th', { key: l }, l)))), h('tbody', null, rows.map((r) => h('tr', { key: r.id, 'data-fee-id': r.id, ...(locatedFeeId === r.id ? { 'aria-label': '定位费用', style: { background: 'var(--ds-accent-soft)' } } : {}) }, h('td', null, r.name, h('div', { className: 'jc-muted' }, kindName[r.kind])), h('td', null, moneyOf(r.amount_cents)), h('td', null, r.status === 'pending' ? r.kind === 'expense' ? '待付' : '待收' : r.status === 'paid' ? '已付' : '已收', h('div', { className: 'jc-muted' }, r.received_on || r.paid_on || '日期待补充'), r.due_on && h('div', { className: 'jc-muted' }, `${r.kind === 'advance' ? '约定回收' : '约定收付'} ${r.due_on}`)), h('td', null, sourceName[r.source_type] || r.source_type, h('div', { className: 'jc-muted' }, caseName(r.case_id)), r.source_key && ['consultation', 'case'].includes(r.source_type) && button(r.source_type === 'consultation' ? '查看咨询' : '查看案件', () => { const dest = r.source_type === 'consultation' ? 'case-consultations' : 'juscite-cases-workbench'; const tgt = r.source_type === 'consultation' ? { sourceId: r.source_id } : { caseId: r.source_id }; if (!onNavigateApplication || onNavigateApplication(dest, tgt) === false) setError('来源页面未就绪，请稍后重试。') }, busy)), h('td', null, h('div', { className: 'jc-actions' }, button(r.status === 'pending' ? r.kind === 'expense' ? '登记付款' : '登记到账' : r.kind === 'expense' ? '改为待付' : '改为待收', () => toggle(r), busy), button('编辑', () => setForm({ ...r, amount: moneyOf(r.amount_cents) }), busy), button('删除', () => setRemove(r), busy))))))) : h('p', { className: 'jc-muted' }, '当前范围没有费用记录，可点击“登记费用”新建。')),
    summary?.undated_count > 0 && h('p', { className: 'jc-muted' }, `${summary.undated_count}条记录缺少发生或垫付日期，请在台账补齐，避免统计年份缺失。`), summary && h('p', { className: 'jc-muted' }, summary.boundary))
}

function StatisticsPage({ navigationTarget } = {}) {
  const [data, setData] = useState(null), [cases, setCases] = useState([]), [caseId, setCaseId] = useState(''), [year, setYear] = useState(''), [tab, setTab] = useState(navigationTarget?.section === 'history' ? 'history' : 'overview'), [error, setError] = useState(''), [procedures, setProcedures] = useState({})
  const request = useRef(0), procName = (id) => procedures[id] || id
  useEffect(() => { if (navigationTarget?.section === 'history') setTab('history') }, [navigationTarget])
  useEffect(() => { call('/v1/dsh/plugin-api/api/juscite-cases/workbench/meta').then((v) => setProcedures(v.procedures)).catch((e) => setError(e.message)) }, [])
  useEffect(() => { const seq = ++request.current, q = new URLSearchParams(); if (caseId) q.set('case_id', caseId); if (year) q.set('year', year); call('statistics?' + q).then((v) => seq === request.current && setData(v)).catch((e) => seq === request.current && setError(e.message)); call('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases').then((v) => setCases(v.cases)).catch((e) => setError(e.message)) }, [year, caseId])
  const change = (setter, v) => { request.current++; setData(null); setError(''); setter(v) }
  const cards = data && [['收案（件）', data.cards.opened, '按收案日'], ['实收律师费等（元）', data.cards.received_yuan, '按到账日，不含垫付收回'], ['律师费等待收（元）', data.cards.pending_yuan, '按费用发生年，当前余额'], ['垫付款待收（元）', data.cards.advances_yuan, '按垫付发生年，当前余额']]
  return h('div', { className: 'jc-calc', 'data-statistics-workbench': true }, h('style', null, style + financeStyle), h('h1', null, '业务统计'), h('p', { className: 'jc-muted' }, '以现有案件与费用台账计算，缺失日期不猜测归年。'),
    h('div', { className: 'jc-fields', style: { maxWidth: 850, marginTop: 20 } }, h('label', null, '统计年份', h('select', { 'aria-label': '统计年份', value: year, onChange: (e) => change(setYear, e.target.value) }, h('option', { value: '' }, '全部年份'), [...new Set([...(data?.years || []), ...(year ? [year] : [])])].sort().reverse().map((v) => h('option', { key: v, value: v }, v + '年')))), h('label', null, '统计案件范围', h('select', { 'aria-label': '统计案件范围', value: caseId, onChange: (e) => change(setCaseId, e.target.value) }, h('option', { value: '' }, '全部案件及未关联费用'), cases.map((r) => h('option', { key: r.id, value: r.id }, r.title))))),
    h('div', { className: 'jc-tabs', role: 'tablist', 'aria-label': '统计维度' }, [['overview', '综合概览'], ['history', '历年趋势'], ['sources', '案源转化'], ['structure', '案件结构'], ['workload', '工作负荷']].map(([k, l]) => button(l, () => setTab(k), false, { key: k, role: 'tab', 'aria-selected': tab === k }))),
    error && h('p', { role: 'alert', className: 'jc-alert' }, error), !data && !error && h('p', { className: 'jc-muted' }, '正在按所选范围统计…'),
    data && h('div', null, h('p', { className: 'jc-muted' }, `${year || '全部年份'} · ${caseId ? cases.find((r) => r.id === caseId)?.title || '所选案件' : '全部案件'} · 截至 ${data.as_of}`), ['overview', 'history'].includes(tab) && h(MetricCards, { rows: cards }),
      tab === 'overview' && h('div', { className: 'jc-charts' }, h(BarList, { title: '本范围案件状态', rows: [{ label: '全部案件', count: data.overview.cases }, { label: '在办案件', count: data.overview.active }, { label: '已结/归档', count: data.overview.closed }] }), h(BarList, { title: '收案程序分布', rows: data.structure.procedure.map((r) => ({ ...r, label: procName(r.label) })) })),
      tab === 'history' && h('section', null, h('div', { className: 'jc-charts' }, h(LineChart, { title: '历年收案与结案', rows: data.annual, unit: '件', series: [{ key: 'opened', name: '收案' }, { key: 'closed', name: '结案' }] }), h(LineChart, { title: '历年实收与当前未收余额', rows: data.annual, series: [{ key: 'received_yuan', name: '实收' }, { key: 'total_pending_yuan', name: '当前未收余额（含垫付）' }] })), h('div', { style: { overflowX: 'auto' } }, h('table', { 'aria-label': '年度业务明细' }, h('thead', null, h('tr', null, ['年份', '收案', '结案', '实收律师费等', '律师费等待收', '垫付款待收', '总未收余额'].map((l) => h('th', { key: l }, l)))), h('tbody', null, data.annual.map((r) => h('tr', { key: r.year }, ['year', 'opened', 'closed', 'received_yuan', 'pending_yuan', 'advances_yuan', 'total_pending_yuan'].map((k) => h('td', { key: k }, r[k]))))))), !data.annual.length && h('p', { className: 'jc-muted' }, '该年份没有带日期的业务记录。')),
      tab === 'sources' && h('section', null, h('h2', null, '案源转化'), data.source_conversion.status === 'AVAILABLE' ? h('div', null, h(MetricCards, { rows: [['登记线索（条）', data.source_conversion.denominator, '实际案源记录分母'], ['已委托（条）', data.source_conversion.converted, '完成委托转换并关联案件'], ['委托转化率', data.source_conversion.conversion_percent === null ? '—' : data.source_conversion.conversion_percent + '%', '已委托 ÷ 实际线索'], ['逾期跟进（条）', data.source_conversion.overdue, '仍在联系且已超过约定跟进日']] }), h(BarList, { title: '案源阶段分布', rows: Object.entries(data.source_conversion.stages).map(([k, count]) => ({ label: data.source_conversion.stage_labels[k] || k, count })) }), !data.source_conversion.denominator && h('p', { className: 'jc-muted' }, '当前范围尚无线索记录，不计算转化率；案件数量不能替代案源分母。'), h('p', { className: 'jc-muted' }, data.source_conversion.boundary)) : h('p', { className: 'jc-muted' }, data.source_conversion.reason)),
      tab === 'structure' && h('div', { className: 'jc-charts' }, h(BarList, { title: '案由分布', rows: data.structure.cause }), h(BarList, { title: '程序分布', rows: data.structure.procedure.map((r) => ({ ...r, label: procName(r.label) })) }), h(BarList, { title: '受理机关分布', rows: data.structure.court }), h(BarList, { title: '委托人分布', rows: data.structure.client })),
      tab === 'workload' && h('section', null, h('p', { className: 'jc-muted' }, '按当前在办案件及承办人分布；年份筛选依据收案日，未登记承办人单独列出。'), h(BarList, { title: '在办案件工作负荷', rows: data.workload })),
      h('p', { className: 'jc-muted' }, data.boundary), (data.undated.cases > 0 || data.undated.fees > 0) && h('p', { className: 'jc-muted' }, `缺少收案日的案件 ${data.undated.cases}件；缺少发生日的费用 ${data.undated.fees}条。${data.annual_undated_policy}`)))
}

const CALC_SLOTS = [
  ['juscite-calculators', 'calculators', '法律计算器', 'deadlines', 20, CalculatorPage],
  ['juscite-revenue', 'revenue', '营收分析', 'deadlines', 10, RevenuePage],
  ['juscite-statistics', 'statistics', '业务统计', 'cases', 30, StatisticsPage],
  ['calc-dunning', 'calc-dunning', '分级催告', 'cases', 32, () => h(DunningPanel, { call, css: style + financeStyle })],
  ['calc-invoices', 'calc-invoices', '内部账单', 'cases', 33, () => h(InvoicePanel, { call, css: style + financeStyle })],
  ['bank-import', 'bank-import', '流水导入', 'cases', 34, () => h(BankImportPanel, { style, call })],
  ['invoice-preview', 'invoice-preview', '发票解析', 'cases', 35, () => h(InvoicePreviewPanel, { style, call })],
]

export function registerCalcSlots(ctx) {
  const register = (decl, render) => (typeof ctx.effect === 'function' ? ctx.effect(() => ctx.slots.register(decl, render)) : ctx.slots.register(decl, render))
  for (const [key, id, label, category, order, component] of CALC_SLOTS) {
    register({ name: 'sidebar.pages', key, id, scope: 'application', category, order, label }, (ownerProps) => h(component, { activeThreadId: ownerProps?.activeThreadId, navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication }))
  }
}
