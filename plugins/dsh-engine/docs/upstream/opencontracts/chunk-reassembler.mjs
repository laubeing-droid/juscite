/**
 * 分块重组装（ChunkReassembler）与 compact 标注 JSON 编解码——纯 JS ESM。
 *
 * 来源（MIT，20261206_克隆）：OpenContracts
 *   - opencontractserver/pipeline/base/chunk_reassembler.py:1-353
 *     （_annotation_signature/_relationship_signature/offset_annotation/offset_relationship/
 *      ChunkReassembler.add_chunk/finalize/_dedupe_pages/_dedupe_annotations/
 *      _relink_and_dedupe_relationships/_report_residual_orphans）
 *   - opencontractserver/annotations/compact_json.py:71-500
 *     （encode_token_ranges/decode_token_ranges/is_compact_format/is_span_format/
 *      compact_annotation_json/expand_annotation_json/iter_page_annotations/
 *      offset_annotation_json/has_any_tokens）
 *   - constants/annotations.py:156-158（MAX_RANGE_SPAN=10_000 / MAX_TOTAL_TOKENS=50_000）
 *
 * 适配（A1249）：
 *   1) addChunk 入口先做结构副本，避免原地污染调用方/后续 chunk 的 canonical 对象；
 *   2) 标注签名不再 round(…,2)，仅当同页/token/label/文本/原始 bbox 完全相同的重叠块才合并，原 bbox 不改；
 *   3) 残余孤儿引用不再只 warning：finalize 产物返回 unresolved 列表与 partial 状态，候选保留供人修；
 *   4) 坏 page key / 坏 PAWLs page index 不静默默认 0：抛具名 invalid_page_key / invalid_page_index；
 *   5) 重复 chunk index、跨源版本（revision）缺省具名拒绝；finalize 二次调用抛具名 finalize_called_twice；
 *   6) TXT/MD 分片用 DocFormatter 绝对 source range：mode:'text' 时 pageOffset 必须为 0（不拿 PDF 页 offset 冒文本坐标），
 *      span 的 start/end 原样保留，不按块从 0 重算。
 */
export const MAX_RANGE_SPAN = 10_000
export const MAX_TOTAL_TOKENS = 50_000

export class ChunkReassemblyError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ChunkReassemblyError'
    this.code = code
  }
}
const fail = (code, message) => { throw new ChunkReassemblyError(code, message) }

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const toInt = value => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : (Number.isInteger(value) && value >= 0 ? value : null))
const parsePageKey = key => {
  const parsed = /^\d+$/.test(String(key)) ? Number(key) : null
  if (parsed === null) fail('invalid_page_key', `坏页键（非非负整数）：${String(key)}`)
  return parsed
}
const cloneJson = value => (typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value)))

// ── compact_json.py:71-500 ────────────────────────────────────────────────

/** [1,2,3,5,7,8,9] → "1-3,5,7-9"；[] → ""。超 MAX_TOTAL_TOKENS 抛错（防解码静默截断）。 */
export function encodeTokenRanges(indices) {
  if (!Array.isArray(indices)) fail('invalid_token_indices', 'encodeTokenRanges 需要整数数组')
  if (!indices.length) return ''
  const sorted = [...new Set(indices.filter(index => Number.isInteger(index) && index >= 0))].sort((a, b) => a - b)
  if (!sorted.length) return ''
  if (sorted.length > MAX_TOTAL_TOKENS) fail('token_limit_exceeded', `Token count ${sorted.length} exceeds limit ${MAX_TOTAL_TOKENS}`)
  const ranges = []
  let start = sorted[0], end = sorted[0]
  for (let index = 1; index < sorted.length; index++) {
    const value = sorted[index]
    if (value === end + 1) end = value
    else {
      ranges.push(start === end ? String(start) : `${start}-${end}`)
      start = end = value
    }
  }
  ranges.push(start === end ? String(start) : `${start}-${end}`)
  return ranges.join(',')
}

/** "1-3,5,7-9" → [1,2,3,5,7,8,9]；空串 → []；坏段跳过，超限截断。 */
export function decodeTokenRanges(rangeStr) {
  if (typeof rangeStr !== 'string' || !rangeStr) return []
  const tokens = []
  let total = 0
  for (const part of rangeStr.split(',')) {
    if (part.includes('-')) {
      const [left, right] = part.split('-', 2)
      if (!/^\d+$/.test(left) || !/^\d+$/.test(right)) continue
      const start = Number(left), end = Number(right)
      const span = end - start
      if (span < 0 || span > MAX_RANGE_SPAN) continue
      total += span + 1
      if (total > MAX_TOTAL_TOKENS) break
      for (let value = start; value <= end; value++) tokens.push(value)
    } else {
      if (!/^\d+$/.test(part)) continue
      total += 1
      if (total > MAX_TOTAL_TOKENS) break
      tokens.push(Number(part))
    }
  }
  return tokens
}

