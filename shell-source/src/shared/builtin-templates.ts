/**
 * 内置法律文书模板数据正本（2026-11-25 自渲染端 legal-templates.ts 迁入）：
 * 主进程 main/template-library.ts 曾跨树 import 渲染端文件，运行时相对路径永不命中
 * 渲染端 bundle → 主进程启动即崩（大排期截图轮发现）。本文件=main 与渲染端共享正本，
 * 渲染端经 legal-templates.ts 重出口兼容；勿在渲染端再加数据。
 */

/**
 * 内置法律文书模板数据
 *
 * 分类：
 * - litigation: 诉讼文书（20个）
 * - non-litigation: 非诉文书（20个）
 *
 * 每个模板包含：id、名称(name)、分类(category)、简要描述(description)、
 * 模板字段结构(fields，用于AI辅助填写)
 */

export type TemplateCategory = 'litigation' | 'non-litigation' | 'custom'

export interface LegalTemplateField {
  /** 字段标识符 */
  id: string
  /** 字段名称（如"原告姓名"） */
  label: string
  /** 字段类型 */
  type: 'text' | 'textarea' | 'date' | 'select' | 'array'
  /** 提示文本 */
  placeholder?: string
  /** 选项（type=select时） */
  options?: string[]
  /** 是否必填 */
  required?: boolean
}

export interface LegalTemplate {
  /** 唯一标识 */
  id: string
  /** 模板名称 */
  name: string
  /** 分类 */
  category: TemplateCategory
  /** 简短描述 */
  description: string
  /** 模板内容（Markdown格式，包含 {{字段名}} 占位符） */
  content: string
  /** 需要填写的字段 */
  fields: LegalTemplateField[]
  /** 适用的法律依据 */
  legalBasis?: string[]
  /** 图标emoji */
  icon: string
  /** 是否保留了原始 DOCX，可按技术储备原型式导出 */
  hasSourceDocument?: boolean
}

const inferredFieldDefaults: Record<string, Omit<LegalTemplateField, 'id'>> = {
  originalRole: {
    label: '我方在原审中的诉讼地位',
    type: 'select',
    options: ['原审原告', '原审被告', '原审第三人', '一审申请人', '一审被申请人'],
    placeholder: '请选择我方原审地位',
    required: true
  },
  originalRole2: {
    label: '对方在原审中的诉讼地位',
    type: 'select',
    options: ['原审原告', '原审被告', '原审第三人', '一审申请人', '一审被申请人'],
    placeholder: '请选择对方原审地位',
    required: true
  },
  litigationRole: {
    label: '异议人在本案中的诉讼地位',
    type: 'select',
    options: ['原告', '被告', '第三人', '申请人', '被申请人'],
    placeholder: '请选择诉讼地位',
    required: true
  },
  originalCourt: {
    label: '原审法院',
    type: 'text',
    placeholder: '作出原审裁判的人民法院',
    required: true
  },
  originalCaseNumber: {
    label: '原审案号',
    type: 'text',
    placeholder: '如：（2026）沪0101民初123号',
    required: true
  },
  caseNumber: {
    label: '原审案号',
    type: 'text',
    placeholder: '如：（2026）沪0101民初123号',
    required: true
  },
  caseName: {
    label: '案由/案件名称',
    type: 'text',
    placeholder: '如：买卖合同纠纷',
    required: true
  },
  judgmentType: {
    label: '原审法律文书类型',
    type: 'select',
    options: ['判决', '裁定', '调解书'],
    placeholder: '请选择文书类型',
    required: true
  },
  qualityStandard: { label: '质量标准', type: 'textarea', placeholder: '质量要求、验收标准' },
  packagingStandard: { label: '包装标准', type: 'textarea', placeholder: '包装方式、运输保护要求' },
  signPlace: { label: '签订地点', type: 'text', placeholder: '合同签订地点' },
  otherTerms: { label: '其他约定', type: 'textarea', placeholder: '其他需要写入文书的事项' },
  defaultClause: { label: '违约责任', type: 'textarea', placeholder: '违约情形、责任承担方式' },
  laborProtection: { label: '劳动保护', type: 'textarea', placeholder: '劳动条件、职业危害防护等' },
  capitalContribution: { label: '出资情况', type: 'textarea', placeholder: '出资额、出资方式、实缴情况' },
  closingConditions: { label: '交割条件', type: 'textarea', placeholder: '交割前提、交割安排' },
  contributionDetails: { label: '出资明细', type: 'textarea', placeholder: '各合伙人出资方式与比例' },
  managementAuthority: { label: '事务执行权限', type: 'textarea', placeholder: '合伙事务执行与表决机制' },
  entryExitTerms: { label: '入伙退伙', type: 'textarea', placeholder: '入伙、退伙条件和程序' },
  dissolutionTerms: { label: '解散清算', type: 'textarea', placeholder: '解散事由和清算安排' },
  exceptions: { label: '例外事项', type: 'textarea', placeholder: '不属于保密义务的例外情形' },
  caseTitle: { label: '事项名称', type: 'text', placeholder: '律师函涉及的事项/案由' },
  legalConsequences: { label: '法律后果', type: 'textarea', placeholder: '未按函告履行可能承担的法律后果' },
  legalAnalysis: { label: '法律分析', type: 'textarea', placeholder: '主要法律分析意见' },
  ddMethod: { label: '尽调方法', type: 'textarea', placeholder: '资料审阅、访谈、公开查询等方法' },
  ddRiskAnalysis: { label: '风险分析', type: 'textarea', placeholder: '重点风险及影响分析' },
  financeClause: { label: '财务会计制度', type: 'textarea', placeholder: '财务、会计、利润分配规则' },
  mergerClause: { label: '合并分立解散', type: 'textarea', placeholder: '合并、分立、解散、清算规则' },
  marriageDate: { label: '结婚日期', type: 'date' },
  marriagePlace: { label: '结婚登记地', type: 'text', placeholder: '登记机关/登记地' },
  testatorId: { label: '遗嘱人身份证号', type: 'text', placeholder: '身份证号码' },
  testatorAddress: { label: '遗嘱人住址', type: 'text', placeholder: '经常居住地/户籍地址' },
  copies: { label: '遗嘱份数', type: 'text', placeholder: '遗嘱正本、副本份数' },
  holder: { label: '遗嘱保管人', type: 'text', placeholder: '保管人姓名/机构' },
  witness: { label: '见证人', type: 'textarea', placeholder: '见证人身份信息' },
  revocationTerms: { label: '撤销条件', type: 'textarea', placeholder: '赠与撤销或解除条件' },
  paymentTerms: { label: '付款安排', type: 'textarea', placeholder: '付款金额、期限、方式' },
  releaseClause: { label: '权利义务结清', type: 'textarea', placeholder: '互不追究、放弃权利等约定' }
}

function labelFromPlaceholder(id: string): string {
  return id.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase())
}

export function withInferredTemplateFields(template: LegalTemplate): LegalTemplate {
  const knownIds = new Set(template.fields.map((field) => field.id))
  // `?? ''` is type-level only (main tsconfig compiles this data module under
  // noUncheckedIndexedAccess; #122 步7 template-library imports it) — the regex
  // group always matches, so match[1] is a string at runtime.
  // 占位符词面不限 ASCII：docs 正本 body 占位符已中文化（seed 民事起诉状
  // {{当事人}}/{{案由}}…），此处与 docs 抽取面 placeholderPattern
  // （plugins/dsh-engine/docs/index.js）同一 `[^{}\n]+?` 语义——docs 能抽取的
  // 占位符渲染端必须能推断回字段，否则读回面 fields=[] 的重建管道整面丢失
  //（#208：民事起诉状选中后 0 项信息）。
  const placeholders = [...template.content.matchAll(/\{\{\s*([^{}\n]+?)\s*\}\}/g)]
    .map((match) => match[1] ?? '')
    .filter((id, index, all) => all.indexOf(id) === index && !knownIds.has(id))

  if (placeholders.length === 0) return template

  const inferred = placeholders.map((id): LegalTemplateField => ({
    id,
    ...(inferredFieldDefaults[id] ?? {
      label: labelFromPlaceholder(id),
      type: 'textarea',
      placeholder: '请填写该占位字段'
    })
  }))

  return {
    ...template,
    fields: [...template.fields, ...inferred]
  }
}

