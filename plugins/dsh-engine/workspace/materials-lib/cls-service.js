import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { lstat, mkdir, readFile, readdir, rename, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, relative } from 'node:path'
import { resolveInRoot, realpathGuard } from '../files.js'
import { SKIP_DIRS, nowIso, readJsonOr, writeJsonAtomicSync, wsErr } from './mat-common.js'
import {
  DEFAULT_CLASSIFICATION_CATEGORIES, classifyKnowledgeFile, parseModelClassification, uniqueManagedPath,
  normalizeCategory, normalizeRelativePath, joinKnowledgeRelative,
} from '../material-classifier.js'

const TEXT_EXTS = new Set(['.md', '.markdown', '.txt', '.json', '.jsonl', '.csv', '.tsv', '.yaml', '.yml', '.html', '.xml'])
const MANAGED_EXTS = new Set([
  ...TEXT_EXTS, '.pdf', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx',
  '.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.zip', '.rar', '.7z',
])
const CLS_SKIP_DIRS = new Set([
  ...SKIP_DIRS, 'dist', 'build', 'out', '.next', '.vite', '.venv', 'venv', '.pytest_cache', '.mypy_cache', '.tox',
])
const CLASSIFY_TEXT_LIMIT = 6000
const CLASSIFY_MODEL_TIMEOUT_MS = 18_000
const MAX_CLASSIFICATION_CACHE_SIZE = 500
const SYSTEM_PROMPT = [
  '你是法律知识库文件分类器。', '必须根据文件正文的实质内容分类，文件名和扩展名只能作为辅助。',
  '只能输出紧凑 JSON，不要输出 Markdown。', '格式：{"category":"候选目录名","reason":"20字内中文理由"}。',
].join('')

const normalizeText = (text) => String(text ?? '').replace(/\r\n/g, '\n').replace(/\u0000/g, '')
const hashId = (value) => `kb_${createHash('sha1').update(String(value)).digest('hex').slice(0, 16)}`

function uniqueCategories(categories) {
  const seen = new Set(), result = []
  for (const c of categories) {
    const n = normalizeCategory(c)
    if (!n || seen.has(n)) continue
    seen.add(n)
    result.push(n)
  }
  return result
}

async function collectManagedFiles(managedRoot, absolute) {
  const info = await lstat(absolute).catch(() => null)
  if (!info || info.isSymbolicLink()) return []
  if (info.isFile()) return MANAGED_EXTS.has(extname(absolute).toLowerCase()) ? [absolute] : []
  if (!info.isDirectory()) return []
  const files = []
  for (const entry of await readdir(absolute, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory() && CLS_SKIP_DIRS.has(entry.name)) continue
    const child = join(absolute, entry.name)
    const st = await lstat(child).catch(() => null)
    if (!st || st.isSymbolicLink()) continue
    if (st.isDirectory()) files.push(...await collectManagedFiles(managedRoot, child))
    else if (st.isFile() && MANAGED_EXTS.has(extname(entry.name).toLowerCase())) {
      const rel = relative(managedRoot, child)
      if (rel && !rel.startsWith('..')) files.push(child)
    }
  }
  return files
}

async function directChildFolders(absolute) {
  const entries = await readdir(absolute, { withFileTypes: true }).catch(() => [])
  return entries.filter((e) => e.isDirectory() && !CLS_SKIP_DIRS.has(e.name)).map((e) => normalizeCategory(e.name)).filter(Boolean)
}

function summarizePlan(items) {
  const summary = { total: items.length, planned: 0, moved: 0, failed: 0, skipped: 0, cancelled: 0 }
  for (const item of items) {
    if (item.status in summary && item.status !== 'total') summary[item.status] += 1
    else summary.planned += 1
  }
  return summary
}

function planPathOf(ctx, id) {
  if (!ctx.jobsDir) return null
  const safe = String(id ?? '').trim()
  if (!/^[a-zA-Z0-9_-]{1,120}$/.test(safe)) throw wsErr('invalid_plan_id', '归类方案 ID 无效', 400)
  return join(ctx.jobsDir, `${safe}.json`)
}

