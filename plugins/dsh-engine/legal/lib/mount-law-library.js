/** Law library HTTP routes (P05-W61). */
import { API_PREFIX } from './shared.js'
import { lawError, mirrorRequest, resolveMirror, registerJsonRoute } from './runtime-bridge.js'
import { searchLaws, listFacets, findDocumentByKey, readMirrorArticles, readLawDetailArticles, resolveEffectivityFromRow, citationGateFromRow, EFFECT_CODES } from '../law-reader.js'

const SXX_BY_STATUS = { current: 'current', not_yet_effective: '02', amended: '03', repealed: '04', expired: '05', unknown: 'unknown', all: 'all' }
const sxxKeyOf = row => { const v = (row?.SXX ?? '').trim(); return Object.hasOwn(EFFECT_CODES, v) ? v : 'unknown' }

function parseStatusFilters(params, defaultStatus = 'current') {
  const statusRaw = params.get('status') ?? defaultStatus
  if (!statusRaw) return {}
  if (!(statusRaw in SXX_BY_STATUS) && !/^(0[1-5]|unknown)$/.test(statusRaw)) {
    throw lawError('validation_error', `效力状态只接受 ${Object.keys(SXX_BY_STATUS).join('/')} 或 01-05/unknown，收到：${statusRaw}`, 400)
  }
  return {
    sxx: SXX_BY_STATUS[statusRaw] ?? statusRaw,
    ...(params.get('authority') ? { authority: params.get('authority') } : {}),
    ...(params.get('year') ? { year: params.get('year') } : {}),
    ...(params.get('fieldCode') ? { fieldCode: params.get('fieldCode') } : {}),
  }
}

async function handleLawStatus(request) {
  const update = await mirrorRequest('/v1/juscite.law.library/update', request.headers).catch(error => ({ phase: 'error', error: error.message }))
  try {
    const snap = await mirrorRequest('/v1/juscite.law.library/mirror', request.headers)
    return { available: !!snap.complete, complete: !!snap.complete, files: snap.files ?? [], shaEntries: snap.shaEntries ?? null, shaSelf256: snap.shaSelf256 ?? null, dataVersion: snap.shaSelf256 ? snap.shaSelf256.slice(0, 8) : null, capturedAt: snap.capturedAt ?? null, updatePhase: update?.phase ?? 'idle', updateBytes: update?.bundle?.totalBytes ?? null, error: null }
  } catch (error) {
    return { available: false, complete: false, files: [], shaEntries: null, shaSelf256: null, dataVersion: null, capturedAt: null, updatePhase: update?.phase ?? 'idle', updateBytes: update?.bundle?.totalBytes ?? null, error: error.message }
  }
}

async function handleLawSearch(cursorChains, request) {
  const params = new URL(request.url).searchParams, q = (params.get('q') ?? '').trim()
  if (!q) throw lawError('validation_error', '检索需要非空关键词（q）', 400)
  const filters = parseStatusFilters(params, 'current')
  const page = Math.max(1, Math.floor(Number(params.get('page')) || 1))
  const pageSize = Math.min(Math.max(Math.floor(Number(params.get('pageSize')) || 20), 1), 100)
  const snap = await resolveMirror(request.headers), chainKey = JSON.stringify([q, filters, pageSize])
  let chain = cursorChains.get(chainKey)
  if (!chain || chain.pageSize !== pageSize) { chain = { pageSize, cursors: [] }; cursorChains.set(chainKey, chain) }
  let result
  try {
    while (chain.cursors.length < page - 1) {
      const step = await searchLaws(snap.root, { query: q, filters, pageSize, cursor: chain.cursors.at(-1) ?? null })
      if (!step.nextCursor) break
      chain.cursors.push(step.nextCursor)
    }
    result = await searchLaws(snap.root, { query: q, filters, pageSize, cursor: page > 1 ? chain.cursors[page - 2] ?? null : null })
    if (result.nextCursor) chain.cursors[page - 1] = result.nextCursor
  } catch (error) {
    if (error.code === 'law_mirror_cursor_stale') cursorChains.delete(chainKey)
    throw error
  }
  return {
    q, page, pageSize, total: result.total, fingerprint: result.fingerprint,
    items: result.items.map(hit => ({ id: hit.WJBS, title: hit.BT, status: hit.status, documentNumber: hit.FWZH, issuingAuthority: hit.ZDJGMC, publicationDate: hit.GBRQ, effectiveDate: hit.SXRQ, matchedIn: hit.matchedIn })),
    nextCursor: result.nextCursor, skipped: result.skipped, sortNote: result.sortNote, filterNote: result.filterNote,
  }
}