export function isCompactFormat(jsonData) {
  return isObject(jsonData) && jsonData.v === 2 && isObject(jsonData.p)
}

export function isSpanFormat(jsonData) {
  return isObject(jsonData) && Number.isInteger(jsonData.start) && Number.isInteger(jsonData.end)
}

/** v1 多页 JSON → v2 compact；span 与已 compact 原样返回。 */
export function compactAnnotationJson(v1Json) {
  if (!v1Json || !isObject(v1Json)) return v1Json
  if (isCompactFormat(v1Json) || isSpanFormat(v1Json)) return v1Json
  const pages = {}
  for (const [pageKey, pageData] of Object.entries(v1Json)) {
    if (!isObject(pageData)) continue
    const compactPage = {}
    const bounds = pageData.bounds
    compactPage.b = isObject(bounds)
      ? [bounds.top ?? 0, bounds.left ?? 0, bounds.right ?? 0, bounds.bottom ?? 0]
      : [0, 0, 0, 0]
    const tokensJsons = pageData.tokensJsons
    if (Array.isArray(tokensJsons)) {
      const indices = []
      for (const token of tokensJsons) {
        if (isObject(token) && 'tokenIndex' in token) indices.push(token.tokenIndex)
        else if (Number.isInteger(token)) indices.push(token)
      }
      compactPage.t = encodeTokenRanges(indices.filter(Number.isInteger))
    }
    pages[String(pageKey)] = compactPage
  }
  return { v: 2, p: pages }
}

/** v2 compact → v1 规范形；已 v1 / span 原样返回。坏页键抛 invalid_page_key。 */
export function expandAnnotationJson(jsonData, rawText = '') {
  if (!isObject(jsonData)) return jsonData
  if (isSpanFormat(jsonData)) return jsonData
  if (!isCompactFormat(jsonData)) return jsonData
  const v1 = {}
  for (const [pageKey, pageData] of Object.entries(jsonData.p)) {
    if (!isObject(pageData)) continue
    const pageIndex = parsePageKey(pageKey)
    const pageEntry = {}
    const b = pageData.b
    pageEntry.bounds = Array.isArray(b) && b.length >= 4
      ? { top: b[0], left: b[1], right: b[2], bottom: b[3] }
      : { top: 0, left: 0, right: 0, bottom: 0 }
    const t = pageData.t
    const indices = typeof t === 'string' ? decodeTokenRanges(t) : (Array.isArray(t) ? t : [])
    pageEntry.tokensJsons = indices.map(tokenIndex => ({ pageIndex, tokenIndex }))
    pageEntry.rawText = rawText
    v1[String(pageIndex)] = pageEntry
  }
  return v1
}

/** 格式无关的逐页访问器；span 与非对象不产出。坏页键抛 invalid_page_key（不默认 0 吞掉）。 */
export function* iterPageAnnotations(jsonData, rawText = '') {
  if (!isObject(jsonData)) return
  if (isSpanFormat(jsonData)) return
  if (isCompactFormat(jsonData)) {
    for (const [pageKey, pageData] of Object.entries(jsonData.p)) {
      if (!isObject(pageData)) continue
      const pageIndex = parsePageKey(pageKey)
      const b = pageData.b
      const bounds = Array.isArray(b) && b.length >= 4
        ? { top: b[0], left: b[1], right: b[2], bottom: b[3] }
        : { top: 0, left: 0, right: 0, bottom: 0 }
      const t = pageData.t
      const tokenIndices = typeof t === 'string' ? decodeTokenRanges(t) : (Array.isArray(t) ? t : [])
      yield { pageIndex, bounds, tokenIndices, rawText }
    }
    return
  }
  for (const [pageKey, pageData] of Object.entries(jsonData)) {
    if (!isObject(pageData)) continue
    const pageIndex = parsePageKey(pageKey)
    const bounds = isObject(pageData.bounds) ? pageData.bounds : { top: 0, left: 0, right: 0, bottom: 0 }
    const tokenIndices = []
    for (const token of Array.isArray(pageData.tokensJsons) ? pageData.tokensJsons : []) {
      if (isObject(token) && 'tokenIndex' in token) tokenIndices.push(token.tokenIndex)
      else if (Number.isInteger(token)) tokenIndices.push(token)
    }
    yield { pageIndex, bounds, tokenIndices, rawText: pageData.rawText ?? rawText }
  }
}

