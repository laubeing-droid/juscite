import { randomUUID } from 'node:crypto'
import { str, nowIso, parseJson, parseJsonObject, parseJsonArray } from '../shared/utils.js'
import { annotationError, readableDoc, resolveRevision } from './common.js'

const LINK_SPACE = /[\s\u0000-\u001f\u007f]+/g
const LINK_DENY_SCHEMES = new Set(['javascript', 'data', 'file', 'vbscript'])
const REVIEW_DECISIONS = { accept: 'accept', approve: 'accept', correct: 'correct', reposition: 'correct', drop: 'drop', reject: 'drop' }

function parseInternalLink(probe, context) {
  let documentId = str(context.documentId ?? context.document_id)
  let page = context.page === undefined || context.page === null ? 1 : Number(context.page)
  let entityId = str(context.entityId ?? context.entity_id ?? context.entity)
  const applyQuery = (query) => {
    for (const pair of String(query ?? '').split('&')) {
      if (!pair) continue
      const [rawKey, rawValue = ''] = pair.split('=')
      let key, value
      try { key = decodeURIComponent(rawKey).toLowerCase(); value = decodeURIComponent(rawValue) } catch { continue }
      if (key === 'page') page = Number(value)
      else if (key === 'entityid' || key === 'entity_id' || key === 'entity') entityId = value
    }
  }
  const internal = /^(?:doc|document):([^?#]+)(?:\?(.*))?$/i.exec(probe)
  if (internal) { documentId = decodeURIComponent(internal[1]); applyQuery(internal[2] ?? '') }
  else if (/^(?:slot|page):/i.test(probe)) {
    const [pagePart, queryPart] = probe.replace(/^(?:slot|page):/i, '').split('?')
    page = Number(pagePart.replace(/^page=/i, '')); applyQuery(queryPart ?? '')
  } else if (probe.startsWith('/documents/')) {
    const hashIndex = probe.indexOf('#'), beforeHash = hashIndex >= 0 ? probe.slice(0, hashIndex) : probe, afterHash = hashIndex >= 0 ? probe.slice(hashIndex + 1) : ''
    const qIdx = beforeHash.indexOf('?'), pathPart = qIdx >= 0 ? beforeHash.slice(0, qIdx) : beforeHash
    const id = pathPart.slice('/documents/'.length).replace(/\/+$/, '')
    if (id) documentId = decodeURIComponent(id)
    applyQuery([qIdx >= 0 ? beforeHash.slice(qIdx + 1) : '', afterHash].filter(Boolean).join('&'))
  } else if (/^[#?]/.test(probe)) applyQuery(probe.slice(1))
  else throw annotationError('annotation_link_invalid', '链接地址不在允许表内（仅 http/https 与站内深链）', 400)
  if (!documentId) throw annotationError('annotation_link_invalid', '站内深链缺少 documentId', 400)
  if (!Number.isSafeInteger(page) || page < 1) throw annotationError('annotation_link_invalid', '站内深链页码无效：page 需为 1 起整数', 400)
  return { documentId, page, entityId }
}

/** 写入边界链接校验（A0372，OpenContracts OC_URL 允许表）。 */
export function validateLinkUrl(raw, context = {}) {
  if (typeof raw !== 'string' || raw.trim() === '') throw annotationError('annotation_link_invalid', '链接地址不能为空', 400)
  const trimmed = raw.trim(), probe = trimmed.replace(LINK_SPACE, '')
  if (probe.startsWith('//') || probe.startsWith('\\\\') || probe.startsWith('/\\') || probe.startsWith('\\/')) {
    throw annotationError('annotation_link_protocol_relative', '不允许协议相对链接（// 开头）', 400)
  }
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(probe)
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase()
    if (LINK_DENY_SCHEMES.has(scheme)) throw annotationError('annotation_link_scheme_forbidden', `不允许 ${scheme}: 链接`, 400)
    if (scheme === 'http' || scheme === 'https') {
      let parsed
      try { parsed = new URL(trimmed) } catch { throw annotationError('annotation_link_invalid', '链接地址格式无效', 400) }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw annotationError('annotation_link_scheme_forbidden', '链接协议不在允许表内', 400)
      return { ok: true, kind: 'external', href: parsed.href, raw: trimmed }
    }
    if (!/^(?:doc|document|slot|page)$/i.test(scheme)) throw annotationError('annotation_link_scheme_forbidden', `链接协议 ${scheme}: 不在允许表内（仅 http/https 与站内深链）`, 400)
  }
  const { documentId, page, entityId } = parseInternalLink(probe, context)
  const href = 'juscite://docs/slot?documentId=' + encodeURIComponent(documentId) + '&page=' + page + (entityId ? '&entityId=' + encodeURIComponent(entityId) : '')
  return { ok: true, kind: 'internal', href, raw: trimmed, target: { documentId, page, ...(entityId ? { entityId } : {}) } }
}

function validSpanRange(pages, tokenIndices) {
  for (const page of pages) if (!Number.isSafeInteger(page) || page < 1) return false
  for (const token of tokenIndices) {
    if (Number.isSafeInteger(token)) { if (token < 0) return false; continue }
    if (!token || typeof token !== 'object' || !Number.isSafeInteger(token.page) || token.page < 1) return false
    if (token.start !== undefined && (!Number.isSafeInteger(token.start) || token.start < 0)) return false
    if (token.end !== undefined && (!Number.isSafeInteger(token.end) || token.end < 0)) return false
    if (token.start !== undefined && token.end !== undefined && token.end < token.start) return false
  }
  return true
}

function initSpansSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_annotation_spans (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, revision INTEGER NOT NULL,
      parse_version TEXT NOT NULL DEFAULT 'default', annotation_id TEXT NOT NULL,
      pages_json TEXT NOT NULL DEFAULT '[]', token_indices_json TEXT NOT NULL DEFAULT '[]', bounds_json TEXT NOT NULL DEFAULT '[]',
      raw_text TEXT NOT NULL DEFAULT '', link_url TEXT NOT NULL DEFAULT '', link_kind TEXT NOT NULL DEFAULT '',
      parent_id TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT 'annotation', data_json TEXT NOT NULL DEFAULT '{}',
      modalities_json TEXT NOT NULL DEFAULT '["text"]', source TEXT NOT NULL DEFAULT 'human',
      creator TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_annotation_spans_key ON doc_annotation_spans(document_id, revision, parse_version, annotation_id);
    CREATE INDEX IF NOT EXISTS idx_doc_annotation_spans_doc ON doc_annotation_spans(document_id, revision);
    CREATE TABLE IF NOT EXISTS doc_annotation_reviews (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, source_id TEXT NOT NULL, target_id TEXT NOT NULL,
      expected_revision INTEGER NOT NULL, decision TEXT NOT NULL CHECK (decision IN ('accept','correct','drop')),
      actor TEXT NOT NULL, decided_at TEXT NOT NULL, corrected_json TEXT NOT NULL DEFAULT 'null', successor_id TEXT NOT NULL DEFAULT ''
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_annotation_reviews_once ON doc_annotation_reviews(document_id, target_id, expected_revision);`)
}

function spanRowView(db, row) {
  const rev = db.prepare('SELECT * FROM doc_annotation_reviews WHERE document_id = ? AND target_id = ? AND expected_revision = ? ORDER BY decided_at DESC, id LIMIT 1')
    .get(row.document_id, row.annotation_id, Number(row.revision))
  return {
    id: row.id, documentId: row.document_id, revision: Number(row.revision), parseVersion: row.parse_version,
    annotationId: row.annotation_id, pages: parseJsonArray(row.pages_json), tokenIndices: parseJsonArray(row.token_indices_json),
    bounds: parseJsonArray(row.bounds_json), rawText: row.raw_text, linkURL: row.link_url || '', linkKind: row.link_kind || '',
    parentId: row.parent_id || '', type: row.type, data: parseJsonObject(row.data_json),
    modalities: parseJsonArray(row.modalities_json).length ? parseJsonArray(row.modalities_json) : ['text'],
    source: row.source, creator: row.creator || '', createdAt: row.created_at, updatedAt: row.updated_at,
    review: rev ? { decision: rev.decision, actor: rev.actor, decided_at: rev.decided_at, corrected: parseJson(rev.corrected_json, null) } : null,
  }
}

function validateSpanCreateInput(document, input, annotationId) {
  const boundsRaw = input.bounds ?? input.bboxes ?? (input.bbox !== undefined ? [input.bbox] : [])
  const bounds = Array.isArray(boundsRaw) ? boundsRaw : [boundsRaw]
  for (const b of bounds) {
    if (b === null || b === undefined) continue
    const nums = Array.isArray(b) ? b.map(Number) : (typeof b === 'object' ? [b.left ?? b.x0, b.top ?? b.y0, b.right ?? b.x1, b.bottom ?? b.y1].map(Number) : [Number(b)])
    if (nums.some((n) => !Number.isFinite(n))) throw annotationError('annotation_bounds_invalid', `标注 ${annotationId} 的 bounds 含非数字坐标（不落像素，仅存页坐标）`, 400)
  }
  let pagesRaw = input.pages
  if (pagesRaw === undefined) {
    const fromBounds = bounds.map((b) => (b && typeof b === 'object' && !Array.isArray(b) ? Number(b.page) : NaN)).filter(Number.isSafeInteger)
    pagesRaw = fromBounds.length ? fromBounds : (input.page !== undefined ? [Number(input.page)] : [])
  }
  const pages = Array.isArray(pagesRaw) ? pagesRaw.map(Number) : [Number(pagesRaw)]
  const tokenIndices = Array.isArray(input.tokenIndices ?? input.token_indices ?? []) ? (input.tokenIndices ?? input.token_indices ?? []) : []
  if (!validSpanRange(pages, tokenIndices)) throw annotationError('annotation_range_invalid', `标注 ${annotationId} 的页面/token 范围无效（pages 为 1 起整数，token 索引非负）`, 400)
  const linkInput = input.linkURL ?? input.link_url ?? input.linkUrl
  const link = typeof linkInput === 'string' && linkInput.trim() !== ''
    ? validateLinkUrl(linkInput, { documentId: document.id, page: pages.length ? pages[0] : (input.page ?? 1), entityId: input.entityId ?? input.entity_id })
    : null
  const parentId = str(input.parentId ?? input.parent_id ?? input.parent)
  if (parentId !== '' && parentId === annotationId) throw annotationError('annotation_parent_invalid', '标注不能以自身为父级', 400)
  return { bounds, pages, tokenIndices, link, parentId }
}

function createSpanOp(db, docs, input = {}) {
  const document = readableDoc(docs, input.documentId ?? input.document_id)
  const revision = resolveRevision(db, document, input.revision)
  if (revision !== Number(document.revision)) throw annotationError('annotation_revision_readonly', '新标注只登记在文书当前版本；历史版本只读', 409)
  const annotationId = str(input.annotationId ?? input.annotation_id) || `span-${randomUUID()}`
  const parseVersion = str(input.parseVersion ?? input.parse_version) || 'default'
  const rawText = typeof (input.rawText ?? input.raw_text) === 'string' ? (input.rawText ?? input.raw_text) : ''
  const { bounds, pages, tokenIndices, link, parentId } = validateSpanCreateInput(document, input, annotationId)
  const now = nowIso()
  const data = input.data && typeof input.data === 'object' && !Array.isArray(input.data) ? { ...input.data } : {}
  if (link) data.link = { kind: link.kind, href: link.href, raw: link.raw, ...(link.target ? { target: link.target } : {}) }
  try {
    db.prepare(`INSERT INTO doc_annotation_spans (id, document_id, revision, parse_version, annotation_id, pages_json, token_indices_json, bounds_json, raw_text, link_url, link_kind, parent_id, type, data_json, modalities_json, source, creator, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      `dsp-${randomUUID()}`, document.id, revision, parseVersion, annotationId,
      JSON.stringify(pages), JSON.stringify(tokenIndices), JSON.stringify(bounds), rawText,
      link?.href || '', link?.kind || '', parentId, str(input.type ?? input.annotationType) || 'annotation',
      JSON.stringify(data), JSON.stringify(Array.isArray(input.modalities) ? input.modalities : ['text']),
      str(input.source) || 'human', str(input.creator ?? input.actor), now, now,
    )
  } catch (error) {
    if (String(error?.message || '').includes('UNIQUE')) throw annotationError('annotation_duplicate', `同版本同解析批次已存在标注 ${annotationId}`, 409)
    throw error
  }
  const row = db.prepare('SELECT * FROM doc_annotation_spans WHERE document_id = ? AND revision = ? AND parse_version = ? AND annotation_id = ?').get(document.id, revision, parseVersion, annotationId)
  return { ok: true, annotation: spanRowView(db, row) }
}

function buildCorrection(input, target) {
  const currentPages = parseJsonArray(target.pages_json), currentTokens = parseJsonArray(target.token_indices_json), currentBounds = parseJsonArray(target.bounds_json)
  const page = input.page === undefined ? Number(currentPages[0] ?? 1) : Number(input.page)
  const nextTokens = (input.tokenIndices ?? input.token_indices) === undefined ? currentTokens : (input.tokenIndices ?? input.token_indices)
  const nextPages = input.page === undefined ? currentPages : [page]
  if (!Number.isSafeInteger(page) || page < 1 || !Array.isArray(nextTokens) || !validSpanRange(nextPages.length ? nextPages : [page], nextTokens)) {
    throw annotationError('annotation_range_invalid', '人工改位须给出有效页面/token 范围', 400)
  }
  const bounds = input.bounds ?? (input.bbox !== undefined ? [input.bbox] : undefined)
  let nextBounds = bounds === undefined ? currentBounds : bounds
  if (bounds !== undefined) {
    const list = Array.isArray(nextBounds) ? nextBounds : [nextBounds]
    const check = list.flatMap((b) => Array.isArray(b) ? b.map(Number) : [Number(b.left), Number(b.top), Number(b.right), Number(b.bottom)])
    if (check.some((n) => !Number.isFinite(n))) throw annotationError('annotation_range_invalid', '人工改位 bounds 须为有限数字坐标', 400)
    nextBounds = list
  }
  return { corrected: { page, tokenIndices: nextTokens, bounds: nextBounds }, nextPages }
}

function reviewDecisionOp(db, docs, input = {}) {
  const document = readableDoc(docs, input.documentId ?? input.document_id)
  const actor = str(input.actor ?? input.reviewer)
  if (!actor) throw annotationError('annotation_actor_required', '审决需要有权 actor', 400)
  const decision = REVIEW_DECISIONS[str(input.decision).toLowerCase()]
  if (!decision) throw annotationError('annotation_decision_invalid', '审决动作须为 accept/correct/drop', 400)
  const expectedRevision = Number(input.expectedRevision ?? input.expected_revision), currentRevision = Number(document.revision)
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw annotationError('annotation_revision_not_found', '预期版本号无效', 400)
  if (expectedRevision !== currentRevision) throw annotationError('annotation_review_conflict', `旧窗口审决冲突：预期 r${expectedRevision}，当前 r${currentRevision}；未写入，本地草稿保留`, 409)
  const sourceId = str(input.sourceId ?? input.source_id), targetId = str(input.targetId ?? input.target_id)
  if (!sourceId || !targetId) throw annotationError('annotation_review_invalid', '审决需要 sourceId 与 targetId', 400)
  if (db.prepare('SELECT id FROM doc_annotation_reviews WHERE document_id = ? AND target_id = ? AND expected_revision = ?').get(document.id, targetId, expectedRevision)) {
    throw annotationError('annotation_review_conflict', `该标的本版本 r${expectedRevision} 已审决，重复/并发审决冲突；未覆盖既有结果`, 409)
  }
  const target = db.prepare('SELECT * FROM doc_annotation_spans WHERE document_id = ? AND revision = ? AND annotation_id = ? ORDER BY created_at, id LIMIT 1').get(document.id, expectedRevision, targetId)
  if (decision !== 'drop' && !target) throw annotationError('annotation_review_target_missing', `当前版本没有审决目标标注 ${targetId}（缺失提议只能丢弃）`, 404)
  const corr = decision === 'correct' ? buildCorrection(input, target) : null
  const reviewId = `dar-${randomUUID()}`, decidedAt = nowIso()
  let successorId = target ? target.id : ''
  db.exec('SAVEPOINT annotation_review')
  try {
    if (decision === 'correct') db.prepare('UPDATE doc_annotation_spans SET pages_json = ?, token_indices_json = ?, bounds_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(corr.nextPages), JSON.stringify(corr.corrected.tokenIndices), JSON.stringify(corr.corrected.bounds), decidedAt, target.id)
    if (decision === 'drop' && target) { db.prepare('DELETE FROM doc_annotation_spans WHERE id = ?').run(target.id); successorId = '' }
    db.prepare(`INSERT INTO doc_annotation_reviews (id, document_id, source_id, target_id, expected_revision, decision, actor, decided_at, corrected_json, successor_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(reviewId, document.id, sourceId, targetId, expectedRevision, decision, actor, decidedAt, JSON.stringify(corr?.corrected ?? null), successorId)
    db.exec('RELEASE annotation_review')
  } catch (error) {
    try { db.exec('ROLLBACK TO annotation_review') } catch {}
    try { db.exec('RELEASE annotation_review') } catch {}
    if (String(error?.message || '').includes('UNIQUE')) throw annotationError('annotation_review_conflict', '并发审决冲突：该标的本版本已被审决；未覆盖既有结果', 409)
    throw error
  }
  const row = db.prepare('SELECT * FROM doc_annotation_reviews WHERE id = ?').get(reviewId)
  const refreshed = successorId ? db.prepare('SELECT * FROM doc_annotation_spans WHERE id = ?').get(successorId) : null
  return {
    ok: true,
    review: { id: row.id, documentId: row.document_id, sourceId: row.source_id, targetId: row.target_id, expectedRevision: Number(row.expected_revision), decision: row.decision, actor: row.actor, decidedAt: row.decided_at, corrected: parseJson(row.corrected_json, null), successorId: row.successor_id || null },
    annotation: refreshed ? spanRowView(db, refreshed) : null,
  }
}

/** A0385/A0372/A0391 服务：多页 token-span 标注读写、链接写入边界校验与版本审决。 */
export function createAnnotationSpans({ db, docs }) {
  initSpansSchema(db)
  return {
    listAnnotations: (input = {}) => {
      const document = readableDoc(docs, input.documentId ?? input.document_id)
      const revision = resolveRevision(db, document, input.revision)
      const pv = str(input.parseVersion ?? input.parse_version)
      const rows = pv === ''
        ? db.prepare('SELECT * FROM doc_annotation_spans WHERE document_id = ? AND revision = ? ORDER BY created_at, id').all(document.id, revision)
        : db.prepare('SELECT * FROM doc_annotation_spans WHERE document_id = ? AND revision = ? AND parse_version = ? ORDER BY created_at, id').all(document.id, revision, pv)
      return { ok: true, document_id: document.id, revision, items: rows.map((r) => spanRowView(db, r)) }
    },
    createAnnotation: (input) => createSpanOp(db, docs, input),
    reviewDecision: (input) => reviewDecisionOp(db, docs, input),
    reviewLog: (input = {}) => {
      const document = readableDoc(docs, input.documentId ?? input.document_id), targetId = str(input.targetId ?? input.target_id)
      const rows = targetId === ''
        ? db.prepare('SELECT * FROM doc_annotation_reviews WHERE document_id = ? ORDER BY decided_at DESC, id').all(document.id)
        : db.prepare('SELECT * FROM doc_annotation_reviews WHERE document_id = ? AND target_id = ? ORDER BY decided_at DESC, id').all(document.id, targetId)
      return {
        ok: true, document_id: document.id,
        items: rows.map((r) => ({ id: r.id, sourceId: r.source_id, targetId: r.target_id, expectedRevision: Number(r.expected_revision), decision: r.decision, actor: r.actor, decidedAt: r.decided_at, corrected: parseJson(r.corrected_json, null), successorId: r.successor_id || null })),
      }
    },
  }
}
