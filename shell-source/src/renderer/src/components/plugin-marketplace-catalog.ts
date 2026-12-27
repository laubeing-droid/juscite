import {
  Blocks, BookOpenText, BriefcaseBusiness, Code2, Database, FileText, FolderOpen,
  Globe2, LayoutTemplate, MessagesSquare, Palette, ShieldCheck, Sparkles, Workflow, Wrench, type LucideIcon
} from 'lucide-react'
import { readBrowserStorageItem, writeBrowserStorageItem } from '../lib/browser-storage'
import type { SkillListItem } from '@shared/ds-gui-api'
import type { CoreRuntimeToolDiagnosticsJson } from '../agent/juscite-contract'
import { normalizeMcpServerDiagnostic } from '../mcp-server-policy'
import type { SkillRootId } from '../lib/skill-root-preference'
import { HERMES_PLUGIN_INCOMPATIBLE_NOTICE, PRODUCT_MCP_CARDS, PRODUCT_MCP_PRICING_NOTE, buildProductMcpServerConfig } from '../lib/product-mcp-catalog'
import {
  ANYSEARCH_ID, IMA_KB_ID, JUSCITE_SCHEDULE_MCP_SERVER_ID, PKULAW_MCP_GROUP_ID, QCC_MCP_GROUP_ID,
  TYC_MCP_GROUP_ID, WK_MCP_GROUP_ID, YUANDIAN_MCP_GROUP_ID, authErrorLooksTokenRelated,
  hasAuthorizationHeader, isJsonRecord, mcpGroupForEndpointId, mcpServersFromConfig, parseMcpJsonConfig, type JsonRecord
} from './plugin-marketplace-mcp-config'

export type PluginKind = 'mcp' | 'skill'
export type PluginFilter = 'all' | 'recommended' | 'installed'
export type ImaConnectionStatus = 'valid' | 'expired' | 'unverified' | 'network_error' | 'not_configured'
export type PluginCategory = 'legal' | 'data' | 'coding' | 'frontend' | 'browser' | 'files' | 'research' | 'automation' | 'communication' | 'media' | 'documents' | 'security' | 'productivity' | 'system' | 'other'
export type SkillRootOption = { id: SkillRootId; label: string; path: string; available: boolean }
export type MarketplaceItem = {
  id: string; kind: PluginKind; toolCount?: number; titleKey?: string; descriptionKey?: string; title?: string; description?: string
  group: 'recommended' | 'personal'; sourceLabel?: string; statusTone?: 'default' | 'success' | 'warning' | 'error'
  category?: PluginCategory; systemManaged?: boolean; userInstalled?: boolean; configurable?: boolean; needsToken?: boolean
  incompatibleNotice?: string; mcpConfig?: (workspaceRoot: string) => JsonRecord
  skillInstructions?: string; skillRoot?: string; skillEntryPath?: string; downloads?: number; stars?: number; iconUrl?: string
}
type GroupSummaryArgs = { total: number; connected: number; tools: number; errors: number; disabled: number; lastError: string }
export type McpMarketplaceLabels = {
  configured: string; connected: string; connecting: string; error: string; network: string; disabled: string
  statusSummary: (s: string) => string; toolsSummary: (n: number) => string; errorSummary: (m: string) => string
  tokenRequired: string; tokenRequiredSummary: string
  pkulawTitle: string; pkulawSummary: (v: GroupSummaryArgs) => string
  yuandianTitle: string; yuandianSummary: (v: GroupSummaryArgs) => string
  wkTitle: string; wkSummary: (v: GroupSummaryArgs) => string
  qccTitle: string; qccSummary: (v: GroupSummaryArgs) => string
  tycTitle: string; tycSummary: (v: GroupSummaryArgs) => string
}

