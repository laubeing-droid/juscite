/**
 * Juscite docs — 文书域搬迁承接面（文书与证据目录 shelf，原 runtime 模块
 * juscite.documents.shelf / M04）。
 *
 * 搬迁纪律（#124 案件域先例同款）：
 *   - 存储零数据迁移：node:sqlite 直读直写 runtime 既有库文件
 *     `<JUSCITE_DATA_DIR>/modules/juscite.documents.shelf.db`（document/
 *     document_version/doc_ai_turn/evidence_catalog 四表 DDL 与 runtime 模块
 *     逐字一致；WAL；better-sqlite3↔node:sqlite 同文件互读写，#124 批1a 实证）。
 *   - 正文镜像路径不变：`<JUSCITE_DATA_DIR>/modules/juscite.documents.shelf/
 *     documents/<docId>.md`（DB 是唯一真源，镜像为消费侧落盘，缺失按幂等处理）。
 *   - 路由形状按 G2 closed set 改写（GET/HEAD/POST、无路径参数 → 动词路由 +
 *     query/body 传 id）；响应 JSON 逐字段保持 runtime 版（DocumentRow/
 *     DocumentVersionRow/DocAiTurnRow/EvidenceCatalogRow 原样；错误面
 *     {code, message, details?} 与 runtime 分派器序列化同形）。
 *   - 审计随迁：插件域 audit_events 表落 runtime 既有 shelf 库（CREATE IF NOT
 *     EXISTS；与 #124 cases 域同款=审计账随域数据同库）；GET /shelf/audit-events
 *     只读面。M19 链不再收文书域事件=具名记账（非静默；历史 M19 事件留在
 *     runtime 审计账本库，不合并——本域原无插件审计读出口，与 cases 域两账
 *     合并形态的差异在此具名）。
 *   - delivery-check 随迁：python-subprocess 通道跑自持 CLI
 *     runtime/scripts/docx_deep_check.py（定位链 env JUSCITE_DEEP_CHECK_SCRIPT >
 *     开发树相对推导；打包态脚本缺席=引擎错误 503 具名诚实缺席，与 runtime
 *     既知残项同口径）；CAS 存证（put_bytes 口径移植自 legal-harness，与
 *     runtime store/cas.ts 同格式：sha256 前两位分桶+临时件 fsync+原子
 *     replace+写后验哈）；受管交付根 containment（词法规范化+relative 判逃逸）。
 *
 * 定位链（全链无着落=挂载期具名抛错 fail-closed）：
 *   dbPath     config.shelfDbPath > env JUSCITE_DOCUMENTS_SHELF_DB
 *              > env JUSCITE_DATA_DIR 派生（serve-entry 批1a 缝复用）
 *   mirrorRoot config.shelfMirrorRoot > env JUSCITE_DOCUMENTS_SHELF_MIRROR
 *              > dbPath 同目录派生（<db>/../juscite.documents.shelf/documents）
 *   交付根     config.shelfDeliveryRoot > env JUSCITE_DOCUMENTS_SHELF_DELIVERIES
 *              > <mirrorRoot>/../deliveries（runtime 缺省推导同式）
 *   CAS 根     config.shelfCasRoot > env JUSCITE_DOCUMENTS_SHELF_CAS
 *              > <mirrorRoot>/../cas（runtime 缺省推导同式）
 *   深检脚本   config.shelfDeepCheckScript > env JUSCITE_DEEP_CHECK_SCRIPT
 *              > 开发树推导（本文件向上 4 级到仓根 → runtime/scripts/），
 *              找不到=深检时具名 503（引擎缺席不冒充）
 *
 * @module juscite-docs-shelf
 */

import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync,
  unlinkSync, writeFileSync, writeSync,
} from 'node:fs'
import { spawn } from 'node:child_process'
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

export class NamedApiError extends Error {
  /**
   * @param {string} code - machine-readable error code.
   * @param {string} message - human-readable message (runtime 文案逐字).
   * @param {number} [status] - HTTP status (default 400).
   * @param {Record<string, unknown>} [details] - extra payload (runtime 序列化
   *   同名键 `details`；delivery-check findings 档走这里).
   */
  constructor(code, message, status = 400, details = undefined) {
    super(message)
    this.code = code
    this.status = status
    this.details = details
  }
}

/** 单篇正文上限（字符；防失控载荷，外边界防御）。 */
export const DOCUMENTS_MAX_CONTENT_CHARS = 5_000_000

const HEX_RE = /^[0-9a-f]{64}$/

// ---------------------------------------------------------------------------
// 存储定位链（config > 专用 env > JUSCITE_DATA_DIR 派生；全链无着落 = 抛错）
// ---------------------------------------------------------------------------

const envStr = (name) => {
  const value = typeof process.env[name] === 'string' ? process.env[name].trim() : ''
  return value === '' ? undefined : value
}

/** 存储定位（#124 registry.js resolveStorageLocations 同款链式）。 */
export function resolveShelfLocations(config = {}) {
  const dbPath = (typeof config.shelfDbPath === 'string' && config.shelfDbPath.trim() !== '')
    ? config.shelfDbPath.trim()
    : (envStr('JUSCITE_DOCUMENTS_SHELF_DB')
      ?? (() => {
        const dataDir = envStr('JUSCITE_DATA_DIR')
        if (!dataDir) return undefined
        return join(dataDir, 'modules', 'juscite.documents.shelf.db')
      })())
  if (!dbPath) {
    throw new NamedApiError(
      'module_bad_decl',
      'shelf storage location unresolved: need config.shelfDbPath / env JUSCITE_DOCUMENTS_SHELF_DB / env JUSCITE_DATA_DIR'
        + '（runtime serve-entry 在插件装配前把 runtime dataDir 注入 JUSCITE_DATA_DIR；'
        + '全链无着落 = 插件域不开第二份数据面，fail-closed）',
      500,
    )
  }
  const mirrorRoot = (typeof config.shelfMirrorRoot === 'string' && config.shelfMirrorRoot.trim() !== '')
    ? config.shelfMirrorRoot.trim()
    : (envStr('JUSCITE_DOCUMENTS_SHELF_MIRROR')
      ?? join(dirname(dbPath), 'juscite.documents.shelf', 'documents'))
  const deliveryRoot = (typeof config.shelfDeliveryRoot === 'string' && config.shelfDeliveryRoot.trim() !== '')
    ? config.shelfDeliveryRoot.trim()
    : (envStr('JUSCITE_DOCUMENTS_SHELF_DELIVERIES')
      ?? join(mirrorRoot, '..', 'deliveries'))
  const casRoot = (typeof config.shelfCasRoot === 'string' && config.shelfCasRoot.trim() !== '')
    ? config.shelfCasRoot.trim()
    : (envStr('JUSCITE_DOCUMENTS_SHELF_CAS')
      ?? join(mirrorRoot, '..', 'cas'))
  return { dbPath, mirrorRoot, deliveryRoot, casRoot }
}

/** 深检 CLI 定位（env/config > 开发树推导；打包态缺席=调用时具名 503）。 */
export function resolveDeepCheckScript(config = {}) {
  if (typeof config.shelfDeepCheckScript === 'string' && config.shelfDeepCheckScript.trim() !== '') {
    return config.shelfDeepCheckScript.trim()
  }
  const fromEnv = envStr('JUSCITE_DEEP_CHECK_SCRIPT')
  if (fromEnv) return fromEnv
  // 开发树推导：plugins/dsh-engine/docs/shelf.js → 向上 4 级 = 仓根 →
  // runtime/scripts/docx_deep_check.py（探针临时构建树同构推导亦落真源）。
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, 'runtime', 'scripts', 'docx_deep_check.py')
    if (existsSync(candidate)) return candidate
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return undefined
}

