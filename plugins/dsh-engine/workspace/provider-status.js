// ── P13-W06（A0815 元典余额/积分快照）与（A0807 探针状态并入同前缀）──
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
const tryJson = (text) => { try { return JSON.parse(text) } catch { return undefined } }

function parseIntegerText(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value).toString() : null
  if (typeof value === 'string' && /^\s*-?\d+\s*$/.test(value)) return BigInt(value.trim()).toString()
  return null
}

function unwrapTextContent(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.content)) return value
  for (const part of value.content) {
    if (part && typeof part === 'object' && typeof part.text === 'string') {
      const parsed = tryJson(part.text)
      if (parsed !== undefined) return parsed
    }
  }
  return value
}

function unwrapBalancePayload(raw) {
  let rawKind = 'structured', value = raw
  const structured = raw.structuredContent ?? raw.structured_content
  if (structured && typeof structured === 'object') {
    let inner = structured
    if (inner.structuredContent && typeof inner.structuredContent === 'object') {
      inner = inner.structuredContent
      rawKind = 'structured_double_wrap'
    }
    if (inner.isError === true) return { error: { ok: false, kind: 'is_error', error: 'mcp_tool_error' } }
    value = (inner.content !== undefined || inner.pointBalance !== undefined || inner.point_balance !== undefined) ? inner : structured
  } else if (raw.content !== undefined) rawKind = 'text_json'
  if (value && typeof value === 'object' && value.pointBalance === undefined && value.point_balance === undefined) {
    const unwrapped = unwrapTextContent(value)
    if (unwrapped !== value) { if (rawKind === 'structured') rawKind = 'structured_content_text'; value = unwrapped }
    else if (typeof value.text === 'string') {
      const parsed = tryJson(value.text)
      if (parsed !== undefined) { rawKind = 'text_json'; value = parsed }
    }
  }
  if (typeof value === 'string') {
    const parsed = tryJson(value)
    if (parsed === undefined) return { error: { ok: false, kind: 'invalid_payload', error: 'balance_text_not_json' } }
    rawKind = 'text_json'; value = parsed
  }
  return { rawKind, value }
}

/** 解析元典 MCP 余额工具结果；pointBalance 为整数文本，缺失/非法不填 0。 */
export function parseYuandianBalance(raw) {
  if (raw === undefined || raw === null) return { ok: false, kind: 'empty', error: 'empty_balance_result' }
  if (typeof raw === 'string') {
    const parsed = tryJson(raw)
    return parsed === undefined ? { ok: false, kind: 'invalid_payload', error: 'balance_not_json' } : parseYuandianBalance(parsed)
  }
  if (typeof raw !== 'object') return { ok: false, kind: 'invalid_payload', error: 'balance_not_object' }
  if (raw.isError === true) return { ok: false, kind: 'is_error', error: 'mcp_tool_error' }
  const { error, rawKind, value } = unwrapBalancePayload(raw)
  if (error) return error
  if (!value || typeof value !== 'object') return { ok: false, kind: 'invalid_payload', error: 'balance_payload_invalid' }
  const container = value.pointBalance === undefined && value.point_balance === undefined
    ? (value.data && typeof value.data === 'object' ? value.data : value.result && typeof value.result === 'object' ? value.result : value)
    : value
  const pointRaw = container.pointBalance ?? container.point_balance ?? container.balance
  const pointBalance = parseIntegerText(pointRaw)
  if (pointBalance === null) {
    return pointRaw === undefined || pointRaw === null
      ? { ok: false, kind: 'missing_point_balance', error: 'point_balance_missing' }
      : { ok: false, kind: 'invalid_point_balance', error: 'point_balance_invalid' }
  }
  const count = parseIntegerText(container.countBalance ?? container.count_balance ?? container.count)
  return { ok: true, kind: 'balance', pointBalance, count, countUnknown: count === null, rawKind }
}

/** 相邻快照差额分类（上升/下降/本地重置/相同）与差值文本。 */
export function balanceView(current, previous) {
  if (!current || current.ok !== true) return { delta: null, deltaKind: 'unknown' }
  if (!previous || previous.ok !== true || previous.pointBalance === undefined) return { delta: null, deltaKind: 'baseline', previous: null }
  const delta = BigInt(current.pointBalance) - BigInt(previous.pointBalance)
  let deltaKind = delta > 0n ? 'increase' : delta < 0n ? 'decrease' : 'same'
  if (deltaKind !== 'same' && current.count != null && previous.count != null && BigInt(current.count) < BigInt(previous.count)) deltaKind = 'reset'
  return { delta: delta.toString(), deltaKind, previous: { pointBalance: previous.pointBalance, count: previous.count ?? null, fetchedAt: previous.fetchedAt ?? null } }
}

const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7)
const cacheKey = (fp) => `yuandian:balance:${fp}`