const INSTALLED_STORAGE_KEY = 'juscite.installedPlugins'
export const CATEGORY_ORDER: PluginCategory[] = ['legal', 'data', 'coding', 'frontend', 'browser', 'files', 'documents', 'research', 'automation', 'communication', 'media', 'security', 'productivity', 'system', 'other']
export const CATEGORY_ICONS: Record<PluginCategory, LucideIcon> = {
  legal: BriefcaseBusiness, data: Database, coding: Code2, frontend: LayoutTemplate, browser: Globe2,
  files: FolderOpen, research: BookOpenText, automation: Workflow, communication: MessagesSquare,
  media: Palette, documents: FileText, security: ShieldCheck, productivity: Sparkles, system: Wrench, other: Blocks
}
const CATEGORY_SCORE_RULES: Array<{ category: PluginCategory; pattern: RegExp; weight?: number }> = [
  { category: 'legal', pattern: /\b(law|legal|case|court|contract|pkulaw|yuandian|clause)\b|法律|法规|案例|合同|诉讼|律师|法宝|元典/i, weight: 3 },
  { category: 'data', pattern: /\b(data|dataset|database|sql|excel|sheet|csv|etl|analytics|redact|redaction|desensiti[sz]e|pii|privacy|compliance)\b|数据|脱敏|表格|数据库|隐私|合规/i, weight: 3 },
  { category: 'coding', pattern: /\b(code|coding|review|bug|debug|test|ci|github|git|repo|backend|api|python|typescript|javascript|node|fastapi|prisma|lint)\b|代码|编程|调试|测试|仓库|后端|接口/i, weight: 3 },
  { category: 'frontend', pattern: /\b(frontend|ui|ux|react|vue|svelte|css|html|tailwind|design|figma|framer|gsap|component)\b|前端|界面|设计|组件|交互/i, weight: 3 },
  { category: 'browser', pattern: /\b(browser|chrome|playwright|selenium|web|scrape|crawler|crawl|fetch)\b|浏览器|网页|爬取|抓取/i, weight: 2 },
  { category: 'files', pattern: /\b(file|filesystem|folder|directory|path|workspace|storage)\b|文件|目录|工作区/i, weight: 2 },
  { category: 'documents', pattern: /\b(doc|docs|document|pdf|word|docx|ppt|pptx|markdown|md|ocr|invoice)\b|文档|材料|合同|PDF|发票|简历|简报/i, weight: 2 },
  { category: 'research', pattern: /\b(research|search|academic|paper|scholar|market|news|digest|literature|knowledge|context7)\b|研究|搜索|检索|论文|文献|市场|新闻|知识库/i, weight: 2 },
  { category: 'automation', pattern: /\b(auto|automation|workflow|schedule|cron|task|agent|mcp|runner|pipeline)\b|自动化|工作流|定时|任务|智能体/i, weight: 2 },
  { category: 'communication', pattern: /\b(gmail|mail|email|lark|feishu|discord|slack|social|calendar|im|message|chat)\b|邮箱|邮件|飞书|日历|消息|社交/i, weight: 2 },
  { category: 'media', pattern: /\b(image|video|audio|ffmpeg|photo|poster|banner|animation|animate|three|3d)\b|图片|图像|视频|音频|海报|动画/i, weight: 2 },
  { category: 'security', pattern: /\b(security|secure|audit|harden|secret|token|auth|vulnerability|compliance)\b|安全|审计|加固|密钥|漏洞/i, weight: 2 },
  { category: 'productivity', pattern: /\b(write|writing|blog|copy|note|notion|obsidian|todo|plan|presentation|slides)\b|写作|笔记|博客|计划|演示|效率/i, weight: 1 },
  { category: 'system', pattern: /\b(system|linux|service|runtime|server|mcp|plugin|connector|install|config)\b|系统|服务|运行时|插件|配置|安装/i, weight: 1 }
]

export const storageKey = (kind: PluginKind, id: string): string => `${kind}:${id}`
export const normalizePluginId = (raw: string): string => raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
export const itemTitle = (item: MarketplaceItem, t: (k: string) => string): string => item.title ?? (item.titleKey ? t(item.titleKey) : item.id)
export const itemDescription = (item: MarketplaceItem, t: (k: string) => string): string => item.description ?? (item.descriptionKey ? t(item.descriptionKey) : '')
export const marketplaceCategoryLabel = (c: PluginCategory, t: (k: string) => string): string => t(`pluginCategory_${c}`)
export const categoryRank = (c: PluginCategory): number => { const i = CATEGORY_ORDER.indexOf(c); return i >= 0 ? i : CATEGORY_ORDER.length }

