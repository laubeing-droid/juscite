import bundledCatalog from './data/case-map-catalog.json' with { type: 'json' }
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { McpCaseRegistry } from './case-source-guard.js'

const kinds = new Set(['regulatory', 'procedure', 'analysis', 'holding', 'evidence'])
const regions = { CN: 'CN', US: 'US', UK: 'Europe', DE: 'Europe', EU: 'Europe', EUROPE: 'Europe' }
export const caseKey = (sourceId, itemId) => JSON.stringify([sourceId, itemId])
export const mapError = (code, message, status = 422) => Object.assign(new Error(message), { code, status })
const sourceText = value => typeof value === 'string' && value.trim() ? value : null
const safeLink = value => typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null

export function normalizeUpdate(raw, source) {
  const itemId = raw?.itemId ?? raw?.id
  const jurisdiction = String(source.jurisdiction ?? raw?.jurisdiction ?? '').toUpperCase()
  const region = Object.hasOwn(regions, jurisdiction) ? regions[jurisdiction] : null
  if (!region || !sourceText(itemId) || !sourceText(raw.title) || !sourceText(raw.topic) || !kinds.has(raw.kind)) return null
  const updated = Date.parse(raw.updatedAt ?? '')
  return {
    sourceId: source.id, itemId, region, kind: raw.kind, topic: raw.topic, title: raw.title,
    eventDate: sourceText(raw.date), caseNumber: sourceText(raw.caseNumber), court: sourceText(raw.court),
    judgmentDate: sourceText(raw.judgmentDate), url: safeLink(raw.sourceUrl),
    excerpt: sourceText(raw.excerpt ?? raw.detail), sourceUpdatedAt: Number.isFinite(updated) ? updated : null,
    evidenceScope: sourceText(raw.excerpt ?? raw.detail) ? 'summary' : 'unavailable',
    verification: region === 'CN' ? 'unverified' : 'foreign',
  }
}

