/**
 * Juscite docs — 文书域搬迁：三模型工具承接面（EXACT-NAME 出线）。
 *
 * 原 runtime 执行器进程（tools/mcp-server.ts 内联 B3-3 文书四工具）中的三件：
 *   resolve_legal_document_template  内置诉讼文书模板解析（纯函数；11 案由目录）
 *   request_document_preferences     7 类中文文书偏好问卷（A7 用户输入门）
 *   document_skill_execute           本地 Word/PDF/Excel Skill 执行器
 *   （第四件 request_office_fallback 不属本票搬迁面，留在 runtime 执行器。）
 *
 * 语义移植口径（与原实现逐字段同形；逻辑移植零 import runtime 内部）：
 *   - 工具输出 {output, isError?} 形状保持（execute 返回原 output 对象，
 *     isError 经 result.isError 出线——runtime mcp/call 响应 isError 字段同源）；
 *   - request_document_preferences 经 JUSCITE_RUNTIME_URL 回环打 runtime 既有
 *     A7 面（POST /v1/runtime/user-inputs/ask，Bearer=JUSCITE_RUNTIME_TOKEN，
 *     data-provider 既有回环形态；threadId/exec 由宿主管线注入——上下文管线
 *     四点接线见 runtime 侧 #122 步4 同源消费链）；cancelled → isError 语义
 *     原样保留（回环响应与原 runtimeFace 同一端点同一形状，零有损映射）；
 *   - document_skill_execute 需要线程 workspace（相对路径基准）、turnId
 *     （office fallback 资格标记归属）——均取自宿主注入 exec；office fallback
 *     资格标记经回环 POST /v1/runtime/office-fallback/mark（runtime 注册表
 *     既有 HTTP 面；request_office_fallback 消费面不动）；
 *   - Skill root 定位 = 用户 supplemental 根（JUSCITE_USER_SKILL_ROOT >
 *     ~/.juscite/skills；install_skill 语义=装完即可用）> 打包 resources/
 *     skills > 开发组装树——skill.json id 或 SKILL.md frontmatter 名匹配
 *     `legal-document-formatting`（runtime SkillCatalog 同发现口径，进程内
 *     缓存一次；原实现同款 process 内缓存）。
 *   - bundled Office Python（resources/office-runtime/python）优先；打包态
 *     无 bundled runtime = 具名 reinstall 错误（终用户运行时装配禁用，技术储备原型
 *     同款）；开发态环境变量链 JUSCITE_OFFICE_PYTHON/JUSCITE_SKILL_PYTHON/
 *     JUSCITE_PYTHON/JUSCITE_OCR_PYTHON/python3/python/py -3。
 *
 * @module juscite-docs-tools
 */

import { existsSync, readdirSync, readFileSync, statSync, unlinkSync, mkdtempSync, writeFileSync, rmSync, mkdirSync, linkSync, realpathSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineTool } from '@deepseek-ai/dsh-tools'

const MAX_OUTPUT_CHARS = 16_000
const MAX_ARG_COUNT = 80
const MAX_ARG_CHARS = 4_096
const MAX_INLINE_CONTENT_CHARS = 200_000
const MAX_PATH_CHARS = 4_096
const WORKER_TIMEOUT_MS = 5 * 60 * 1000
const HISTORY_PLACEHOLDER_RE = /\[(?:cache hygiene|history-only compression|historical (?:argument|context)(?: note)?)[^\]]*(?:omitted|abbreviated|placeholder|preview)[^\]]*\]/i
const DOCUMENT_PROFILES = new Set(['legal-default', 'academic', 'litigation'])
// P01-W15：bates(--output-dir) 与 document-list(--classification/--manifest/--sources-meta) 路径参数。
// P10-W08：pdf/outline allowlist 透 --structure（页面 token 结构 JSON）。
const PATH_ARGUMENTS = new Set(['--input', '--output', '--output-dir', '--reference', '--spec', '--structure', '--structure-spec', '--values', '--classification', '--manifest', '--sources-meta'])

const OPERATIONS = {
  // P02-W06：docx 白名单加 legal-opinion / court-filing / format-audit /
  // format-normalize / word-to-markdown（同 worker 派生操作，仍同唯一工具）。
  // P01-W15：docx/document-list（卷宗文档清单 DOCX 生成器，经 cn-document-organization
  // 脚本同 worker 通道；产物登记现 docs 导入面）。
  docx: new Set(['inspect', 'normalize', 'page', 'replace', 'from-markdown', 'template-fill', 'fields',
    'legal-opinion', 'court-filing', 'format-audit', 'format-normalize', 'word-to-markdown', 'document-list']),
  // P01-W12：pdf 白名单加 native-export（PDF/A-2b/tagged 本机 LibreOffice 真分支）。
  // P02-W07：refresh-toc（U0343 目录刷新副本，源 DOCX 不动；UNO 通道）。
  // P01-W15：bates（有序源 PDF 连续 Bates 编号，upstream/marisol/bates_number）。
  // P10-W08：outline（PDF 书签大纲→标题候选/token 匹配，upstream/opencontracts/pdf_outline）。
  pdf: new Set(['merge-supplement','cert-crop','inspect','images-to-pdf','decrypt','form-inspect','form-fill','merge','split','rotate','preview','overlay','compress','from-docx', 'native-export', 'refresh-toc', 'bates', 'outline', 'fields', 'encrypt']),
  xlsx: new Set(['inspect', 'from-json', 'replace', 'mother-table']),
  pptx: new Set(['inspect', 'replace']),
  reference: new Set(['inspect', 'apply']),
  profile: new Set(['profiles', 'apply']),
  legacy: new Set(['convert']),
}

// ---------------------------------------------------------------------------
// runtime 回环（data-provider 既有形态：JUSCITE_RUNTIME_URL 注入缝逐请求解析）
// ---------------------------------------------------------------------------

const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)

function runtimeLoopbackBase() {
  const base = str(process.env.JUSCITE_RUNTIME_URL)
  if (base === '') {
    throw new Error('runtime 回环地址不可用：JUSCITE_RUNTIME_URL 未设置（serve-entry 注入面缺失）')
  }
  return base
}

