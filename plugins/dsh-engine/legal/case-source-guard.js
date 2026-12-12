/**
 * 类案来源硬约束 + 先例核验登记簿（P05-W04 / A0405+A0404）。
 *
 * 来源登记（主审集中令 2026-12-10：集中 plugins/dsh-engine/PROVENANCE.md 本包节）：
 * - doc-worker juscite-doc-worker-261205-v1.3.7 source/out-tests/main/services/ai-assistant/
 *   caseRefsSourceGuard.shared.js：CASE_REFS_* 常量、normalizeCaseNo、
 *   normalizeEvidenceText、containsCaseNoWithBoundary、applyCaseRefsSourceGuard
 *   ——原件照搬（纯函数逐行同源）。
 * - doc-heuristics juscite-doc-heuristics-261205-v0.3.24 source/out/main/index.js bundle 内
 *   normalizeCaseNumber/normalizeForMatch/案号抽取正则/McpCaseRegistry/
 *   TIER_EVIDENCE/filterResearchPrecedents/verifyHolding ——去打包包装转写。
 * - 改了什么（A0404 两条硬规则，详见各函数头注）：
 *   ① verifyHolding：所有非空实质子句均需来源支持，不再按 ≥6 字过滤短句
 *     （防"过滤短句后忽略新'赔三亿'"）；归一沿用 normalizeForMatch（只折全角/
 *     去空白/去 markdown 符号，不丢数字/否定/主体/金额）。
 *   ② extractCaseNumberContexts：删除 ≤6000 字整批全文挂每案号的分支——
 *     一律按案号出现位置取 ±2500 字单案窗口（单案记录隔离，不伪造定位）。
 * - 工具结果读面：guard 入参由 index.js 注入 getTurnToolResults(threadId,turnId)
 *   （读现回合服务端真实 tool_result）+ allowedSourceTools（只认真实目录配置的
 *   司法案例源 toolId）；本模块 collectCaseEvidence 是纯适配（按白名单过滤 +
 *   8 条/64k 截断边界计数），不接受模型自报成功。
 */

// ── doc-worker 原件（逐行同源） ────────────────────────────────────────
export const CASE_REFS_NO_SOURCE_CODE = 'case_refs_no_source'
export const CASE_REFS_PARTIAL_SOURCE_CODE = 'case_refs_partial_source'
export const CASE_REFS_NO_SOURCE_MESSAGE = '未取得类案来源，已忽略类案卡片。'
export const CASE_REFS_PARTIAL_SOURCE_TEMPLATE = '部分类案卡片未取得类案库来源，已忽略 {n} 条。'

/** 全角 ASCII（括号/数字/字母/连字符）→ 半角，去空白，小写（doc-worker 原件）。 */
export function normalizeCaseNo(value) {
  if (typeof value !== 'string') return ''
  return value
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\s+/g, '')
    .toLowerCase()
}

/** 归一化整段输出（与 caseNo 同口径，保证可比较）（doc-worker 原件）。 */
export function normalizeEvidenceText(value) {
  return normalizeCaseNo(value)
}

const ASCII_ALNUM = /[0-9a-z]/

/**
 * 在 haystack 中查找 needle，要求命中片段两侧都不是 ASCII 字母/数字（token 边界）。
 * 两个入参都必须已归一化。（doc-worker 原件；防 …123号 误命中 …1234号）
 */
export function containsCaseNoWithBoundary(haystack, needle) {
  if (!haystack || !needle) return false
  let from = 0
  for (;;) {
    const index = haystack.indexOf(needle, from)
    if (index === -1) return false
    const before = index > 0 ? haystack[index - 1] : ''
    const afterIndex = index + needle.length
    const after = afterIndex < haystack.length ? haystack[afterIndex] : ''
    if (!ASCII_ALNUM.test(before) && !ASCII_ALNUM.test(after)) return true
    from = index + 1
  }
}

function removeCaseRefs(appendix) {
  const next = { ...appendix }
  delete next.caseRefs
  return next
}

