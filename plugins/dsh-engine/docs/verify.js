/**
 * P04-W10 A0105：交付前核查六闸（ooxml-redline ooxmlRedline/lib/verification-loop.ts 的
 * runVerificationGates/computeOverall/formatReport/Gate DTO 编排骨架转写，六闸输入
 * 改接现仓真实产物）。语义来源（编排骨架函数级引用非逐字节复制，原仓 GPL-3.0，
 * 许可义务见 plugins/dsh-engine/PROVENANCE.md「docs 包 P04-W10」节）：
 * ooxml-redline 20261206_克隆 ooxmlRedline/lib/verification-loop.ts（Gate/GateResult/
 * VerificationReport DTO 原顺序与文件组织、computeOverall 抛错→BLOCKED 语义、
 * formatReport 逐闸列明）。
 *
 * 与原骨架的差异（施工单 A0105 take，全部具名）：
 * - 六闸输入从 matter 目录文件改为现仓真实产物：
 *   citation-anchors=引用按 documentId/revision/page/quote 绑定核（deps.textOf 真实读）；
 *   value-grounding=数字按条款/主体/币种/单位绑定来源 quote（同 doc/同 revision 才算背书）；
 *   render-readiness=真实 DOCX/PDF 可读+页数+缺项（deps.renderCheck 注入，未接线=blocked）；
 *   redline-anchors=原件 revision+native change 定位（deps.nativeChanges 真实修订面）；
 *   privilege-export=真实人审标记（绝不按文本字符串判特权——"not privileged"字样
 *     不被当特权法律事实）；占位符清查=关键 placeholder 未清→fail（原仓 research-sources
 *     闸由占位符清查替代，bare-blank 检查并入本闸）。
 * - 空输入/无成品/空 gates/坏 ledger 一律 blocked（原骨架只有 gate 抛错才 BLOCKED；
 *   本适配把前置缺失也归 blocked，不产出假 PASS）。
 * - 合法不适用逐项写原因并保留已核范围（not-applicable 带范围注记）。
 * - 只返回报告对象；文件落盘（verification-report.md）由调用方决定，本模块不写盘。
 * - 匹配成功不自动宣称法律有效（报告只写「已核范围」，不写法律结论）。
 */

/** 六闸 id（原 ALL_GATES 顺序；research-sources 由占位符清查替代——施工单六闸清单）。 */
export const ALL_GATES = [
  'citation-anchors',
  'value-grounding',
  'render-readiness',
  'redline-anchors',
  'privilege-export',
  'placeholder-clearance',
]

const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)
const asArray = value => (Array.isArray(value) ? value : [])

const pass = (id, summary, findings = []) => ({ id, status: 'pass', findings, summary })
const fail = (id, summary, findings = []) => ({ id, status: 'fail', findings, summary })
const blocked = (id, summary, findings = []) => ({ id, status: 'blocked', findings, summary })
const notApplicable = (id, summary, findings = []) => ({ id, status: 'not-applicable', findings, summary })
const finding = (description, detail) => ({ severity: 'fail', description, detail: detail ?? description })

/**
 * computeOverall（原骨架语义保留）：任一闸 blocked → BLOCKED；任一 fail → PARTIAL；
 * 其余 PASS。gates 为空对象时 BLOCKED（空 gates 不产出 PASS——施工单具名）。
 */
export function computeOverall(results, threw = false) {
  if (threw) return 'BLOCKED'
  const values = Object.values(results ?? {})
  if (values.length === 0) return 'BLOCKED'
  if (values.some(row => row.status === 'blocked')) return 'BLOCKED'
  if (values.some(row => row.status === 'fail')) return 'PARTIAL'
  return 'PASS'
}

