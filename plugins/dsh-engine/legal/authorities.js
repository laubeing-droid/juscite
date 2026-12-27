import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, readFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { API_PREFIX, NO_STORE_HEADERS, throwCode as fail } from './lib/shared.js'
import { extractLawReferences } from './verify/lawReferenceExtractor.shared.js'
import { courtListener } from './courtlistener.js'
import { extractCaseCitations } from './upstream/authority-extract.mjs'

const worker = fileURLToPath(new URL('./authority-worker.py', import.meta.url))
const reason = error => /^authority_[a-z_]+$/.test(error?.code) ? error.code : 'authority_unavailable'
const api = `${API_PREFIX.pluginApi}/api/juscite-`
const baseline = JSON.parse(readFileSync(new URL('./upstream/oc_enrichment/baseline.json', import.meta.url), 'utf8'))
const clock = () => new Date().toISOString()

function python() {
  if (process.env.JUSCITE_OFFICE_PYTHON) return process.env.JUSCITE_OFFICE_PYTHON
  for (const first of [dirname(worker), process.env.JUSCITE_DATA_DIR]) {
    for (let dir = first; dir && dir !== dirname(dir); dir = dirname(dir)) {
      for (const base of [dir, join(dir, 'packaging', 'assets-src')]) {
        const path = join(base, 'office-runtime', 'python', 'python.exe')
        if (existsSync(path)) return path
      }
    }
  }
  fail('authority_python_missing')
}