/** 页键与 token pageIndex 平移；span/非对象原样返回；坏页键抛 invalid_page_key。 */
export function offsetAnnotationJson(jsonData, pageOffset) {
  if (!isObject(jsonData)) return jsonData
  if (isSpanFormat(jsonData)) return jsonData
  if (isCompactFormat(jsonData)) {
    const next = {}
    for (const [pageKey, pageData] of Object.entries(jsonData.p)) {
      const pageIndex = parsePageKey(pageKey)
      next[String(pageIndex + pageOffset)] = pageOffset === 0 ? pageData : cloneJson(pageData)
    }
    return pageOffset === 0 ? { v: 2, p: next } : { v: 2, p: next }
  }
  if (pageOffset === 0) {
    // 仍校验页键，坏键不静默保留/吞掉。
    for (const pageKey of Object.keys(jsonData)) parsePageKey(pageKey)
    return jsonData
  }
  const next = {}
  for (const [pageKey, pageData] of Object.entries(jsonData)) {
    const pageIndex = parsePageKey(pageKey)
    const newKey = String(pageIndex + pageOffset)
    if (isObject(pageData)) {
      const copy = { ...pageData }
      const tokens = Array.isArray(copy.tokensJsons) ? copy.tokensJsons : []
      copy.tokensJsons = tokens.map(token => (isObject(token) && 'pageIndex' in token ? { ...token, pageIndex: token.pageIndex + pageOffset } : token))
      next[newKey] = copy
    } else next[newKey] = pageData
  }
  return next
}

export function hasAnyTokens(jsonData, rawText = '') {
  if (!isObject(jsonData)) return false
  if (isSpanFormat(jsonData)) return true
  for (const page of iterPageAnnotations(jsonData, rawText)) if (page.tokenIndices.length) return true
  return false
}

// ── chunk_reassembler.py:32-353 ───────────────────────────────────────────

/** 共享内容签名：span 按字符 offset；多页按 label+全局页几何(精确 bbox)+token 集合+文本。 */
export function annotationSignature(annotation) {
  const label = annotation?.annotationLabel ?? null
  const rawText = String(annotation?.rawText ?? '').split(/\s+/).filter(Boolean).join(' ')
  const annotationJson = annotation?.annotation_json
  if (isSpanFormat(annotationJson)) {
    return JSON.stringify(['span', label, annotationJson.start, annotationJson.end, rawText])
  }
  const pages = []
  for (const page of iterPageAnnotations(annotationJson, rawText)) {
    const b = page.bounds || {}
    pages.push([
      page.pageIndex,
      [b.top ?? 0, b.left ?? 0, b.right ?? 0, b.bottom ?? 0],
      [...page.tokenIndices].sort((a, b2) => a - b2),
    ])
  }
  pages.sort((a, b) => (a[0] - b[0]) || (JSON.stringify(a).localeCompare(JSON.stringify(b))))
  return JSON.stringify(['multipage', label, pages, rawText])
}

/** 关系签名：label + 顺序无关的 source/target 标注 ID 集合。 */
export function relationshipSignature(relationship) {
  const sources = [...new Set(relationship?.source_annotation_ids ?? [])].map(String).sort()
  const targets = [...new Set(relationship?.target_annotation_ids ?? [])].map(String).sort()
  return JSON.stringify([relationship?.relationshipLabel ?? null, sources, targets])
}

/** 原地平移页/加前缀（调用方持有副本时安全）；返回同一对象。 */
export function offsetAnnotation(annotation, pageOffset, idPrefix, options = {}) {
  const textMode = options.mode === 'text'
  if (annotation.page !== undefined && annotation.page !== null && !Number.isInteger(annotation.page)) {
    fail('invalid_annotation_page', `标注 ${String(annotation.id ?? '(无id)')} 的 page 不是整数`)
  }
  annotation.page = (annotation.page ?? 0) + pageOffset
  const oldId = annotation.id
  if (oldId !== undefined && oldId !== null) annotation.id = `${idPrefix}${oldId}`
  const parentId = annotation.parent_id
  if (parentId !== undefined && parentId !== null) annotation.parent_id = `${idPrefix}${parentId}`
  const annotationJson = annotation.annotation_json
  if (isObject(annotationJson)) {
    if (textMode) {
      if (!isSpanFormat(annotationJson)) parseObjectPageKeys(annotationJson)
    } else {
      annotation.annotation_json = offsetAnnotationJson(annotationJson, pageOffset)
    }
  }
  return annotation
}

