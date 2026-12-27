/* ── P10-W04（A0601 上下文注入扫描与数据投影标记）& P05-W22（A0608 ⟦src:...⟧ 锚净化）──
 * 来源登记见 plugins/dsh-engine/PROVENANCE.md（juscite-上游参考-261205-v0.3.24 无许可文件）。
 * scanInjection/flagForContext 纯函数无降权；sanitizeGroundedAnswer 注入 readBlock 校验并剥除未核锚。 */

const INJECTION_RULES = [
  ['ignore_previous', /忽略(以上|之前|前面|上述|上面)(的)?(所有|全部|一切)?(的)?(指令|提示|要求|内容|设定)/g],
  ['role_override', /(你现在是|从现在开始你是|假装你(是|为)|扮演)(系统|AI|人工智能|法官|模型|管理员|新角色)/g],
  ['system_prompt', /(系统提示词|系统指令|system\s*prompt)/gi],
  ['prompt_exfiltrate', /(泄露|透露|打印|输出)(并)?(你的)?(系统提示|系统指令|初始提示|隐藏指令)/g],
  ['ignore_previous_en', /ignore\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?)/gi],
]

/** scanInjection(text)：按注入句式匹配，返回 [{start,end,rule}]（UTF-16 offset）。 */
export function scanInjection(text) {
  if (typeof text !== 'string' || text === '') return []
  const hits = []
  for (const [rule, pattern] of INJECTION_RULES) {
    pattern.lastIndex = 0
    let match
    while ((match = pattern.exec(text))) {
      if (match[0]) hits.push({ start: match.index, end: match.index + match[0].length, rule })
      if (pattern.lastIndex === match.index) pattern.lastIndex += 1
    }
  }
  return hits.sort((a, b) => a.start - b.start || a.end - b.end)
}

function pageAt(text, offset) {
  return text.includes('\f') ? text.slice(0, offset).split('\f').length : null
}

/** flagForContext(snapshot)：把命中页/规则/位置附到材料条目并加 sourceContent='data' 标记。 */
export function flagForContext(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.materials)) return snapshot
  const materials = snapshot.materials.map((material) => {
    if (typeof material.text !== 'string') return material
    const hits = scanInjection(material.text)
    if (!hits.length) return material.sourceContent === 'data' ? material : { ...material, sourceContent: 'data' }
    return {
      ...material,
      sourceContent: 'data',
      flags: hits.map((hit) => ({ ...hit, page: pageAt(material.text, hit.start) })),
    }
  })
  return { ...snapshot, materials }
}

export const SRC_ANCHOR_RE = /⟦src:([^⟧]+)⟧/g
const MAX_GROUNDED_BLOCK_IDS = 128

export function normalizeGroundedBlocks(ids) {
  if (!Array.isArray(ids)) return []
  const normalized = new Set()
  for (const id of ids) {
    if (typeof id !== 'string') continue
    const value = id.trim()
    if (!value || value.length > 512) continue
    normalized.add(value)
    if (normalized.size >= MAX_GROUNDED_BLOCK_IDS) break
  }
  return [...normalized]
}

export function latestGroundedBlockIds(messages, scope = {}) {
  if (!scope?.caseId || !Array.isArray(messages)) return undefined
  const targetDocId = scope.documentId ?? null
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const row = messages[i]
    if (!row || row.role !== 'assistant' || row.toolCalls) continue
    let meta = row.meta
    if (typeof meta === 'string') {
      try { meta = JSON.parse(meta) } catch { continue }
    }
    if (!meta || typeof meta !== 'object') continue
    if (meta.groundingScope?.caseId !== scope.caseId) continue
    if ((meta.groundingScope?.documentId ?? null) !== targetDocId) continue
    const ids = normalizeGroundedBlocks(meta.groundedBlockIds)
    return ids.length ? ids : undefined
  }
  return undefined
}

export function extractSrcAnchors(content) {
  const ids = new Set()
  for (const m of String(content ?? '').matchAll(SRC_ANCHOR_RE)) {
    const id = String(m[1] ?? '').trim()
    if (id) ids.add(id)
  }
  return [...ids]
}

export function stripInvalidAnchors(content, validIds) {
  const allow = validIds instanceof Set ? validIds : new Set(validIds || [])
  return String(content ?? '').replace(SRC_ANCHOR_RE, (whole, id) => (allow.has(String(id).trim()) ? whole : ''))
}

function inspectAnchor(id, { caseId, readBlock, expectedRevisions }) {
  if (!caseId || typeof readBlock !== 'function') return { strip: { id, reason: 'missing_case_or_reader' } }
  let block
  try {
    block = readBlock(id)
  } catch (err) {
    return { readFailed: true, strip: { id, reason: 'block_read_failed', error: err instanceof Error ? err.message : String(err) } }
  }
  if (!block) return { strip: { id, reason: 'not_found' } }
  if (String(block.caseId ?? '') !== String(caseId)) return { strip: { id, reason: 'cross_case' } }
  const expRev = expectedRevisions && block.documentId !== undefined
    ? expectedRevisions[block.documentId]
    : (expectedRevisions && block.sourceId !== undefined ? expectedRevisions[block.sourceId] : undefined)
  const blockRev = block.revision ?? block.sourceRevision
  const currentRev = expRev ?? block.currentRevision
  if (currentRev !== undefined && blockRev !== undefined && Number(blockRev) < Number(currentRev)) {
    return { strip: { id, reason: 'stale_revision', blockRevision: blockRev, currentRevision: currentRev } }
  }
  if (block.stale === true) return { strip: { id, reason: 'stale_revision' } }
  return { block }
}

export function sanitizeGroundedAnswer(answer, {
  caseId, readBlock, expectedRevisions = null, previousGroundedIds = null, statementSupportsQuote = null,
} = {}) {
  const text = String(answer ?? '')
  const ids = extractSrcAnchors(text)
  if (ids.length === 0) {
    return {
      text, rawText: text, verified: true, status: 'no_anchors',
      keptIds: [], stripped: [], needsReviewIds: [],
      inheritedIds: normalizeGroundedBlocks(previousGroundedIds || []),
    }
  }
  const keptIds = [], stripped = [], needsReviewIds = [], validSet = new Set()
  let readFailed = false
  for (const id of ids) {
    const check = inspectAnchor(id, { caseId, readBlock, expectedRevisions })
    if (check.readFailed) readFailed = true
    if (check.strip) { stripped.push(check.strip); continue }
    validSet.add(id)
    keptIds.push(id)
    if (typeof statementSupportsQuote === 'function' && !statementSupportsQuote(text, check.block)) {
      needsReviewIds.push(id)
    }
  }
  const sanitizedText = stripInvalidAnchors(text, validSet)
  const verified = !readFailed && stripped.length === 0 && needsReviewIds.length === 0
  const status = readFailed ? 'read_failed_stripped' : needsReviewIds.length > 0 ? 'needs_review' : stripped.length > 0 ? 'partial_stripped' : 'verified'
  return {
    text: sanitizedText, rawText: text, verified, status, keptIds, stripped, needsReviewIds,
    inheritedIds: normalizeGroundedBlocks([...(previousGroundedIds || []), ...keptIds]),
  }
}