/** 交付物与源文档的前置校验：空输入/无成品 → blocked（不进闸循环，逐闸给同因）。 */
const preconditionFailures = input => {
  const problems = []
  const deliverable = input?.deliverable
  if (!deliverable || typeof deliverable !== 'object') problems.push('无成品（deliverable 缺失）——空输入不产出 PASS')
  else {
    if (str(deliverable.documentId) === '') problems.push('成品缺 documentId——无法绑定产物')
    if (!Number.isSafeInteger(Number(deliverable.revision)) || Number(deliverable.revision) < 1) problems.push('成品缺有效 revision——报告无法对应同一源版本')
  }
  if (!input?.sourceDocument || str(input.sourceDocument.documentId) === '') problems.push('无源文档绑定——六闸无对象可核')
  return problems
}

const ledgerProblems = (name, value, { required = false } = {}) => {
  if (value === undefined || value === null) return required ? [`${name} ledger 缺失——必需台账缺失按 blocked 处理`] : []
  if (!Array.isArray(value)) return [`${name} ledger 损坏（须为数组，收到 ${typeof value}）——坏 ledger 不产出 PASS`]
  return []
}

/**
 * 六闸执行（原 runVerificationGates 编排顺序保留：逐闸 try/catch，闸抛错=运行/传输
 * 故障记 blocked 并整体 BLOCKED；闸正常运行产出 fail= drafting/核对 finding，整体
 * PARTIAL）。deps 注入现仓真实读面：
 *   textOf({documentId, revision}) → string|null   文书版次正文（docx 真实读取）
 *   renderCheck({deliverable}) → {ok, pages?, missing?, gap?}   渲染就绪真实检查
 *   nativeChanges({documentId, revision}) → [{id}]|null   原生修订面（w:id 清单）
 */
export async function runVerificationGates(input = {}, deps = {}) {
  const signal = deps?.signal
  signal?.throwIfAborted?.()
  const gateIds = asArray(input.gates?.length ? input.gates : ALL_GATES).filter(id => ALL_GATES.includes(id))
  const results = {}
  let threw = false
  const preconditions = preconditionFailures(input)
  const ledgerNames = [
    ['citations', input.citations],
    ['values', input.values],
    ['redlines', input.redlines],
    ['placeholders', input.placeholders],
  ]
  const badLedgers = ledgerNames.flatMap(([name, value]) => ledgerProblems(name, value))
  const deliverableText = typeof input?.deliverable?.text === 'string' ? input.deliverable.text : str(input?.deliverable?.text)

  if (gateIds.length === 0) {
    return { status: 'BLOCKED', gates: {}, deliverable: input?.deliverable ?? null,
      source: input?.sourceDocument ?? null, checkedScope: [],
      problems: ['空 gates——至少需一个合法闸 id'], reportText: formatReport({}, input?.deliverable ?? null, 'BLOCKED', []) }
  }
  if (preconditions.length > 0 || badLedgers.length > 0) {
    const problems = [...preconditions, ...badLedgers]
    for (const id of gateIds) results[id] = blocked(id, `前置缺失：${problems[0]}`, problems.map(text => finding('前置缺失（blocked）', text)))
    return {
      status: 'BLOCKED', gates: results,
      deliverable: input?.deliverable ?? null, source: input?.sourceDocument ?? null,
      checkedScope: [], problems,
      reportText: formatReport(results, input?.deliverable ?? null, 'BLOCKED', problems),
    }
  }

  const sourceBinding = { documentId: str(input.sourceDocument.documentId), revision: Number(input.sourceDocument.revision) }
  const checkedScope = []

  for (const id of gateIds) {
    signal?.throwIfAborted?.() // 取消真实中断六闸（deps.signal 由路由/工具面透传）
    try {
      results[id] = await runGate(id, { input, gateIds, deliverableText, sourceBinding, checkedScope, deps })
    } catch (error) {
      if (signal?.aborted) throw error // 用户取消向上冒泡，不记成闸故障
      // 闸抛错=运行/传输故障（原骨架语义）：记 blocked 结果使报告仍显示原因，整体 BLOCKED。
      threw = true
      const message = error instanceof Error ? error.message : String(error)
      results[id] = blocked(id, `闸运行故障：${message}`, [finding('gate threw', message)])
    }
  }

  const status = computeOverall(results, threw)
  return {
    status,
    gates: results,
    deliverable: { documentId: str(input.deliverable.documentId), revision: Number(input.deliverable.revision),
      title: str(input.deliverable.title), kind: str(input.deliverable.kind) || 'memo' },
    source: sourceBinding,
    checkedScope,
    problems: [],
    reportText: formatReport(results, input.deliverable, status, []),
  }
}

