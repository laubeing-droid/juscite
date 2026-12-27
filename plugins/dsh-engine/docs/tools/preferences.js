// 7 类中文文书偏好问卷（A7 用户输入门回环）与 runtime 回环 POST。
import { str } from '../shared/utils.js'
import { documentFactBoundary } from './legal-templates.js'

const DOCUMENT_TYPE_LABELS = {
  complaint: '起诉状/仲裁申请书', answer: '答辩状/反诉状', agency_opinion: '代理词/辩护词',
  legal_opinion: '法律意见书/备忘录', lawyer_letter: '律师函/催告函', contract: '合同/协议',
  judgment: '判决书/裁定书', unknown: '法律文书',
}

export async function runtimePost(path, body, { timeoutMs = 120_000 } = {}) {
  const base = str(process.env.JUSCITE_RUNTIME_URL)
  if (!base) throw new Error('runtime 回环地址不可用：JUSCITE_RUNTIME_URL 未设置（serve-entry 注入面缺失）')
  const headers = { 'content-type': 'application/json' }
  const token = str(process.env.JUSCITE_RUNTIME_TOKEN)
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(timeoutMs) })
  const json = await res.json().catch(() => null)
  return { status: res.status, body: json }
}

export function normalizeDocumentPreferenceType(raw) {
  const value = String(raw ?? '').toLowerCase().trim()
  if (value.includes('complaint') || value.includes('起诉') || value.includes('仲裁申请')) return 'complaint'
  if (value.includes('answer') || value.includes('答辩') || value.includes('反诉')) return 'answer'
  if (value.includes('agency') || value.includes('代理词') || value.includes('辩护词')) return 'agency_opinion'
  if (value.includes('opinion') || value.includes('memo') || value.includes('意见书') || value.includes('备忘录')) return 'legal_opinion'
  if (value.includes('letter') || value.includes('律师函') || value.includes('催告')) return 'lawyer_letter'
  if (value.includes('contract') || value.includes('合同') || value.includes('协议')) return 'contract'
  if (value.includes('judgment') || value.includes('判决') || value.includes('裁定')) return 'judgment'
  return 'unknown'
}

const opt = (label, description) => ({ label, description })
const q = (header, id, question, options) => ({ header, id, question, options })

