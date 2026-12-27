import { dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { ensureDirSync, sha256Hex } from '../lib/shared.js'
import { absOf, normalizeRelForLibrary, wsError } from './files-common.js'

export function openLibraryDb(dataDir) {
  if (!dataDir) return null
  try {
    const libraryPath = join(dataDir, 'workspace-data', 'file-library.sqlite')
    ensureDirSync(dirname(libraryPath))
    const db = new DatabaseSync(libraryPath)
    db.exec(`PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS file_library(
        file_id TEXT PRIMARY KEY, case_id TEXT NOT NULL, doc_id TEXT, source_id TEXT,
        current_path TEXT NOT NULL, deleted_at INTEGER, updated_at INTEGER NOT NULL,
        cloud_status TEXT NOT NULL DEFAULT 'local', cloud_receipt TEXT);
      CREATE INDEX IF NOT EXISTS idx_file_library_case_path ON file_library(case_id,current_path);
      CREATE INDEX IF NOT EXISTS idx_file_library_case_doc ON file_library(case_id,doc_id);
      CREATE INDEX IF NOT EXISTS idx_file_library_case_source ON file_library(case_id,source_id);
      CREATE TABLE IF NOT EXISTS update_diagnostics(
        id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, stage TEXT NOT NULL,
        message TEXT, source TEXT NOT NULL DEFAULT 'updater', created_at INTEGER NOT NULL);`)
    return db
  } catch {
    return null
  }
}

function libraryRow(r) {
  if (!r) return null
  return {
    fileId: r.file_id, caseId: r.case_id, docId: r.doc_id ?? null, sourceId: r.source_id ?? null,
    currentPath: r.current_path, deletedAt: r.deleted_at ?? null, updatedAt: r.updated_at,
    cloudStatus: r.cloud_status ?? 'local', cloudReceipt: r.cloud_receipt ? JSON.parse(r.cloud_receipt) : null,
  }
}

function requireLibrary(state) {
  if (!state.libraryDb) throw wsError('file_library_unavailable', '文件库关联表未配置（dataDir 缺失）', 503)
  return state.libraryDb
}

export function registerFileLink(state, caseId, input = {}) {
  const db = requireLibrary(state)
  caseId = String(caseId ?? input.caseId ?? '').trim()
  if (!caseId) throw wsError('case_required', '缺少案件 id', 400)
  const currentPath = normalizeRelForLibrary(input.path ?? input.currentPath ?? input.current_path ?? '')
  if (!currentPath) throw wsError('path_required', '缺少文件路径', 400)
  const docId = input.docId ?? input.doc_id ?? null
  const sourceId = input.sourceId ?? input.source_id ?? docId ?? null
  const fileId = String(input.fileId ?? input.file_id ?? ('file-' + sha256Hex(Buffer.from([caseId, docId ?? '', sourceId ?? '', currentPath].join('|'))).slice(0, 16)))
  const existing = libraryRow(db.prepare('SELECT * FROM file_library WHERE file_id=?').get(fileId))
  if (existing && existing.caseId !== caseId) throw wsError('file_library_scope_mismatch', '文件 ID 属于另一案件，不能跨案改绑', 409)
  const now = Date.now()
  if (existing) db.prepare('UPDATE file_library SET doc_id=?,source_id=?,current_path=?,deleted_at=NULL,updated_at=? WHERE file_id=?').run(docId, sourceId, currentPath, now, fileId)
  else db.prepare('INSERT INTO file_library(file_id,case_id,doc_id,source_id,current_path,deleted_at,updated_at) VALUES(?,?,?,?,?,NULL,?)').run(fileId, caseId, docId, sourceId, currentPath, now)
  return { ok: true, link: libraryRow(db.prepare('SELECT * FROM file_library WHERE file_id=?').get(fileId)) }
}

export function listFileLinks(state, caseId, { includeDeleted = false } = {}) {
  const db = requireLibrary(state)
  const rows = db.prepare('SELECT * FROM file_library WHERE case_id=? ORDER BY updated_at DESC,file_id').all(String(caseId ?? ''))
  return { links: rows.map(libraryRow).filter((row) => includeDeleted || row.deletedAt === null) }
}

export function resolveFileLink(state, caseId, query = {}) {
  const db = requireLibrary(state)
  const cid = String(caseId ?? '')
  const key = (a, b) => query[a] ?? query[b]
  let row = null
  if (key('fileId', 'file_id')) row = db.prepare('SELECT * FROM file_library WHERE case_id=? AND file_id=?').get(cid, String(key('fileId', 'file_id')))
  else if (key('docId', 'doc_id')) row = db.prepare('SELECT * FROM file_library WHERE case_id=? AND doc_id=? ORDER BY updated_at DESC').get(cid, String(key('docId', 'doc_id')))
  else if (key('sourceId', 'source_id')) row = db.prepare('SELECT * FROM file_library WHERE case_id=? AND source_id=? ORDER BY updated_at DESC').get(cid, String(key('sourceId', 'source_id')))
  const link = libraryRow(row)
  if (!link) return { found: false, state: 'missing', code: 'file_library_missing' }
  if (link.deletedAt !== null) return { found: true, state: 'deleted', code: 'file_deleted', link }
  let abs = null, exists = false
  try { abs = absOf(state.readWorkspacePath(cid).root, link.currentPath); exists = existsSync(abs) } catch { exists = false }
  return {
    found: true, state: exists ? 'available' : 'file_missing', ...(exists ? { abs } : { code: 'file_missing' }),
    link, currentPath: link.currentPath, cloudStatus: link.cloudStatus,
    note: link.cloudStatus === 'synced' ? '云端回执仅作状态显示，不替代本地材料本体' : '未完成上传前不显示同步完成',
  }
}

export function recordCloudReceipt(state, caseId, fileId, receipt = {}) {
  const db = requireLibrary(state)
  const cid = String(caseId ?? ''), fid = String(fileId ?? '')
  if (!db.prepare('SELECT * FROM file_library WHERE case_id=? AND file_id=?').get(cid, fid)) {
    throw wsError('file_library_missing', '找不到该文件关联', 404)
  }
  const completed = receipt?.completed === true || receipt?.ok === true || receipt?.status === 'completed'
  const status = completed ? 'synced' : (receipt?.status === 'pending' ? 'pending' : 'local')
  db.prepare('UPDATE file_library SET cloud_status=?,cloud_receipt=?,updated_at=? WHERE case_id=? AND file_id=?')
    .run(status, JSON.stringify(receipt ?? {}), Date.now(), cid, fid)
  return { ok: true, cloudStatus: status, link: libraryRow(db.prepare('SELECT * FROM file_library WHERE file_id=?').get(fid)) }
}

export function updateLibraryPath(state, caseId, fromRel, toRel) {
  if (!state.libraryDb) return 0
  const from = normalizeRelForLibrary(fromRel), to = normalizeRelForLibrary(toRel), now = Date.now()
  if (!from || !to) return 0
  let n = 0
  for (const row of state.libraryDb.prepare('SELECT file_id,current_path FROM file_library WHERE case_id=? AND deleted_at IS NULL').all(caseId)) {
    if (row.current_path === from || row.current_path.startsWith(from + '/')) {
      state.libraryDb.prepare('UPDATE file_library SET current_path=?,updated_at=? WHERE file_id=?').run(to + row.current_path.slice(from.length), now, row.file_id)
      n += 1
    }
  }
  return n
}

export function markLibraryDeleted(state, caseId, relPath) {
  if (!state.libraryDb) return 0
  const target = normalizeRelForLibrary(relPath), now = Date.now()
  let n = 0
  for (const row of state.libraryDb.prepare('SELECT file_id,current_path FROM file_library WHERE case_id=? AND deleted_at IS NULL').all(caseId)) {
    if (row.current_path === target || row.current_path.startsWith(target + '/')) {
      state.libraryDb.prepare('UPDATE file_library SET deleted_at=?,updated_at=? WHERE file_id=?').run(now, now, row.file_id)
      n += 1
    }
  }
  return n
}

export function recordUpdateDiagnostic(state, event = {}) {
  const db = requireLibrary(state)
  const code = String(event.code ?? event.failureCode ?? 'update_failed')
  const stage = String(event.stage ?? 'unknown')
  const message = typeof event.message === 'string' ? event.message.slice(0, 2000) : null
  const source = typeof event.source === 'string' && event.source ? event.source : 'updater'
  const createdAt = Date.now()
  const info = db.prepare('INSERT INTO update_diagnostics(code,stage,message,source,created_at) VALUES(?,?,?,?,?)').run(code, stage, message, source, createdAt)
  return { id: Number(info.lastInsertRowid), code, stage, message, source, createdAt }
}

export function listUpdateDiagnostics(state, limit = 50) {
  if (!state.libraryDb) return []
  return state.libraryDb.prepare('SELECT id,code,stage,message,source,created_at AS createdAt FROM update_diagnostics ORDER BY id DESC LIMIT ?')
    .all(Math.min(Math.max(Number(limit) || 50, 1), 200))
}