// ---------------------------------------------------------------------------
// CAS 内容寻址（批5-02 W2 口径移植：legal-harness cas_store.py 逻辑，与
// runtime store/cas.ts 同盘上格式——sha256 前两位分桶+临时件 fsync+原子
// replace+写后读回验哈；read_once 读回即验哈）。
// ---------------------------------------------------------------------------

class CasError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'CasError'
    this.code = code
  }
}

export class ShelfCasStore {
  constructor(root) {
    this.root = root
    mkdirSync(join(root, 'sha256'), { recursive: true })
  }

  static digest(content) {
    return createHash('sha256').update(content).digest('hex')
  }

  pathFor(sha256) {
    if (typeof sha256 !== 'string' || !HEX_RE.test(sha256)) {
      throw new CasError('cas_sha256_invalid', `cas address must be 64 lowercase hex chars: ${JSON.stringify(sha256).slice(0, 80)}`)
    }
    return join(this.root, 'sha256', sha256.slice(0, 2), sha256)
  }

  putBytes(content) {
    const sha256 = ShelfCasStore.digest(content)
    const target = this.pathFor(sha256)
    mkdirSync(join(this.root, 'sha256', sha256.slice(0, 2)), { recursive: true })
    if (existsSync(target)) {
      this.verify(sha256)
      return { sha256, bytes: content.length, path: target, ref: `cas://${sha256}` }
    }
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`
    const fd = openSync(temporary, 'w')
    try {
      writeSync(fd, content)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temporary, target)
    this.verify(sha256)
    return { sha256, bytes: content.length, path: target, ref: `cas://${sha256}` }
  }

  readOnce(sha256) {
    const path = this.pathFor(sha256)
    let content
    try {
      content = readFileSync(path)
    } catch {
      throw new CasError('cas_artifact_missing', `cas artifact missing: ${sha256}`)
    }
    if (ShelfCasStore.digest(content) !== sha256) {
      throw new CasError('cas_artifact_corrupt', `cas_artifact_corrupt (read-once hash mismatch): ${sha256}`)
    }
    return content
  }

  verify(sha256) {
    const path = this.pathFor(sha256)
    let content
    try {
      content = readFileSync(path)
    } catch {
      throw new CasError('cas_artifact_missing', `cas_artifact_missing: ${sha256}`)
    }
    const actual = ShelfCasStore.digest(content)
    if (actual !== sha256) {
      throw new CasError('cas_artifact_corrupt', `cas_artifact_corrupt: ${sha256} (actual ${actual})`)
    }
  }
}

// ---------------------------------------------------------------------------
// 受管根 containment（runtime server/path-guard.ts resolveUnderRoot 同口径：
// 词法规范化 + relative 判逃逸；win32 盘符/UNC/..链统一拒绝不枚举）。
// ---------------------------------------------------------------------------

function resolveUnderRoot(root, relPath) {
  if (relPath.includes('\0')) return { ok: false, reason: 'path contains NUL byte' }
  const cleanRoot = resolve(root)
  const abs = normalize(isAbsolute(relPath) ? resolve(relPath) : join(cleanRoot, relPath))
  const rel = relative(cleanRoot, abs)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    return { ok: false, reason: `path escapes the managed root (resolved to ${abs})` }
  }
  return { ok: true, abs }
}

// ---------------------------------------------------------------------------
// python CLI 通道（runtime server/python-subprocess.ts runPythonCli 同语义：
// launcher 形如 "py -3"/"python3"；stdin 进 stdout/stderr 出；超时 kill；
// stderr 只留尾段诊断，不含原文/映射）。
// ---------------------------------------------------------------------------

function defaultPythonLauncher(platform = process.platform) {
  return platform === 'win32' ? 'py -3' : 'python3'
}

function runPythonCli(opts) {
  return new Promise((resolveResult) => {
    const launcher = typeof opts.launcher === 'string' ? opts.launcher.trim() : ''
    const parts = launcher.split(/\s+/).filter((s) => s.length > 0)
    if (parts.length === 0) {
      resolveResult({ code: -1, stdout: '', stderrTail: 'python launcher is empty', timedOut: false, aborted: false })
      return
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false
    let child
    try {
      child = spawn(parts[0], [...parts.slice(1), ...opts.args], {
        ...(opts.cwd ? { cwd: opts.cwd } : {}),
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...(opts.env ?? {}) },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      resolveResult({ code: -1, stdout: '', stderrTail: String(error?.message ?? error).slice(-600), timedOut: false, aborted: false })
      return
    }
    const append = (current, chunk) => {
      const next = current + (Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk)
      return next.length <= 16_000 ? next : next.slice(-16_000)
    }
    child.stdout?.on('data', (chunk) => { stdout = append(stdout, chunk) })
    child.stderr?.on('data', (chunk) => { stderr = append(stderr, chunk) })
    if (opts.stdin !== undefined) {
      child.stdin?.on('error', () => {})
      child.stdin?.end(opts.stdin)
    } else {
      child.stdin?.end()
    }
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolveResult(result)
    }
    const timer = setTimeout(() => {
      timedOut = true
      try { child.kill() } catch {}
    }, opts.timeoutMs ?? 120_000)
    child.on('error', (error) => finish({ code: -1, stdout, stderrTail: append(stderr, String(error?.message ?? error)).slice(-600), timedOut, aborted: false }))
    child.on('close', (code) => finish({ code: code ?? -1, stdout, stderrTail: stderr, timedOut, aborted: false }))
  })
}

// ---------------------------------------------------------------------------
// 行形状（runtime DocumentRow / DocumentVersionRow / DocAiTurnRow /
// EvidenceCatalogRow 逐字段）
// ---------------------------------------------------------------------------

function rowToDocument(r) {
  return {
    id: r.id,
    caseId: r.case_id,
    title: r.title,
    content: r.content,
    deletedAt: r.deleted_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}

/** 列表面摘要：正文不出面（getContent 单独取），只回长度。 */
function summarizeDocument(d) {
  const { content, ...rest } = d
  return { ...rest, contentChars: content.length }
}

function escapeLike(raw) {
  return raw.replace(/[\\%_]/g, (c) => `\\${c}`)
}

function clampLimit(raw) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 200
  return Math.min(Math.floor(n), 500)
}

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)

// ---------------------------------------------------------------------------
// shelf service（DocumentsStore 语义逐方法移植 + 路由 handler 校验面内联）
// ---------------------------------------------------------------------------

/**
 * @param {{ shelfDbPath?: string, shelfMirrorRoot?: string, shelfDeliveryRoot?: string,
 *          shelfCasRoot?: string, shelfDeepCheckScript?: string, pythonLauncher?: string }} [config]
 */
