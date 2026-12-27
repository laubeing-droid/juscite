/**
 * P12-W17（A0912）：六类实体 @提及聚合检索服务。
 */
export const MENTION_TYPES = Object.freeze(['case', 'document', 'evidence', 'material', 'note', 'agent'])
export const PREVIEW_LIMIT = 400

const SECRET_KEYS = new Set([
  'apiKey', 'api_key', 'token', 'accessToken', 'access_token', 'refreshToken',
  'refresh_token', 'secret', 'password', 'passphrase', 'privateKey', 'private_key',
  'keychainRef', 'keychain_ref', 'credential',
])

const URL_PREFIXES = Object.freeze({
  case: '/case/', document: '/doc/', evidence: '/evidence/', material: '/material/', note: '/note/', agent: '/agent/',
})

/** 按 Unicode 码点截断预览文本至最多 limit（默认 400）字符。 */
export function truncatePreview(text, limit = PREVIEW_LIMIT) {
  const raw = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!raw) return ''
  const chars = Array.from(raw)
  return chars.length <= limit ? raw : chars.slice(0, limit).join('')
}

/** 宿主白名单 URL 生成器：绝不透传外部协议/脚本/路径穿越。 */
export function buildSafeMentionUrl(type, id, sourceRevision = null) {
  const prefix = URL_PREFIXES[type], safeId = encodeURIComponent(String(id ?? '').trim())
  if (!prefix || !safeId) return ''
  const base = `${prefix}${safeId}`
  if (type === 'document' && sourceRevision != null && String(sourceRevision).trim() !== '') {
    return `${base}?rev=${encodeURIComponent(String(sourceRevision).trim())}`
  }
  return base
}

function stripSecrets(obj) {
  if (!obj || typeof obj !== 'object') return {}
  const out = {}
  for (const [k, v] of Object.entries(obj)) if (!SECRET_KEYS.has(k)) out[k] = v
  return out
}

function isDeletedOrStale(item) {
  if (!item || typeof item !== 'object') return true
  if (item.deleted === true || item.is_deleted === true || item.isDeleted === true) return true
  if (String(item.status || '').toLowerCase() === 'deleted') return true
  return item.isCurrent === false || item.is_current === false || item.superseded === true
}

function matchesScope(item, scope = {}) {
  const wantCase = String(scope?.caseId ?? scope?.case_id ?? '').trim()
  if (!wantCase) return true
  const itemCase = String(item.caseId ?? item.case_id ?? item.corpusId ?? item.corpus_id ?? '').trim()
  return !itemCase || itemCase === wantCase
}

function scoreMatch(label, body, query) {
  if (!query) return 1
  const q = query.toLowerCase(), l = String(label || '').toLowerCase(), b = String(body || '').toLowerCase()
  return l === q ? 0 : l.startsWith(q) ? 1 : l.includes(q) ? 2 : b.includes(q) ? 3 : -1
}

function normalizeItems(type, rawItems, scope, query, limit) {
  const matched = []
  for (const raw of Array.isArray(rawItems) ? rawItems : []) {
    if (isDeletedOrStale(raw)) continue
    const item = stripSecrets(raw)
    if (type !== 'agent' && !matchesScope(item, scope)) continue
    const id = String(item.id ?? item.stableId ?? item.documentId ?? item.materialId ?? item.slug ?? '').trim()
    if (!id) continue
    const label = String(item.label ?? item.title ?? item.name ?? item.displayName ?? item.handle ?? id).trim()
    const body = String(item.preview ?? item.content ?? item.description ?? item.text ?? item.notes ?? '')
    const score = scoreMatch(label, body, query)
    if (score < 0) continue
    const sourceRevision = item.sourceRevision ?? item.source_revision ?? item.revision ?? null
    matched.push({
      score, type, id, key: `${type}:${id}`, label, url: buildSafeMentionUrl(type, id, sourceRevision),
      sourceRevision, preview: truncatePreview(body, PREVIEW_LIMIT), matchKind: score <= 2 ? 'title' : 'content',
      ...(item.caseId || item.case_id ? { caseId: String(item.caseId ?? item.case_id) } : {}),
      ...(item.role ? { role: String(item.role) } : {}),
    })
  }
  matched.sort((a, b) => a.score - b.score || a.label.localeCompare(b.label, 'zh-CN') || a.id.localeCompare(b.id))
  return matched.slice(0, limit).map(({ score, ...pub }) => pub)
}

