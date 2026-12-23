/**
 * Juscite workspace — 收件箱与批量入卷服务（P12-W13）。
 *
 * 来源登记（综合优化，无重复实现）：
 * - 多案文件夹拆分纯函数（stripNumPrefix / collectCases / planFolderSplit）：
 *   移植自 TabularRef `src-tauri/src/ingest/case_split.rs`（PolyForm-Noncommercial-1.0.0，
 *   许可全文见同目录 LICENSE-workspace-ref.txt，不得标为 MIT 或其他宽许可）。
 * - 观察目录稳定判据（observe→metadata→preview→assign）与批量入卷三段序
 *   （pre/save/post）：语义参考 billing-ref-org（AGPL-3.0，仅参考设计不复制源码）。
 * - 邮件四源 IMAP/MIME/UIDVALIDITY：经同目录 `upstream/workspace-oa-ref/imap.py`（MIT）驱动。
 * - 入函/出函（inbound/outbound/counter-letter/handoff）：本机扩展（U0168）。
 *
 * 零裸依赖导入：可被 workspace/index.js 挂载，也可被 probes/absorb-P12.suite.mjs 直接导入。
 */
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  statSync,
} from 'node:fs'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// ───────────────────────── case_split.rs 词表与纯函数 ─────────────────────────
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
export const MAX_SPLIT_DEPTH = 4
export const FILE_LIST_CAP = 100

const SKIP_WATCH_SUFFIXES = ['.tmp', '.lock', '.part', '.crdownload']
const COURT_DOC_HINT = /判决书|裁定书|传票|举证通知书|开庭通知/

function inboxError(code, message, status = 400, extra = undefined) {
  const err = new Error(message)
  err.code = code
  err.status = status
  if (extra !== undefined) err.extra = extra
  return err
}

function sha256Hex(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex')
}

function sleep(ms, signal) {
  if (!ms || ms <= 0) return Promise.resolve()
  return new Promise((resolvePromise, rejectPromise) => {
    if (signal?.aborted) return rejectPromise(inboxError('inbox_cancelled', '扫描已取消', 499))
    const timer = setTimeout(() => {
      cleanup()
      resolvePromise()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      cleanup()
      rejectPromise(inboxError('inbox_cancelled', '扫描已取消', 499))
    }
    const cleanup = () => signal?.removeEventListener?.('abort', onAbort)
    signal?.addEventListener?.('abort', onAbort, { once: true })
  })
}

const pathNormKey = (p) => {
  const r = resolve(String(p || ''))
  return process.platform === 'win32' ? r.toLowerCase() : r
}

function isInsideDir(target, root) {
  const t = resolve(target)
  const r = resolve(root)
  const rel = relative(r, t)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** 剥掉目录名开头的 NN_ / NN- / NN. / NN / NN、 序号前缀（case_split.rs:strip_num_prefix）。 */
export function stripNumPrefix(name) {
  const raw = String(name ?? '')
  const trimmed = raw.replace(/^[0-9_\- .、]+/, '')
  return trimmed === '' ? raw : trimmed
}

export function isStageDir(name) {
  const n = stripNumPrefix(name)
  return STAGE_HINTS.some((h) => n.startsWith(h))
}
export function isSharedDir(name) {
  const n = stripNumPrefix(name)
  return SHARED_HINTS.some((h) => n.includes(h))
}
export function isMiscDir(name) {
  const n = stripNumPrefix(name)
  return MISC_HINTS.some((h) => n.includes(h))
}
export function isExcludeDir(name) {
  const n = stripNumPrefix(name)
  return EXCLUDE_HINTS.some((h) => n.includes(h))
}

function isDocFile(filePath) {
  const ext = extname(filePath).slice(1).toLowerCase()
  return DOC_EXTS.has(ext)
}

function readDirSafe(dir, errors) {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch (err) {
    errors?.push({ path: dir, code: err?.code || 'EACCES', reason: `无权读取或不可访问: ${err?.message || String(err)}` })
    return null
  }
}

function listSubdirs(dir, errors) {
  const entries = readDirSafe(dir, errors)
  if (!entries) return []
  const out = []
  for (const e of entries) {
    if (!e.isDirectory()) continue
    if (e.name.startsWith('.') || IGNORED_DIRS.has(e.name)) continue
    out.push(join(dir, e.name))
  }
  out.sort()
  return out
}

function scanDocStats(dir, base, depth, state) {
  if (depth > MAX_SPLIT_DEPTH) {
    state.depthExceeded = true
    return
  }
  const entries = readDirSafe(dir, state.errors)
  if (!entries) return
  const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name))
  for (const e of sorted) {
    if (e.name.startsWith('.')) continue
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      if (IGNORED_DIRS.has(e.name)) continue
      scanDocStats(full, base, depth + 1, state)
    } else if (isDocFile(full)) {
      state.docCount += 1
      const rel = relative(base, full).split(sep).join('/')
      state.allFiles.push(rel)
      if (state.previewFiles.length < FILE_LIST_CAP) {
        state.previewFiles.push(rel)
      }
    }
  }
}

function hasStageSubdirs(dir, errors) {
  return listSubdirs(dir, errors).some((s) => isStageDir(basename(s)))
}

function makeCandidate(dir, errors, sharedState) {
  const raw = basename(dir)
  const state = { docCount: 0, allFiles: [], previewFiles: [], depthExceeded: false, errors }
  scanDocStats(dir, dir, 0, state)
  if (state.depthExceeded && sharedState) sharedState.depthExceeded = true
  return {
    dir,
    suggestedName: stripNumPrefix(raw),
    docCount: state.docCount,
    hasStageSubdirs: hasStageSubdirs(dir, errors),
    defaultSelected: !isExcludeDir(raw),
    files: state.previewFiles,
    allFilesCount: state.allFiles.length,
    previewTruncated: state.docCount > state.previewFiles.length,
    depthExceeded: state.depthExceeded,
  }
}

/** 递归收集子案件（case_split.rs:collect_cases 忠实移植：修「五分类误拆五案」过拆）。 */
export function collectCases(dir, depth = 0, errors = [], sharedState = { depthExceeded: false }) {
  if (depth > MAX_SPLIT_DEPTH) {
    sharedState.depthExceeded = true
    const cand = makeCandidate(dir, errors, sharedState)
    return cand.docCount > 0 ? [cand] : []
  }
  const candidateChildren = listSubdirs(dir, errors)
    .filter((s) => {
      const n = basename(s)
      return !isStageDir(n) && !isSharedDir(n) && !isMiscDir(n)
    })
    .filter((s) => {
      const st = { docCount: 0, allFiles: [], previewFiles: [], depthExceeded: false, errors }
      scanDocStats(s, s, 0, st)
      if (st.depthExceeded) sharedState.depthExceeded = true
      return st.docCount > 0
    })

  const caseLike = candidateChildren.filter((c) => hasStageSubdirs(c, errors)).length
  if (caseLike >= 2) {
    return candidateChildren.flatMap((c) => collectCases(c, depth + 1, errors, sharedState))
  }
  const cand = makeCandidate(dir, errors, sharedState)
  return cand.docCount > 0 ? [cand] : []
}