/**
 * 应用来源硬约束（不修改入参，返回新附录）。（doc-worker 原件）
 * @param input.status 本次运行终态；非 completed 时删除 caseRefs 且不加 limitation
 *   （失败/取消不产生新卡）；evidence.outputs=本回合真实工具输出（collectCaseEvidence
 *   产物），anyTruncated=存在 8 条/64k 截断边界。
 */
export function applyCaseRefsSourceGuard(input) {
  const { appendix, status, evidence } = input
  const items = appendix?.caseRefs?.items ?? []
  if (!appendix || !appendix.caseRefs || items.length === 0) {
    return { appendix, droppedCount: 0, keptCount: 0, unverifiedOnTruncated: 0, limitations: [] }
  }
  if (status !== 'completed') {
    return {
      appendix: removeCaseRefs(appendix),
      droppedCount: items.length,
      keptCount: 0,
      unverifiedOnTruncated: 0,
      limitations: [],
    }
  }
  const normalizedOutputs = (evidence?.outputs ?? []).map((output) => ({
    text: normalizeEvidenceText(output.text),
    truncated: output.truncated,
  }))
  const anyTruncated = evidence?.anyTruncated === true
  if (normalizedOutputs.length === 0) {
    return {
      appendix: removeCaseRefs(appendix),
      droppedCount: items.length,
      keptCount: 0,
      unverifiedOnTruncated: 0,
      limitations: [
        {
          code: CASE_REFS_NO_SOURCE_CODE,
          message: CASE_REFS_NO_SOURCE_MESSAGE,
          recoveryAction: '请确认类案检索可用后重试，或改用其他检索方式',
        },
      ],
    }
  }
  const kept = []
  let unverifiedOnTruncated = 0
  for (const item of items) {
    const caseNo = normalizeCaseNo(item.caseNo ?? '')
    const matched =
      caseNo.length > 0 && normalizedOutputs.some((output) => containsCaseNoWithBoundary(output.text, caseNo))
    if (matched) {
      kept.push(item)
      continue
    }
    if (anyTruncated) unverifiedOnTruncated += 1
  }
  const droppedCount = items.length - kept.length
  if (kept.length === 0) {
    return {
      appendix: removeCaseRefs(appendix),
      droppedCount,
      keptCount: 0,
      unverifiedOnTruncated,
      limitations: [
        {
          code: CASE_REFS_NO_SOURCE_CODE,
          message: CASE_REFS_NO_SOURCE_MESSAGE,
          recoveryAction: '请确认类案检索可用后重试，或改用其他检索方式',
        },
      ],
    }
  }
  const nextAppendix = { ...appendix, caseRefs: { items: kept } }
  return {
    appendix: nextAppendix,
    droppedCount,
    keptCount: kept.length,
    unverifiedOnTruncated,
    limitations:
      droppedCount > 0
        ? [
            {
              code: CASE_REFS_PARTIAL_SOURCE_CODE,
              message: CASE_REFS_PARTIAL_SOURCE_TEMPLATE.replace('{n}', String(droppedCount)),
              recoveryAction: '请复核未展示的类案来源',
            },
          ]
        : [],
  }
}

// ── doc-heuristics转写（去打包包装，逻辑同源；两处硬规则见头注） ──────────────
const JUDGMENT_CASE_NUMBER = /[（(〔[]\s*(?:19|20)\d{2}\s*[）)〕\]]\s*[一-龥A-Za-z0-9]{0,24}?第?\s*\d+\s*号/g
const GUIDING_CASE_NUMBER = /指导性?案例\s*第?\s*\d+\s*号/g
const COLLECTION_CASE_NUMBER = /(?:公报|典型|参考|入库)案例\s*(?:第\s*)?\d+\s*号/g
const BARE_CASE_NUMBER = /第\s*\d+\s*号案例/g
const EXTRACT_PATTERNS = [JUDGMENT_CASE_NUMBER, GUIDING_CASE_NUMBER, COLLECTION_CASE_NUMBER, BARE_CASE_NUMBER]

/** doc-heuristics normalizeCaseNumber$1 同源：全角折半角 + 括号归一 + 去空白 + 小写。 */
export function normalizeCaseNumber(raw) {
  return raw
    .replace(/\s+/g, '')
    .replace(/[（〔[]/g, '(')
    .replace(/[）〕\]]/g, ')')
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 65248))
    .toLowerCase()
}