function savePlan(ctx, planObj) {
  planObj.updatedAt = nowIso()
  planObj.summary = summarizePlan(planObj.items)
  ctx.inMemoryPlans.set(planObj.id, planObj)
  const p = planPathOf(ctx, planObj.id)
  if (p) writeJsonAtomicSync(p, planObj)
  return planObj
}

function loadPlan(ctx, id) {
  const safe = String(id ?? '').trim()
  const p = planPathOf(ctx, safe)
  if (p && existsSync(p)) {
    const parsed = readJsonOr(p, null)
    if (parsed) { ctx.inMemoryPlans.set(safe, parsed); return parsed }
  }
  if (ctx.inMemoryPlans.has(safe)) return ctx.inMemoryPlans.get(safe)
  throw wsErr('plan_not_found', `未找到归类方案: ${safe}`, 404)
}

function listPlans(ctx) {
  const byId = new Map()
  if (ctx.jobsDir && existsSync(ctx.jobsDir)) {
    for (const name of readdirSync(ctx.jobsDir)) {
      if (!name.endsWith('.json')) continue
      const parsed = readJsonOr(join(ctx.jobsDir, name), null)
      if (parsed?.id) byId.set(parsed.id, parsed)
    }
  }
  for (const [id, plan] of ctx.inMemoryPlans) if (!byId.has(id)) byId.set(id, plan)
  return [...byId.values()].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

async function readPreview(ctx, absolute) {
  const ext = extname(absolute).toLowerCase()
  try {
    if (TEXT_EXTS.has(ext)) return normalizeText(await readFile(absolute, 'utf8')).slice(0, CLASSIFY_TEXT_LIMIT)
    if (typeof ctx.extractText === 'function') {
      const res = await ctx.extractText(await readFile(absolute), absolute)
      return normalizeText(typeof res === 'string' ? res : res?.text ?? '').slice(0, CLASSIFY_TEXT_LIMIT)
    }
    return ''
  } catch { return '' }
}

async function classifyWithModel(ctx, input) {
  if (!ctx.modelClient || !input.textPreview.trim()) return { ...input.fallback, method: 'rule' }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), CLASSIFY_MODEL_TIMEOUT_MS)
  try {
    const prompt = [
      `候选目录：${input.candidateCategories.join('、')}`, `文件路径：${input.relativePath}`, `文件名：${input.name}`,
      `规则兜底分类：${input.fallback.category}（${input.fallback.reason}）`,
      '分类要求：优先选择候选目录；只有正文确实无法归入候选目录时，才使用“其他资料”。',
      '正文预览：', input.textPreview || '(无可读取正文)',
    ].join('\n')
    const raw = await ctx.modelClient({ systemPrompt: SYSTEM_PROMPT, prompt, signal: controller.signal })
    const parsed = parseModelClassification(raw, input.candidateCategories)
    return parsed ? { ...parsed, method: 'model' } : { ...input.fallback, method: 'rule_fallback' }
  } catch { return { ...input.fallback, method: 'rule_fallback' } }
  finally { clearTimeout(timer) }
}

async function planFileItem(ctx, abs, { root, normTarget, candidateCategories, modelAllowed, reserved }) {
  const info = await stat(abs).catch(() => null)
  if (!info) return null
  const relPath = relative(root, abs).replaceAll('\\', '/'), name = basename(abs)
  const textPreview = await readPreview(ctx, abs)
  const fallback = classifyKnowledgeFile(name, relPath, textPreview)
  const cacheKey = hashId(`${normTarget}::${candidateCategories.join('|')}::${relPath}::${info.size}::${Math.round(info.mtimeMs)}::${textPreview}`)
  let classified = ctx.cache.get(cacheKey)
  if (!classified || (modelAllowed && classified.method === 'rule')) {
    classified = modelAllowed
      ? await classifyWithModel(ctx, { relativePath: relPath, name, textPreview, candidateCategories, fallback })
      : { ...fallback, method: 'rule' }
    if (ctx.cache.size >= MAX_CLASSIFICATION_CACHE_SIZE) ctx.cache.clear()
    ctx.cache.set(cacheKey, classified)
  }
  const currentFolder = normalizeRelativePath(dirname(relPath) === '.' ? '' : dirname(relPath))
  const destFolder = joinKnowledgeRelative(normTarget, classified.category)
  const base = { path: relPath, from: relPath, category: classified.category, method: classified.method, size: info.size, mtimeMs: Math.round(info.mtimeMs), error: null }
  if (currentFolder === destFolder) return { ...base, to: relPath, reason: '已在目标分类中', status: 'skipped' }
  const destPath = uniqueManagedPath(root, joinKnowledgeRelative(destFolder, name), reserved)
  return { ...base, to: destPath, reason: classified.reason, status: 'planned' }
}

