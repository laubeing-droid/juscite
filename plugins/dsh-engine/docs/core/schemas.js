// Schemas, default templates, and field/placeholder/exportBlocks normalizers for docs.
import { str, docsError } from '../shared/utils.js'

export const TEMPLATE_KINDS = ['诉讼文书', '函件', '合同', '意见书', '其他']
export const placeholderPattern = () => /\{\{\s*([^{}\n]+?)\s*\}\}/g
export const bodyText = (value) => (typeof value === 'string' ? value : '')
export const newDocsId = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

export function docsErrorNamed(message, status, code) {
  const error = docsError(message, status, code)
  if (status === 400) error.reasonCode = code
  return error
}

export const TEMPLATE_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable template id, prefixed `template-`.' },
    name: { type: 'string', required: true, description: '模板名称，如「民事起诉状」.' },
    kind: { type: 'string', required: true, description: '模板类别 (诉讼文书/函件/合同/意见书/其他).' },
    body: { type: 'string', required: true, description: '模板正文（Markdown，含 {{占位符}}）.' },
    placeholders: { type: 'array', required: true, items: { type: 'string' }, description: '占位符列表（从正文自动提取，按首次出现排序）.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
    updated_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}

export const RENDER_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable render id, prefixed `render-`.' },
    template_id: { type: 'string', required: true, description: '来源模板 id.' },
    case_id: { type: 'string', required: true, description: '关联案件 id; empty when unset.' },
    title: { type: 'string', required: true, description: '渲染标题（取正文首个标题行，兜底模板名）.' },
    content: { type: 'string', required: true, description: '渲染后的正文.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}

export const DOCUMENT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable document id, prefixed `document-`.' },
    title: { type: 'string', required: true, description: '文书标题.' },
    kind: { type: 'string', required: true, description: '文书类别; 未设置时为空串.' },
    case_id: { type: 'string', required: true, description: '关联案件 id; 未设置时为空串.' },
    content: { type: 'string', required: true, description: '文书正文.' },
    source: { type: 'string', required: true, description: '来源: manual（手写）/ render（渲染结果入库）.' },
    render_id: { type: 'string', required: true, description: '来源渲染记录 id; 手写时为空串.' },
    attachment_path: { type: 'string', required: true, description: '附件绝对路径; 未设置时为空串.' },
    revision: { type: 'integer', required: true, description: '当前版本号（每次改标题/正文/类别 +1）.' },
    deleted_at: { type: 'string', required: true, description: '进回收站的时间; 未删除时为空串.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
    updated_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}

export const VERSION_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: '含当前版本的恢复选择值.' },
    version_id: { type: 'string', description: '原始历史版本 ID.' },
    document_id: { type: 'string', required: true, description: '所属文书 id.' },
    revision: { type: 'integer', required: true, description: '版本号（被替换前的那一版）.' },
    title: { type: 'string', required: true, description: '当时的标题.' },
    kind: { type: 'string', required: true, description: '当时的类别.' },
    content: { type: 'string', required: true, description: '当时的正文.' },
    note: { type: 'string', required: true, description: '版本说明（update / restore rN）.' },
    created_at: { type: 'string', required: true, description: 'ISO 时间戳.' },
  },
}

export const DEFAULT_TEMPLATES = [
  {
    name: '民事起诉状', kind: '诉讼文书',
    body: `# 民事起诉状\n\n**原告：** {{原告信息}}\n\n**被告：** {{被告信息}}\n\n{{法定代表人（如有）}}\n\n## 诉讼请求\n\n{{诉讼请求}}\n\n## 事实与理由\n\n{{事实与理由}}\n\n## 证据清单\n\n{{证据清单}}\n\n此致\n\n{{管辖法院}}\n\n**具状人：** {{原告信息}}\n**日期：** {{起诉日期}}\n\n---\n> 附：本起诉状副本__份\n> 证据材料__份\n`,
  },
  {
    name: '律师函', kind: '函件',
    body: `# 律师函\n\n致：{{收件人}}\n\n委托人：{{委托人}}\n事项：{{事项}}\n\n{{正文}}\n\n落款：{{落款}}\n`,
  },
]

export function extractPlaceholders(body) {
  const found = []
  for (const match of bodyText(body).matchAll(placeholderPattern())) {
    const key = str(match[1])
    if (key !== '' && !found.includes(key)) found.push(key)
  }
  return found
}

export function parseStringArray(value) {
  if (Array.isArray(value)) return value.map((e) => str(e)).filter(Boolean)
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return []
  try {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) return parsed.map((e) => str(e)).filter(Boolean)
  } catch {}
  return []
}

export function parseJsonObjectOrEmpty(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return {}
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch {}
  return {}
}

export function normalizePlaceholders(input, body) {
  if (input === undefined || input === null) return extractPlaceholders(body)
  let list
  if (Array.isArray(input)) list = input
  else if (typeof input === 'string') {
    const text = input.trim()
    if (!text) return []
    try { const p = JSON.parse(text); list = Array.isArray(p) ? p : text.split(/[,，]/) } catch { list = text.split(/[,，]/) }
  } else throw docsError('placeholders 必须是字符串数组', 400)
  const out = []
  for (const entry of list) { const k = str(entry); if (k && !out.includes(k)) out.push(k) }
  return out
}