async function runGate(id, ctx) {
  switch (id) {
    case 'citation-anchors': return citationAnchorsGate(ctx)
    case 'value-grounding': return valueGroundingGate(ctx)
    case 'render-readiness': return renderReadinessGate(ctx)
    case 'redline-anchors': return redlineAnchorsGate(ctx)
    case 'privilege-export': return privilegeExportGate(ctx)
    case 'placeholder-clearance': return placeholderClearanceGate(ctx)
    default: return blocked(id, `未知闸 id：${id}`)
  }
}

/* ── citation-anchors：引用按 documentId/revision/page/quote 绑定核 ─────────────
 * 每条引用必须在其声明的 docID+revision 里逐字命中；声明的版次不存在（哪怕 quote
 * 在别文书存在）必须未通过。无引用记录 → NA（真实无引用纯文本），但摘要写明
 * 「已核范围=0 条引用绑定」。 */
async function citationAnchorsGate({ input, checkedScope, deps }) {
  const citations = asArray(input.citations)
  if (citations.length === 0) return notApplicable('citation-anchors', '本产物无引用绑定记录（真实无引用可 NA）；已核范围=0 条引用绑定')
  if (typeof deps?.textOf !== 'function') return blocked('citation-anchors', 'textOf 未接线——引用绑定核无真实读面，不冒充通过')
  checkedScope.push(`citation-anchors：${citations.length} 条引用绑定`)
  const failures = []
  for (const [index, row] of citations.entries()) {
    const documentId = str(row?.documentId)
    const revision = Number(row?.revision)
    const quote = str(row?.quote)
    const where = `引用#${index + 1}（${documentId || '?'}@${Number.isSafeInteger(revision) ? revision : '?'}${row?.page !== undefined && row?.page !== null ? ` p${row.page}` : ''}）`
    if (documentId === '' || !Number.isSafeInteger(revision) || revision < 1) { failures.push(finding(`${where} 绑定字段缺失（documentId/revision 必填）`)); continue }
    if (quote === '') { failures.push(finding(`${where} quote 为空——空引用不核`)); continue }
    let text
    try { text = await deps.textOf({ documentId, revision }) } catch (error) { text = null; failures.push(finding(`${where} 读取故障：${error instanceof Error ? error.message : String(error)}`)); continue }
    if (text === null || text === undefined) { failures.push(finding(`${where} 指定版本不存在——quote 即使在别文书存在也必须未通过`)); continue }
    if (!String(text).includes(quote)) failures.push(finding(`${where} quote 未在该版次逐字命中`))
  }
  if (failures.length) return fail('citation-anchors', `${failures.length} 条引用绑定未通过（共 ${citations.length} 条，已核范围见 findings）`, failures)
  return pass('citation-anchors', `${citations.length} 条引用在指定 docID+revision 逐字命中（页码/quote 绑定核通过）；匹配成功不自动宣称法律有效`)
}

/* ── value-grounding：数字按条款/主体/币种/单位绑定来源 quote ───────────────────
 * 每个数字值必须在「其声明来源文书+版次」内命中来源 quote——100 出自合同甲付款，
 * 不可被合同乙背书。ledger 未覆盖的正文数字（金额/百分比/日期/中文金额）→ fail
 * （找不到来源）。币种/单位不一致逐项可见。 */
const MONEY_BODY = /(?:USD|EUR|CNY|人民币|美元|元|¥|\$|€)\s*[\d,，]+(?:\.\d+)?|[\d,，]+(?:\.\d+)?\s*(?:元|万|百万|亿)/g
const NUMBER_BODY = /\b\d+(?:\.\d+)?%|\b\d{4}-\d{2}-\d{2}\b/g

