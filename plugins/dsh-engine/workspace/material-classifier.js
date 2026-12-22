/**
 * Source: upstream-doc-tools (PolyForm-Noncommercial-1.0.0 — DO NOT relabel as MIT)
 * Required Notice: Copyright (c) 2026 upstream-doc-tools Contributors
 * Required Notice: Portions derived from Kun (https://github.com/KunAgent/Kun), Copyright (c) 2026 xingyu
 * Original path: apps/desktop-upstream-doc-tools/upstream-doc-tools/src/knowledge/knowledge-store.ts
 *   - DEFAULT_CLASSIFICATION_CATEGORIES (@151)
 *   - classify (@385)
 *   - uniqueManagedPath (@815)
 *   - parseModelClassification (@941) / normalizeModelCategory (@960) / extractFirstJsonObject (@986)
 *   - classifyKnowledgeFile (@1341)
 * See upstream/upstream-doc-tools/LICENSE.txt and SOURCE.md for full license terms.
 * Modifications:
 *   1. Removed TypeScript types and ModelClient wrapper; converted to plain ESM JS.
 *   2. Added persisted plan JSON under dataDir/jobs/material-classify/<id>.json (plan-only = zero moves).
 *   3. Cache key includes targetRoot + relPath + size + mtimeMs + textPreview hash so changing candidate dirs never reuses stale cache.
 *   4. uniqueManagedPath appends -2 / -3 suffixes without overwriting existing targets.
 *   5. applyPlan supports selective `only`, `onlyFailed` retry, and AbortSignal cancellation keeping already moved items.
 *   6. When strict material isolation (P10-W04/A1050) is not confirmed, `useModel` is explicitly blocked and falls back to rules.
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { lstat, mkdir, readFile, readdir, rename, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, relative } from 'node:path'
import { resolveInRoot, realpathGuard } from './files.js'

export const DEFAULT_CLASSIFICATION_CATEGORIES = [
  '论文',
  '调研报告',
  '合同协议',
  '诉讼仲裁',
  '案例判例',
  '法规规范',
  '模板范本',
  '会议记录',
  '音视频',
  '图片资料',
  '表格数据',
  '压缩包',
  '其他资料',
]

const TEXT_EXTENSIONS = new Set([
  '.md', '.markdown', '.txt', '.json', '.jsonl', '.csv', '.tsv', '.yaml', '.yml', '.html', '.xml',
])
const MANAGED_FILE_EXTENSIONS = new Set([
  ...TEXT_EXTENSIONS,
  '.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx',
  '.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg',
  '.png', '.jpg', '.jpeg', '.webp', '.gif',
  '.zip', '.rar', '.7z',
])
const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', 'out', '.next', '.vite',
  '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.tox', '.svn', '.idea', '.vscode',
])
const CLASSIFY_TEXT_LIMIT = 6000
const CLASSIFY_MODEL_TIMEOUT_MS = 18_000
const MAX_CLASSIFICATION_CACHE_SIZE = 500

const KNOWLEDGE_CLASSIFIER_SYSTEM_PROMPT = [
  '你是法律知识库文件分类器。',
  '必须根据文件正文的实质内容分类，文件名和扩展名只能作为辅助。',
  '只能输出紧凑 JSON，不要输出 Markdown。',
  '格式：{"category":"候选目录名","reason":"20字内中文理由"}。',
].join('')

function normalizeRelativePath(value) {
  return String(value ?? '')
    .replaceAll('\\', '/')
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part && part !== '.')
    .join('/')
}

function joinKnowledgeRelative(base, child) {
  return normalizeRelativePath([base, child].filter(Boolean).join('/'))
}

function normalizeCategory(category) {
  return normalizeRelativePath(category).split('/').at(-1)?.trim().slice(0, 40) ?? ''
}

function uniqueCategories(categories) {
  const seen = new Set()
  const result = []
  for (const category of categories) {
    const normalized = normalizeCategory(category)
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    result.push(normalized)
  }
  return result
}

function normalizeText(text) {
  // eslint-disable-next-line no-control-regex
  return String(text ?? '').replace(/\r\n/g, '\n').replace(/\u0000/g, '')
}

function hashId(value) {
  return `kb_${createHash('sha1').update(String(value)).digest('hex').slice(0, 16)}`
}

export function extractFirstJsonObject(raw) {
  const text = String(raw ?? '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  return text.slice(start, end + 1)
}

export function normalizeModelCategory(category, candidateCategories = DEFAULT_CLASSIFICATION_CATEGORIES) {
  const normalized = normalizeCategory(category)
  if (candidateCategories.includes(normalized)) return normalized
  const aliases = {
    研究报告: '调研报告',
    调查报告: '调研报告',
    法律法规: '法规规范',
    法规: '法规规范',
    案例: '案例判例',
    判例: '案例判例',
    合同: '合同协议',
    协议: '合同协议',
    诉讼材料: '诉讼仲裁',
    仲裁材料: '诉讼仲裁',
    模板: '模板范本',
    范本: '模板范本',
    音频: '音视频',
    视频: '音视频',
    图片: '图片资料',
    表格: '表格数据',
    资料: '其他资料',
  }
  const alias = aliases[normalized]
  return alias && candidateCategories.includes(alias) ? alias : normalized
}

export function parseModelClassification(raw, candidateCategories = DEFAULT_CLASSIFICATION_CATEGORIES) {
  const jsonText = extractFirstJsonObject(raw)
  if (!jsonText) return null
  try {
    const value = JSON.parse(jsonText)
    const category = normalizeModelCategory(
      typeof value?.category === 'string' ? value.category : '',
      candidateCategories,
    )
    if (!category || !candidateCategories.includes(category)) return null
    const reason = typeof value?.reason === 'string' && value.reason.trim()
      ? value.reason.trim().slice(0, 80)
      : '模型根据正文分类'
    return { category, reason }
  } catch {
    return null
  }
}

export function classifyKnowledgeFile(name, relativePath = '', content = '') {
  const ext = extname(String(name ?? '')).toLowerCase()
  const haystack = `${relativePath}/${name}`.toLowerCase()
  const contentHaystack = String(content ?? '').toLowerCase()
  if (/摘要|关键词|参考文献|文献综述|开题报告|毕业论文|学位论文|journal|thesis|dissertation/.test(contentHaystack)) {
    return { category: '论文', reason: '正文包含论文结构' }
  }
  if (/调研|研究报告|访谈|问卷|行业分析|现状分析|可行性研究|尽职调查|research report|survey/.test(contentHaystack)) {
    return { category: '调研报告', reason: '正文包含调研报告线索' }
  }
  if (/合同|协议|条款|违约责任|解除条件|付款条款|履行期限|contract|agreement/.test(contentHaystack)) {
    return { category: '合同协议', reason: '正文包含合同条款线索' }
  }
  if (/起诉状|答辩状|上诉状|仲裁申请|证据目录|质证意见|庭审笔录|诉讼请求|litigation/.test(contentHaystack)) {
    return { category: '诉讼仲裁', reason: '正文包含争议解决线索' }
  }
  if (/本院认为|裁判要旨|指导案例|判决如下|裁定如下|案号|case/.test(contentHaystack)) {
    return { category: '案例判例', reason: '正文包含裁判案例线索' }
  }
  if (/民法典|公司法|劳动法|刑法|行政法规|司法解释|法律条文|条例|办法|个人信息保护法|个人信息处理者|敏感个人信息|单独同意|regulation/.test(contentHaystack)) {
    return { category: '法规规范', reason: '正文包含法规规范线索' }
  }
  if (/模板|范本|填写说明|示范文本|sample|template/.test(contentHaystack)) {
    return { category: '模板范本', reason: '正文包含模板线索' }
  }
  if (/会议纪要|会议记录|参会人员|会议时间|meeting minutes/.test(contentHaystack)) {
    return { category: '会议记录', reason: '正文包含会议记录线索' }
  }
  if (['.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg'].includes(ext)) return { category: '音视频', reason: '音频格式' }
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return { category: '图片资料', reason: '图片格式' }
  if (['.xls', '.xlsx', '.csv', '.tsv'].includes(ext)) return { category: '表格数据', reason: '表格格式' }
  if (['.zip', '.rar', '.7z'].includes(ext)) return { category: '压缩包', reason: '压缩文件' }
  if (/论文|thesis|paper|dissertation/.test(haystack)) return { category: '论文', reason: '文件名包含论文线索' }
  if (/模板|范本|样本|sample|template/.test(haystack)) return { category: '模板范本', reason: '文件名包含模板线索' }
  if (/合同|协议|条款|nda|contract|agreement/.test(haystack)) return { category: '合同协议', reason: '文件名包含合同线索' }
  if (/起诉|答辩|上诉|仲裁|诉讼|证据|庭审|pleading|litigation/.test(haystack)) return { category: '诉讼仲裁', reason: '文件名包含争议解决线索' }
  if (/案例|判例|裁判|判决|裁定|case/.test(haystack)) return { category: '案例判例', reason: '文件名包含案例线索' }
  if (/法规|法律|条例|办法|司法解释|民法典|公司法|保护法|法典|law|regulation/.test(haystack)) return { category: '法规规范', reason: '文件名包含法规线索' }
  if (/调研|研究|报告|memo|research/.test(haystack)) return { category: '调研报告', reason: '文件名包含调研报告线索' }
  if (/会议|纪要|记录|meeting/.test(haystack)) return { category: '会议记录', reason: '文件名包含会议线索' }
  return { category: '其他资料', reason: '默认分类' }
}

/**
 * Resolve a collision-free relative destination path under `managedRoot`
 * using `-2`, `-3`, ... suffixes (never overwrites existing files).
 */
