/**
 * Skill keyword tokenization, scoring, matching, and D3 turn injection (SkillsInjector).
 */
import { extname, relative } from 'node:path'
import { recommendedSkillsForCaseType } from '../assets.js'
import {
  ACTIVE_SKILL_LIMIT,
  DEFAULT_SEARCH_LIMIT,
  EMPTY_RESOLUTION,
  FOREIGN_LAW_TERMS,
  INSTRUCTION_BUDGET_BYTES,
  MAX_SEARCH_LIMIT,
  injectionMode,
  skillsDisabledByConfig,
} from './catalog-core.js'

const STOPWORDS = new Set([
  'skill', 'skills', 'legal', 'agent', 'agents', 'analysis', 'review', 'draft', 'memo', 'task', 'scenario',
  'identify', 'analyze', 'prepare', 'compare', 'extract', 'requires', 'across', 'against', 'under', 'with', 'from', 'that', 'this',
])

const CHINESE_LEGAL_ALIASES = [
  [/合同|协议|条款|违约|履行|采购|服务|saas/i, ['contract', 'agreement', 'clause']],
  [/上市|招股|披露|证券|资本市场|ipo/i, ['ipo', 'securities', 'offering', 'disclosure', 'capital', 'markets']],
  [/并购|收购|兼并|股权交易|交易文件|交割/i, ['merger', 'acquisition', 'corporate', 'closing']],
  [/公司治理|董事会|股东会|章程|决议/i, ['corporate', 'governance', 'board', 'shareholder']],
  [/知识产权|专利|商标|著作权|版权|商业秘密/i, ['intellectual', 'property', 'patent', 'trademark', 'copyright']],
  [/反垄断|经营者集中|竞争|横向垄断|纵向垄断|hsr/i, ['antitrust', 'competition', 'merger', 'hsr']],
  [/数据|隐私|个人信息|网安|网络安全|数据出境/i, ['data', 'privacy', 'cybersecurity']],
  [/劳动|雇佣|员工|裁员|竞业|劳务/i, ['employment', 'labor', 'employee']],
  [/诉讼|争议|纠纷|庭审|起诉|答辩|仲裁/i, ['litigation', 'dispute', 'arbitration']],
  [/银行|贷款|融资|授信|担保|债务/i, ['banking', 'finance', 'credit', 'loan']],
  [/破产|重整|清算|债权人/i, ['bankruptcy', 'restructuring', 'creditor']],
  [/基金|资管|私募|投资人|lp|gp/i, ['funds', 'asset', 'management', 'investor']],
  [/房地产|不动产|租赁|物业|土地/i, ['real', 'estate', 'lease']],
  [/税|税务|纳税|关税/i, ['tax']],
  [/保险|保单|理赔/i, ['insurance']],
  [/移民|签证|居留|绿卡/i, ['immigration', 'visa']],
  [/环保|环境|esg|能源|自然资源/i, ['environmental', 'energy', 'resources', 'esg']],
  [/医疗|医药|生命科学|药品|器械/i, ['healthcare', 'life', 'sciences']],
  [/制裁|出口管制|国际贸易|海关/i, ['international', 'trade', 'sanctions']],
  [/白领|刑事调查|内部调查|反腐|合规调查/i, ['white', 'collar', 'investigations']],
]

export function tokenizeForSkillMatch(value) {
  const normalized = value.toLowerCase().normalize('NFKC').replace(/[/_-]+/g, ' ')
  const out = new Set()
  for (const match of normalized.matchAll(/[\p{L}\p{N}]+/gu)) {
    const token = match[0] ?? ''
    if (token.length >= 4 && !STOPWORDS.has(token)) out.add(token)
  }
  const compact = normalized.trim().replace(/\s+/g, ' ')
  if (compact.length >= 8 && compact.length <= 80) out.add(compact)
  for (const [pattern, terms] of CHINESE_LEGAL_ALIASES) {
    if (!pattern.test(value)) continue
    for (const term of terms) out.add(term)
  }
  return out
}

export function skillKeywords(input) {
  const source = [
    input.id, input.name, input.taskId, input.description,
    ...(input.extraKeywords ?? []),
    input.path ? relative(process.cwd(), input.path) : undefined,
  ].filter(Boolean).join(' ')
  return [...tokenizeForSkillMatch(source)]
}

export function isForeignLawOnlySkill(entry) {
  const zhCount = (entry.match(/[\u3400-\u9fff]/g) ?? []).length
  const enCount = (entry.match(/[a-zA-Z]/g) ?? []).length
  if (zhCount > 0 && zhCount >= enCount) return false
  return enCount > 200 && FOREIGN_LAW_TERMS.test(entry)
}

export function scoreKeywordMatch(keywords, promptTerms, lowerPrompt) {
  if (keywords.length === 0 || promptTerms.size === 0) return 0
  let exactPhraseScore = 0
  let sharedTerms = 0
  for (const keyword of keywords) {
    if (keyword.includes(' ') && keyword.length >= 8 && lowerPrompt.includes(keyword)) { exactPhraseScore += 80; continue }
    if (promptTerms.has(keyword)) sharedTerms += 1
  }
  if (exactPhraseScore > 0) return exactPhraseScore + Math.min(sharedTerms, 8) * 10
  return sharedTerms >= 2 ? Math.min(sharedTerms, 8) * 10 : 0
}

