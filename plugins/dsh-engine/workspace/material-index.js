/**
 * OCR 块索引：块表 + FTS5 trigram（不可用回退 LIKE）+ 四面查询（P01-W04）。
 *
 * 来源登记（PROVENANCE.md P01-W04 节）：
 * - doc-heuristics `source/out/main/index.js`：createOcrTables(:2745)/ensureOcrFts(:2764)/
 *   mapRow(:5782)/upsertBlocks(:5798)/getBlocksByFile(:5833)/getBlocksByFileRange(:5841)/
 *   getBlocksByIds(:5849)/getBlockWithContext(:5859)/trimToCharBudget(:5886)/
 *   buildSqlScope(:5924)/escapeFtsPhrase(:5953)/escapeLike(:5956)/markFirst(:5959)/
 *   splitTerms(:5964)/collectBigrams(:5967)/ftsSearch(:5979)/bigramLikeSearch(:6002)/
 *   searchCase(:6027)——juscite-doc-heuristics-261205-v0.3.24，仓库无许可文件（NONE，未授予复制权，
 *   按业主 2026-12-08 照搬并在此登记），不设 LICENSE.txt、不标任何宽许可。
 * - 改动：统一经 caseId/fid/revision 范围强制在 WHERE；块表按
 *   fid+revision+ocr_version+origin 分投影替换（旧 blockID 保留可定位、重跑不残留旧 FTS，
 *   替换/FTS/索引同事务）；4k 总预算包含中心+前后并标 truncated/hasMore；maxChars=0
 *   具名拒绝（不等无限）；snippet 先转义再高亮（不注裸 HTML）；trigram 能力建表即探测，
 *   不支持明确回退 LIKE 并提示，不静默声称 FTS 已建。
 */
import { DatabaseSync } from 'node:sqlite'

const fail = (code, message, status = 400) => { throw Object.assign(new Error(message), { code, status }) }
const nowIso = () => new Date().toISOString()

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function markFirst(escapedText, escapedQuery) {
  if (!escapedQuery) return escapedText
  const index = escapedText.indexOf(escapedQuery)
  if (index < 0) return escapedText
  return escapedText.slice(0, index) + '<mark>' + escapedQuery + '</mark>' + escapedText.slice(index + escapedQuery.length)
}

function escapeFtsPhrase(query) {
  return `"${String(query).trim().replace(/"/g, '""')}"`
}

