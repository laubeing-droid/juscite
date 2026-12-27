/**
 * Source: Upstream Classifier Reference (PolyForm-Noncommercial-1.0.0 — DO NOT relabel as MIT)
 * Required Notice: Copyright (c) 2026 Upstream Contributors
 * Required Notice: Portions derived from Kun (https://github.com/KunAgent/Kun), Copyright (c) 2026 xingyu
 * See upstream/classifier-ref/LICENSE.txt and SOURCE.md for full license terms.
 */
import { existsSync } from 'node:fs'
import { extname } from 'node:path'
import { resolveInRoot } from './files.js'
export { createClassifierService } from './materials-lib/cls-service.js'

export const DEFAULT_CLASSIFICATION_CATEGORIES = [
  '论文', '调研报告', '合同协议', '诉讼仲裁', '案例判例', '法规规范',
  '模板范本', '会议记录', '音视频', '图片资料', '表格数据', '压缩包', '其他资料',
]

const CATEGORY_ALIASES = {
  研究报告: '调研报告', 调查报告: '调研报告', 法律法规: '法规规范', 法规: '法规规范',
  案例: '案例判例', 判例: '案例判例', 合同: '合同协议', 协议: '合同协议',
  诉讼材料: '诉讼仲裁', 仲裁材料: '诉讼仲裁', 模板: '模板范本', 范本: '模板范本',
  音频: '音视频', 视频: '音视频', 图片: '图片资料', 表格: '表格数据', 资料: '其他资料',
}

const CONTENT_RULES = [
  [/摘要|关键词|参考文献|文献综述|开题报告|毕业论文|学位论文|journal|thesis|dissertation/, '论文', '正文包含论文结构'],
  [/调研|研究报告|访谈|问卷|行业分析|现状分析|可行性研究|尽职调查|research report|survey/, '调研报告', '正文包含调研报告线索'],
  [/合同|协议|条款|违约责任|解除条件|付款条款|履行期限|contract|agreement/, '合同协议', '正文包含合同条款线索'],
  [/起诉状|答辩状|上诉状|仲裁申请|证据目录|质证意见|庭审笔录|诉讼请求|litigation/, '诉讼仲裁', '正文包含争议解决线索'],
  [/本院认为|裁判要旨|指导案例|判决如下|裁定如下|案号|case/, '案例判例', '正文包含裁判案例线索'],
  [/民法典|公司法|劳动法|刑法|行政法规|司法解释|法律条文|条例|办法|个人信息保护法|个人信息处理者|敏感个人信息|单独同意|regulation/, '法规规范', '正文包含法规规范线索'],
  [/模板|范本|填写说明|示范文本|sample|template/, '模板范本', '正文包含模板线索'],
  [/会议纪要|会议记录|参会人员|会议时间|meeting minutes/, '会议记录', '正文包含会议记录线索'],
]

const EXT_RULES = [
  [['.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg'], '音视频', '音频格式'],
  [['.png', '.jpg', '.jpeg', '.webp', '.gif'], '图片资料', '图片格式'],
  [['.xls', '.xlsx', '.csv', '.tsv'], '表格数据', '表格格式'],
  [['.zip', '.rar', '.7z'], '压缩包', '压缩文件'],
]

const NAME_RULES = [
  [/论文|thesis|paper|dissertation/, '论文', '文件名包含论文线索'],
  [/模板|范本|样本|sample|template/, '模板范本', '文件名包含模板线索'],
  [/合同|协议|条款|nda|contract|agreement/, '合同协议', '文件名包含合同线索'],
  [/起诉|答辩|上诉|仲裁|诉讼|证据|庭审|pleading|litigation/, '诉讼仲裁', '文件名包含争议解决线索'],
  [/案例|判例|裁判|判决|裁定|case/, '案例判例', '文件名包含案例线索'],
  [/法规|法律|条例|办法|司法解释|民法典|公司法|保护法|法典|law|regulation/, '法规规范', '文件名包含法规线索'],
  [/调研|研究|报告|memo|research/, '调研报告', '文件名包含调研报告线索'],
  [/会议|纪要|记录|meeting/, '会议记录', '文件名包含会议线索'],
]

export function normalizeRelativePath(value) {
  return String(value ?? '').replaceAll('\\', '/').split('/').map((p) => p.trim()).filter((p) => p && p !== '.').join('/')
}

export function joinKnowledgeRelative(base, child) {
  return normalizeRelativePath([base, child].filter(Boolean).join('/'))
}

export function normalizeCategory(category) {
  return normalizeRelativePath(category).split('/').at(-1)?.trim().slice(0, 40) ?? ''
}

export function extractFirstJsonObject(raw) {
  const text = String(raw ?? ''), start = text.indexOf('{'), end = text.lastIndexOf('}')
  return start < 0 || end <= start ? null : text.slice(start, end + 1)
}

export function normalizeModelCategory(category, candidateCategories = DEFAULT_CLASSIFICATION_CATEGORIES) {
  const normalized = normalizeCategory(category)
  if (candidateCategories.includes(normalized)) return normalized
  const alias = CATEGORY_ALIASES[normalized]
  return alias && candidateCategories.includes(alias) ? alias : normalized
}

export function parseModelClassification(raw, candidateCategories = DEFAULT_CLASSIFICATION_CATEGORIES) {
  const jsonText = extractFirstJsonObject(raw)
  if (!jsonText) return null
  try {
    const value = JSON.parse(jsonText)
    const category = normalizeModelCategory(typeof value?.category === 'string' ? value.category : '', candidateCategories)
    if (!category || !candidateCategories.includes(category)) return null
    const reason = typeof value?.reason === 'string' && value.reason.trim() ? value.reason.trim().slice(0, 80) : '模型根据正文分类'
    return { category, reason }
  } catch { return null }
}

export function classifyKnowledgeFile(name, relativePath = '', content = '') {
  const ext = extname(String(name ?? '')).toLowerCase()
  const haystack = `${relativePath}/${name}`.toLowerCase()
  const contentHaystack = String(content ?? '').toLowerCase()
  for (const [re, category, reason] of CONTENT_RULES) if (re.test(contentHaystack)) return { category, reason }
  for (const [exts, category, reason] of EXT_RULES) if (exts.includes(ext)) return { category, reason }
  for (const [re, category, reason] of NAME_RULES) if (re.test(haystack)) return { category, reason }
  return { category: '其他资料', reason: '默认分类' }
}

/** Resolve a collision-free relative destination path under `managedRoot` using `-2`, `-3`, ... suffixes. */
export function uniqueManagedPath(managedRoot, relativePath, reserved = null) {
  const normalized = normalizeRelativePath(relativePath)
  const parsedExt = extname(normalized), base = normalized.slice(0, normalized.length - parsedExt.length)
  let candidate = normalized, counter = 2
  const taken = (rel) => {
    if (reserved?.has(rel)) return true
    const abs = resolveInRoot(managedRoot, rel)
    return !abs || existsSync(abs)
  }
  while (taken(candidate) && counter <= 10_000) { candidate = `${base}-${counter}${parsedExt}`; counter += 1 }
  reserved?.add(candidate)
  return candidate
}