function openStatusDb(dataDir) {
  const root = join(dataDir, 'workspace-data', 'provider-status')
  mkdirSync(root, { recursive: true })
  const db = new DatabaseSync(join(root, 'status.db'))
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS provider_status (key TEXT PRIMARY KEY, payload_json TEXT NOT NULL, fetched_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS provider_balance_history (id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, fetched_at INTEGER NOT NULL, point_balance TEXT NOT NULL, count_balance TEXT, delta TEXT, delta_kind TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS provider_status_receipts (id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, at INTEGER NOT NULL, outcome TEXT NOT NULL);`)
  return db
}

function preserveCachedOnError(store, accountFingerprint, at, receiptOutcome, refreshError, fallback) {
  const prior = store.readCached(accountFingerprint)
  store.recordReceipt(accountFingerprint, receiptOutcome, at)
  if (prior.cached) {
    const payload = { ...prior, refresh_error: refreshError, stale: true }
    delete payload.cached
    store.writeStatus(accountFingerprint, payload, prior.fetchedAt ?? at)
    return { ...payload, ok: true, cached: true, stale: true, refresh_error: refreshError }
  }
  return { ok: false, cached: false, ...fallback, refresh_error: refreshError }
}

async function refreshBalanceImpl(store, { accountFingerprint, callBalance } = {}) {
  if (typeof accountFingerprint !== 'string' || !accountFingerprint) throw new Error('accountFingerprint is required')
  const at = store.now()
  let raw
  try { raw = await callBalance() } catch (error) {
    const code = String(error?.code ?? error?.name ?? 'error')
    return preserveCachedOnError(store, accountFingerprint, at, 'failed',
      { code, message: error instanceof Error ? error.message : String(error), at },
      { error: 'balance_unavailable', errorCode: code })
  }
  const parsed = parseYuandianBalance(raw)
  if (!parsed.ok) {
    return preserveCachedOnError(store, accountFingerprint, at, parsed.kind === 'is_error' ? 'is_error' : 'failed',
      { code: parsed.kind, message: parsed.error ?? parsed.kind, at },
      { error: parsed.error ?? parsed.kind, kind: parsed.kind })
  }
  const prior = store.readCached(accountFingerprint)
  const previous = prior.cached ? { ok: true, pointBalance: prior.pointBalance, count: prior.count, fetchedAt: prior.fetchedAt } : undefined
  const view = balanceView(parsed, previous)
  const payload = {
    ok: true, accountFingerprint, pointBalance: parsed.pointBalance, count: parsed.count, countUnknown: parsed.countUnknown,
    rawKind: parsed.rawKind, fetchedAt: at, delta: view.delta, deltaKind: view.deltaKind,
    ...(view.previous ? { previous: view.previous } : {}),
    raw: typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : { value: raw },
  }
  store.writeStatus(accountFingerprint, payload, at)
  store.db.prepare('INSERT INTO provider_balance_history (account, fetched_at, point_balance, count_balance, delta, delta_kind, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(accountFingerprint, at, parsed.pointBalance, parsed.count, view.delta, view.deltaKind, JSON.stringify(payload.raw))
  store.recordReceipt(accountFingerprint, 'success', at)
  return { ...payload, cached: false, stale: false }
}

function monthOverviewImpl(db, accountFingerprint, { month } = {}) {
  const rows = db.prepare('SELECT fetched_at, point_balance, count_balance, delta, delta_kind FROM provider_balance_history WHERE account = ? ORDER BY fetched_at, id').all(accountFingerprint)
  const receipts = db.prepare('SELECT at, outcome FROM provider_status_receipts WHERE account = ? ORDER BY at').all(accountFingerprint)
  const byMonth = new Map()
  const ensure = (key) => {
    if (!byMonth.has(key)) byMonth.set(key, { month: key, snapshots: [], receipts: { success: 0, failed: 0, cached: 0, is_error: 0 } })
    return byMonth.get(key)
  }
  for (const row of rows) ensure(monthOf(Number(row.fetched_at))).snapshots.push(row)
  for (const row of receipts) { const b = ensure(monthOf(Number(row.at))).receipts; if (row.outcome in b) b[row.outcome] += 1 }
  const months = [...byMonth.values()].filter((e) => !month || e.month === month).sort((a, b) => b.month.localeCompare(a.month))
    .map(({ month: key, snapshots, receipts: counts }) => {
      const first = snapshots[0], latest = snapshots.at(-1)
      const delta = first && latest ? (BigInt(latest.point_balance) - BigInt(first.point_balance)).toString() : null
      const changes = snapshots.filter((r) => r.delta_kind).map((r) => ({ at: Number(r.fetched_at), delta: r.delta, deltaKind: r.delta_kind, pointBalance: r.point_balance }))
      return {
        month: key, snapshots: snapshots.length,
        first: first ? { at: Number(first.fetched_at), pointBalance: first.point_balance, count: first.count_balance ?? null } : null,
        latest: latest ? { at: Number(latest.fetched_at), pointBalance: latest.point_balance, count: latest.count_balance ?? null } : null,
        delta, increases: changes.filter((c) => c.deltaKind === 'increase').length,
        decreases: changes.filter((c) => c.deltaKind === 'decrease').length, resets: changes.filter((c) => c.deltaKind === 'reset').length,
        changes, receipts: counts, cost: 'UNKNOWN',
        costNote: '费用无回执标 UNKNOWN；余额变化不能分解为当日消费（充值/其他客户端/价格变化等）',
      }
    })
  return { ok: true, accountFingerprint, months, cost: 'UNKNOWN', note: '元典积分计数只来自本地真实 MCP 业务回执，与模型 Token/金额分开展示；费用无回执标 UNKNOWN。' }
}

/** provider 状态服务：sqlite 缓存/历史 + 解析 + 月汇总。 */
export function createProviderStatus({ dataDir, now = () => Date.now() } = {}) {
  const db = openStatusDb(dataDir)
  const recordReceipt = (fp, outcome, at = now()) => {
    db.prepare('INSERT INTO provider_status_receipts (account, at, outcome) VALUES (?, ?, ?)').run(fp, at, outcome)
    return { ok: true, outcome, at }
  }
  const readCached = (fp) => {
    const row = db.prepare('SELECT payload_json, fetched_at FROM provider_status WHERE key = ?').get(cacheKey(fp))
    if (!row) return { ok: false, cached: false, error: 'provider_status_missing' }
    const payload = tryJson(row.payload_json) ?? {}
    return { ok: payload.ok !== false, cached: true, ...payload, fetchedAt: row.fetched_at }
  }
  const writeStatus = (fp, payload, at) => {
    db.prepare('INSERT INTO provider_status (key, payload_json, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload_json = excluded.payload_json, fetched_at = excluded.fetched_at')
      .run(cacheKey(fp), JSON.stringify(payload), at)
  }
  const store = { db, now, recordReceipt, readCached, writeStatus }
  return {
    readCached, recordReceipt, parseYuandianBalance, balanceView,
    refreshBalance: (opts) => refreshBalanceImpl(store, opts),
    monthOverview: (fp, opts) => monthOverviewImpl(db, fp, opts),
    close() { try { db.close() } catch { /* 已关闭 */ } },
  }
}

export function accountFingerprintOf(accountRef) {
  return createHash('sha256').update(String(accountRef ?? '').trim() || 'default').digest('hex').slice(0, 16)
}

async function runtimeLoopback(path, { method = 'GET', body, signal } = {}) {
  const root = process.env.JUSCITE_RUNTIME_URL
  if (!root) throw Object.assign(new Error('runtime_loopback_unavailable'), { code: 'runtime_loopback_unavailable' })
  const target = new URL(path, root)
  if (target.protocol !== 'http:' || target.username || target.password || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname))
    throw Object.assign(new Error('runtime_loopback_blocked'), { code: 'runtime_loopback_blocked' })
  const headers = { accept: 'application/json' }
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN
  if (body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(target.href, {
    method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    redirect: 'error', signal: signal ?? AbortSignal.timeout(15_000),
  })
  if (!response.ok) {
    let detail = ''
    try { detail = (await response.json())?.error ?? '' } catch {}
    throw Object.assign(new Error(`runtime_http_${response.status}${detail ? ':' + detail : ''}`), { code: `runtime_http_${response.status}` })
  }
  return response.json()
}

export function findYuandianBalanceTool(catalog) {
  const tools = Array.isArray(catalog?.tools) ? catalog.tools : Array.isArray(catalog) ? catalog : []
  return tools.find((tool) => /yuandian|元典/i.test(String(tool?.serverId ?? '')) && /balance|余额|积分/i.test(String(tool?.toolName ?? tool?.name ?? ''))) ?? null
}

async function ensureServiceThread(loopback) {
  const title = '服务状态·元典余额'
  try {
    const existing = ((await loopback('/v1/threads?limit=100', { method: 'GET' }))?.threads ?? []).find((r) => r?.title === title && r?.id)
    if (existing) return existing.id
  } catch { /* 列表不可用则尝试创建 */ }
  const created = await loopback('/v1/threads', { method: 'POST', body: { title, mode: 'agent' } })
  if (!created?.id) throw Object.assign(new Error('service_thread_unavailable'), { code: 'service_thread_unavailable' })
  return created.id
}

function registerStatusRoute(ctx, suffix, methods, fallbackCode, handler) {
  ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/provider-status${suffix}`, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try { return await handler(request) }
      catch (error) { return json({ ok: false, error: error?.code ?? error?.name ?? fallbackCode, message: error instanceof Error ? error.message : String(error) }, error?.status ?? 400) }
    },
  }))
}