export function openCaseMap(dataDir) {
  const file = join(dataDir, 'legal', 'case-map.sqlite')
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS map_state (id INTEGER PRIMARY KEY, body TEXT NOT NULL);
    INSERT OR IGNORE INTO map_state VALUES (1, '{"cursor":0,"sources":{},"items":{},"matrices":{}}');`)
  const read = () => JSON.parse(db.prepare('SELECT body FROM map_state WHERE id=1').get().body)
  return {
    read, close: () => db.close(),
    update(change) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const state = read()
        const result = change(state)
        db.prepare('UPDATE map_state SET body=? WHERE id=1').run(JSON.stringify(state))
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }
}

export function listCaseMap(state, { region, topic, cursor = 0 } = {}) {
  const items = Object.values(state.items).filter(row =>
    (!region || region === row.region) && (!topic || topic === row.topic) && row.version > Number(cursor))
  const groups = { unverified: [], foreign: [], verified: [] }
  for (const { detailText, feedRow, ...item } of items) groups[item.verification].push(item)
  return { cursor: state.cursor, sources: Object.values(state.sources), groups,
    topics: [...new Set(Object.values(state.items).filter(row => !region || row.region === region).map(row => row.topic))].sort() }
}

export async function fetchCaseMapUpdates(store, { sources, load, signal }) {
  if (!sources.length) throw mapError('case_map_source_unconfigured', '没有配置获授权的案例资料源', 503)
  const pending = store.read().sources
  const results = await Promise.all(sources.map(async source => {
    try {
      const feed = await load(source, pending[source.id]?.sourceCursor, signal)
      if (!Array.isArray(feed?.items)) throw mapError('case_map_invalid_feed', '资料源未返回条目数组', 502)
      return { source, rows: feed.items.map(row => normalizeUpdate(row, source)).filter(Boolean), sourceCursor: feed.cursor ?? null }
    } catch (error) {
      return { source, error: { code: error.code ?? 'case_map_source_failed', message: error.message } }
    }
  }))
  signal?.throwIfAborted()
  return store.update(state => {
    for (const { source, rows, sourceCursor, error } of results) {
      const oldSource = state.sources[source.id]
      if ((oldSource?.refreshVersion ?? 0) !== (pending[source.id]?.refreshVersion ?? 0)) continue
      const refreshVersion = (oldSource?.refreshVersion ?? 0) + 1
      if (error) {
        state.sources[source.id] = { ...oldSource, sourceId: source.id, refreshVersion, error }
        continue
      }
      for (const row of rows) {
        const key = caseKey(row.sourceId, row.itemId)
        const old = state.items[key]
        if (old?.sourceUpdatedAt != null && row.sourceUpdatedAt != null && old.sourceUpdatedAt > row.sourceUpdatedAt) continue
        const { version, ...oldRow } = old ?? {}
        if (oldRow.evidenceScope === 'detail') {
          if (JSON.stringify(oldRow.feedRow) === JSON.stringify(row)) continue
        } else if (JSON.stringify(oldRow) === JSON.stringify(row)) continue
        state.items[key] = { ...row, version: ++state.cursor }
      }
      state.sources[source.id] = { sourceId: source.id, sourceCursor: sourceCursor ?? oldSource?.sourceCursor ?? null,
        refreshVersion, updatedAt: new Date().toISOString(), error: null }
    }
    return listCaseMap(state)
  })
}

export function verifyMapEntry(store, key, expectedVersion, detailText, origin) {
  return store.update(state => {
    const item = state.items[key]
    if (!item || item.version !== expectedVersion) throw mapError('case_map_revision_changed', '条目已变更，请重新核验', 409)
    if (item.region !== 'CN' || !item.caseNumber) throw mapError('case_map_verification_unavailable', '仅可核验带案号的中国法案例')
    const registry = new McpCaseRegistry()
    registry.record(detailText, origin.label, origin)
    if (registry.detailStateOf(item.caseNumber) !== 'verified') throw mapError('case_map_verification_unavailable', '详情工具未返回该案号')
    const { version, ...feedRow } = item.feedRow ?? item
    state.items[key] = { ...item, verification: 'verified', evidenceScope: 'detail', detailText, feedRow, version: ++state.cursor }
    return state.items[key]
  })
}

export function createCaseMapService({ db, catalog = bundledCatalog, head }) {
  const rows = new Map(catalog.map(item => [item.id, item]))
  function find(id) {
    if (!rows.has(id)) throw mapError('case_catalog_missing', '条目不在来源目录', 404)
    return rows.get(id)
  }
  function render(item, state) {
    const saved = state.catalog?.[item.id]
    const row = saved?.confirmed || item
    const link = saved?.url === row.sourceUrl ? saved : null
    return { ...row, localVerified: !!saved?.confirmed, confirmedAt: saved?.confirmedAt,
      sourceStatus: saved?.confirmed ? 'locally-confirmed' : 'awaiting-review',
      linkOk: link?.linkOk ?? null, lastCheckedAt: link?.lastCheckedAt ?? null }
  }
  return {
    list({ jurisdiction = 'cn', theme } = {}) {
      if (!['cn','intl'].includes(jurisdiction)) throw mapError('case_catalog_region', '请选择中国或境外')
      const state = db.read()
      const items = [...rows.values()].map(item => render(item, state)).filter(row => row.jurisdiction === jurisdiction)
      return { items: items.filter(row => !theme || row.themes.includes(theme)), themes: [...new Set(items.flatMap(row => row.themes))] }
    },
    confirm(id) {
      const item = find(id)
      return db.update(state => {
        state.catalog ??= {}
        const entry = state.catalog[id] ??= {}
        entry.confirmed ??= item
        entry.confirmedAt ??= new Date().toISOString()
        return render(item, state)
      })
    },
    async checkLink(id, signal = new AbortController().signal) {
      const item = find(id)
      const { sourceUrl } = render(item, db.read())
      if (sourceUrl !== item.sourceUrl || new URL(sourceUrl).protocol !== 'https:')
        throw mapError('case_catalog_changed', '已确认版本不在当前链接白名单中，未发请求', 409)
      const linkOk = await head(new URL(sourceUrl), signal)
      signal.throwIfAborted()
      return db.update(state => {
        state.catalog ??= {}
        const entry = state.catalog[id] ??= {}
        Object.assign(entry, { url: sourceUrl, linkOk, lastCheckedAt: new Date().toISOString() })
        return render(item, state)
      })
    },
  }
}