export function uniqueManagedPath(managedRoot, relativePath, reserved = null) {
  const normalized = normalizeRelativePath(relativePath)
  const parsedExt = extname(normalized)
  const base = normalized.slice(0, normalized.length - parsedExt.length)
  let candidate = normalized
  let counter = 2
  const taken = (rel) => {
    if (reserved && reserved.has(rel)) return true
    const abs = resolveInRoot(managedRoot, rel)
    if (!abs) return true
    return existsSync(abs)
  }
  while (taken(candidate) && counter <= 10_000) {
    candidate = `${base}-${counter}${parsedExt}`
    counter += 1
  }
  if (reserved) reserved.add(candidate)
  return candidate
}

function buildClassifierPrompt(input) {
  return [
    `候选目录：${input.candidateCategories.join('、')}`,
    `文件路径：${input.relativePath}`,
    `文件名：${input.name}`,
    `规则兜底分类：${input.fallback.category}（${input.fallback.reason}）`,
    '分类要求：优先选择候选目录；只有正文确实无法归入候选目录时，才使用“其他资料”。',
    '正文预览：',
    input.textPreview || '(无可读取正文)',
  ].join('\n')
}

async function collectManagedFiles(managedRoot, absolute) {
  const info = await lstat(absolute).catch(() => null)
  if (!info || info.isSymbolicLink()) return []
  if (info.isFile()) {
    return MANAGED_FILE_EXTENSIONS.has(extname(absolute).toLowerCase()) ? [absolute] : []
  }
  if (!info.isDirectory()) return []
  const files = []
  const entries = await readdir(absolute, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue
    const child = join(absolute, entry.name)
    const childStat = await lstat(child).catch(() => null)
    if (!childStat || childStat.isSymbolicLink()) continue
    if (childStat.isDirectory()) {
      files.push(...await collectManagedFiles(managedRoot, child))
    } else if (childStat.isFile() && MANAGED_FILE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
      const rel = relative(managedRoot, child)
      if (rel && !rel.startsWith('..')) files.push(child)
    }
  }
  return files
}