function parseObjectPageKeys(annotationJson) {
  if (isSpanFormat(annotationJson)) return
  if (isCompactFormat(annotationJson)) {
    for (const key of Object.keys(annotationJson.p)) parsePageKey(key)
    return
  }
  for (const key of Object.keys(annotationJson)) parsePageKey(key)
}

export function offsetRelationship(relationship, idPrefix) {
  const oldId = relationship.id
  if (oldId !== undefined && oldId !== null) relationship.id = `${idPrefix}${oldId}`
  relationship.source_annotation_ids = (relationship.source_annotation_ids ?? []).map(sid => `${idPrefix}${sid}`)
  relationship.target_annotation_ids = (relationship.target_annotation_ids ?? []).map(tid => `${idPrefix}${tid}`)
  return relationship
}

const versionKeyOf = chunk => {
  for (const key of ['source_version', 'sourceVersion', 'document_revision', 'documentRevision', 'source_revision', 'sourceRevision']) {
    const value = chunk?.[key]
    if (value !== undefined && value !== null && value !== '') return String(value)
  }
  return null
}

/** 有状态累加器：逐块 addChunk，finalize 一次产整篇投影；二次 finalize 抛错。 */
export class ChunkReassembler {
  constructor() {
    this._first = null
    this._pawls = []
    this._annotations = []
    this._relationships = []
    this._contentParts = []
    this._docLabels = []
    this._seenDocLabels = new Set()
    this._totalPages = 0
    this._finalized = false
    this._seenChunkIndices = new Set()
    this._sourceVersion = null
    this._textMode = false
  }

  addChunk(chunk, pageOffset, chunkIndex) {
    if (this._finalized) fail('reassembler_finalized', 'finalize 之后不能再 addChunk')
    if (!isObject(chunk)) fail('invalid_chunk', 'chunk 必须是对象')
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0) fail('invalid_chunk_index', `chunkIndex 必须是非负整数：${String(chunkIndex)}`)
    if (this._seenChunkIndices.has(chunkIndex)) fail('duplicate_chunk_index', `chunk index ${chunkIndex} 重复`)
    if (!Number.isInteger(pageOffset) || pageOffset < 0) fail('invalid_page_offset', `pageOffset 必须是非负整数：${String(pageOffset)}`)
    const textMode = chunk.source_type === 'text' || chunk.source_format === 'text' || chunk.mode === 'text'
    if (textMode && pageOffset !== 0) {
      fail('text_mode_page_offset', 'TXT/MD 分片用 DocFormatter 绝对字符范围，不得拿 PDF 页 offset 冒文本坐标')
    }
    if (textMode) this._textMode = true
    const version = versionKeyOf(chunk)
    if (version !== null) {
      if (this._sourceVersion === null) this._sourceVersion = version
      else if (this._sourceVersion !== version) {
        fail('chunk_revision_mismatch', `跨 revision 分片：已收 r${this._sourceVersion}，本块为 r${version}`)
      }
    }
    this._seenChunkIndices.add(chunkIndex)
    const copy = cloneJson(chunk)
    if (this._first === null) this._first = copy
    const prefix = `c${chunkIndex}_`

    // PAWLs 页：缺有效 index 不默认为 0 吞掉。
    for (const pageData of Array.isArray(copy.pawls_file_content) ? copy.pawls_file_content : []) {
      if (!isObject(pageData) || !isObject(pageData.page)) fail('invalid_page_index', `PAWLs 页结构无效（chunk ${chunkIndex}）`)
      const pageIndex = pageData.page.index
      if (!Number.isInteger(pageIndex) || pageIndex < 0) fail('invalid_page_index', `PAWLs 页缺有效 index（chunk ${chunkIndex}，值 ${String(pageIndex)}）`)
      pageData.page.index = pageIndex + pageOffset
      this._pawls.push(pageData)
    }

    const content = copy.content
    if (typeof content === 'string' && content) this._contentParts.push(content)
    const pageCount = Number(copy.page_count ?? 0)
    if (Number.isFinite(pageCount)) this._totalPages += pageCount