type RawFieldTuple = [string, string, LegalTemplateField['type'], (string | null)?, (0 | 1 | null)?, string[]?]
type RawTemplateRow = [string, string, TemplateCategory, string, string, string[] | null, RawFieldTuple[], string]

function decodeTemplate([id, name, category, description, icon, legalBasis, fields, content]: RawTemplateRow): LegalTemplate {
  return {
    id, name, category, description, icon,
    ...(legalBasis !== null ? { legalBasis } : {}),
    fields: fields.map(([fid, label, type, placeholder, required, options]) => ({
      id: fid, label, type,
      ...(placeholder != null ? { placeholder } : {}),
      ...(options ? { options } : {}),
      ...(required != null ? { required: required === 1 } : {}),
    })),
    content,
  }
}

const RAW_BUILTIN_TEMPLATES: RawTemplateRow[] = [
  ["civil-complaint","民事起诉状","litigation","公民、法人或其他组织向人民法院提起民事诉讼时使用的法律文书","⚖️",["《中华人民共和国民事诉讼法》第一百二十二条","《中华人民共和国民法典》"],[["plaintiff","原告信息","textarea","姓名/名称、性别、出生年月、民族、住址、联系方式等",1],["defendant","被告信息","textarea","姓名/名称、性别、出生年月、住址、联系方式等",1],["legalRepresentative","法定代表人（如有）","text","姓名、职务"],["claims","诉讼请求","textarea","请逐项列明诉讼请求",1],["facts","事实与理由","textarea","详细描述案件事实和法律依据",1],["evidence","证据清单","textarea","列出证据名称、来源及证明目的"],["court","管辖法院","text","XX市XX区人民法院",1],["date","起诉日期","date",null,1]],"# 民事起诉状\n\n**原告：** {{plaintiff}}\n\n**被告：** {{defendant}}\n\n{{legalRepresentative}}\n\n## 诉讼请求\n\n{{claims}}\n\n## 事实与理由\n\n{{facts}}\n\n## 证据清单\n\n{{evidence}}\n\n此致\n\n{{court}}\n\n**具状人：** {{plaintiff}}\n**日期：** {{date}}\n\n---\n> 附：本起诉状副本__份\n> 证据材料__份\n"],
  ["civil-defense","民事答辩状","litigation","被告针对原告的起诉状进行答辩的法律文书","📝",["《中华人民共和国民事诉讼法》第一百二十八条"],[["respondent","答辩人信息","textarea","姓名/名称、住址、联系方式等",1],["plaintiffInfo","被答辩人（原告）","text","姓名/名称",1],["caseCause","案由","text","如：买卖合同纠纷",1],["defenseOpinion","答辩意见","textarea","针对原告起诉状的事实和理由逐项答辩",1],["evidence","证据材料","textarea","支持答辩意见的证据"],["court","审理法院","text","XX市XX区人民法院",1],["date","提交日期","date",null,1]],"# 民事答辩状\n\n**答辩人（被告）：** {{respondent}}\n\n**被答辩人（原告）：** {{plaintiffInfo}}\n\n**案由：** {{caseCause}}\n\n## 答辩意见\n\n{{defenseOpinion}}\n\n## 证据材料\n\n{{evidence}}\n\n此致\n\n{{court}}\n\n**答辩人：** {{respondent}}\n**日期：** {{date}}\n"],
  ["civil-appeal","民事上诉状","litigation","当事人不服一审判决，向上一级人民法院提起上诉的法律文书","⬆️",["《中华人民共和国民事诉讼法》第一百七十一条、第一百七十二条"],[["appellant","上诉人信息","textarea","姓名/名称、住址、联系方式",1],["appellee","被上诉人信息","textarea","姓名/名称、住址、联系方式",1],["originalCase","原审案件","textarea","原审法院、案号、案由",1],["appealRequest","上诉请求","textarea","明确上诉请求",1],["appealReason","上诉理由","textarea","针对一审判决认定事实、适用法律等方面的问题",1],["appealCourt","上诉法院","text","XX市中级人民法院",1],["date","上诉日期","date",null,1]],"# 民事上诉状\n\n**上诉人（原审{{originalRole}}）：** {{appellant}}\n\n**被上诉人（原审{{originalRole2}}）：** {{appellee}}\n\n**上诉因不服{{originalCourt}}（{{originalCaseNumber}}）号民事判决，现提出上诉。**\n\n## 上诉请求\n\n{{appealRequest}}\n\n## 上诉理由\n\n{{appealReason}}\n\n此致\n\n{{appealCourt}}\n\n**上诉人：** {{appellant}}\n**日期：** {{date}}\n\n---\n> 附：本上诉状副本__份\n"],
  ["civil-counterclaim","民事反诉状","litigation","被告在诉讼过程中针对原告提出相反诉讼请求的法律文书","🔄",["《中华人民共和国民事诉讼法》第五十一条、第一百四十三条"],[["counterclaimant","反诉人（本诉被告）","textarea","姓名/名称、住址、联系方式",1],["counterclaimed","被反诉人（本诉原告）","textarea","姓名/名称、住址、联系方式",1],["originalCase","本诉案由及案号","text","本诉案由及案号",1],["counterclaimRequest","反诉请求","textarea","反诉的具体请求事项",1],["counterclaimFacts","反诉事实与理由","textarea","支持反诉请求的事实和法律依据",1],["court","受理法院","text","XX市XX区人民法院",1],["date","提交日期","date",null,1]],"# 民事反诉状\n\n**反诉人（本诉被告）：** {{counterclaimant}}\n\n**被反诉人（本诉原告）：** {{counterclaimed}}\n\n**本诉案由：** {{originalCase}}\n\n## 反诉请求\n\n{{counterclaimRequest}}\n\n## 反诉事实与理由\n\n{{counterclaimFacts}}\n\n此致\n\n{{court}}\n\n**反诉人：** {{counterclaimant}}\n**日期：** {{date}}\n"],
  ["civil-retrial","民事再审申请书","litigation","当事人对已生效判决、裁定不服，申请再审的法律文书","🔍",["《中华人民共和国民事诉讼法》第二百一十条、第二百一十一条"],[["applicant","申请人信息","textarea","姓名/名称、住址、联系方式",1],["opponent","被申请人信息","textarea","姓名/名称、住址、联系方式",1],["judgmentDetails","原审判决情况","textarea","原审法院、案号、判决时间、判决结果",1],["retrialGrounds","法定再审事由","textarea","符合民事诉讼法第二百一十一条规定的具体情形",1],["retrialRequest","再审请求","textarea","具体的再审请求",1],["factsReasons","事实与理由","textarea","详细阐述再审事由",1],["court","受理法院","text","XX高级人民法院/最高人民法院",1],["date","申请日期","date",null,1]],"# 民事再审申请书\n\n**申请再审人（原审{{originalRole}}）：** {{applicant}}\n\n**被申请人（原审{{originalRole2}}）：** {{opponent}}\n\n**申请再审人因与被申请人{{caseName}}纠纷一案，不服{{court}}{{caseNumber}}号民事{{judgmentType}}，现提出再审申请。**\n\n## 再审请求\n\n{{retrialRequest}}\n\n## 法定再审事由\n\n{{retrialGrounds}}\n\n## 事实与理由\n\n{{factsReasons}}\n\n此致\n\n{{court}}\n\n**申请人：** {{applicant}}\n**日期：** {{date}}\n"],
  ["civil-enforcement","民事强制执行申请书","litigation","胜诉当事人申请法院强制执行已生效法律文书的法律文书","💪",["《中华人民共和国民事诉讼法》第二百四十六条","《中华人民共和国民事诉讼法》第二百四十七条"],[["applicant","申请执行人","textarea","姓名/名称、住址、联系方式",1],["enforcementDefendant","被执行人","textarea","姓名/名称、住址、联系方式",1],["enforcementBasis","执行依据","textarea","生效法律文书名称、案号、作出法院",1],["enforcementItems","执行事项","textarea","具体的执行内容",1],["propertyInfo","被执行人财产线索","textarea","已知的财产信息"],["court","管辖法院","text","第一审人民法院或同级的被执行财产所在地法院",1],["date","申请日期","date",null,1]],"# 强制执行申请书\n\n**申请执行人：** {{applicant}}\n\n**被执行人：** {{enforcementDefendant}}\n\n**执行依据：** {{enforcementBasis}}\n\n## 执行请求\n\n{{enforcementItems}}\n\n## 被执行人财产线索\n\n{{propertyInfo}}\n\n此致\n\n{{court}}\n\n**申请执行人：** {{applicant}}\n**日期：** {{date}}\n"],
  ["property-preservation","财产保全申请书","litigation","当事人向法院申请采取财产保全措施的法律文书","🔒",["《中华人民共和国民事诉讼法》第一百零三条、第一百零四条"],[["applicant","申请人","textarea","姓名/名称、住址、联系方式",1],["respondent","被申请人","textarea","姓名/名称、住址、联系方式",1],["preservationRequest","保全请求","textarea","请求保全的财产范围、金额",1],["preservationReason","保全理由","textarea","说明不保全可能造成的损害",1],["propertyDetails","财产线索","textarea","被保全财产的具体信息",1],["security","担保信息","textarea","提供的担保方式及金额",1],["court","受理法院","text","XX市XX区人民法院",1],["date","申请日期","date",null,1]],"# 财产保全申请书\n\n**申请人：** {{applicant}}\n\n**被申请人：** {{respondent}}\n\n## 保全请求\n\n{{preservationRequest}}\n\n## 保全理由\n\n{{preservationReason}}\n\n## 财产线索\n\n{{propertyDetails}}\n\n## 担保\n\n{{security}}\n\n此致\n\n{{court}}\n\n**申请人：** {{applicant}}\n**日期：** {{date}}\n"],
  ["evidence-preservation","证据保全申请书","litigation","当事人在诉讼前或诉讼中申请法院保全证据的法律文书","📋",["《中华人民共和国民事诉讼法》第八十四条"],[["applicant","申请人","textarea","姓名/名称、住址、联系方式",1],["opponent","对方当事人","textarea","姓名/名称、住址、联系方式",1],["evidenceDetails","申请保全的证据","textarea","证据名称、种类、数量、存放地点",1],["preservationPurpose","保全目的","textarea","保全证据所要证明的事实",1],["urgencyReason","紧急原因","textarea","证据可能灭失或以后难以取得的原因",1],["court","受理法院","text","XX市XX区人民法院",1],["date","申请日期","date",null,1]],"# 证据保全申请书\n\n**申请人：** {{applicant}}\n\n**对方当事人：** {{opponent}}\n\n## 申请保全的证据\n\n{{evidenceDetails}}\n\n## 保全目的\n\n{{preservationPurpose}}\n\n## 紧急原因\n\n{{urgencyReason}}\n\n此致\n\n{{court}}\n\n**申请人：** {{applicant}}\n**日期：** {{date}}\n"],
  ["preliminary-execution","先予执行申请书","litigation","当事人在判决前申请法院责令对方先行给付的法律文书","⏩",["《中华人民共和国民事诉讼法》第一百零九条、第一百一十条"],[["applicant","申请人","textarea","姓名/名称、住址、联系方式",1],["respondent","被申请人","textarea","姓名/名称、住址、联系方式",1],["applicationScope","申请先予执行的范围","textarea","具体请求先予执行的金额或物品",1],["applicationReason","事实与理由","textarea","说明符合先予执行的条件",1],["court","受理法院","text","XX市XX区人民法院",1],["date","申请日期","date",null,1]],"# 先予执行申请书\n\n**申请人：** {{applicant}}\n\n**被申请人：** {{respondent}}\n\n## 申请先予执行的事项\n\n{{applicationScope}}\n\n## 事实与理由\n\n{{applicationReason}}\n\n此致\n\n{{court}}\n\n**申请人：** {{applicant}}\n**日期：** {{date}}\n"],
  ["jurisdiction-objection","管辖权异议申请书","litigation","当事人认为受理法院无管辖权时提出的异议申请","📍",["《中华人民共和国民事诉讼法》第一百三十条"],[["objector","异议人","textarea","姓名/名称、住址、联系方式",1],["caseInfo","案号及案由","text","案号、案由",1],["objectionReason","管辖权异议理由","textarea","说明本院无管辖权的法律依据",1],["proposedCourt","建议移送法院","text","XX市XX区人民法院",1],["date","提交日期","date",null,1]],"# 管辖权异议申请书\n\n**异议人（{{litigationRole}}）：** {{objector}}\n\n**案号：** {{caseInfo}}\n\n## 管辖权异议\n\n{{objectionReason}}\n\n综上，异议人认为{{originalCourt}}对本案不具有管辖权，请求依法将本案移送至{{proposedCourt}}审理。\n\n此致\n\n{{originalCourt}}\n\n**异议人：** {{objector}}\n**日期：** {{date}}\n"],
  ["criminal-private-prosecution","刑事自诉状","litigation","被害人或其法定代理人直接向法院提起刑事自诉的法律文书","🔨",["《中华人民共和国刑事诉讼法》第二百一十条","《中华人民共和国刑法》"],[["privateProsecutor","自诉人信息","textarea","姓名、性别、出生年月、民族、住址、联系方式",1],["criminalDefendant","被告人信息","textarea","姓名、性别、出生年月、住址、联系方式",1],["criminalCharge","案由（指控罪名）","text","如：故意伤害罪、侮辱罪等",1],["criminalRequest","诉讼请求","textarea","依法追究被告人刑事责任的请求",1],["criminalFacts","犯罪事实","textarea","详细描述犯罪时间、地点、手段、情节、后果",1],["criminalEvidence","证据清单","textarea","列出证据名称、来源、证明内容",1],["criminalCourt","管辖法院","text","XX市XX区人民法院",1],["date","提交日期","date",null,1]],"# 刑事自诉状\n\n**自诉人：** {{privateProsecutor}}\n\n**被告人：** {{criminalDefendant}}\n\n**案由：** {{criminalCharge}}\n\n## 诉讼请求\n\n{{criminalRequest}}\n\n## 事实与理由\n\n{{criminalFacts}}\n\n## 证据清单\n\n{{criminalEvidence}}\n\n此致\n\n{{criminalCourt}}\n\n**自诉人：** {{privateProsecutor}}\n**日期：** {{date}}\n"],
  ["criminal-incidental-civil","刑事附带民事起诉状","litigation","刑事案件的被害人因被告人的犯罪行为遭受物质损失而提起附带民事诉讼的法律文书","💰",["《中华人民共和国刑事诉讼法》第一百零一条"],[["civilPlaintiff","附带民事诉讼原告人","textarea","姓名、性别、出生年月、住址、联系方式",1],["civilDefendant","附带民事诉讼被告人","textarea","姓名、住址、联系方式",1],["criminalCase","刑事案件情况","text","案号、涉嫌罪名",1],["civilClaims","民事赔偿请求","textarea","具体的赔偿项目和金额",1],["civilFacts","事实与理由","textarea","被告人的犯罪行为与损失之间的因果关系",1],["lossEvidence","损失证据","textarea","医疗费、误工费等损失证明",1],["court","受理法院","text","XX市XX区人民法院",1],["date","提交日期","date",null,1]],"# 刑事附带民事起诉状\n\n**附带民事诉讼原告人：** {{civilPlaintiff}}\n\n**附带民事诉讼被告人：** {{civilDefendant}}\n\n**刑事案件：** {{criminalCase}}\n\n## 诉讼请求\n\n{{civilClaims}}\n\n## 事实与理由\n\n{{civilFacts}}\n\n## 证据清单\n\n{{lossEvidence}}\n\n此致\n\n{{court}}\n\n**附带民事诉讼原告人：** {{civilPlaintiff}}\n**日期：** {{date}}\n"],
  ["criminal-appeal","刑事上诉状","litigation","刑事被告人不服一审判决，向上一级法院提起上诉的法律文书","⬆️",["《中华人民共和国刑事诉讼法》第二百二十七条、第二百三十条"],[["criminalAppellant","上诉人（被告人）","textarea","姓名、性别、出生年月、现羁押场所",1],["originalJudgment","原审判决","text","原审法院、案号、判决结果",1],["appealGrounds","上诉理由","textarea","事实认定、法律适用、量刑等方面的理由",1],["appealClaims","上诉请求","textarea","明确的上诉请求",1],["appealCourt","上诉法院","text","XX市中级人民法院",1],["date","提交日期","date",null,1]],"# 刑事上诉状\n\n**上诉人（被告人）：** {{criminalAppellant}}\n\n**上诉因不服{{originalCourt}}（{{originalCaseNumber}}）号刑事{{judgmentType}}，现提起上诉。**\n\n## 上诉理由\n\n{{appealGrounds}}\n\n## 上诉请求\n\n{{appealClaims}}\n\n此致\n\n{{appealCourt}}\n\n**上诉人：** {{criminalAppellant}}\n**日期：** {{date}}\n"],
  ["criminal-petition","刑事申诉状","litigation","当事人对已生效刑事判决不服，向法院或检察院提出申诉的法律文书","📄",["《中华人民共和国刑事诉讼法》第二百五十二条"],[["petitioner","申诉人","textarea","姓名、性别、出生年月、住址",1],["targetJudgment","申诉针对的判决","text","作出法院、案号",1],["petitionGrounds","申诉理由","textarea","新证据、事实认定错误、法律适用错误等",1],["petitionRequest","申诉请求","textarea","具体的申诉请求",1],["newEvidence","新证据（如有）","textarea","足以推翻原判决的新证据"],["targetAuthority","受理机关","text","XX人民法院/XX人民检察院",1],["date","提交日期","date",null,1]],"# 刑事申诉状\n\n**申诉人：** {{petitioner}}\n\n**申诉人因{{caseName}}一案，不服{{originalCourt}}（{{originalCaseNumber}}）号刑事{{judgmentType}}，现提出申诉。**\n\n## 申诉请求\n\n{{petitionRequest}}\n\n## 申诉理由\n\n{{petitionGrounds}}\n\n## 新证据\n\n{{newEvidence}}\n\n此致\n\n{{targetAuthority}}\n\n**申诉人：** {{petitioner}}\n**日期：** {{date}}\n"],
  ["admin-complaint","行政起诉状","litigation","公民、法人或其他组织不服行政机关行政行为而向法院提起行政诉讼的法律文书","🏛️",["《中华人民共和国行政诉讼法》第四十九条","《中华人民共和国行政诉讼法》第十二条"],[["adminPlaintiff","原告信息","textarea","姓名/名称、住址、联系方式",1],["adminDefendant","被告（行政机关）","text","行政机关名称、住所",1],["adminAct","被诉行政行为","textarea","具体行政行为的名称、文号、内容",1],["adminClaims","诉讼请求","textarea","撤销行政行为、确认违法、赔偿等",1],["adminFacts","事实与理由","textarea","行政行为违法的事实和法律依据",1],["adminCourt","管辖法院","text","XX市XX区人民法院",1],["date","提交日期","date",null,1]],"# 行政起诉状\n\n**原告：** {{adminPlaintiff}}\n\n**被告：** {{adminDefendant}}\n\n**被诉行政行为：** {{adminAct}}\n\n## 诉讼请求\n\n{{adminClaims}}\n\n## 事实与理由\n\n{{adminFacts}}\n\n此致\n\n{{adminCourt}}\n\n**原告：** {{adminPlaintiff}}\n**日期：** {{date}}\n"],
  ["admin-defense","行政答辩状","litigation","作为被告的行政机关针对行政诉讼起诉状进行答辩的法律文书","📝",["《中华人民共和国行政诉讼法》第六十七条"],[["adminRespondent","答辩机关","text","行政机关名称",1],["adminPlaintiffName","原告","text","原告姓名/名称",1],["contestedAct","被诉行政行为","text","行政行为名称及文号",1],["adminDefense","答辩意见","textarea","行政行为的合法性依据",1],["adminEvidence","证据材料","textarea","证明行政行为合法的事实和法律依据",1],["court","审理法院","text","XX市XX区人民法院",1],["date","提交日期","date",null,1]],"# 行政答辩状\n\n**答辩机关：** {{adminRespondent}}\n\n**原告：** {{adminPlaintiffName}}\n\n**被诉行政行为：** {{contestedAct}}\n\n## 答辩意见\n\n{{adminDefense}}\n\n## 证据材料\n\n{{adminEvidence}}\n\n此致\n\n{{court}}\n\n**答辩机关：** {{adminRespondent}}\n**日期：** {{date}}\n"],
  ["admin-appeal","行政上诉状","litigation","行政诉讼当事人不服一审判决，向上一级法院提起上诉的法律文书","⬆️",["《中华人民共和国行政诉讼法》第八十五条"],[["adminAppellant","上诉人","textarea","姓名/名称、住址、联系方式",1],["adminAppellee","被上诉人","textarea","姓名/名称、住址、联系方式",1],["adminOriginalCase","原审案件","text","原审法院、案号、判决结果",1],["adminAppealRequest","上诉请求","textarea","明确的上诉请求",1],["adminAppealReason","上诉理由","textarea","一审认定事实或适用法律错误",1],["adminAppealCourt","上诉法院","text","XX市中级人民法院/XX高级人民法院",1],["date","提交日期","date",null,1]],"# 行政上诉状\n\n**上诉人（原审{{originalRole}}）：** {{adminAppellant}}\n\n**被上诉人（原审{{originalRole2}}）：** {{adminAppellee}}\n\n**上诉因不服{{originalCourt}}（{{originalCaseNumber}}）号行政判决，现提起上诉。**\n\n## 上诉请求\n\n{{adminAppealRequest}}\n\n## 上诉理由\n\n{{adminAppealReason}}\n\n此致\n\n{{adminAppealCourt}}\n\n**上诉人：** {{adminAppellant}}\n**日期：** {{date}}\n"],
  ["admin-petition","行政诉讼申请书","litigation","当事人向行政机关或法院就特定行政事项提出申请的法律文书","📋",["《中华人民共和国行政诉讼法》","《中华人民共和国行政许可法》"],[["adminApplicant","申请人","textarea","姓名/名称、住址、联系方式",1],["targetAgency","被申请机关","text","行政机关名称",1],["applicationMatter","申请事项","textarea","具体的申请内容",1],["applicationBasis","事实与法律依据","textarea","申请所依据的事实和法律",1],["attachment","附件材料","textarea","支持申请的材料清单"],["date","提交日期","date",null,1]],"# 行政诉讼申请书\n\n**申请人：** {{adminApplicant}}\n\n**被申请机关：** {{targetAgency}}\n\n## 申请事项\n\n{{applicationMatter}}\n\n## 事实与法律依据\n\n{{applicationBasis}}\n\n## 附件材料\n\n{{attachment}}\n\n**申请人：** {{adminApplicant}}\n**日期：** {{date}}\n"],
  ["state-compensation","国家赔偿申请书","litigation","公民因国家机关及其工作人员违法行使职权造成损害而申请国家赔偿的法律文书","🇨🇳",["《中华人民共和国国家赔偿法》第十二条、第十三条"],[["compensationApplicant","赔偿请求人","textarea","姓名/名称、住址、联系方式",1],["compensationAgency","赔偿义务机关","text","机关名称",1],["illegalAct","违法侵权行为","textarea","侵权行为的时间、经过、结果",1],["compensationClaim","赔偿请求","textarea","赔偿方式及具体金额",1],["compensationBasis","事实与法律依据","textarea","损害与国家侵权行为之间的因果关系",1],["supportingDocs","证明材料","textarea","相关证据材料清单"],["date","提交日期","date",null,1]],"# 国家赔偿申请书\n\n**赔偿请求人：** {{compensationApplicant}}\n\n**赔偿义务机关：** {{compensationAgency}}\n\n## 违法侵权行为\n\n{{illegalAct}}\n\n## 赔偿请求\n\n{{compensationClaim}}\n\n## 事实与法律依据\n\n{{compensationBasis}}\n\n## 证明材料\n\n{{supportingDocs}}\n\n此致\n\n{{compensationAgency}}\n\n**赔偿请求人：** {{compensationApplicant}}\n**日期：** {{date}}\n"],
  ["withdraw-complaint","撤回起诉申请书","litigation","原告在法院作出判决前申请撤回起诉的法律文书","↩️",["《中华人民共和国民事诉讼法》第一百四十八条"],[["withdrawApplicant","申请人（原告）","textarea","姓名/名称、住址、联系方式",1],["withdrawCase","案件信息","text","案号、案由",1],["withdrawReason","撤回起诉的理由","textarea","如：双方已达成和解等",1],["court","受理法院","text","XX市XX区人民法院",1],["date","提交日期","date",null,1]],"# 撤回起诉申请书\n\n**申请人（原告）：** {{withdrawApplicant}}\n\n**案号：** {{withdrawCase}}\n\n## 撤回起诉的理由\n\n{{withdrawReason}}\n\n综上，申请人申请撤回起诉，请予批准。\n\n此致\n\n{{court}}\n\n**申请人：** {{withdrawApplicant}}\n**日期：** {{date}}\n"],
  ["sales-contract","买卖合同","non-litigation","出卖人转移标的物所有权于买受人，买受人支付价款的合同","📦",["《中华人民共和国民法典》第五百九十五条至第六百四十七条"],[["seller","出卖人（甲方）","textarea","名称/姓名、统一社会信用代码/身份证号、地址",1],["buyer","买受人（乙方）","textarea","名称/姓名、统一社会信用代码/身份证号、地址",1],["productName","标的物名称","text","产品/商品名称",1],["productSpec","规格型号","text","规格、型号、质量标准",1],["quantity","数量","text","数量及计量单位",1],["price","单价/总价","text","单价、总价款（人民币）",1],["deliveryTerms","交货条款","textarea","交货时间、地点、方式",1],["paymentTerms","付款条款","textarea","付款方式、期限",1],["inspection","验收条款","textarea","验收标准、期限",1],["breach","违约责任","textarea","违约金计算方式"],["dispute","争议解决","textarea","仲裁或诉讼管辖"],["signDate","签订日期","date",null,1]],"# 买卖合同\n\n**出卖人（甲方）：** {{seller}}\n**买受人（乙方）：** {{buyer}}\n\n根据《中华人民共和国民法典》及相关法律法规，甲乙双方经平等协商，就产品买卖事宜达成如下协议：\n\n## 第一条 标的物\n\n| 名称 | 规格型号 | 数量 | 单价 | 总价 |\n|------|---------|------|------|------|\n| {{productName}} | {{productSpec}} | {{quantity}} | | {{price}} |\n\n## 第二条 质量要求\n\n{{qualityStandard}}\n\n## 第三条 包装标准\n\n{{packagingStandard}}\n\n## 第四条 交货\n\n{{deliveryTerms}}\n\n## 第五条 验收\n\n{{inspection}}\n\n## 第六条 付款\n\n{{paymentTerms}}\n\n## 第七条 违约责任\n\n{{breach}}\n\n## 第八条 争议解决\n\n{{dispute}}\n\n## 第九条 其他约定\n\n{{otherTerms}}\n\n**甲方（盖章）：** {{seller}}\n**乙方（盖章）：** {{buyer}}\n\n**签订日期：** {{signDate}}\n**签订地点：** {{signPlace}}\n"],
  ["lease-contract","租赁合同","non-litigation","出租人将租赁物交付承租人使用、收益，承租人支付租金的合同","🏠",["《中华人民共和国民法典》第七百零三条至第七百三十四条"],[["lessor","出租人（甲方）","textarea","姓名/名称、身份证号、联系方式",1],["lessee","承租人（乙方）","textarea","姓名/名称、身份证号、联系方式",1],["property","租赁物","textarea","坐落位置、面积、用途",1],["leaseTerm","租赁期限","text","起止日期",1],["rent","租金及支付方式","textarea","租金金额、支付周期、支付方式",1],["deposit","押金","text","押金金额",1],["maintenance","维修责任","textarea","维修责任划分"],["signDate","签订日期","date",null,1]],"# 租赁合同\n\n**出租人（甲方）：** {{lessor}}\n**承租人（乙方）：** {{lessee}}\n\n根据《中华人民共和国民法典》，甲乙双方就房屋/设备租赁事宜达成如下协议：\n\n## 第一条 租赁物\n\n{{property}}\n\n## 第二条 租赁期限\n\n{{leaseTerm}}\n\n## 第三条 租金\n\n{{rent}}\n\n## 第四条 押金\n\n{{deposit}}\n\n## 第五条 维修责任\n\n{{maintenance}}\n\n## 第六条 其他约定\n\n{{otherTerms}}\n\n**甲方：** {{lessor}}\n**乙方：** {{lessee}}\n\n**签订日期：** {{signDate}}\n"],
  ["loan-contract","借款合同","non-litigation","借款人向贷款人借款，到期返还借款并支付利息的合同","💰",["《中华人民共和国民法典》第六百六十七条至第六百八十条"],[["lender","出借人（甲方）","textarea","姓名/名称、身份证号/统一社会信用代码",1],["borrower","借款人（乙方）","textarea","姓名/名称、身份证号/统一社会信用代码",1],["loanAmount","借款金额","text","人民币（大写）",1],["loanTerm","借款期限","text","起止日期",1],["interestRate","利率","text","年利率/月利率",1],["repayment","还款方式","textarea","到期一次性还本付息/分期还款等",1],["guarantee","担保方式","textarea","保证、抵押、质押等担保方式"],["signDate","签订日期","date",null,1]],"# 借款合同\n\n**出借人（甲方）：** {{lender}}\n**借款人（乙方）：** {{borrower}}\n\n根据《中华人民共和国民法典》及相关法律法规，双方就借款事宜达成如下协议：\n\n## 第一条 借款金额\n\n甲方同意向乙方出借人民币（大写）{{loanAmount}}元整。\n\n## 第二条 借款期限\n\n{{loanTerm}}\n\n## 第三条 利率\n\n{{interestRate}}\n\n## 第四条 还款方式\n\n{{repayment}}\n\n## 第五条 担保\n\n{{guarantee}}\n\n## 第六条 违约责任\n\n{{defaultClause}}\n\n**甲方：** {{lender}}\n**乙方：** {{borrower}}\n\n**签订日期：** {{signDate}}\n"],
  ["labor-contract","劳动合同","non-litigation","用人单位与劳动者确立劳动关系、明确双方权利义务的协议","👔",["《中华人民共和国劳动法》","《中华人民共和国劳动合同法》第十七条"],[["employer","用人单位","textarea","名称、住所、法定代表人",1],["employee","劳动者","textarea","姓名、性别、身份证号、住址",1],["position","工作岗位","text","岗位名称",1],["workplace","工作地点","text","工作地址",1],["contractTerm","合同期限","text","固定期限/无固定期限/以完成一定工作为期限",1],["workingHours","工作时间","text","标准工时制/综合计算工时制/不定时工作制",1],["salary","劳动报酬","textarea","工资标准、支付方式、发放日",1],["socialInsurance","社会保险","text","五险一金缴纳情况",1],["signDate","签订日期","date",null,1]],"# 劳动合同\n\n**用人单位（甲方）：** {{employer}}\n**劳动者（乙方）：** {{employee}}\n\n根据《中华人民共和国劳动法》《中华人民共和国劳动合同法》及相关法律法规，甲乙双方经平等协商一致，自愿签订本合同。\n\n## 第一条 劳动合同期限\n\n{{contractTerm}}\n\n## 第二条 工作内容和工作地点\n\n**工作岗位：** {{position}}\n**工作地点：** {{workplace}}\n\n## 第三条 工作时间和休息休假\n\n{{workingHours}}\n\n## 第四条 劳动报酬\n\n{{salary}}\n\n## 第五条 社会保险和福利待遇\n\n{{socialInsurance}}\n\n## 第六条 劳动保护\n\n{{laborProtection}}\n\n**甲方（盖章）：** {{employer}}\n**乙方（签字）：** {{employee}}\n\n**签订日期：** {{signDate}}\n"],
  ["equity-transfer","股权转让协议","non-litigation","股东将其持有的公司股权转让给受让方的法律文件","📊",["《中华人民共和国公司法》第七十一条","《中华人民共和国民法典》合同编"],[["transferor","转让方（甲方）","textarea","姓名/名称、身份证号/统一社会信用代码",1],["transferee","受让方（乙方）","textarea","姓名/名称、身份证号/统一社会信用代码",1],["companyName","目标公司名称","text","公司全称",1],["transferEquity","转让股权","text","出资额、持股比例",1],["transferPrice","转让价款","text","价款金额（人民币）",1],["paymentSchedule","支付安排","textarea","付款时间、方式",1],["representations","陈述与保证","textarea","双方的陈述与保证条款"],["signDate","签订日期","date",null,1]],"# 股权转让协议\n\n**转让方（甲方）：** {{transferor}}\n**受让方（乙方）：** {{transferee}}\n\n**目标公司：** {{companyName}}\n\n## 第一条 股权转让\n\n甲方同意将其持有的{{companyName}}{{transferEquity}}的股权（出资额{{capitalContribution}}元）转让给乙方，乙方同意受让。\n\n## 第二条 转让价款及支付\n\n{{transferPrice}}\n\n{{paymentSchedule}}\n\n## 第三条 陈述与保证\n\n{{representations}}\n\n## 第四条 交割\n\n{{closingConditions}}\n\n## 第五条 违约责任\n\n{{defaultClause}}\n\n**甲方：** {{transferor}}\n**乙方：** {{transferee}}\n\n**签订日期：** {{signDate}}\n"],
  ["partnership-agreement","合伙协议","non-litigation","合伙人共同出资、合伙经营、共享收益、共担风险的协议","🤝",["《中华人民共和国合伙企业法》","《中华人民共和国民法典》合伙合同章节"],[["partners","合伙人信息","textarea","各合伙人姓名/名称、出资方式、出资额",1],["partnershipName","合伙企业名称","text","合伙企业名称",1],["businessScope","经营范围","textarea","经营业务范围",1],["capitalTotal","出资总额","text","总出资额",1],["profitSharing","利润分配","textarea","利润分配比例和方式",1],["management","执行事务合伙人","text","执行事务合伙人姓名",1],["signDate","签订日期","date",null,1]],"# 合伙协议\n\n**合伙人：** {{partners}}\n\n依据《中华人民共和国合伙企业法》，各合伙人经协商一致，共同出资设立合伙企业。\n\n## 第一条 合伙企业基本情况\n\n**名称：** {{partnershipName}}\n**经营范围：** {{businessScope}}\n\n## 第二条 出资\n\n**出资总额：** {{capitalTotal}}\n**出资方式及期限：** {{contributionDetails}}\n\n## 第三条 利润分配与亏损分担\n\n{{profitSharing}}\n\n## 第四条 事务执行\n\n**执行事务合伙人：** {{management}}\n\n{{managementAuthority}}\n\n## 第五条 入伙与退伙\n\n{{entryExitTerms}}\n\n## 第六条 解散与清算\n\n{{dissolutionTerms}}\n\n**各合伙人签字：**\n\n{{signDate}}\n"],
  ["nda","保密协议","non-litigation","约定一方不得向第三方披露特定保密信息的法律协议","🔐",["《中华人民共和国反不正当竞争法》第九条","《中华人民共和国民法典》第五百零一条"],[["disclosingParty","披露方","textarea","名称/姓名",1],["receivingParty","接收方","textarea","名称/姓名",1],["confidentialInfo","保密信息范围","textarea","保密信息的具体内容",1],["confidentialPeriod","保密期限","text","保密义务的持续时间",1],["purpose","使用目的","textarea","允许使用保密信息的目的",1],["signDate","签订日期","date",null,1]],"# 保密协议\n\n**披露方：** {{disclosingParty}}\n**接收方：** {{receivingParty}}\n\n## 第一条 保密信息\n\n{{confidentialInfo}}\n\n## 第二条 保密义务\n\n接收方应对保密信息严格保密，未经披露方书面同意，不得向任何第三方披露。\n\n## 第三条 使用限制\n\n{{purpose}}\n\n## 第四条 保密期限\n\n{{confidentialPeriod}}\n\n## 第五条 例外情况\n\n{{exceptions}}\n\n**披露方：** {{disclosingParty}}\n**接收方：** {{receivingParty}}\n\n**签订日期：** {{signDate}}\n"],
  ["non-compete","竞业限制协议","non-litigation","用人单位与劳动者约定离职后一定期限内不得到竞争单位工作的协议","🚫",["《中华人民共和国劳动合同法》第二十三条、第二十四条"],[["company","用人单位","textarea","名称、地址",1],["employee","劳动者","textarea","姓名、身份证号",1],["restrictionScope","竞业限制范围","textarea","限制的行业、地域、单位",1],["restrictionPeriod","竞业限制期限","text","不超过两年",1],["compensation","经济补偿","text","补偿金额和支付方式",1],["signDate","签订日期","date",null,1]],"# 竞业限制协议\n\n**用人单位（甲方）：** {{company}}\n**劳动者（乙方）：** {{employee}}\n\n根据《中华人民共和国劳动合同法》第二十三条、第二十四条，双方经协商一致，签订本竞业限制协议。\n\n## 第一条 竞业限制范围\n\n{{restrictionScope}}\n\n## 第二条 竞业限制期限\n\n{{restrictionPeriod}}\n\n## 第三条 经济补偿\n\n{{compensation}}\n\n## 第四条 违约责任\n\n{{defaultClause}}\n\n**甲方（盖章）：** {{company}}\n**乙方（签字）：** {{employee}}\n\n**签订日期：** {{signDate}}\n"],
  ["power-of-attorney","授权委托书","non-litigation","委托人授权受托人代为办理特定事项的法律文书","📜",["《中华人民共和国民法典》第一百六十五条","《中华人民共和国民事诉讼法》第六十二条"],[["principal","委托人","textarea","姓名/名称、身份证号/统一社会信用代码",1],["agent","受托人","textarea","姓名、身份证号、联系方式",1],["authorizationScope","授权范围","textarea","具体授权事项和权限",1],["authorizationPeriod","授权期限","text","起止日期",1],["isSpecial","是否特别授权","select",null,1,["普通授权","特别授权"]],["signDate","签署日期","date",null,1]],"# 授权委托书\n\n**委托人：** {{principal}}\n**受托人：** {{agent}}\n\n## 授权事项\n\n{{authorizationScope}}\n\n## 授权期限\n\n{{authorizationPeriod}}\n\n## 授权性质\n\n{{isSpecial}}\n\n受托人在上述授权范围内所实施的一切法律行为，委托人均予以承认。\n\n**委托人（签章）：** {{principal}}\n**受托人（签章）：** {{agent}}\n\n**签署日期：** {{signDate}}\n"],
  ["lawyer-letter","律师函","non-litigation","律师接受当事人委托，就特定事项向对方发出的法律文书","📨",[],[["senderClient","委托人（当事人）","textarea","名称/姓名",1],["recipient","致送对象","textarea","对方名称/姓名、地址",1],["lawFirm","律师事务所","text","律师事务所名称",1],["lawyerName","律师姓名","text","经办律师",1],["caseFacts","基本事实","textarea","案件事实概述",1],["legalAnalysis","法律分析","textarea","法律依据和分析",1],["demand","要求事项","textarea","对对方的具体要求",1],["deadline","履行期限","text","要求的答复或履行期限",1],["date","发函日期","date",null,1]],"# 律师函\n\n**致：** {{recipient}}\n\n**委托人就{{caseTitle}}事宜，本所{{lawFirm}}接受{{senderClient}}的委托，指派{{lawyerName}}律师，就相关事宜致函如下：**\n\n## 一、基本事实\n\n{{caseFacts}}\n\n## 二、法律分析\n\n{{legalAnalysis}}\n\n## 三、法律后果\n\n{{legalConsequences}}\n\n## 四、本所律师意见\n\n{{demand}}\n\n请贵方于{{deadline}}前予以书面答复，否则我方委托人将依法采取进一步法律措施，届时产生的一切法律后果由贵方承担。\n\n**{{lawFirm}}**\n**律师：** {{lawyerName}}\n**日期：** {{date}}\n"],
  ["legal-opinion","法律意见书","non-litigation","律师就特定法律问题出具的专业法律意见","📋",[],[["opinionClient","委托单位","text","委托单位名称",1],["opinionSubject","法律事项","textarea","出具意见所针对的法律事项",1],["basicFacts","基本事实","textarea","与法律事项相关的事实",1],["applicableLaw","适用的法律","textarea","相关法律法规",1],["legalConclusion","法律结论","textarea","具体的法律意见和结论",1],["riskWarning","风险提示","textarea","可能的法律风险"],["lawFirmName","出具律所","text","律师事务所名称",1],["lawyerName","出具律师","text","律师姓名",1],["opinionDate","出具日期","date",null,1]],"# 法律意见书\n\n**致：** {{opinionClient}}\n\n**关于：** {{opinionSubject}}\n\n本所{{lawFirmName}}接受{{opinionClient}}的委托，指派{{lawyerName}}律师就{{opinionSubject}}出具本法律意见书。\n\n## 一、基本事实\n\n{{basicFacts}}\n\n## 二、法律依据\n\n{{applicableLaw}}\n\n## 三、法律分析\n\n{{legalAnalysis}}\n\n## 四、法律结论\n\n{{legalConclusion}}\n\n## 五、风险提示\n\n{{riskWarning}}\n\n**{{lawFirmName}}**\n**律师：** {{lawyerName}}\n**日期：** {{opinionDate}}\n"],
  ["due-diligence-report","尽职调查报告","non-litigation","对目标公司/项目进行全面的法律、财务、业务尽职调查后出具的报告","🔍",[],[["ddClient","委托方","text","委托方名称",1],["ddTarget","调查对象","text","目标公司/项目名称",1],["ddScope","调查范围","textarea","尽职调查的范围和内容",1],["ddFindings","调查发现","textarea","调查中发现的主要问题",1],["ddConclusion","结论与建议","textarea","法律意见和风险提示",1],["ddFirm","出具机构","text","律师事务所名称",1],["ddDate","报告日期","date",null,1]],"# 尽职调查报告\n\n**致：** {{ddClient}}\n\n**关于：** {{ddTarget}}\n\n**出具机构：** {{ddFirm}}\n**报告日期：** {{ddDate}}\n\n## 一、调查范围\n\n{{ddScope}}\n\n## 二、调查方法\n\n{{ddMethod}}\n\n## 三、调查发现\n\n{{ddFindings}}\n\n## 四、法律风险分析\n\n{{ddRiskAnalysis}}\n\n## 五、结论与建议\n\n{{ddConclusion}}\n\n**{{ddFirm}}**\n**日期：** {{ddDate}}\n"],
  ["shareholders-resolution","股东会决议","non-litigation","公司股东会就重大事项作出的书面决议文件","📑",["《中华人民共和国公司法》第三十七条、第四十三条"],[["companyName","公司名称","text","公司全称",1],["meetingTime","会议时间","text","会议召开时间",1],["meetingPlace","会议地点","text","会议召开地点",1],["attendees","出席股东","textarea","出席股东名称及持股比例",1],["resolutionItems","决议事项","textarea","逐项列明决议内容",1],["votingResult","表决结果","textarea","同意、反对、弃权情况",1],["signDate","签署日期","date",null,1]],"# 股东会决议\n\n**公司名称：** {{companyName}}\n\n**会议时间：** {{meetingTime}}\n**会议地点：** {{meetingPlace}}\n**出席股东：** {{attendees}}\n\n本次会议的召集、召开程序符合《中华人民共和国公司法》和公司章程的规定。\n\n## 决议事项\n\n{{resolutionItems}}\n\n## 表决结果\n\n{{votingResult}}\n\n**出席股东签字（盖章）：**\n\n**签署日期：** {{signDate}}\n"],
  ["board-resolution","董事会决议","non-litigation","公司董事会就经营管理事项作出的书面决议文件","📑",["《中华人民共和国公司法》第四十八条、第一百一十一条"],[["boardCompany","公司名称","text","公司全称",1],["boardMeetingTime","会议时间","text","会议召开时间",1],["boardMeetingPlace","会议地点","text","会议召开地点",1],["boardAttendees","出席董事","textarea","出席董事姓名",1],["boardResolutions","决议事项","textarea","逐项列明决议内容",1],["boardVoting","表决结果","textarea","同意、反对、弃权情况",1],["boardSignDate","签署日期","date",null,1]],"# 董事会决议\n\n**公司名称：** {{boardCompany}}\n\n**会议时间：** {{boardMeetingTime}}\n**会议地点：** {{boardMeetingPlace}}\n**出席董事：** {{boardAttendees}}\n\n本次会议的召集、召开程序符合《中华人民共和国公司法》和公司章程的规定。\n\n## 决议事项\n\n{{boardResolutions}}\n\n## 表决结果\n\n{{boardVoting}}\n\n**董事签字：**\n\n**签署日期：** {{boardSignDate}}\n"],
  ["company-articles","公司章程","non-litigation","公司依法制定的规范公司组织与行为的基本法律文件","📘",["《中华人民共和国公司法》第十一条、第二十五条"],[["companyFullName","公司名称","text","公司全称",1],["companyAddress","公司住所","text","注册地址",1],["companyScope","经营范围","textarea","经营范围",1],["registeredCapital","注册资本","text","注册资本金额",1],["shareholders","股东信息","textarea","股东名称、出资额、出资比例、出资方式",1],["orgStructure","组织机构","textarea","股东会、董事会（执行董事）、监事会（监事）的设置",1],["signDate","签署日期","date",null,1]],"# {{companyFullName}}章程\n\n## 第一章 总则\n\n**第一条** 为规范公司的组织和行为，保护公司、股东和债权人的合法权益，根据《中华人民共和国公司法》及相关法律法规，制定本章程。\n\n**第二条** 公司名称：{{companyFullName}}\n\n**第三条** 公司住所：{{companyAddress}}\n\n**第四条** 公司经营范围：{{companyScope}}\n\n**第五条** 公司注册资本：人民币{{registeredCapital}}元\n\n## 第二章 股东\n\n**第六条** 公司股东及其出资情况：\n\n{{shareholders}}\n\n## 第三章 组织机构\n\n{{orgStructure}}\n\n## 第四章 财务与利润分配\n\n{{financeClause}}\n\n## 第五章 合并、分立、解散\n\n{{mergerClause}}\n\n**全体股东签字（盖章）：**\n\n**签署日期：** {{signDate}}\n"],
  ["divorce-agreement","离婚协议书","non-litigation","夫妻双方就自愿离婚及财产、子女抚养等问题达成一致的协议","💔",["《中华人民共和国民法典》第一千零七十六条、第一千零八十七条"],[["husband","男方信息","textarea","姓名、身份证号、住址",1],["wife","女方信息","textarea","姓名、身份证号、住址",1],["marriageStatus","婚姻状况","text","结婚登记时间、地点",1],["divorceReason","离婚原因","textarea","双方自愿离婚的原因",1],["childCustody","子女抚养","textarea","抚养权归属、抚养费、探望权",1],["propertyDivision","财产分割","textarea","房产、车辆、存款等分割方案",1],["debtDivision","债务处理","textarea","共同债务的分担",1],["signDate","签署日期","date",null,1]],"# 离婚协议书\n\n**男方：** {{husband}}\n**女方：** {{wife}}\n\n男方与女方于{{marriageDate}}在{{marriagePlace}}登记结婚。现因{{divorceReason}}，致使夫妻感情确已破裂，无和好可能。双方经充分协商，就自愿离婚一事达成如下协议：\n\n## 一、自愿离婚\n\n男方与女方自愿解除婚姻关系。\n\n## 二、子女抚养\n\n{{childCustody}}\n\n## 三、财产分割\n\n{{propertyDivision}}\n\n## 四、债务处理\n\n{{debtDivision}}\n\n## 五、其他约定\n\n{{otherTerms}}\n\n**男方：** {{husband}}\n**女方：** {{wife}}\n\n**签署日期：** {{signDate}}\n"],
  ["will","遗嘱","non-litigation","自然人生前按照法律规定方式处分个人财产的法律文件","📜",["《中华人民共和国民法典》第一千一百三十四条至第一千一百四十四条"],[["testator","立遗嘱人","textarea","姓名、性别、身份证号、住址",1],["inheritanceProperty","遗产范围","textarea","财产的种类、数量、所在地",1],["bequest","遗产分配方案","textarea","各继承人的继承份额和具体财产",1],["executor","遗嘱执行人","text","指定遗嘱执行人姓名"],["specialBequest","遗赠（如有）","textarea","遗赠给国家、集体或法定继承人以外的组织、个人"],["date","立遗嘱日期","date",null,1]],"# 遗 嘱\n\n**立遗嘱人：** {{testator}}\n\n为防止遗产继承纠纷，特立本遗嘱。\n\n## 一、基本情况\n\n立遗嘱人{{testator}}，身份证号：{{testatorId}}，住址：{{testatorAddress}}。\n\n## 二、遗产范围\n\n{{inheritanceProperty}}\n\n## 三、遗产分配\n\n{{bequest}}\n\n## 四、遗嘱执行人\n\n{{executor}}\n\n## 五、其他\n\n{{otherTerms}}\n\n本遗嘱一式{{copies}}份，由{{holder}}保存。\n\n**立遗嘱人：** {{testator}}\n**见证人：** {{witness}}\n**日期：** {{date}}\n"],
  ["gift-contract","赠与合同","non-litigation","赠与人无偿将自己的财产给予受赠人，受赠人表示接受赠与的合同","🎁",["《中华人民共和国民法典》第六百五十七条至第六百六十八条"],[["donor","赠与人","textarea","姓名/名称、身份证号/统一社会信用代码",1],["donee","受赠人","textarea","姓名/名称、身份证号/统一社会信用代码",1],["giftDescription","赠与财产","textarea","财产名称、数量、质量、价值",1],["giftTerms","附随义务","textarea","附义务赠与的具体义务内容"],["giftDate","赠与时间","text","财产交付时间或方式",1],["signDate","签订日期","date",null,1]],"# 赠与合同\n\n**赠与人：** {{donor}}\n**受赠人：** {{donee}}\n\n## 第一条 赠与财产\n\n{{giftDescription}}\n\n## 第二条 赠与时间\n\n{{giftDate}}\n\n## 第三条 附随义务\n\n{{giftTerms}}\n\n## 第四条 撤销条款\n\n{{revocationTerms}}\n\n**赠与人：** {{donor}}\n**受赠人：** {{donee}}\n\n**签订日期：** {{signDate}}\n"],
  ["settlement-agreement","和解协议","non-litigation","当事人在诉讼外或诉讼中就争议事项相互妥协达成一致的协议","🤝",["《中华人民共和国民法典》","《中华人民共和国民事诉讼法》"],[["partyA","甲方（当事人）","textarea","名称/姓名",1],["partyB","乙方（当事人）","textarea","名称/姓名",1],["disputeOverview","争议事项","textarea","争议的背景和焦点",1],["settlementTerms","和解条款","textarea","双方达成的具体和解内容",1],["settlementAmount","和解金额","text","补偿/赔偿金额（如有）"],["confidentiality","保密条款","textarea","保密义务约定"],["signDate","签订日期","date",null,1]],"# 和解协议\n\n**甲方：** {{partyA}}\n**乙方：** {{partyB}}\n\n## 第一条 争议事项\n\n{{disputeOverview}}\n\n## 第二条 和解内容\n\n{{settlementTerms}}\n\n## 第三条 和解金额及支付\n\n{{settlementAmount}}\n\n{{paymentTerms}}\n\n## 第四条 权利义务终结\n\n{{releaseClause}}\n\n## 第五条 保密\n\n{{confidentiality}}\n\n**甲方：** {{partyA}}\n**乙方：** {{partyB}}\n\n**签订日期：** {{signDate}}\n"],
  ["arbitration-application","仲裁申请书","non-litigation","当事人根据仲裁协议向仲裁委员会申请仲裁的法律文书","⚖️",["《中华人民共和国仲裁法》第二十二条、第二十三条"],[["arbitrationApplicant","申请人","textarea","姓名/名称、住址/地址、联系方式",1],["arbitrationRespondent","被申请人","textarea","姓名/名称、住址/地址、联系方式",1],["arbitrationAgreement","仲裁依据","textarea","合同中约定的仲裁条款或单独仲裁协议",1],["arbitrationClaims","仲裁请求","textarea","具体的仲裁请求事项",1],["arbitrationFacts","事实与理由","textarea","案件事实和法律依据",1],["arbitrationCommittee","仲裁委员会","text","XX仲裁委员会",1],["date","提交日期","date",null,1]],"# 仲裁申请书\n\n**申请人：** {{arbitrationApplicant}}\n\n**被申请人：** {{arbitrationRespondent}}\n\n## 仲裁依据\n\n{{arbitrationAgreement}}\n\n## 仲裁请求\n\n{{arbitrationClaims}}\n\n## 事实与理由\n\n{{arbitrationFacts}}\n\n此致\n\n{{arbitrationCommittee}}\n\n**申请人：** {{arbitrationApplicant}}\n**日期：** {{date}}\n\n---\n> 附：\n> 1. 仲裁协议复印件__份\n> 2. 证据材料__份\n"],
]

