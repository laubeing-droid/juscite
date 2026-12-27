import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { calcError, parseYuanToCents, centsToYuanString, roundHalfUp } from './arithmetic.js'
import { CALCULATOR_GROUPS, LEGACY_METHODS, PURE_METHODS, calculatePure, sources } from './calculators.js'
import { lookupRate, ratesSummary, rateData, fetchOfficialLpr } from './rates.js'
import { createFeeScales } from './fee-scales.js'
import { calculationWorkbook } from './workbook.js'
import { mountFinanceFace } from './finance.js'
import { runtimeJson } from './transport.js'

const ARITHMETIC_METHODS = ['interest.simple', 'labor.severance_n', 'labor.overtime_tier', 'period.add_days', 'period.add_months', 'date.interval', 'amount.reading']
const field = (key, label, example = '', type = 'string') => ({ key, label, type, example })
export const METHOD_FIELDS = {
  'interest.execution':[field('cases','执行案及逐段利率',[{caseId:'A',label:'合成案',principal_yuan:'1000',fee_yuan:'100',rate_segments:[{from:'2024-01-01',to:'2024-01-31',annual_rate_percent:'0',rate_source:'合成零息'}],delay_days_from:'2024-01-01',delay_days_to:'2024-01-31',delay_rate_locked:'1.75'}],'json'),
    field('repayments','逐笔还款，未选案件另列',[{caseId:'A',date:'2024-01-01',amount_cents:'20000'}],'json'),
    field('year_days','年日数（360 / 365 / actual）','365'),field('delay_basis','抵充顺序（fees_first / principal_first）','fees_first')],
  'interest.day_count':[field('principal_yuan','本金（元）','1000'),field('segments','利率分段',[{from:'2024-01-01',to:'2024-12-31',annual_rate_percent:'5',rate_source:'合成约定'}],'json'),
    field('year_days','年日数（360 / 365 / actual）','actual'),field('date_inclusion','首尾（both / neither / start）','both')],
  'court_fee.court_fee': [field('amount_yuan', '诉讼标的额（元）', '100000.00'), field('simplified', '按已确认简易程序减半', false, 'boolean')],
  'court_fee.preservation': [field('amount_yuan', '保全财产数额（元）', '100000.00')],
  'court_fee.execution': [field('amount_yuan', '执行金额（元）', '100000.00'), field('no_amount', '没有执行金额或价额', false, 'boolean'), field('flat_fee_yuan', '无金额时法院核定额（50至500元）', '50.00'), field('flat_fee_yuan_source', '无金额核定依据', '受理法院核定')],
  'court_fee.payment_order': [field('amount_yuan', '申请支付金额（元）', '100000.00')],
  'court_fee.public_notice': [],
  'court_fee.share': [field('amount_yuan', '诉讼标的额（元）', '100000.00'), field('preservation_amount_yuan', '保全财产数额（元，可留空）', ''), field('parties', '各方承担标的金额', [{ name: '甲方', amount_yuan: '60000.00' }, { name: '乙方', amount_yuan: '40000.00' }], 'json')],
  'interest.simple': [field('principal_yuan', '本金（元）', '100000.00'), field('annual_rate_percent', '年利率（%）', '3.00'), field('days', '计息日数', 365, 'integer'), field('rate_source', '利率与日数依据', '双方约定或已核文件')],
  'interest.reference': [field('principal_yuan', '本金（元）', '100000.00'), field('start_date', '起始日（包含）', '2024-02-20', 'date'), field('end_date', '截止日（不含）', '2024-10-21', 'date'), field('era', '参考序列', 'LPR'), field('tenor', '公布期限档', '1y')],
  'interest.segmented': [field('principal_yuan', '本金（元）', '100000.00'), field('segments', '已核分段（含首不含尾）', [{ from: '2025-01-01', to: '2026-01-01', annual_rate_percent: '3.00', rate_source: '双方约定或已核文件' }], 'json')],
  'loan.lpr_four_times': [field('principal_yuan', '本金（元）', '100000.00'), field('contract_date', '合同成立日', '2025-05-20', 'date'), field('days', '试算日数', 365, 'integer')],
  'interest.delay': [field('principal_yuan', '迟延债务本金（元）', '100000.00'), field('days', '已核迟延天数', 100, 'integer')],
  'civil.penalty': [field('base_yuan', '计算基数（元）', '100000.00'), field('per', '日率day/总率total', 'day'), field('day_rate_percent', '约定日比例（%）', '0.01'), field('total_rate_percent', '约定总比例（%）', '10'), field('days', '违约日数', 30, 'integer')],
  'lawyer.contingency_fee': [field('amount_yuan', '标的额（元）', '1000000.00'), field('case_type', '已核案型（须核是否禁用风险代理）', '财产争议')],
  'lawyer.quote': [field('amount_yuan', '标的额（元）', '1000000.00'), field('rate_source', '属地/报价依据', '具名标准或报价方案'), field('bands', '所选分段费率', [{ up_to_yuan: '100000.00', rate_percent: '5' }, { up_to_yuan: null, rate_percent: '3' }], 'json'), field('uplift_percent', '约定上浮比例（%）', '0')],
  'labor.severance': [field('monthly_wage_yuan', '解除前月平均工资（元）', '8000.00'), field('hire_date', '入职日', '2019-04-10', 'date'), field('end_date', '解除/终止日', '2024-04-10', 'date'), field('multiple', '已选法律口径 n/n+1/2n', 'n'), field('minimum_wage_yuan', '补偿最低工资兜底（元，可留空）', ''), field('minimum_wage_yuan_source', '最低工资地区、年度及公告依据', ''), field('avg_wage_yuan', '当地社平月工资（元，可留空）', ''), field('avg_wage_yuan_source', '社平工资地区、年度及公告依据', ''), field('notice_wage_yuan', 'N+1代通知金独立基数（元）', ''), field('notice_wage_yuan_source', '上一个月工资及已核代通知金口径依据', '')],
  'labor.wage_arrears': [field('owed_yuan', '应付工资（元）', '8000.00'), field('paid_yuan', '实付工资（元）', '5000.00')],
  'labor.double_wage': [field('monthly_wage_yuan', '月工资（元）', '8000.00'), field('full_months', '已核完整月数', 3, 'integer'), field('partial_workdays', '不足月实际工作日', 5, 'integer'), field('month_workdays', '该月应工作日', 20, 'integer')],
  'labor.non_compete': [field('monthly_wage_yuan', '离职前月平均工资（元）', '8000.00'), field('minimum_wage_yuan', '当地最低工资（元）', '2500.00'), field('minimum_wage_yuan_source', '最低工资依据', '地区、年度及公告'), field('compensation_percent', '已选补偿比例（%）', '30'), field('months', '已核月数', 12, 'integer')],
  'labor.overtime_parameters': [field('monthly_wage_yuan', '月工资（元）', '8700.00'), field('monthly_paid_days', '月计薪天数', '21.75'), field('daily_hours', '每日工时', '8'), field('weekday_hours', '工作日延时小时', '2'), field('rest_hours', '未补休的休息日小时', '0'), field('holiday_hours', '法定假日小时', '0')],
  'labor.piece_rate': [field('unit_price_yuan', '计件单价（元）', '10.00'), field('extra_units', '额外件数', '20'), field('multiplier_percent', '所选倍率（%）', '150'), field('multiplier_source', '倍率依据', '已核工时制度及约定')],
  'labor.special_overtime': [field('system', '已核工时制度 comprehensive/irregular', 'comprehensive'), field('monthly_wage_yuan', '月工资（元）', '8700.00'), field('cycle_hours', '周期实际小时（含节假日）', '180'), field('cycle_standard_hours', '周期标准小时', '168'), field('holiday_hours', '已单列节假日小时', '8'), field('extra_multiplier_percent', '非节假日超时倍率（%）', '150'), field('holiday_multiplier_percent', '节假日倍率（%）', '300'), field('rule_source', '核准制度和已核属地倍率依据', '')],
  annual_leave: [field('cumulative_years', '累计工作年数', 8, 'integer'), field('mode', '全年/新入职/离职：full/new/termination', 'new'), field('date', '新入职或离职日', '2026-03-15', 'date'), field('taken_days', '已安排天数', 0, 'integer'), field('monthly_wage_yuan', '月工资（元，可留空）', '8700.00')],
  'work_injury.disability': [field('grade', '已鉴定伤残等级1至10', 8, 'integer'), field('monthly_wage_yuan', '本人月工资（元）', '8000.00'), field('regional_avg_wage_yuan', '统筹地区月平均工资（元）', '6000.00'), field('regional_avg_wage_yuan_source', '社平工资依据', '地区、年度及公告')],
  'work_injury.death': [field('monthly_wage_yuan', '本人月工资（元）', '8000.00'), field('regional_avg_wage_yuan', '统筹地区月平均工资（元）', '6000.00'), field('regional_avg_wage_yuan_source', '地区工资依据', '地区、年度及公告'), field('national_income_yuan', '上年全国城镇居民人均可支配收入（元）', '50000.00'), field('national_income_yuan_source', '全国统计依据', '年度及公告'), field('dependents', '已核供养亲属', [{ relation: 'spouse', orphan_or_solitary: false }], 'json')],
  'work_injury.nursing': [field('regional_avg_wage_yuan', '统筹地区月平均工资（元）', '6000.00'), field('regional_avg_wage_yuan_source', '统计依据', '地区、年度及公告'), field('level', '护理等级 complete/major/partial', 'partial'), field('months', '已核月数', 12, 'integer')],
  'work_injury.suspension': [field('monthly_wage_yuan', '原月工资（元）', '8000.00'), field('months', '已确认停工留薪月数', '3')],
  'personal_injury.compensation': [field('age', '已核年龄', 40, 'integer'), field('annual_income_yuan', '受诉法院地上年城镇居民人均可支配收入（元）', '50000.00'), field('annual_income_yuan_source', '统计依据', '地区、年度及公告'), field('disability_percent', '已核伤残系数（%）', '10'), field('medical_yuan', '医疗费（元）', '10000.00'), field('lost_income_yuan', '已核误工损失（元）', '3000.00')],
  'traffic.allocate': [field('accident_date', '事故日', '2026-01-01', 'date'), field('at_fault', '被保险机动车有责任', true, 'boolean'), field('responsibility_percent', '超额部分承担比例（%）', '50'), field('death_disability_yuan', '死亡伤残类损失（元）', '200000.00'), field('medical_yuan', '医疗类损失（元）', '30000.00'), field('property_yuan', '财产损失（元）', '4000.00')],
  'tax.annual': [field('taxable_income_yuan', '已核年度综合所得应纳税所得额（元）', '100000.00')],
  'loan.repayment': [field('principal_yuan', '贷款本金（元）', '1000000.00'), field('annual_rate_percent', '年利率（%）', '3.50'), field('months', '贷款月数', 360, 'integer'), field('mode', 'equal_payment等额本息/equal_principal等额本金', 'equal_payment'), field('rate_source', '利率依据', '贷款合同')],
  'deposit.simple': [field('principal_yuan', '本金（元）', '10000.00'), field('annual_rate_percent', '年利率（%）', '1.00'), field('days', '计息天数', 365, 'integer'), field('year_days', '约定年化日数', 365, 'integer'), field('rate_source', '利率依据', '存款合同')],
  'period.generic': [field('start', '起算日', '2026-03-02', 'date'), field('rule', '已核规则', { name: '已确认十五日规则', cat: '期间', unit: 'day', n: 15, from: 'next', skip: true, law: '请填写已核依据', desc: '' }, 'json'), field('holidays', '已核休假日', [], 'json'), field('makeup', '已核补班日', [], 'json')],
  'period.add_days': [field('start_date', '日期', '2026-03-02', 'date'), field('days', '增加自然日数', 15, 'integer')],
  'period.add_months': [field('start_date', '日期', '2026-01-31', 'date'), field('months', '增加月数', 1, 'integer')],
  'sentence.term': [field('start_date', '已核刑期起算日', '2026-01-01', 'date'), field('months', '裁判刑期月数', 12, 'integer'), field('days', '另加日数', 0, 'integer'), field('credit_days', '已核折抵日数', 0, 'integer'), field('counting_source', '起算、计数与折抵依据', '裁判文书及经律师核验口径')],
  'date.difference': [field('start_date', '开始日', '2026-01-01', 'date'), field('end_date', '结束日', '2026-01-31', 'date')],
  'amount.words': [field('amount_yuan', '金额（元）', '12345.67')],
}
METHOD_FIELDS['date.interval'] = METHOD_FIELDS['date.difference']
METHOD_FIELDS['amount.reading'] = METHOD_FIELDS['amount.words']
METHOD_FIELDS.annual_leave.push(field('unit_start_date', '离职折算：当年在本单位起始日（默认当年1月1日）', '', 'date'), field('monthly_paid_days', '月计薪天数', '21.75'))
METHOD_FIELDS['work_injury.disability'].push(field('minimum_wage_yuan', '一至六级津贴最低工资兜底（元）', ''), field('minimum_wage_yuan_source', '最低工资公告依据', ''), field('local_base_yuan', '地方一次性补助基数（元）', ''), field('local_medical_months', '地方医疗补助月数', '', 'integer'), field('local_employment_months', '地方就业补助月数', '', 'integer'), field('retirement_discount_percent', '已核退休距离折算（%）', '100'), field('regional_policy_source', '地方补助及折算依据', ''))
METHOD_FIELDS['personal_injury.compensation'].push(field('death', '已确认采用死亡赔偿口径', false, 'boolean'), field('regional_avg_wage_yuan', '丧葬费社平月工资（元）', ''), field('regional_avg_wage_yuan_source', '社平月工资依据', ''), field('annual_living_expense_yuan', '被扶养人生活费年度标准（元）', ''), field('annual_living_expense_yuan_source', '生活费标准依据', ''), field('dependents', '已核被扶养人（age年龄/providers扶养义务人数）', '', 'json'))
for (const [key, label] of [['nursing_yuan', '护理费'], ['food_yuan', '住院伙食补助'], ['transport_yuan', '交通费'], ['nutrition_yuan', '营养费'], ['accommodation_yuan', '住宿费'], ['assistive_devices_yuan', '残疾辅助器具费'], ['rehabilitation_yuan', '康复费'], ['mental_yuan', '精神损害抚慰金']]) METHOD_FIELDS['personal_injury.compensation'].push(field(key, `${label}（元，已核金额）`, '0.00'))