export function normalizeVars(input) {
  if (input === undefined || input === null) return {}
  if (Array.isArray(input)) throw docsError('渲染变量必须是 JSON 对象', 400)
  if (typeof input === 'string') {
    const text = input.trim()
    if (!text) return {}
    let parsed
    try { parsed = JSON.parse(text) } catch { throw docsError('渲染变量必须是 JSON 对象（JSON 解析失败）', 400) }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw docsError('渲染变量必须是 JSON 对象', 400)
    return parsed
  }
  if (typeof input === 'object') return input
  throw docsError('渲染变量必须是 JSON 对象', 400)
}

export function deriveTitle(content, fallback) {
  for (const line of str(content).split('\n')) {
    const text = line.trim().replace(/^#+\s*/, '').trim()
    if (text) return text.slice(0, 80)
  }
  return str(fallback) || '未命名文书'
}

export const REPORT_EXPORT_BLOCK_KINDS = ['case_summary', 'catalog', 'evidence', 'qa', 'static', 'attachments']
export const BUILTIN_REPORT_TEMPLATES = Object.freeze([
  {
    id: 'builtin-report-case', name: '案件报告（内置模板）', kind: '报告模板',
    body: `# {{案件名称}} 案件报告\n\n## 一、案件概况\n\n本报告按内置报告模板生成；事实、证据与待核事项分块列示，组稿不等于法律结论已核。\n\n## 二、证据与待核\n\n以下按所选导出区块列出材料快照与待核事项。`,
    placeholders: ['案件名称'], revision: 1, docx_document_id: '', field_schema: {}, title_template: '',
    default_values: {}, engine: 'text', theme_ref: {}, frame_ref: {},
    exportBlocks: { blocks: ['case_summary', 'catalog', 'evidence', 'qa', 'static', 'attachments'], required: ['evidence'], evidenceStatusFilter: [] },
    builtin: true, readonly: true,
  },
  {
    id: 'builtin-report-evidence', name: '证据分析报告（内置模板）', kind: '报告模板',
    body: `# {{案件名称}} 证据分析报告\n\n## 一、证据目录\n\n以下为本案证据表快照；状态过滤只作用于证据表本身，不改变其他区块。\n\n## 二、待核与附件\n\n缺原文或来源未核的法条与事实保留待核，不代填、不编造。`,
    placeholders: ['案件名称'], revision: 1, docx_document_id: '', field_schema: {}, title_template: '',
    default_values: {}, engine: 'text', theme_ref: {}, frame_ref: {},
    exportBlocks: { blocks: ['evidence', 'catalog', 'qa', 'attachments'], required: ['evidence'], evidenceStatusFilter: [] },
    builtin: true, readonly: true,
  },
])

export function builtinReportTemplate(id) {
  const key = str(id)
  const found = key ? BUILTIN_REPORT_TEMPLATES.find((t) => t.id === key) : undefined
  if (!found) return undefined
  return {
    ...found, placeholders: [...found.placeholders], field_schema: { ...found.field_schema },
    default_values: { ...found.default_values }, theme_ref: { ...found.theme_ref },
    frame_ref: { ...found.frame_ref }, exportBlocks: normalizeExportBlocks(found.exportBlocks),
  }
}

export function normalizeExportBlocks(input, { strict = false } = {}) {
  const empty = { blocks: [], required: [], evidenceStatusFilter: [] }
  if (input === undefined || input === null) return empty
  let raw = input
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (!text) return empty
    try { raw = JSON.parse(text) } catch { if (strict) throw docsError('export_blocks 必须是合法 JSON 对象', 400); return empty }
  }
  if (Array.isArray(raw)) raw = { blocks: raw }
  if (typeof raw !== 'object' || raw === null) { if (strict) throw docsError('exportBlocks 必须是对象或区块数组', 400); return empty }
  const blocks = []
  for (const item of Array.isArray(raw.blocks) ? raw.blocks : []) {
    const kind = str(item)
    if (!REPORT_EXPORT_BLOCK_KINDS.includes(kind)) { if (strict) throw docsError(`未知导出区块：${kind}（仅支持 ${REPORT_EXPORT_BLOCK_KINDS.join('/')}）`, 400); continue }
    if (!blocks.includes(kind)) blocks.push(kind)
  }
  const required = []
  for (const item of Array.isArray(raw.required) ? raw.required : []) {
    const kind = str(item)
    if (!blocks.includes(kind)) { if (strict) throw docsError(`必选区块必须在 blocks 内：${kind}`, 400); continue }
    if (!required.includes(kind)) required.push(kind)
  }
  const filterRaw = raw.evidenceStatusFilter ?? raw.evidence_status_filter ?? []
  const evidenceStatusFilter = []
  if (Array.isArray(filterRaw)) {
    for (const item of filterRaw) { const v = str(item); if (v && !evidenceStatusFilter.includes(v)) evidenceStatusFilter.push(v) }
  } else if (typeof filterRaw === 'string' && filterRaw.trim()) evidenceStatusFilter.push(filterRaw.trim())
  return { blocks, required, evidenceStatusFilter }
}