export function explicitSkillMention(skill, prompt) {
  const lower = prompt.toLowerCase()
  const id = skill.id.toLowerCase()
  const name = skill.name.toLowerCase()
  if (lower.includes(`$${id}`) || lower.includes(`@${id}`) || lower.includes(`/skill:${id}`)) return 'explicit:id'
  if (name && (lower.includes(`$${name}`) || lower.includes(`@${name}`))) return 'explicit:name'
  return undefined
}

export function safePatternMatches(pattern, prompt) {
  try { return new RegExp(pattern, 'i').test(prompt) } catch { return false }
}

export const clampLimit = (value) => (typeof value !== 'number' || !Number.isFinite(value)
  ? DEFAULT_SEARCH_LIMIT
  : Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.floor(value))))

const isExplicit = (reason) => reason.startsWith('explicit:')
const sourceRank = (source) => (source === 'native' ? 1 : 0)

export function compareSkillSearchResults(a, b) {
  const explicitDiff = Number(isExplicit(b.reason)) - Number(isExplicit(a.reason))
  if (explicitDiff !== 0) return explicitDiff
  return (sourceRank(b.source) - sourceRank(a.source)) || (b.score - a.score) || a.id.localeCompare(b.id)
}

export const skillSearchResult = (skill, score, reason) => ({
  id: skill.id,
  name: skill.name,
  ...(skill.description ? { description: skill.description } : {}),
  source: skill.source,
  legacy: skill.legacy,
  score,
  reason,
  triggers: {
    commands: [...skill.triggers.commands],
    promptPatterns: [...skill.triggers.promptPatterns],
    fileTypes: [...skill.triggers.fileTypes],
  },
})

function compareMatches(a, b) {
  const explicitDiff = Number(isExplicit(b.reason)) - Number(isExplicit(a.reason))
  if (explicitDiff !== 0) return explicitDiff
  return (sourceRank(b.skill.source) - sourceRank(a.skill.source)) || (b.score - a.score) || a.skill.id.localeCompare(b.skill.id)
}

const normalizeFileType = (value) => { const trimmed = value.trim().toLowerCase(); return trimmed.startsWith('.') ? trimmed : `.${trimmed}` }

function fileTypesFrom(paths, prompt) {
  const out = new Set()
  for (const filePath of paths) { const ext = extname(filePath); if (ext) out.add(normalizeFileType(ext)) }
  for (const match of prompt.matchAll(/\.[a-z0-9]+/gi)) out.add(normalizeFileType(match[0] ?? ''))
  return out
}

const foreignLawRequested = (prompt) => FOREIGN_LAW_TERMS.test(prompt) || /外国法|国际法|涉外|英美法|美国法|欧盟法|普通法/.test(prompt)

function buildTruncationAnnotation(skipped) {
  if (skipped.length === 0) return ''
  const limitPart = skipped.filter((s) => s.reason === 'active-limit').map((s) => s.skillId)
  const budgetPart = skipped.filter((s) => s.reason === 'budget').map((s) => s.skillId)
  const parts = []
  if (limitPart.length > 0) parts.push(`active limit ${ACTIVE_SKILL_LIMIT}: ${limitPart.join(', ')}`)
  if (budgetPart.length > 0) parts.push(`instruction budget ${INSTRUCTION_BUDGET_BYTES} bytes: ${budgetPart.join(', ')}`)
  return `Skill injection truncated (matched skills not injected - ${parts.join('; ')}). Load one explicitly with load_skill if it is needed.`
}

function collectBudgetedInstructions(catalog, active, truncated) {
  const instructions = [], activeSkillIds = [], allowed = new Set()
  let injectedBytes = 0
  for (const match of active) {
    const text = catalog.instructionsOf(match.skill, match.reason)
    const bytes = Buffer.byteLength(text, 'utf8')
    if (injectedBytes + bytes > INSTRUCTION_BUDGET_BYTES) {
      truncated.push({ skillId: match.skill.id, reason: 'budget', score: match.score })
      continue
    }
    activeSkillIds.push(match.skill.id)
    instructions.push(text)
    injectedBytes += bytes
    for (const tool of match.skill.allowedTools) allowed.add(tool)
  }
  const allowedToolNames = allowed.size > 0 ? [...allowed].sort() : undefined
  const blockedToolNames = !allowedToolNames
    ? []
    : [...new Set(catalog.diagnostics().skills.filter((s) => s.enabled !== false).flatMap((s) => s.allowedTools))]
        .filter((tool) => !allowed.has(tool)).sort()
  return { instructions, activeSkillIds, allowedToolNames, blockedToolNames, injectedBytes }
}

export class SkillsInjector {
  constructor(catalog) {
    this.catalog = catalog
    this.lastActivations = []
    this.lastInjection = undefined
  }