/** 所有内置法律文书模板 */
export const builtInTemplates: LegalTemplate[] = RAW_BUILTIN_TEMPLATES.map(decodeTemplate)

/** 按分类获取模板 */
export function getTemplatesByCategory(category: TemplateCategory): LegalTemplate[] {
  return builtInTemplates.filter((t) => t.category === category)
}

/** 根据 ID 获取模板 */
export function getTemplateById(id: string): LegalTemplate | undefined {
  return builtInTemplates.find((t) => t.id === id)
}

/** 搜索模板 */
export function searchTemplates(query: string): LegalTemplate[] {
  const q = query.toLowerCase()
  return builtInTemplates.filter(
    (t) =>
      t.name.toLowerCase().includes(q) ||
      t.description.toLowerCase().includes(q) ||
      t.fields.some((f) => f.label.toLowerCase().includes(q))
  )
}

/** 分类元数据 */
export const categoryMeta: Record<TemplateCategory, { label: string; icon: string; description: string }> = {
  litigation: {
    label: '诉讼文书',
    icon: '⚖️',
    description: '涉及诉讼程序的法律文书，包括起诉、应诉、上诉、申诉等各阶段',
  },
  'non-litigation': {
    label: '非诉文书',
    icon: '📄',
    description: '非诉讼法律事务文书，包括合同、协议、公司文件等',
  },
  custom: {
    label: '我的模板',
    icon: '👤',
    description: '用户自行上传和AI学习生成的自定义模板',
  },
}
