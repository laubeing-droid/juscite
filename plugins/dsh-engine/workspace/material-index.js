/**
 * OCR 块索引：块表 + FTS5 trigram（不可用回退 LIKE）+ 四面查询（P01-W04）。
 */
import { DatabaseSync } from 'node:sqlite'
import { err } from './materials-lib/mat-common.js'
import { deleteMaterial, indexStats, rebuildMaterial, upsertBlocks } from './materials-lib/idx-write.js'
import { getBlockWithContext as queryContext, getBlocksByFile as queryByFile, getBlocksByIds as queryByIds, searchCase as querySearch } from './materials-lib/idx-query.js'

/**
 * @param {DatabaseSync|string} dbOrPath 现开 SQLite 连接或独立 material-index.db 路径
 */
export function createMaterialIndex(dbOrPath) {
  const ownsDb = typeof dbOrPath === 'string'
  const db = ownsDb ? new DatabaseSync(dbOrPath) : dbOrPath
  if (!db || typeof db.prepare !== 'function') err('material_index_unavailable', '块索引数据库未配置')
  db.exec('PRAGMA busy_timeout=3000')
  db.exec(`CREATE TABLE IF NOT EXISTS ocr_blocks (
    block_id TEXT PRIMARY KEY, case_id TEXT NOT NULL, fid TEXT NOT NULL, revision TEXT NOT NULL,
    ocr_version TEXT NOT NULL, origin TEXT NOT NULL DEFAULT 'ocr', page INTEGER NOT NULL,
    seq INTEGER NOT NULL, bbox_json TEXT, text TEXT NOT NULL, confidence REAL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`)
  db.exec('CREATE INDEX IF NOT EXISTS ocr_blocks_scope_idx ON ocr_blocks(case_id, fid, revision, page, seq)')
  db.exec('CREATE INDEX IF NOT EXISTS ocr_blocks_version_idx ON ocr_blocks(fid, revision, ocr_version, origin)')
  let ftsMode = 'fts5-trigram', ftsWarning = null
  try {
    db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS ocr_blocks_fts USING fts5(text, block_id UNINDEXED, fid UNINDEXED, case_id UNINDEXED, tokenize='trigram')")
  } catch (error) {
    ftsMode = 'like-fallback'
    ftsWarning = 'FTS5 trigram 不可用，搜索回退 LIKE：' + String(error?.message ?? error)
  }
  const ctx = { db, ftsMode, ftsWarning }
  return {
    db,
    upsertBlocks: (input) => upsertBlocks(ctx, input),
    deleteMaterial: (input) => deleteMaterial(ctx, input),
    rebuildMaterial: (input) => rebuildMaterial(ctx, input),
    getBlocksByFile: (query) => queryByFile(ctx, query),
    getBlocksByIds: (query) => queryByIds(ctx, query),
    getBlockWithContext: (query) => queryContext(ctx, query),
    searchCase: (query) => querySearch(ctx, query),
    stats: () => indexStats(ctx),
    get fts() { return ftsMode },
    get warning() { return ftsWarning },
    close() { if (ownsDb) db.close() },
  }
}

export const getBlocksByFile = (index, query) => index.getBlocksByFile(query)
export const getBlocksByIds = (index, query) => index.getBlocksByIds(query)
export const getBlockWithContext = (index, query) => index.getBlockWithContext(query)
export const searchCase = (index, query) => index.searchCase(query)