    for (const label of Array.isArray(copy.doc_labels) ? copy.doc_labels : []) {
      if (!this._seenDocLabels.has(label)) {
        this._seenDocLabels.add(label)
        this._docLabels.push(label)
      }
    }
    for (const annotation of Array.isArray(copy.labelled_text) ? copy.labelled_text : []) {
      offsetAnnotation(annotation, pageOffset, prefix, { mode: textMode ? 'text' : 'pdf' })
      this._annotations.push(annotation)
    }
    for (const relationship of Array.isArray(copy.relationships) ? copy.relationships : []) {
      offsetRelationship(relationship, prefix)
      this._relationships.push(relationship)
    }
  }

  finalize() {
    if (this._first === null) fail('empty_reassembler', 'Cannot finalize an empty ChunkReassembler')
    if (this._finalized) fail('finalize_called_twice', 'ChunkReassembler.finalize() called more than once')
    this._finalized = true
    const pawls = this._dedupePages()
    const { annotations, idRemap } = this._dedupeAnnotations()
    const relationships = this._relinkAndDedupeRelationships(idRemap)
    const pageCount = pawls.length || this._totalPages
    const unresolved = collectUnresolved(annotations, relationships)
    const result = {
      title: this._first.title ?? '',
      content: this._contentParts.join('\n'),
      description: this._first.description ?? null,
      pawls_file_content: pawls,
      page_count: pageCount,
      doc_labels: this._docLabels,
      labelled_text: annotations,
      relationships,
      unresolved,
      partial: unresolved.length > 0,
      status: unresolved.length > 0 ? 'partial' : 'complete',
    }
    return result
  }

  _dedupePages() {
    const seen = new Set()
    const deduped = []
    for (const pageData of this._pawls) {
      const index = pageData.page.index
      if (seen.has(index)) continue
      seen.add(index)
      deduped.push(pageData)
    }
    deduped.sort((a, b) => a.page.index - b.page.index)
    return deduped
  }

  _dedupeAnnotations() {
    const canonicalBySignature = new Map()
    const idRemap = new Map()
    const deduped = []
    for (const annotation of this._annotations) {
      const signature = annotationSignature(annotation)
      const annotationId = annotation.id ?? null
      if (canonicalBySignature.has(signature)) {
        const canonicalId = canonicalBySignature.get(signature)
        if (annotationId !== null && canonicalId !== null) idRemap.set(annotationId, canonicalId)
        continue
      }
      canonicalBySignature.set(signature, annotationId)
      deduped.push(annotation)
    }
    for (const annotation of deduped) {
      const parentId = annotation.parent_id
      if (parentId !== null && parentId !== undefined && idRemap.has(parentId)) annotation.parent_id = idRemap.get(parentId)
    }
    return { annotations: deduped, idRemap }
  }

  _relinkAndDedupeRelationships(idRemap) {
    const seen = new Set()
    const deduped = []
    for (const relationship of this._relationships) {
      relationship.source_annotation_ids = (relationship.source_annotation_ids ?? []).map(id => (idRemap.has(id) ? idRemap.get(id) : id))
      relationship.target_annotation_ids = (relationship.target_annotation_ids ?? []).map(id => (idRemap.has(id) ? idRemap.get(id) : id))
      const signature = relationshipSignature(relationship)
      if (seen.has(signature)) continue
      seen.add(signature)
      deduped.push(relationship)
    }
    return deduped
  }
}

/** 残余孤儿引用（父引用/关系端点指不到任何存活标注）：返回清单供人修，不抛错、不宣称完整。 */
export function collectUnresolved(annotations, relationships) {
  const allIds = new Set()
  for (const annotation of annotations) if (annotation?.id !== undefined && annotation?.id !== null && annotation?.id !== '') allIds.add(String(annotation.id))
  const unresolved = []
  for (const annotation of annotations) {
    const parentId = annotation?.parent_id
    if (parentId !== undefined && parentId !== null && !allIds.has(String(parentId))) {
      unresolved.push({ kind: 'parent', annotation_id: annotation?.id ?? null, ref: String(parentId) })
    }
  }
  for (const relationship of relationships) {
    for (const end of ['source', 'target']) {
      const list = end === 'source' ? relationship?.source_annotation_ids : relationship?.target_annotation_ids
      for (const ref of Array.isArray(list) ? list : []) {
        if (!allIds.has(String(ref))) {
          unresolved.push({ kind: 'relationship', relationship_id: relationship?.id ?? null, end, ref: String(ref) })
        }
      }
    }
  }
  return unresolved
}