const PREFERENCE_CATALOG = {
  complaint: [
    q('详细程度', 'verbosity', '您希望起诉状的详细程度如何?', [opt('简要版', '核心事实+主要诉讼请求,适合简单案件快速立案'), opt('标准版', '完整事实陈述、全部诉讼请求、主要法律依据'), opt('详细版', '含完整证据清单、类案索引、详细法律论证')]),
    q('语气风格', 'tone', '您希望起诉状的语气风格如何?', [opt('客观陈述', '平实叙述事实,不过度情绪化'), opt('适度强调', '在关键事实和法律点上适度强调我方立场'), opt('强硬主张', '明确有力地主张权利,强调对方违约/侵权严重性')]),
    q('证据呈现', 'evidence', '证据清单的呈现方式?', [opt('仅列名称', '仅列出证据名称和份数'), opt('附简要说明', '列明证据名称+简要证明目的'), opt('附详细说明', '列明证据名称+详细证明目的+页码标注')]),
  ],
  answer: [
    q('防御强度', 'defense_intensity', '您希望答辩状的防御强度如何?', [opt('温和回应', '承认部分事实,软化争议,保留协商空间'), opt('标准抗辩', '逐项反驳对方主张,提出我方事实和法律依据'), opt('强硬反击', '全面否认对方主张,并为反诉做准备')]),
    q('反诉意向', 'counterclaim', '是否需要在答辩中处理反诉?', [opt('不提反诉', '仅针对原告诉求进行答辩'), opt('保留反诉权利', '在答辩中声明保留另行提起反诉的权利'), opt('明确提出反诉', '在答辩状中直接提出反诉请求')]),
    q('焦点策略', 'focus_strategy', '您希望聚焦的答辩策略?', [opt('聚焦程序瑕疵', '重点指出管辖、主体、诉讼时效等程序问题'), opt('聚焦实体反驳', '重点针对事实认定和法律适用进行实体反驳'), opt('双轨并行', '程序和实体问题同时展开')]),
  ],
  agency_opinion: [
    q('论证深度', 'depth', '代理词的论证深度?', [opt('简明扼要', '庭审口头补充用,抓重点'), opt('标准书面代理词', '完整论证,适合提交法庭'), opt('深度学术论证', '结合理论、学说、比较法进行深度论证')]),
    q('案例引用', 'case_citation', '案例引用策略?', [opt('不引用案例', '仅依靠法律条文和事实论证'), opt('引用指导性案例', '引用最高人民法院指导性案例'), opt('类案+学术观点', '引用类案、学术观点和权威学说')]),
    q('价值衡量', 'value_balance', '除法律技术外,是否需要兼顾其他价值?', [opt('仅法律技术分析', '聚焦法律要件和证据分析'), opt('兼顾商业利益', '在分析中考虑商业影响和交易背景'), opt('兼顾社会影响', '适当考虑裁判的社会效果和公共利益')]),
  ],
  legal_opinion: [
    q('受众对象', 'audience', '这份法律意见书/备忘录的主要受众是谁?', [opt('内部法务', '专业术语,无需解释基础概念'), opt('业务团队', '简化法律分析,突出商业影响和可操作性'), opt('高管', '结论优先,极简分析,突出决策要点'), opt('外部监管', '合规导向,引用规范和标准')]),
    q('分析深度', 'depth', '分析深度要求?', [opt('结论优先', '1-2页,直接回答核心问题'), opt('标准分析', '5-10页,含背景+分析+结论'), opt('深度研究', '含比较法、立法沿革、全面类案检索')]),
    q('案例引用', 'case_citation', '是否需要引用案例?', [opt('不引用案例', '仅依靠法律条文分析'), opt('引用关键案例', '引用指导性案例或关键类案'), opt('全面类案检索', '进行较全面的类案检索并引用')]),
    q('行文形式', 'format', '行文形式偏好?', [opt('严格段落', '以段落形式行文,避免过多列表'), opt('允许适度结构化', '在保持段落为主的前提下允许层级标题和少量列表')]),
  ],
  lawyer_letter: [
    q('紧迫程度', 'urgency', '律师函的紧迫程度?', [opt('友好协商', '30日回复期,语气平和,强调协商解决'), opt('正式催告', '15日回复期,语气正式,明确法律后果'), opt('最后通牒', '7日回复期,语气强硬,明确将采取诉讼/仲裁')]),
    q('后果声明', 'consequence', '后果声明的强度?', [opt('温和提示法律风险', '提示对方可能面临的法律风险'), opt('明确声明将采取诉讼/仲裁', '明确告知逾期不回复将提起诉讼或仲裁'), opt('全面声明', '声明将采取诉讼、保全、执行等全部措施')]),
    q('和解空间', 'settlement', '是否保留和解空间?', [opt('保留协商空间', '在函件中表达愿意协商解决'), opt('附条件和解方案', '提出具体和解条件'), opt('不提及和解', '仅要求对方履行义务')]),
  ],
  contract: [
    q('风险倾向', 'risk_tendency', '合同条款的风险倾向?', [opt('平衡双方利益', '权利义务相对平衡,适合长期合作'), opt('偏向我方保护', '在关键条款上偏向保护我方利益'), opt('最大化我方权益', '尽可能争取对我方最有利的条款')]),
    q('条款密度', 'density', '合同条款的详细程度?', [opt('框架协议', '主要条款+原则性约定'), opt('标准详细合同', '完整条款,适合一般交易'), opt('超详细', '含定义、陈述保证、交割条件等详细条款')]),
    q('争议解决', 'dispute_resolution', '争议解决方式?', [opt('诉讼', '约定由我方所在地法院管辖'), opt('仲裁', '约定明确仲裁机构'), opt('先调解后诉讼', '约定先协商调解,不成再诉讼')]),
  ],
  judgment: [
    q('说理详略', 'reasoning', '裁判文书的说理详略?', [opt('简明', '争议不大案件,简要说理'), opt('标准', '常规说理,覆盖主要争点'), opt('充分', '疑难复杂案件,详细论证')]),
    q('案例引用', 'case_citation', '案例引用密度?', [opt('不引用', '仅依据法律条文裁判'), opt('指导性案例', '引用关键指导性案例'), opt('全面引用', '全面引用类案支持裁判')]),
    q('格式严格度', 'formality', '格式严格度?', [opt('严格法定', '严格遵循法院文书样式'), opt('教学演示', '可适当标注说明,用于学习展示')]),
  ],
  unknown: [
    q('详细程度', 'verbosity', '您希望文书的详细程度如何?', [opt('简要版', '抓住核心,简明扼要'), opt('标准版', '结构完整,论述充分'), opt('详细版', '内容详尽,论据完整')]),
    q('语气风格', 'tone', '您希望文书的语气风格如何?', [opt('客观平实', '平实叙述,避免过度渲染'), opt('适度强调', '在关键点上强调立场'), opt('明确有力', '清晰有力地表达主张')]),
    q('受众对象', 'audience', '文书主要面向谁?', [opt('专业人士', '使用专业术语,分析深入'), opt('业务方/客户', '通俗易懂,突出要点'), opt('司法机关', '规范严谨,符合提交要求')]),
  ],
}

export function documentPreferenceQuestions(documentType) {
  return PREFERENCE_CATALOG[documentType] ?? PREFERENCE_CATALOG.unknown
}

export async function requestDocumentPreferences(args, exec) {
  const threadId = str(exec?.threadId)
  if (!threadId) return { output: { error: 'no thread context for request_document_preferences (start a turn first)' }, isError: true }
  const documentType = normalizeDocumentPreferenceType(args?.documentType)
  const questions = documentPreferenceQuestions(documentType), label = DOCUMENT_TYPE_LABELS[documentType]
  const caseSummary = args?.caseSummary ? String(args.caseSummary).slice(0, 200) : ''
  const prompt = caseSummary ? `请确认 ${label} 的生成偏好(案情:${caseSummary})` : `请确认 ${label} 的生成偏好`
  let res
  try { res = await runtimePost('/v1/runtime/user-inputs/ask', { threadId, prompt, questions }) }
  catch (error) { return { output: { error: `user input ask failed (${error instanceof Error ? error.message : String(error)})` }, isError: true } }
  if (res.status !== 200) return { output: { error: `user input ask failed (${res.status}: ${res.body?.message ?? 'no message'})` }, isError: true }
  const resolution = res.body ?? {}, factBoundary = documentFactBoundary(args, documentType)
  return { output: { documentType, label, resolution, ...(factBoundary ? { factBoundary } : {}) }, ...(resolution.status === 'cancelled' ? { isError: true } : {}) }
}