const quoteBands = [{up_to_yuan:'10000',fixed_yuan:'10000'},...[
  ['200000','10'],['500000','5'],['1000000','3'],['2500000','4'],['5000000','2.8'],['10000000','2'],[null,'1.5']
].map(([up_to_yuan,rate_percent])=>({up_to_yuan,rate_percent}))]
METHOD_FIELDS['lawyer.quote_scenarios'] = [field('amount_yuan','标的额（元）','300000'),
  field('bands','报价档位（元）',quoteBands,'json'),field('rate_source','报价方案依据','合成报价方案，非法定标准'),
  field('difficulty','案件难度','normal'),field('difficulty_rates','自定基础费与风险费率（%）',{base_percent:'40',risk_percent:'10'},'json'),
  field('expected_recovery_percent','预期回款率（%，空白采用难度模板）','60'),field('target_multiple','报价目标倍数','1.8')]
METHOD_FIELDS['court_fee.divorce'] = [field('base_fee_yuan','核定基数（元）','200'),field('base_fee_source','地区或法院核定依据','合成法院核定基数'),
  field('property_division_amount_yuan','财产分割额（元）','300000'),field('brackets','财产分档（首档免增收）',
    [{up_to_yuan:'200000',rate_percent:'0'},{up_to_yuan:null,rate_percent:'0.5'}],'json'),field('rule_source','超额收费规则与版本','合成口径，适用性待核')]