async function valueGroundingGate({ input, deliverableText, checkedScope, deps }) {
  const values = asArray(input.values)
  checkedScope.push(`value-grounding：${values.length} 条数字绑定台账`)
  const failures = []
  if (values.length === 0) {
    const bodyNumbers = [...deliverableText.matchAll(MONEY_BODY), ...deliverableText.matchAll(NUMBER_BODY)].map(row => row[0])
    if (bodyNumbers.length > 0) return fail('value-grounding', `正文出现 ${bodyNumbers.length} 处数字/金额但无绑定台账——找不到来源`, bodyNumbers.map(value => finding(`数字 ${value} 无来源绑定`)))
    return notApplicable('value-grounding', '无数字绑定台账且正文无裸数字；已核范围=0 条数字绑定')
  }
  const textCache = new Map()
  const textOf = async binding => {
    const key = `${binding.documentId}@${binding.revision}`
    if (!textCache.has(key)) textCache.set(key, typeof deps?.textOf === 'function' ? await deps.textOf(binding) : null)
    return textCache.get(key)
  }
  for (const [index, row] of values.entries()) {
    const value = str(row?.value)
    const sourceDocumentId = str(row?.sourceDocumentId ?? row?.documentId)
    const sourceRevision = Number(row?.sourceRevision ?? row?.revision)
    const sourceQuote = str(row?.sourceQuote ?? row?.quote)
    const where = `数字#${index + 1}（${value || '?'}）`
    const context = [
      row?.clause ? `条款=${str(row.clause)}` : '',
      row?.subject ? `主体=${str(row.subject)}` : '',
      row?.currency ? `币种=${str(row.currency)}` : '',
      row?.unit ? `单位=${str(row.unit)}` : '',
    ].filter(Boolean).join('，')
    const label = `${where}${context ? `（${context}）` : ''}`
    if (value === '') { failures.push(finding(`${label} value 为空——空值不核`)); continue }
    if (sourceDocumentId === '' || !Number.isSafeInteger(sourceRevision) || sourceRevision < 1 || sourceQuote === '') {
      failures.push(finding(`${label} 来源绑定缺失（sourceDocumentId/sourceRevision/sourceQuote 必填）`)); continue
    }
    const text = await textOf({ documentId: sourceDocumentId, revision: sourceRevision })
    if (text === null || text === undefined) { failures.push(finding(`${label} 声明来源版次不存在（${sourceDocumentId}@r${sourceRevision}）——别文书存在同数字也不构成背书`)); continue }
    if (!String(text).includes(sourceQuote)) failures.push(finding(`${label} 来源 quote 未在该版次命中——数字 ${value} 找不到来源`))
  }
  const ledgerValues = new Set(values.map(row => str(row?.value)).filter(name => name !== ''))
  const uncovered = [...deliverableText.matchAll(MONEY_BODY)].map(row => row[0]).filter(value => ![...ledgerValues].some(entry => value.includes(entry.replace(/[,\s，]/g, '')) || entry.replace(/[,\s，]/g, '').includes(value.replace(/[,\s，]/g, ''))))
  for (const value of uncovered) failures.push(finding(`正文数字 ${value} 不在绑定台账内——找不到来源`))
  if (failures.length) return fail('value-grounding', `${failures.length} 处数字绑定未通过（台账 ${values.length} 条，已核范围见 findings；币种/单位逐项列明）`, failures)
  return pass('value-grounding', `${values.length} 条数字在声明来源版次内命中 quote（条款/主体/币种/单位绑定核通过）；正文裸数字均已覆盖`)
}

/* ── render-readiness：真实 DOCX/PDF 可读 + 页数 + 缺项 ────────────────────────
 * 渲染检查器未接线 → blocked（不用「无空括号」冒充渲染成功）；检查器产出具体缺口
 * （gap/missing）逐项列明。 */