export function createShelfService(config = {}) {
  const { dbPath, mirrorRoot, deliveryRoot, casRoot } = resolveShelfLocations(config)
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS shelf_deletion_events(id TEXT PRIMARY KEY, docId TEXT NOT NULL, eventType TEXT NOT NULL, occurredAt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS document (
      id TEXT PRIMARY KEY,
      case_id TEXT,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      deleted_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_document_case ON document(case_id, updated_at);
    CREATE TABLE IF NOT EXISTS document_version (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_document_version_doc ON document_version(document_id, version);
    CREATE TABLE IF NOT EXISTS doc_ai_turn (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE,
      output TEXT NOT NULL,
      applied_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doc_ai_turn_doc ON doc_ai_turn(document_id, created_at);
    CREATE TABLE IF NOT EXISTS evidence_catalog (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      items TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_evidence_catalog_case ON evidence_catalog(case_id, version);
    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      subject TEXT,
      payload_json TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS template_provenance (
      template_id TEXT PRIMARY KEY,
      commit_pin TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT '',
      license TEXT NOT NULL DEFAULT '',
      acquired_version TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      attribution TEXT NOT NULL DEFAULT '',
      redistribution_grant TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS work_product_headers (
      doc_id TEXT PRIMARY KEY,
      source_note TEXT NOT NULL DEFAULT '',
      confidentiality TEXT NOT NULL DEFAULT '',
      legal_status TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS research_report_states (
      doc_id TEXT PRIMARY KEY,
      structure_state TEXT NOT NULL DEFAULT 'partial',
      continue_count INTEGER NOT NULL DEFAULT 0,
      source_scope_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS export_destinations (
      doc_id TEXT PRIMARY KEY,
      destination TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL DEFAULT '',
      confidentiality TEXT NOT NULL DEFAULT 'internal',
      confirmed INTEGER NOT NULL DEFAULT 0,
      auto_send INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
  `)
  mkdirSync(mirrorRoot, { recursive: true })

  const mirrorPath = (docId) => join(mirrorRoot, `${docId}.md`)

  /** 镜像写失败不阻塞 DB 真源（只读降级场景）。 */
  const writeMirror = (row) => {
    try {
      writeFileSync(mirrorPath(row.id), row.content, 'utf8')
    } catch { /* 镜像写失败不阻塞 DB 真源 */ }
  }
  const removeMirror = (docId) => {
    try {
      rmSync(mirrorPath(docId), { force: true })
    } catch { /* 幂等 */ }
  }

  const auditAppend = (input) => {
    if (!input || typeof input.kind !== 'string' || input.kind === '') return
    db.prepare('INSERT INTO audit_events (id, kind, subject, payload_json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(`aud_${randomUUID()}`, input.kind, input.subject ?? null, JSON.stringify(input.payload ?? {}), Date.now())
  }

  const getRow = (id, opts = {}) => {
    const r = db.prepare('SELECT * FROM document WHERE id = ?').get(id)
    if (!r) return undefined
    const row = rowToDocument(r)
    if (row.deletedAt !== null && !opts.includeTrashed) return undefined
    return row
  }

  const requireDoc = (id) => {
    const cur = getRow(id)
    if (!cur) throw new NamedApiError('not_found', `document not found: ${id}`, 404)
    return cur
  }

  const casStore = new ShelfCasStore(casRoot)
  const pythonLauncher = (typeof config.pythonLauncher === 'string' && config.pythonLauncher.trim() !== '')
    ? config.pythonLauncher.trim()
    : defaultPythonLauncher()

  const service = {
    dbPath,
    mirrorRoot,
    deliveryRoot,
    casRoot,
    /** 原件与身份映射之外的普通文书读取缝（runtime redaction document:start
     * 桥接缝消费面；回收站文书拒返与 runtime get() 同口径）。 */
    getForBridge(id) {
      return getRow(id) ?? null
    },

    // ---- document ----

    createDocument(body) {
      if (!isObj(body) || typeof body.title !== 'string' || !body.title.trim()) {
        throw new NamedApiError('validation_error', 'document needs a non-empty string title', 400)
      }
      if (body.content !== undefined && typeof body.content !== 'string') {
        throw new NamedApiError('validation_error', 'document content must be a string', 400)
      }
      if (typeof body.content === 'string' && body.content.length > DOCUMENTS_MAX_CONTENT_CHARS) {
        throw new NamedApiError('validation_error', `document content exceeds ${DOCUMENTS_MAX_CONTENT_CHARS} chars`, 400)
      }
      const now = Date.now()
      const id = `doc_${randomUUID()}`
      db.prepare(
        `INSERT INTO document (id, case_id, title, content, deleted_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?)`,
      ).run(id, (typeof body.caseId === 'string' && body.caseId.trim()) ? body.caseId.trim() : null, body.title.trim(), typeof body.content === 'string' ? body.content : '', now, now)
      const row = getRow(id)
      writeMirror(row)
      auditAppend({ kind: 'document_created', subject: row.id, payload: { caseId: row.caseId, title: row.title } })
      return row
    },

    listDocuments(opts = {}) {
      const limit = clampLimit(opts.limit ?? 200)
      const rows = opts.trashedOnly
        ? db.prepare('SELECT * FROM document WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id LIMIT ?').all(limit)
        : opts.caseId
          ? db.prepare('SELECT * FROM document WHERE deleted_at IS NULL AND case_id = ? ORDER BY updated_at DESC, id LIMIT ?').all(opts.caseId, limit)
          : db.prepare('SELECT * FROM document WHERE deleted_at IS NULL ORDER BY updated_at DESC, id LIMIT ?').all(limit)
      return rows.map(rowToDocument)
    },

    /** docs:search：标题 LIKE + 正文 LIKE 合并去重（标题命中排前）。中文正文
     * 检索走确定性 LIKE（量级 ≤500 行全扫无压力）。 */
    searchDocuments(query, limit = 50) {
      const q = query.trim()
      if (!q) return []
      const like = `%${escapeLike(q)}%`
      const out = new Map()
      for (const r of db.prepare('SELECT * FROM document WHERE deleted_at IS NULL AND title LIKE ? ESCAPE \'\\\' ORDER BY updated_at DESC LIMIT ?').all(like, clampLimit(limit))) {
        const row = rowToDocument(r)
        out.set(row.id, row)
      }
      for (const r of db.prepare('SELECT * FROM document WHERE deleted_at IS NULL AND content LIKE ? ESCAPE \'\\\' ORDER BY updated_at DESC LIMIT ?').all(like, clampLimit(limit))) {
        if (!out.has(r.id)) out.set(r.id, rowToDocument(r))
      }
      return [...out.values()].slice(0, clampLimit(limit))
    },

    getDocument(id) {
      return requireDoc(id)
    },

    renameDocument(id, body) {
      if (!isObj(body) || typeof body.title !== 'string' || !body.title.trim()) {
        throw new NamedApiError('validation_error', 'rename needs a non-empty string title', 400)
      }
      const cur = getRow(id)
      if (!cur) throw new NamedApiError('not_found', `document not found: ${id}`, 404)
      db.prepare('UPDATE document SET title = ?, updated_at = ? WHERE id = ?').run(body.title.trim(), Date.now(), id)
      const updated = getRow(id, { includeTrashed: true })
      auditAppend({ kind: 'document_renamed', subject: updated.id, payload: { title: updated.title } })
      return updated
    },

    updateDocumentContent(id, body) {
      if (!isObj(body) || typeof body.content !== 'string') {
        throw new NamedApiError('validation_error', 'updateContent needs a string content', 400)
      }
      if (body.content.length > DOCUMENTS_MAX_CONTENT_CHARS) {
        throw new NamedApiError('validation_error', `document content exceeds ${DOCUMENTS_MAX_CONTENT_CHARS} chars`, 400)
      }
      const cur = getRow(id, { includeTrashed: true })
      if (!cur) throw new NamedApiError('not_found', `document not found: ${id}`, 404)
      db.prepare('UPDATE document SET content = ?, updated_at = ? WHERE id = ?').run(body.content, Date.now(), id)
      const row = getRow(id, { includeTrashed: true })
      writeMirror(row)
      auditAppend({ kind: 'document_content_updated', subject: row.id, payload: { chars: body.content.length } })
      return row
    },

    trashDocument(id) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const cur = getRow(id)
        if (!cur) throw new NamedApiError('not_found', `document not found: ${id}`, 404)
        db.prepare('UPDATE document SET deleted_at = ?, updated_at = ? WHERE id = ?').run(Date.now(), Date.now(), id)
        const trashed = getRow(id, { includeTrashed: true })
        auditAppend({ kind: 'document_trashed', subject: trashed.id, payload: { title: trashed.title } })
        db.prepare("INSERT INTO shelf_deletion_events VALUES(?,?,'trash',?)").run(randomUUID(),id,new Date().toISOString())
        db.exec('COMMIT')
        return { trashed: true, id: trashed.id, deletedAt: trashed.deletedAt }
      } catch(error) { db.exec('ROLLBACK'); throw error }
    },

    restoreDocument(id) {
      const cur = getRow(id, { includeTrashed: true })
      if (!cur || cur.deletedAt === null) throw new NamedApiError('not_found', `trashed document not found: ${id}`, 404)
      db.prepare('UPDATE document SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(Date.now(), id)
      const restored = getRow(id, { includeTrashed: true })
      writeMirror(restored)
      auditAppend({ kind: 'document_restored', subject: restored.id, payload: {} })
      return restored
    },

    purgeDocument(id) {
      const cur = getRow(id, { includeTrashed: true })
      if (!cur) throw new NamedApiError('not_found', `document not found: ${id}`, 404)
      const versions = Number(db.prepare('SELECT COUNT(*) AS n FROM document_version WHERE document_id = ?').get(id).n)
      const aiTurns = Number(db.prepare('SELECT COUNT(*) AS n FROM doc_ai_turn WHERE document_id = ?').get(id).n)
      db.prepare('DELETE FROM document_version WHERE document_id = ?').run(id)
      db.prepare('DELETE FROM doc_ai_turn WHERE document_id = ?').run(id)
      db.prepare('DELETE FROM document WHERE id = ?').run(id)
      removeMirror(id)
      auditAppend({
        kind: 'document_purged',
        subject: cur.id,
        payload: { versionsRemoved: versions, aiTurnsRemoved: aiTurns },
      })
      return { purged: true, id: cur.id, versionsRemoved: versions, aiTurnsRemoved: aiTurns }
    },

    // ---- versions ----

    listVersions(documentId) {
      requireDoc(documentId)
      const rows = db.prepare('SELECT * FROM document_version WHERE document_id = ? ORDER BY version DESC, created_at DESC').all(documentId)
      return rows.map((r) => ({
        id: r.id,
        documentId: r.document_id,
        version: r.version,
        title: r.title,
        content: r.content,
        createdAt: r.created_at,
      }))
    },

    saveVersion(documentId) {
      const cur = getRow(documentId, { includeTrashed: true })
      if (!cur) throw new NamedApiError('not_found', `document not found: ${documentId}`, 404)
      const prev = db.prepare('SELECT MAX(version) AS v FROM document_version WHERE document_id = ?').get(documentId)
      const nextVersion = Number(prev?.v ?? 0) + 1
      const row = {
        id: `docver_${randomUUID()}`,
        documentId,
        version: nextVersion,
        title: cur.title,
        content: cur.content,
        createdAt: Date.now(),
      }
      db.prepare('INSERT INTO document_version (id, document_id, version, title, content, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(row.id, row.documentId, row.version, row.title, row.content, row.createdAt)
      return row
    },

    /** rollback：把指定版本内容写回正文（不删版本链；回滚本身也是一次可版本化状态）。 */
    rollbackVersion(documentId, versionRowId) {
      const target = db.prepare('SELECT * FROM document_version WHERE id = ? AND document_id = ?').get(versionRowId, documentId)
      if (!target) throw new NamedApiError('not_found', `version not found for document: ${documentId}/${versionRowId}`, 404)
      return service.updateDocumentContent(documentId, { content: target.content })
    },

    // ---- doc_ai_turn ----

    listAiTurns(documentId) {
      requireDoc(documentId)
      const rows = db.prepare('SELECT * FROM doc_ai_turn WHERE document_id = ? ORDER BY created_at DESC, id').all(documentId)
      return rows.map((r) => ({
        id: r.id,
        documentId: r.document_id,
        output: r.output,
        appliedAt: r.applied_at,
        createdAt: r.created_at,
      }))
    },

    putAiTurn(documentId, body) {
      if (!isObj(body) || typeof body.output !== 'string' || !body.output) {
        throw new NamedApiError('validation_error', 'doc ai turn needs a non-empty string output', 400)
      }
      const cur = getRow(documentId, { includeTrashed: true })
      if (!cur) throw new NamedApiError('not_found', `document not found: ${documentId}`, 404)
      const row = {
        id: `docai_${randomUUID()}`,
        documentId,
        output: body.output,
        appliedAt: null,
        createdAt: Date.now(),
      }
      db.prepare('INSERT INTO doc_ai_turn (id, document_id, output, applied_at, created_at) VALUES (?, ?, ?, NULL, ?)')
        .run(row.id, row.documentId, row.output, row.createdAt)
      return row
    },

    /**
     * apply：AI 产出并入正文（append 语义，技术储备原型 docs:ai:apply 同款「插入文档」）。
     * P13-W150（K0053）：同 turn 双投只落一次——开头先 SELECT applied_at，非 NULL
     * 直接返回既有已应用结果（不再 append/update）；其后读轮次/正文、核对期望版本、
     * 写正文与 applied_at 包进同库 SAVEPOINT apply_ai_turn（异常 ROLLBACK TO+RELEASE
     * 重抛）；镜像写失败返回 {ok:true, mirrored:false, message:'库已存、镜像待重建'}
     * ——库已是新正文，applied_at 已落，重试本函数幂等返回同一结果、不再追加。
     * @param {string} documentId
     * @param {string} turnId
     * @param {{ updatedAt?: number|string }} [expected] 可选期望版本（document.updated_at）；
     *   提供且与当前不符 → 409 ai_turn_conflict（CAS，双窗冲突提示面）。
     */
    applyAiTurn(documentId, turnId, expected = null) {
      const appliedRow = db.prepare('SELECT * FROM doc_ai_turn WHERE id = ? AND document_id = ?').get(turnId, documentId)
      if (!appliedRow) throw new NamedApiError('not_found', `doc ai turn not found: ${turnId}`, 404)
      if (appliedRow.applied_at !== null) {
        const current = getRow(documentId, { includeTrashed: true })
        if (!current) throw new NamedApiError('not_found', `document not found: ${documentId}`, 404)
        return {
          ok: true,
          document: current,
          turn: { id: appliedRow.id, documentId, output: appliedRow.output, appliedAt: appliedRow.applied_at, createdAt: appliedRow.created_at },
          applied: 'already',
        }
      }
      const now = Date.now()
      db.exec('SAVEPOINT apply_ai_turn')
      try {
        const turn = db.prepare('SELECT * FROM doc_ai_turn WHERE id = ? AND document_id = ?').get(turnId, documentId)
        const cur = getRow(documentId, { includeTrashed: true })
        if (!turn) throw new NamedApiError('not_found', `doc ai turn not found: ${turnId}`, 404)
        if (!cur) throw new NamedApiError('not_found', `document not found: ${documentId}`, 404)
        if (expected && expected.updatedAt !== undefined && Number(expected.updatedAt) !== Number(cur.updatedAt)) {
          const conflict = new NamedApiError('conflict', '文档已有新版本（另一窗口/会话已保存），请重读后再并入该 AI 产出', 409)
          conflict.code = 'ai_turn_conflict'
          throw conflict
        }
        const merged = cur.content ? `${cur.content}\n\n${turn.output}` : turn.output
        if (merged.length > DOCUMENTS_MAX_CONTENT_CHARS) {
          throw new NamedApiError('validation_error', `document content exceeds ${DOCUMENTS_MAX_CONTENT_CHARS} chars`, 400)
        }
        db.prepare('UPDATE document SET content = ?, updated_at = ? WHERE id = ?').run(merged, now, documentId)
        db.prepare('UPDATE doc_ai_turn SET applied_at = ? WHERE id = ?').run(now, turnId)
        auditAppend({ kind: 'ai_turn_applied', subject: turnId, payload: { documentId, chars: merged.length } })
        db.exec('RELEASE apply_ai_turn')
      } catch (error) {
        try { db.exec('ROLLBACK TO apply_ai_turn') } catch { /* SAVEPOINT 已不存在时幂等 */ }
        try { db.exec('RELEASE apply_ai_turn') } catch { /* 同上 */ }
        throw error
      }
      // 库已提交（真源=库）；镜像为消费侧落盘，写失败不回滚库、具名返回待重建。
      const row = getRow(documentId, { includeTrashed: true })
      const applied = db.prepare('SELECT applied_at FROM doc_ai_turn WHERE id = ?').get(turnId)
      let mirrored = true
      try { writeFileSync(mirrorPath(row.id), row.content, 'utf8') } catch { mirrored = false }
      const result = {
        ok: true,
        document: row,
        turn: { id: appliedRow.id, documentId, output: appliedRow.output, appliedAt: applied?.applied_at ?? now, createdAt: appliedRow.created_at },
        applied: 'fresh',
      }
      if (!mirrored) return { ...result, mirrored: false, message: '库已存、镜像待重建' }
      return { ...result, mirrored: true }
    },

    clearAiTurn(documentId, turnId) {
      const info = db.prepare('DELETE FROM doc_ai_turn WHERE id = ? AND document_id = ?').run(turnId, documentId)
      if (Number(info.changes) === 0) throw new NamedApiError('not_found', `doc ai turn not found: ${turnId}`, 404)
      return { cleared: true, id: turnId }
    },

    // ---- evidence_catalog ----

    saveCatalog(body) {
      if (!isObj(body) || typeof body.caseId !== 'string' || !body.caseId.trim()) {
        throw new NamedApiError('validation_error', 'evidence catalog needs a non-empty string caseId', 400)
      }
      if (body.items !== undefined && !Array.isArray(body.items)) {
        throw new NamedApiError('validation_error', 'evidence catalog items must be an array', 400)
      }
      const caseId = body.caseId.trim()
      const prev = db.prepare('SELECT MAX(version) AS v FROM evidence_catalog WHERE case_id = ?').get(caseId)
      const version = Number(prev?.v ?? 0) + 1
      const row = {
        id: `evcat_${randomUUID()}`,
        caseId,
        version,
        items: body.items ?? [],
        createdAt: Date.now(),
      }
      db.prepare('INSERT INTO evidence_catalog (id, case_id, version, items, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(row.id, row.caseId, row.version, JSON.stringify(row.items ?? []), row.createdAt)
      auditAppend({ kind: 'evidence_catalog_saved', subject: row.id, payload: { caseId: row.caseId, version: row.version } })
      return row
    },

    listCatalogs(caseId) {
      if (typeof caseId !== 'string' || !caseId.trim()) {
        throw new NamedApiError('validation_error', 'evidence catalogs list needs ?caseId=', 400)
      }
      const rows = db.prepare('SELECT * FROM evidence_catalog WHERE case_id = ? ORDER BY version DESC, created_at DESC').all(caseId.trim())
      return rows.map((r) => ({ id: r.id, caseId: r.case_id, version: r.version, items: JSON.parse(r.items), createdAt: r.created_at }))
    },

    getCatalog(id) {
      const r = db.prepare('SELECT * FROM evidence_catalog WHERE id = ?').get(id)
      if (!r) throw new NamedApiError('not_found', `evidence catalog not found: ${id}`, 404)
      return { id: r.id, caseId: r.case_id, version: r.version, items: JSON.parse(r.items), createdAt: r.created_at }
    },

    // ---- 插件域审计账（随迁只读面） ----

    listAuditEvents(opts = {}) {
      const limit = clampLimit(opts.limit ?? 200)
      const where=[],args=[]
      for(const field of ['kind','subject'])if(opts[field]){
        where.push(field+' = ?')
        args.push(opts[field])
      }
      if(opts.before!=null){
        const timestamp=Number(opts.before)
        if(!Number.isSafeInteger(timestamp))throw Error('日志游标无效')
        if(opts.beforeId){
          where.push('(created_at < ? OR (created_at = ? AND id > ?))')
          args.push(timestamp,timestamp,opts.beforeId)
        }else{where.push('created_at < ?');args.push(timestamp)}
      }
      const rows=db.prepare('SELECT * FROM audit_events '+(where.length?'WHERE '+where.join(' AND '):'')+
        ' ORDER BY created_at DESC,id ASC LIMIT ?').all(...args,limit)
      return rows.map((r) => {
        let payload = {}
        try { payload = JSON.parse(r.payload_json ?? '{}') } catch { payload = {} }
        return { id: r.id, kind: r.kind, subject: r.subject, payload, createdAt: r.created_at }
      })
    },

    // ---- 批5-02 W7 文书交付深检（delivery-check） ----

    /**
     * docx 交付七项真检（python CLI stdin JSON 进/stdout JSON 出）；深检链
     * copy → staging 检 → rename → delivered 再检（双检 sha256 一致）；交付
     * 字节落 CAS 存证。错误闭集：引擎坏=provider_unavailable 503、深检
     * FAIL=validation_error 400 带 details.findings。
     */
    async deliveryCheck(body) {
      if (!isObj(body)) {
        throw new NamedApiError('validation_error', 'delivery-check needs a JSON object body', 400)
      }
      const ALLOWED = ['allowComments', 'allowRevisions', 'forbiddenValues', 'path', 'targetName']
      for (const key of Object.keys(body).sort()) {
        if (!ALLOWED.includes(key)) {
          throw new NamedApiError('validation_error', `delivery-check fields not closed (unexpected key: ${key})`, 400)
        }
      }
      if (typeof body.path !== 'string' || !body.path.trim()) {
        throw new NamedApiError('validation_error', 'delivery-check needs a non-empty string path (relative to the managed delivery root)', 400)
      }
      if (body.targetName !== undefined && (typeof body.targetName !== 'string' || !body.targetName.trim())) {
        throw new NamedApiError('validation_error', 'delivery-check targetName must be a non-empty string', 400)
      }
      if (body.forbiddenValues !== undefined && (!Array.isArray(body.forbiddenValues) || body.forbiddenValues.some((v) => typeof v !== 'string' || !v.trim()))) {
        throw new NamedApiError('validation_error', 'delivery-check forbiddenValues must be an array of non-empty strings', 400)
      }
      if (body.allowComments !== undefined && typeof body.allowComments !== 'boolean') {
        throw new NamedApiError('validation_error', 'delivery-check allowComments must be a boolean', 400)
      }
      if (body.allowRevisions !== undefined && typeof body.allowRevisions !== 'boolean') {
        throw new NamedApiError('validation_error', 'delivery-check allowRevisions must be a boolean', 400)
      }
      // 受管根 containment（harness _safe_source 口径）：源与交付目标都锁
      // 在 deliveryRoot 内，词法规范化 + relative 判逃逸，越界具名 400。
      const srcGuard = resolveUnderRoot(deliveryRoot, body.path)
      if (!srcGuard.ok) {
        throw new NamedApiError('validation_error', `delivery-check path rejected: ${srcGuard.reason}`, 400)
      }
      const srcPath = srcGuard.abs
      if (!/\.docx$/i.test(srcPath)) {
        throw new NamedApiError('validation_error', 'delivery-check deep scan supports .docx only (txt/pdf faces are named not-built)', 400)
      }
      try {
        if (!statSync(srcPath).isFile()) throw new Error('not a regular file')
      } catch {
        throw new NamedApiError('not_found', `delivery-check source not found: ${body.path}`, 404)
      }
      const targetName = typeof body.targetName === 'string' ? body.targetName.trim() : null
      if (targetName !== null && (/[\\/]/.test(targetName) || targetName === '..' || targetName.startsWith('.') || targetName.includes('\0'))) {
        throw new NamedApiError('validation_error', 'delivery-check targetName must be a bare file name (no separators/dotfiles)', 400)
      }

      const deepCheckScript = resolveDeepCheckScript(config)
      const runDeepCheck = async (checkPath) => {
        if (!deepCheckScript) {
          throw new NamedApiError('provider_unavailable', 'delivery_check/engine_error: docx deep check CLI not found (runtime/scripts/docx_deep_check.py; set JUSCITE_DEEP_CHECK_SCRIPT) — named absence, not fabricated', 503)
        }
        const result = await runPythonCli({
          launcher: pythonLauncher,
          args: [deepCheckScript],
          stdin: JSON.stringify({
            path: checkPath,
            forbidden_values: Array.isArray(body.forbiddenValues) ? body.forbiddenValues : [],
            allow_comments: body.allowComments === true,
            allow_revisions: body.allowRevisions === true,
          }),
          timeoutMs: 60_000,
        })
        if (result.timedOut || result.aborted) {
          throw new NamedApiError('provider_unavailable', 'delivery_check/engine_error: docx deep check timed out or aborted', 503)
        }
        let parsed
        try {
          parsed = JSON.parse(result.stdout)
        } catch {
          throw new NamedApiError('provider_unavailable', `delivery_check/engine_error: deep check CLI returned non-JSON (exit ${result.code}; stderr: ${result.stderrTail.slice(0, 200)})`, 503)
        }
        if (parsed.status !== 'PASS') {
          // 深检失败 = 交付内容不合规（占位符/禁值/批注/修订/隐藏残留等
          // 具名 findings 进 details；错误闭集纪律：validation_error 族）。
          throw new NamedApiError('validation_error', `delivery_check/failed: ${String(parsed.error ?? 'unknown deep check failure')}`, 400, { findings: parsed.findings ?? [] })
        }
        return parsed
      }

      // 交付链（harness commit_formal 映射）：copy → staging → 深检#1 →
      // rename → 深检#2 → 双检 sha256 与 CAS 地址一致才发回执。
      const stagingPath = targetName ? join(deliveryRoot, `.${targetName}.${process.pid}.${Date.now()}.staging`) : null
      try {
        mkdirSync(deliveryRoot, { recursive: true })
        if (stagingPath) copyFileSync(srcPath, stagingPath)
        const firstCheck = await runDeepCheck(stagingPath ?? srcPath)
        if (!stagingPath) {
          // 单检模式：不交付，只对源文件深检一次（CAS 存证照落）。
          const put = casStore.putBytes(readFileSync(srcPath))
          return { status: 'PASS', mode: 'check-only', casRef: put.ref, outputSha256: put.sha256, check: firstCheck }
        }
        const targetPath = join(deliveryRoot, targetName)
        try {
          statSync(targetPath)
          throw new NamedApiError('conflict', `delivery target already exists: ${targetName}`, 409)
        } catch (err) {
          if (err instanceof NamedApiError) throw err
        }
        renameSync(stagingPath, targetPath)
        const deliveredCheck = await runDeepCheck(targetPath)
        const sha1 = String(firstCheck.output_sha256)
        const sha2 = String(deliveredCheck.output_sha256)
        if (sha1 !== sha2) {
          // 保留现场不清理：已交付文件就是事实，具名暴露由调用方处置
          // （harness final_output_hash_changed 同款口径）。
          throw new NamedApiError('internal_error', `delivery_check/final_output_hash_changed: staging sha ${sha1} != delivered sha ${sha2} — file mutated mid-delivery`, 500)
        }
        // 交付字节（改名后的 delivered 文件本体）入 CAS 存证。
        const put = casStore.putBytes(readFileSync(targetPath))
        auditAppend({
          kind: 'document_delivery_checked',
          subject: targetName,
          payload: { casRef: put.ref, outputSha256: put.sha256, scannedParts: deliveredCheck.scanned_parts },
        })
        return {
          status: 'PASS',
          mode: 'deliver',
          casRef: put.ref,
          outputSha256: put.sha256,
          firstCheck,
          deliveredCheck,
          deliveredPath: targetPath,
        }
      } finally {
        if (stagingPath) {
          try {
            unlinkSync(stagingPath)
          } catch {
            // staging 已 rename 走 = 正常
          }
        }
      }
    },

    // ---- P12-W22（A0699）：模板 provenance 登记（不加运行时 hash 校验） ----
    registerProvenance(templateId, provenance = {}) {
      const id = String(templateId || '').trim()
      if (!id) throw new NamedApiError('validation_error', 'templateId is required', 400)
      const p = isObj(provenance) ? provenance : {}
      const commitPin = String(p.commit ?? p.commit_pin ?? p.commitPin ?? '').trim()
      const author = String(p.author ?? '').trim()
      const license = String(p.license ?? '').trim()
      const acquiredVersion = String(p.acquiredVersion ?? p.acquired_version ?? p.version ?? '').trim()
      const source = String(p.source ?? '').trim()
      const attribution = String(p.attribution ?? '').trim()
      const redistributionGrant = String(p.redistributionGrant ?? p.redistribution_grant ?? '').trim()
      const updatedAt = new Date().toISOString()
      db.prepare(`INSERT INTO template_provenance (template_id, commit_pin, author, license, acquired_version, source, attribution, redistribution_grant, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(template_id) DO UPDATE SET commit_pin=excluded.commit_pin, author=excluded.author, license=excluded.license,
        acquired_version=excluded.acquired_version, source=excluded.source, attribution=excluded.attribution,
        redistribution_grant=excluded.redistribution_grant, updated_at=excluded.updated_at`)
        .run(id, commitPin, author, license, acquiredVersion, source, attribution, redistributionGrant, updatedAt)
      return {
        ok: true,
        templateId: id,
        provenance: { templateId: id, commit: commitPin, author, license, acquiredVersion, source, attribution, redistributionGrant, updatedAt },
      }
    },

    getProvenance(templateId) {
      const id = String(templateId || '').trim()
      const r = db.prepare('SELECT * FROM template_provenance WHERE template_id = ?').get(id)
      if (!r) return null
      return {
        templateId: r.template_id,
        commit: r.commit_pin,
        author: r.author,
        license: r.license,
        acquiredVersion: r.acquired_version,
        source: r.source,
        attribution: r.attribution,
        redistributionGrant: r.redistribution_grant,
        updatedAt: r.updated_at,
      }
    },

    // ---- P10-W58（A0707）：输出去向检查（destination / audience / confidentiality） ----
    saveExportDestination(docId, input = {}) {
      const id = String(docId || '').trim()
      if (!id) throw new NamedApiError('validation_error', 'docId is required', 400)
      const destination = String(input?.destination ?? '').trim()
      const audience = String(input?.audience ?? '').trim()
      const confidentiality = String(input?.confidentiality ?? 'internal').trim() || 'internal'
      const confirmed = input?.confirmed === true ? 1 : 0
      const updatedAt = new Date().toISOString()
      db.prepare(`INSERT INTO export_destinations (doc_id, destination, audience, confidentiality, confirmed, auto_send, updated_at)
        VALUES (?, ?, ?, ?, ?, 0, ?)
        ON CONFLICT(doc_id) DO UPDATE SET destination=excluded.destination, audience=excluded.audience,
        confidentiality=excluded.confidentiality, confirmed=excluded.confirmed, auto_send=0, updated_at=excluded.updated_at`)
        .run(id, destination, audience, confidentiality, confirmed, updatedAt)
      return {
        ok: true,
        docId: id,
        destination,
        audience,
        confidentiality,
        confirmed: Boolean(confirmed),
        promptRequired: !confirmed || !destination,
        autoSend: false,
        localDraftAllowed: true,
        updatedAt,
      }
    },

    getExportDestination(docId) {
      const r = db.prepare('SELECT * FROM export_destinations WHERE doc_id = ?').get(String(docId || '').trim())
      if (!r) return null
      const confirmed = Boolean(r.confirmed)
      return {
        docId: r.doc_id,
        destination: r.destination,
        audience: r.audience,
        confidentiality: r.confidentiality,
        confirmed,
        promptRequired: !confirmed || !r.destination,
        autoSend: false,
        localDraftAllowed: true,
        updatedAt: r.updated_at,
      }
    },

    // ---- P12-W22（A0709）：声明式保密标签（三行分列，无自动特权/继承断言） ----
    applyWorkProductHeader(docId, input = {}) {
      const id = String(docId || '').trim()
      if (!id) throw new NamedApiError('validation_error', 'docId is required', 400)
      const defaultLegal = '该标记不自动成立特权，依所属法域另行判断'
      const sourceNote = String(input?.sourceNote ?? input?.source_note ?? '').trim()
      const confidentiality = String(input?.confidentiality ?? 'PRIVILEGED & CONFIDENTIAL').trim()
      const rawLegal = String(input?.legalStatus ?? input?.legal_status ?? '').trim()
      const legalStatus = rawLegal ? `${rawLegal}（${defaultLegal}）` : defaultLegal
      const updatedAt = new Date().toISOString()
      db.prepare(`INSERT INTO work_product_headers (doc_id, source_note, confidentiality, legal_status, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(doc_id) DO UPDATE SET source_note=excluded.source_note, confidentiality=excluded.confidentiality,
        legal_status=excluded.legal_status, updated_at=excluded.updated_at`)
        .run(id, sourceNote, confidentiality, legalStatus, updatedAt)
      return {
        ok: true,
        docId: id,
        header: {
          sourceNote,
          confidentiality,
          legalStatus,
          lines: [
            `来源：${sourceNote || '未登记'}`,
            `保密标记：${confidentiality}`,
            `法律地位：${legalStatus}`,
          ],
          autoPrivilegeAssertion: false,
          updatedAt,
        },
      }
    },

    getWorkProductHeader(docId) {
      const r = db.prepare('SELECT * FROM work_product_headers WHERE doc_id = ?').get(String(docId || '').trim())
      if (!r) return null
      return {
        sourceNote: r.source_note,
        confidentiality: r.confidentiality,
        legalStatus: r.legal_status,
        lines: [
          `来源：${r.source_note || '未登记'}`,
          `保密标记：${r.confidentiality}`,
          `法律地位：${r.legal_status}`,
        ],
        autoPrivilegeAssertion: false,
        updatedAt: r.updated_at,
      }
    },

    // ---- P05-W81（A0723）：研究报告结构状态存取（仅三类字段，标题齐全不标法律已核） ----
    saveResearchReportState(input = {}) {
      const id = String(input?.docId ?? '').trim()
      if (!id) throw new NamedApiError('validation_error', 'docId is required', 400)
      const structureState = String(input?.structureState ?? 'partial').trim() || 'partial'
      const continueCount = Math.min(5, Math.max(0, Math.floor(Number(input?.continueCount ?? 0))))
      const rawScope = (input?.sourceScope && typeof input.sourceScope === 'object') ? input.sourceScope : {}
      const sourceScope = { ...rawScope, sourcesAssessed: false, officialVerificationSuppressed: false }
      const updatedAt = new Date().toISOString()
      db.prepare(`INSERT INTO research_report_states (doc_id, structure_state, continue_count, source_scope_json, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(doc_id) DO UPDATE SET structure_state=excluded.structure_state, continue_count=excluded.continue_count,
        source_scope_json=excluded.source_scope_json, updated_at=excluded.updated_at`)
        .run(id, structureState, continueCount, JSON.stringify(sourceScope), updatedAt)
      return { docId: id, structureState, continueCount, remainingRounds: Math.max(0, 5 - continueCount), sourceScope, updatedAt }
    },

    getResearchReportState(docId) {
      const id = String(docId || '').trim()
      if (!id) return null
      const r = db.prepare('SELECT * FROM research_report_states WHERE doc_id = ?').get(id)
      if (!r) return null
      let sourceScope = { sourcesAssessed: false, officialVerificationSuppressed: false }
      try { sourceScope = { ...JSON.parse(r.source_scope_json || '{}'), sourcesAssessed: false } } catch { /* keep default */ }
      const count = Math.min(5, Math.max(0, Number(r.continue_count || 0)))
      return {
        docId: r.doc_id,
        structureState: r.structure_state,
        continueCount: count,
        remainingRounds: Math.max(0, 5 - count),
        sourceScope,
        updatedAt: r.updated_at,
      }
    },

    close() {
      try { db.close() } catch {}
    },
  }
  return service
}

// ---------------------------------------------------------------------------
// G2 route face（/api/juscite-docs/shelf/*；形状 = #124 cases evRoute 同款）
// ---------------------------------------------------------------------------

/**
 * Mount the 19 exact routes on the shared Connection channel（21 通道中
 * documents/ai-turns/evidence-catalogs 三处 GET+POST 双面合一条注册——G2 柜台
 * duplicate 判 path 不分方法，#124 批1a 同款）.
 * @param {unknown} ctx - DshPluginContext hub（connection 柜台 + effect）.
 * @param {ReturnType<typeof createShelfService>} service - shelf service.
 * @param {(body: unknown, status?: number) => Response} json - response helper（宿主 half 共用）.
 */
export function mountShelfFace(ctx, service, json) {
  /** NamedApiError → {code, message, details?} + 对应 status（runtime 分派器
   * 序列化同形）；未预期异常 → 500 internal_error（不吞栈，message 原文回显）。 */
  const shelfRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-docs/shelf${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return json(await handler(request))
      } catch (error) {
        if (error instanceof NamedApiError) {
          return json(
            { code: error.code, message: error.message, ...(error.details !== undefined ? { details: error.details } : {}) },
            error.status,
          )
        }
        return json({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-docs: /api/juscite-docs/shelf${path}`)

  const readBody = async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') return undefined
    const text = await request.text()
    if (text === '') return undefined
    try {
      return JSON.parse(text)
    } catch {
      throw new NamedApiError('validation_error', 'request body must be valid JSON')
    }
  }

  const queryOf = (request) => new URL(request.url).searchParams

  // ---- documents ----
  // G2 柜台 duplicate 判 path 不分方法（#124 批1a 同款）：同 path 双面合一条
  // 注册（GET/HEAD/POST 一个 fetch，按 request.method 分派）。
  shelfRoute('/documents', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') return service.createDocument(await readBody(request))
    const caseId = queryOf(request).get('caseId') ?? undefined
    const rows = service.listDocuments({ ...(caseId && caseId.trim() ? { caseId: caseId.trim() } : {}) })
    return { documents: rows.map(summarizeDocument), count: rows.length }
  })
  shelfRoute('/documents/search', ['GET', 'HEAD'], async (request) => {
    const q = queryOf(request).get('q') ?? ''
    const rows = service.searchDocuments(q)
    return { query: q, documents: rows.map(summarizeDocument), count: rows.length }
  })
  shelfRoute('/documents/trash', ['GET', 'HEAD'], async () => {
    const rows = service.listDocuments({ trashedOnly: true })
    return { documents: rows.map(summarizeDocument), count: rows.length }
  })
  shelfRoute('/documents/get', ['GET', 'HEAD'], async (request) => service.getDocument(queryOf(request).get('id') ?? ''))
  shelfRoute('/documents/rename', ['POST'], async (request) => {
    const body = await readBody(request)
    return service.renameDocument(typeof body?.id === 'string' ? body.id : '', body)
  })
  shelfRoute('/documents/content', ['POST'], async (request) => {
    const body = await readBody(request)
    return service.updateDocumentContent(typeof body?.id === 'string' ? body.id : '', body)
  })
  shelfRoute('/documents/delete', ['POST'], async (request) => {
    const body = await readBody(request)
    return service.trashDocument(typeof body?.id === 'string' ? body.id : '')
  })
  shelfRoute('/documents/restore', ['POST'], async (request) => {
    const body = await readBody(request)
    return service.restoreDocument(typeof body?.id === 'string' ? body.id : '')
  })
  shelfRoute('/documents/purge', ['POST'], async (request) => {
    const body = await readBody(request)
    return service.purgeDocument(typeof body?.id === 'string' ? body.id : '')
  })
  shelfRoute('/documents/versions', ['GET', 'HEAD'], async (request) => {
    const rows = service.listVersions(queryOf(request).get('id') ?? '')
    return { versions: rows, count: rows.length }
  })
  shelfRoute('/documents/versions/save', ['POST'], async (request) => {
    const body = await readBody(request)
    return service.saveVersion(typeof body?.id === 'string' ? body.id : '')
  })
  shelfRoute('/documents/versions/rollback', ['POST'], async (request) => {
    const body = await readBody(request)
    return service.rollbackVersion(typeof body?.id === 'string' ? body.id : '', typeof body?.versionId === 'string' ? body.versionId : '')
  })
  shelfRoute('/documents/ai-turns', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const body = await readBody(request)
      return service.putAiTurn(typeof body?.id === 'string' ? body.id : '', body)
    }
    const rows = service.listAiTurns(queryOf(request).get('id') ?? '')
    return { aiTurns: rows, count: rows.length }
  })
  shelfRoute('/documents/ai-turns/apply', ['POST'], async (request) => {
    const body = await readBody(request)
    return service.applyAiTurn(typeof body?.id === 'string' ? body.id : '', typeof body?.turnId === 'string' ? body.turnId : '',
      body && typeof body === 'object' ? { updatedAt: body.updatedAt ?? body.expectedUpdatedAt } : null)
  })
  shelfRoute('/documents/ai-turns/clear', ['POST'], async (request) => {
    const body = await readBody(request)
    return service.clearAiTurn(typeof body?.id === 'string' ? body.id : '', typeof body?.turnId === 'string' ? body.turnId : '')
  })

  // ---- evidence catalogs ----
  shelfRoute('/evidence-catalogs', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') return service.saveCatalog(await readBody(request))
    const rows = service.listCatalogs(queryOf(request).get('caseId') ?? '')
    return { catalogs: rows, count: rows.length }
  })
  shelfRoute('/evidence-catalogs/get', ['GET', 'HEAD'], async (request) => service.getCatalog(queryOf(request).get('id') ?? ''))

  // ---- 审计随迁只读面 ----
  shelfRoute('/audit-events', ['GET', 'HEAD'], async (request) => {
    const query=queryOf(request)
    const events=service.listAuditEvents({kind:query.get('kind')?.trim(),subject:query.get('subject')?.trim(),
      limit:query.get('limit')??undefined,before:query.get('before'),beforeId:query.get('beforeId')})
    return { events, count: events.length }
  })

  // ---- 批5-02 W7 交付深检 ----
  shelfRoute('/delivery-check', ['POST'], async (request) => service.deliveryCheck(await readBody(request)))
  // ---- P12-W22（A0699/A0709）：模板来源 provenance 与声明式保密标签 ----
  shelfRoute('/provenance', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const body = await readBody(request)
      return service.registerProvenance(body?.templateId ?? body?.template_id ?? '', body?.provenance ?? body ?? {})
    }
    const id = queryOf(request).get('templateId') ?? queryOf(request).get('template_id') ?? ''
    return { ok: true, templateId: id, provenance: service.getProvenance(id) }
  })
  shelfRoute('/work-product-header', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const body = await readBody(request)
      return service.applyWorkProductHeader(body?.docId ?? body?.doc_id ?? '', body ?? {})
    }
    const id = queryOf(request).get('docId') ?? queryOf(request).get('doc_id') ?? ''
    return { ok: true, docId: id, header: service.getWorkProductHeader(id) }
  })
  // ---- P10-W58（A0707）：输出去向检查三要素 ----
  shelfRoute('/export-destination', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const body = await readBody(request)
      return service.saveExportDestination(body?.docId ?? body?.doc_id ?? '', body ?? {})
    }
    const id = queryOf(request).get('docId') ?? queryOf(request).get('doc_id') ?? ''
    return { ok: true, docId: id, destination: service.getExportDestination(id) }
  })
}