function resolveTypeList(rawTypes) {
  if (!rawTypes || (Array.isArray(rawTypes) && rawTypes.length === 0)) return [...MENTION_TYPES]
  const arr = Array.isArray(rawTypes) ? rawTypes : String(rawTypes).split(',')
  const picked = arr.map((t) => String(t).trim().toLowerCase()).filter((t) => MENTION_TYPES.includes(t))
  return picked.length ? [...new Set(picked)] : [...MENTION_TYPES]
}

const makeReaderResolver = (type, reader) => async (scope, query, limit, signal) => {
  if (typeof reader !== 'function') return { unavailable: 'owner_not_wired', items: [] }
  return { items: normalizeItems(type, await reader({ scope, query, limit, signal }), scope, query, limit) }
}

const makeAgentResolver = (readAgents) => async (scope, query, limit, signal) => {
  if (typeof readAgents !== 'function') return { mode: 'single_user_mode', items: [] }
  const raw = await readAgents({ scope, query, limit, signal })
  if (raw && !Array.isArray(raw) && Array.isArray(raw.items)) {
    return { mode: raw.mode || (raw.multiUserConfigured ? 'multi_user' : 'single_user_mode'), items: normalizeItems('agent', raw.items, scope, query, limit) }
  }
  return { mode: 'multi_user', items: normalizeItems('agent', raw, scope, query, limit) }
}

async function runMentionSearch(resolvers, scope = {}, { query = '', types = null, limit = 20, signal } = {}) {
  signal?.throwIfAborted()
  const cleanQuery = String(query ?? '').trim()
  const wantedTypes = resolveTypeList(types)
  const cap = Math.min(Math.max(Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : 20, 1), 100)
  const unavailable = [], collected = []
  let agentMode = 'single_user_mode'
  for (const type of wantedTypes) {
    signal?.throwIfAborted()
    try {
      const res = await resolvers[type](scope, cleanQuery, cap, signal)
      if (type === 'agent' && res.mode) agentMode = res.mode
      if (res.unavailable) unavailable.push({ type, status: 'unavailable', reason: res.unavailable })
      else if (Array.isArray(res.items)) collected.push(...res.items)
    } catch (err) {
      if (signal?.aborted) throw err
      unavailable.push({ type, status: 'unavailable', reason: err instanceof Error ? err.message : String(err) })
    }
  }
  collected.sort((a, b) => (a.matchKind === 'title' ? 0 : 1) - (b.matchKind === 'title' ? 0 : 1) || a.label.localeCompare(b.label, 'zh-CN') || a.type.localeCompare(b.type) || a.id.localeCompare(b.id))
  return {
    ok: true, query: cleanQuery,
    scope: { caseId: String(scope?.caseId ?? scope?.case_id ?? '').trim() || null, corpusId: String(scope?.corpusId ?? scope?.corpus_id ?? '').trim() || null },
    types: wantedTypes, mode: agentMode, items: collected.slice(0, cap), total: collected.length, unavailable,
  }
}

export function createMentionsService({ readCases = null, readDocuments = null, readEvidence = null, readMaterials = null, readNotes = null, readAgents = null } = {}) {
  const resolvers = {
    case: makeReaderResolver('case', readCases),
    document: makeReaderResolver('document', readDocuments),
    evidence: makeReaderResolver('evidence', readEvidence),
    material: makeReaderResolver('material', readMaterials),
    note: makeReaderResolver('note', readNotes),
    agent: makeAgentResolver(readAgents),
  }
  return { MENTION_TYPES, PREVIEW_LIMIT, search: (scope, opts) => runMentionSearch(resolvers, scope, opts), truncatePreview, buildSafeMentionUrl }
}