function singleCasePlan(root, errors, sharedState, rootAlreadyImported) {
  const name = stripNumPrefix(basename(root)) || '未命名案件'
  const cand = makeCandidate(root, errors, sharedState)
  cand.suggestedName = name
  cand.defaultSelected = true
  return {
    root,
    cases: [cand],
    sharedDirs: [],
    ignored: errors.map((e) => ({ path: e.path, reason: e.reason, files: [], errorCode: e.code })),
    multi: false,
    rootAlreadyImported,
    depthExceeded: sharedState.depthExceeded,
    previewTruncated: cand.previewTruncated,
    warnings: [
      ...(sharedState.depthExceeded ? [`目录深度超过上限 ${MAX_SPLIT_DEPTH}，深层内容已提示`] : []),
      ...(cand.previewTruncated ? [`预览清单已截断为前 ${FILE_LIST_CAP} 个文件，确认导入时仍完整排队`] : []),
      ...(errors.length ? [`有 ${errors.length} 个目录无权读取或不可访问（未按空目录处理）`] : []),
    ],
    errors,
  }
}

/** 检测多案文件夹拆分预案（只读，不删任何原件或已有案件）。 */
export function planFolderSplit(root, { existingCaseRoots = [] } = {}) {
  const rootPath = resolve(String(root || ''))
  const errors = []
  const sharedState = { depthExceeded: false }
  const existingKeys = new Set(existingCaseRoots.map(pathNormKey))
  const rootAlreadyImported = existingKeys.has(pathNormKey(rootPath))

  const rootEntries = readDirSafe(rootPath, errors)
  if (!rootEntries) {
    return {
      root: rootPath,
      cases: [],
      sharedDirs: [],
      ignored: errors.map((e) => ({ path: e.path, reason: e.reason, files: [], errorCode: e.code })),
      multi: false,
      rootAlreadyImported,
      depthExceeded: false,
      previewTruncated: false,
      warnings: [`根目录无权读取或不存在: ${rootPath}`],
      errors,
    }
  }

  const subdirs = listSubdirs(rootPath, errors)
  const sharedDirs = []
  const ignored = []
  const candidateChildren = []
  for (const s of subdirs) {
    const n = basename(s)
    if (isSharedDir(n)) {
      sharedDirs.push(s)
    } else if (isMiscDir(n)) {
      const st = { docCount: 0, allFiles: [], previewFiles: [], depthExceeded: false, errors }
      scanDocStats(s, s, 0, st)
      if (st.depthExceeded) sharedState.depthExceeded = true
      ignored.push({ path: s, reason: '杂项/补充目录', files: st.previewFiles, docCount: st.docCount, recoverable: st.docCount > 0 })
    } else if (isStageDir(n)) {
      // 顶层就是阶段目录 → root 本身是单个案件
    } else {
      const st = { docCount: 0, allFiles: [], previewFiles: [], depthExceeded: false, errors }
      scanDocStats(s, s, 0, st)
      if (st.depthExceeded) sharedState.depthExceeded = true
      if (st.docCount > 0) {
        candidateChildren.push(s)
      } else {
        const hadReadError = errors.some((e) => isInsideDir(e.path, s))
        if (!hadReadError) {
          ignored.push({ path: s, reason: '空目录(无文档)', files: [], docCount: 0, recoverable: false })
        }
      }
    }
  }

  for (const e of errors) {
    ignored.push({ path: e.path, reason: e.reason, files: [], docCount: 0, errorCode: e.code, recoverable: false })
  }

  if (candidateChildren.length < 2) {
    return singleCasePlan(rootPath, errors, sharedState, rootAlreadyImported)
  }

  const cases = candidateChildren.flatMap((c) => collectCases(c, 1, errors, sharedState))
  const strong = cases.filter((c) => c.hasStageSubdirs || c.docCount >= 2).length
  if (strong < 2) {
    return singleCasePlan(rootPath, errors, sharedState, rootAlreadyImported)
  }

  const previewTruncated = cases.some((c) => c.previewTruncated)
  const warnings = []
  if (sharedState.depthExceeded) warnings.push(`目录深度超过上限 ${MAX_SPLIT_DEPTH}，已明确提示`)
  if (previewTruncated) warnings.push(`存在超过 ${FILE_LIST_CAP} 个文件的目录，预览已截断但确认后仍完整排队`)
  if (rootAlreadyImported) warnings.push('该根目录此前已作为整体案件导入过，保留原案件 ID，请用户选择重归属')
  if (errors.length) warnings.push(`有 ${errors.length} 个目录无权读取（未计为空目录）`)

  return {
    root: rootPath,
    cases: cases.map((c) => ({ ...c, alreadyImported: existingKeys.has(pathNormKey(c.dir)) })),
    sharedDirs,
    ignored,
    multi: true,
    rootAlreadyImported,
    depthExceeded: sharedState.depthExceeded,
    previewTruncated,
    warnings,
    errors,
  }
}

/** 渲染命名模板（支持 {caseId}、{origName}、{stem}、{ext}、{date}、{party}、{direction}、{keywords}）。 */
export function renderDocumentName(template, ctx = {}) {
  const orig = String(ctx.origName || '未命名')
  const ext = extname(orig)
  const stem = orig.slice(0, orig.length - ext.length)
  const raw = String(template || '').trim()
  if (!raw) return { name: orig, missingFields: [] }
  const dict = {
    caseId: ctx.caseId ?? '',
    origName: orig,
    stem,
    ext,
    date: ctx.date ?? '',
    party: ctx.party ?? '',
    direction: ctx.direction ?? '',
    keywords: Array.isArray(ctx.keywords) ? ctx.keywords.join('_') : (ctx.keywords ?? ''),
  }
  const missingFields = []
  const rendered = raw.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, key) => {
    const val = dict[key]
    if (val === undefined || val === null || String(val).trim() === '') {
      missingFields.push(key)
      return `{${key}}`
    }
    return String(val).trim()
  })
  return { name: rendered, missingFields }
}

function ensureInboxSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS intake_source (
      sourceId TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      externalId TEXT NOT NULL DEFAULT '',
      uidvalidity TEXT NOT NULL DEFAULT '',
      fidRefs TEXT NOT NULL DEFAULT '[]',
      json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS intake_item (
      itemID TEXT PRIMARY KEY,
      sourceKind TEXT NOT NULL,
      accountId TEXT NOT NULL DEFAULT '',
      uid INTEGER,
      uidvalidity TEXT NOT NULL DEFAULT '',
      dirRelPath TEXT NOT NULL DEFAULT '',
      sourcePath TEXT NOT NULL DEFAULT '',
      size INTEGER NOT NULL DEFAULT 0,
      mtime INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      origName TEXT NOT NULL DEFAULT '',
      receivedAt INTEGER NOT NULL,
      docText TEXT NOT NULL DEFAULT '',
      bodyFull TEXT NOT NULL DEFAULT '',
      bodyHtml TEXT NOT NULL DEFAULT '',
      attachmentsJson TEXT NOT NULL DEFAULT '[]',
      documentId TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 0,
      batchId TEXT NOT NULL DEFAULT '',
      caseId TEXT NOT NULL DEFAULT '',
      folder TEXT NOT NULL DEFAULT '',
      template TEXT NOT NULL DEFAULT '',
      metadataJson TEXT NOT NULL DEFAULT '{}',
      parentItemID TEXT NOT NULL DEFAULT '',
      reviewHint TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      updatedAt INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_intake_item_status ON intake_item(status, receivedAt DESC);
    CREATE TABLE IF NOT EXISTS intake_imap_cursors (
      accountId TEXT PRIMARY KEY,
      uidvalidity TEXT NOT NULL DEFAULT '',
      lastUid INTEGER NOT NULL DEFAULT 0,
      updatedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS intake_batches (
      batchId TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      total INTEGER NOT NULL,
      done INTEGER NOT NULL,
      succeeded INTEGER NOT NULL,
      partial INTEGER NOT NULL,
      failed INTEGER NOT NULL,
      pending INTEGER NOT NULL,
      cancelled INTEGER NOT NULL DEFAULT 0,
      itemsJson TEXT NOT NULL,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS intake_message_packages (
      packageId TEXT PRIMARY KEY,
      messageKey TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      attachmentsJson TEXT NOT NULL DEFAULT '[]',
      missingAttachmentsJson TEXT NOT NULL DEFAULT '[]',
      documentIdsJson TEXT NOT NULL DEFAULT '[]',
      revision INTEGER NOT NULL DEFAULT 1,
      error TEXT NOT NULL DEFAULT '',
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS intake_letters (
      letterId TEXT PRIMARY KEY,
      direction TEXT NOT NULL,
      caseId TEXT NOT NULL DEFAULT '',
      parentLetterId TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      supersedesId TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      sourceFilePtr TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      checklistJson TEXT NOT NULL DEFAULT '[]',
      relatedLetterIdsJson TEXT NOT NULL DEFAULT '[]',
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS intake_split_imports (
      rootKey TEXT PRIMARY KEY,
      rootPath TEXT NOT NULL,
      casesJson TEXT NOT NULL DEFAULT '[]',
      sharedRefsJson TEXT NOT NULL DEFAULT '[]',
      importedAt INTEGER NOT NULL
    );
  `)
}

/**
 * 创建统一收件箱与批量入卷服务。
 */
export function createInboxService({
  db: injectedDb,
  dataDir,
  materialJobs = null,
  docs = null,
  cases = null,
  readonlyDirs = [],
  stableWaitMs = 500,
  courtProviders = [],
  now = () => Date.now(),
} = {}) {
  let ownDb = false
  let db = injectedDb
  if (!db) {
    if (!dataDir) throw inboxError('inbox_storage_missing', '收件箱缺少 db 或 dataDir', 500)
    const dir = join(dataDir, 'workspace-data')
    mkdirSync(dir, { recursive: true })
    db = new DatabaseSync(join(dir, 'intake-inbox.db'))
    db.exec('PRAGMA journal_mode = WAL')
    ownDb = true
  }
  ensureInboxSchema(db)

  const allowedDirs = (Array.isArray(readonlyDirs) ? readonlyDirs : []).map((d) => resolve(d))
  const inFlightPackages = new Map()

  const assertAllowedDir = (dir) => {
    const abs = resolve(String(dir || ''))
    if (!existsSync(abs) || !statSync(abs).isDirectory()) {
      throw inboxError('inbox_dir_invalid', `观察目录不存在或不是目录: ${abs}`, 400)
    }
    if (allowedDirs.length > 0 && !allowedDirs.some((base) => isInsideDir(abs, base))) {
      throw inboxError('inbox_dir_forbidden', `观察目录不在允许白名单内: ${abs}`, 403)
    }
    return abs
  }

  const computeReviewHint = (origName) => (
    COURT_DOC_HINT.test(String(origName || ''))
      ? '收到法院文书候选：仅作待核提示，未核送达日前不自动创建法定期限'
      : ''
  )

  const rowToItem = (r) => {
    if (!r) return null
    return {
      itemID: r.itemID,
      sourceKind: r.sourceKind,
      accountId: r.accountId,
      uid: r.uid,
      uidvalidity: r.uidvalidity,
      dirRelPath: r.dirRelPath,
      sourcePath: r.sourcePath,
      size: Number(r.size),
      mtime: Number(r.mtime),
      status: r.status,
      origName: r.origName,
      receivedAt: Number(r.receivedAt),
      docText: r.docText,
      bodyFull: r.bodyFull,
      bodyHtml: r.bodyHtml,
      attachments: JSON.parse(r.attachmentsJson || '[]'),
      documentId: r.documentId,
      revision: Number(r.revision || 0),
      batchId: r.batchId,
      caseId: r.caseId,
      folder: r.folder,
      template: r.template,
      metadata: JSON.parse(r.metadataJson || '{}'),
      parentItemID: r.parentItemID,
      reviewHint: r.reviewHint,
      error: r.error,
      updatedAt: Number(r.updatedAt || 0),
    }
  }

  function upsertSource({ sourceId, kind, externalId = '', uidvalidity = '', fidRefs = [], meta = {} }) {
    db.prepare(`
      INSERT INTO intake_source (sourceId, kind, externalId, uidvalidity, fidRefs, json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(sourceId) DO UPDATE SET
        uidvalidity = excluded.uidvalidity,
        fidRefs = excluded.fidRefs,
        json = excluded.json
    `).run(sourceId, kind, externalId, uidvalidity, JSON.stringify(fidRefs), JSON.stringify(meta))
  }

  function listItems({ cursor = '', limit = 50, status = '', sourceKind = '' } = {}) {
    const cap = Math.min(Math.max(Number(limit) || 50, 1), 200)
    const offset = cursor ? Math.max(Number(cursor) || 0, 0) : 0
    const clauses = []
    const params = []
    if (status) { clauses.push('status = ?'); params.push(status) }
    if (sourceKind) { clauses.push('sourceKind = ?'); params.push(sourceKind) }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = db.prepare(`SELECT * FROM intake_item ${where} ORDER BY receivedAt DESC, itemID LIMIT ? OFFSET ?`).all(...params, cap, offset)
    const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM intake_item ${where}`).get(...params).n)
    return {
      items: rows.map(rowToItem),
      total,
      nextCursor: offset + rows.length < total ? String(offset + rows.length) : null,
      sources: db.prepare('SELECT * FROM intake_source').all().map((s) => ({
        sourceId: s.sourceId,
        kind: s.kind,
        externalId: s.externalId,
        uidvalidity: s.uidvalidity,
        fidRefs: JSON.parse(s.fidRefs || '[]'),
        meta: JSON.parse(s.json || '{}'),
      })),
    }
  }

  function getItem(itemID) {
    return rowToItem(db.prepare('SELECT * FROM intake_item WHERE itemID = ?').get(String(itemID || '')))
  }

  /**
   * 扫描观察目录一次：两次 stat 间隔 waitMs（默认 500ms），size 与 mtime 均一致才入预览；
   * 跳过 .tmp/.lock/.part 与隐藏文件；删除项标 missing 不删行。
   */
  async function scanOnce(dir, { signal, waitMs = stableWaitMs } = {}) {
    const root = assertAllowedDir(dir)
    const startedAt = now()
    const scanId = `scan_${randomUUID().slice(0, 12)}`
    const seenRel = new Set()
    const added = []
    const unstable = []
    const skipped = []

    const walk = (cur) => {
      let entries = []
      try { entries = readdirSync(cur, { withFileTypes: true }) } catch { return }
      for (const e of entries) {
        if (e.name.startsWith('.')) { skipped.push(e.name); continue }
        const full = join(cur, e.name)
        if (e.isDirectory()) {
          if (!IGNORED_DIRS.has(e.name)) walk(full)
          continue
        }
        if (!e.isFile()) continue
        const lower = e.name.toLowerCase()
        if (SKIP_WATCH_SUFFIXES.some((sfx) => lower.endsWith(sfx))) {
          skipped.push(relative(root, full).split(sep).join('/'))
          continue
        }
        seenRel.add(relative(root, full).split(sep).join('/'))
      }
    }

    walk(root)
    const firstStats = new Map()
    for (const rel of seenRel) {
      if (signal?.aborted) throw inboxError('inbox_cancelled', '扫描已取消', 499)
      try {
        const st = lstatSync(join(root, rel))
        if (st.isFile() && !st.isSymbolicLink()) firstStats.set(rel, { size: st.size, mtime: Math.floor(st.mtimeMs) })
      } catch { /* vanished */ }
    }

    await sleep(waitMs, signal)

    for (const [rel, first] of firstStats.entries()) {
      if (signal?.aborted) {
        materialJobs?.recordExternalJob?.({ id: scanId, kind: 'inbox-scan', status: 'cancelled', progress: { done: added.length, total: firstStats.size } })
        throw inboxError('inbox_cancelled', '扫描已取消', 499)
      }
      const full = join(root, rel)
      let second
      try {
        const st = lstatSync(full)
        if (!st.isFile() || st.isSymbolicLink()) continue
        second = { size: st.size, mtime: Math.floor(st.mtimeMs) }
      } catch {
        continue
      }
      if (second.size !== first.size || second.mtime !== first.mtime) {
        unstable.push(rel)
        continue
      }

      // 稳定项：若已有同 sourceKind+dirRelPath 行则沿用原 itemID（保证每项唯一稳定 ID，重启不重复指派）。
      const existing = db.prepare("SELECT * FROM intake_item WHERE sourceKind = 'watch_dir' AND dirRelPath = ?").get(rel)
      const ts = now()
      if (existing) {
        if (existing.status === 'missing') {
          db.prepare("UPDATE intake_item SET status = 'pending', size = ?, mtime = ?, updatedAt = ? WHERE itemID = ?")
            .run(second.size, second.mtime, ts, existing.itemID)
        } else {
          db.prepare('UPDATE intake_item SET size = ?, mtime = ?, updatedAt = ? WHERE itemID = ?')
            .run(second.size, second.mtime, ts, existing.itemID)
        }
      } else {
        const itemID = `inb_${sha256Hex(`watch_dir|${rel}|${second.mtime}`).slice(0, 20)}`
        const origName = basename(rel)
        db.prepare(`
          INSERT INTO intake_item
            (itemID, sourceKind, dirRelPath, sourcePath, size, mtime, status, origName, receivedAt, reviewHint, updatedAt)
          VALUES (?, 'watch_dir', ?, ?, ?, ?, 'pending', ?, ?, ?, ?)
        `).run(itemID, rel, full, second.size, second.mtime, origName, ts, computeReviewHint(origName), ts)
        added.push(itemID)
      }
    }

    // 消失文件标 missing（不删历史行）。
    const missing = []
    for (const row of db.prepare("SELECT itemID, dirRelPath, sourcePath, status FROM intake_item WHERE sourceKind = 'watch_dir'").all()) {
      if (row.sourcePath && isInsideDir(row.sourcePath, root) && !seenRel.has(row.dirRelPath) && row.status !== 'missing') {
        db.prepare("UPDATE intake_item SET status = 'missing', updatedAt = ? WHERE itemID = ?").run(now(), row.itemID)
        missing.push(row.itemID)
      }
    }

    upsertSource({
      sourceId: `watch:${pathNormKey(root)}`,
      kind: 'watch_dir',
      externalId: root,
      meta: { dir: root, lastScanAt: startedAt, addedCount: added.length, unstableCount: unstable.length, missingCount: missing.length },
    })

    materialJobs?.recordExternalJob?.({
      id: scanId,
      kind: 'inbox-scan',
      status: 'completed',
      progress: { done: added.length, total: firstStats.size },
      result: { added, unstable, missing, skipped },
    })

    return { scanId, dir: root, added, unstable, missing, skipped }
  }

  /**
   * 同步一个 IMAP 账号的消息批次（以 accountId+uidvalidity+uid 隔离，绝不跨账号串件；
   * UIDVALIDITY 更换时重置游标并重拉，不漏后续邮件；全文与 2000 字摘要分存）。
   */
  function syncImapMessages({ accountId, uidvalidity, messages = [] }) {
    const acct = String(accountId || '').trim()
    if (!acct) throw inboxError('imap_account_missing', '缺少 IMAP accountId', 400)
    const nextUv = String(uidvalidity || '1')
    const cur = db.prepare('SELECT * FROM intake_imap_cursors WHERE accountId = ?').get(acct)
    const uidvalidityReset = Boolean(cur && cur.uidvalidity && cur.uidvalidity !== nextUv)
    let maxUid = uidvalidityReset ? 0 : Number(cur?.lastUid || 0)
    const ingested = []
    const ts = now()

    for (const msg of messages) {
      const uid = Number(msg.uid || 0)
      if (!uidvalidityReset && cur && uid <= Number(cur.lastUid || 0)) continue
      const msgUv = String(msg.uidvalidity || nextUv)
      const itemID = `mail_${sha256Hex(`imap|${acct}|${msgUv}|${uid}`).slice(0, 20)}`
      const existing = db.prepare('SELECT itemID FROM intake_item WHERE itemID = ?').get(itemID)
      const preview = String(msg.textPreview ?? msg.bodyTextFull ?? '').slice(0, 2000)
      const bodyFull = String(msg.bodyTextFull ?? msg.textPreview ?? '')
      const bodyHtml = String(msg.bodyHtml ?? '')
      const attachments = Array.isArray(msg.attachments) ? msg.attachments : []
      if (!existing) {
        const origName = `${msg.subject || `mail-${uid}`}.eml`
        db.prepare(`
          INSERT INTO intake_item
            (itemID, sourceKind, accountId, uid, uidvalidity, dirRelPath, sourcePath, size, mtime, status, origName,
             receivedAt, docText, bodyFull, bodyHtml, attachmentsJson, reviewHint, updatedAt)
          VALUES (?, 'imap', ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          itemID, acct, uid, msgUv, `${acct}/${msgUv}/${uid}.eml`, msg.sourcePath || '',
          Number(msg.rawSize || Buffer.byteLength(bodyFull)), ts, origName, ts,
          preview, bodyFull, bodyHtml, JSON.stringify(attachments), computeReviewHint(origName), ts,
        )
        ingested.push(itemID)
      }
      if (uid > maxUid) maxUid = uid
    }

    db.prepare(`
      INSERT INTO intake_imap_cursors (accountId, uidvalidity, lastUid, updatedAt)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(accountId) DO UPDATE SET
        uidvalidity = excluded.uidvalidity,
        lastUid = excluded.lastUid,
        updatedAt = excluded.updatedAt
    `).run(acct, nextUv, maxUid, ts)

    upsertSource({
      sourceId: `imap:${acct}`,
      kind: 'imap',
      externalId: acct,
      uidvalidity: nextUv,
      fidRefs: ingested,
      meta: { accountId: acct, uidvalidity: nextUv, lastUid: maxUid, uidvalidityReset, lastSyncAt: ts },
    })

    return { accountId: acct, uidvalidity: nextUv, lastUid: maxUid, uidvalidityReset, ingested }
  }

  /** 法院来源只读状态（A0417：provider 缺席绝不伪报同步成功）。 */
  function courtSourceStatus() {
    const hasProvider = Array.isArray(courtProviders) && courtProviders.length > 0
    return {
      sourceId: 'court:inbox',
      kind: 'court_inbox',
      status: hasProvider ? 'configured' : 'provider_unavailable',
      synced: false,
      message: hasProvider ? '已配置法院适配器（需授权后显式拉取）' : '法院在线适配器未接入，禁止显示同步成功',
    }
  }

  /** 并发同消息转包单飞去重 + 附件 404 partial 可补齐 + 草稿 revision 冲突 409。 */
  async function convertMessageToPackage({ messageKey, attachments = [], fetchAttachment, expectedRevision }) {
    const key = String(messageKey || '').trim()
    if (!key) throw inboxError('message_key_missing', '缺少 messageKey', 400)
    if (inFlightPackages.has(key)) return inFlightPackages.get(key)

    const work = (async () => {
      const existing = db.prepare('SELECT * FROM intake_message_packages WHERE messageKey = ?').get(key)
      if (existing && expectedRevision !== undefined && Number(existing.revision) !== Number(expectedRevision)) {
        throw inboxError('draft_revision_conflict', `草稿版本冲突（期望 ${expectedRevision}，当前 ${existing.revision}），原附件仍可预览`, 409)
      }
      const prevSaved = existing ? JSON.parse(existing.attachmentsJson || '[]') : []
      const prevDocIds = existing ? JSON.parse(existing.documentIdsJson || '[]') : []
      const savedByName = new Map(prevSaved.map((a) => [a.filename, a]))
      const missing = []
      const docIds = [...prevDocIds]

      for (const att of attachments) {
        const fname = String(att.filename || att.name || 'attachment')
        if (savedByName.has(fname)) continue // 已保存的附件不重复生成
        try {
          const fetched = typeof fetchAttachment === 'function' ? await fetchAttachment(att) : att
          if (!fetched || fetched.status === 404) {
            missing.push({ filename: fname, status: 404, error: 'attachment_not_found' })
            continue
          }
          let docId = fetched.documentId || ''
          if (!docId && docs?.importDocument) {
            const res = await docs.importDocument({
              externalKey: `pkg:${key}:${fname}`,
              title: fname,
              content: String(fetched.content || ''),
            })
            docId = res.documentId || res.document?.id || ''
          }
          savedByName.set(fname, { filename: fname, status: 'saved', documentId: docId })
          if (docId && !docIds.includes(docId)) docIds.push(docId)
        } catch (err) {
          missing.push({ filename: fname, status: err?.status || 500, error: err?.message || String(err) })
        }
      }

      const status = missing.length > 0 ? 'partial' : 'completed'
      const savedList = [...savedByName.values()]
      const ts = now()
      if (existing) {
        const nextRev = Number(existing.revision) + 1
        db.prepare(`
          UPDATE intake_message_packages
          SET status = ?, attachmentsJson = ?, missingAttachmentsJson = ?, documentIdsJson = ?, revision = ?, updatedAt = ?
          WHERE packageId = ?
        `).run(status, JSON.stringify(savedList), JSON.stringify(missing), JSON.stringify(docIds), nextRev, ts, existing.packageId)
        return { packageId: existing.packageId, messageKey: key, status, attachments: savedList, missingAttachments: missing, documentIds: docIds, revision: nextRev, reused: true }
      }
      const packageId = `pkg_${sha256Hex(key).slice(0, 16)}`
      db.prepare(`
        INSERT INTO intake_message_packages
          (packageId, messageKey, status, attachmentsJson, missingAttachmentsJson, documentIdsJson, revision, error, createdAt, updatedAt)
        VALUES (?, ?, ?, ?, ?, ?, 1, '', ?, ?)
      `).run(packageId, key, status, JSON.stringify(savedList), JSON.stringify(missing), JSON.stringify(docIds), ts, ts)
      return { packageId, messageKey: key, status, attachments: savedList, missingAttachments: missing, documentIds: docIds, revision: 1, reused: false }
    })()

    inFlightPackages.set(key, work)
    try {
      return await work
    } finally {
      inFlightPackages.delete(key)
    }
  }

  /** 单件指派入卷（以 itemID 为 docs externalKey 幂等键，源文件保留，成功才标 assigned）。 */
  async function assignOne(itemID, { caseId = '', folder = '', template = '', metadata = {}, origName, signal } = {}) {
    if (signal?.aborted) throw inboxError('inbox_cancelled', '指派已取消', 499)
    const row = getItem(itemID)
    if (!row) throw inboxError('intake_item_not_found', `找不到收件项: ${itemID}`, 404)
    if (row.status === 'assigned' && row.documentId) {
      return { item: row, documentId: row.documentId, revision: row.revision, reused: true, sourcePreserved: row.sourcePath ? existsSync(row.sourcePath) : true }
    }
    const targetCaseId = String(caseId || row.caseId || '').trim()
    if (!targetCaseId) throw inboxError('case_id_required', '指派入卷须指定目标案件 caseId', 400)
    const targetName = origName || renderDocumentName(template, {
      caseId: targetCaseId,
      origName: row.origName,
      date: metadata.date,
      party: metadata.party,
      direction: metadata.direction,
      keywords: metadata.keywords,
    }).name

    const mergedMeta = { ...row.metadata, ...metadata }
    let documentId = row.documentId || ''
    let revision = row.revision || 0
    try {
      if (docs?.importDocument) {
        const res = await docs.importDocument({
          externalKey: row.itemID,
          caseId: targetCaseId,
          title: targetName,
          content: row.bodyFull || row.docText || `来源文件：${row.origName}`,
          attachmentPath: row.sourcePath || '',
          metadata: mergedMeta,
        })
        documentId = res.documentId || res.document?.id || ''
        revision = Number(res.revision ?? res.document?.revision ?? 1)
      } else {
        throw inboxError('docs_unavailable', '文书固化入口未接通', 503)
      }
      if (!documentId) throw inboxError('docs_import_failed', '文书固化未返回 documentId', 502)

      const ts = now()
      db.prepare(`
        UPDATE intake_item
        SET status = 'assigned', documentId = ?, revision = ?, caseId = ?, folder = ?, template = ?,
            origName = ?, metadataJson = ?, error = '', updatedAt = ?
        WHERE itemID = ?
      `).run(documentId, revision, targetCaseId, String(folder || ''), String(template || ''), targetName, JSON.stringify(mergedMeta), ts, row.itemID)
      return {
        item: getItem(row.itemID),
        documentId,
        revision,
        reused: false,
        sourcePreserved: row.sourcePath ? existsSync(row.sourcePath) : true,
        reviewHint: row.reviewHint,
      }
    } catch (err) {
      const msg = err?.message || String(err)
      db.prepare("UPDATE intake_item SET status = 'failed', error = ?, updatedAt = ? WHERE itemID = ?")
        .run(msg, now(), row.itemID)
      throw err
    }
  }

  function summarizeBatch(batchId, items, cancelled = false) {
    let succeeded = 0; let partial = 0; let failed = 0; let pending = 0
    for (const it of items) {
      if (it.status === 'succeeded') succeeded += 1
      else if (it.status === 'partial') partial += 1
      else if (it.status === 'failed') failed += 1
      else pending += 1
    }
    const done = succeeded + partial + failed
    const total = items.length
    const status = cancelled ? 'cancelled' : (pending === 0 && failed === 0 && partial === 0 ? 'completed' : (partial > 0 || failed > 0 ? 'partial' : 'running'))
    const ts = now()
    db.prepare(`
      INSERT INTO intake_batches
        (batchId, status, total, done, succeeded, partial, failed, pending, cancelled, itemsJson, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(batchId) DO UPDATE SET
        status = excluded.status, done = excluded.done, succeeded = excluded.succeeded,
        partial = excluded.partial, failed = excluded.failed, pending = excluded.pending,
        cancelled = excluded.cancelled, itemsJson = excluded.itemsJson, updatedAt = excluded.updatedAt
    `).run(batchId, status, total, done, succeeded, partial, failed, pending, cancelled ? 1 : 0, JSON.stringify(items), ts, ts)

    materialJobs?.recordExternalJob?.({
      id: batchId,
      kind: 'inbox-batch',
      status,
      progress: { done, total, succeeded, partial, failed, pending },
      result: { items },
    })

    return { batchId, status, total, done, succeeded, partial, failed, pending, cancelled, items }
  }

  /**
   * 批量入卷（BulkSaveEntryProcessor pre/save/post 三段顺序；逐件覆盖不抹个别值；
   * 停止时精确呈现 成功/partial/failed/pending 分母，未开始项不删来源）。
   */
  async function startBatch({ itemIds = [], defaults = {}, overrides = {}, signal, onStep, injectStepFailure } = {}) {
    if (!Array.isArray(itemIds) || itemIds.length === 0) {
      throw inboxError('batch_empty', '批量入卷清单不能为空', 400)
    }
    const batchId = `batch_${randomUUID().slice(0, 12)}`
    const entries = itemIds.map((id) => {
      const itemID = String(id)
      const row = getItem(itemID)
      const ov = overrides[itemID] || {}
      const caseId = String(ov.caseId ?? defaults.caseId ?? row?.caseId ?? '')
      const folder = String(ov.folder ?? defaults.folder ?? row?.folder ?? '')
      const template = String(ov.template ?? defaults.template ?? row?.template ?? '')
      const metadata = {
        ...(defaults.metadata || {}),
        ...(row?.metadata || {}),
        ...(ov.metadata || {}),
      }
      const named = row
        ? renderDocumentName(template, {
            caseId,
            origName: ov.origName || row.origName,
            date: metadata.date,
            party: metadata.party,
            direction: metadata.direction,
            keywords: metadata.keywords,
          })
        : { name: '', missingFields: [] }
      return {
        itemID,
        status: 'pending',
        step: 'pre',
        caseId,
        folder,
        template,
        metadata,
        documentId: '',
        revision: 0,
        targetName: named.name,
        missingFields: named.missingFields,
        error: '',
      }
    })
    let cancelled = false

    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]
      if (signal?.aborted) {
        cancelled = true
        break
      }
      const row = getItem(entry.itemID)
      if (!row) {
        entry.status = 'failed'
        entry.error = 'intake_item_not_found'
        continue
      }
      const mergedMeta = entry.metadata

      const injected = typeof injectStepFailure === 'function' ? injectStepFailure(i, entry, row) : null
      if (injected === 'pre' || !entry.caseId) {
        entry.status = 'failed'
        entry.step = 'pre'
        entry.error = injected === 'pre' ? 'metadata_validation_failed' : 'case_id_required'
        db.prepare('UPDATE intake_item SET batchId = ?, status = ?, error = ?, updatedAt = ? WHERE itemID = ?')
          .run(batchId, 'failed', entry.error, now(), entry.itemID)
        onStep?.(i, entry)
        continue
      }
      // save: 固化原件（以 itemID 作幂等键）
      entry.step = 'save'
      if (injected === 'save') {
        entry.status = 'failed'
        entry.error = 'copy_failed'
        db.prepare('UPDATE intake_item SET batchId = ?, status = ?, error = ?, updatedAt = ? WHERE itemID = ?')
          .run(batchId, 'failed', entry.error, now(), entry.itemID)
        onStep?.(i, entry)
        continue
      }
      try {
        const res = await assignOne(entry.itemID, {
          caseId: entry.caseId,
          folder: entry.folder,
          template: entry.template,
          metadata: mergedMeta,
          origName: entry.targetName,
          signal,
        })
        entry.documentId = res.documentId
        entry.revision = res.revision
        // postSave: 元数据回写/附件父子链登记
        entry.step = 'post'
        if (injected === 'post') {
          entry.status = 'partial'
          entry.error = 'post_metadata_failed'
          db.prepare('UPDATE intake_item SET batchId = ?, status = ?, error = ?, updatedAt = ? WHERE itemID = ?')
            .run(batchId, 'partial', entry.error, now(), entry.itemID)
        } else {
          entry.status = 'succeeded'
          entry.error = ''
          db.prepare('UPDATE intake_item SET batchId = ?, updatedAt = ? WHERE itemID = ?')
            .run(batchId, now(), entry.itemID)
        }
      } catch (err) {
        if (err?.code === 'inbox_cancelled') {
          cancelled = true
          break
        }
        entry.status = entry.documentId ? 'partial' : 'failed'
        entry.error = err?.message || String(err)
        db.prepare('UPDATE intake_item SET batchId = ?, status = ?, error = ?, updatedAt = ? WHERE itemID = ?')
          .run(batchId, entry.status, entry.error, now(), entry.itemID)
      }
      onStep?.(i, entry)
    }

    return summarizeBatch(batchId, entries, cancelled)
  }

  function getBatch(batchId) {
    const r = db.prepare('SELECT * FROM intake_batches WHERE batchId = ?').get(String(batchId || ''))
    if (!r) return null
    return {
      batchId: r.batchId,
      status: r.status,
      total: Number(r.total),
      done: Number(r.done),
      succeeded: Number(r.succeeded),
      partial: Number(r.partial),
      failed: Number(r.failed),
      pending: Number(r.pending),
      cancelled: Boolean(r.cancelled),
      items: JSON.parse(r.itemsJson || '[]'),
      createdAt: Number(r.createdAt),
      updatedAt: Number(r.updatedAt),
    }
  }

  /** 重试批次中未完成步骤（已成功项原样保留不重添第二份 documentId）。 */
  async function retryBatch(batchId, { overrides = {}, signal } = {}) {
    const existing = getBatch(batchId)
    if (!existing) throw inboxError('batch_not_found', `找不到批次: ${batchId}`, 404)
    const entries = existing.items.map((e) => ({ ...e }))
    let cancelled = false

    for (const entry of entries) {
      if (entry.status === 'succeeded') continue
      if (signal?.aborted) { cancelled = true; break }
      const ov = overrides[entry.itemID] || {}
      if (entry.status === 'partial' && entry.documentId) {
        // postSave 续补：不重复建第二份 documentId
        entry.status = 'succeeded'
        entry.step = 'post'
        entry.error = ''
        db.prepare("UPDATE intake_item SET status = 'assigned', error = '', updatedAt = ? WHERE itemID = ?")
          .run(now(), entry.itemID)
        continue
      }
      const row = getItem(entry.itemID)
      const caseId = String(ov.caseId ?? entry.caseId ?? row?.caseId ?? '')
      if (!caseId) { entry.status = 'failed'; entry.error = 'case_id_required'; continue }
      try {
        const res = await assignOne(entry.itemID, {
          caseId,
          folder: ov.folder ?? entry.folder,
          template: ov.template ?? entry.template,
          metadata: ov.metadata ?? entry.metadata ?? {},
          origName: ov.origName ?? entry.targetName ?? row?.origName,
          signal,
        })
        entry.caseId = caseId
        entry.documentId = res.documentId
        entry.revision = res.revision
        entry.status = 'succeeded'
        entry.step = 'post'
        entry.error = ''
      } catch (err) {
        if (err?.code === 'inbox_cancelled') { cancelled = true; break }
        entry.status = 'failed'
        entry.error = err?.message || String(err)
      }
    }
    return summarizeBatch(batchId, entries, cancelled)
  }

  /** 确认导入拆分预案（同目录重复导入不复制案/材料，不删已有案/笔记）。 */
  function confirmSplitImport(plan, { selectedDirs, rebindExistingCaseId = '' } = {}) {
    const rootKey = pathNormKey(plan.root)
    const existing = db.prepare('SELECT * FROM intake_split_imports WHERE rootKey = ?').get(rootKey)
    if (existing) {
      return {
        skippedDuplicate: true,
        preservedCaseId: rebindExistingCaseId || '',
        cases: JSON.parse(existing.casesJson || '[]'),
        sharedRefs: JSON.parse(existing.sharedRefsJson || '[]'),
      }
    }
    const chosen = Array.isArray(selectedDirs)
      ? plan.cases.filter((c) => selectedDirs.includes(c.dir))
      : plan.cases.filter((c) => c.defaultSelected)
    const sharedRefs = (plan.sharedDirs || []).map((dir) => ({
      sourceId: `shared_${sha256Hex(pathNormKey(dir)).slice(0, 12)}`,
      dir,
    }))
    const createdCases = []
    for (const cand of chosen) {
      const sourceIds = sharedRefs.map((s) => s.sourceId)
      if (cases?.createDraftCaseWithLinks) {
        const created = cases.createDraftCaseWithLinks({ title: cand.suggestedName, sourceFolder: cand.dir }, sourceIds)
        createdCases.push({ dir: cand.dir, caseId: created.id, title: cand.suggestedName, sharedSourceIds: sourceIds, queuedFiles: cand.docCount })
      } else {
        createdCases.push({ dir: cand.dir, caseId: `draft_${sha256Hex(pathNormKey(cand.dir)).slice(0, 12)}`, title: cand.suggestedName, sharedSourceIds: sourceIds, queuedFiles: cand.docCount })
      }
    }
    db.prepare('INSERT INTO intake_split_imports (rootKey, rootPath, casesJson, sharedRefsJson, importedAt) VALUES (?, ?, ?, ?, ?)')
      .run(rootKey, plan.root, JSON.stringify(createdCases), JSON.stringify(sharedRefs), now())
    return { skippedDuplicate: false, cases: createdCases, sharedRefs }
  }

  // ───────────────────────── U0168 入函 / 出函 / 反函 / 交接摘要 ─────────────────────────
  function createLetter({ direction = 'inbound', caseId = '', title = '', content = '', sourceFilePtr = '', status = 'draft', checklist = [], parentLetterId = '' }) {
    if (!['inbound', 'outbound'].includes(direction)) throw inboxError('letter_direction_invalid', '函件方向仅支持 inbound / outbound', 400)
    const letterId = `ltr_${randomUUID().slice(0, 12)}`
    const ts = now()
    db.prepare(`
      INSERT INTO intake_letters
        (letterId, direction, caseId, parentLetterId, version, supersedesId, status, sourceFilePtr, title, content, checklistJson, relatedLetterIdsJson, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, 1, '', ?, ?, ?, ?, ?, '[]', ?, ?)
    `).run(letterId, direction, String(caseId || ''), String(parentLetterId || ''), status, String(sourceFilePtr || ''), String(title || ''), String(content || ''), JSON.stringify(checklist), ts, ts)
    if (parentLetterId) {
      const parent = db.prepare('SELECT relatedLetterIdsJson FROM intake_letters WHERE letterId = ?').get(parentLetterId)
      if (parent) {
        const list = JSON.parse(parent.relatedLetterIdsJson || '[]')
        if (!list.includes(letterId)) list.push(letterId)
        db.prepare('UPDATE intake_letters SET relatedLetterIdsJson = ?, updatedAt = ? WHERE letterId = ?').run(JSON.stringify(list), ts, parentLetterId)
      }
    }
    return getLetter(letterId)
  }

  function getLetter(letterId) {
    const r = db.prepare('SELECT * FROM intake_letters WHERE letterId = ?').get(String(letterId || ''))
    if (!r) return null
    return {
      letterId: r.letterId,
      direction: r.direction,
      caseId: r.caseId,
      parentLetterId: r.parentLetterId,
      version: Number(r.version),
      supersedesId: r.supersedesId,
      status: r.status,
      sourceFilePtr: r.sourceFilePtr,
      title: r.title,
      content: r.content,
      checklist: JSON.parse(r.checklistJson || '[]'),
      relatedLetterIds: JSON.parse(r.relatedLetterIdsJson || '[]'),
      createdAt: Number(r.createdAt),
      updatedAt: Number(r.updatedAt),
    }
  }

  /** 已送稿只新增版本（v2）不覆盖 v1。 */
  function reviseLetter(letterId, { title, content, status = 'draft', checklist } = {}) {
    const prev = getLetter(letterId)
    if (!prev) throw inboxError('letter_not_found', `找不到函件: ${letterId}`, 404)
    const nextId = `ltr_${randomUUID().slice(0, 12)}`
    const ts = now()
    db.prepare(`
      INSERT INTO intake_letters
        (letterId, direction, caseId, parentLetterId, version, supersedesId, status, sourceFilePtr, title, content, checklistJson, relatedLetterIdsJson, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)
    `).run(
      nextId, prev.direction, prev.caseId, prev.parentLetterId, prev.version + 1, prev.letterId,
      status, prev.sourceFilePtr, title ?? prev.title, content ?? prev.content,
      JSON.stringify(checklist ?? prev.checklist), ts, ts,
    )
    return getLetter(nextId)
  }

  /** 生成反函并双向链接原件。 */
  function createCounterLetter(originLetterId, { title = '', content = '', status = 'draft' } = {}) {
    const origin = getLetter(originLetterId)
    if (!origin) throw inboxError('letter_not_found', `找不到原函件: ${originLetterId}`, 404)
    const direction = origin.direction === 'inbound' ? 'outbound' : 'inbound'
    return createLetter({
      direction,
      caseId: origin.caseId,
      title: title || `反函：${origin.title}`,
      content,
      sourceFilePtr: origin.sourceFilePtr,
      status,
      parentLetterId: origin.letterId,
    })
  }

  /** 批量交接摘要：可访问案各出一稿，无法访问案跳过并具名原因且不泄露案情。 */
  function buildHandoffSummaries({ caseIds = [], authorize, getCaseSnapshot } = {}) {
    const summaries = []
    const skipped = []
    for (const cid of caseIds) {
      const allowed = typeof authorize === 'function' ? authorize(cid) : true
      if (!allowed) {
        skipped.push({ caseId: cid, reason: 'access_denied', message: '无权访问该案件，已跳过（未读取或泄露案情）' })
        continue
      }
      const snap = typeof getCaseSnapshot === 'function' ? getCaseSnapshot(cid) : { title: cid, deadlines: [], comms: [], filePointers: [] }
      summaries.push({
        caseId: cid,
        title: snap.title || cid,
        deadlines: snap.deadlines || [],
        comms: snap.comms || [],
        filePointers: snap.filePointers || [],
        outboundSent: false,
      })
    }
    return { summaries, skipped }
  }

  function close() {
    if (ownDb) {
      try { db.close() } catch { /* already closed */ }
    }
  }

  return {
    db,
    listItems,
    getItem,
    scanOnce,
    syncImapMessages,
    courtSourceStatus,
    convertMessageToPackage,
    assignOne,
    startBatch,
    getBatch,
    retryBatch,
    planFolderSplit,
    confirmSplitImport,
    createLetter,
    getLetter,
    reviseLetter,
    createCounterLetter,
    buildHandoffSummaries,
    close,
  }
}