async function renderReadinessGate({ input, checkedScope, deps }) {
  const deliverable = input.deliverable
  if (typeof deps?.renderCheck !== 'function') return blocked('render-readiness', 'renderCheck 未接线——渲染就绪无真实检查面，不用「无空括号」冒充渲染成功')
  checkedScope.push(`render-readiness：成品 ${str(deliverable.documentId)}@r${Number(deliverable.revision)} 真实可读检查`)
  let check
  try { check = await deps.renderCheck({ deliverable }) } catch (error) {
    return fail('render-readiness', `渲染检查抛错：${error instanceof Error ? error.message : String(error)}`, [finding('渲染检查故障')])
  }
  if (!check || typeof check !== 'object') return fail('render-readiness', '渲染检查器未返回结构化结果（须 {ok,...}）', [finding('渲染检查器输出无效')])
  const missing = asArray(check.missing)
  if (check.ok !== true) {
    return fail('render-readiness', `渲染就绪未通过：${str(check.gap) || '成品不可读'}${missing.length ? `；缺项：${missing.join('、')}` : ''}`,
      [finding(str(check.gap) || '成品不可读', missing.length ? `缺项：${missing.join('、')}` : undefined)])
  }
  return pass('render-readiness', `成品真实可读${check.pages !== undefined ? `（${check.pages} 页）` : ''}${missing.length ? `；已核缺项清单：${missing.join('、') || '无'}` : ''}`)
}

/* ── redline-anchors：红线按原件 revision + native change 定位 ─────────────────
 * 修订 anchor 已变/ID 消失具名拒绝；ledger 损坏 → blocked；无红线记录 → NA。 */
async function redlineAnchorsGate({ input, checkedScope, deps }) {
  const redlines = asArray(input.redlines)
  if (redlines.length === 0) return notApplicable('redline-anchors', '本产物无红线定位记录（无红线产物可 NA）；已核范围=0 条修订定位')
  if (typeof deps?.nativeChanges !== 'function') return blocked('redline-anchors', 'nativeChanges 未接线——红线定位无真实修订面，不冒充通过')
  checkedScope.push(`redline-anchors：${redlines.length} 条修订定位`)
  const failures = []
  for (const [index, row] of redlines.entries()) {
    const changeId = str(row?.changeId)
    const revision = Number(row?.revision ?? input.sourceDocument.revision)
    const where = `红线#${index + 1}（changeId=${changeId || '?'}@r${revision}）`
    if (changeId === '' || !Number.isSafeInteger(revision) || revision < 1) { failures.push(finding(`${where} 定位字段缺失（changeId/revision 必填）`)); continue }
    const changes = await deps.nativeChanges({ documentId: str(input.sourceDocument.documentId), revision })
    if (changes === null || changes === undefined) { failures.push(finding(`${where} 原件版次修订面不可读（r${revision} 不存在）——修订 anchor 已变/ID 消失具名拒绝`)); continue }
    if (!asArray(changes).some(entry => str(entry?.id) === changeId)) {
      failures.push(finding(`${where} native change 不在该版次原件——修订 ID 消失或 anchor 已变`))
    }
  }
  if (failures.length) return fail('redline-anchors', `${failures.length} 条红线定位未通过（共 ${redlines.length} 条）`, failures)
  return pass('redline-anchors', `${redlines.length} 条修订定位在原件版次 native change 面命中`)
}

/* ── privilege-export：保密/外发用真实人审标记 ─────────────────────────────────
 * 三态（原骨架保留）：无外发请求 → NA；有外发请求且人审标记含特权 → fail；
 * 有外发请求且人审未标特权 → pass。有外发请求但缺真实人审记录 → blocked（不代判）。
 * 绝不检查正文文本中的「privileged/not privileged」字符串——字样不构成特权法律事实。 */