export function loadInstalledPlugins(): string[] {
  try { const parsed = JSON.parse(readBrowserStorageItem(INSTALLED_STORAGE_KEY) || '[]') as unknown; return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [] }
  catch { return [] }
}
export const saveInstalledPlugins = (ids: string[]): void => writeBrowserStorageItem(INSTALLED_STORAGE_KEY, JSON.stringify([...new Set(ids)]))

export function buildSkillContent(id: string, title: string, description: string, instructions: string): string {
  return ['---', `name: ${id}`, `description: ${description}`, '---', '', `# ${title}`, '', instructions].join('\n')
}
export function previewMarkdownFromSkillItem(item: MarketplaceItem, t: (k: string) => string, content?: string): string {
  const strip = (s: string) => s.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim()
  const existing = strip(content ?? '')
  if (existing) return existing
  return item.kind !== 'skill' ? itemDescription(item, t) : strip(buildSkillContent(item.id, itemTitle(item, t), itemDescription(item, t), item.skillInstructions ?? itemDescription(item, t)))
}

function inferCategoryFromText(text: string): PluginCategory {
  const scores = new Map<PluginCategory, number>()
  for (const r of CATEGORY_SCORE_RULES) if (r.pattern.test(text)) scores.set(r.category, (scores.get(r.category) ?? 0) + (r.weight ?? 1))
  let best: PluginCategory = 'other', bestScore = 0
  for (const c of CATEGORY_ORDER) { const sc = scores.get(c) ?? 0; if (sc > bestScore) { best = c; bestScore = sc } }
  return best
}

export function inferMarketplaceCategory(item: Pick<MarketplaceItem, 'id' | 'kind' | 'title' | 'description' | 'titleKey' | 'descriptionKey' | 'sourceLabel' | 'category'>): PluginCategory {
  return item.category ?? inferCategoryFromText([item.kind, item.id, item.title, item.description, item.titleKey, item.descriptionKey, item.sourceLabel].filter(Boolean).join(' '))
}

const sortMarketplaceItems = (items: MarketplaceItem[]): MarketplaceItem[] =>
  [...items].sort((l, r) => categoryRank(inferMarketplaceCategory(l)) - categoryRank(inferMarketplaceCategory(r)) || (l.title ?? l.titleKey ?? l.id).localeCompare(r.title ?? r.titleKey ?? r.id))

export function groupMarketplaceItemsByCategory(items: MarketplaceItem[]): Array<{ category: PluginCategory; items: MarketplaceItem[] }> {
  const groups = new Map<PluginCategory, MarketplaceItem[]>()
  for (const item of sortMarketplaceItems(items)) { const c = inferMarketplaceCategory(item); groups.set(c, [...(groups.get(c) ?? []), item]) }
  return [...groups.entries()].sort(([l], [r]) => categoryRank(l) - categoryRank(r)).map(([category, grouped]) => ({ category, items: grouped }))
}

export function mergeMarketplaceCatalogItems(items: MarketplaceItem[]): MarketplaceItem[] {
  const merged = new Map<string, MarketplaceItem>()
  for (const item of items) {
    const key = storageKey(item.kind, item.id), existing = merged.get(key)
    if (!existing) { merged.set(key, item); continue }
    const cat = existing.group === 'recommended' ? existing : item.group === 'recommended' ? item : existing
    const disc = existing.group === 'personal' ? existing : item.group === 'personal' ? item : item
    merged.set(key, {
      ...cat, ...disc, title: cat.title ?? disc.title, titleKey: cat.titleKey ?? disc.titleKey,
      description: disc.description ?? cat.description, descriptionKey: disc.descriptionKey ?? cat.descriptionKey,
      category: cat.category ?? disc.category, mcpConfig: cat.mcpConfig ?? disc.mcpConfig,
      systemManaged: cat.systemManaged || disc.systemManaged, configurable: cat.configurable || disc.configurable
    })
  }
  return sortMarketplaceItems([...merged.values()])
}