async function buildPlan(ctx, root, { targetRoot = '', paths, useModel = false, planId } = {}) {
  if (!root || !existsSync(root)) throw wsErr('root_not_found', '受管目录不存在', 404)
  const normTarget = normalizeRelativePath(targetRoot)
  if (normTarget) {
    const targetAbs = resolveInRoot(root, normTarget)
    if (!targetAbs || !realpathGuard(root, targetAbs)) throw wsErr('path_escaped', '目标归类目录越界', 400)
  }
  const modelRequested = useModel === true
  const modelAllowed = modelRequested && typeof ctx.modelClient === 'function' && ctx.isStrictIsolated === true
  const modelBlocked = modelRequested && !modelAllowed
  const modelNotice = modelBlocked
    ? (ctx.isStrictIsolated !== true ? '严格材料隔离（P10-W04/A1050）未确认，useModel 未启动，已使用规则分类' : '未配置分类模型，已使用规则分类')
    : (modelAllowed ? '已启用严格隔离模型分类' : '规则分类（未启用模型）')
  const selected = Array.isArray(paths) && paths.length > 0 ? paths.map((p) => normalizeRelativePath(p)).filter(Boolean) : ['']
  const files = []
  for (const sel of selected) {
    const abs = sel ? resolveInRoot(root, sel) : root
    if (!abs || !realpathGuard(root, abs)) throw wsErr('path_escaped', `路径越界: ${sel}`, 400)
    files.push(...await collectManagedFiles(root, abs))
  }
  const targetDirAbs = normTarget ? resolveInRoot(root, normTarget) : root
  const folders = targetDirAbs && existsSync(targetDirAbs) ? await directChildFolders(targetDirAbs) : []
  const candidateCategories = uniqueCategories([...folders, ...DEFAULT_CLASSIFICATION_CATEGORIES])
  const reserved = new Set(), items = []
  for (const abs of [...new Set(files)].sort()) {
    const item = await planFileItem(ctx, abs, { root, normTarget, candidateCategories, modelAllowed, reserved })
    if (item) items.push(item)
  }
  const stamp = nowIso()
  return savePlan(ctx, {
    id: planId || `cls_${Date.now()}_${randomUUID().slice(0, 8)}`, root, targetRoot: normTarget,
    dryRun: true, status: 'planned', createdAt: stamp, updatedAt: stamp,
    candidateCategories, modelRequested, modelUsed: modelAllowed, modelBlocked, modelNotice, items, summary: summarizePlan(items),
  })
}

function updatePlanItem(ctx, id, { path: relPath, category } = {}) {
  const planObj = loadPlan(ctx, id), normPath = normalizeRelativePath(relPath), nextCat = normalizeCategory(category)
  if (!planObj.candidateCategories.includes(nextCat)) throw wsErr('invalid_category', `分类不在本批次固定候选目录内: ${nextCat}`, 400)
  const item = planObj.items.find((row) => row.path === normPath || row.from === normPath)
  if (!item) throw wsErr('item_not_found', `方案内未找到文件: ${normPath}`, 404)
  if (item.status === 'moved') throw wsErr('item_already_moved', '该文件已移动，不可修改规划类别', 409)
  const destFolder = joinKnowledgeRelative(planObj.targetRoot, nextCat)
  Object.assign(item, {
    category: nextCat, to: uniqueManagedPath(planObj.root, joinKnowledgeRelative(destFolder, basename(item.from))),
    method: 'user_override', reason: `人工改归「${nextCat}」`, status: 'planned', error: null,
  })
  return savePlan(ctx, planObj)
}