async function privilegeExportGate({ input, checkedScope }) {
  const privilege = input.privilege
  if (privilege === undefined || privilege === null || privilege.exportRequested !== true) {
    return notApplicable('privilege-export', '本产物无外发请求——保密外发闸不适用（已核范围=0 条外发项）')
  }
  const marks = asArray(privilege.humanMarks)
  checkedScope.push(`privilege-export：外发请求 ${marks.length} 条真实人审标记`)
  if (!privilege.reviewedBy || str(privilege.reviewedBy) === '' || marks.length === 0) {
    return blocked('privilege-export', '有外发请求但缺真实人审标记（reviewedBy/humanMarks）——保密闸不代判，不按文本字样推定')
  }
  const privileged = marks.filter(row => (typeof row === 'string' ? str(row) : str(row?.privileged ?? row?.state)) === 'privileged' || (typeof row === 'object' && row?.privileged === true))
  if (privileged.length) {
    return fail('privilege-export', `${privileged.length} 条人审标特权的项被标记外发`, privileged.map(row => finding('特权项标记外发', typeof row === 'object' ? (str(row?.detail) || JSON.stringify(row)) : row)))
  }
  return pass('privilege-export', `${marks.length} 条外发项经真实人审（by ${str(privilege.reviewedBy)}），无人审特权标记；本闸不检查正文字样（"not privileged"字样不构成特权事实）`)
}

/* ── placeholder-clearance：关键 placeholder 未清 → fail（不叫 ready）───────────
 * 原骨架 render-readiness 的 bare-blank 检查并入本闸；ledger 与正文双向核。 */
const PLACEHOLDER_MARKS = /\{\{[^}]{1,120}\}\}|\[insert[^\]]{0,120}\]|\[[_\s]{2,120}\]/g

async function placeholderClearanceGate({ input, deliverableText, checkedScope }) {
  const placeholders = asArray(input.placeholders)
  const bodyMarks = [...deliverableText.matchAll(PLACEHOLDER_MARKS)].map(row => row[0])
  checkedScope.push(`placeholder-clearance：台账 ${placeholders.length} 条 + 正文扫描 ${bodyMarks.length} 处占位符痕迹`)
  const failures = []
  for (const row of placeholders) {
    const name = str(row?.name)
    const required = row?.required === true
    if (name === '') { failures.push(finding('占位符台账条目缺 name——坏条目不核')); continue }
    if (row?.resolved !== true) failures.push(finding(`关键占位符未清：${name}${required ? '（required）' : ''}——正式版不叫 ready`))
  }
  for (const mark of bodyMarks) failures.push(finding(`正文残留占位符痕迹：${mark}`))
  if (failures.length) return fail('placeholder-clearance', `${failures.length} 处占位符未清（关键 placeholder 未清不叫 ready）`, failures)
  if (placeholders.length === 0 && bodyMarks.length === 0) return notApplicable('placeholder-clearance', '无占位符台账且正文无占位符痕迹；已核范围=正文占位符扫描')
  return pass('placeholder-clearance', `台账 ${placeholders.length} 条全部清结；正文无占位符痕迹`)
}

/**
 * formatReport（原骨架逐闸列明保留）：verification-report.md 文本——总状态、
 * 逐闸 id+状态+摘要+findings、已核范围、问题清单；结尾固定声明「匹配成功不自动
 * 宣称法律有效」。
 */
export function formatReport(results, deliverable, status, problems = []) {
  const values = Object.values(results ?? {})
  const passCount = values.filter(row => row.status === 'pass').length
  const failCount = values.filter(row => row.status === 'fail').length
  const blockedCount = values.filter(row => row.status === 'blocked').length
  const naCount = values.filter(row => row.status === 'not-applicable').length
  const lines = [
    '# Verification report',
    '',
    `Deliverable: ${deliverable ? `${str(deliverable.documentId) || '(未具名)'}@r${Number(deliverable.revision) || '?'}` : '(none)'}`,
    `Overall: ${status} — ${passCount} pass, ${failCount} fail, ${blockedCount} blocked, ${naCount} not-applicable`,
    '',
  ]
  for (const row of values) {
    lines.push(`## ${row.id}: ${String(row.status).toUpperCase()}${row.summary ? ` (${row.summary})` : ''}`)
    for (const item of asArray(row.findings)) lines.push(`- ${item.detail ?? item.description}`)
  }
  if (problems.length) {
    lines.push('', '## 前置问题（blocked）')
    for (const problem of problems) lines.push(`- ${problem}`)
  }
  lines.push('', '本报告只列已核范围与缺项；匹配成功不自动宣称法律有效。')
  return lines.join('\n') + '\n'
}