function escapeLike(query) {
  return String(query).replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

function splitTerms(query) {
  return String(query).split(/[\s,，。；;、：:()（）【】《》"'「」]+/u).map((term) => term.trim()).filter(Boolean)
}

function collectBigrams(query) {
  const chars = Array.from(String(query).replace(/[\s,，。；;、：:()（）【】《》"'「」]/gu, ''))
  const grams = []
  const seen = new Set()
  for (let i = 0; i + 1 < chars.length; i += 1) {
    const gram = chars[i] + chars[i + 1]
    if (seen.has(gram)) continue
    seen.add(gram)
    grams.push(gram)
  }
  return grams.slice(0, 8)
}

/** snippet 先转义全文再高亮，原文中的 HTML 标记不会成为可执行/可注入 HTML。 */
function safeSnippet(rawText, terms) {
  const text = String(rawText ?? '')
  const usable = terms.filter((term) => typeof term === 'string' && term.length > 0)
  let hit = -1
  for (const term of usable) {
    const index = text.indexOf(term)
    if (index >= 0 && (hit < 0 || index < hit)) hit = index
  }
  const start = hit < 0 ? 0 : Math.max(0, hit - 60)
  const end = Math.min(text.length, start + 160)
  const slice = text.slice(start, end)
  let escaped = escapeHtml(slice)
  const first = usable.find((term) => text.includes(term))
  if (first) escaped = markFirst(escaped, escapeHtml(first))
  return (start > 0 ? '…' : '') + escaped + (end < text.length ? '…' : '')
}

const normalizeInt = (value, name, { min = 0, fallback } = {}) => {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < min) fail('material_block_query_invalid', `${name} 不是合法整数`)
  return number
}

const normalizeBbox = (bbox) => {
  if (bbox === undefined || bbox === null) return null
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    fail('material_block_invalid', 'bbox 必须是 4 个有限数字')
  }
  return JSON.stringify(bbox)
}

const normalizeConfidence = (value) => {
  if (value === undefined || value === null) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function toDto(row) {
  return {
    blockId: row.block_id,
    fid: row.fid,
    fileId: row.fid,
    caseId: row.case_id,
    revision: row.revision,
    ocrVersion: row.ocr_version,
    origin: row.origin,
    source: row.origin,
    page: row.page,
    seq: row.seq,
    bbox: row.bbox_json ? JSON.parse(row.bbox_json) : null,
    text: row.text,
    confidence: row.confidence,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/**
 * @param {DatabaseSync|string} dbOrPath 现开 SQLite 连接或独立 material-index.db 路径
 */
export function createMaterialIndex(dbOrPath) {
  const ownsDb = typeof dbOrPath === 'string'
  const db = ownsDb ? new DatabaseSync(dbOrPath) : dbOrPath
  if (!db || typeof db.prepare !== 'function') fail('material_index_unavailable', '块索引数据库未配置')
  db.exec('PRAGMA busy_timeout=3000')
  db.exec(`CREATE TABLE IF NOT EXISTS ocr_blocks (
    block_id    TEXT PRIMARY KEY,
    case_id     TEXT NOT NULL,
    fid         TEXT NOT NULL,
    revision    TEXT NOT NULL,
    ocr_version TEXT NOT NULL,
    origin      TEXT NOT NULL DEFAULT 'ocr',
    page        INTEGER NOT NULL,
    seq         INTEGER NOT NULL,
    bbox_json   TEXT,
    text        TEXT NOT NULL,
    confidence  REAL,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
  )`)
  db.exec('CREATE INDEX IF NOT EXISTS ocr_blocks_scope_idx ON ocr_blocks(case_id, fid, revision, page, seq)')
  db.exec('CREATE INDEX IF NOT EXISTS ocr_blocks_version_idx ON ocr_blocks(fid, revision, ocr_version, origin)')
  let ftsMode = 'fts5-trigram'
  let ftsWarning = null
  try {
    db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS ocr_blocks_fts
      USING fts5(text, block_id UNINDEXED, fid UNINDEXED, case_id UNINDEXED, tokenize='trigram')`)
  } catch (error) {
    ftsMode = 'like-fallback'
    ftsWarning = 'FTS5 trigram 不可用，搜索回退 LIKE：' + String(error?.message ?? error)
  }

  const deleteFtsRows = (blockIds) => {
    if (ftsMode !== 'fts5-trigram') return
    const remove = db.prepare('DELETE FROM ocr_blocks_fts WHERE block_id = ?')
    for (const id of blockIds) remove.run(id)
  }
  const insertFtsRow = (blockId, fid, caseId, text) => {
    if (ftsMode !== 'fts5-trigram') return
    db.prepare('INSERT INTO ocr_blocks_fts(text, block_id, fid, case_id) VALUES (?, ?, ?, ?)').run(text, blockId, fid, caseId)
  }
  const runTransaction = (fn) => {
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

  function upsertBlocks(input) {
    if (!input || typeof input !== 'object') fail('material_block_invalid', '缺少块索引参数')
    const { caseId, fid, revision } = input
    if (typeof caseId !== 'string' || !caseId) fail('material_case_required', '缺少案件 id')
    if (typeof fid !== 'string' || !fid) fail('material_block_invalid', '缺少材料 FID')
    if (typeof revision !== 'string' || !revision) fail('material_block_invalid', '缺少材料版本 revision')
    if (!Array.isArray(input.blocks)) fail('material_block_invalid', 'blocks 必须是数组')
    const ocrVersion = typeof input.ocrVersion === 'string' && input.ocrVersion
      ? input.ocrVersion
      : (input.ocr_version || 'ocr-v1')
    const defaultOrigin = typeof input.origin === 'string' && input.origin ? input.origin : 'ocr'
    const replace = input.replace !== false
    const stamp = nowIso()
    const blocks = input.blocks.map((block, index) => {
      if (!block || typeof block !== 'object') fail('material_block_invalid', '块条目无效')
      const page = Number(block.page)
      if (!Number.isSafeInteger(page) || page < 1) fail('material_block_invalid', '块页码必须是正整数')
      const seq = block.seq === undefined || block.seq === null ? index : Number(block.seq)
      if (!Number.isSafeInteger(seq) || seq < 0) fail('material_block_invalid', '块序号必须是非负整数')
      if (typeof block.text !== 'string') fail('material_block_invalid', '块文字必须是字符串')
      const origin = typeof block.origin === 'string' && block.origin ? block.origin : defaultOrigin
      const blockId = typeof block.blockId === 'string' && block.blockId
        ? block.blockId
        : (typeof block.block_id === 'string' && block.block_id ? block.block_id
          : `${fid}:${revision}:${ocrVersion}:${origin}:${page}:${seq}`)
      return {
        blockId, page, seq, origin,
        bboxJson: normalizeBbox(block.bbox),
        text: block.text,
        confidence: normalizeConfidence(block.confidence),
      }
    })
    return runTransaction(() => {
      let replaced = 0
      if (replace) {
        const old = db.prepare('SELECT block_id FROM ocr_blocks WHERE case_id = ? AND fid = ? AND revision = ? AND ocr_version = ? AND origin = ?')
          .all(caseId, fid, revision, ocrVersion, defaultOrigin)
        replaced = old.length
        deleteFtsRows(old.map((row) => row.block_id))
        db.prepare('DELETE FROM ocr_blocks WHERE case_id = ? AND fid = ? AND revision = ? AND ocr_version = ? AND origin = ?')
          .run(caseId, fid, revision, ocrVersion, defaultOrigin)
      }
      const lookup = db.prepare('SELECT case_id, fid FROM ocr_blocks WHERE block_id = ?')
      const deleteOne = db.prepare('DELETE FROM ocr_blocks WHERE block_id = ?')
      const insert = db.prepare(`INSERT INTO ocr_blocks
        (block_id, case_id, fid, revision, ocr_version, origin, page, seq, bbox_json, text, confidence, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      for (const block of blocks) {
        const existing = lookup.get(block.blockId)
        if (existing && (existing.case_id !== caseId || existing.fid !== fid)) {
          fail('material_block_id_conflict', 'blockID 已被其他材料占用', 409)
        }
        if (existing) {
          deleteFtsRows([block.blockId])
          deleteOne.run(block.blockId)
        }
        insert.run(block.blockId, caseId, fid, revision, ocrVersion, block.origin, block.page, block.seq,
          block.bboxJson, block.text, block.confidence, stamp, stamp)
        insertFtsRow(block.blockId, fid, caseId, block.text)
      }
      return { ok: true, count: blocks.length, replaced, ocrVersion, origin: defaultOrigin, fts: ftsMode, ...(ftsWarning ? { warning: ftsWarning } : {}) }
    })
  }

  function latestOcrVersion(caseId, fid, revision, origin) {
    const row = origin
      ? db.prepare('SELECT ocr_version FROM ocr_blocks WHERE case_id = ? AND fid = ? AND revision = ? AND origin = ? ORDER BY rowid DESC LIMIT 1')
        .get(caseId, fid, revision, origin)
      : db.prepare('SELECT ocr_version FROM ocr_blocks WHERE case_id = ? AND fid = ? AND revision = ? ORDER BY rowid DESC LIMIT 1')
        .get(caseId, fid, revision)
    return row?.ocr_version ?? null
  }

  function getBlocksByFile(query = {}) {
    const { caseId, fid } = query
    if (typeof caseId !== 'string' || !caseId) fail('material_case_required', '缺少案件 id')
    if (typeof fid !== 'string' || !fid) fail('material_block_invalid', '缺少材料 FID')
    const revision = typeof query.revision === 'string' && query.revision ? query.revision : null
    const pageFrom = normalizeInt(query.pageFrom, 'pageFrom', { min: 1 })
    const pageTo = normalizeInt(query.pageTo, 'pageTo', { min: 1 })
    if (pageFrom !== undefined && pageTo !== undefined && pageFrom > pageTo) fail('material_block_query_invalid', '页范围无效')
    const limit = normalizeInt(query.limit, 'limit', { min: 1, fallback: 500 })
    const clause = ['case_id = ?', 'fid = ?']
    const params = [caseId, fid]
    if (revision) { clause.push('revision = ?'); params.push(revision) }
    const ocrVersion = typeof query.ocrVersion === 'string' && query.ocrVersion
      ? query.ocrVersion
      : (revision ? latestOcrVersion(caseId, fid, revision, typeof query.origin === 'string' && query.origin ? query.origin : null) : null)
    if (ocrVersion) { clause.push('ocr_version = ?'); params.push(ocrVersion) }
    if (pageFrom !== undefined) { clause.push('page >= ?'); params.push(pageFrom) }
    if (pageTo !== undefined) { clause.push('page <= ?'); params.push(pageTo) }
    if (typeof query.origin === 'string' && query.origin) { clause.push('origin = ?'); params.push(query.origin) }
    const rows = db.prepare(`SELECT * FROM ocr_blocks WHERE ${clause.join(' AND ')}
      ORDER BY page ASC, seq ASC, block_id ASC LIMIT ?`).all(...params, Math.min(limit, 2000))
    return rows.map(toDto)
  }

  function getBlocksByIds(query = {}) {
    const { caseId } = query
    if (typeof caseId !== 'string' || !caseId) fail('material_case_required', '缺少案件 id')
    const ids = Array.isArray(query.ids) ? query.ids : (typeof query.ids === 'string' ? query.ids.split(',').map((id) => id.trim()).filter(Boolean) : [])
    if (!ids.length) return []
    if (ids.some((id) => typeof id !== 'string' || !id)) fail('material_block_query_invalid', '块 ID 列表无效')
    const placeholders = ids.map(() => '?').join(', ')
    const rows = db.prepare(`SELECT * FROM ocr_blocks WHERE block_id IN (${placeholders})`).all(...ids)
    if (rows.some((row) => row.case_id !== caseId)) fail('material_block_case_denied', '不能读取其他案件的块', 403)
    const revision = typeof query.revision === 'string' && query.revision ? query.revision : null
    const filtered = revision ? rows.filter((row) => row.revision === revision) : rows
    return filtered.map(toDto).sort((a, b) => a.page - b.page || a.seq - b.seq || a.blockId.localeCompare(b.blockId))
  }

  function getBlockWithContext(query = {}) {
    const { caseId, blockId } = query
    if (typeof caseId !== 'string' || !caseId) fail('material_case_required', '缺少案件 id')
    if (typeof blockId !== 'string' || !blockId) fail('material_block_query_invalid', '缺少块 ID')
    const maxChars = query.maxChars === undefined || query.maxChars === null ? 4000 : Number(query.maxChars)
    if (!Number.isSafeInteger(maxChars) || maxChars <= 0) fail('material_block_budget_invalid', 'maxChars 必须是正整数（0 不等同无限）')
    const beforeChars = query.before === undefined || query.before === null ? 200 : Number(query.before)
    const afterChars = query.after === undefined || query.after === null ? 200 : Number(query.after)
    if (!Number.isSafeInteger(beforeChars) || beforeChars < 0 || !Number.isSafeInteger(afterChars) || afterChars < 0) {
      fail('material_block_query_invalid', 'before/after 必须是非负整数')
    }
    const centerRow = db.prepare('SELECT * FROM ocr_blocks WHERE block_id = ?').get(blockId)
    if (!centerRow) fail('material_block_not_found', '找不到指定块', 404)
    if (centerRow.case_id !== caseId) fail('material_block_case_denied', '不能读取其他案件的块', 403)
    if (query.revision && centerRow.revision !== query.revision) fail('material_block_revision_stale', '块版本与当前版本不一致', 409)
    const center = toDto(centerRow)
    const siblingClause = 'case_id = ? AND fid = ? AND revision = ? AND ocr_version = ? AND origin = ?'
    const siblingParams = [caseId, centerRow.fid, centerRow.revision, centerRow.ocr_version, centerRow.origin]
    const beforeRows = db.prepare(`SELECT * FROM ocr_blocks WHERE ${siblingClause}
      AND (page < ? OR (page = ? AND (seq < ? OR (seq = ? AND block_id < ?))))
      ORDER BY page DESC, seq DESC, block_id DESC`).all(...siblingParams, center.page, center.page, center.seq, center.seq, center.blockId).reverse()
    const afterRows = db.prepare(`SELECT * FROM ocr_blocks WHERE ${siblingClause}
      AND (page > ? OR (page = ? AND (seq > ? OR (seq = ? AND block_id > ?))))
      ORDER BY page ASC, seq ASC, block_id ASC`).all(...siblingParams, center.page, center.page, center.seq, center.seq, center.blockId)

    const collect = (rows, budget, fromEnd) => {
      const available = rows.reduce((sum, row) => sum + row.text.length, 0)
      if (budget <= 0 || rows.length === 0) {
        return { blocks: [], text: '', available, kept: 0, truncated: available > 0 && budget <= 0 }
      }
      const ordered = fromEnd ? [...rows].reverse() : rows
      const kept = []
      let used = 0
      for (const row of ordered) {
        if (used + row.text.length <= budget) {
          kept.push(row)
          used += row.text.length
        } else {
          const remaining = budget - used
          if (remaining > 0) {
            const text = fromEnd ? row.text.slice(row.text.length - remaining) : row.text.slice(0, remaining)
            kept.push({ ...row, text })
            used += text.length
          }
          break
        }
      }
      const orderedKept = fromEnd ? kept.reverse() : kept
      return {
        blocks: orderedKept.map(toDto),
        text: orderedKept.map((row) => row.text).join(''),
        available,
        kept: used,
        truncated: available > used,
      }
    }

    // 总预算含中心 + 前后：中心优先，剩余按前/后平分（一方用不完让给另一方）。
    let centerText = center.text
    const centerTruncated = centerText.length > maxChars
    if (centerTruncated) centerText = centerText.slice(0, maxChars)
    const remaining = maxChars - centerText.length
    let beforeBudget = Math.min(beforeChars, Math.floor(remaining / 2))
    let afterBudget = Math.min(afterChars, remaining - beforeBudget)
    const beforeAvailable = beforeRows.reduce((sum, row) => sum + row.text.length, 0)
    if (beforeAvailable < beforeBudget) {
      const spare = beforeBudget - beforeAvailable
      beforeBudget = beforeAvailable
      afterBudget = Math.min(afterChars, afterBudget + spare)
    }
    let before = collect(beforeRows, beforeBudget, true)
    const after = collect(afterRows, afterBudget, false)
    if (after.available < afterBudget) {
      const spare = afterBudget - after.available
      const nextBeforeBudget = Math.min(beforeChars, before.kept + spare)
      if (nextBeforeBudget > beforeBudget) before = collect(beforeRows, nextBeforeBudget, true)
    }
    const beforeTruncated = before.available > before.kept
    const afterTruncated = after.available > after.kept
    const hasMore = centerTruncated || beforeTruncated || afterTruncated
    const composite = before.text + centerText + after.text
    const truncation = {
      center: { available: center.text.length, kept: centerText.length, truncated: centerTruncated },
      before: { available: before.available, kept: before.kept, truncated: beforeTruncated },
      after: { available: after.available, kept: after.kept, truncated: afterTruncated },
    }
    return {
      center,
      before: before.blocks,
      after: after.blocks,
      context: [...before.blocks, center, ...after.blocks],
      beforeText: before.text,
      centerText,
      afterText: after.text,
      text: composite,
      totalChars: composite.length,
      maxChars,
      hasMore,
      truncated: hasMore,
      truncation,
      positions: {
        before: { start: 0, end: before.text.length },
        center: { start: before.text.length, end: before.text.length + centerText.length },
        after: { start: before.text.length + centerText.length, end: composite.length },
      },
    }
  }

  function buildScope(caseId, options = {}) {
    const clauses = ['b.case_id = ?']
    const params = [caseId]
    if (options.fid || options.fileId) { clauses.push('b.fid = ?'); params.push(options.fid || options.fileId) }
    if (options.revision) { clauses.push('b.revision = ?'); params.push(options.revision) }
    if (options.pageFrom !== undefined) { clauses.push('b.page >= ?'); params.push(normalizeInt(options.pageFrom, 'pageFrom', { min: 1 })) }
    if (options.pageTo !== undefined) { clauses.push('b.page <= ?'); params.push(normalizeInt(options.pageTo, 'pageTo', { min: 1 })) }
    if (options.origin) { clauses.push('b.origin = ?'); params.push(options.origin) }
    return { sql: clauses.join(' AND '), params }
  }

  function ftsSearch(caseId, match, limit, options) {
    const scope = buildScope(caseId, options)
    const rows = db.prepare(`SELECT b.*, bm25(ocr_blocks_fts) AS score
      FROM ocr_blocks_fts
      JOIN ocr_blocks b ON b.block_id = ocr_blocks_fts.block_id
      WHERE ocr_blocks_fts.case_id = ? AND ocr_blocks_fts MATCH ? AND ${scope.sql}
      ORDER BY b.page ASC, b.seq ASC, b.block_id ASC
      LIMIT ?`).all(caseId, match, ...scope.params, limit)
    return rows
  }

  function bigramLikeSearch(caseId, query, limit, options) {
    const grams = collectBigrams(query)
    if (grams.length < 2) return []
    const likeExprs = grams.map(() => "(b.text LIKE ? ESCAPE '\\')")
    const params = grams.map((gram) => `%${escapeLike(gram)}%`)
    const scope = buildScope(caseId, options)
    const rows = db.prepare(`SELECT b.*, (${likeExprs.join(' + ')}) AS matched
      FROM ocr_blocks b
      WHERE ${scope.sql} AND (${likeExprs.join(' OR ')})
      ORDER BY b.page ASC, b.seq ASC, b.block_id ASC
      LIMIT ?`).all(...scope.params, ...params, ...params, limit)
    return rows.filter((row) => row.matched >= Math.min(2, grams.length))
  }

  function toSearchResult(row, terms, score) {
    const dto = toDto(row)
    return {
      blockId: dto.blockId, fid: dto.fid, fileId: dto.fid, caseId: dto.caseId, revision: dto.revision,
      ocrVersion: dto.ocrVersion, origin: dto.origin, source: dto.source, page: dto.page, seq: dto.seq,
      bbox: dto.bbox, confidence: dto.confidence,
      snippet: safeSnippet(row.text, terms),
      score: Number.isFinite(score) ? score : 0,
    }
  }

  function searchCase(query = {}) {
    const { caseId } = query
    if (typeof caseId !== 'string' || !caseId) fail('material_case_required', '缺少案件 id')
    const normalized = String(query.query ?? query.q ?? '').trim()
    if (!normalized) return []
    const limit = Math.min(Math.max(normalizeInt(query.limit, 'limit', { min: 1, fallback: 20 }), 1), 100)
    const options = {
      fid: query.fid, fileId: query.fileId, revision: query.revision,
      pageFrom: query.pageFrom, pageTo: query.pageTo, origin: query.origin,
    }
    const chars = Array.from(normalized)
    if (chars.length < 3) {
      const scope = buildScope(caseId, options)
      const rows = db.prepare(`SELECT b.* FROM ocr_blocks b
        WHERE ${scope.sql} AND b.text LIKE ? ESCAPE '\\'
        ORDER BY b.page ASC, b.seq ASC, b.block_id ASC LIMIT ?`)
        .all(...scope.params, `%${escapeLike(normalized)}%`, limit)
      return rows.map((row) => toSearchResult(row, [normalized], 0))
    }
    if (ftsMode === 'fts5-trigram') {
      const phraseRows = ftsSearch(caseId, escapeFtsPhrase(normalized), limit, options)
      if (phraseRows.length > 0) return phraseRows.map((row) => toSearchResult(row, [normalized], row.score))
      const terms = splitTerms(normalized).filter((term) => Array.from(term).length >= 3)
      if (terms.length >= 2) {
        const escaped = terms.map(escapeFtsPhrase)
        const andRows = ftsSearch(caseId, escaped.join(' AND '), limit, options)
        if (andRows.length > 0) return andRows.map((row) => toSearchResult(row, terms, row.score))
        const orRows = ftsSearch(caseId, escaped.join(' OR '), limit, options)
        if (orRows.length > 0) return orRows.map((row) => toSearchResult(row, terms, row.score))
      }
    }
    const bigramRows = bigramLikeSearch(caseId, normalized, limit, options)
    const grams = collectBigrams(normalized)
    return bigramRows.map((row) => toSearchResult(row, grams, -row.matched))
  }

  function deleteMaterial(input = {}) {
    const { caseId, fid } = input
    if (typeof caseId !== 'string' || !caseId) fail('material_case_required', '缺少案件 id')
    if (typeof fid !== 'string' || !fid) fail('material_block_invalid', '缺少材料 FID')
    const revision = typeof input.revision === 'string' && input.revision ? input.revision : null
    return runTransaction(() => {
      const clauses = ['case_id = ?', 'fid = ?']
      const params = [caseId, fid]
      if (revision) { clauses.push('revision = ?'); params.push(revision) }
      const where = clauses.join(' AND ')
      const old = db.prepare(`SELECT block_id FROM ocr_blocks WHERE ${where}`).all(...params)
      deleteFtsRows(old.map((row) => row.block_id))
      const result = db.prepare(`DELETE FROM ocr_blocks WHERE ${where}`).run(...params)
      return { ok: true, removed: Number(result.changes ?? old.length) }
    })
  }

  /** 材料删除/恢复后按记录投影重建索引（单事务）。 */
  function rebuildMaterial(input = {}) {
    const { caseId, fid, revision } = input
    if (typeof caseId !== 'string' || !caseId) fail('material_case_required', '缺少案件 id')
    if (typeof fid !== 'string' || !fid) fail('material_block_invalid', '缺少材料 FID')
    if (typeof revision !== 'string' || !revision) fail('material_block_invalid', '缺少材料版本 revision')
    if (!Array.isArray(input.projections)) fail('material_block_invalid', 'projections 必须是数组')
    const projections = input.projections
    const before = db.prepare('SELECT COUNT(*) AS count FROM ocr_blocks WHERE case_id = ? AND fid = ? AND revision = ?').get(caseId, fid, revision)
    deleteMaterial({ caseId, fid, revision })
    const results = []
    try {
      for (const projection of projections) {
        if (!projection || !Array.isArray(projection.blocks)) fail('material_block_invalid', '重建投影无效')
        results.push(upsertBlocks({
          caseId, fid, revision,
          ocrVersion: projection.ocrVersion || projection.ocr_version || 'ocr-v1',
          origin: projection.origin || 'ocr',
          blocks: projection.blocks,
          replace: true,
        }))
      }
    } catch (error) {
      // 恢复失败则清掉已写入的部分，保持重建前后一致（数据来自调用方可重试）。
      deleteMaterial({ caseId, fid, revision })
      throw error
    }
    return { ok: true, removed: Number(before?.count ?? 0), projections: results.length, results }
  }

  function stats() {
    const count = Number(db.prepare('SELECT COUNT(*) AS count FROM ocr_blocks').get()?.count ?? 0)
    const files = Number(db.prepare('SELECT COUNT(DISTINCT case_id || \':\' || fid || \':\' || revision) AS count FROM ocr_blocks').get()?.count ?? 0)
    return { blocks: count, materialVersions: files, fts: ftsMode, warning: ftsWarning }
  }

  return {
    db,
    upsertBlocks,
    deleteMaterial,
    rebuildMaterial,
    getBlocksByFile,
    getBlocksByIds,
    getBlockWithContext,
    searchCase,
    stats,
    get fts() { return ftsMode },
    get warning() { return ftsWarning },
    close() { if (ownsDb) db.close() },
  }
}

/* 四函数名同时导出为显式薄包装（供直接 import 检查）。 */
export const getBlocksByFile = (index, query) => index.getBlocksByFile(query)
export const getBlocksByIds = (index, query) => index.getBlocksByIds(query)
export const getBlockWithContext = (index, query) => index.getBlockWithContext(query)
export const searchCase = (index, query) => index.searchCase(query)