async function applySingleItem(planObj, item, { signal, moveFn, reserved }) {
  const failItem = (error, to = item.to, message) => {
    item.status = error === 'cancelled' ? 'cancelled' : 'failed'
    item.error = error
    if (message !== undefined) item.message = message
    return { path: item.path, from: item.from, to, ok: false, error, ...(message !== undefined ? { message } : {}) }
  }
  if (signal?.aborted) return failItem('cancelled')
  const fromAbs = resolveInRoot(planObj.root, item.from)
  if (!fromAbs || !realpathGuard(planObj.root, fromAbs)) return failItem('path_escaped')
  const st = await lstat(fromAbs).catch(() => null)
  if (!st) return failItem('file_not_found')
  if (st.isSymbolicLink()) return failItem('symlink_rejected')
  const desiredTo = uniqueManagedPath(planObj.root, item.to, reserved)
  const toAbs = resolveInRoot(planObj.root, desiredTo)
  if (!toAbs || !realpathGuard(planObj.root, toAbs)) return failItem('path_escaped', desiredTo)
  try {
    await mkdir(dirname(toAbs), { recursive: true })
    if (typeof moveFn === 'function') await moveFn(fromAbs, toAbs, item)
    else await rename(fromAbs, toAbs)
    Object.assign(item, { to: desiredTo, status: 'moved', error: null, movedAt: nowIso() })
    return { path: item.path, from: item.from, to: desiredTo, ok: true, error: null }
  } catch (err) {
    const code = err?.code === 'EXDEV' ? 'cross_volume' : (err?.code || 'move_failed')
    return failItem(code, desiredTo, err instanceof Error ? err.message : String(err))
  }
}

async function applyPlan(ctx, id, { only, onlyFailed = false, signal, moveFn } = {}) {
  const planObj = loadPlan(ctx, id)
  const onlySet = Array.isArray(only) ? new Set(only.map((p) => normalizeRelativePath(p))) : null
  const reserved = new Set(), results = []
  let aborted = false
  for (const item of planObj.items) {
    if (item.status === 'moved' || item.status === 'skipped') continue
    if (onlyFailed && item.status !== 'failed') continue
    if (onlySet !== null && !onlySet.has(normalizeRelativePath(item.path)) && !onlySet.has(normalizeRelativePath(item.from))) continue
    const res = await applySingleItem(planObj, item, { signal, moveFn, reserved })
    if (res.error === 'cancelled') aborted = true
    results.push(res)
  }
  planObj.dryRun = false
  const summary = summarizePlan(planObj.items)
  planObj.status = aborted
    ? (summary.moved > 0 ? 'partial' : 'cancelled')
    : (summary.failed > 0 ? 'partial' : (summary.planned === 0 ? 'completed' : 'partial'))
  savePlan(ctx, planObj)
  return { ok: summary.failed === 0 && !aborted, planId: planObj.id, status: planObj.status, results, summary, plan: planObj }
}

export function createClassifierService({ dataDir, extractText = null, modelClient = null, isStrictIsolated = false } = {}) {
  const ctx = {
    jobsDir: dataDir ? join(dataDir, 'jobs', 'material-classify') : null,
    extractText, modelClient, isStrictIsolated, cache: new Map(), inMemoryPlans: new Map(),
  }
  return {
    plan: (root, opts) => buildPlan(ctx, root, opts),
    getPlan: (id) => loadPlan(ctx, id),
    listPlans: () => listPlans(ctx),
    updatePlanItem: (id, patch) => updatePlanItem(ctx, id, patch),
    applyPlan: (id, opts) => applyPlan(ctx, id, opts),
    clearCache: () => ctx.cache.clear(),
    categories: () => [...DEFAULT_CLASSIFICATION_CATEGORIES],
  }
}
