import { err, nowIso } from './mat-common.js'

export const normalizeInt = (value, name, { min = 0, fallback } = {}) => {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < min) err('material_block_query_invalid', `${name} 不是合法整数`)
  return n
}

const normalizeBbox = (bbox) => {
  if (bbox === undefined || bbox === null) return null
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    err('material_block_invalid', 'bbox 必须是 4 个有限数字')
  }
  return JSON.stringify(bbox)
}

const normalizeConfidence = (value) => {
  if (value === undefined || value === null) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export function toDto(row) {
  return {
    blockId: row.block_id, fid: row.fid, fileId: row.fid, caseId: row.case_id,
    revision: row.revision, ocrVersion: row.ocr_version, origin: row.origin, source: row.origin,
    page: row.page, seq: row.seq, bbox: row.bbox_json ? JSON.parse(row.bbox_json) : null,
    text: row.text, confidence: row.confidence, createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

export function deleteFtsRows(ctx, blockIds) {
  if (ctx.ftsMode !== 'fts5-trigram') return
  const remove = ctx.db.prepare('DELETE FROM ocr_blocks_fts WHERE block_id = ?')
  for (const id of blockIds) remove.run(id)
}

export function insertFtsRow(ctx, blockId, fid, caseId, text) {
  if (ctx.ftsMode !== 'fts5-trigram') return
  ctx.db.prepare('INSERT INTO ocr_blocks_fts(text, block_id, fid, case_id) VALUES (?, ?, ?, ?)').run(text, blockId, fid, caseId)
}

export function runTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = fn()
    db.exec('COMMIT')
    return value
  } catch (error) {
    try { db.exec('ROLLBACK') } catch { /* 回滚失败保留原异常 */ }
    throw error
  }
}

function normalizeBlockList(input, fid, revision, ocrVersion, defaultOrigin) {
  return input.blocks.map((block, index) => {
    if (!block || typeof block !== 'object') err('material_block_invalid', '块条目无效')
    const page = Number(block.page)
    if (!Number.isSafeInteger(page) || page < 1) err('material_block_invalid', '块页码必须是正整数')
    const seq = block.seq === undefined || block.seq === null ? index : Number(block.seq)
    if (!Number.isSafeInteger(seq) || seq < 0) err('material_block_invalid', '块序号必须是非负整数')
    if (typeof block.text !== 'string') err('material_block_invalid', '块文字必须是字符串')
    const origin = typeof block.origin === 'string' && block.origin ? block.origin : defaultOrigin
    const blockId = typeof block.blockId === 'string' && block.blockId
      ? block.blockId
      : (typeof block.block_id === 'string' && block.block_id ? block.block_id
        : `${fid}:${revision}:${ocrVersion}:${origin}:${page}:${seq}`)
    return { blockId, page, seq, origin, bboxJson: normalizeBbox(block.bbox), text: block.text, confidence: normalizeConfidence(block.confidence) }
  })
}

export function upsertBlocks(ctx, input) {
  if (!input || typeof input !== 'object') err('material_block_invalid', '缺少块索引参数')
  const { caseId, fid, revision } = input
  if (typeof caseId !== 'string' || !caseId) err('material_case_required', '缺少案件 id')
  if (typeof fid !== 'string' || !fid) err('material_block_invalid', '缺少材料 FID')
  if (typeof revision !== 'string' || !revision) err('material_block_invalid', '缺少材料版本 revision')
  if (!Array.isArray(input.blocks)) err('material_block_invalid', 'blocks 必须是数组')
  const ocrVersion = typeof input.ocrVersion === 'string' && input.ocrVersion ? input.ocrVersion : (input.ocr_version || 'ocr-v1')
  const defaultOrigin = typeof input.origin === 'string' && input.origin ? input.origin : 'ocr'
  const replace = input.replace !== false
  const stamp = nowIso()
  const blocks = normalizeBlockList(input, fid, revision, ocrVersion, defaultOrigin)
  return runTransaction(ctx.db, () => {
    let replaced = 0
    if (replace) {
      const old = ctx.db.prepare('SELECT block_id FROM ocr_blocks WHERE case_id = ? AND fid = ? AND revision = ? AND ocr_version = ? AND origin = ?')
        .all(caseId, fid, revision, ocrVersion, defaultOrigin)
      replaced = old.length
      deleteFtsRows(ctx, old.map((r) => r.block_id))
      ctx.db.prepare('DELETE FROM ocr_blocks WHERE case_id = ? AND fid = ? AND revision = ? AND ocr_version = ? AND origin = ?')
        .run(caseId, fid, revision, ocrVersion, defaultOrigin)
    }
    const lookup = ctx.db.prepare('SELECT case_id, fid FROM ocr_blocks WHERE block_id = ?')
    const deleteOne = ctx.db.prepare('DELETE FROM ocr_blocks WHERE block_id = ?')
    const insert = ctx.db.prepare(`INSERT INTO ocr_blocks
      (block_id, case_id, fid, revision, ocr_version, origin, page, seq, bbox_json, text, confidence, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    for (const block of blocks) {
      const existing = lookup.get(block.blockId)
      if (existing && (existing.case_id !== caseId || existing.fid !== fid)) err('material_block_id_conflict', 'blockID 已被其他材料占用', 409)
      if (existing) { deleteFtsRows(ctx, [block.blockId]); deleteOne.run(block.blockId) }
      insert.run(block.blockId, caseId, fid, revision, ocrVersion, block.origin, block.page, block.seq, block.bboxJson, block.text, block.confidence, stamp, stamp)
      insertFtsRow(ctx, block.blockId, fid, caseId, block.text)
    }
    return { ok: true, count: blocks.length, replaced, ocrVersion, origin: defaultOrigin, fts: ctx.ftsMode, ...(ctx.ftsWarning ? { warning: ctx.ftsWarning } : {}) }
  })
}

export function deleteMaterial(ctx, input = {}) {
  const { caseId, fid } = input
  if (typeof caseId !== 'string' || !caseId) err('material_case_required', '缺少案件 id')
  if (typeof fid !== 'string' || !fid) err('material_block_invalid', '缺少材料 FID')
  const revision = typeof input.revision === 'string' && input.revision ? input.revision : null
  return runTransaction(ctx.db, () => {
    const clauses = ['case_id = ?', 'fid = ?'], params = [caseId, fid]
    if (revision) { clauses.push('revision = ?'); params.push(revision) }
    const where = clauses.join(' AND ')
    const old = ctx.db.prepare(`SELECT block_id FROM ocr_blocks WHERE ${where}`).all(...params)
    deleteFtsRows(ctx, old.map((r) => r.block_id))
    const result = ctx.db.prepare(`DELETE FROM ocr_blocks WHERE ${where}`).run(...params)
    return { ok: true, removed: Number(result.changes ?? old.length) }
  })
}

export function rebuildMaterial(ctx, input = {}) {
  const { caseId, fid, revision } = input
  if (typeof caseId !== 'string' || !caseId) err('material_case_required', '缺少案件 id')
  if (typeof fid !== 'string' || !fid) err('material_block_invalid', '缺少材料 FID')
  if (typeof revision !== 'string' || !revision) err('material_block_invalid', '缺少材料版本 revision')
  if (!Array.isArray(input.projections)) err('material_block_invalid', 'projections 必须是数组')
  const before = ctx.db.prepare('SELECT COUNT(*) AS count FROM ocr_blocks WHERE case_id = ? AND fid = ? AND revision = ?').get(caseId, fid, revision)
  deleteMaterial(ctx, { caseId, fid, revision })
  const results = []
  try {
    for (const p of input.projections) {
      if (!p || !Array.isArray(p.blocks)) err('material_block_invalid', '重建投影无效')
      results.push(upsertBlocks(ctx, {
        caseId, fid, revision, ocrVersion: p.ocrVersion || p.ocr_version || 'ocr-v1',
        origin: p.origin || 'ocr', blocks: p.blocks, replace: true,
      }))
    }
  } catch (error) {
    deleteMaterial(ctx, { caseId, fid, revision })
    throw error
  }
  return { ok: true, removed: Number(before?.count ?? 0), projections: results.length, results }
}

export function indexStats(ctx) {
  const blocks = Number(ctx.db.prepare('SELECT COUNT(*) AS count FROM ocr_blocks').get()?.count ?? 0)
  const materialVersions = Number(ctx.db.prepare("SELECT COUNT(DISTINCT case_id || ':' || fid || ':' || revision) AS count FROM ocr_blocks").get()?.count ?? 0)
  return { blocks, materialVersions, fts: ctx.ftsMode, warning: ctx.ftsWarning }
}
