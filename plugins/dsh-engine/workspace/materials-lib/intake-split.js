import { readdirSync } from 'node:fs'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { MAX_SPLIT_DEPTH } from '../lib/shared.js'

export { MAX_SPLIT_DEPTH }
export const STAGE_HINTS = ['诉讼文书', '法院文书', '最终结果', '盖章扫描', '执行', '证据', '身份']
export const SHARED_HINTS = ['共用', '共享', '共同', '通用']
export const MISC_HINTS = ['后续', '待整理', '归档备份', '其他', '其它']
export const EXCLUDE_HINTS = [
  '非案件', '证件', '证照', '宣传', '模板', '范本', '素材', '照片', '相册',
  '行政资料', '律所方案', '律所管理', '规章制度',
]
export const IGNORED_DIRS = new Set(['.git', 'node_modules', '__MACOSX', '.idea', '.vscode'])
export const DOC_EXTS = new Set([
  'pdf', 'doc', 'docx', 'txt', 'rtf', 'odt', 'md', 'png', 'jpg', 'jpeg', 'webp',
  'tiff', 'bmp', 'gif', 'jp2', 'xls', 'xlsx', 'csv',
])
export const FILE_LIST_CAP = 100

export function inboxError(code, message, status = 400, extra = undefined) {
  const err = new Error(message)
  err.code = code
  err.status = status
  if (extra !== undefined) err.extra = extra
  return err
}

export function sleep(ms, signal) {
  if (!ms || ms <= 0) return Promise.resolve()
  return new Promise((resolvePromise, rejectPromise) => {
    if (signal?.aborted) return rejectPromise(inboxError('inbox_cancelled', '扫描已取消', 499))
    const cleanup = () => signal?.removeEventListener?.('abort', onAbort)
    const onAbort = () => { clearTimeout(timer); cleanup(); rejectPromise(inboxError('inbox_cancelled', '扫描已取消', 499)) }
    const timer = setTimeout(() => { cleanup(); resolvePromise() }, ms)
    signal?.addEventListener?.('abort', onAbort, { once: true })
  })
}

export const pathNormKey = (p) => {
  const r = resolve(String(p || ''))
  return process.platform === 'win32' ? r.toLowerCase() : r
}

export function isInsideDir(target, root) {
  const rel = relative(resolve(root), resolve(target))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export function stripNumPrefix(name) {
  const raw = String(name ?? '')
  const trimmed = raw.replace(/^[0-9_\- .、]+/, '')
  return trimmed === '' ? raw : trimmed
}

export const isStageDir = (name) => STAGE_HINTS.some((h) => stripNumPrefix(name).startsWith(h))
export const isSharedDir = (name) => SHARED_HINTS.some((h) => stripNumPrefix(name).includes(h))
export const isMiscDir = (name) => MISC_HINTS.some((h) => stripNumPrefix(name).includes(h))
export const isExcludeDir = (name) => EXCLUDE_HINTS.some((h) => stripNumPrefix(name).includes(h))

function readDirSafe(dir, errors) {
  try { return readdirSync(dir, { withFileTypes: true }) }
  catch (err) {
    errors?.push({ path: dir, code: err?.code || 'EACCES', reason: `无权读取或不可访问: ${err?.message || String(err)}` })
    return null
  }
}

function listSubdirs(dir, errors) {
  const entries = readDirSafe(dir, errors)
  if (!entries) return []
  return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.') && !IGNORED_DIRS.has(e.name))
    .map((e) => join(dir, e.name)).sort()
}

function scanDocStats(dir, base, depth, state) {
  if (depth > MAX_SPLIT_DEPTH) { state.depthExceeded = true; return }
  const entries = readDirSafe(dir, state.errors)
  if (!entries) return
  for (const e of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.')) continue
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      if (!IGNORED_DIRS.has(e.name)) scanDocStats(full, base, depth + 1, state)
    } else if (DOC_EXTS.has(extname(full).slice(1).toLowerCase())) {
      state.docCount += 1
      const rel = relative(base, full).split(sep).join('/')
      state.allFiles.push(rel)
      if (state.previewFiles.length < FILE_LIST_CAP) state.previewFiles.push(rel)
    }
  }
}

const statsOf = (dir, errors, sharedState) => {
  const st = { docCount: 0, allFiles: [], previewFiles: [], depthExceeded: false, errors }
  scanDocStats(dir, dir, 0, st)
  if (st.depthExceeded && sharedState) sharedState.depthExceeded = true
  return st
}

const hasStageSubdirs = (dir, errors) => listSubdirs(dir, errors).some((s) => isStageDir(basename(s)))

function makeCandidate(dir, errors, sharedState) {
  const raw = basename(dir), st = statsOf(dir, errors, sharedState)
  return {
    dir, suggestedName: stripNumPrefix(raw), docCount: st.docCount,
    hasStageSubdirs: hasStageSubdirs(dir, errors), defaultSelected: !isExcludeDir(raw),
    files: st.previewFiles, allFilesCount: st.allFiles.length,
    previewTruncated: st.docCount > st.previewFiles.length, depthExceeded: st.depthExceeded,
  }
}

export function collectCases(dir, depth = 0, errors = [], sharedState = { depthExceeded: false }) {
  if (depth > MAX_SPLIT_DEPTH) {
    sharedState.depthExceeded = true
    const cand = makeCandidate(dir, errors, sharedState)
    return cand.docCount > 0 ? [cand] : []
  }
  const children = listSubdirs(dir, errors)
    .filter((s) => { const n = basename(s); return !isStageDir(n) && !isSharedDir(n) && !isMiscDir(n) })
    .filter((s) => statsOf(s, errors, sharedState).docCount > 0)
  if (children.filter((c) => hasStageSubdirs(c, errors)).length >= 2) {
    return children.flatMap((c) => collectCases(c, depth + 1, errors, sharedState))
  }
  const cand = makeCandidate(dir, errors, sharedState)
  return cand.docCount > 0 ? [cand] : []
}

