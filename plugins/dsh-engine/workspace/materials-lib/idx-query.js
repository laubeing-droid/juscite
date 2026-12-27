import { err } from './mat-common.js'
import { normalizeInt, toDto } from './idx-write.js'

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

function markFirst(escapedText, escapedQuery) {
  if (!escapedQuery) return escapedText
  const idx = escapedText.indexOf(escapedQuery)
  return idx < 0 ? escapedText : `${escapedText.slice(0, idx)}<mark>${escapedQuery}</mark>${escapedText.slice(idx + escapedQuery.length)}`
}

const escapeFtsPhrase = (q) => `"${String(q).trim().replace(/"/g, '""')}"`
const escapeLike = (q) => String(q).replace(/[\\%_]/g, (ch) => `\\${ch}`)
const splitTerms = (q) => String(q).split(/[\s,，。；;、：:()（）【】《》"'「」]+/u).map((t) => t.trim()).filter(Boolean)

function collectBigrams(query) {
  const chars = Array.from(String(query).replace(/[\s,，。；;、：:()（）【】《》"'「」]/gu, ''))
  const grams = [], seen = new Set()
  for (let i = 0; i + 1 < chars.length; i += 1) {
    const gram = chars[i] + chars[i + 1]
    if (!seen.has(gram)) { seen.add(gram); grams.push(gram) }
  }
  return grams.slice(0, 8)
}

function safeSnippet(rawText, terms) {
  const text = String(rawText ?? ''), usable = terms.filter((t) => typeof t === 'string' && t.length > 0)
  let hit = -1
  for (const term of usable) {
    const index = text.indexOf(term)
    if (index >= 0 && (hit < 0 || index < hit)) hit = index
  }
  const start = hit < 0 ? 0 : Math.max(0, hit - 60), end = Math.min(text.length, start + 160)
  let escaped = escapeHtml(text.slice(start, end))
  const first = usable.find((term) => text.includes(term))
  if (first) escaped = markFirst(escaped, escapeHtml(first))
  return (start > 0 ? '…' : '') + escaped + (end < text.length ? '…' : '')
}

function latestOcrVersion(db, caseId, fid, revision, origin) {
  const row = origin
    ? db.prepare('SELECT ocr_version FROM ocr_blocks WHERE case_id = ? AND fid = ? AND revision = ? AND origin = ? ORDER BY rowid DESC LIMIT 1').get(caseId, fid, revision, origin)
    : db.prepare('SELECT ocr_version FROM ocr_blocks WHERE case_id = ? AND fid = ? AND revision = ? ORDER BY rowid DESC LIMIT 1').get(caseId, fid, revision)
  return row?.ocr_version ?? null
}

export function getBlocksByFile(ctx, query = {}) {
  const { caseId, fid } = query
  if (typeof caseId !== 'string' || !caseId) err('material_case_required', '缺少案件 id')
  if (typeof fid !== 'string' || !fid) err('material_block_invalid', '缺少材料 FID')
  const revision = typeof query.revision === 'string' && query.revision ? query.revision : null
  const pageFrom = normalizeInt(query.pageFrom, 'pageFrom', { min: 1 })
  const pageTo = normalizeInt(query.pageTo, 'pageTo', { min: 1 })
  if (pageFrom !== undefined && pageTo !== undefined && pageFrom > pageTo) err('material_block_query_invalid', '页范围无效')
  const limit = normalizeInt(query.limit, 'limit', { min: 1, fallback: 500 })
  const clause = ['case_id = ?', 'fid = ?'], params = [caseId, fid]
  if (revision) { clause.push('revision = ?'); params.push(revision) }
  const origin = typeof query.origin === 'string' && query.origin ? query.origin : null
  const ocrVersion = typeof query.ocrVersion === 'string' && query.ocrVersion
    ? query.ocrVersion : (revision ? latestOcrVersion(ctx.db, caseId, fid, revision, origin) : null)
  if (ocrVersion) { clause.push('ocr_version = ?'); params.push(ocrVersion) }
  if (pageFrom !== undefined) { clause.push('page >= ?'); params.push(pageFrom) }
  if (pageTo !== undefined) { clause.push('page <= ?'); params.push(pageTo) }
  if (origin) { clause.push('origin = ?'); params.push(origin) }
  return ctx.db.prepare(`SELECT * FROM ocr_blocks WHERE ${clause.join(' AND ')} ORDER BY page ASC, seq ASC, block_id ASC LIMIT ?`)
    .all(...params, Math.min(limit, 2000)).map(toDto)
}

export function getBlocksByIds(ctx, query = {}) {
  const { caseId } = query
  if (typeof caseId !== 'string' || !caseId) err('material_case_required', '缺少案件 id')
  const ids = Array.isArray(query.ids) ? query.ids : (typeof query.ids === 'string' ? query.ids.split(',').map((id) => id.trim()).filter(Boolean) : [])
  if (!ids.length) return []
  if (ids.some((id) => typeof id !== 'string' || !id)) err('material_block_query_invalid', '块 ID 列表无效')
  const rows = ctx.db.prepare(`SELECT * FROM ocr_blocks WHERE block_id IN (${ids.map(() => '?').join(', ')})`).all(...ids)
  if (rows.some((row) => row.case_id !== caseId)) err('material_block_case_denied', '不能读取其他案件的块', 403)
  const revision = typeof query.revision === 'string' && query.revision ? query.revision : null
  return (revision ? rows.filter((r) => r.revision === revision) : rows)
    .map(toDto).sort((a, b) => a.page - b.page || a.seq - b.seq || a.blockId.localeCompare(b.blockId))
}

function collectContextRows(rows, budget, fromEnd) {
  const available = rows.reduce((sum, row) => sum + row.text.length, 0)
  if (budget <= 0 || rows.length === 0) return { blocks: [], text: '', available, kept: 0, truncated: available > 0 && budget <= 0 }
  const ordered = fromEnd ? [...rows].reverse() : rows, kept = []
  let used = 0
  for (const row of ordered) {
    if (used + row.text.length <= budget) { kept.push(row); used += row.text.length; continue }
    const remaining = budget - used
    if (remaining > 0) {
      const text = fromEnd ? row.text.slice(row.text.length - remaining) : row.text.slice(0, remaining)
      kept.push({ ...row, text })
      used += text.length
    }
    break
  }
  const orderedKept = fromEnd ? kept.reverse() : kept
  return { blocks: orderedKept.map(toDto), text: orderedKept.map((r) => r.text).join(''), available, kept: used, truncated: available > used }
}

function assembleContextBudget(center, beforeRows, afterRows, maxChars, beforeChars, afterChars) {
  const centerTruncated = center.text.length > maxChars
  const centerText = centerTruncated ? center.text.slice(0, maxChars) : center.text
  const remaining = maxChars - centerText.length
  let beforeBudget = Math.min(beforeChars, Math.floor(remaining / 2))
  let afterBudget = Math.min(afterChars, remaining - beforeBudget)
  const beforeAvailable = beforeRows.reduce((s, r) => s + r.text.length, 0)
  if (beforeAvailable < beforeBudget) { afterBudget = Math.min(afterChars, afterBudget + beforeBudget - beforeAvailable); beforeBudget = beforeAvailable }
  let before = collectContextRows(beforeRows, beforeBudget, true)
  const after = collectContextRows(afterRows, afterBudget, false)
  if (after.available < afterBudget) {
    const nextBefore = Math.min(beforeChars, before.kept + (afterBudget - after.available))
    if (nextBefore > beforeBudget) before = collectContextRows(beforeRows, nextBefore, true)
  }
  const beforeTruncated = before.available > before.kept, afterTruncated = after.available > after.kept
  const hasMore = centerTruncated || beforeTruncated || afterTruncated
  const composite = before.text + centerText + after.text
  return {
    center, before: before.blocks, after: after.blocks, context: [...before.blocks, center, ...after.blocks],
    beforeText: before.text, centerText, afterText: after.text, text: composite, totalChars: composite.length,
    maxChars, hasMore, truncated: hasMore,
    truncation: {
      center: { available: center.text.length, kept: centerText.length, truncated: centerTruncated },
      before: { available: before.available, kept: before.kept, truncated: beforeTruncated },
      after: { available: after.available, kept: after.kept, truncated: afterTruncated },
    },
    positions: {
      before: { start: 0, end: before.text.length },
      center: { start: before.text.length, end: before.text.length + centerText.length },
      after: { start: before.text.length + centerText.length, end: composite.length },
    },
  }
}

export function getBlockWithContext(ctx, query = {}) {
  const { caseId, blockId } = query
  if (typeof caseId !== 'string' || !caseId) err('material_case_required', '缺少案件 id')
  if (typeof blockId !== 'string' || !blockId) err('material_block_query_invalid', '缺少块 ID')
  const maxChars = query.maxChars == null ? 4000 : Number(query.maxChars)
  if (!Number.isSafeInteger(maxChars) || maxChars <= 0) err('material_block_budget_invalid', 'maxChars 必须是正整数（0 不等同无限）')
  const beforeChars = query.before == null ? 200 : Number(query.before)
  const afterChars = query.after == null ? 200 : Number(query.after)
  if (!Number.isSafeInteger(beforeChars) || beforeChars < 0 || !Number.isSafeInteger(afterChars) || afterChars < 0) {
    err('material_block_query_invalid', 'before/after 必须是非负整数')
  }
  const centerRow = ctx.db.prepare('SELECT * FROM ocr_blocks WHERE block_id = ?').get(blockId)
  if (!centerRow) err('material_block_not_found', '找不到指定块', 404)
  if (centerRow.case_id !== caseId) err('material_block_case_denied', '不能读取其他案件的块', 403)
  if (query.revision && centerRow.revision !== query.revision) err('material_block_revision_stale', '块版本与当前版本不一致', 409)
  const center = toDto(centerRow)
  const siblingClause = 'case_id = ? AND fid = ? AND revision = ? AND ocr_version = ? AND origin = ?'
  const sp = [caseId, centerRow.fid, centerRow.revision, centerRow.ocr_version, centerRow.origin]
  const beforeRows = ctx.db.prepare(`SELECT * FROM ocr_blocks WHERE ${siblingClause}
    AND (page < ? OR (page = ? AND (seq < ? OR (seq = ? AND block_id < ?))))
    ORDER BY page DESC, seq DESC, block_id DESC`).all(...sp, center.page, center.page, center.seq, center.seq, center.blockId).reverse()
  const afterRows = ctx.db.prepare(`SELECT * FROM ocr_blocks WHERE ${siblingClause}
    AND (page > ? OR (page = ? AND (seq > ? OR (seq = ? AND block_id > ?))))
    ORDER BY page ASC, seq ASC, block_id ASC`).all(...sp, center.page, center.page, center.seq, center.seq, center.blockId)
  return assembleContextBudget(center, beforeRows, afterRows, maxChars, beforeChars, afterChars)
}

function buildScope(caseId, options = {}) {
  const clauses = ['b.case_id = ?'], params = [caseId]
  if (options.fid || options.fileId) { clauses.push('b.fid = ?'); params.push(options.fid || options.fileId) }
  if (options.revision) { clauses.push('b.revision = ?'); params.push(options.revision) }
  if (options.pageFrom !== undefined) { clauses.push('b.page >= ?'); params.push(normalizeInt(options.pageFrom, 'pageFrom', { min: 1 })) }
  if (options.pageTo !== undefined) { clauses.push('b.page <= ?'); params.push(normalizeInt(options.pageTo, 'pageTo', { min: 1 })) }
  if (options.origin) { clauses.push('b.origin = ?'); params.push(options.origin) }
  return { sql: clauses.join(' AND '), params }
}

function toSearchResult(row, terms, score) {
  const dto = toDto(row)
  return {
    blockId: dto.blockId, fid: dto.fid, fileId: dto.fid, caseId: dto.caseId, revision: dto.revision,
    ocrVersion: dto.ocrVersion, origin: dto.origin, source: dto.source, page: dto.page, seq: dto.seq,
    bbox: dto.bbox, confidence: dto.confidence, snippet: safeSnippet(row.text, terms), score: Number.isFinite(score) ? score : 0,
  }
}

function ftsSearch(db, caseId, match, limit, options) {
  const scope = buildScope(caseId, options)
  return db.prepare(`SELECT b.*, bm25(ocr_blocks_fts) AS score FROM ocr_blocks_fts
    JOIN ocr_blocks b ON b.block_id = ocr_blocks_fts.block_id
    WHERE ocr_blocks_fts.case_id = ? AND ocr_blocks_fts MATCH ? AND ${scope.sql}
    ORDER BY b.page ASC, b.seq ASC, b.block_id ASC LIMIT ?`).all(caseId, match, ...scope.params, limit)
}

export function searchCase(ctx, query = {}) {
  const { caseId } = query
  if (typeof caseId !== 'string' || !caseId) err('material_case_required', '缺少案件 id')
  const normalized = String(query.query ?? query.q ?? '').trim()
  if (!normalized) return []
  const limit = Math.min(Math.max(normalizeInt(query.limit, 'limit', { min: 1, fallback: 20 }), 1), 100)
  const options = { fid: query.fid, fileId: query.fileId, revision: query.revision, pageFrom: query.pageFrom, pageTo: query.pageTo, origin: query.origin }
  if (Array.from(normalized).length < 3) {
    const scope = buildScope(caseId, options)
    return ctx.db.prepare(`SELECT b.* FROM ocr_blocks b WHERE ${scope.sql} AND b.text LIKE ? ESCAPE '\\' ORDER BY b.page ASC, b.seq ASC, b.block_id ASC LIMIT ?`)
      .all(...scope.params, `%${escapeLike(normalized)}%`, limit).map((row) => toSearchResult(row, [normalized], 0))
  }
  if (ctx.ftsMode === 'fts5-trigram') {
    const phraseRows = ftsSearch(ctx.db, caseId, escapeFtsPhrase(normalized), limit, options)
    if (phraseRows.length > 0) return phraseRows.map((r) => toSearchResult(r, [normalized], r.score))
    const terms = splitTerms(normalized).filter((t) => Array.from(t).length >= 3)
    if (terms.length >= 2) {
      const escaped = terms.map(escapeFtsPhrase)
      for (const joiner of [' AND ', ' OR ']) {
        const rows = ftsSearch(ctx.db, caseId, escaped.join(joiner), limit, options)
        if (rows.length > 0) return rows.map((r) => toSearchResult(r, terms, r.score))
      }
    }
  }
  const grams = collectBigrams(normalized)
  if (grams.length < 2) return []
  const likeExprs = grams.map(() => "(b.text LIKE ? ESCAPE '\\')"), params = grams.map((g) => `%${escapeLike(g)}%`)
  const scope = buildScope(caseId, options)
  const rows = ctx.db.prepare(`SELECT b.*, (${likeExprs.join(' + ')}) AS matched FROM ocr_blocks b
    WHERE ${scope.sql} AND (${likeExprs.join(' OR ')}) ORDER BY b.page ASC, b.seq ASC, b.block_id ASC LIMIT ?`)
    .all(...scope.params, ...params, ...params, limit)
  return rows.filter((r) => r.matched >= Math.min(2, grams.length)).map((r) => toSearchResult(r, grams, -r.matched))
}