async function runtimePost(path, body, { timeoutMs = 120_000 } = {}) {
  const headers = { 'content-type': 'application/json' }
  const token = str(process.env.JUSCITE_RUNTIME_TOKEN)
  if (token !== '') headers.authorization = `Bearer ${token}`
  const res = await fetch(`${runtimeLoopbackBase()}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const json = await res.json().catch(() => null)
  return { status: res.status, body: json }
}

// ---------------------------------------------------------------------------
// resolve_legal_document_template（内置诉讼文书模板；纯函数移植）
// ---------------------------------------------------------------------------

const CAUSE_TEMPLATES = [
  {
    cause: '保证保险合同纠纷',
    aliases: ['保证保险合同纠纷', '保证保险合同', '保证保险'],
    complaint: {
      sourceFileId: '1738912911124275',
      requests: ['理赔款', '保险费、违约金等', '是否主张实现债权的费用', '其他请求', '标的总额', '请求依据'],
      facts: [
        '保证保险合同的签订情况（合同名称、主体、签订时间、地点等）',
        '保证保险合同的主要约定',
        '是否已就保证保险合同主要条款向被告履行提示、说明义务',
        '被告借款合同的主要约定（借款金额、期限、用途、利息标准、还款方式、担保、违约责任、解除条件、管辖约定）',
        '被告逾期未还款情况',
        '保证保险合同的履行情况',
        '追索情况',
      ],
    },
    answer: {
      sourceFileId: '1738912911289406',
      requests: ['对理赔款有无异议', '对保险费、违约金等有无异议', '对实现债权的费用有无异议', '对其他请求有无异议', '对标的总额有无异议', '答辩依据'],
      facts: [
        '对保证保险合同的签订情况有无异议',
        '对保证保险合同的主要约定有无异议',
        '对原告是否已就保证保险合同主要条款履行提示、说明义务有无异议',
        '对被告借款合同的主要约定有无异议',
        '对被告逾期未还款情况有无异议',
        '对保证保险合同的履行情况有无异议',
        '对追索情况有无异议',
        '有无其他免责、减责事由',
      ],
    },
  },
  {
    cause: '机动车交通事故责任纠纷',
    aliases: ['机动车交通事故责任纠纷', '机动车交通事故', '交通事故责任纠纷', '交通事故', '车祸'],
    complaint: {
      sourceFileId: '1738912912507059',
      requests: ['医疗费', '护理费', '营养费', '住院伙食补助费', '误工费', '交通费', '残疾赔偿金', '残疾辅助器具费', '死亡赔偿金、丧葬费', '精神损害赔偿金', '其他费用'],
      facts: ['交通事故发生情况', '交通事故责任认定', '机动车投保情况', '其他情况及法律依据'],
    },
    answer: {
      sourceFileId: '1738912911686679',
      requests: ['对交通事故事实有无异议', '对交通事故责任认定有无异议', '对各项费用有无异议', '对鉴定意见有无异议', '对原告诉讼请求有无异议'],
    },
  },
  {
    cause: '劳动争议纠纷',
    aliases: ['劳动争议纠纷', '劳动争议', '劳动纠纷', '劳资纠纷'],
    complaint: {
      sourceFileId: '1738912912207313',
      requests: [
        '是否主张工资支付',
        '是否主张未签订书面劳动合同双倍工资',
        '是否主张加班费',
        '是否主张未休年休假工资',
        '是否主张未依法缴纳社会保险费造成的经济损失',
        '是否主张解除劳动合同经济补偿',
        '是否主张违法解除劳动合同赔偿金',
        '本模板未列明的其他请求',
        '诉讼费用承担',
        '是否已经申请诉前保全',
      ],
      facts: ['劳动合同签订情况', '劳动合同履行情况', '解除或终止劳动关系情况', '工伤情况', '劳动仲裁相关情况', '其他相关情况', '诉请依据'],
    },
    answer: {
      sourceFileId: '1738912912133427',
      requests: [
        '对工资支付诉请的确认和异议',
        '对未签订书面劳动合同双倍工资诉请的确认和异议',
        '对加班费诉请的确认和异议',
        '对未休年休假工资诉请的确认和异议',
        '对未依法缴纳社会保险费造成的经济损失诉请的确认和异议',
        '对解除劳动合同经济补偿诉请的确认和异议',
        '对违法解除劳动合同赔偿金诉请的确认和异议',
        '对劳动仲裁相关情况的确认和异议',
        '其他事由',
        '答辩依据',
      ],
    },
  },
  {
    cause: '离婚纠纷',
    aliases: ['离婚纠纷', '离婚诉讼', '起诉离婚', '离婚'],
    complaint: {
      sourceFileId: '1738912913160526',
      requests: ['解除婚姻关系', '夫妻共同财产', '夫妻共同债务', '子女直接抚养', '子女抚养费', '探望权', '离婚损害赔偿、离婚经济补偿或离婚经济帮助', '诉讼费用', '本模板未列明的其他请求'],
      facts: [
        '婚姻关系基本情况',
        '夫妻共同财产情况',
        '夫妻共同债务情况',
        '子女直接抚养情况',
        '子女抚养费情况',
        '子女探望权情况',
        '赔偿、补偿、经济帮助相关情况',
        '其他情况',
        '诉请依据',
      ],
    },
    answer: {
      sourceFileId: '1738912912129686',
      requests: [
        '对解除婚姻关系的确认和异议',
        '对夫妻共同财产诉请的确认和异议',
        '对夫妻共同债务诉请的确认和异议',
        '对子女直接抚养诉请的确认和异议',
        '对子女抚养费诉请的确认和异议',
        '对子女探望权诉请的确认和异议',
        '对赔偿、补偿、经济帮助的确认和异议',
        '其他事由',
        '答辩依据',
      ],
    },
  },
  {
    cause: '金融借款合同纠纷',
    aliases: ['金融借款合同纠纷', '金融借款合同', '金融借款', '银行贷款纠纷', '银行借款纠纷'],
    complaint: {
      sourceFileId: '1738912912208190',
      requests: ['本金', '利息（复利、罚息）', '是否要求提前还款或解除合同', '是否主张担保权利', '是否主张实现债权的费用', '其他请求', '标的总额', '请求依据'],
      facts: [
        '合同签订情况（名称、编号、签订时间、地点等）',
        '签订主体',
        '借款金额',
        '借款期限',
        '借款利率',
        '借款发放时间',
        '还款方式',
        '还款情况',
        '是否存在逾期还款',
        '是否签订物的担保（抵押、质押）合同',
        '担保人、担保物',
        '是否属于最高额担保（抵押、质押）',
        '是否办理抵押、质押登记',
        '是否签订保证合同',
        '保证方式',
        '其他担保方式',
      ],
    },
    answer: {
      sourceFileId: '1738912912633881',
      requests: ['对本金有无异议', '对利息（复利、罚息）有无异议', '对提前还款或解除合同有无异议', '对担保权利诉请有无异议', '对实现债权的费用有无异议', '对其他请求有无异议', '对标的总额有无异议', '答辩依据'],
      facts: [
        '对合同签订情况（名称、编号、签订时间、地点等）有无异议',
        '对签订主体有无异议',
        '对借款金额有无异议',
        '对借款期限有无异议',
        '对借款利率有无异议',
        '对借款发放时间有无异议',
        '对还款方式有无异议',
        '对还款情况有无异议',
        '对是否逾期还款有无异议',
        '对是否签订物的担保合同有无异议',
        '对担保人、担保物有无异议',
        '对最高额抵押担保有无异议',
        '对是否办理抵押、质押登记有无异议',
        '对是否签订保证合同有无异议',
        '对保证方式有无异议',
        '对其他担保方式有无异议',
        '有无其他免责、减责事由',
      ],
    },
  },
  {
    cause: '买卖合同纠纷',
    aliases: ['买卖合同纠纷', '买卖合同', '货物买卖纠纷', '货款纠纷'],
    complaint: {
      sourceFileId: '1738912913103322',
      requests: ['给付价款', '迟延给付价款的利息或违约金', '赔偿因卖方违约所受的损失', '是否要求就标的物瑕疵承担责任', '要求继续履行或解除合同', '是否主张担保权利', '是否主张实现债权的费用', '其他请求', '标的总额', '请求依据'],
      facts: [
        '合同签订情况（名称、编号、签订时间、地点等）',
        '签订主体',
        '买卖标的物情况（名称、规格、质量、数量等）',
        '合同约定的价格及支付方式',
        '合同约定的交货时间、地点、方式、风险承担、安装、调试、验收',
        '合同约定的质量标准及检验方式、质量异议期限',
        '合同约定的违约金或定金',
        '价款支付及标的物交付情况',
        '是否存在迟延履行',
        '是否催促过履行',
        '买卖合同标的物有无质量争议',
        '标的物质量规格或履行方式是否不符合约定',
        '是否曾就标的物质量问题进行协商',
        '被告应当支付的利息、违约金、赔偿金',
        '是否签订物的担保（抵押、质押）合同',
        '担保人、担保物',
        '是否属于最高额担保（抵押、质押）',
        '是否办理抵押、质押登记',
        '是否签订保证合同',
        '保证方式',
        '其他担保方式',
      ],
    },
    answer: {
      sourceFileId: '1738912913799565',
      requests: ['对给付价款的诉请有无异议', '对迟延给付价款的利息或违约金有无异议', '对要求继续履行或解除合同有无异议', '对赔偿因违约所受损失有无异议', '对就标的物瑕疵承担责任有无异议', '对担保权利的诉请有无异议', '对实现债权的费用有无异议', '对其他请求有无异议', '对标的总额有无异议', '答辩依据'],
      facts: [
        '对合同签订情况（名称、编号、签订时间、地点等）有无异议',
        '对签订主体有无异议',
        '对标的物情况有无异议',
        '对合同约定的价格及支付方式有无异议',
        '对合同约定的交货时间、地点、方式、风险承担、安装、调试、验收有无异议',
        '对合同约定的质量标准及检验方式、质量异议期限有无异议',
        '对合同约定的违约金或定金有无异议',
        '对价款支付及标的物交付情况有无异议',
        '对是否存在迟延履行有无异议',
        '对是否催促过履行有无异议',
        '对标的物质量争议有无异议',
        '对标的物质量规格或履行方式是否不符合约定有无异议',
        '对是否曾就标的物质量问题进行协商有无异议',
        '对应当支付的利息、违约金、赔偿金有无异议',
        '对担保合同、担保人、担保物、登记及保证方式有无异议',
        '有无其他免责、减责事由',
      ],
    },
  },
  {
    cause: '民间借贷纠纷',
    aliases: ['民间借贷纠纷', '民间借贷', '个人借款纠纷', '私人借款纠纷'],
    complaint: {
      sourceFileId: '1738912913117813',
      requests: ['本金', '利息', '是否要求提前还款或解除合同', '是否主张担保权利', '是否主张实现债权的费用', '其他请求', '标的总额', '请求依据'],
      facts: [
        '合同签订情况（名称、编号、签订时间、地点等）',
        '签订主体',
        '借款金额',
        '借款期限',
        '借款利率',
        '借款提供时间',
        '还款方式',
        '还款情况',
        '是否存在逾期还款',
        '是否签订物的担保（抵押、质押）合同',
        '担保人、担保物',
        '是否属于最高额担保（抵押、质押）',
        '是否办理抵押、质押登记',
        '是否签订保证合同',
        '保证方式',
        '其他担保方式',
      ],
    },
    answer: {
      sourceFileId: '1738912913886315',
      requests: ['对本金有无异议', '对利息有无异议', '对提前还款或解除合同有无异议', '对担保权利诉请有无异议', '对实现债权的费用有无异议', '对其他请求有无异议', '对标的总额有无异议', '答辩依据'],
      facts: [
        '对合同签订情况（名称、编号、签订时间、地点等）有无异议',
        '对签订主体有无异议',
        '对借款金额有无异议',
        '对借款期限有无异议',
        '对借款利率有无异议',
        '对借款提供时间有无异议',
        '对还款方式有无异议',
        '对还款情况有无异议',
        '对是否逾期还款有无异议',
        '对担保合同、担保人、担保物、登记及保证方式有无异议',
        '有无其他免责、减责事由',
      ],
    },
  },
  {
    cause: '融资租赁合同纠纷',
    aliases: ['融资租赁合同纠纷', '融资租赁合同', '融资租赁'],
    complaint: {
      sourceFileId: '1738912914127545',
      requests: ['支付全部未付租金', '违约金、滞纳金、损害赔偿金', '是否确认租赁物归原告所有', '请求解除合同', '返还租赁物并赔偿因解除合同所受损失', '是否主张担保权利', '是否主张实现债权的费用', '其他请求', '标的总额', '请求依据'],
      facts: [
        '合同签订情况（名称、编号、签订时间、地点等）',
        '签订主体',
        '租赁物情况（选择、名称、规格、质量、数量等）',
        '合同约定的租金及支付方式',
        '合同约定的租赁期限、费用',
        '到期后租赁物归属',
        '合同约定的违约责任',
        '是否约定加速到期条款',
        '是否约定回收租赁物条件',
        '是否约定解除合同条件',
        '租赁物交付时间及现状',
        '租金支付及逾期未付情况',
        '是否签订物的担保（抵押、质押）合同',
        '担保人、担保物',
        '是否属于最高额担保（抵押、质押）',
        '是否办理抵押、质押登记',
        '是否签订保证合同',
        '保证方式',
        '其他担保方式',
      ],
    },
    answer: {
      sourceFileId: '1738912913128781',
      requests: ['对支付全部未付租金的诉请有无异议', '对违约金、滞纳金、损害赔偿金有无异议', '对确认租赁物归原告所有有无异议', '对解除合同有无异议', '对返还租赁物并赔偿解除合同损失有无异议', '对担保权利诉请有无异议', '对实现债权的费用有无异议', '对其他请求有无异议', '对标的总额有无异议', '答辩依据'],
      facts: [
        '对合同签订情况和签订主体有无异议',
        '对租赁物情况有无异议',
        '对合同约定的租金、支付方式、租赁期限及费用有无异议',
        '对到期后租赁物归属有无异议',
        '对合同约定的违约责任有无异议',
        '对加速到期、回收租赁物及解除合同条件有无异议',
        '对租赁物交付时间及现状有无异议',
        '对租金支付及逾期未付情况有无异议',
        '对担保合同、担保人、担保物、登记及保证方式有无异议',
        '有无其他免责、减责事由',
      ],
    },
  },
  {
    cause: '银行信用卡纠纷',
    aliases: ['银行信用卡纠纷', '信用卡纠纷', '信用卡透支', '信用卡欠款'],
    complaint: {
      sourceFileId: '1738912914193747',
      requests: ['透支本金', '利息、罚息、复利、滞纳金、违约金、手续费等', '是否主张担保权利', '是否主张实现债权的费用', '其他请求', '标的总额', '请求依据'],
      facts: [
        '信用卡办理情况（卡号、登记权利人、办卡时间、办卡行等）',
        '信用卡合约的主要约定',
        '是否已就信用卡合约主要条款向被告履行提示、说明义务',
        '被告已还款金额',
        '被告逾期未还款金额',
        '是否已向被告通知和催收',
        '是否签订物的担保（抵押、质押）合同',
        '担保人、担保物',
        '是否属于最高额担保（抵押、质押）',
        '是否办理抵押、质押登记',
        '是否签订保证合同',
        '保证方式',
        '其他担保方式',
      ],
    },
    answer: {
      sourceFileId: '1738912914170192',
      requests: ['对透支本金有无异议', '对利息、罚息、复利、滞纳金、违约金、手续费等有无异议', '对担保权利诉请有无异议', '对实现债权的费用有无异议', '对其他请求有无异议', '对标的总额有无异议', '答辩依据'],
      facts: [
        '对信用卡办理情况有无异议',
        '对信用卡合约的主要约定有无异议',
        '对原告是否已就信用卡合约主要条款履行提示、说明义务有无异议',
        '对被告已还款金额有无异议',
        '对被告逾期未还款金额有无异议',
        '对是否已向被告通知和催收有无异议',
        '对担保合同、担保人、担保物、登记及保证方式有无异议',
        '有无其他免责、减责事由',
      ],
    },
  },
  {
    cause: '物业服务合同纠纷',
    aliases: ['物业服务合同纠纷', '物业服务合同', '物业服务纠纷', '物业费纠纷', '物业费'],
    complaint: {
      sourceFileId: '1738912914270260',
      requests: ['物业费', '违约金', '其他请求', '标的总额', '请求依据'],
      facts: [
        '物业服务合同或前期物业服务合同签订情况（名称、编号、签订时间、地点等）',
        '签订主体',
        '物业项目情况',
        '约定的物业费标准',
        '约定的物业服务期限',
        '约定的物业费支付方式',
        '约定的逾期支付物业费违约基准参照',
        '被告欠付物业费数额及计算方式',
        '被告应付违约金数额及计算方式',
        '催缴情况',
      ],
    },
    answer: {
      sourceFileId: '1738912914112576',
      requests: ['对物业费有无异议', '对违约金有无异议', '对其他请求有无异议', '对标的总额有无异议', '答辩依据'],
      facts: [
        '对物业服务合同或前期物业服务合同签订情况有无异议',
        '对签订主体有无异议',
        '对物业项目情况有无异议',
        '对物业费标准有无异议',
        '对物业服务期限有无异议',
        '对物业费支付方式有无异议',
        '对逾期支付物业费违约基准参照有无异议',
        '对欠付物业费数额及计算方式有无异议',
        '对应付违约金数额及计算方式有无异议',
        '对催缴情况有无异议',
      ],
    },
  },
  {
    cause: '证券虚假陈述责任纠纷',
    aliases: ['证券虚假陈述责任纠纷', '证券虚假陈述', '虚假陈述责任纠纷'],
    complaint: {
      sourceFileId: '1738912915198974',
      requests: ['赔偿因虚假陈述导致的损失', '是否主张连带责任', '是否主张实现债权的费用', '其他请求', '标的总额', '请求依据'],
      facts: [
        '被告存在虚假陈述行为的情况',
        '有无监管部门的认定、处罚',
        '原告交易情况',
        '虚假陈述的重大性',
        '虚假陈述与原告交易行为之间的因果关系',
        '虚假陈述与原告损失之间的因果关系',
        '原告损失情况',
        '请求发行人的控股股东、实际控制人、董监高及相关责任人员承担连带责任的情况',
        '请求保荐机构、承销机构、律师事务所、会计师事务所等机构及其相关责任人员承担连带责任的情况',
      ],
    },
    answer: {
      sourceFileId: '1738912914203613',
      requests: ['对赔偿因虚假陈述导致的损失有无异议', '对主张连带责任有无异议', '对实现债权的费用有无异议', '对其他请求有无异议', '对标的总额有无异议', '答辩依据'],
      facts: [
        '对存在虚假陈述行为的情况有无异议',
        '对监管部门的认定、处罚有无异议',
        '对原告交易情况有无异议',
        '对虚假陈述的重大性有无异议',
        '对虚假陈述与原告交易行为之间的因果关系有无异议',
        '对虚假陈述与原告损失之间的因果关系有无异议',
        '对原告损失情况有无异议',
        '对发行人的控股股东、实际控制人、董监高及相关责任人员承担连带责任的主张有无异议',
        '对保荐机构、承销机构、律师事务所、会计师事务所等机构及其相关责任人员承担连带责任的主张有无异议',
        '有无其他免责、减责事由',
      ],
    },
  },
]

const EMBEDDED_LEGAL_DOCUMENT_CAUSES = CAUSE_TEMPLATES.map((definition) => definition.cause)

function numbered(items) {
  return items.map((item, index) => `${index + 1}. ${item}：{{${item}}}`).join('\n')
}

/** Rebuild the document body from the item lists (original item order preserved). */
function buildTemplateContent(definition, documentType) {
  const section = definition[documentType]
  const isComplaint = documentType === 'complaint'
  const title = isComplaint ? '民事起诉状' : '民事答辩状'
  const partyLabel = isComplaint ? '原告、被告及第三人' : '答辩人及其他当事人'
  const requestHeading = isComplaint ? '诉讼请求和依据' : '答辩事项和依据'
  const factBlock = section.facts?.length ? `\n\n## 事实和理由\n${numbered(section.facts)}` : ''
  return `# ${title}
（${definition.cause}）

> 使用要求：保持本模板的项目顺序；只写与案件有关的项目。优先从用户材料提取并核实事实，缺失信息使用【待核实：具体事项】标注，不得编造。

## 案号与案由
- 案号：{{案号}}
- 案由：${definition.cause}

## 当事人信息
- ${partyLabel}：自然人应列明姓名、性别、出生日期、民族、工作单位、职务、联系方式、住所地和经常居住地；法人或非法人组织应列明名称、住所地、登记地、法定代表人或主要负责人、统一社会信用代码和组织类型。
- 委托诉讼代理人：{{代理人姓名、单位、职务、联系方式及代理权限}}
- 送达信息：{{送达地址、收件人、联系电话及电子送达方式}}

## ${requestHeading}
${numbered(section.requests)}${factBlock}

## 管辖、保全与其他说明
- 仲裁或法院管辖约定：{{管辖约定}}
- 财产保全情况：{{是否申请及保全信息}}
- 其他需要说明的内容：{{其他说明}}

## 证据清单
{{证据名称、来源、证明目的及页码或份数}}

${isComplaint ? '此致\n\n{{受理法院}}\n\n具状人：{{原告签字或盖章}}' : '答辩人：{{签字或盖章}}'}

日期：{{日期}}`
}

function normalizeQuery(value) {
  return value.toLowerCase().replace(/\s+/g, '')
}

function matchDefinition(query) {
  const normalized = normalizeQuery(query)
  let best
  for (const definition of CAUSE_TEMPLATES) {
    for (const alias of definition.aliases) {
      const normalizedAlias = normalizeQuery(alias)
      if (!normalized.includes(normalizedAlias)) continue
      if (!best || normalizedAlias.length > best.score) best = { definition, score: normalizedAlias.length }
    }
  }
  return best?.definition
}

function normalizeLegalTemplateDocumentType(value) {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (normalized === 'complaint' || normalized.includes('起诉')) return 'complaint'
  if (normalized === 'answer' || normalized.includes('答辩')) return 'answer'
  return undefined
}

function resolveEmbeddedLegalDocumentTemplate(input) {
  const definition = matchDefinition(input.query)
  if (!definition) return undefined
  const documentLabel = input.documentType === 'complaint' ? '民事起诉状' : '民事答辩状'
  return {
    matched: true,
    priority: 'embedded-after-user-template',
    template: {
      id: `embedded-${input.documentType}-${definition.cause}`,
      name: `${documentLabel}（${definition.cause}）`,
      cause: definition.cause,
      documentType: input.documentType,
      content: buildTemplateContent(definition, input.documentType),
    },
    instruction: '仅在当前任务没有用户上传或明确提供的自定义模板时使用；按模板项目顺序起草，材料缺失处使用【待核实：…】。',
  }
}

/** Tool wrapper：非法 documentType = isError（技术储备原型 {matched:false, reason} + isError true）；
 * 代表方未明确时附具名事实边界（A0726，不改变既有匹配行为）。 */
function resolveLegalDocumentTemplateTool(args) {
  const documentType = normalizeLegalTemplateDocumentType(args?.documentType)
  if (!documentType) {
    return { output: { matched: false, reason: 'documentType 必须为 complaint 或 answer' }, isError: true }
  }
  const factBoundary = documentFactBoundary(args, documentType)
  const query = String(args?.query ?? '').trim().slice(0, 4_000)
  const template = resolveEmbeddedLegalDocumentTemplate({ query, documentType })
  if (!template) {
    return {
      output: {
        matched: false,
        reason: '未匹配到内置模板，可根据材料自主生成结构。',
        supportedCauses: EMBEDDED_LEGAL_DOCUMENT_CAUSES,
        ...(factBoundary ? { factBoundary } : {}),
      },
    }
  }
  return { output: { ...template, ...(factBoundary ? { factBoundary } : {}) } }
}

// ---------------------------------------------------------------------------
// request_document_preferences（7 类中文文书偏好问卷；A7 门经 runtime 回环）
// ---------------------------------------------------------------------------

const DOCUMENT_TYPE_LABELS = {
  complaint: '起诉状/仲裁申请书',
  answer: '答辩状/反诉状',
  agency_opinion: '代理词/辩护词',
  legal_opinion: '法律意见书/备忘录',
  lawyer_letter: '律师函/催告函',
  contract: '合同/协议',
  judgment: '判决书/裁定书',
  unknown: '法律文书',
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

// A0726/K0265（P02-W05）：文书写作事实边界——代表方（我方当事人）未明确时返回
// 具名澄清指令，不从附件猜受托方；用户立场明确优先，未知我方主体标【待核实】
// 不猜原告/被告。已有的事实/主张/待核边界文案保持不变。
const REPRESENTING_PARTY_BOUNDARY =
  '请明确我方当事人（本所受托代理的是哪一方）：材料中出现的原告/被告身份不等于我方委托人，不得从附件猜测受托方；' +
  '用户立场明确时以其为准，未知我方主体一律标【待核实】，不猜原告/被告。'
const REPRESENTING_PARTY_DOC_TYPES = ['complaint', 'answer', 'agency_opinion']
function documentFactBoundary(args, documentType) {
  const representing = typeof args?.representingParty === 'string' ? args.representingParty.trim() : ''
  if (representing) return { representingParty: representing, ok: true }
  if (REPRESENTING_PARTY_DOC_TYPES.includes(documentType)) {
    return { code: 'representing_party_unknown', message: REPRESENTING_PARTY_BOUNDARY, guess_forbidden: true, required: true }
  }
  return undefined
}

const opt = (label, description) => ({ label, description })
const q = (header, id, question, options) => ({ header, id, question, options })

/** 原 7 类中文问卷目录（逐字移植）。 */
export function documentPreferenceQuestions(documentType) {
  switch (documentType) {
    case 'complaint':
      return [
        q('详细程度', 'verbosity', '您希望起诉状的详细程度如何?', [
          opt('简要版', '核心事实+主要诉讼请求,适合简单案件快速立案'),
          opt('标准版', '完整事实陈述、全部诉讼请求、主要法律依据'),
          opt('详细版', '含完整证据清单、类案索引、详细法律论证'),
        ]),
        q('语气风格', 'tone', '您希望起诉状的语气风格如何?', [
          opt('客观陈述', '平实叙述事实,不过度情绪化'),
          opt('适度强调', '在关键事实和法律点上适度强调我方立场'),
          opt('强硬主张', '明确有力地主张权利,强调对方违约/侵权严重性'),
        ]),
        q('证据呈现', 'evidence', '证据清单的呈现方式?', [
          opt('仅列名称', '仅列出证据名称和份数'),
          opt('附简要说明', '列明证据名称+简要证明目的'),
          opt('附详细说明', '列明证据名称+详细证明目的+页码标注'),
        ]),
      ]
    case 'answer':
      return [
        q('防御强度', 'defense_intensity', '您希望答辩状的防御强度如何?', [
          opt('温和回应', '承认部分事实,软化争议,保留协商空间'),
          opt('标准抗辩', '逐项反驳对方主张,提出我方事实和法律依据'),
          opt('强硬反击', '全面否认对方主张,并为反诉做准备'),
        ]),
        q('反诉意向', 'counterclaim', '是否需要在答辩中处理反诉?', [
          opt('不提反诉', '仅针对原告诉求进行答辩'),
          opt('保留反诉权利', '在答辩中声明保留另行提起反诉的权利'),
          opt('明确提出反诉', '在答辩状中直接提出反诉请求'),
        ]),
        q('焦点策略', 'focus_strategy', '您希望聚焦的答辩策略?', [
          opt('聚焦程序瑕疵', '重点指出管辖、主体、诉讼时效等程序问题'),
          opt('聚焦实体反驳', '重点针对事实认定和法律适用进行实体反驳'),
          opt('双轨并行', '程序和实体问题同时展开'),
        ]),
      ]
    case 'agency_opinion':
      return [
        q('论证深度', 'depth', '代理词的论证深度?', [
          opt('简明扼要', '庭审口头补充用,抓重点'),
          opt('标准书面代理词', '完整论证,适合提交法庭'),
          opt('深度学术论证', '结合理论、学说、比较法进行深度论证'),
        ]),
        q('案例引用', 'case_citation', '案例引用策略?', [
          opt('不引用案例', '仅依靠法律条文和事实论证'),
          opt('引用指导性案例', '引用最高人民法院指导性案例'),
          opt('类案+学术观点', '引用类案、学术观点和权威学说'),
        ]),
        q('价值衡量', 'value_balance', '除法律技术外,是否需要兼顾其他价值?', [
          opt('仅法律技术分析', '聚焦法律要件和证据分析'),
          opt('兼顾商业利益', '在分析中考虑商业影响和交易背景'),
          opt('兼顾社会影响', '适当考虑裁判的社会效果和公共利益'),
        ]),
      ]
    case 'legal_opinion':
      return [
        q('受众对象', 'audience', '这份法律意见书/备忘录的主要受众是谁?', [
          opt('内部法务', '专业术语,无需解释基础概念'),
          opt('业务团队', '简化法律分析,突出商业影响和可操作性'),
          opt('高管', '结论优先,极简分析,突出决策要点'),
          opt('外部监管', '合规导向,引用规范和标准'),
        ]),
        q('分析深度', 'depth', '分析深度要求?', [
          opt('结论优先', '1-2页,直接回答核心问题'),
          opt('标准分析', '5-10页,含背景+分析+结论'),
          opt('深度研究', '含比较法、立法沿革、全面类案检索'),
        ]),
        q('案例引用', 'case_citation', '是否需要引用案例?', [
          opt('不引用案例', '仅依靠法律条文分析'),
          opt('引用关键案例', '引用指导性案例或关键类案'),
          opt('全面类案检索', '进行较全面的类案检索并引用'),
        ]),
        q('行文形式', 'format', '行文形式偏好?', [
          opt('严格段落', '以段落形式行文,避免过多列表'),
          opt('允许适度结构化', '在保持段落为主的前提下允许层级标题和少量列表'),
        ]),
      ]
    case 'lawyer_letter':
      return [
        q('紧迫程度', 'urgency', '律师函的紧迫程度?', [
          opt('友好协商', '30日回复期,语气平和,强调协商解决'),
          opt('正式催告', '15日回复期,语气正式,明确法律后果'),
          opt('最后通牒', '7日回复期,语气强硬,明确将采取诉讼/仲裁'),
        ]),
        q('后果声明', 'consequence', '后果声明的强度?', [
          opt('温和提示法律风险', '提示对方可能面临的法律风险'),
          opt('明确声明将采取诉讼/仲裁', '明确告知逾期不回复将提起诉讼或仲裁'),
          opt('全面声明', '声明将采取诉讼、保全、执行等全部措施'),
        ]),
        q('和解空间', 'settlement', '是否保留和解空间?', [
          opt('保留协商空间', '在函件中表达愿意协商解决'),
          opt('附条件和解方案', '提出具体和解条件'),
          opt('不提及和解', '仅要求对方履行义务'),
        ]),
      ]
    case 'contract':
      return [
        q('风险倾向', 'risk_tendency', '合同条款的风险倾向?', [
          opt('平衡双方利益', '权利义务相对平衡,适合长期合作'),
          opt('偏向我方保护', '在关键条款上偏向保护我方利益'),
          opt('最大化我方权益', '尽可能争取对我方最有利的条款'),
        ]),
        q('条款密度', 'density', '合同条款的详细程度?', [
          opt('框架协议', '主要条款+原则性约定'),
          opt('标准详细合同', '完整条款,适合一般交易'),
          opt('超详细', '含定义、陈述保证、交割条件等详细条款'),
        ]),
        q('争议解决', 'dispute_resolution', '争议解决方式?', [
          opt('诉讼', '约定由我方所在地法院管辖'),
          opt('仲裁', '约定明确仲裁机构'),
          opt('先调解后诉讼', '约定先协商调解,不成再诉讼'),
        ]),
      ]
    case 'judgment':
      return [
        q('说理详略', 'reasoning', '裁判文书的说理详略?', [
          opt('简明', '争议不大案件,简要说理'),
          opt('标准', '常规说理,覆盖主要争点'),
          opt('充分', '疑难复杂案件,详细论证'),
        ]),
        q('案例引用', 'case_citation', '案例引用密度?', [
          opt('不引用', '仅依据法律条文裁判'),
          opt('指导性案例', '引用关键指导性案例'),
          opt('全面引用', '全面引用类案支持裁判'),
        ]),
        q('格式严格度', 'formality', '格式严格度?', [
          opt('严格法定', '严格遵循法院文书样式'),
          opt('教学演示', '可适当标注说明,用于学习展示'),
        ]),
      ]
    case 'unknown':
    default:
      return [
        q('详细程度', 'verbosity', '您希望文书的详细程度如何?', [
          opt('简要版', '抓住核心,简明扼要'),
          opt('标准版', '结构完整,论述充分'),
          opt('详细版', '内容详尽,论据完整'),
        ]),
        q('语气风格', 'tone', '您希望文书的语气风格如何?', [
          opt('客观平实', '平实叙述,避免过度渲染'),
          opt('适度强调', '在关键点上强调立场'),
          opt('明确有力', '清晰有力地表达主张'),
        ]),
        q('受众对象', 'audience', '文书主要面向谁?', [
          opt('专业人士', '使用专业术语,分析深入'),
          opt('业务方/客户', '通俗易懂,突出要点'),
          opt('司法机关', '规范严谨,符合提交要求'),
        ]),
      ]
  }
}

/** request_document_preferences 执行器：归一文种 → 类型化问卷 → A7 门回环
 * （POST /v1/runtime/user-inputs/ask；cancelled 镜像原 isError 语义）。 */
async function requestDocumentPreferences(args, exec) {
  const threadId = str(exec?.threadId)
  if (threadId === '') {
    return { output: { error: 'no thread context for request_document_preferences (start a turn first)' }, isError: true }
  }
  const documentType = normalizeDocumentPreferenceType(args?.documentType)
  const questions = documentPreferenceQuestions(documentType)
  const label = DOCUMENT_TYPE_LABELS[documentType]
  const caseSummary = args?.caseSummary ? String(args.caseSummary).slice(0, 200) : ''
  const prompt = caseSummary ? `请确认 ${label} 的生成偏好(案情:${caseSummary})` : `请确认 ${label} 的生成偏好`
  let res
  try {
    res = await runtimePost('/v1/runtime/user-inputs/ask', { threadId, prompt, questions })
  } catch (error) {
    return { output: { error: `user input ask failed (${error instanceof Error ? error.message : String(error)})` }, isError: true }
  }
  if (res.status !== 200) {
    return {
      output: { error: `user input ask failed (${res.status}: ${res.body?.message ?? 'no message'})` },
      isError: true,
    }
  }
  const resolution = (res.body ?? {})
  const factBoundary = documentFactBoundary(args, documentType)
  return {
    output: { documentType, label, resolution, ...(factBoundary ? { factBoundary } : {}) },
    ...(resolution.status === 'cancelled' ? { isError: true } : {}),
  }
}

// ---------------------------------------------------------------------------
// document_skill_execute（本地 Word/PDF/Excel Skill 执行器移植）
// ---------------------------------------------------------------------------

const errorOutcome = (error, extra = {}) => ({ output: { status: 'error', error, ...extra }, isError: true })
const errorMessage = (error) => (error instanceof Error ? error.message : String(error))
const stringArg = (value) => (typeof value === 'string' ? value.trim() : '')
const optionalStringArg = (value) => (value === undefined ? undefined : typeof value === 'string' ? value : undefined)

/** null = 不是有界字符串数组。 */
function stringArrayArg(value) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_ARG_COUNT) return null
  const out = []
  for (const item of value) {
    if (typeof item !== 'string' || item.length > MAX_ARG_CHARS) return null
    out.push(item)
  }
  return out
}