export function skillMarketplaceItemsFromDiscoveredSkills(skills: SkillListItem[], labels: { project: string; global: string; builtin: string; userInstalled: string }): MarketplaceItem[] {
  return sortMarketplaceItems(skills.map((s) => ({
    id: s.id, kind: 'skill' as const, title: s.name, description: s.description ?? s.root, group: 'personal' as const,
    skillRoot: s.root, skillEntryPath: s.entryPath,
    sourceLabel: s.userInstalled ? labels.userInstalled : s.scope === 'builtin' ? labels.builtin : s.scope === 'project' ? labels.project : labels.global,
    systemManaged: s.scope === 'builtin', userInstalled: s.userInstalled === true,
    category: inferCategoryFromText([s.id, s.name, s.description].filter(Boolean).join(' '))
  })))
}

type ServerEntry = { id: string; config?: JsonRecord; diagnostic?: JsonRecord }
const mcpServerStatus = (diag?: JsonRecord, cfg?: JsonRecord): string =>
  typeof diag?.status === 'string' && diag.status ? diag.status : (cfg?.enabled === false || cfg?.disabled === true ? 'disabled' : '')
const mcpStatusTone = (s: string): MarketplaceItem['statusTone'] =>
  s === 'connected' || s === 'available' ? 'success' : s === 'error' || s === 'unavailable' ? 'error' : s === 'disabled' ? 'warning' : 'default'