async function buildBalanceCall(loopback, body, signal) {
  let catalog
  try { catalog = await loopback('/v1/runtime/mcp/catalog', { method: 'GET', signal }) }
  catch (error) { return { response: json({ ok: false, error: 'mcp_directory_unavailable', message: error instanceof Error ? error.message : String(error) }, 503) } }
  const tool = findYuandianBalanceTool(catalog)
  if (!tool) return { response: json({ ok: false, error: 'provider_tool_unavailable', message: '未在 MCP 目录发现元典余额工具（yuandian_get_user_balance）' }, 503) }
  let threadId = typeof body.threadId === 'string' && body.threadId ? body.threadId : ''
  if (!threadId) {
    try { threadId = await ensureServiceThread(loopback) }
    catch (error) { return { response: json({ ok: false, error: 'provider_thread_unavailable', message: error instanceof Error ? error.message : String(error) }, 503) } }
  }
  const toolId = String(tool.toolId ?? `${tool.serverId}/${tool.toolName}`)
  return { call: () => loopback('/v1/runtime/mcp/call', { method: 'POST', body: { threadId, toolId, arguments: {} }, signal }) }
}

/** 挂载 /api/juscite-workspace/provider-status/*（cached/refresh/month）。 */
export function mountProviderStatus(ctx, { dataDir, loopback = runtimeLoopback, accountRef, callBalance } = {}) {
  const status = createProviderStatus({ dataDir: dataDir ?? process.env.JUSCITE_DATA_DIR })
  ctx.effect(() => () => status.close())
  const resolveAccount = async () => {
    if (typeof accountRef === 'function') return accountRef()
    if (typeof accountRef === 'string' && accountRef) return accountRef
    if (process.env.JUSCITE_YUANDIAN_ACCOUNT) return process.env.JUSCITE_YUANDIAN_ACCOUNT
    try { const stored = await ctx.keychain?.get?.('provider-status.account'); if (stored) return stored } catch {}
    return 'default'
  }
  registerStatusRoute(ctx, '/cached', ['GET', 'HEAD'], 'provider_status_failed', async () => json(status.readCached(accountFingerprintOf(await resolveAccount()))))
  registerStatusRoute(ctx, '/refresh', ['POST'], 'provider_status_failed', async (request) => {
    let body = {}; try { body = (await request.json()) ?? {} } catch {}
    const fingerprint = accountFingerprintOf(body.account ?? await resolveAccount())
    const resolved = typeof callBalance === 'function' ? { call: () => callBalance() } : await buildBalanceCall(loopback, body, request.signal)
    if (resolved.response) return resolved.response
    const result = await status.refreshBalance({ accountFingerprint: fingerprint, callBalance: resolved.call })
    return json(result, result.ok === false && result.cached !== true && result.error === 'balance_unavailable' ? 503 : 200)
  })
  registerStatusRoute(ctx, '/month', ['GET', 'HEAD'], 'provider_status_failed', async (request) => {
    const url = new URL(request.url)
    return json(status.monthOverview(accountFingerprintOf(url.searchParams.get('account') ?? await resolveAccount()), { month: url.searchParams.get('month') || undefined }))
  })
  return status
}