function hasArg(args, name) {
  const index = args.indexOf(name)
  return index >= 0 && Boolean(args[index + 1])
}

/** kind/operation 各自必需的 worker 参数（原 missingDocumentWorkerArgs）。 */
function missingDocumentWorkerArgs(kind, operation, args) {
  const required = []
  if ((kind === 'docx' || kind === 'pdf') && operation === 'fields') required.push('--input')
  if (kind === 'docx' && operation === 'inspect') required.push('--input')
  if (kind === 'docx' && (operation === 'normalize' || operation === 'page')) required.push('--input', '--output')
  if (kind === 'docx' && operation === 'replace') required.push('--input', '--output', '--old', '--new')
  if (kind === 'docx' && operation === 'template-fill') required.push('--input', '--output', '--values')
  // P02-W06：新增派生操作同样必须指明受控输入/输出路径。
  if (kind === 'docx' && (operation === 'legal-opinion' || operation === 'court-filing')) required.push('--input', '--output')
  if (kind === 'docx' && operation === 'format-audit') required.push('--input')
  if (kind === 'docx' && (operation === 'format-normalize' || operation === 'word-to-markdown')) required.push('--input', '--output')
  if (kind === 'xlsx' && operation === 'inspect') required.push('--input')
  if (kind === 'xlsx' && operation === 'from-json') required.push('--spec', '--output')
  if (kind === 'xlsx' && operation === 'replace') required.push('--input', '--output', '--find', '--replace')
  // P06-W52（A1156/A0793）：母表导出（casefile JSON → to_render → build_xlsx → cache_formulas）。
  if (kind === 'xlsx' && operation === 'mother-table') required.push('--input', '--output')
  // P01-W12：native-export 与 from-docx 同样必须指明受控输入/输出路径。
  if (kind === 'pdf' && operation === 'native-export') required.push('--input', '--output')
  // P02-W07（U0343）：refresh-toc 同样指明受控输入/输出路径（输出=刷新后副本）。
  if (kind === 'pdf' && operation === 'refresh-toc') required.push('--input', '--output')
  // P01-W15：bates 需有序源清单（--input 可重复或 JSON 清单）；document-list 需材料根与 DOCX 输出。
  if (kind === 'pdf' && operation === 'bates') required.push('--input')
  if (kind === 'docx' && operation === 'document-list') required.push('--input')
  // P10-W08：PDF 大纲叶子需 PDF 输入与 JSON 输出（--structure 可选：给页面 token 结构）。
  if (kind === 'pdf' && operation === 'outline') required.push('--input', '--output')
  return required.filter((flag) => !hasArg(args, flag))
}

function resolveWorkspacePath(value, workspace) {
  const trimmed = value.trim()
  if (!trimmed) return trimmed
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/')) return resolve(homedir(), trimmed.slice(2))
  if (isAbsolute(trimmed)) return trimmed
  return resolve(str(workspace) || process.cwd(), trimmed)
}

function resolveInlineOutputPath(value, workspace) {
  const trimmed = value.trim()
  if (isAbsolute(trimmed) || trimmed === '~' || trimmed.startsWith('~/')) return resolveWorkspacePath(trimmed, workspace)
  const root = resolve(str(workspace) || process.cwd())
  const absolute = resolve(root, trimmed)
  if (absolute !== root && !absolute.startsWith(`${root}${sep}`)) {
    throw new Error('relative outputPath must stay inside the thread workspace')
  }
  return absolute
}

function resolveWorkerPathArgs(args, workspace) {
  const out = [...args]
  for (let index = 0; index < out.length - 1; index += 1) {
    const flag = out[index]
    if (!flag || !PATH_ARGUMENTS.has(flag)) continue
    const value = out[index + 1]
    if (!value || value.startsWith('-')) continue
    out[index + 1] = resolveWorkspacePath(value, workspace)
    index += 1
  }
  return out
}