function mcpServerDescription(server: JsonRecord | undefined, labels: McpMarketplaceLabels): string {
  if (!server) return labels.configured
  const str = (k: string): string => (typeof server[k] === 'string' ? server[k] : '')
  const loc = (s: string): string => s === 'connected' || s === 'available' ? labels.connected : s === 'connecting' ? labels.connecting : s === 'error' || s === 'unavailable' ? labels.error : s === 'disabled' ? labels.disabled : s
  const parts = [
    str('status') ? labels.statusSummary(loc(str('status'))) : '', str('transport'), str('command') || str('url'),
    typeof server.toolCount === 'number' && Number.isFinite(server.toolCount) ? labels.toolsSummary(server.toolCount) : '',
    str('lastError') ? labels.errorSummary(str('lastError')) : ''
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : labels.configured
}

const GROUP_SPECS: Record<string, { category: PluginCategory; title: (l: McpMarketplaceLabels) => string; summary: (l: McpMarketplaceLabels, v: GroupSummaryArgs) => string; tokenOverridesStatus: boolean }> = {
  [PKULAW_MCP_GROUP_ID]: { category: 'legal', title: (l) => l.pkulawTitle, summary: (l, v) => l.pkulawSummary(v), tokenOverridesStatus: false },
  [YUANDIAN_MCP_GROUP_ID]: { category: 'legal', title: (l) => l.yuandianTitle, summary: (l, v) => l.yuandianSummary(v), tokenOverridesStatus: true },
  [WK_MCP_GROUP_ID]: { category: 'legal', title: (l) => l.wkTitle, summary: (l, v) => l.wkSummary(v), tokenOverridesStatus: true },
  [QCC_MCP_GROUP_ID]: { category: 'data', title: (l) => l.qccTitle, summary: (l, v) => l.qccSummary(v), tokenOverridesStatus: true },
  [TYC_MCP_GROUP_ID]: { category: 'data', title: (l) => l.tycTitle, summary: (l, v) => l.tycSummary(v), tokenOverridesStatus: true }
}

function buildGroupedMcpItem(groupId: string, entries: ServerEntry[], labels: McpMarketplaceLabels): MarketplaceItem {
  const spec = GROUP_SPECS[groupId]!
  const statuses = entries.map((e) => mcpServerStatus(e.diagnostic, e.config))
  const errEntries = entries.filter((e) => mcpServerStatus(e.diagnostic, e.config) === 'error' || typeof e.diagnostic?.lastError === 'string' || typeof e.config?.lastError === 'string')
  const connected = statuses.filter((s) => s === 'connected' || s === 'available').length
  const disabled = statuses.filter((s) => s === 'disabled').length
  const tools = entries.reduce((sum, e) => { const c = typeof e.diagnostic?.toolCount === 'number' ? e.diagnostic.toolCount : typeof e.config?.toolCount === 'number' ? e.config.toolCount : 0; return Number.isFinite(c) ? sum + c : sum }, 0)
  const lastError = errEntries.map((e) => (typeof e.diagnostic?.lastError === 'string' ? e.diagnostic.lastError : typeof e.config?.lastError === 'string' ? e.config.lastError : '')).find(Boolean) ?? ''
  const status = errEntries.length ? 'error' : connected > 0 ? 'connected' : disabled === entries.length ? 'disabled' : 'configured'
  const missingAuth = entries.some((e) => !hasAuthorizationHeader(e.config))
  const needsToken = spec.tokenOverridesStatus ? (missingAuth || authErrorLooksTokenRelated(entries)) : missingAuth
  const useTokenBanner = spec.tokenOverridesStatus && needsToken
  const sourceLabel = useTokenBanner ? labels.tokenRequired : status === 'connected' ? labels.connected : status === 'error' ? labels.error : status === 'disabled' ? labels.disabled : labels.configured
  return {
    id: groupId, kind: 'mcp', title: spec.title(labels),
    description: useTokenBanner ? labels.tokenRequiredSummary : spec.summary(labels, { total: entries.length, connected, tools, errors: errEntries.length, disabled, lastError }),
    group: 'personal', category: spec.category, configurable: true, needsToken, sourceLabel,
    statusTone: useTokenBanner ? 'warning' : mcpStatusTone(status)
  }
}

export function mcpMarketplaceItemsFromConfigAndDiagnostics(configText: string, diagnostics: CoreRuntimeToolDiagnosticsJson | null, labels: McpMarketplaceLabels): MarketplaceItem[] {
  const servers = new Map<string, ServerEntry>()
  try {
    for (const [id, v] of Object.entries(mcpServersFromConfig(parseMcpJsonConfig(configText)))) if (id.trim()) servers.set(id, { id, config: isJsonRecord(v) ? v : {} })
  } catch { /* resilient to invalid config */ }
  for (const diag of diagnostics?.mcpServers ?? []) {
    const id = typeof diag.id === 'string' ? diag.id.trim() : ''
    if (id) servers.set(id, { id, config: servers.get(id)?.config, diagnostic: diag })
  }
  const grouped = new Map<string, ServerEntry[]>(), items: MarketplaceItem[] = []
  for (const entry of servers.values()) {
    const gid = mcpGroupForEndpointId(entry.id)
    if (gid) { grouped.set(gid, [...(grouped.get(gid) ?? []), entry]); continue }
    const policy = normalizeMcpServerDiagnostic(entry.id, { status: mcpServerStatus(entry.diagnostic, entry.config), lastError: typeof entry.diagnostic?.lastError === 'string' ? entry.diagnostic.lastError : '', enabled: !(entry.config?.enabled === false || entry.config?.disabled === true) })
    const status = policy.requiresNetwork ? 'network' : policy.status
    const details: JsonRecord = { ...(entry.config ?? {}), ...(entry.diagnostic ?? {}), lastError: policy.lastError, ...(policy.requiresNetwork ? { status: '' } : {}) }
    const sourceLabel = status === 'connected' || status === 'available' ? labels.connected : status === 'network' ? labels.network : status === 'error' || status === 'unavailable' ? labels.error : status === 'disabled' ? labels.disabled : labels.configured
    items.push({
      id: entry.id, kind: 'mcp', title: entry.id, description: mcpServerDescription(details, labels),
      toolCount: typeof entry.diagnostic?.toolCount === 'number' && Number.isSafeInteger(entry.diagnostic.toolCount) && entry.diagnostic.toolCount >= 0 ? entry.diagnostic.toolCount : undefined,
      group: 'personal', sourceLabel, statusTone: status === 'network' ? 'warning' : mcpStatusTone(status),
      category: inferCategoryFromText([entry.id, details.transport, details.command, details.url, details.status, details.lastError].filter((v): v is string => typeof v === 'string').join(' '))
    })
  }
  for (const [gid, list] of grouped) items.push(buildGroupedMcpItem(gid, list, labels))
  return items.sort((l, r) => (l.title ?? l.id).localeCompare(r.title ?? r.id))
}

export const RECOMMENDED_ITEMS: MarketplaceItem[] = [
  { id: JUSCITE_SCHEDULE_MCP_SERVER_ID, kind: 'mcp', titleKey: 'pluginMcpGuiScheduleTitle', descriptionKey: 'pluginMcpGuiScheduleDesc', group: 'recommended', category: 'automation', systemManaged: true },
  { id: PKULAW_MCP_GROUP_ID, kind: 'mcp', titleKey: 'pluginMcpPkulawTitle', descriptionKey: 'pluginMcpPkulawDesc', group: 'recommended', category: 'legal', configurable: true },
  { id: WK_MCP_GROUP_ID, kind: 'mcp', titleKey: 'pluginMcpWkTitle', descriptionKey: 'pluginMcpWkDesc', group: 'recommended', category: 'legal', configurable: true },
  { id: QCC_MCP_GROUP_ID, kind: 'mcp', titleKey: 'pluginMcpQccTitle', descriptionKey: 'pluginMcpQccDesc', group: 'recommended', category: 'data', configurable: true },
  { id: TYC_MCP_GROUP_ID, kind: 'mcp', titleKey: 'pluginMcpTycTitle', descriptionKey: 'pluginMcpTycDesc', group: 'recommended', category: 'data', configurable: true },
  ...PRODUCT_MCP_CARDS.map((card) => ({
    id: card.id, kind: 'mcp' as const, title: card.name, description: `${card.description} · ${PRODUCT_MCP_PRICING_NOTE}`,
    group: 'recommended' as const, category: card.category, configurable: true, needsToken: card.needsToken,
    sourceLabel: PRODUCT_MCP_PRICING_NOTE, statusTone: 'default' as const, mcpConfig: (token: string) => buildProductMcpServerConfig(card, token)
  })),
  { id: 'hermes-desktop-plugin-js', kind: 'skill', title: 'Hermes desktop plugin.js（模板）', description: HERMES_PLUGIN_INCOMPATIBLE_NOTICE, group: 'recommended', category: 'coding', incompatibleNotice: HERMES_PLUGIN_INCOMPATIBLE_NOTICE },
  { id: ANYSEARCH_ID, kind: 'mcp', titleKey: 'pluginMcpAnysearchTitle', descriptionKey: 'pluginMcpAnysearchDesc', group: 'recommended', category: 'research', configurable: true },
  { id: IMA_KB_ID, kind: 'mcp', titleKey: 'pluginMcpImaTitle', descriptionKey: 'pluginMcpImaDesc', group: 'recommended', category: 'research', configurable: true },
  { id: 'code-review', kind: 'skill', titleKey: 'pluginSkillReviewTitle', descriptionKey: 'pluginSkillReviewDesc', group: 'recommended', category: 'coding', skillInstructions: 'Use this skill when reviewing a code change. Prioritize correctness, regressions, security, performance, and missing tests. Lead with concrete findings and file references.' },
  { id: 'frontend-polish', kind: 'skill', titleKey: 'pluginSkillFrontendTitle', descriptionKey: 'pluginSkillFrontendDesc', group: 'recommended', category: 'frontend', skillInstructions: 'Use this skill when improving UI. Preserve the product style, check responsive states, avoid generic layouts, and verify the result visually before handing it back.' },
  { id: 'bug-hunt', kind: 'skill', titleKey: 'pluginSkillBugTitle', descriptionKey: 'pluginSkillBugDesc', group: 'recommended', category: 'coding', skillInstructions: 'Use this skill when investigating bugs. Reproduce or narrow the symptom, trace the data flow, identify the smallest fix, and add focused verification where possible.' },
  { id: 'release-notes', kind: 'skill', titleKey: 'pluginSkillReleaseTitle', descriptionKey: 'pluginSkillReleaseDesc', group: 'recommended', category: 'productivity', skillInstructions: 'Use this skill when preparing release notes. Group user-facing changes by outcome, call out migrations or risks, and keep wording concise and scannable.' }
]