async function handleLawDocument(request) {
  const params = new URL(request.url).searchParams, id = (params.get('id') ?? '').trim()
  if (!id) throw lawError('validation_error', 'document id must be non-empty', 400)
  const asOf = (params.get('asOf') ?? '').trim() || null, snap = await resolveMirror(request.headers)
  const row = await findDocumentByKey(snap.root, id)
  if (!row) throw lawError('not_found', `本机镜像未找到该法规（WJBS/标题精确等值）：${id.slice(-60)}`, 404)
  const gate = citationGateFromRow(row, asOf), effectivity = resolveEffectivityFromRow(row, null), wjbs = (row.WJBS ?? '').trim()
  const detail = await readLawDetailArticles(snap.root, wjbs)
  return {
    id: wjbs, title: row.BT ?? null, status: sxxKeyOf(row), statusLabel: effectivity.status_label === 'unknown' ? null : effectivity.status_label,
    documentNumber: row.FWZH || null, issuingAuthority: row.ZDJGMC || null, publicationDate: row.GBRQ || null, effectiveDate: row.SXRQ || null,
    contentAvailability: detail.articles.length ? 'full_text' : 'metadata_only', preamble: '',
    articles: detail.articles.map((entry, index) => ({ index, context: [], articleNo: entry.contentCode, content: entry.text })),
    articleCount: detail.total, capped: detail.capped, history: [{ bbbs: wjbs, gbrq: row.GBRQ || null, status: sxxKeyOf(row) }],
    citation: gate, sourceUrl: row.URL || null, effectivityNote: effectivity.note,
  }
}

export function mountLawLibrary(ctx) {
  const cursorChains = new Map()
  const route = (sub, methods, handler) => registerJsonRoute(ctx, `${API_PREFIX.legal}/laws/${sub}`, methods, handler, 'law_library_read_failed')
  route('status', ['GET', 'HEAD'], handleLawStatus)
  route('search', ['GET'], (req) => handleLawSearch(cursorChains, req))
  route('facets', ['GET'], async req => {
    const snap = await resolveMirror(req.headers), value = await listFacets(snap.root, { filters: parseStatusFilters(new URL(req.url).searchParams, '') })
    return { scope: value.scope, scopeNote: value.scopeNote, documents: value.documents, byAuthority: value.byAuthority, byYear: value.byYear, byFieldCode: value.byFieldCode, effectivity: value.effectivity, categories: (value.byFieldCode.find(f => f.field === 'FLFGDZWJFLDM')?.counts ?? []).map(b => ({ key: b.key, label: `原码 ${b.key}（未核）`, count: b.count })), skipped: value.skipped }
  })
  route('documents', ['GET'], handleLawDocument)
  route('articles', ['GET'], async req => {
    const params = new URL(req.url).searchParams, wjbs = (params.get('wjbs') ?? '').trim()
    if (!wjbs) throw lawError('validation_error', 'articles 需要非空 wjbs', 400)
    const codes = (params.get('codes') ?? '').split(/[,，、]/).map(c => c.trim()).filter(Boolean), snap = await resolveMirror(req.headers)
    return { wjbs, ...(codes.length ? await readMirrorArticles(snap.root, wjbs, { codes }) : await readLawDetailArticles(snap.root, wjbs, { limit: Math.floor(Number(params.get('limit')) || 500) })) }
  })
}