METHOD_FIELDS.regular_rate_overtime = [field('currency','币种','USD'),
  field('hourly_nonexcluded','非排除工资，工时不重叠',[{category:'时薪',component_yuan:'22',hours:'50'}],'json'),
  field('bonuses','奖金及排除项（无则明确选无）',[],'json'),field('ot_hours','加班小时','10'),
  field('paid_posture','是否已付正常工资','paid'),field('premium_multiplier_percent','全额倍率（%，含正常工资）','150'),
  field('multiplier_source','法域、期间及倍率依据','合成期间试算参数')]


/** Citation pointers only. The laws domain owns the actual local texts. */
function calculationCitations(method) {
  let refs = []
  if (method.startsWith('court_fee.')) refs = [{ title: '诉讼费用交纳办法', articles: ['court_fee.court_fee','court_fee.divorce'].includes(method) ? '第十三条' : '第十三、十四条', article_codes: ['court_fee.court_fee','court_fee.divorce'].includes(method) ? sources.court_fee.local_article_codes['13'] : [...sources.court_fee.local_article_codes['13'], ...sources.court_fee.local_article_codes['14']], url: sources.court_fee.url }]
  else if (method.startsWith('work_injury.')) refs = [{ title: '工伤保险条例', articles: sources.work_injury.articles, article_targets: ['第三十三条', '第三十四条', '第三十五条', '第三十六条', '第三十七条', '第三十八条', '第三十九条', '第六十四条'], url: sources.work_injury.url }]
  else if (method === 'annual_leave') refs = [{ title: '职工带薪年休假条例', articles: '第三、五条', article_targets: ['第三条', '第五条'], url: sources.annual_leave.url }, { title: '企业职工带薪年休假实施办法', articles: '第五、十、十一、十二条', article_targets: ['第五条', '第十条', '第十一条', '第十二条'], url: sources.annual_leave.implementation_url }]
  else if (method === 'personal_injury.compensation') refs = [{ title: '最高人民法院关于审理人身损害赔偿案件适用法律若干问题的解释', articles: sources.personal_injury.articles, article_targets: ['第十二条', '第十五条', '第十七条', '第十八条'], url: sources.personal_injury.url }]
  else if (method === 'labor.double_wage') refs = [{ title: '最高人民法院关于审理劳动争议案件适用法律问题的解释（二）', articles: sources.labor_double.articles, article_targets: ['第六条', '第七条', '第九条'], url: sources.labor_double.url }]
  else if (method === 'labor.non_compete') refs = [{ title: sources.non_compete.name, articles: sources.non_compete.articles, article_targets: ['第十三条'], url: sources.non_compete.url }]
  else if (method === 'tax.annual') refs = [{ title: sources.tax.name, articles: sources.tax.articles, article_targets: ['第六条', '税率表一'], url: sources.tax.url }]
  else if (method === 'loan.lpr_four_times') refs = [{ title: '最高人民法院关于审理民间借贷案件适用法律若干问题的规定', articles: '第二十五、二十八、三十一条；仅作四倍算术，新旧法及适用范围须另核', article_targets: ['第二十五条', '第二十八条', '第三十一条'], url: 'https://cicc.court.gov.cn/html/1/380/385/12844.html' }]
  else if (method === 'interest.delay') refs = [{ title: '最高人民法院关于执行程序中计算迟延履行期间的债务利息适用法律若干问题的解释', articles: '第一至四条', article_targets: ['第一条', '第二条', '第三条', '第四条'], url: 'https://www.court.gov.cn/zixun/xiangqing/6628.html' }]
  else if (method === 'lawyer.contingency_fee' || method === 'lawyer.quote') refs = [{ title: '关于进一步规范律师服务收费的意见', articles: '风险代理收费条款；限额/禁止案型与属地收费适用另核', url: 'https://www.moj.gov.cn/pub/sfbgw/zwxxgk/fdzdgknr/fdzdgknrtzwj/202203/t20220324_451428.html' }]
  else if (method.startsWith('labor.severance')) refs = [{ title: '中华人民共和国劳动合同法', articles: '第四十、四十七、八十七条', article_targets: ['第四十条', '第四十七条', '第八十七条'], url: sources.labor_severance.url }, { title: '中华人民共和国劳动合同法实施条例', articles: '第二十、二十五、二十七条', article_targets: ['第二十条', '第二十五条', '第二十七条'], url: sources.labor_severance.implementation_url }]
  else if (['labor.overtime', 'labor.overtime_tier', 'labor.overtime_parameters', 'labor.piece_rate'].includes(method)) refs = [{ title: '中华人民共和国劳动法', articles: '第四十四条', article_targets: ['第四十四条'] }]
  else if (method === 'civil.penalty') refs = [{ title: '中华人民共和国民法典', articles: '第五百八十五条', article_targets: ['第五百八十五条'] }]
  else if (method === 'period.generic') refs = [{ title: '中华人民共和国民事诉讼法', articles: '第八十五条；具体期间规则由调用方确认', article_targets: ['第八十五条'] }]
  else if (method === 'period.add_months') refs = [{ title: '中华人民共和国民法典', articles: '第二百零二条；法律适用另核', article_targets: ['第二百零二条'] }]
  // The distributed mirror stores individual paragraphs, not whole articles.
  // Every code below was read from the distributed mirror, including each
  // paragraph. Never substitute the first50 rows for an unresolved citation.
  return refs.map((ref) => {
    const policy = sources.local_policy_references[ref.title]
    if (policy) return { ...ref, local_reference: policy, article_codes: [], local_document: null, local_missing: null,
      local_path: '/v1/dsh/plugin-api/api/juscite-legal/reference-materials?' + new URLSearchParams({ id: policy.id, paragraphs: policy.paragraphs.join(',') }),
      lccc_encoded: false, legal_applicability_verified: false }
    const document = sources.local_articles[ref.title]
    const targets = ref.article_targets || [ref.articles]
    const codes = ref.article_codes || [...new Set(targets.flatMap((target) => document?.articles[target] || []))]
    const missing = ref.article_codes ? [] : targets.filter((target) => !document?.articles[target]?.length)
    const available = document?.document_code && codes.length > 0 && codes.length <= 50 && missing.length === 0
    return { ...ref, article_codes: codes, local_document: document ? { code: document.document_code, promulgated_on: document.promulgated_on, effective_on: document.effective_on } : null,
      local_missing: available ? null : `本机缺少《${ref.title}》所引条文：${missing.join('、') || ref.articles}。请核对官方原文及适用版本。`,
      local_path: available ? `/v1/juscite.law.library/documents/${encodeURIComponent(document.document_code)}/articles?codes=${encodeURIComponent(codes.join(','))}&limit=50` : null, legal_applicability_verified: false }
  })
}