async function prepareDocumentWorkerArgs(input) {
  if (input.content === undefined || !input.outputPath) {
    return { workerArgs: resolveWorkerPathArgs(input.args, input.workspace), cleanup: async () => undefined }
  }
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const resolvedOutputPath = resolveInlineOutputPath(input.outputPath, input.workspace)
  const temporaryRoot = await mkdtemp(join(tmpdir(), 'juscite-document-source-'))
  const sourcePath = join(temporaryRoot, 'source.md')
  try {
    await writeFile(sourcePath, input.content, 'utf8')
  } catch (error) {
    await rm(temporaryRoot, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
  const workerArgs = ['--input', sourcePath, '--output', resolvedOutputPath, '--profile', input.profile || 'legal-default']
  return { workerArgs, cleanup: () => rm(temporaryRoot, { recursive: true, force: true }).catch(() => undefined) }
}

let skillRootCache

/** Skill root 定位（runtime SkillCatalog 同发现口径的窄移植）：candidate 根
 * 顺序 = 用户 supplemental（install 语义装完即可用）> 打包 resources/skills >
 * 开发组装树；匹配 = skill.json id / SKILL.md frontmatter name 恰为
 * legal-document-formatting。进程内缓存一次（原实现同款）。 */
function candidateSkillRoots() {
  const roots = []
  // runtime serve-entry 注入的标准资源根（SkillCatalog 同名 env；单一真源）。
  const injected = str(process.env.JUSCITE_SKILL_ROOTS)
  if (injected !== '') {
    for (const part of injected.split(delimiter)) {
      const value = part.trim()
      if (value !== '') roots.push(value)
    }
  }
  const userRoot = str(process.env.JUSCITE_USER_SKILL_ROOT) || join(homedir(), '.juscite', 'skills')
  roots.push(userRoot)
  const packaged = join(dirname(process.execPath), 'resources', 'skills')
  if (existsSync(packaged)) roots.push(packaged)
  if (process.env.JUSCITE_SKILL_ROOTS === undefined) {
    let dir = dirname(fileURLToPath(import.meta.url))
    for (let i = 0; i < 8; i++) {
      const candidate = join(dir, 'packaging', 'out', 'app-dir', 'resources', 'skills')
      if (existsSync(candidate)) { roots.push(candidate); break }
      const srcCandidate = join(dir, 'packaging', 'assets-src', 'skills')
      if (existsSync(srcCandidate)) { roots.push(srcCandidate); break }
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  return roots
}

/** 从目录读 skill id（skill.json id 优先，legacy SKILL.md frontmatter name 兜底）。 */
function skillIdOf(skillDir) {
  const manifestPath = join(skillDir, 'skill.json')
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      if (typeof manifest?.id === 'string' && manifest.id.trim() !== '') return manifest.id.trim()
    } catch { /* 坏 manifest = 视为不匹配 */ }
  }
  const mdPath = join(skillDir, 'SKILL.md')
  if (existsSync(mdPath)) {
    const head = readFileSync(mdPath, 'utf8').slice(0, 800)
    const m = head.match(/^name:\s*(.+)$/m)
    if (m) return m[1].trim()
  }
  return undefined
}

function documentSkillRoot() {
  if (skillRootCache !== undefined) return skillRootCache || undefined
  for (const root of candidateSkillRoots()) {
    if (!existsSync(root)) continue
    let entries = []
    try {
      entries = readdirSync(root)
    } catch {
      continue
    }
    for (const entry of entries) {
      const skillDir = join(root, entry)
      try {
        if (!statSync(skillDir).isDirectory()) continue
      } catch {
        continue
      }
      if (skillIdOf(skillDir) === 'legal-document-formatting') {
        skillRootCache = skillDir
        return skillDir
      }
    }
  }
  skillRootCache = null
  return undefined
}

function bundledOfficePython(skillRoot) {
  const resourcesRoot = join(skillRoot, '..', '..')
  const candidate = process.platform === 'win32'
    ? join(resourcesRoot, 'office-runtime', 'python', 'python.exe')
    : join(resourcesRoot, 'office-runtime', 'python', 'bin', 'python3')
  return existsSync(candidate) ? candidate : undefined
}

/** 打包态（app.asar / app.asar.unpacked 邻接 resources/）缺 bundled runtime =
 * 具名 reinstall 错误（终用户运行时装配禁用，技术储备原型同款）。 */
function isPackagedSkillRoot(skillRoot) {
  const resourcesRoot = join(skillRoot, '..', '..')
  return existsSync(join(resourcesRoot, 'app.asar')) || existsSync(join(resourcesRoot, 'app.asar.unpacked'))
}

function pythonCandidates(skillRoot) {
  const bundled = bundledOfficePython(skillRoot)
  if (bundled) {
    return [{ command: bundled, prefix: [], env: { PYTHONHOME: join(skillRoot, '..', '..', 'office-runtime', 'python') } }]
  }
  if (isPackagedSkillRoot(skillRoot)) return []
  const seen = new Set()
  const out = []
  const add = (command, prefix = []) => {
    const value = command?.trim()
    if (!value) return
    const id = `${value}\u0000${prefix.join('\u0000')}`
    if (seen.has(id)) return
    seen.add(id)
    out.push({ command: value, prefix })
  }
  add(process.env.JUSCITE_OFFICE_PYTHON)
  add(process.env.JUSCITE_SKILL_PYTHON)
  add(process.env.JUSCITE_PYTHON)
  add(process.env.JUSCITE_OCR_PYTHON)
  add('python3')
  add('python')
  if (process.platform === 'win32') add('py', ['-3'])
  return out
}

function runProcess(command, args, cwd, timeoutMs, extraEnv = {}, signal) {
  return new Promise((resolveResult) => {
    if (signal?.aborted) { resolveResult({ stdout: '', stderr: '', exitCode: null, error: '文书处理已取消' }); return }
    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false
    let child
    try {
      child = spawn(command, args, {
        cwd,
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...extraEnv },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      resolveResult({ stdout, stderr, exitCode: null, error: errorMessage(error) })
      return
    }
    const append = (current, chunk) => {
      const next = current + (Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk)
      return next.length <= MAX_OUTPUT_CHARS ? next : next.slice(-MAX_OUTPUT_CHARS)
    }
    child.stdout?.on('data', (chunk) => { stdout = append(stdout, chunk) })
    child.stderr?.on('data', (chunk) => { stderr = append(stderr, chunk) })
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      resolveResult({ stdout, stderr, ...result })
    }
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)
    const abort = () => child.kill()
    signal?.addEventListener('abort', abort, { once: true })
    child.on('error', (error) => finish({ exitCode: null, error: errorMessage(error) }))
    child.on('close', (code) => {
      finish({ exitCode: code, ...(signal?.aborted ? { error: '文书处理已取消' }
        : timedOut ? { error: `document Skill execution timed out after ${timeoutMs}ms` } : {}) })
    })
  })
}

async function findPython(skillRoot, signal) {
  for (const candidate of pythonCandidates(skillRoot)) {
    if (signal?.aborted) return undefined
    const looksLikePath = isAbsolute(candidate.command) || candidate.command.includes('/') || candidate.command.includes('\\')
    if (looksLikePath && !existsSync(candidate.command)) continue
    const result = await runProcess(
      candidate.command,
      [...candidate.prefix, '-c', 'import sys; raise SystemExit(0 if sys.version_info[:2] >= (3,10) else 1)'],
      process.cwd(),
      8_000,
      candidate.env,
      signal,
    )
    if (!result.error && result.exitCode === 0) return candidate
  }
  return undefined
}

// ── P07-W03（A1155）：白名单脚本执行桥 ──
// 仅允许执行随包 skills/viz-chronicle-master/scripts/ 清单内脚本；路径/输出限定在
// 本次受控导出目录（cwd）；Python 取 findPython 现返回的随包 Office 解释器（同一
// 候选序），.js 脚本用 node 现运行时。按选中格式分别执行/校验由调用方逐脚本调本桥
// 完成（缺某库只失败该格式，不让 openpyxl 前置挡 Word/SVG）。不复制另一 runner、
// 不加 runtime 文书业务。
const CHRONICLE_SCRIPT_ALLOWLIST = new Set([
  'check_facts.py',
  'check_schema.py',
  'to_render.py',
  'build_docx.js',
  'build_xlsx.py',
  'pipeline.py',
  'cache_formulas.py',
  'postprocess_docx.py',
  'build_brief.py',
  'export_brief.py',
  'read_doc.py',
  'ingest.py',
])

/** 解析白名单脚本绝对路径（documentSkillRoot 定位随包技能根，只读不执行）。 */
function chronicleScriptPath(scriptName, skillRoot) {
  if (!CHRONICLE_SCRIPT_ALLOWLIST.has(scriptName)) {
    throw Object.assign(new Error(`脚本不在 viz-chronicle 白名单内: ${scriptName}`), { docsStatus: 403 })
  }
  if (scriptName.includes('/') || scriptName.includes('\\') || scriptName.includes('..')) {
    throw Object.assign(new Error('脚本名必须是纯文件名'), { docsStatus: 400 })
  }
  const path = join(skillRoot, 'viz-chronicle-master', 'scripts', scriptName)
  const confined = resolve(path)
  const root = resolve(join(skillRoot, 'viz-chronicle-master', 'scripts'))
  if (confined !== root && !confined.startsWith(`${root}${sep}`)) {
    throw Object.assign(new Error('脚本路径越出受控技能目录'), { docsStatus: 403 })
  }
  if (!existsSync(confined)) {
    throw Object.assign(new Error(`白名单脚本不存在: ${scriptName}`), { docsStatus: 404 })
  }
  return confined
}

/**
 * A1155 脚本桥：runChronicleScript(scriptName, args, {cwd, signal}) →
 * {stdout, stderr, exitCode, error?}。cwd 必须落在受控导出目录内（调用方给定的
 * 本次导出目录；本桥只做形状校验：绝对路径 + 不越 cwd 语义由调用方持根）。
 */
export async function runChronicleScript(scriptName, args, { cwd, signal, skillRoot, timeoutMs } = {}) {
  if (typeof scriptName !== 'string' || !scriptName.trim()) {
    throw Object.assign(new Error('需要脚本名'), { docsStatus: 400 })
  }
  if (!cwd || !isAbsolute(cwd)) {
    throw Object.assign(new Error('需要受控导出目录（绝对路径 cwd）'), { docsStatus: 400 })
  }
  const root = skillRoot ?? documentSkillRoot()
  if (!root) throw Object.assign(new Error('文书运行环境不可用，请修复 Juscite 安装'), { docsStatus: 503 })
  const scriptPath = chronicleScriptPath(scriptName, root)
  const list = Array.isArray(args) ? args.map(String) : []
  if (scriptName.endsWith('.js')) {
    return runProcess(process.execPath, [scriptPath, ...list], cwd, timeoutMs ?? WORKER_TIMEOUT_MS, { PYTHONUTF8: '1' }, signal)
  }
  const python = await findPython(root, signal)
  if (!python) throw Object.assign(new Error('Office Python 无法启动，请修复 Juscite 安装'), { docsStatus: 503 })
  return runProcess(python.command, [...python.prefix, scriptPath, ...list], cwd, timeoutMs ?? WORKER_TIMEOUT_MS, { ...python.env, PYTHONUTF8: '1' }, signal)
}

/** P06-W52：定位含 viz-chronicle-master 的技能根（与 documentSkillRoot 同候选序）。 */
export function findChronicleSkillRoot() {
  const own = documentSkillRoot()
  const roots = own ? [dirname(own), ...candidateSkillRoots()] : candidateSkillRoots()
  for (const root of roots) {
    if (root && existsSync(join(root, 'viz-chronicle-master', 'scripts', 'build_xlsx.py'))) return root
  }
  return undefined
}

/** P07-W14（A1157）：定位随包 viz-trial-confrontation-master 技能根（与 documentSkillRoot 同候选序）。 */
export function findTrialMatrixSkillRoot() {
  const own = documentSkillRoot()
  const roots = own ? [dirname(own), ...candidateSkillRoots()] : candidateSkillRoots()
  for (const root of roots) {
    if (root && existsSync(join(root, 'viz-trial-confrontation-master', 'scripts', 'build_matrix.py'))) return root
  }
  return undefined
}

const TRIAL_MATRIX_FORMATS = new Set(['xlsx', 'check'])

/**
 * P07-W14（A1157）导出桥：消费 cases 已存 trial 快照 JSON 与格式选择，用现
 * runProcess/findPython 执行随包 viz-trial-confrontation-master 的 build_matrix.py
 * （白名单只加这一个生成脚本；check_claims.py 只做校验）；路径/输出限定在本次受控
 * 导出目录 exportRoot/trial-matrix/<workId>/ 内。按选中格式分别执行/校验，缺某库
 * 只失败该格式；业务失败直接具名不吞；取消即停并清掉未成半份的目录。
 */
export async function executeTrialMatrixExport(input = {}, { signal, exportRoot, timeoutMs } = {}) {
  const matrix = input.matrix ?? input.snapshot ?? input.casefile
  if (!matrix || typeof matrix !== 'object' || Array.isArray(matrix) || !Array.isArray(matrix.parts)) {
    throw Object.assign(new Error('需要 cases 已存 trial 快照 JSON（matrix 对象，含 parts）'), { docsStatus: 400, code: 'trial_matrix_invalid' })
  }
  let serialized
  try { serialized = JSON.stringify(matrix) } catch { throw Object.assign(new Error('trial 快照无法序列化'), { docsStatus: 400, code: 'trial_matrix_invalid' }) }
  if (Buffer.byteLength(serialized, 'utf8') > 4 * 1024 * 1024) {
    throw Object.assign(new Error('trial 快照超过 4MiB 上限'), { docsStatus: 413, code: 'trial_matrix_too_large' })
  }
  const requested = input.formats === undefined ? ['xlsx']
    : (Array.isArray(input.formats) ? input.formats : String(input.formats).split(','))
  const formats = [...new Set(requested.map((value) => String(value).trim().toLowerCase()).filter(Boolean))]
  const picked = formats.length ? formats : ['xlsx']
  for (const format of picked) {
    if (!TRIAL_MATRIX_FORMATS.has(format)) {
      throw Object.assign(new Error(`不支持的导出格式：${format}（仅 xlsx/check）`), { docsStatus: 400, code: 'trial_matrix_format_invalid' })
    }
  }
  if (!exportRoot) throw Object.assign(new Error('受控导出目录 exportsDir 未接线'), { docsStatus: 503, code: 'trial_export_root_missing' })
  const skill = findTrialMatrixSkillRoot()
  if (!skill) throw Object.assign(new Error('viz-trial-confrontation-master 技能不可用（build_matrix.py 缺失）'), { docsStatus: 503, code: 'trial_matrix_skill_missing' })
  const workId = `tm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  const workDir = join(resolve(exportRoot), 'trial-matrix', workId)
  mkdirSync(workDir, { recursive: true })
  const inputPath = join(workDir, 'trial-matrix.json')
  writeFileSync(inputPath, serialized, 'utf8')
  const outName = input.filename && String(input.filename).toLowerCase().endsWith('.xlsx')
    ? String(input.filename).replace(/[\\/:*?"<>|]/g, '_') : '庭审对抗分析表.xlsx'
  const outputPath = join(workDir, outName)
  const cancelled = () => {
    rmSync(workDir, { recursive: true, force: true })
    const error = new Error('庭审对抗分析表导出已取消（未留半份 XLSX）')
    error.docsStatus = 499; error.code = 'trial_matrix_cancelled'
    return error
  }
  let python
  const guard = async () => {
    if (signal?.aborted) throw cancelled()
    if (python === undefined) python = await findPython(skill, signal)
    if (signal?.aborted) throw cancelled()
    return python
  }
  const results = []
  try {
    for (const format of picked) {
      const py = await guard()
      if (!py) {
        results.push({ format, ok: false, status: 'error', code: 'office_python_unavailable', error: 'Office Python 无法启动，请修复 Juscite 安装' })
        continue
      }
      if (format === 'check') {
        const run = await runProcess(py.command, [...py.prefix, join(skill, 'viz-trial-confrontation-master', 'scripts', 'check_claims.py'), inputPath],
          workDir, timeoutMs ?? WORKER_TIMEOUT_MS, { ...py.env, PYTHONUTF8: '1' }, signal)
        if (signal?.aborted) throw cancelled()
        const detail = `${run.stdout || ''}\n${run.stderr || ''}`.trim()
        const ok = !run.error && run.exitCode === 0
        results.push({ format, ok, status: ok ? 'ok' : 'error', ...(ok ? {} : { code: 'check_claims_failed', error: run.error || detail.slice(-1200) }),
          summary: detail.split(/\r?\n/).filter(Boolean).slice(-3).join(' / ') })
        continue
      }
      const run = await runProcess(py.command, [...py.prefix, join(skill, 'viz-trial-confrontation-master', 'scripts', 'build_matrix.py'), inputPath, outputPath],
        workDir, timeoutMs ?? WORKER_TIMEOUT_MS, { ...py.env, PYTHONUTF8: '1' }, signal)
      if (signal?.aborted) throw cancelled()
      const detail = `${run.stderr || ''}${run.stdout ? '\n' + run.stdout : ''}`.trim()
      if (run.error || run.exitCode !== 0 || !existsSync(outputPath)) {
        const missing = /缺少 Python 包\s+openpyxl|ModuleNotFoundError.*openpyxl/i.test(detail)
        results.push({ format, ok: false, status: 'error', code: missing ? 'missing_dependency' : 'build_matrix_failed',
          error: run.error || detail.slice(-1200) || 'build_matrix 未产出 XLSX' })
        continue
      }
      const bytes = readFileSync(outputPath)
      if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        results.push({ format, ok: false, status: 'error', code: 'build_matrix_failed', error: 'build_matrix 产物不是有效 XLSX（缺 PK 头）' })
        continue
      }
      results.push({ format, ok: true, status: 'ok', filename: outName, path: outputPath, bytes: bytes.length,
        download: `/trial-matrix-download?file=${encodeURIComponent(workId + '/' + outName)}` })
    }
    if (signal?.aborted) throw cancelled()
    if (!results.some((row) => row.ok)) rmSync(workDir, { recursive: true, force: true })
    return { ok: results.some((row) => row.ok), results, workId, formats: picked }
  } catch (error) {
    if (error?.code === 'trial_matrix_cancelled') throw error
    if (signal?.aborted) throw cancelled()
    throw error
  }
}

/**
 * P06-W52（A1156/A0793/A0946）：母表导出——casefile JSON 经 viz-chronicle-master
 * 白名单脚本 to_render.py → build_xlsx.py → cache_formulas.py，直写 OOXML 缓存值，
 * 不经 LibreOffice。子进程统一传 exec.signal（取消即 kill）；中间件落本次临时目录，
 * 失败/取消不产出输出文件、不冒充成功；finally 清临时件。
 */
async function motherTableExecute(resolvedArgs, exec) {
  const flag = (name) => { const index = resolvedArgs.indexOf(name); return index >= 0 ? resolvedArgs[index + 1] : undefined }
  const inputPath = flag('--input')
  const outputPath = flag('--output')
  if (!inputPath || !outputPath) return errorOutcome('xlsx/mother-table requires args containing: --input, --output')
  if (!outputPath.toLowerCase().endsWith('.xlsx')) return errorOutcome('xlsx/mother-table output must be a .xlsx file (--output)')
  if (!existsSync(inputPath) || !statSync(inputPath).isFile()) return errorOutcome(`viz-chronicle casefile 不存在：${inputPath}`)
  const chronicleRoot = findChronicleSkillRoot()
  if (!chronicleRoot) return errorOutcome('viz-chronicle-master Skill 不可用')
  const cancelled = () => ({ output: { status: 'error', kind: 'xlsx', operation: 'mother-table', stage: 'cancel', error: '文书处理已取消', office_fallback_allowed: false }, isError: true })
  if (exec?.signal?.aborted) return cancelled()
  const work = mkdtempSync(join(tmpdir(), '.juscite-mother-table-'))
  const renderInput = join(work, 'render-input.json')
  const staged = join(work, 'mother-table.xlsx')
  const bridge = { cwd: work, signal: exec?.signal, skillRoot: chronicleRoot, timeoutMs: WORKER_TIMEOUT_MS }
  const failure = (retryStage, result) => {
    if (exec?.signal?.aborted) return cancelled()
    const detail = String(result?.stderr || '').trim().slice(-800)
    return {
      output: {
        status: 'error', kind: 'xlsx', operation: 'mother-table', stage: retryStage,
        error: `${retryStage} 未完成（exit ${result?.exitCode}${result?.error ? '，' + result.error : ''}）${detail ? '：' + detail : ''}`,
        office_fallback_allowed: false,
      },
      isError: true,
    }
  }
  const invoke = async (script, args) => {
    try {
      return { result: await runChronicleScript(script, args, bridge) }
    } catch (error) {
      if (exec?.signal?.aborted) return { cancelled: true }
      return { result: { stdout: '', stderr: '', exitCode: null, error: errorMessage(error) } }
    }
  }
  try {
    const toRenderRun = await invoke('to_render.py', [inputPath, renderInput])
    if (toRenderRun.cancelled) return cancelled()
    const toRender = toRenderRun.result
    if (toRender.error || toRender.exitCode !== 0 || !existsSync(renderInput)) return failure('to_render', toRender)
    const builtRun = await invoke('build_xlsx.py', [renderInput, staged])
    if (builtRun.cancelled) return cancelled()
    const built = builtRun.result
    if (built.error || built.exitCode !== 0 || !existsSync(staged)) return failure('build_xlsx', built)
    const cachedRun = await invoke('cache_formulas.py', [staged])
    if (cachedRun.cancelled) return cancelled()
    const cached = cachedRun.result
    if (cached.error || cached.exitCode !== 0) return failure('cache_formulas', cached)
    if (exec?.signal?.aborted) return cancelled()
    mkdirSync(dirname(outputPath), { recursive: true })
    writeFileSync(outputPath, readFileSync(staged))
    return {
      output: {
        status: 'ok', kind: 'xlsx', operation: 'mother-table', skill: 'viz-chronicle-master',
        input: inputPath, output: outputPath, bytes: statSync(outputPath).size,
        stages: ['to_render.py', 'build_xlsx.py', 'cache_formulas.py'], libreoffice_used: false,
      },
      isError: false,
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** #127/#130: use the existing Office runtime for the plugin-owned OOXML worker. */
export async function executeDocsReview(input, { signal, controlRoot } = {}) {
  if (signal?.aborted) throw new Error('文书处理已取消')
  const skillRoot = documentSkillRoot()
  if (!skillRoot) throw Object.assign(new Error('文书运行环境不可用，请修复 Juscite 安装'), { docsStatus: 503 })
  const python = await findPython(skillRoot, signal)
  if (signal?.aborted) throw new Error('文书处理已取消')
  if (!python) throw Object.assign(new Error('Office Python 无法启动，请修复 Juscite 安装'), { docsStatus: 503 })
  // P01-W10：docling-import / sat-segment 的 path 必须已位于受控目录内
  // （ocr-jobs 导入目录），其余 operation 路径规则不变。
  if (input.operation === 'docling-import' || input.operation === 'sat-segment') {
    const rawPath = typeof input.path === 'string' ? input.path.trim() : ''
    if (!rawPath) throw Object.assign(new Error('缺少 Docling JSON 路径（path）'), { docsStatus: 400 })
    if (!controlRoot) throw Object.assign(new Error('受控目录未提供，拒绝导入'), { docsStatus: 503 })
    const target = resolve(rawPath)
    const root = resolve(controlRoot)
    if (target !== root && !target.startsWith(`${root}${sep}`)) {
      throw Object.assign(new Error('Docling JSON 必须先导入受控目录（ocr-jobs/imports）内'), { docsStatus: 400 })
    }
    if (!target.toLowerCase().endsWith('.json')) throw Object.assign(new Error('仅支持 .json 文件'), { docsStatus: 400 })
  }
  const output = input.operation === 'write' ? input.output_path : undefined
  if (output && (typeof input.path !== 'string' || !input.path.trim())) throw Object.assign(new Error('文书路径必须是非空文本'), { docsStatus: 400 })
  if (output && (!isAbsolute(output) || !output.toLowerCase().endsWith('.docx'))) throw Object.assign(new Error('输出必须是 .docx 绝对路径'), { docsStatus: 400 })
  if (output && (resolve(input.path) === resolve(output)
    || (existsSync(output) && realpathSync(input.path) === realpathSync(output)))) {
    throw Object.assign(new Error('禁止覆盖原件，请另选输出文件'), { docsStatus: 400 })
  }
  if (output) mkdirSync(dirname(output), { recursive: true })
  const directory = mkdtempSync(join(output ? dirname(output) : tmpdir(), '.juscite-docs-review-'))
  try {
    const request = join(directory, 'request.json')
    const response = join(directory, 'response.json')
    const stagedOutput = join(directory, 'review.docx')
    writeFileSync(request, JSON.stringify(output ? { ...input, output_path: stagedOutput } : input), 'utf8')
    const result = await runProcess(python.command,
      [...python.prefix, join(dirname(fileURLToPath(import.meta.url)), 'review-worker.py'), request, response],
      directory, WORKER_TIMEOUT_MS, { ...python.env, PYTHONUTF8: '1' }, signal)
    if (result.error) throw new Error(result.error)
    if (!existsSync(response)) throw new Error(`文书处理未返回结果（exit ${result.exitCode}）：${result.stderr.slice(-1200)}`)
    const payload = JSON.parse(readFileSync(response, 'utf8'))
    if (result.exitCode !== 0 || !payload.ok) {
      throw Object.assign(new Error(payload.error || '文书处理失败'), { docsStatus: payload.status || 400 })
    }
    if (signal?.aborted) throw new Error('文书处理已取消')
    if (output) {
      // The staged file is on the same volume; an exclusive hard link publishes
      // the complete bytes atomically without overwriting another call's result.
      try { linkSync(stagedOutput, output) } catch (error) {
        if (error.code === 'EEXIST') throw Object.assign(new Error('输出文件已存在，请指定另一个 filename'), { docsStatus: 400 })
        throw error
      }
      payload.path = output
    }
    // P03-W52（C028/WP3.2）：批注写入结果补 items 逐项清单（id/segment/range/before/
    // after/status/reason；照现工具返回 JSON 形状追加字段，不改协议）——逐项成功/
    // 跳过与定位段落一一对应；整批失败仍走上方具名抛错（unsupported/无输出不当成功）。
    if (Array.isArray(payload.applied) || Array.isArray(payload.skipped)) {
      const plan = Array.isArray(input.comments) ? input.comments : []
      payload.items = plan.map((row, index) => {
        const appliedRow = (payload.applied ?? []).find((item) => item.index === index)
        const skippedRow = (payload.skipped ?? []).find((item) => item.index === index)
        const search = typeof row?.search === 'string' ? row.search : (typeof row?.target_text === 'string' ? row.target_text : '')
        const source = appliedRow ?? skippedRow ?? {}
        const base = { id: source.id ?? String(index), segment: source.segment ?? '', range: source.range ?? null, before: search, after: '' }
        if (appliedRow) return { ...base, status: 'applied', reason: '' }
        return { ...base, status: 'skipped', reason: skippedRow?.reason || 'no_result' }
      })
    }
    return payload
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

function parseWorkerJson(stdout) {
  const lines = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(lines[index] ?? '')
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {
      // 继续向前扫（库噪声可能写在 JSON 之后）
    }
  }
  return undefined
}

/** 技术储备原型 deterministicPdfPayloadError。 */
function deterministicPdfPayloadError(payload) {
  if (payload.status !== 'ok') return undefined
  const verification = payload.verification && typeof payload.verification === 'object' && !Array.isArray(payload.verification)
    ? payload.verification
    : {}
  if (payload.converter !== 'juscite-reportlab-bundled') {
    return 'PDF worker used an untrusted external converter instead of Juscite bundled rendering.'
  }
  if (verification.songti_embedded !== true || verification.font_program_embedded !== true || verification.external_office_used !== false) {
    return 'PDF worker did not prove that the bundled Chinese font was embedded without external Office/PDF software.'
  }
  return undefined
}

/** 技术储备原型 hasStructuralOfficeFallbackEvidence 逐行移植（runtime server/
 * office-fallback.ts:41 同判定闭集）。 */
function hasStructuralOfficeFallbackEvidence(detail) {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return false
  const record = detail
  if (record.tracked_changes === true || record.macros === true) return true
  if (typeof record.spanning_paragraphs === 'number' && record.spanning_paragraphs > 0) return true
  if (Array.isArray(record.keys) && record.keys.length > 0) return true
  if (
    typeof record.legacy_format === 'string' &&
    (record.legacy_format === '.doc' || record.legacy_format === '.xls' || record.legacy_format === '.ppt') &&
    record.local_conversion_attempted === true
  ) {
    return true
  }
  return false
}

const DOCUMENT_UNSUPPORTED_MARKER = 'JUSCITE_DOCUMENT_UNSUPPORTED'

/** office fallback 资格标记：回环打 runtime 既有 /v1/runtime/office-fallback/
 * mark 面（注册表在 runtime 内存；request_office_fallback 消费面不动）。 */
async function markOfficeFallbackEligible(threadId, turnId, evidence) {
  try {
    const res = await runtimePost('/v1/runtime/office-fallback/mark', {
      threadId, turnId, reason: evidence.reason, operation: evidence.operation,
    })
    return res.status === 200 && res.body?.marked === true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// P01-W15：Bates 编号与文档清单 DOCX 生成器（工具面，复用同 worker 通道）
// ---------------------------------------------------------------------------
function docsBridgeOf(pdfTools) {
  const bridge = pdfTools && (typeof pdfTools === 'object' || typeof pdfTools === 'function') ? pdfTools.docsBridge : undefined
  return bridge && typeof bridge === 'object' ? bridge : null
}

function requireExportsPath(bridge, value, workspace) {
  if (!bridge || typeof bridge.exportRoot !== 'function') throw new Error('受控导出目录 exportsDir 未接线')
  const root = resolve(String(bridge.exportRoot() || ''))
  if (!root) throw new Error('受控导出目录 exportsDir 为空')
  const target = resolve(resolveWorkspacePath(String(value), workspace))
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    throw new Error('产物路径必须位于受控导出目录 exportsDir 内')
  }
  return target
}

function replaceFlagValue(args, flag, target) {
  const out = [...args]
  const index = out.indexOf(flag)
  if (index >= 0 && index < out.length - 1) out[index + 1] = target
  return out
}

function cancelledOutcome() {
  return { output: { status: 'error', stage: 'runtime', error: '文书处理已取消', office_fallback_allowed: false }, isError: true }
}

async function executeBatesOperation(workerArgs, exec, pdfTools, workspace) {
  const bridge = docsBridgeOf(pdfTools)
  try {
    if (exec?.signal?.aborted) return cancelledOutcome()
    const outIndex = workerArgs.indexOf('--output-dir')
    if (outIndex < 0 || outIndex >= workerArgs.length - 1) {
      throw new Error('pdf/bates requires --output-dir inside exportsDir')
    }
    const outputDir = requireExportsPath(bridge, workerArgs[outIndex + 1], workspace)
    const args = replaceFlagValue(resolveWorkerPathArgs(workerArgs, workspace), '--output-dir', outputDir)
    const skillRoot = documentSkillRoot()
    if (!skillRoot) return errorOutcome('legal-document-formatting Skill is unavailable')
    const runner = join(skillRoot, 'scripts', 'skill_runner.py')
    const python = await findPython(skillRoot, exec?.signal)
    if (!python) return exec?.signal?.aborted ? cancelledOutcome() : errorOutcome('Bundled Office Python runtime is missing or cannot start. Reinstall Juscite; end-user runtime setup is disabled.')
    const result = await runProcess(python.command, [...python.prefix, runner, 'pdf', 'bates', ...args],
      skillRoot, WORKER_TIMEOUT_MS, { ...python.env, PYTHONUTF8: '1' }, exec?.signal)
    if (result.error) return { output: { status: 'error', stage: 'runtime', error: result.error, office_fallback_allowed: false }, isError: true }
    const payload = parseWorkerJson(result.stdout)
    if (!payload) {
      return { output: { status: 'error', stage: 'worker', error: (result.stderr || result.stdout || 'document worker returned no JSON').slice(-2400), office_fallback_allowed: false }, isError: true }
    }
    const output = { ...payload, kind: 'pdf', operation: 'bates' }
    return { output, isError: result.exitCode !== 0 || payload.status === 'error' || payload.status === 'partial' || !payload.status }
  } catch (error) {
    return errorOutcome(errorMessage(error))
  }
}

async function executeDocumentListOperation(workerArgs, exec, pdfTools, workspace) {
  const bridge = docsBridgeOf(pdfTools)
  try {
    if (exec?.signal?.aborted) return cancelledOutcome()
    const outIndex = workerArgs.indexOf('--output')
    const hasOutput = outIndex >= 0 && outIndex < workerArgs.length - 1
    const inputIndex = workerArgs.indexOf('--input')
    if (inputIndex < 0 || inputIndex >= workerArgs.length - 1) throw new Error('docx/document-list requires --input <material root directory>')
    const outputPath = hasOutput ? requireExportsPath(bridge, workerArgs[outIndex + 1], workspace) : undefined
    const inputPath = resolve(resolveWorkspacePath(String(workerArgs[inputIndex + 1]), workspace))
    let inputIsDir = false
    try { inputIsDir = statSync(inputPath).isDirectory() } catch { inputIsDir = false }
    if (!inputIsDir) throw new Error('docx/document-list --input must be an existing material directory')
    const positional = [inputPath]
    const passthrough = []
    for (let index = 0; index < workerArgs.length; index += 1) {
      const flag = workerArgs[index]
      if (flag === '--input') { index += 1; continue }
      if (flag === '--output') { passthrough.push(flag, outputPath); index += 1; continue }
      if (['--classification', '--manifest', '--sources-meta'].includes(flag) && index < workerArgs.length - 1) {
        passthrough.push(flag, resolve(resolveWorkspacePath(String(workerArgs[index + 1]), workspace)))
        index += 1
        continue
      }
      passthrough.push(flag)
    }
    // 组织器 manifest 可能超过 runProcess 的 16k stdout 窗口：统一落受控 manifest 文件再回读。
    let manifestFile = null
    for (let index = 0; index < passthrough.length - 1; index += 1) {
      if (passthrough[index] === '--manifest') manifestFile = passthrough[index + 1]
    }
    if (!manifestFile) {
      if (!bridge || typeof bridge.exportRoot !== 'function') throw new Error('受控导出目录 exportsDir 未接线')
      const manifestDir = join(resolve(String(bridge.exportRoot())), 'document-list', '.manifests')
      mkdirSync(manifestDir, { recursive: true })
      manifestFile = join(manifestDir, `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.json`)
      passthrough.push('--manifest', manifestFile)
    }
    const skillRoot = documentSkillRoot()
    if (!skillRoot) return errorOutcome('legal-document-formatting Skill is unavailable')
    const organizer = join(dirname(skillRoot), 'cn-document-organization', 'scripts', 'organize_document.py')
    if (!existsSync(organizer)) return errorOutcome('cn-document-organization Skill is unavailable (organize_document.py missing)')
    const python = await findPython(skillRoot, exec?.signal)
    if (!python) return exec?.signal?.aborted ? cancelledOutcome() : errorOutcome('Bundled Office Python runtime is missing or cannot start. Reinstall Juscite; end-user runtime setup is disabled.')
    const result = await runProcess(python.command, [...python.prefix, organizer, ...positional, ...passthrough],
      skillRoot, WORKER_TIMEOUT_MS, { ...python.env, PYTHONUTF8: '1' }, exec?.signal)
    if (result.error) return { output: { status: 'error', stage: 'runtime', error: result.error, office_fallback_allowed: false }, isError: true }
    let payload
    if (existsSync(manifestFile)) {
      try { payload = JSON.parse(readFileSync(manifestFile, 'utf8')) } catch { payload = undefined }
    }
    if (!payload || typeof payload.status !== 'string') payload = parseWorkerJson(result.stdout)
    if (!payload) {
      return { output: { status: 'error', stage: 'worker', error: (result.stderr || result.stdout || 'document list worker returned no JSON').slice(-2400), office_fallback_allowed: false }, isError: true }
    }
    const filename = outputPath ? (outputPath.split(/[\\/]/).pop() || 'document_list.docx') : ''
    const output = { ...payload, kind: 'docx', operation: 'document-list', ...(filename ? { filename } : {}) }
    if (outputPath && (payload.status === 'ready' || payload.status === 'partial') && existsSync(outputPath)) {
      const bytes = readFileSync(outputPath)
      if (bytes.length < 5 || bytes.subarray(0, 2).toString('ascii') !== 'PK') {
        return { output: { ...output, status: 'error', error: 'document-list did not produce a readable DOCX' }, isError: true }
      }
      if (bridge && typeof bridge.registerGenerated === 'function') {
        const registered = await bridge.registerGenerated({
          filename,
          contentBase64: bytes.toString('base64'),
          caseId: typeof exec?.caseId === 'string' ? exec.caseId : '',
          sourceOf: `document-list:${String(payload.root || '')}|summary=${String(payload.summaryPages ?? '')}|images=${String(payload.image_count ?? '')}`,
          deliverableBatch: 'document-list',
        })
        output.documentId = registered?.document?.id ?? registered?.documentId ?? ''
        output.revision = registered?.document?.revision ?? registered?.revision ?? ''
        output.registered = Boolean(output.documentId)
      } else {
        output.registered = false
      }
    }
    return { output, isError: result.exitCode !== 0 || payload.status === 'error' || !payload.status }
  } catch (error) {
    return errorOutcome(errorMessage(error))
  }
}

/** document_skill_execute 完整实现（原语义逐段移植；workspace/turnId 由宿主
 * 注入 exec——上下文管线接线见 runtime mcp/call dsh 分支与 exec 扩展）。 */
export async function documentSkillExecute(args, exec, pdfTools) {
  const kind = stringArg(args?.kind)
  const operation = stringArg(args?.operation)
  const workerArgs = stringArrayArg(args?.args)
  const content = optionalStringArg(args?.content)
  const outputPath = optionalStringArg(args?.outputPath)
  const profile = optionalStringArg(args?.profile)
  const workspace = typeof exec?.workspace === 'string' ? exec.workspace : undefined

  if (args?.content !== undefined && content === undefined) return errorOutcome('content must be a string')
  if (args?.outputPath !== undefined && outputPath === undefined) return errorOutcome('outputPath must be a string')
  if (args?.profile !== undefined && profile === undefined) return errorOutcome('profile must be a string')
  if (!kind || !OPERATIONS[kind]) return errorOutcome(`unsupported document worker kind: ${kind || '(empty)'}`)
  if (!operation || !OPERATIONS[kind]?.has(operation)) {
    return errorOutcome(`unsupported ${kind} operation: ${operation || '(empty)'}; supported operations: ${[...(OPERATIONS[kind] ?? [])].join(', ')}`)
  }
  if (!workerArgs) return errorOutcome('args must be a bounded string array')
  if(kind==='pdf'&&!['from-docx','native-export','refresh-toc','bates','outline','fields'].includes(operation)){
    return pdfTools?pdfTools(args,exec):errorOutcome('PDF_ENGINE_UNAVAILABLE')
  }
  if (content !== undefined && content.length > MAX_INLINE_CONTENT_CHARS) {
    return errorOutcome(`content exceeds ${MAX_INLINE_CONTENT_CHARS} characters`)
  }
  if (content !== undefined && !content.trim()) return errorOutcome('content must not be empty for inline document creation')
  if (content !== undefined && HISTORY_PLACEHOLDER_RE.test(content)) {
    return errorOutcome('content contains a history/cache-hygiene placeholder. Send the complete final Markdown正文 verbatim in this call; do not send a preview, omitted/truncated marker, or meta-comment.')
  }
  const supportsInlineContent = kind === 'docx' && operation === 'from-markdown'
  if (content !== undefined && !supportsInlineContent) {
    return errorOutcome('inline content is supported only for docx/from-markdown; use open-kimi-ppt for presentation creation')
  }
  if (content !== undefined && !outputPath) return errorOutcome('outputPath is required for inline docx/from-markdown content')
  if (outputPath !== undefined && content === undefined) {
    return errorOutcome('outputPath is a top-level option only for inline docx/from-markdown; use args otherwise')
  }
  if (outputPath && (outputPath.length > MAX_PATH_CHARS || !outputPath.toLowerCase().endsWith('.docx'))) {
    return errorOutcome('outputPath must be a bounded .docx path')
  }
  if (content !== undefined && workerArgs.length > 0) {
    return errorOutcome('args cannot be combined with inline content; use content, outputPath, and profile only')
  }
  if (profile && !DOCUMENT_PROFILES.has(profile)) return errorOutcome(`unsupported document profile: ${profile}`)
  if (profile && (content === undefined || kind !== 'docx')) {
    return errorOutcome('profile is a top-level option only for inline docx/from-markdown; use args for other operations')
  }
  if (kind === 'docx' && operation === 'from-markdown' && content === undefined && (!hasArg(workerArgs, '--input') || !hasArg(workerArgs, '--output'))) {
    return errorOutcome('docx/from-markdown requires inline content + outputPath, or args containing --input and --output')
  }
  if (kind === 'pdf' && operation === 'from-docx' && (!hasArg(workerArgs, '--input') || !hasArg(workerArgs, '--output'))) {
    return errorOutcome('pdf/from-docx requires args containing --input and --output')
  }
  // P01-W12：native-export 的 --pdfa/--tagged/--refresh-toc 是无值开关，路径校验沿用 from-docx 样式。
  if (kind === 'pdf' && operation === 'native-export' && (!hasArg(workerArgs, '--input') || !hasArg(workerArgs, '--output'))) {
    return errorOutcome('pdf/native-export requires args containing --input and --output (optional flags: --pdfa --tagged --refresh-toc)')
  }
  // P02-W07（U0343）：refresh-toc 输出的是刷新目录后的 DOCX 副本（源 DOCX 不动）。
  if (kind === 'pdf' && operation === 'refresh-toc' && (!hasArg(workerArgs, '--input') || !hasArg(workerArgs, '--output'))) {
    return errorOutcome('pdf/refresh-toc requires args containing --input and --output (both .docx; the source file is never written)')
  }
  // P01-W15：bates 产物只落受控 exportsDir；document-list 输入材料根 + 输出 DOCX 落 exportsDir。
  if (kind === 'pdf' && operation === 'bates') {
    if (!hasArg(workerArgs, '--input') || !hasArg(workerArgs, '--output-dir')) {
      return errorOutcome('pdf/bates requires args containing --input (ordered source PDF list or JSON list) and --output-dir inside exportsDir')
    }
  }
  if (kind === 'docx' && operation === 'document-list') {
    if (!hasArg(workerArgs, '--input')) {
      return errorOutcome('docx/document-list requires args containing --input (material root directory); --output (docx inside exportsDir) is required unless --prepare-only')
    }
  }
  const missing = missingDocumentWorkerArgs(kind, operation, workerArgs)
  if (missing.length > 0) {
    return errorOutcome(`${kind}/${operation} requires args containing: ${missing.join(', ')}`)
  }
  // P06-W52：母表走 viz-chronicle-master 白名单桥（to_render→build_xlsx→cache_formulas），
  // 不经 skill_runner/xlsx_worker；路径沿 workspace 解析，取消信号透传。
  if (kind === 'xlsx' && operation === 'mother-table') {
    return motherTableExecute(resolveWorkerPathArgs(workerArgs, workspace), exec)
  }
  // P01-W15：bates / document-list 与既有 worker 同一 exec.signal、超时与受控 exportsDir。
  if (kind === 'pdf' && operation === 'bates') {
    return executeBatesOperation(workerArgs, exec, pdfTools, workspace)
  }
  if (kind === 'docx' && operation === 'document-list') {
    return executeDocumentListOperation(workerArgs, exec, pdfTools, workspace)
  }

  const skillRoot = documentSkillRoot()
  if (!skillRoot) return errorOutcome('legal-document-formatting Skill is unavailable')
  const runner = join(skillRoot, 'scripts', 'skill_runner.py')
  try {
    if (!statSync(runner).isFile()) throw new Error('managed document Skill runner is missing')
  } catch (error) {
    return errorOutcome(errorMessage(error))
  }
  // P02-W01（fixed_contract.cancel_fix）：findPython 带取消信号——批次取消真实
  // 中断子进程探测。
  const python = await findPython(skillRoot, exec?.signal)
  if (!python) {
    return {
      output: {
        status: 'error',
        stage: 'runtime',
        error: 'Bundled Office Python runtime is missing or cannot start. Reinstall Juscite; end-user runtime setup is disabled.',
        office_fallback_allowed: false,
      },
      isError: true,
    }
  }

  let prepared
  try {
    prepared = await prepareDocumentWorkerArgs({ args: workerArgs, content, outputPath, profile, workspace })
  } catch (error) {
    return errorOutcome(errorMessage(error))
  }
  // P02-W01（fixed_contract.cancel_fix）：runProcess 第 6 实参透传 exec?.signal——
  // 取消真实 kill 子进程（模板批处理停止时在跑的 docxtpl/legacy worker 一起停）。
  const result = await runProcess(
    python.command,
    [...python.prefix, runner, kind, operation, ...prepared.workerArgs],
    skillRoot,
    WORKER_TIMEOUT_MS,
    python.env,
    exec?.signal,
  ).finally(prepared.cleanup)
  if (result.error) {
    return { output: { status: 'error', stage: 'runtime', error: result.error, office_fallback_allowed: false }, isError: true }
  }
  const payload = parseWorkerJson(result.stdout)
  if (!payload) {
    return {
      output: {
        status: 'error',
        stage: 'worker',
        error: (result.stderr || result.stdout || 'document worker returned no JSON').slice(-2_400),
        office_fallback_allowed: false,
      },
      isError: true,
    }
  }
  if (kind === 'pdf' && operation === 'from-docx') {
    const verificationError = deterministicPdfPayloadError(payload)
    if (verificationError) {
      return { output: { status: 'error', stage: 'verification', error: verificationError, office_fallback_allowed: false }, isError: true }
    }
  }
  // P01-W12：native-export 的 juscite-reportlab-bundled 字体断言不适用（本机
  // LibreOffice 真分支）；成功判定按真实 output.status/路径/新 PDF bytes——
  // unsupported 或占位路径不当成功。
  if (kind === 'pdf' && operation === 'native-export' && payload.status === 'ok') {
    const nativePath = typeof payload.path === 'string' ? payload.path : ''
    let nativeBytes = null
    try { nativeBytes = nativePath !== '' ? readFileSync(nativePath) : null } catch { nativeBytes = null }
    if (!nativeBytes || nativeBytes.length < 5 || nativeBytes.subarray(0, 4).toString('ascii') !== '%PDF') {
      return { output: { status: 'error', stage: 'verification', error: 'native-export did not produce a real PDF at the reported path', office_fallback_allowed: false }, isError: true }
    }
  }
  // P02-W07（U0343）：refresh-toc 同口径按真实产物判定——输出必须是可回读的
  // 新 DOCX（zip 起始 PK 头），刷新未实际发生/占位路径不当成功。
  if (kind === 'pdf' && operation === 'refresh-toc' && payload.status === 'ok') {
    const refreshPath = typeof payload.path === 'string' ? payload.path : ''
    let refreshBytes = null
    try { refreshBytes = refreshPath !== '' ? readFileSync(refreshPath) : null } catch { refreshBytes = null }
    if (!refreshBytes || refreshBytes.length < 5 || refreshBytes.subarray(0, 2).toString('ascii') !== 'PK') {
      return { output: { status: 'error', stage: 'verification', error: 'refresh-toc did not produce a readable DOCX copy at the reported path', office_fallback_allowed: false }, isError: true }
    }
  }
  // 旧版 worker 兼容清理。Fallback 授权本身是 runtime 内存面；模型造的文件
  // 解不了锁（技术储备原型同款）。
  const fallbackTicket = typeof payload.fallback_ticket === 'string' ? payload.fallback_ticket : ''
  if (fallbackTicket) {
    try {
      unlinkSync(fallbackTicket)
    } catch { /* 幂等 */ }
  }
  delete payload.fallback_ticket
  delete payload.fallback
  let fallbackAvailable = false
  if (payload.status === 'unsupported' && payload.marker === DOCUMENT_UNSUPPORTED_MARKER && hasStructuralOfficeFallbackEvidence(payload.detail)) {
    const reason = stringArg(payload.reason)
    const threadId = str(exec?.threadId)
    if (reason && exec?.turnId && threadId !== '') {
      fallbackAvailable = await markOfficeFallbackEligible(threadId, exec.turnId, {
        reason,
        operation: stringArg(payload.operation) || operation,
      })
    }
  }
  const output = {
    ...payload,
    kind,
    ...(fallbackAvailable ? { fallback_available: true } : { office_fallback_allowed: false }),
  }
  // P02-W01（施工单 tools.js 改法）：结果分支判定——unsupported 输出或空输出
  // （无 status）一律具名失败，不当成功。
  return { output, isError: result.exitCode !== 0 || payload.status === 'error' || payload.status === 'unsupported' || !payload.status }
}

// ---------------------------------------------------------------------------
// 工具注册面（EXACT-NAME；描述/schema 与原 runtime 定义逐字段同形）
// ---------------------------------------------------------------------------

/** 三工具挂载（docs apply 调用一次）。P02-W08 起 docSummaries 可选注入文档摘要宿主面。 */
export function registerDocTools(ctx,pdfTools,docSummaries,briefFace,redactTools) {
  // ── P02-W08 A0389：文书摘要三动作（候选生成/采纳/恢复；expectedSummaryRevision CAS）──
  // 候选内容来自 Pi 现 turn（模型把摘要文本作为 content 传入）；采纳/恢复按宿主面
  // 追加版本；摘要不替代原件或已核事实，无法支撑的法律推断须标待核。
  const summaryFace = docSummaries ?? {}
  ctx.tools.register(defineTool({
    name: 'document_summary',
    description:
      'Manage versioned AI summaries for one document. action=draft stores the summary text you produced this turn as a candidate (pass expectedSummaryRevision from the latest summary; identical content does not create a new version). action=adopt records the lawyer accepting a candidate summary by summaryId. action=restore appends a new version copying a historical summary by summaryId; the original document bytes are never modified. A summary must cite source page/paragraph anchors and never replaces the original document or verified facts; unsupported legal inferences must be marked 待核.',
    parameters: {
      action: { type: 'string', required: true, description: 'draft=存候选；adopt=律师采纳候选；restore=恢复历史版本.', enum: ['draft', 'adopt', 'restore'] },
      documentId: { type: 'string', required: true, description: '目标文书 id.' },
      content: { type: 'string', description: 'draft 必填：完整摘要文本（引用原文页段；无法支撑的法律推断标待核）。' },
      context: { type: 'string', description: '来源页段/引用锚说明（如「第2页第3段」。不存在来源页段不能显示已核事实）。' },
      summaryId: { type: 'string', description: 'adopt/restore 必填：目标摘要版本 id（先经 draft 返回列表或 /documents/summaries 读取）。' },
      expectedSummaryRevision: { type: 'integer', description: 'CAS：当前最新摘要版本号；不一致则摘要过时具名失败。' },
    },
    policy: 'auto',
    execute: async args => {
      if (typeof summaryFace.saveSummary !== 'function') {
        return { output: { status: 'error', error: '文档摘要宿主面未接线（docSummaries 缺失）' }, isError: true }
      }
      try {
        if (args.action === 'draft') {
          if (typeof args.content !== 'string' || args.content.trim() === '') throw new Error('draft 需要完整摘要文本（content）')
          const result = summaryFace.saveSummary({
            documentId: args.documentId, content: args.content, context: args.context,
            author: 'pi-turn-candidate', origin: 'candidate', expectedSummaryRevision: args.expectedSummaryRevision,
          })
          return { output: { status: 'ok', action: 'draft', unchanged: result.unchanged, summary: result.summary, stale: result.stale, documentRevision: result.documentRevision } }
        }
        if (args.action === 'adopt') {
          const result = summaryFace.adoptSummary({
            documentId: args.documentId, summaryId: args.summaryId,
            author: '律师采纳（Pi 工具）', expectedSummaryRevision: args.expectedSummaryRevision,
          })
          return { output: { status: 'ok', action: 'adopt', unchanged: result.unchanged, summary: result.summary, adoptedFrom: result.adoptedFrom, stale: result.stale } }
        }
        if (args.action === 'restore') {
          const result = summaryFace.restoreSummary({
            documentId: args.documentId, summaryId: args.summaryId,
            author: '律师恢复（Pi 工具）', expectedSummaryRevision: args.expectedSummaryRevision,
          })
          return { output: { status: 'ok', action: 'restore', unchanged: result.unchanged, summary: result.summary, restoredFrom: result.restoredFrom, stale: result.stale } }
        }
        return { output: { status: 'error', error: `未知 action: ${args.action}` }, isError: true }
      } catch (error) {
        return { output: { status: 'error', error: error instanceof Error ? error.message : String(error), code: error?.code ?? 'document_summary_failed' }, isError: true }
      }
    },
    presentCall: () => ({ card: 'generic', title: '文书摘要', kind: 'write' }),
  }))
  // ── P09-W05（A0792/A0414）：简表构建/导出两工具 ──
  // 经 index.js 注入的 briefFace 共用同一实现：执行已落档 viz-chronicle Python 脚本
  // （build_brief.py/export_brief.py），入参带 exec.signal 取消、AbortSignal.timeout
  // 样式超时；返回完整 JSON（逐格式状态/字体替换/遗漏清单/未核图转录限制）。
  const brief = briefFace ?? {}
  const briefTimeout = args => {
    const value = Number(args?.timeoutMs)
    return Number.isFinite(value) && value > 0 ? Math.min(Math.max(Math.trunc(value), 1), 600_000) : 120_000
  }
  const briefFailure = (error, fallbackCode) => ({
    output: { status: 'error', error: error instanceof Error ? error.message : String(error), code: error?.code || fallbackCode },
    isError: true,
  })
  ctx.tools.register(defineTool({
    name: 'brief_build',
    description: '把选定事实与争点按现有 viz-chronicle 渲染输入生成 A4 四列呈报简表（SVG，分页/红仅争点组/页脚连号/来源索引），并落档到 docs 同库 CAS；返回完整 JSON：遗漏清单、未核图转录限制、来源索引、字号/页数、claimId。超时或取消具名报错且不落档。',
    parameters: {
      caseId: { type: 'string', required: true, description: '案件编号（读 cases 已确认事实快照 facts/export）。' },
      selection: { type: 'object', additionalProperties: true, description: '可选选择：{ fids?: string[] 选定事实编号, issues?: [{fid, issue}] 争点分组 }；缺省取快照全部事实。' },
      title: { type: 'string', description: '可选简表副标题覆盖（默认取事实底稿案名）。' },
      timeoutMs: { type: 'integer', description: '构建超时毫秒（默认 120000，上限 600000）；超时具名报错且不落档。' },
    },
    policy: 'auto',
    execute: async (args, exec) => {
      if (typeof brief.build !== 'function') return { output: { status: 'error', error: '简表宿主面未接线（briefFace 缺失）', code: 'brief_unwired' }, isError: true }
      try {
        return { output: await brief.build(args ?? {}, { signal: exec?.signal, timeoutMs: briefTimeout(args) }) }
      } catch (error) { return briefFailure(error, 'brief_build_failed') }
    },
    presentCall: () => ({ card: 'generic', title: '生成呈报简表', kind: 'write' }),
  }))
  ctx.tools.register(defineTool({
    name: 'brief_export',
    description: '导出已生成的呈报简表：逐格式真实状态（svg/pdf/png/word），font 替换清单、遗漏清单与未核图转录限制；缺 cairosvg 时 PDF 具名 failed/unavailable 而 SVG/Word 仍可用，PNG 走 Canvas 真出；Word 为五列全文表（非四列简表，可经现 Word→PDF 另出全文 PDF，样式不同）。',
    parameters: {
      caseId: { type: 'string', description: '案件编号（与 buildId 对应）。' },
      buildId: { type: 'string', required: true, description: 'brief_build 返回的 buildId。' },
      formats: { type: 'array', items: { type: 'string', enum: ['svg', 'pdf', 'png', 'word'] }, description: '请求格式，缺省 [svg,pdf,png]。' },
      timeoutMs: { type: 'integer', description: '导出超时毫秒（默认 120000，上限 600000）；超时具名报错且不落档。' },
    },
    policy: 'auto',
    execute: async (args, exec) => {
      if (typeof brief.export !== 'function') return { output: { status: 'error', error: '简表宿主面未接线（briefFace 缺失）', code: 'brief_unwired' }, isError: true }
      try {
        return { output: await brief.export(args ?? {}, { signal: exec?.signal, timeoutMs: briefTimeout(args) }) }
      } catch (error) { return briefFailure(error, 'brief_export_failed') }
    },
    presentCall: () => ({ card: 'generic', title: '导出呈报简表', kind: 'write' }),
  }))
  ctx.tools.register(defineTool({
    name:'pdf_compress', policy:'on-request',
    description:'压缩当前线程工作区的单份 PDF。只在节省至少 5% 时创建独立副本，不改原件。',
    parameters:{path:{type:'string',required:true,description:'线程工作区相对 PDF 路径'}},
    execute:async(args,exec)=>{
      const result=await documentSkillExecute({kind:'pdf',operation:'compress',
        args:['--request',JSON.stringify({files:[{name:args.path}]})]},exec,pdfTools)
      return result.isError?{...result.output,isError:true}:result.output
    },
    presentCall:()=>({card:'generic',title:'压缩 PDF 副本',kind:'write'})
  }))
  ctx.tools.register(defineTool({
    name: 'document_skill_execute',
    description:
      'For drafting, use the existing legal document template selector before choosing template-fill or drafting from complete Markdown. ' +
      "Create or edit Word/PDF/Excel files with Juscite's local document Skill instead of bash or Office MCP. Word uses docx/from-markdown: complete Markdown in content, outputPath=.docx. PDF from an existing Word file uses pdf/from-docx: args=[\"--input\",\"report.docx\",\"--output\",\"report.pdf\"] and is rendered only by Juscite's bundled runtime/fonts, never by user-installed LibreOffice, Office, WPS, Acrobat, Preview, or system fonts. PDF/A-2b or tagged PDF uses pdf/native-export: args=[\"--input\",\"report.docx\",\"--output\",\"report.pdf\",\"--pdfa\",\"--tagged\"] and runs the machine's own LibreOffice (named unsupported when LibreOffice is absent); it never silently substitutes the bundled renderer; add \"--refresh-toc\" to refresh a stale table of contents on a temporary copy before the conversion (the source DOCX is never written). pdf/refresh-toc: args=[\"--input\",\"report.docx\",\"--output\",\"report-refreshed.docx\"] rewrites document indexes on a copy over UNO and returns the refreshed DOCX (LibreOffice required, named unsupported otherwise). New PPT/PPTX creation is intentionally unsupported here and must use the unified open-kimi-ppt Skill. content must be complete final source; never pass cache-hygiene text, previews, ellipses, omitted/truncated markers, or placeholders. docx inspect can carry artifact-details in args (a boolean flag, omitted by default) to output the real artifact inventory — hyperlink display text with its actual relationship target, per-run font/style properties, and comment/revision/numbering locations — read-only, byte-preserving; unresolved style inheritance is reported raw/unknown. Valid pairs: docx=inspect|normalize|page|replace|from-markdown|template-fill; pdf=from-docx|native-export|refresh-toc or inspect|images-to-pdf|decrypt|form-inspect|form-fill|merge|split|rotate|preview|overlay|compress using args=['--request', JSON.stringify({files:[{name:'relative.pdf'}],options:{}})]. Never send passwords. Decrypt requires user authorization from PDF tools for this file and thread. Form changes use options.changes=[{field_id,page,widget,value}]; xlsx=inspect|from-json|replace|mother-table; mother-table (viz-chronicle-master 大事记母表: args=[\"--input\",\"casefile.json\",\"--output\",\"母表.xlsx\"], ROW()-HR display-number cache written directly into OOXML without LibreOffice); pptx=inspect|replace; reference=inspect|apply; profile=profiles|apply; legacy=convert. Evidence-volume deliverables (P01-W15): pdf/bates numbers ordered source PDFs continuously (args=[\"--input\",\"sources.json\",\"--output-dir\",\"exports/bates\",\"--prefix\",\"C\",\"--digits\",\"4\",\"--start\",\"8\"]; optional --preview-only, --area, --horizontal, --vertical, --font-size; outputs stay inside exportsDir and existing same-name outputs are rejected); docx/document-list builds the grouped document-list DOCX from a material directory (args=[\"--input\",\"materials-dir\",\"--output\",\"exports/document-list.docx\"]; optional --classification/--manifest/--prepare-only; product is registered as a docs version). Do not probe with help/list or search for another PDF/PPT tool.",
    parameters: {
      kind: { type: 'string', required: true, description: 'Worker family.', enum: ['docx', 'pdf', 'xlsx', 'pptx', 'reference', 'profile', 'legacy'] },
      operation: {
        type: 'string',
        required: true,
        description: 'Operation must match kind. For new Word documents use docx/from-markdown; legacy/convert is only for old .doc/.xls/.ppt files.',
        enum: ['merge-supplement','cert-crop','images-to-pdf','decrypt','form-inspect','form-fill','merge','split','rotate','preview','overlay','compress','inspect', 'normalize', 'page', 'replace', 'from-markdown', 'from-docx', 'native-export', 'refresh-toc', 'template-fill', 'from-json', 'apply', 'profiles', 'convert', 'mother-table', 'bates', 'document-list'],
      },
      content: { type: 'string', description: 'Complete final inline Markdown for docx/from-markdown. Never use a preview, ellipsis, cache-hygiene/history marker, omitted/truncated note, or placeholder.' },
      outputPath: { type: 'string', description: 'Destination .docx path for inline document creation. Relative paths resolve inside the thread workspace.' },
      profile: { type: 'string', description: 'Optional Word formatting profile for inline docx/from-markdown.', enum: ['legal-default', 'academic', 'litigation'] },
      args: { type: 'array', description: 'Advanced worker arguments after the operation, e.g. ["--input","a.docx","--output","b.docx"]. Paths may be relative to the thread workspace.', items: { type: 'string' } },
    },
    policy: 'auto',
    execute: async (args, exec) => {
      const outcome = await documentSkillExecute(args, exec, pdfTools)
      return outcome.isError === true ? { ...outcome.output, isError: true } : outcome.output
    },
    presentCall: () => ({ card: 'generic', title: '文书 Skill 执行', kind: 'write' }),
  }))

  ctx.tools.register(defineTool({
    name: 'request_document_preferences',
    description:
      'Request document drafting preferences from the user before generating a legal document. Given a document type (complaint, answer, agency_opinion, legal_opinion, lawyer_letter, contract, judgment) and an optional case summary, this tool presents document-type-specific Chinese preference questions and returns the user selections. Always call this tool before drafting any legal document when a document-drafting skill is active.',
    parameters: {
      documentType: {
        type: 'string',
        required: true,
        description: 'Type of legal document to draft. Use one of: complaint, answer, agency_opinion, legal_opinion, lawyer_letter, contract, judgment. Use "unknown" if uncertain.',
      },
      caseSummary: { type: 'string', description: 'Optional brief summary of the case or document context, used to personalize the prompt.' },
      representingParty: { type: 'string', description: '我方当事人（本所受托代理哪一方）。诉讼类文书未给时返回具名澄清（A0726：不从附件猜受托方）。' },
    },
    policy: 'auto',
    execute: async (args, exec) => {
      const outcome = await requestDocumentPreferences(args, exec)
      return outcome.isError === true ? { ...outcome.output, isError: true } : outcome.output
    },
    presentCall: () => ({ card: 'generic', title: '文书偏好确认', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'resolve_legal_document_template',
    description:
      'Resolve a hidden built-in legal document template by document type and case context. Use this before autonomously drafting a civil complaint or civil answer when the user has not supplied or selected a custom template. A user-uploaded or explicitly supplied custom template always has higher priority and must not be overridden. If a matching embedded template is returned, follow its structure before creating a structure from scratch.',
    parameters: {
      documentType: { type: 'string', required: true, description: 'Use complaint for 民事起诉状 and answer for 民事答辩状.', enum: ['complaint', 'answer'] },
      query: { type: 'string', required: true, description: 'Case cause and concise task context. Include the exact or likely案由, such as 民间借贷纠纷、物业服务合同纠纷.' },
      representingParty: { type: 'string', description: '我方当事人（本所受托代理哪一方）。未给时返回具名事实边界（A0726：不从附件猜受托方）。' },
    },
    policy: 'auto',
    execute: async (args) => {
      const outcome = resolveLegalDocumentTemplateTool(args)
      return outcome.isError === true ? { ...outcome.output, isError: true } : outcome.output
    },
    presentCall: () => ({ card: 'generic', title: '内置模板解析', kind: 'read' }),
  }))

  // ── P10-W08（A0063/A0294/G034/A1255）：脱敏副本预览/应用与 PDF 大纲工具 ──
  // 输出走宿主通用卡（不用 output.render）；描述/参数默认值不含密码或敏感值样例；
  // 取消沿 exec.signal（worker 通道见 documentSkillExecute；脱敏面在 check 后直调）。
  const redactFace = redactTools ?? {}
  const redactFailure = (error, fallback) => ({
    output: { status: 'error', code: error?.code || fallback, error: error instanceof Error ? error.message : String(error) },
    isError: true,
  })
  ctx.tools.register(defineTool({
    name: 'docx_redact_preview',
    description: '预览文书脱敏副本：按部件统计指定敏感值出现次数、覆盖范围与残留/阻断项；只读不写库、不改原件、不升版本。',
    parameters: {
      docId: { type: 'string', required: true, description: '源文书 id.' },
      revision: { type: 'integer', required: true, description: '源文书版本号；与当前版本不一致返回 409.' },
      values: { type: 'array', required: true, items: { type: 'string' }, description: '待删除敏感值列表（最长优先处理；不静默丢弃长值）.' },
      mode: { type: 'string', enum: ['true-delete', 'blackbar'], description: 'true-delete=真删除（默认）；blackbar=黑条替换.' },
      metadataScrub: { type: 'boolean', description: '清除批注/文档属性/个人信息（默认 true）.' },
      selection: { type: 'object', additionalProperties: true, description: '可选：只处理冻结选区 {part,start,end,text}.' },
    },
    policy: 'auto',
    execute: async (args, exec) => {
      if (typeof redactFace.preview !== 'function') return { output: { status: 'error', code: 'redact_unwired', error: '脱敏宿主面未接线' }, isError: true }
      try {
        if (exec?.signal?.aborted) return { output: { status: 'cancelled', code: 'redact_cancelled' }, isError: true }
        return { output: await redactFace.preview(args ?? {}) }
      } catch (error) { return redactFailure(error, 'redact_preview_failed') }
    },
    presentCall: () => ({ card: 'generic', title: '脱敏副本预览', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'docx_redact_apply',
    description: '在源文书的独立派生副本上执行真删除脱敏并复扫交付：零残留才登记新副本并返回下载；残留或未处置修订阻断且不新增版本；源件字节不变、副本不可还原。',
    parameters: {
      docId: { type: 'string', required: true, description: '源文书 id.' },
      revision: { type: 'integer', required: true, description: '源文书版本号.' },
      expectedRevision: { type: 'integer', description: '期望的源版本（并发版本变化返回 409）.' },
      values: { type: 'array', required: true, items: { type: 'string' }, description: '待删除敏感值列表（最长优先处理；不静默丢弃长值）.' },
      mode: { type: 'string', enum: ['true-delete', 'blackbar'], description: 'true-delete=真删除（默认）；blackbar=黑条替换.' },
      metadataScrub: { type: 'boolean', description: '清除批注/文档属性/个人信息（默认 true）.' },
      selection: { type: 'object', additionalProperties: true, description: '可选：只处理冻结选区 {part,start,end,text}.' },
    },
    policy: 'auto',
    execute: async (args, exec) => {
      if (typeof redactFace.apply !== 'function') return { output: { status: 'error', code: 'redact_unwired', error: '脱敏宿主面未接线' }, isError: true }
      try {
        if (exec?.signal?.aborted) return { output: { status: 'cancelled', code: 'redact_cancelled' }, isError: true }
        return { output: await redactFace.apply(args ?? {}) }
      } catch (error) { return redactFailure(error, 'redact_apply_failed') }
    },
    presentCall: () => ({ card: 'generic', title: '生成脱敏副本', kind: 'write' }),
  }))
  ctx.tools.register(defineTool({
    name: 'pdf_outline',
    description: '读取 PDF 书签大纲并匹配页面文字 token：返回原书签层级、标题候选、匹配 token 的页码/坐标/置信度；未匹配条目标 unresolved（不造坐标）。只读，不改原件，不接受密码。',
    parameters: {
      input: { type: 'string', required: true, description: 'PDF 路径（线程工作区相对或绝对）.' },
      structure: { type: 'string', description: '可选：页面 token 结构 JSON 文件路径（{pages:[{page,tokens|words}]}）；缺省用 PDF 文本层.' },
      output: { type: 'string', description: '可选：输出 JSON 文件路径；缺省仅在工具回执返回.' },
      fuzzy_match_threshold: { type: 'number', description: '可选：标题模糊匹配阈值（0-1，默认 0.82）.' },
      max_entries: { type: 'integer', description: '可选：最大大纲条目数（默认 500）.' },
      max_depth: { type: 'integer', description: '可选：最大大纲层级（默认 6）.' },
    },
    policy: 'auto',
    execute: async (args, exec) => {
      const input = stringArg(args?.input)
      if (!input) return { output: { status: 'error', code: 'pdf_outline_input_required', error: '缺少 input（PDF 路径）' }, isError: true }
      let scratch = ''
      try {
        const workerArgs = ['--input', input]
        const structure = args?.structure
        if (structure !== undefined && structure !== null && structure !== '') {
          if (typeof structure === 'string') workerArgs.push('--structure', structure)
          else {
            if (!scratch) scratch = mkdtempSync(join(tmpdir(), 'juscite-pdf-outline-'))
            const structurePath = join(scratch, 'structure.json')
            writeFileSync(structurePath, JSON.stringify(structure), 'utf8')
            workerArgs.push('--structure', structurePath)
          }
        }
        const explicitOutput = typeof args?.output === 'string' && args.output.trim() !== '' ? args.output.trim() : ''
        if (!scratch) scratch = mkdtempSync(join(tmpdir(), 'juscite-pdf-outline-'))
        workerArgs.push('--output', explicitOutput || join(scratch, 'outline.json'))
        if (Number.isFinite(Number(args?.fuzzy_match_threshold))) workerArgs.push('--fuzzy-threshold', String(Number(args.fuzzy_match_threshold)))
        if (Number.isSafeInteger(Number(args?.max_entries)) && Number(args.max_entries) > 0) workerArgs.push('--max-entries', String(Number(args.max_entries)))
        if (Number.isSafeInteger(Number(args?.max_depth)) && Number(args.max_depth) > 0) workerArgs.push('--max-depth', String(Number(args.max_depth)))
        const outcome = await documentSkillExecute({ kind: 'pdf', operation: 'outline', args: workerArgs }, exec, pdfTools)
        return outcome?.isError === true ? { output: { ...outcome.output, isError: true } } : { output: outcome?.output ?? {} }
      } catch (error) { return redactFailure(error, 'pdf_outline_failed') }
      finally { if (scratch) { try { rmSync(scratch, { recursive: true, force: true }) } catch { /* 幂等 */ } } }
    },
    presentCall: () => ({ card: 'generic', title: 'PDF 大纲摄取', kind: 'read' }),
  }))
  // P10-W58（A0919）：PDF AES-256 加密导出（口令仅走 stdin JSON，不入 argv/日志/模型输出）。
  ctx.tools.register(defineTool({
    name: 'pdf_encrypt',
    description: '将 PDF 加密导出为独立 AES-256 副本（不覆盖原件）。口令仅通过进程 stdin 传入，不写入命令行参数、日志或工具返回值；支持显式 PDF/A 拒收。',
    parameters: {
      input: { type: 'string', required: true, description: '源 PDF 路径.' },
      output: { type: 'string', required: true, description: '目标加密 PDF 独立输出路径.' },
      password: { type: 'string', description: '可选：用户口令；不传时由 Node crypto 随机生成（仅内部使用，绝不回显）. ' },
      owner_password: { type: 'string', description: '可选：所有者口令；缺省使用独立安全随机口令.' },
      permissions: { type: 'object', additionalProperties: true, description: '可选：{print, modify, copy, annotate}.' },
      pdfa: { type: 'boolean', description: '可选：目标是否为 PDF/A（为 true 时明确拒绝加密）. ' },
    },
    policy: 'on-request',
    execute: async (args, exec) => {
      const input = stringArg(args?.input)
      const output = stringArg(args?.output)
      if (!input || !output) return { output: { status: 'error', code: 'pdf_encrypt_path_required', error: '必须指定 input 与 output 独立副本路径' }, isError: true }
      if (resolve(input) === resolve(output)) return { output: { status: 'error', code: 'pdf_encrypt_same_path', error: '禁止原地覆盖原件，请指定独立输出路径' }, isError: true }
      if (exec?.signal?.aborted) return { output: { status: 'cancelled', code: 'pdf_encrypt_cancelled' }, isError: true }
      if (args?.pdfa === true) return { output: { status: 'error', code: 'pdfa_encrypt_unsupported', error: 'PDF/A 归档标准与加密导出冲突，明确拒绝' }, isError: true }
      const root = documentSkillRoot()
      const worker = root ? join(root, 'scripts', 'pdf_worker.py') : ''
      if (!root || !existsSync(worker)) return { output: { status: 'dependency_missing', code: 'pdf_worker_missing', error: '未找到 pdf_worker.py' }, isError: true }
      const found = await findPython(root, exec?.signal)
      if (!found) return { output: { status: 'dependency_missing', code: 'office_python_missing', error: '未找到可用 Python 运行时' }, isError: true }
      const userPw = typeof args?.password === 'string' && args.password.length > 0 ? args.password : generateEncryptPassword({ length: 20 })
      const ownerPw = typeof args?.owner_password === 'string' && args.owner_password.length > 0 ? args.owner_password : undefined
      const stdinPayload = JSON.stringify({ userPw, ...(ownerPw ? { ownerPw } : {}), ...(args?.permissions ? { permissions: args.permissions } : {}) })
      const procArgs = [...(found.prefix || []), worker, 'encrypt', '--input', input, '--output', output]
      try {
        const res = await new Promise((resolvePromise, rejectPromise) => {
          const child = spawn(found.command, procArgs, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...(found.env || {}), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' } })
          let stdout = '', stderr = ''
          const onAbort = () => { try { child.kill() } catch { /* ignore */ } }
          exec?.signal?.addEventListener?.('abort', onAbort, { once: true })
          child.stdout.on('data', (c) => { stdout += c.toString('utf8') })
          child.stderr.on('data', (c) => { stderr += c.toString('utf8') })
          child.on('error', (err) => { exec?.signal?.removeEventListener?.('abort', onAbort); rejectPromise(err) })
          child.on('close', (code) => { exec?.signal?.removeEventListener?.('abort', onAbort); resolvePromise({ code, stdout, stderr }) })
          child.stdin.end(stdinPayload, 'utf8')
        })
        if (exec?.signal?.aborted) return { output: { status: 'cancelled', code: 'pdf_encrypt_cancelled' }, isError: true }
        let parsed = null
        try { parsed = JSON.parse(String(res.stdout || '').trim().split('\n').pop() || '{}') } catch { parsed = null }
        if (res.code !== 0 || !parsed?.ok) {
          return { output: { status: parsed?.status || 'error', code: parsed?.code || 'pdf_encrypt_failed', error: parsed?.error || res.stderr.slice(0, 400) || '加密导出失败' }, isError: true }
        }
        // 结果绝不回显 userPw / ownerPw！
        return {
          output: {
            ok: true,
            status: 'ok',
            encryption: parsed.encryption,
            filename: parsed.filename,
            bytes: parsed.bytes,
            pages: parsed.pages,
            tocCount: parsed.tocCount,
            tocPreserved: parsed.tocPreserved,
            needsPassword: parsed.needsPassword,
            sourceRevision: args?.sourceRevision ?? null,
            notice: '请将密码与加密文件分开保存',
          },
        }
      } catch (err) {
        return { output: { status: 'error', code: 'pdf_encrypt_failed', error: err?.message || String(err) }, isError: true }
      }
    },
    presentCall: () => ({ card: 'generic', title: 'PDF AES-256 加密导出', kind: 'write' }),
  }))
}

/** P10-W58（A0919）：安全随机密码生成器（16-32 字符，保证覆盖所选字符类，使用 node:crypto.randomInt）。 */
export function generateEncryptPassword({ length = 20, upper = true, lower = true, digits = true, symbols = true } = {}) {
  const len = Math.max(16, Math.min(32, Math.floor(Number(length) || 20)))
  const sets = []
  if (upper) sets.push('ABCDEFGHJKLMNPQRSTUVWXYZ')
  if (lower) sets.push('abcdefghijkmnopqrstuvwxyz')
  if (digits) sets.push('23456789')
  if (symbols) sets.push('!@#$%^&*-_=+?')
  if (sets.length === 0) sets.push('ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789')
  const chars = []
  for (const s of sets) chars.push(s[randomInt(0, s.length)])
  const all = sets.join('')
  while (chars.length < len) chars.push(all[randomInt(0, all.length)])
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

// ---------------------------------------------------------------------------
// P13-W06（A0894）：docs worker 环境真实状态只读导出（documentSkillEnvironment）
// 复用现 findPython / documentSkillRoot / 既有 worker 路径；仅检查解释器/脚本
// 存在与可用性，不运行识别任务、不因文件存在宣称模型推理质量/strict 支持。
// ---------------------------------------------------------------------------
export async function documentSkillEnvironment({ signal } = {}) {
  const root = documentSkillRoot()
  const missing = []
  if (!root) missing.push('legal-document-formatting skill root')
  let pythonAvailable = false
  let pythonCommand = null
  if (root) {
    const found = await findPython(root, signal)
    pythonAvailable = Boolean(found)
    pythonCommand = found?.command ?? null
    if (!found) missing.push('office python')
  }
  const skillRunner = root ? join(root, 'scripts', 'skill_runner.py') : null
  const reviewWorker = join(dirname(fileURLToPath(import.meta.url)), 'review-worker.py')
  const scripts = {
    skillRunner: Boolean(skillRunner && existsSync(skillRunner)),
    reviewWorker: existsSync(reviewWorker),
    chronicleBuild: Boolean(root && existsSync(join(root, 'viz-chronicle-master', 'scripts', 'build_docx.js'))),
  }
  if (!scripts.skillRunner) missing.push('scripts/skill_runner.py')
  if (!scripts.reviewWorker) missing.push('review-worker.py')
  const bundled = Boolean(root && bundledOfficePython(root))
  const state = !root || !pythonAvailable || !scripts.skillRunner ? 'unavailable' : (scripts.reviewWorker ? 'available' : 'degraded')
  return {
    ok: state === 'available',
    state,
    owner: 'docs',
    officeRuntime: { python: pythonAvailable, bundled, pythonCommand },
    scripts,
    capabilities: { parse: scripts.skillRunner && pythonAvailable ? 'available' : 'unavailable' },
    missing,
    recovery: state === 'available' ? '' : '修复/重装 Juscite 文书运行环境（Office Python 与 legal-document-formatting 技能脚本）后重试',
    note: '只读检查：worker 解释器/脚本存在性与可用性；不运行识别任务，不宣称模型推理质量或 strict 支持。',
  }
}