async function directChildFolders(absolute) {
  const entries = await readdir(absolute, { withFileTypes: true }).catch(() => [])
  return entries
    .filter((entry) => entry.isDirectory() && !SKIP_DIRS.has(entry.name))
    .map((entry) => normalizeCategory(entry.name))
    .filter(Boolean)
}

function summarizePlan(items) {
  const summary = { total: items.length, planned: 0, moved: 0, failed: 0, skipped: 0, cancelled: 0 }
  for (const item of items) {
    if (item.status === 'moved') summary.moved += 1
    else if (item.status === 'failed') summary.failed += 1
    else if (item.status === 'skipped') summary.skipped += 1
    else if (item.status === 'cancelled') summary.cancelled += 1
    else summary.planned += 1
  }
  return summary
}

function saveJsonAtomic(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${randomUUID()}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  renameSync(tmp, filePath)
}

function classifyError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, workspaceStatus: status })
}

export function createClassifierService({
  dataDir,
  extractText = null,
  modelClient = null,
  isStrictIsolated = false,
} = {}) {
  const jobsDir = dataDir ? join(dataDir, 'jobs', 'material-classify') : null
  const cache = new Map()

  const planPathOf = (id) => {
    if (!jobsDir) return null
    const safe = String(id ?? '').trim()
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(safe)) throw classifyError('invalid_plan_id', '归类方案 ID 无效', 400)
    return join(jobsDir, `${safe}.json`)
  }
  const inMemoryPlans = new Map()

  function savePlan(planObj) {
    planObj.updatedAt = new Date().toISOString()
    planObj.summary = summarizePlan(planObj.items)
    inMemoryPlans.set(planObj.id, planObj)
    const p = planPathOf(planObj.id)
    if (p) saveJsonAtomic(p, planObj)
    return planObj
  }

  function loadPlan(id) {
    const safe = String(id ?? '').trim()
    const p = planPathOf(safe)
    if (p && existsSync(p)) {
      const parsed = JSON.parse(readFileSync(p, 'utf8'))
      inMemoryPlans.set(safe, parsed)
      return parsed
    }
    if (inMemoryPlans.has(safe)) return inMemoryPlans.get(safe)
    throw classifyError('plan_not_found', `未找到归类方案: ${safe}`, 404)
  }

  function listPlans() {
    const byId = new Map()
    if (jobsDir && existsSync(jobsDir)) {
      for (const name of readdirSync(jobsDir)) {
        if (!name.endsWith('.json')) continue
        try {
          const parsed = JSON.parse(readFileSync(join(jobsDir, name), 'utf8'))
          if (parsed?.id) byId.set(parsed.id, parsed)
        } catch { /* skip corrupt */ }
      }
    }
    for (const [id, plan] of inMemoryPlans) {
      if (!byId.has(id)) byId.set(id, plan)
    }
    return [...byId.values()].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  }

  async function readPreview(absolute) {
    const ext = extname(absolute).toLowerCase()
    try {
      if (TEXT_EXTENSIONS.has(ext)) {
        return normalizeText(await readFile(absolute, 'utf8')).slice(0, CLASSIFY_TEXT_LIMIT)
      }
      if (typeof extractText === 'function') {
        const res = await extractText(await readFile(absolute), absolute)
        return normalizeText(typeof res === 'string' ? res : res?.text ?? '').slice(0, CLASSIFY_TEXT_LIMIT)
      }
      return ''
    } catch {
      return ''
    }
  }

  async function classifyWithModel(input) {
    if (!modelClient || !input.textPreview.trim()) return { ...input.fallback, method: 'rule' }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), CLASSIFY_MODEL_TIMEOUT_MS)
    try {
      const raw = await modelClient({
        systemPrompt: KNOWLEDGE_CLASSIFIER_SYSTEM_PROMPT,
        prompt: buildClassifierPrompt(input),
        signal: controller.signal,
      })
      const parsed = parseModelClassification(raw, input.candidateCategories)
      if (!parsed) return { ...input.fallback, method: 'rule_fallback' }
      return { ...parsed, method: 'model' }
    } catch {
      return { ...input.fallback, method: 'rule_fallback' }
    } finally {
      clearTimeout(timer)
    }
  }

  async function plan(root, { targetRoot = '', paths, useModel = false, planId } = {}) {
    if (!root || !existsSync(root)) throw classifyError('root_not_found', '受管目录不存在', 404)
    const normTarget = normalizeRelativePath(targetRoot)
    if (normTarget) {
      const targetAbs = resolveInRoot(root, normTarget)
      if (!targetAbs || !realpathGuard(root, targetAbs)) throw classifyError('path_escaped', '目标归类目录越界', 400)
    }
    const modelRequested = useModel === true
    const modelAllowed = modelRequested && typeof modelClient === 'function' && isStrictIsolated === true
    const modelBlocked = modelRequested && !modelAllowed
    const modelNotice = modelBlocked
      ? (isStrictIsolated !== true
        ? '严格材料隔离（P10-W04/A1050）未确认，useModel 未启动，已使用规则分类'
        : '未配置分类模型，已使用规则分类')
      : (modelAllowed ? '已启用严格隔离模型分类' : '规则分类（未启用模型）')

    const selected = Array.isArray(paths) && paths.length > 0
      ? paths.map((p) => normalizeRelativePath(p)).filter(Boolean)
      : ['']
    const files = []
    for (const sel of selected) {
      const abs = sel ? resolveInRoot(root, sel) : root
      if (!abs || !realpathGuard(root, abs)) throw classifyError('path_escaped', `路径越界: ${sel}`, 400)
      files.push(...await collectManagedFiles(root, abs))
    }

    const uniqueFiles = [...new Set(files)].sort()
    const targetDirAbs = normTarget ? resolveInRoot(root, normTarget) : root
    const folders = targetDirAbs && existsSync(targetDirAbs) ? await directChildFolders(targetDirAbs) : []
    const candidateCategories = uniqueCategories([...folders, ...DEFAULT_CLASSIFICATION_CATEGORIES])
    const reserved = new Set()
    const items = []

    for (const abs of uniqueFiles) {
      const info = await stat(abs).catch(() => null)
      if (!info) continue
      const relPath = relative(root, abs).replaceAll('\\', '/')
      const name = basename(abs)
      const textPreview = await readPreview(abs)
      const fallback = classifyKnowledgeFile(name, relPath, textPreview)
      // Cache key strictly includes candidate targetRoot + relPath + size + mtimeMs + textPreview hash.
      const cacheKey = hashId(`${normTarget}::${candidateCategories.join('|')}::${relPath}::${info.size}::${Math.round(info.mtimeMs)}::${textPreview}`)
      let classified = cache.get(cacheKey)
      if (!classified || (modelAllowed && classified.method === 'rule')) {
        classified = modelAllowed
          ? await classifyWithModel({ relativePath: relPath, name, textPreview, candidateCategories, fallback })
          : { ...fallback, method: 'rule' }
        if (cache.size >= MAX_CLASSIFICATION_CACHE_SIZE) cache.clear()
        cache.set(cacheKey, classified)
      }
      const currentFolder = normalizeRelativePath(dirname(relPath) === '.' ? '' : dirname(relPath))
      const destFolder = joinKnowledgeRelative(normTarget, classified.category)
      if (currentFolder === destFolder) {
        items.push({
          path: relPath,
          from: relPath,
          to: relPath,
          category: classified.category,
          reason: '已在目标分类中',
          method: classified.method,
          size: info.size,
          mtimeMs: Math.round(info.mtimeMs),
          status: 'skipped',
          error: null,
        })
        continue
      }
      const destPath = uniqueManagedPath(root, joinKnowledgeRelative(destFolder, name), reserved)
      items.push({
        path: relPath,
        from: relPath,
        to: destPath,
        category: classified.category,
        reason: classified.reason,
        method: classified.method,
        size: info.size,
        mtimeMs: Math.round(info.mtimeMs),
        status: 'planned',
        error: null,
      })
    }

    const id = planId || `cls_${Date.now()}_${randomUUID().slice(0, 8)}`
    const planObj = {
      id,
      root,
      targetRoot: normTarget,
      dryRun: true,
      status: 'planned',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      candidateCategories,
      modelRequested,
      modelUsed: modelAllowed,
      modelBlocked,
      modelNotice,
      items,
      summary: summarizePlan(items),
    }
    return savePlan(planObj)
  }

  function updatePlanItem(id, { path: relPath, category } = {}) {
    const planObj = loadPlan(id)
    const normPath = normalizeRelativePath(relPath)
    const nextCat = normalizeCategory(category)
    if (!planObj.candidateCategories.includes(nextCat)) {
      throw classifyError('invalid_category', `分类不在本批次固定候选目录内: ${nextCat}`, 400)
    }
    const item = planObj.items.find((row) => row.path === normPath || row.from === normPath)
    if (!item) throw classifyError('item_not_found', `方案内未找到文件: ${normPath}`, 404)
    if (item.status === 'moved') throw classifyError('item_already_moved', '该文件已移动，不可修改规划类别', 409)
    const destFolder = joinKnowledgeRelative(planObj.targetRoot, nextCat)
    item.category = nextCat
    item.to = uniqueManagedPath(planObj.root, joinKnowledgeRelative(destFolder, basename(item.from)))
    item.method = 'user_override'
    item.reason = `人工改归「${nextCat}」`
    item.status = 'planned'
    item.error = null
    return savePlan(planObj)
  }

  async function applyPlan(id, { only, onlyFailed = false, signal, moveFn } = {}) {
    const planObj = loadPlan(id)
    const onlySet = Array.isArray(only) ? new Set(only.map((p) => normalizeRelativePath(p))) : null
    const reserved = new Set()
    const results = []
    let aborted = false

    for (const item of planObj.items) {
      if (item.status === 'moved' || item.status === 'skipped') continue
      if (onlyFailed && item.status !== 'failed') continue
      if (onlySet !== null && !onlySet.has(normalizeRelativePath(item.path)) && !onlySet.has(normalizeRelativePath(item.from))) {
        continue
      }
      if (signal?.aborted) {
        item.status = 'cancelled'
        item.error = 'cancelled'
        aborted = true
        results.push({ path: item.path, from: item.from, to: item.to, ok: false, error: 'cancelled' })
        continue
      }
      const fromAbs = resolveInRoot(planObj.root, item.from)
      if (!fromAbs || !realpathGuard(planObj.root, fromAbs)) {
        item.status = 'failed'
        item.error = 'path_escaped'
        results.push({ path: item.path, from: item.from, to: item.to, ok: false, error: 'path_escaped' })
        continue
      }
      const st = await lstat(fromAbs).catch(() => null)
      if (!st) {
        item.status = 'failed'
        item.error = 'file_not_found'
        results.push({ path: item.path, from: item.from, to: item.to, ok: false, error: 'file_not_found' })
        continue
      }
      if (st.isSymbolicLink()) {
        item.status = 'failed'
        item.error = 'symlink_rejected'
        results.push({ path: item.path, from: item.from, to: item.to, ok: false, error: 'symlink_rejected' })
        continue
      }
      const desiredTo = uniqueManagedPath(planObj.root, item.to, reserved)
      const toAbs = resolveInRoot(planObj.root, desiredTo)
      if (!toAbs || !realpathGuard(planObj.root, toAbs)) {
        item.status = 'failed'
        item.error = 'path_escaped'
        results.push({ path: item.path, from: item.from, to: desiredTo, ok: false, error: 'path_escaped' })
        continue
      }
      try {
        await mkdir(dirname(toAbs), { recursive: true })
        if (typeof moveFn === 'function') {
          await moveFn(fromAbs, toAbs, item)
        } else {
          await rename(fromAbs, toAbs)
        }
        item.to = desiredTo
        item.status = 'moved'
        item.error = null
        item.movedAt = new Date().toISOString()
        results.push({ path: item.path, from: item.from, to: desiredTo, ok: true, error: null })
      } catch (err) {
        const code = err?.code === 'EXDEV' ? 'cross_volume' : (err?.code || 'move_failed')
        item.status = 'failed'
        item.error = code
        item.message = err instanceof Error ? err.message : String(err)
        results.push({ path: item.path, from: item.from, to: desiredTo, ok: false, error: code, message: item.message })
      }
    }

    planObj.dryRun = false
    const summary = summarizePlan(planObj.items)
    planObj.status = aborted
      ? (summary.moved > 0 ? 'partial' : 'cancelled')
      : (summary.failed > 0 ? 'partial' : (summary.planned === 0 ? 'completed' : 'partial'))
    savePlan(planObj)
    return {
      ok: summary.failed === 0 && !aborted,
      planId: planObj.id,
      status: planObj.status,
      results,
      summary,
      plan: planObj,
    }
  }

  return {
    plan,
    getPlan: loadPlan,
    listPlans,
    updatePlanItem,
    applyPlan,
    clearCache: () => cache.clear(),
    categories: () => [...DEFAULT_CLASSIFICATION_CATEGORIES],
  }
}