function singleCasePlan(root, errors, sharedState, rootAlreadyImported) {
  const cand = makeCandidate(root, errors, sharedState)
  cand.suggestedName = stripNumPrefix(basename(root)) || '未命名案件'
  cand.defaultSelected = true
  return {
    root, cases: [cand], sharedDirs: [],
    ignored: errors.map((e) => ({ path: e.path, reason: e.reason, files: [], errorCode: e.code })),
    multi: false, rootAlreadyImported, depthExceeded: sharedState.depthExceeded, previewTruncated: cand.previewTruncated,
    warnings: [
      ...(sharedState.depthExceeded ? [`目录深度超过上限 ${MAX_SPLIT_DEPTH}，深层内容已提示`] : []),
      ...(cand.previewTruncated ? [`预览清单已截断为前 ${FILE_LIST_CAP} 个文件，确认导入时仍完整排队`] : []),
      ...(errors.length ? [`有 ${errors.length} 个目录无权读取或不可访问（未按空目录处理）`] : []),
    ],
    errors,
  }
}

function classifyTopSubdirs(rootPath, errors, sharedState) {
  const sharedDirs = [], ignored = [], candidateChildren = []
  for (const s of listSubdirs(rootPath, errors)) {
    const n = basename(s)
    if (isSharedDir(n)) sharedDirs.push(s)
    else if (isMiscDir(n)) {
      const st = statsOf(s, errors, sharedState)
      ignored.push({ path: s, reason: '杂项/补充目录', files: st.previewFiles, docCount: st.docCount, recoverable: st.docCount > 0 })
    } else if (!isStageDir(n)) {
      const st = statsOf(s, errors, sharedState)
      if (st.docCount > 0) candidateChildren.push(s)
      else if (!errors.some((e) => isInsideDir(e.path, s))) ignored.push({ path: s, reason: '空目录(无文档)', files: [], docCount: 0, recoverable: false })
    }
  }
  for (const e of errors) ignored.push({ path: e.path, reason: e.reason, files: [], docCount: 0, errorCode: e.code, recoverable: false })
  return { sharedDirs, ignored, candidateChildren }
}

export function planFolderSplit(root, { existingCaseRoots = [] } = {}) {
  const rootPath = resolve(String(root || '')), errors = [], sharedState = { depthExceeded: false }
  const existingKeys = new Set(existingCaseRoots.map(pathNormKey))
  const rootAlreadyImported = existingKeys.has(pathNormKey(rootPath))
  if (!readDirSafe(rootPath, errors)) {
    return {
      root: rootPath, cases: [], sharedDirs: [],
      ignored: errors.map((e) => ({ path: e.path, reason: e.reason, files: [], errorCode: e.code })),
      multi: false, rootAlreadyImported, depthExceeded: false, previewTruncated: false,
      warnings: [`根目录无权读取或不存在: ${rootPath}`], errors,
    }
  }
  const { sharedDirs, ignored, candidateChildren } = classifyTopSubdirs(rootPath, errors, sharedState)
  if (candidateChildren.length < 2) return singleCasePlan(rootPath, errors, sharedState, rootAlreadyImported)
  const cases = candidateChildren.flatMap((c) => collectCases(c, 1, errors, sharedState))
  if (cases.filter((c) => c.hasStageSubdirs || c.docCount >= 2).length < 2) return singleCasePlan(rootPath, errors, sharedState, rootAlreadyImported)
  const previewTruncated = cases.some((c) => c.previewTruncated)
  const warnings = [
    ...(sharedState.depthExceeded ? [`目录深度超过上限 ${MAX_SPLIT_DEPTH}，已明确提示`] : []),
    ...(previewTruncated ? [`存在超过 ${FILE_LIST_CAP} 个文件的目录，预览已截断但确认后仍完整排队`] : []),
    ...(rootAlreadyImported ? ['该根目录此前已作为整体案件导入过，保留原案件 ID，请用户选择重归属'] : []),
    ...(errors.length ? [`有 ${errors.length} 个目录无权读取（未计为空目录）`] : []),
  ]
  return {
    root: rootPath, cases: cases.map((c) => ({ ...c, alreadyImported: existingKeys.has(pathNormKey(c.dir)) })),
    sharedDirs, ignored, multi: true, rootAlreadyImported, depthExceeded: sharedState.depthExceeded, previewTruncated, warnings, errors,
  }
}

export function renderDocumentName(template, ctx = {}) {
  const orig = String(ctx.origName || '未命名'), ext = extname(orig), stem = orig.slice(0, orig.length - ext.length)
  const raw = String(template || '').trim()
  if (!raw) return { name: orig, missingFields: [] }
  const dict = {
    caseId: ctx.caseId ?? '', origName: orig, stem, ext, date: ctx.date ?? '',
    party: ctx.party ?? '', direction: ctx.direction ?? '',
    keywords: Array.isArray(ctx.keywords) ? ctx.keywords.join('_') : (ctx.keywords ?? ''),
  }
  const missingFields = []
  const name = raw.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, key) => {
    const val = dict[key]
    if (val === undefined || val === null || String(val).trim() === '') { missingFields.push(key); return `{${key}}` }
    return String(val).trim()
  })
  return { name, missingFields }
}