export function registerCalculatorFace(ctx, config, calculateArithmetic) {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  const path = config?.dbPath ?? process.env.JUSCITE_CALC_DB ?? join(home, 'data', 'juscite-calc', 'calc.db')
  mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS calculations (id TEXT PRIMARY KEY, case_id TEXT NOT NULL, method TEXT NOT NULL, params TEXT NOT NULL, result TEXT NOT NULL, created_at TEXT NOT NULL); CREATE INDEX IF NOT EXISTS calculations_case ON calculations(case_id,created_at); CREATE TABLE IF NOT EXISTS rate_cache (id TEXT PRIMARY KEY, records TEXT NOT NULL, checked_at TEXT NOT NULL)')
  ctx.effect(() => () => db.close())
  const scales = createFeeScales(db)
  async function directory(signal,headers) {
    const route = config?.causeCatalogUrl ?? process.env.JUSCITE_CAUSE_CATALOG_URL
    const fallback = {directory_note:'无目录，可手选费用类型'}
    if (!route) return fallback
    if (route!=='/v1/dsh/plugin-api/api/juscite-cases/cause-catalog') return {directory_note:'目录路径未获准，可手选费用类型'}
    try {
      const {causeTree,courts} = await runtimeJson(route,undefined,signal,headers)
      const ids = new Set()
      const rows = (values,type)=>values.map(row=>{
        const key = type+':'+row.id
        if (typeof row.id!=='string' || !row.id || typeof row.name!=='string' || !row.name || ids.has(key))
          throw calcError('目录项标识缺失或重复')
        ids.add(key)
        return {id:row.id,name:row.name,...(type==='cause' ? {children:rows(row.children||[],type)} : {})}
      })
      return {causeTree:rows(causeTree,'cause'),courts:rows(courts,'court')}
    } catch (error) {
      if (signal?.aborted) throw error
      return {directory_note:'目录不可用，可手选费用类型'}
    }
  }
  async function selectedDirectory(params,signal,headers) {
    if (!params.cause_id && !params.court_id) return null
    const catalog = await directory(signal,headers)
    if (!catalog.causeTree) throw calcError(catalog.directory_note)
    const find = (rows,path=[])=>{
      for (const {id,name,children} of rows) {
        const trail = [...path,{id,name}]
        if (id===params.cause_id) return trail
        const child = find(children,trail)
        if (child) return child
      }
    }
    const cause_path = params.cause_id && find(catalog.causeTree)
    const court = params.court_id && catalog.courts.find(c=>c.id===params.court_id)
    if (params.cause_id && !cause_path || params.court_id && !court) throw calcError('未知案由或法院 ID')
    return {cause_path,court}
  }
  async function installed(signal,headers) {
    const allowed = config?.calculatorTools ?? (process.env.JUSCITE_APPROVED_CALC_TOOLS||'').split(',')
    if (process.env.JUSCITE_TEAM_MODE==='1') return []
    const catalog = await runtimeJson('/v1/runtime/mcp/catalog',undefined,signal,headers)
    if (catalog.enabled!==true) return []
    return catalog.tools.filter(t=>t.serverId==='juscite-dsh' && t.transport==='plugin' &&
      t.toolId==='juscite-dsh/'+t.toolName && ['auto','on-request'].includes(t.policy) &&
      (t.toolName==='calc_convert' || /^calc_pure_[a-z0-9_]+$/.test(t.toolName) &&
        Array.isArray(allowed) && allowed.includes(t.toolId)))
      .map(({toolId,toolName,inputSchema,policy,description,version,precision,rounding})=>
        ({toolId,name:toolName,inputSchema,policy,description,version,precision,rounding}))
  }
  async function invoke(input,signal,headers,caseId) {
    const {tool_id,params,confirmed} = input
    if (confirmed!==true || !params || typeof params!=='object' || Array.isArray(params))
      throw calcError('须明确确认所选计算工具及参数')
    if (process.env.JUSCITE_TEAM_MODE==='1') throw calcError('团队线程归属不可核验，不能调用工具',403)
    const tool = (await installed(signal,headers)).find(t=>t.toolId===tool_id)
    if (!tool) throw calcError('计算工具未安装、未获准或策略禁止',403)
    const callId = randomUUID()
    const {threadId,turnId} = input
    if (!threadId || !turnId || typeof threadId!=='string' || typeof turnId!=='string' || ['.','..'].includes(threadId))
      throw calcError('须在本人当前运行回合复核参数',409)
    const thread = await runtimeJson('/v1/threads/'+encodeURIComponent(threadId),undefined,signal,headers)
    const turn = thread.turns?.find(t=>t.id===turnId)
    if (thread.id!==threadId || thread.status!=='running' || thread.runningTurnId!==turnId ||
        (thread.relation && thread.relation!=='primary') || thread.parentThreadId || turn?.threadId!==threadId || turn.status!=='running' || turn.background)
      throw calcError('回合已变化或不是前台运行回合，请返回会话确认',409)
    if ((thread.caseId||'')!==caseId) throw calcError('当前会话与所选案件不一致',403)
    if (caseId) {
      const access = await runtimeJson('/v1/dsh/plugin-api/api/juscite-cases/access/check',
        {resourceType:'case',resourceId:caseId,action:'edit'},signal,headers)
      if (access.allowed!==true || access.caseId!==caseId) throw calcError('本案未获授权',403)
    }
    const response = await runtimeJson('/v1/runtime/mcp/call',{threadId,turnId,callId,toolId:tool_id,arguments:params},signal,headers)
    if (response.toolId!==tool_id || response.serverId!=='juscite-dsh' || response.isError ||
        response.result==null || response.result.isError || response.result.ok===false)
      throw calcError('计算工具未返回成功回执',502)
    const result = response.result
    return {calculator:'tool.invoke',toolId:tool_id,tool_id,threadId,turnId,callId,module:response.module,result,
      version:tool.version ?? result.version ?? 'unknown',precision:tool.precision ?? result.precision ?? 'unknown',
      rounding:tool.rounding ?? result.rounding ?? 'unknown',source:result.source ?? response.module ?? tool_id,
      legal_status:'UNKNOWN',notes:['工具独立计算，未自动入账。精度与舍入以工具声明为准。']}
  }

  const cached = () => db.prepare("SELECT records,checked_at FROM rate_cache WHERE id='lpr'").get()
  const records = () => [...rateData.records.filter((row) => row.era !== 'LPR'), ...(cached() ? JSON.parse(cached().records) : rateData.records.filter((row) => row.era === 'LPR'))]
  db.exec('CREATE TABLE IF NOT EXISTS execution_owners(id TEXT PRIMARY KEY,org TEXT NOT NULL,actor TEXT NOT NULL)')
  const protectedHistory=r=>r.case_id&&['interest.day_count','interest.execution'].includes(r.method)
  async function permitted(rows,action,request,headers){
    if(!rows.some(protectedHistory))return rows
    const a=await financialActor(request.signal,headers)
    const allowed=new Set()
    for(const id of new Set(rows.filter(protectedHistory).map(r=>r.case_id))){
      if(!a.cases.some(c=>c.id===id))continue
      try{await a.check(id,action);allowed.add(id)}
      catch(error){if(![403,404].includes(error.calcStatus))throw error}
    }
    const owns=db.prepare('SELECT 1 FROM execution_owners WHERE id=? AND org=? AND actor=?')
    return rows.filter(r=>!protectedHistory(r)||allowed.has(r.case_id)&&owns.get(r.id,a.org,a.id))
  }
  const getHistory = (id) => {
    const row = db.prepare('SELECT * FROM calculations WHERE id=?').get(String(id ?? ''))
    if (!row) throw calcError('计算历史不存在', 404)
    return { ...row, params: JSON.parse(row.params), result: JSON.parse(row.result) }
  }
  const calculate = async (input, signal, requestHeaders, persist = true) => {
    if (!input || typeof input !== 'object' || !input.params || typeof input.params !== 'object' || Array.isArray(input.params)) throw calcError('请求须提供 method 与 params 对象')
    const { method, params } = input
    if (typeof method!=='string') throw calcError('method 须为计算器名称')
    let result
    const selection = method.startsWith('court_fee.') || method==='fee_scale.calculate'
      ? await selectedDirectory(params,signal,requestHeaders) : null
    if (method==='fee_scale.calculate') result = scales.feeScaleCalculate(params)
    else if (method==='tool.invoke') {
      if (input.manual !== true) throw calcError('计算工具仅限人工选择',403)
      result = await invoke(params,signal,requestHeaders,input.case_id ?? '')
    } else if (method === 'labor.severance') {
      const rpcParams = { ...params }, notes = []
      const plusOne = ['n+1', 'n1'].includes(String(params.multiple))
      for (const key of ['minimum_wage_yuan', 'avg_wage_yuan', ...(plusOne ? ['notice_wage_yuan'] : [])]) {
        if (params[key] === undefined || params[key] === '') {
          if (key === 'notice_wage_yuan') throw calcError('N+1须具名提供notice_wage_yuan（上一个月工资/已核代通知金基数），不能自动套用N的平均或封顶基数')
          delete rpcParams[key]; continue
        }
        if (typeof params[`${key}_source`] !== 'string' || !params[`${key}_source`].trim()) throw calcError(`${key}_source须填写地区年度公告或工资证据，数值不凭空推定`)
        if (parseYuanToCents(params[key], key) < 0n) throw calcError(`${key}不能为负数`)
      }
      if (rpcParams.minimum_wage_yuan !== undefined) {
        const wage = parseYuanToCents(params.monthly_wage_yuan, 'monthly_wage_yuan'), floor = parseYuanToCents(params.minimum_wage_yuan, 'minimum_wage_yuan')
        if (wage < 0n) throw calcError('monthly_wage_yuan不能为负数')
        rpcParams.monthly_wage_yuan = centsToYuanString(wage < floor ? floor : wage)
        notes.push(`经济补偿平均工资先按具名最低工资${centsToYuanString(floor)}元兜底；依据：${params.minimum_wage_yuan_source}`)
      } else notes.push('未提供当地最低工资：未作实施条例第二十七条兜底判断，请核实后补入。')
      if (plusOne) rpcParams.multiple = 'n'
      result = await runtimeJson('/v1/juscite.legal.calc/rpc', { method, params: rpcParams }, signal, requestHeaders)
      result = { ...result, total_yuan: result.total_yuan ?? result.n_yuan, basis: { ...sources.labor_severance, legal_applicability_verified: false }, input: { ...result.input, ...params }, notes: [...result.notes, ...notes] }
      if (plusOne) {
        result.plus_one_yuan = centsToYuanString(parseYuanToCents(params.notice_wage_yuan, 'notice_wage_yuan'))
        result.total_yuan = centsToYuanString(parseYuanToCents(result.n_yuan, 'n_yuan') + parseYuanToCents(result.plus_one_yuan, 'plus_one_yuan'))
        result.notes.push(`N+1仅按已确认的劳动合同法第四十条替代提前通知情形试算；+1以具名独立基数${result.plus_one_yuan}元计，不自动套用N的平均/三倍封顶基数。依据：${params.notice_wage_yuan_source}`)
      }
    }
    else if (LEGACY_METHODS.includes(method)) result = await runtimeJson('/v1/juscite.legal.calc/rpc', { method, params }, signal, requestHeaders)
    else if (method === 'period.generic') result = (await runtimeJson('/v1/dsh/plugin-api/api/juscite-schedule-links/deadline', params, signal, requestHeaders)).result
    else if (ARITHMETIC_METHODS.includes(method)) result = { ...calculateArithmetic(method, params), calculator: method, basis: { ...sources.arithmetic, legal_applicability_verified: false } }
    else if (PURE_METHODS.includes(method)) result = calculatePure(method, params, { rates: records() })
    else if (method === 'court_fee.payment_order') {
      const fee = await runtimeJson('/v1/juscite.legal.calc/rpc', { method: 'court_fee.court_fee', params: { amount_yuan: params.amount_yuan } }, signal, requestHeaders)
      result = { calculator: method, total_yuan: centsToYuanString(roundHalfUp(parseYuanToCents(fee.total_yuan, 'fee'), 3n)), basis: sources.court_fee, notes: ['按财产案件受理费三分之一，舍入到分；不纳入分摊。'] }
    }
    else if (method === 'court_fee.share') {
      if (!Array.isArray(params.parties) || !params.parties.length) throw calcError('parties 必须为非空分摊数组')
      const parties = params.parties.map((party) => ({ name: String(party.name ?? ''), amount: parseYuanToCents(party.amount_yuan, 'party.amount_yuan') }))
      if (parties.some((party) => !party.name || party.amount < 0n)) throw calcError('分摊方须有名称和非负标的金额')
      const denominator = parties.reduce((sum, party) => sum + party.amount, 0n)
      if (!denominator) throw calcError('分摊标的额合计须大于零')
      const fee = await runtimeJson('/v1/juscite.legal.calc/rpc', { method: 'court_fee.court_fee', params }, signal, requestHeaders)
      const preservation = params.preservation_amount_yuan === undefined || params.preservation_amount_yuan === '' ? undefined
        : await runtimeJson('/v1/juscite.legal.calc/rpc', { method: 'court_fee.preservation', params: { amount_yuan: params.preservation_amount_yuan } }, signal, requestHeaders)
      const total = parseYuanToCents(fee.simplified_half_yuan ?? fee.total_yuan, 'fee') + parseYuanToCents(preservation?.total_yuan ?? '0', 'preservation')
      let weight = 0n, allocated = 0n
      const shares = parties.map((party) => {
        weight += party.amount
        const cumulative = roundHalfUp(total * weight, denominator)
        const share = cumulative - allocated
        allocated = cumulative
        return { name: party.name, claim_yuan: centsToYuanString(party.amount), share_yuan: centsToYuanString(share) }
      })
      result = { calculator: method, total_yuan: centsToYuanString(total), breakdown: shares, court_fee: fee, preservation_fee: preservation ?? null,
        notes: ['只分摊受理费与保全申请费；执行、支付令、公示催告申请费不纳入分摊。实际承担须依法院认定。'] }
    } else throw calcError(`未知计算方法：${method}`)
    if (method === 'amount.reading' && parseYuanToCents(params.amount_yuan, 'amount_yuan') % 100n !== 0n) {
      const financial = await runtimeJson('/v1/juscite.legal.calc/rpc', { method: 'amount.words', params }, signal, requestHeaders)
      result.words = financial.words
    }
    result = { ...result, ...(selection ? {directory:selection} : {}), law_references: calculationCitations(method) }
    if (signal?.aborted) throw calcError('计算已取消')
    if (!persist) return { ok: true, result }
    const id = randomUUID(), created_at = new Date().toISOString()
    const case_id=String(input.case_id??'')
    const insert=()=>db.prepare('INSERT INTO calculations VALUES (?,?,?,?,?,?)').run(id,case_id,method,JSON.stringify(params),JSON.stringify(result),created_at)
    if(protectedHistory({method,case_id})){
      const actor=await financialActor(signal,requestHeaders)
      await actor.check(case_id,'edit')
      signal?.throwIfAborted()
      db.exec('BEGIN IMMEDIATE')
      try{
        insert()
        db.prepare('INSERT INTO execution_owners VALUES(?,?,?)').run(id,actor.org,actor.id)
        db.exec('COMMIT')
      }catch(error){db.exec('ROLLBACK');throw error}
    }else insert()
    return { ok: true, result, history_id: id, created_at }
  }
  const refresh = async (signal) => {
    const rows = await fetchOfficialLpr({ signal })
    const merged = new Map(records().filter((row) => row.era === 'LPR').map((row) => [row.published_on, row]))
    for (const row of rows) {
      const prior = merged.get(row.published_on)
      // A bank-table refresh cannot revoke or invent original-issuer evidence.
      merged.set(row.published_on, prior?.issuer_original_check === 'VERIFIED' && JSON.stringify(prior.rates_percent) === JSON.stringify(row.rates_percent) ? prior : row)
    }
    const checked_at = new Date().toISOString()
    db.prepare("INSERT INTO rate_cache VALUES ('lpr',?,?) ON CONFLICT(id) DO UPDATE SET records=excluded.records,checked_at=excluded.checked_at").run(JSON.stringify([...merged.values()]), checked_at)
    return { ok: true, checked_at, latest: ratesSummary(records()).latest }
  }
  ctx.tools.register(defineTool({ name: 'calc_calculate', description: '法律工作台计算：先看计算器catalog/formula_lookup，按已选规则与具名数值算金额/日期并保留本机底稿。规则适用、事实、地区数据由调用方确认；不替代律师判断。',
    parameters: { method: { type: 'string', required: true, description: '计算方法（catalog 的 method id）。' }, params: { type: 'json', required: true, description: '该计算方法的完整输入。' }, case_id: { type: 'string', description: '可选案件关联。' } },
    execute: (input, exec) => calculate({...input,manual:false}, exec.signal, { ...(ctx.connection.requestHeaders?.() ?? {}) }), presentCall: () => ({ card: 'generic', title: '法律计算', kind: 'write' }) }))
  ctx.tools.register(defineTool({ name: 'rate_lookup', description: '查询已核发行方LPR与银行公布表候选基准利率；LPR仅一年期和五年以上两档，超出已获取公布日范围拒绝外推，原始发行方核验状态单列。',
    parameters: { era: { type: 'string', enum: ['LPR', 'BENCHMARK'] }, date: { type: 'string' }, tenor: { type: 'string', description: '1y/5y+等实际公布档。' }, candidate: { type: 'boolean', description: '显式审阅未获发行方原文核验的候选；effective=false，禁止当作有效库。' } },
    execute: (input) => Promise.resolve(lookupRate(input, records())), presentCall: () => ({ card: 'generic', title: '利率查询', kind: 'read' }) }))
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  const route = (name, methods, execute) => ctx.effect(() => ctx.connection.fetch.register({ path: `/api/juscite-calc/${name}`, methods, requestBody: 'buffered', fetch: async (request) => {
    try { const requestHeaders = { ...(ctx.connection.requestHeaders?.() ?? {}) }; return await execute(request, requestHeaders) } catch (error) {
      const status = error instanceof SyntaxError ? 400 : error.calcStatus ?? 502
      return status === 400 ? json({ ok: false, error: error.message, code: 'invalid_request', retryable: false, action: 'check_request' }, 400)
        : json({ error: { message: error.message } }, status)
    }
  } }))
  route('fee-scales',['GET','HEAD'],async()=>json({ok:true,scales:scales.list()}))
  route('fee-scales/save',['POST'],async request=>json({ok:true,scale:scales.save(await request.json())}))
  route('tools-catalog',['GET','HEAD'],async (request,headers)=>json({ok:true,tools:await installed(request.signal,headers)}))
  route('catalog', ['GET', 'HEAD'], async (request,headers) => json({ ok: true, ...await directory(request.signal,headers), groups: CALCULATOR_GROUPS, methods: [...new Set([...LEGACY_METHODS, ...ARITHMETIC_METHODS, ...PURE_METHODS, 'period.generic', 'court_fee.share', 'court_fee.payment_order'])].map((id) => ({ id, fields: METHOD_FIELDS[id] ?? [], source: LEGACY_METHODS.includes(id) ? 'Q03 existing runtime' : 'calc plugin' })), rates: ratesSummary(records()) }))
  route('calculate', ['POST'], async (request, requestHeaders) => json(await calculate({...await request.json(),manual:true}, request.signal, requestHeaders)))
  route('rates', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    if (url.searchParams.has('date')) return json({ ok: true, quote: lookupRate({ date: url.searchParams.get('date'), era: url.searchParams.get('era') ?? 'LPR', tenor: url.searchParams.get('tenor') ?? '1y', candidate: url.searchParams.get('candidate') === 'true' }, records()) })
    let refresh_error
    if (url.searchParams.get('refresh') === 'auto' && (!cached() || Date.now() - Date.parse(cached().checked_at) > 86_400_000)) {
      try { await refresh(request.signal) } catch (error) { refresh_error = error.message }
    }
    return json({ ok: true, ...ratesSummary(records()), last_checked_on: cached()?.checked_at ?? rateData.checked_on, ...(refresh_error ? { refresh_error, retained_previous_snapshot: true } : {}) })
  })
  route('rates-refresh', ['POST'], async (request) => json(await refresh(request.signal)))
  route('history', ['GET', 'HEAD'], async (request,headers) => {
    const url = new URL(request.url), caseId = url.searchParams.get('case_id')
    const rows = caseId === null ? db.prepare('SELECT * FROM calculations ORDER BY created_at DESC LIMIT 100').all()
      : db.prepare('SELECT * FROM calculations WHERE case_id=? ORDER BY created_at DESC LIMIT 100').all(caseId)
    return json({ ok: true, records: (await permitted(rows,'view',request,headers)).map((row) => ({ ...row, params: JSON.parse(row.params), result: JSON.parse(row.result) })) })
  })
  route('history-clear', ['POST'], async (request,headers) => {
    const input = await request.json()
    if (!input || input.confirm !== true) throw calcError('清空历史必须明确 confirm=true')
    const rows=db.prepare('SELECT id,case_id,method FROM calculations WHERE (? IS NULL OR case_id=?) AND (? IS NULL OR id=?)')
      .all(input.case_id??null,input.case_id??null,input.id??null,input.id??null)
    const ids=(await permitted(rows,'edit',request,headers)).map(r=>r.id)
    if(input.id&&!ids.length)throw calcError('找不到可清除的计算记录',404)
    db.exec('BEGIN IMMEDIATE')
    let count
    try{
      const arg=JSON.stringify(ids)
      count=db.prepare('DELETE FROM calculations WHERE id IN (SELECT value FROM json_each(?))').run(arg).changes
      db.prepare('DELETE FROM execution_owners WHERE id IN (SELECT value FROM json_each(?))').run(arg)
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
    return json({ ok: true, deleted: count })
  })
  route('export', ['GET', 'HEAD'], async (request,headers) => {
    const url = new URL(request.url), record = getHistory(url.searchParams.get('id'))
    if(!(await permitted([record],'export',request,headers)).length)throw calcError('历史不可导出',403)
    const word = url.searchParams.get('type')==='docx'
    const buffer = calculationWorkbook(record,word), filename = `calculation-${record.id}.${word?'docx':'xlsx'}`
    const mime = word ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    if (url.searchParams.get('format') === 'base64') return json({ ok: true, filename, mime, base64: buffer.toString('base64') })
    return new Response(buffer, { headers: { 'content-type': mime, 'content-disposition': `attachment; filename="${filename}"` } })
  })
  const financialActor=mountFinanceFace(db, route, runtimeJson)
  return calculate
}