  async ready() {
    if (skillsDisabledByConfig()) return
    await this.catalog.ensureLoaded()
  }

  injectorDiagnostics() {
    return {
      lastActivations: [...this.lastActivations],
      ...(this.lastInjection ? { lastInjection: { ...this.lastInjection } } : {}),
    }
  }

  #resolveNoMatch(input) {
    const enabledIds = this.catalog.diagnostics().skills.filter((s) => s.enabled !== false && s.hidden !== true).map((s) => s.id)
    const rec = recommendedSkillsForCaseType(input.prompt, { installedIds: enabledIds, ...(input.caseTypeSkillMap ? { map: input.caseTypeSkillMap } : {}) })
    this.lastInjection = { activeSkillIds: [], injectedBytes: 0, budgetBytes: INSTRUCTION_BUDGET_BYTES, blockedToolNames: [] }
    if (!rec.configured) { this.lastActivations = []; return { ...EMPTY_RESOLUTION } }
    const activations = rec.skills.map((skillId) => ({ skillId, reason: `case_type_recommend:${rec.classification}`, score: 100 }))
    const skipped = rec.missing.map((skillId) => ({ skillId, reason: 'missing_recommended', score: 0, detail: rec.installHint }))
    this.lastActivations = activations
    return { ...EMPTY_RESOLUTION, activations, skipped }
  }

  resolveTurn(input) {
    if (skillsDisabledByConfig()) return { ...EMPTY_RESOLUTION }
    const mode = injectionMode()
    if (mode === 'off') return { ...EMPTY_RESOLUTION }
    const matches = this.matchSkills(input.prompt, input.filePaths ?? [], input.managedMethods ?? [])
    if (mode === 'dry') {
      const activations = matches.slice(0, ACTIVE_SKILL_LIMIT).map(({ skill, reason, score }) => ({ skillId: skill.id, reason, score }))
      this.lastActivations = activations
      this.lastInjection = { activeSkillIds: [], injectedBytes: 0, budgetBytes: INSTRUCTION_BUDGET_BYTES, blockedToolNames: [] }
      return { ...EMPTY_RESOLUTION, activations }
    }
    if (matches.length === 0) return this.#resolveNoMatch(input)
    const active = matches.slice(0, ACTIVE_SKILL_LIMIT)
    const truncated = matches.slice(ACTIVE_SKILL_LIMIT).map((m) => ({ skillId: m.skill.id, reason: 'active-limit', score: m.score }))
    const { instructions, activeSkillIds, allowedToolNames, blockedToolNames, injectedBytes } = collectBudgetedInstructions(this.catalog, active, truncated)
    const injectionText = instructions.length > 0 ? [...instructions, buildTruncationAnnotation(truncated)].filter(Boolean).join('\n\n') : undefined
    this.lastActivations = active.map(({ skill, reason, score }) => ({ skillId: skill.id, reason, score }))
    this.lastInjection = { activeSkillIds, injectedBytes, budgetBytes: INSTRUCTION_BUDGET_BYTES, blockedToolNames }
    return {
      activeSkillIds, activations: this.lastActivations, instructions,
      ...(injectionText ? { injectionText } : {}), ...(allowedToolNames ? { allowedToolNames } : {}),
      blockedToolNames, injectedBytes, budgetBytes: INSTRUCTION_BUDGET_BYTES, skipped: truncated,
    }
  }

  matchSkills(prompt, filePaths, managedMethods = []) {
    if (!prompt) return []
    const skills = [...this.catalog.diagnostics().skills, ...managedMethods].filter((skill) => skill.enabled !== false && skill.hidden !== true)
    if (skills.length === 0) return []
    const lowerPrompt = prompt.toLowerCase(), fileTypes = fileTypesFrom(filePaths, prompt), matches = [], foreignRequested = foreignLawRequested(prompt)
    for (const skill of skills) {
      if (skill.foreignLawOnly && !foreignRequested && !explicitSkillMention(skill, prompt)) continue
      const explicit = explicitSkillMention(skill, prompt)
      if (explicit) { matches.push({ skill, reason: explicit, score: 1_000 + skill.priority }); continue }
      if (skill.source === 'supplemental') continue
      if (prompt.includes('<inline_document_response>') && skill.id === 'legal-document-formatting') continue
      const command = skill.triggers.commands.find((c) => lowerPrompt.startsWith(c.toLowerCase()))
      if (command) { matches.push({ skill, reason: `command:${command}`, score: 900 + skill.priority }); continue }
      const pattern = skill.triggers.promptPatterns.find((c) => safePatternMatches(c, prompt))
      if (pattern) { matches.push({ skill, reason: `pattern:${pattern}`, score: 500 + skill.priority }); continue }
      const fileType = skill.triggers.fileTypes.find((c) => fileTypes.has(normalizeFileType(c)))
      if (fileType) matches.push({ skill, reason: `fileType:${fileType}`, score: 300 + skill.priority })
    }
    return matches.sort(compareMatches)
  }
}