export function mountOcrStatus(ctx, { dataDir, probes } = {}) {
  const status = createProviderStatus({ dataDir: dataDir ?? process.env.JUSCITE_DATA_DIR })
  ctx.effect(() => () => status.close())
  registerStatusRoute(ctx, '/ocr', ['GET', 'HEAD'], 'ocr_status_failed', async () => json({
    ok: true, probes: (probes ? await probes.readAll() : null) ?? {},
    modelList: { available: false, note: '探针只验证连通与凭据，不声明生成质量/strict 支持；模型清单不冒生成质量或 strict 能力。' },
  }))
  registerStatusRoute(ctx, '/ocr/verify', ['POST'], 'ocr_status_failed', async (request) => {
    let body = {}; try { body = (await request.json()) ?? {} } catch {}
    if (!probes) return json({ ok: false, error: 'ocr_probe_unavailable', message: 'OCR 探针服务未接线' }, 503)
    const result = await probes.verify(String(body.engine ?? 'user-endpoint'), { force: body.force === true, signal: request.signal })
    return json({ ok: true, ...result, modelList: { available: false, note: '探针不声明生成质量/strict 支持' } })
  })
  registerStatusRoute(ctx, '/ocr/config', ['POST'], 'ocr_status_failed', async () => {
    if (!probes) return json({ ok: false, error: 'ocr_probe_unavailable' }, 503)
    await probes.invalidate()
    return json({ ok: true, invalidated: true })
  })
  return status
}