/** doc-heuristics normalizeForMatch 同源：归一不丢数字/否定/主体/金额（只折全角/统一标点/去 markdown 符号）。 */
export function normalizeForMatch(raw) {
  return raw
    .replace(/\\[nrt]/g, '')
    .replace(/\s+/g, '')
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 65248))
    .replace(/[（〔［【]/g, '(')
    .replace(/[）〕］】]/g, ')')
    .replace(/[“”‘’「」『』"']/g, '"')
    .replace(/[，、]/g, ',')
    .replace(/[。．]/g, '.')
    .replace(/[；]/g, ';')
    .replace(/[：]/g, ':')
    .replace(/[—–－‐-]/g, '-')
    .replace(/[*`#>~|]/g, '')
    .toLowerCase()
}

/** 单案窗口半径（doc-heuristics CONTEXT_WINDOW_CHARS 同源）。 */
export const CONTEXT_WINDOW_CHARS = 2500
/** 单案上下文总量上限（doc-heuristics MAX_CONTEXT_CHARS_PER_CASE 同源）。 */
export const MAX_CONTEXT_CHARS_PER_CASE = 24000

/**
 * 案号 → 单案窗口上下文（硬规则②：一律取案号出现位置 ±2500 字的单案窗口。
 * doc-heuristics原码在 ≤6000 字时把整批全文挂到每个案号名下——登记簿按 A0404 去掉该
 * 分支：无单案分界时案号只存在/holding 不核，不伪造定位）。
 */
export function extractCaseNumberContexts(text) {
  const contexts = new Map()
  if (!text) return contexts
  for (const pattern of EXTRACT_PATTERNS) {
    pattern.lastIndex = 0
    for (const match of text.matchAll(pattern)) {
      const normalized = normalizeCaseNumber(match[0])
      if (!normalized) continue
      const index = match.index ?? 0
      const slice = text.slice(Math.max(0, index - CONTEXT_WINDOW_CHARS), index + match[0].length + CONTEXT_WINDOW_CHARS)
      const prev = contexts.get(normalized)
      contexts.set(normalized, prev ? `${prev}\n${slice}` : slice)
    }
  }
  return contexts
}

export function extractCaseNumbers(text) {
  return new Set(extractCaseNumberContexts(text).keys())
}

/**
 * 先例核验登记簿（doc-heuristics McpCaseRegistry 同源转写）：真实工具结果按结构化单案
 * 记录隔离——每个案号只挂它自己返回片段的窗口，holding 支持判定逐案进行。
 * record(text, sourceLabel, origin) 的 origin={connectorSlug, toolName} 用于
 * 详读状态（KNOWN_CASE_DETAIL_TOOLS 同源表）。
 */
const KNOWN_CASE_DETAIL_TOOLS = {
  'yuandian-case': new Set(['yuandian_rh_case_details']),
}
export class McpCaseRegistry {
  contexts = new Map()
  sources = new Map()
  /** 案号 → 首次带回它的连接器 slug；与 sources 同为"先到先得" */
  slugs = new Map()
  /** 经详情工具取到过的案号 */
  detailed = new Set()
  /** 本轮出现过、且有已知详情工具的连接器 slug */
  detailCapableSlugs = new Set()
  resultCount = 0

  /**
   * 记录一次真实工具调用的返回文本；非案例类工具的返回不会命中任何案号，安全 no-op。
   * sourceLabel 是发起该次调用的数据源展示名，用于替换模型自报的 source。
   */
  record(text, sourceLabel, origin) {
    if (!text) return
    this.resultCount += 1
    const slug = origin?.connectorSlug?.trim()
    const detailTools = slug ? KNOWN_CASE_DETAIL_TOOLS[slug] : undefined
    if (slug && detailTools) this.detailCapableSlugs.add(slug)
    const fromDetailTool = Boolean(detailTools && origin?.toolName && detailTools.has(origin.toolName))
    for (const [caseNumber, context] of extractCaseNumberContexts(text)) {
      const prev = this.contexts.get(caseNumber) ?? ''
      if (prev.length < MAX_CONTEXT_CHARS_PER_CASE) {
        this.contexts.set(caseNumber, (prev + normalizeForMatch(context)).slice(0, MAX_CONTEXT_CHARS_PER_CASE))
      }
      const label = sourceLabel?.trim()
      if (label && !this.sources.has(caseNumber)) this.sources.set(caseNumber, label)
      if (slug && !this.slugs.has(caseNumber)) this.slugs.set(caseNumber, slug)
      if (fromDetailTool) this.detailed.add(caseNumber)
    }
  }

  /** 该案号是详读来的、只在摘要里出现过、还是无从判断（doc-heuristics同源）。 */
  detailStateOf(caseNumber) {
    const key = normalizeCaseNumber(caseNumber)
    if (this.detailed.has(key)) return 'verified'
    const slug = this.slugs.get(key)
    return slug && this.detailCapableSlugs.has(slug) ? 'summary-only' : 'unknown'
  }

  has(caseNumber) {
    return this.contexts.has(normalizeCaseNumber(caseNumber))
  }

  /** 该案号自己的返回片段里是否逐字包含这段文本（归一后比对；单案隔离）。 */
  supports(caseNumber, snippet) {
    const context = this.contexts.get(normalizeCaseNumber(caseNumber))
    if (!context) return false
    const needle = normalizeForMatch(snippet)
    return needle.length > 0 && context.includes(needle)
  }

  /** 该案号的返回片段是否命中特征词（用于核验模型自报的效力层级；doc-heuristics同源）。 */
  matchesContext(caseNumber, pattern) {
    const context = this.contexts.get(normalizeCaseNumber(caseNumber))
    return context ? pattern.test(context) : false
  }

  /** 检索回该案号的连接器展示名（doc-heuristics同源）。 */
  sourceOf(caseNumber) {
    return this.sources.get(normalizeCaseNumber(caseNumber))
  }

  get size() {
    return this.contexts.size
  }

  get calls() {
    return this.resultCount
  }
}

export const TIER_EVIDENCE = {
  guiding: /指导性?案例/,
  library: /(?:人民法院案例库|入库|参考案例)/,
  gazette: /公报/,
  typical: /典型案例/,
}
const VALID_TIERS = new Set(['guiding', 'library', 'gazette', 'typical', 'ordinary'])

/**
 * holding 逐句支持核验（doc-heuristics verifyHolding 同源 + 硬规则①）：
 * 原码按 ≥6 字过滤短句后再逐句核——本转写取消长度过滤：所有非空实质子句均需
 * 来源支持（防"过滤短句后忽略新'赔三亿'"）；归一用 normalizeForMatch，不丢
 * 数字/否定/主体/金额。整段直接命中先短路；逐句命中要求全部子句支持。
 */
export function verifyHolding(registry, caseNumber, holding) {
  if (registry.supports(caseNumber, holding)) return true
  const segments = holding
    .split(/[。；;\n．.！!？?]/)
    .map((segment) => segment.trim())
    .filter((segment) => normalizeForMatch(segment).length > 0) // 硬规则①：只滤空段，不过滤短句
  if (segments.length === 0) return false
  return segments.every((segment) => registry.supports(caseNumber, segment))
}

/**
 * 先例过滤（doc-heuristics filterResearchPrecedents 同源）：案号必须 ∈ 登记簿（真实工具
 * 返回）；holding 逐字核验未命中即弃；URL/标题不在返回片段内清空（downgradedFields
 * 计数）；tier 词只是来源特征匹配，不符降级 ordinary；详情取回状态≠holding 法律
 * 适用正确（detailVerified 只表示详读过）。
 */
export function filterResearchPrecedents(raw, registry) {
  const stats = { kept: [], dropped: 0, droppedNumbers: [], unverifiedHoldings: 0, downgradedFields: 0 }
  if (!Array.isArray(raw)) return stats
  const seen = new Set()
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const record = item
    const caseNumber = typeof record.caseNumber === 'string' ? record.caseNumber.trim() : ''
    const holding = typeof record.holding === 'string' ? record.holding.trim() : ''
    const reportedTier = typeof record.tier === 'string' && VALID_TIERS.has(record.tier) ? record.tier : 'ordinary'
    if (!caseNumber || !holding) {
      stats.dropped += 1
      continue
    }
    if (!registry.has(caseNumber)) {
      stats.dropped += 1
      if (!seen.has(caseNumber) && stats.droppedNumbers.length < 10) {
        seen.add(caseNumber)
        stats.droppedNumbers.push(caseNumber)
      }
      continue
    }
    if (!verifyHolding(registry, caseNumber, holding)) {
      stats.dropped += 1
      stats.unverifiedHoldings += 1
      if (!seen.has(caseNumber) && stats.droppedNumbers.length < 10) {
        seen.add(caseNumber)
        stats.droppedNumbers.push(`${caseNumber}(要点未命中)`)
      }
      continue
    }
    const normalized = normalizeCaseNumber(caseNumber)
    if (seen.has(normalized)) continue
    seen.add(normalized)
    const rawUrl = typeof record.url === 'string' ? record.url.trim() : ''
    const url = /^https?:\/\//i.test(rawUrl) && registry.supports(caseNumber, rawUrl) ? rawUrl : ''
    if (rawUrl && !url) stats.downgradedFields += 1
    const rawTitle = typeof record.title === 'string' ? record.title.trim() : ''
    const title = rawTitle && registry.supports(caseNumber, rawTitle) ? rawTitle : ''
    if (rawTitle && !title) stats.downgradedFields += 1
    const tierEvidence = reportedTier === 'ordinary' ? null : TIER_EVIDENCE[reportedTier]
    const tier = !tierEvidence || registry.matchesContext(caseNumber, tierEvidence) ? reportedTier : 'ordinary'
    if (tier !== reportedTier) stats.downgradedFields += 1
    const detailState = registry.detailStateOf(caseNumber)
    stats.kept.push({
      caseNumber,
      ...(url ? { url } : {}),
      ...(title ? { title } : {}),
      tier,
      holding,
      source: registry.sourceOf(caseNumber) ?? '已连接数据源',
      ...(detailState === 'unknown' ? {} : { detailVerified: detailState === 'verified' }),
    })
  }
  return stats
}

// ── 回合工具结果读面适配（A0405：按服务端绑定读真实 tool_result） ──
/** 单次工具输出的 64k 字符边界（超出即标 truncated：边界外案号卡去除并计数）。 */
export const MAX_OUTPUT_CHARS = 65536
/** 单次工具返回的 8 条结果边界（超出即标 truncated）。 */
export const MAX_RESULT_ITEMS = 8

/**
 * 纯适配：把 index.js 读到的本回合真实 tool_result 记录（{ toolId, serverId,
 * callId, text, truncated?, itemCount? }）过滤为 guard 的 evidence——只认
 * allowedSourceTools 白名单内的司法案例源 toolId（不接受模型自报成功）；输出
 * { outputs:[{callId, toolId, text, truncated}], anyTruncated }。truncated 取
 * 工具自报 truncated，或 text 超 64k，或 itemCount 超 8 条（8条/64k 边界）。
 */
export function collectCaseEvidence(toolResults, allowedSourceTools) {
  const allowed = allowedSourceTools instanceof Set ? allowedSourceTools : new Set(allowedSourceTools ?? [])
  const outputs = []
  for (const result of Array.isArray(toolResults) ? toolResults : []) {
    if (!result || typeof result !== 'object') continue
    if (!allowed.has(result.toolId) && !allowed.has(result.serverId)) continue
    const text = typeof result.text === 'string' ? result.text : ''
    const itemCount = Number.isFinite(result.itemCount) ? result.itemCount : undefined
    const truncated =
      result.truncated === true || text.length > MAX_OUTPUT_CHARS || (itemCount !== undefined && itemCount > MAX_RESULT_ITEMS)
    outputs.push({ callId: result.callId ?? null, toolId: result.toolId ?? null, text, truncated })
  }
  return { outputs, anyTruncated: outputs.some((output) => output.truncated) }
}