async function parse(cwd, request, signal) {
  signal.throwIfAborted()
  const command = python()
  const response = await new Promise(resolve => {
    const child = spawn(command, ['-I', '-B', '-X', 'utf8', worker], { cwd, env: { TEMP: cwd, TMP: cwd, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR }, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    let stdout = '', failure
    const stop = code => { failure ??= code; child.kill() }
    const cancel = () => stop('authority_cancelled')
    signal.addEventListener('abort', cancel, { once: true })
    const timer = setTimeout(() => stop('authority_worker_timeout'), 20000)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => { if (stdout.length + chunk.length > 8 * 1024 * 1024) stop('authority_output_limit'); else stdout += chunk })
    child.on('error', () => { failure = 'authority_worker_failed' })
    child.stdin.on('error', () => stop('authority_worker_failed'))
    child.on('close', code => {
      clearTimeout(timer); signal.removeEventListener('abort', cancel)
      if (failure || code !== 0) return resolve({ reason: failure || 'authority_worker_failed' })
      try { resolve(JSON.parse(stdout)) } catch { resolve({ reason: 'authority_worker_invalid' }) }
    })
    child.stdin.end(JSON.stringify(request))
  })
  if (!response.ok) fail(response.reason)
  return response
}

const keyOf = value => { if (typeof value !== 'string' || !value.trim() || value.length > 240 || /[\u0000-\u001f]/.test(value)) fail('authority_key_invalid'); return value.trim() }
const validOffset = n => Number.isSafeInteger(n) && n >= 0 ? n : fail('authority_offset_invalid')
const transaction = (db, work) => { db.exec('BEGIN IMMEDIATE'); try { const r = work(); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e } }

function upsertAuthority(db, scope, { namespaces = [], pairs = [], origin = 'local' }, manual) {
  const source = manual ? 'manual' : 'baseline', conflicts = []
  let skipped = 0, written = 0
  return transaction(db, () => {
    const protect = (key, row) => {
      if (!manual && row && (row.source === 'manual' || row.origin !== origin)) { skipped++; conflicts.push({ key, source: row.source, origin: row.origin }); return true }
      written++; return false
    }
    for (const item of namespaces) {
      const prefix = keyOf(item.prefix)
      if (protect(prefix, db.prepare('SELECT source,origin FROM namespace WHERE scope=? AND prefix=?').get(scope, prefix))) continue
      const aliases = (item.aliases || []).map(keyOf), abbreviations = (item.abbreviations || []).map(keyOf)
      if (aliases.length > 200 || abbreviations.length > 200) fail('authority_alias_limit')
      db.prepare('INSERT OR REPLACE INTO namespace VALUES(?,?,?,?,?,?)').run(scope, prefix, JSON.stringify({ prefix, aliases, abbreviations, title: keyOf(item.title || prefix), version: item.version || null, jurisdiction: item.jurisdiction || null, kind: item.kind || null }), source, keyOf(origin), clock())
    }
    for (const pair of pairs) {
      const [a, b] = [keyOf(pair.a), keyOf(pair.b)].sort()
      if (a === b) fail('authority_self_pair')
      if (pair.kind && pair.kind !== 'equivalent' || pair.equivalent === false || [a, b].some(k => /^publ:/i.test(k))) fail('authority_relation_only')
      if (protect([a, b], db.prepare('SELECT source,origin FROM equivalence WHERE scope=? AND a=? AND b=?').get(scope, a, b))) continue
      db.prepare('INSERT OR REPLACE INTO equivalence VALUES(?,?,?,?,?,?)').run(scope, a, b, source, keyOf(origin), clock())
    }
    return { written, skipped, conflicts }
  })
}

const resolveEquivalence = (db, scope, input) => {
  const keys = db.prepare('WITH RECURSIVE component(k) AS (VALUES(?) UNION SELECT CASE WHEN a=k THEN b ELSE a END FROM equivalence JOIN component ON a=k OR b=k WHERE scope=?) SELECT k FROM component ORDER BY k').all(keyOf(input), scope).map(r => r.k)
  return { canonical: keys[0], keys }
}

function listFrontier(db, scope, offset = 0) {
  const total = db.prepare('SELECT COUNT(*) n FROM frontier WHERE scope=?').get(scope).n
  const items = db.prepare('SELECT * FROM frontier WHERE scope=? ORDER BY rowid LIMIT 10 OFFSET ?').all(scope, validOffset(offset))
  for (const item of items) item.attempts = db.prepare('SELECT started,ended,target,state,error,originalId,sourceURL,version FROM attempts WHERE scope=? AND key=? ORDER BY rowid').all(scope, item.key)
  return { total, offset, next: total > offset + items.length ? offset + items.length : null, items }
}

const claimFrontier = (db, scope, key, target) => transaction(db, () => {
  const id = randomUUID()
  if (!db.prepare("UPDATE frontier SET state='running',lease=? WHERE scope=? AND key=? AND state='queued'").run(id, scope, key).changes) return null
  db.prepare("INSERT INTO attempts(id,scope,key,target,started,state) VALUES(?,?,?,?,?,'running')").run(id, scope, key, target, clock())
  return id
})

const markFrontier = (db, id, state, error, row = {}) => transaction(db, () => {
  const claimed = db.prepare("UPDATE frontier SET state=?,lease=NULL WHERE lease=? AND state='running'").run(state, id)
  if (claimed.changes) db.prepare('UPDATE attempts SET ended=?,state=?,error=?,originalId=?,sourceURL=?,version=? WHERE id=?').run(clock(), state, error || null, row.originalId || null, row.fetchURL || null, row.versionedKey || null, id)
  return !!claimed.changes
})

const scan = (text, offset = 0) => { if (typeof text !== 'string' || text.length > 500000) fail('authority_text_limit'); return extractCaseCitations(text, validOffset(offset)) }

function mergeSpans(input, items, spans) {
  const ordered = items.filter(r => r.type !== 'SECTION').sort((a, b) => a.start - b.start)
  let index = 0
  for (const { start, end, kind, raw } of spans) {
    while (index < ordered.length && ordered[index].end <= start) index++
    const overlap = ordered[index]?.start < end ? ordered[index] : null
    const federal = raw.match(/^(\d+)\s+([UC])[A-Z. ]*?\s+(?:§+\s*)?(\d[\w.-]*(?:\s*\([\w]+\))*)/i)
    if (overlap && (!federal || overlap.end >= end)) continue
    const reporter = raw.match(/^(\d+)\s+(.+?)\s+(\d+)$/)
    const key = kind === 'case' ? 'usreporter:' + reporter[1] + '-' + reporter[2].toLowerCase().replace(/[^a-z0-9]/g, '') + '-' + reporter[3] : federal ? (federal[2].toUpperCase() === 'U' ? 'usc-' : 'cfr-') + federal[1] + ':' + federal[3].replace(/\s/g, '').replace(/\.$/, '').toLowerCase() : 'state:' + raw
    const item = { key, start, end, raw_text: input.text.slice(start, end), originalId: input.originalId, revision: input.revision, jurisdiction: 'us', type: 'LAW', status: 'UNKNOWN', verified: false, detection_tier: 'preview' }
    if (overlap) Object.assign(overlap, item); else items.push(item)
  }
  return items.sort((a, b) => a.start - b.start)
}

async function runExtractAction({ dir, args, registry, checkStatute, signal }) {
  const { spans, coverage } = scan(args.text), namespaces = registry()
  const abbreviations = Object.fromEntries(namespaces.flatMap(r => (r.abbreviations || []).map(label => [label, [r.prefix, r.jurisdiction, r.kind, false]])))
  const result = await parse(dir, { mode: 'extract', registry: namespaces, abbreviations: [abbreviations, {}], originalId: args.originalId, revision: args.revision, text: args.text }, signal)
  const items = mergeSpans(args, result.items, spans)
  if (args.checkChinese === true) {
    for (const row of items) {
      if (!row.raw_text.startsWith('《')) continue
      const hit = extractLawReferences(row.raw_text).references[0]
      if (!hit) { row.existence = { status: 'needs_review', reason: 'unsupported_format' }; continue }
      row.existence = items.filter(x => x.start === row.start && x.type === 'LAW').length !== 1 ? { status: 'needs_review', reason: 'version_ambiguous' } : await checkStatute({ lawName: hit.lawName, articleNo: hit.articleNo, jurisdiction: 'CN', asOf: args.asOf }).catch(() => ({ status: 'unverified', reason: 'source_unavailable' }))
    }
  }
  return { items, previewCoverage: coverage, total: items.length }
}

async function runFrontierAction({ db, scope, action, args, active, shutdown, request, headers, signal, authorize }) {
  if (!Array.isArray(args.keys) || !args.keys.length || args.keys.length > 500) fail('authority_keys_required')
  const keys = args.keys.map(keyOf), selected = [...new Set(keys)]
  if (action === 'enqueue') {
    const insert = db.prepare("INSERT INTO frontier VALUES(?,?,1,'queued',NULL) ON CONFLICT(scope,key) DO UPDATE SET mentions=mentions+1")
    transaction(db, () => { for (const key of keys) insert.run(scope, key) })
    return listFrontier(db, scope)
  }
  if (action === 'reset') return { reset: selected.reduce((sum, key) => sum + db.prepare("UPDATE frontier SET state='queued' WHERE scope=? AND key=? AND state IN ('failed','cancelled')").run(scope, key).changes, 0) }
  if (action === 'cancel') {
    let cancelled = 0
    for (const key of selected) {
      const row = db.prepare('SELECT lease FROM frontier WHERE scope=? AND key=?').get(scope, key)
      if (row?.lease) { active.get(row.lease)?.abort(); cancelled += Number(markFrontier(db, row.lease, 'cancelled', 'authority_cancelled')) }
      else cancelled += db.prepare("UPDATE frontier SET state='cancelled' WHERE scope=? AND key=? AND state='queued'").run(scope, key).changes
    }
    return { cancelled }
  }
  if (action !== 'claim') fail('authority_unknown_action')
  let claimed = 0
  for (const key of selected) {
    signal.throwIfAborted(); await authorize()
    const official = k => /^(usc-\d+:|cfr-\d+:|fedreg:)/.test(k), target = official(key) ? key : resolveEquivalence(db, scope, key).keys.find(official)
    const lease = claimFrontier(db, scope, key, target || key)
    if (!lease) continue
    claimed++; const controller = new AbortController(); active.set(lease, controller)
    try {
      if (!target) fail('authority_source_unavailable')
      const body = { caseId: scope, key: target, ...(args.release_point && target.startsWith('usc-') ? { release_point: args.release_point } : {}), ...(args.snapshot_date && target.startsWith('cfr-') ? { snapshot_date: args.snapshot_date } : {}) }
      const row = (await request(api + 'data/authority/fetch', headers, { body, signal: AbortSignal.any([signal, controller.signal]) }))?.results?.[0]
      const ok = row?.originalId && row.status === 'parsed' && row.requestedKey === target
      if (!shutdown.signal.aborted) markFrontier(db, lease, ok ? 'fetched' : 'failed', ok ? null : row?.reason || 'authority_source_incomplete', row)
    } catch (error) { if (!shutdown.signal.aborted) markFrontier(db, lease, 'failed', reason(error)) }
    finally { active.delete(lease) }
    if (controller.signal.aborted) break
  }
  return { claimed }
}

const TOOL_DEFS = {
  authority_extract: ['extract', '本机抽取中美权威候选，仅候选，绝不签效力', 'text originalId revision caseId checkChinese asOf'],
  authority_scan_preview: ['scan_preview', '美国引文即时计数与分页', 'text offset'],
  authority_frontier_list: ['list', '读取授权案件缺源引用队列', 'caseId offset'],
  authority_frontier_claim: ['claim', '按选定键启动官方原件抓取，需律师许可', 'caseId keys release_point snapshot_date'],
  authority_frontier_cancel: ['cancel', '取消选定缺源任务', 'caseId keys'],
  courtlistener_status: ['cl_status', '读取 CourtListener 连接器状态，不读取密钥内容', ''],
  courtlistener_configure: ['cl_configure', '启停 CourtListener，令牌仅在界面配置', 'enabled'],
  case_law_search: ['cl_search', 'CourtListener 美国公开判例引文检索，不发送案情', 'query court limit publicConfirmed'],
  get_cases: ['cl_get_cases', '批量获取美国判例元数据，不证明正文', 'clusterIds publicConfirmed'],
  read_case: ['cl_read_case', '按案件和意见 ID 读取美国意见原文', 'clusterId opinionId offset maxChars publicConfirmed'],
  find_in_case: ['cl_find_in_case', '在指定美国意见中本机查找引句', 'clusterId opinionId quote offset maxChars publicConfirmed'],
  verify_citations: ['cl_verify_citations', '查美国引文索引或在指定意见核对原句，不证明效力', 'citation clusterId opinionId quote publicConfirmed'],
}

function registerAuthorityTools(ctx, defineTool, run) {
  for (const [name, [action, description, fields]] of Object.entries(TOOL_DEFS)) {
    const parameters = {}
    for (const f of fields.split(' ').filter(Boolean)) {
      const type = ['keys', 'clusterIds'].includes(f) ? 'array' : ['limit', 'offset', 'maxChars', 'clusterId', 'opinionId'].includes(f) ? 'integer' : ['enabled', 'publicConfirmed', 'checkChinese'].includes(f) ? 'boolean' : 'string'
      parameters[f] = { type, description: f === 'publicConfirmed' ? '仅在律师明确同意发送公开引文或 ID 后为真' : f, ...(type === 'array' ? { items: { type: f === 'keys' ? 'string' : 'integer' } } : {}) }
    }
    ctx.tools.register(defineTool({ name, description, parameters, policy: 'on-request', execute: (args, exec) => run(action, args, ctx.connection.requestHeaders?.(), { ...exec, tool: true }), presentCall: () => ({ card: 'generic', kind: 'read', title: description }) }))
  }
}

export function mountAuthorities(ctx, defineTool, request, checkStatute) {
  const dir = process.env.JUSCITE_DATA_DIR, disposers = [], active = new Map(), shutdown = new AbortController()
  let db, cl
  const open = () => {
    if (db) return
    if (!dir) fail('authority_storage_unavailable')
    const folder = join(dir, 'modules', 'legal-authorities'); mkdirSync(folder, { recursive: true })
    db = new DatabaseSync(join(folder, 'authority.sqlite'))
    db.exec("PRAGMA busy_timeout=3000;CREATE TABLE IF NOT EXISTS namespace(scope TEXT,prefix TEXT,data TEXT,source TEXT,origin TEXT,changed TEXT,PRIMARY KEY(scope,prefix));CREATE TABLE IF NOT EXISTS equivalence(scope TEXT,a TEXT,b TEXT,source TEXT,origin TEXT,changed TEXT,PRIMARY KEY(scope,a,b),CHECK(a<>b));CREATE TABLE IF NOT EXISTS frontier(scope TEXT,key TEXT,mentions INTEGER,state TEXT,lease TEXT,PRIMARY KEY(scope,key));CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY,scope TEXT,key TEXT,target TEXT,started TEXT,ended TEXT,state TEXT,error TEXT,originalId TEXT,sourceURL TEXT,version TEXT);CREATE INDEX IF NOT EXISTS attempts_history ON attempts(scope,key)")
    for (const { lease } of db.prepare("SELECT lease FROM frontier WHERE state='running'").all()) markFrontier(db, lease, 'failed', 'authority_interrupted')
    cl = courtListener(ctx, db, dir, fn => disposers.push(fn))
  }
  ctx.effect(() => () => { shutdown.abort(); for (const fn of disposers) fn(); db?.close() })
  const invoke = async (action, args, headers, exec) => {
    const signal = AbortSignal.any([shutdown.signal, ...(exec.signal ? [exec.signal] : [])])
    if (action === 'scan_preview') { const { items, coverage } = scan(args.text, args.offset); return { items, coverage } }
    open()
    if (action.startsWith('cl_')) return cl(action.slice(3), args, { ...exec, signal })
    const scope = args.caseId ? keyOf(args.caseId) : ''
    if (scope && scope !== args.caseId) fail('authority_case_denied')
    const read = ['list', 'resolve', 'summary', 'extract', 'registry'].includes(action)
    const authorize = async () => {
      if (!scope) fail('authority_case_required')
      if ((await request(api + 'cases/cases/get?id=' + encodeURIComponent(scope), headers, { signal }))?.id !== scope) fail('authority_case_denied')
      if (process.env.JUSCITE_TEAM_MODE === '1') {
        const ack = await request(api + 'workspace/team/authorize', headers, { body: { kind: 'case', resourceId: scope, action: read ? 'read' : 'write' }, signal })
        if (!ack?.ok || ack.allowed !== true || !ack.principalId) fail('authority_case_denied')
      }
    }
    if (!scope && action === 'list') return { items: [], total: 0, next: null }
    if (!scope && action === 'summary') return { queued: 0, failed: 0, running: 0 }
    if (scope || action !== 'extract') await authorize()
    if (scope && !db.prepare('SELECT 1 FROM namespace WHERE scope=? LIMIT 1').get(scope)) upsertAuthority(db, scope, { namespaces: baseline, origin: 'core' }, false)
    const registry = () => scope ? db.prepare('SELECT data,source,origin,changed FROM namespace WHERE scope=? ORDER BY prefix').all(scope).map(({ data, ...info }) => ({ ...JSON.parse(data), ...info })) : baseline
    if (action === 'registry') return { namespaces: registry(), pairs: db.prepare('SELECT a,b,source,origin,changed FROM equivalence WHERE scope=?').all(scope) }
    if (action === 'manual') return upsertAuthority(db, scope, args, true)
    if (action === 'reload') return upsertAuthority(db, scope, args.namespaces || args.pairs ? args : { namespaces: baseline, origin: 'core' }, false)
    if (action === 'resolve') return resolveEquivalence(db, scope, args.key)
    if (action === 'extract') return runExtractAction({ dir, args, registry, checkStatute, signal })
    if (action === 'summary') { const c = { queued: 0, failed: 0, running: 0 }; for (const { state, n } of db.prepare('SELECT state,COUNT(*) n FROM frontier WHERE scope=? GROUP BY state').all(scope)) if (Object.hasOwn(c, state)) c[state] = n; return c }
    if (action === 'list') return listFrontier(db, scope, args.offset)
    return runFrontierAction({ db, scope, action, args, active, shutdown, request, headers, signal, authorize })
  }
  const run = async (action, args, headers, exec) => { try { return { ok: true, ...await invoke(action, args, headers, exec) } } catch (e) { return { ok: false, code: /^(cl|authority)_[a-z_]+$/.test(e.code) ? e.code : 'authority_unavailable' } } }
  ctx.effect(() => ctx.connection.fetch.register({
    path: `${API_PREFIX.legal}/authorities`, methods: ['GET', 'POST'], requestBody: 'buffered',
    async fetch(req) {
      const args = req.method === 'GET' ? { action: 'summary', caseId: new URL(req.url).searchParams.get('caseId') } : await req.json()
      const res = await run(args.action, args, req.headers, { signal: req.signal })
      return Response.json(res, { status: res.ok ? 200 : 422, headers: NO_STORE_HEADERS })
    },
  }), 'legal: authorities')
  registerAuthorityTools(ctx, defineTool, run)
}
