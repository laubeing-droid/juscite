// ── P13-W06（A0815 元典余额/积分快照）与（A0807 探针状态并入同前缀）──
// 来源：ResearchCore apps/buddy/service/src/usage/balance.rs / credits.rs 的解析/快照/月汇总
// 意图（AGPL-3.0，record 卡仅语义移植；未复制源码，不引入第二数据库/采集服务）。
// 设计：
//   - createProviderStatus({dataDir}) 用 node:sqlite 单库（workspace-data/provider-status/status.db）
//     保存 provider_status(key, payload_json, fetched_at)、余额历史与回执计数；
//     账户指纹决定 key，换账户不串缓存。
//   - 余额刷新经现 runtime MCP 面：GET /v1/runtime/mcp/catalog 找 yuandian_get_user_balance，
//     POST /v1/runtime/mcp/call；不复制 McpClient/第二 MCP 桥、不读 DeepSeek/主模型 apiKey。
//   - 积分用整数文本/BigInt 算术；countBalance 缺失 = unknown（不填 0）；isError/缺
//     pointBalance/未知码都准确判失败或 unknown；断网保旧值 + 记录 refresh_error。
//   - 月汇总只基于本地真实快照差额（上升/下降/本地重置/跨月分明）；费用无回执一律
//     UNKNOWN（不拿余额差推断消费）。
//   - 挂载路由：/api/juscite-workspace/provider-status/{cached,refresh,month}
//     （OCR 探针缓存并入同前缀由 material-ocr.js mountOcrStatus 追加）。
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

function parseIntegerText(value) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null
    return BigInt(value).toString()
  }
  if (typeof value === 'string' && /^\s*-?\d+\s*$/.test(value)) return BigInt(value.trim()).toString()
  return null
}

function tryJson(text) {
  try { return JSON.parse(text) } catch { return undefined }
}

function unwrapTextContent(value) {
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value.content)) {
    for (const part of value.content) {
      if (part && typeof part === 'object' && typeof part.text === 'string') {
        const parsed = tryJson(part.text)
        if (parsed !== undefined) return parsed
      }
    }
  }
  return value
}

/**
 * 解析元典 MCP 余额工具结果，覆盖：
 *   - structuredContent 双层包装（{structuredContent:{structuredContent:{...}}}）
 *   - structuredContent → content[text JSON]
 *   - 顶层 content[text JSON]
 *   - isError === true → 失败
 *   - 缺 pointBalance → 失败（不填 0）
 *   - countBalance 缺失/非整数 → count=null + countUnknown:true（不填 0）
 * 返回 {ok, kind, pointBalance?, count?, countUnknown?, rawKind?, error?}；pointBalance 为整数文本。
 */
export function parseYuandianBalance(raw) {
  if (raw === undefined || raw === null) return { ok: false, kind: 'empty', error: 'empty_balance_result' }
  if (typeof raw === 'string') {
    const parsed = tryJson(raw)
    if (parsed === undefined) return { ok: false, kind: 'invalid_payload', error: 'balance_not_json' }
    return parseYuandianBalance(parsed)
  }
  if (typeof raw !== 'object') return { ok: false, kind: 'invalid_payload', error: 'balance_not_object' }
  if (raw.isError === true) return { ok: false, kind: 'is_error', error: 'mcp_tool_error' }
  let rawKind = 'structured'
  let value = raw
  // 双层 structuredContent 包装（最多剥两层）
  let structured = raw.structuredContent ?? raw.structured_content
  if (structured && typeof structured === 'object') {
    let inner = structured
    if (inner.structuredContent && typeof inner.structuredContent === 'object') {
      inner = inner.structuredContent
      rawKind = 'structured_double_wrap'
    }
    if (inner.isError === true) return { ok: false, kind: 'is_error', error: 'mcp_tool_error' }
    if (inner.content !== undefined || inner.pointBalance !== undefined || inner.point_balance !== undefined) value = inner
    else value = structured
  } else if (raw.content !== undefined) {
    rawKind = 'text_json'
    value = raw
  }
  // text JSON 包装（content 数组或纯文本）
  if (value && typeof value === 'object' && value.pointBalance === undefined && value.point_balance === undefined) {
    const unwrapped = unwrapTextContent(value)
    if (unwrapped !== value) {
      if (rawKind === 'structured') rawKind = 'structured_content_text'
      value = unwrapped
    } else if (typeof value.text === 'string') {
      const parsed = tryJson(value.text)
      if (parsed !== undefined) { rawKind = 'text_json'; value = parsed }
    }
  }
  if (typeof value === 'string') {
    const parsed = tryJson(value)
    if (parsed === undefined) return { ok: false, kind: 'invalid_payload', error: 'balance_text_not_json' }
    rawKind = 'text_json'
    value = parsed
  }
  if (!value || typeof value !== 'object') return { ok: false, kind: 'invalid_payload', error: 'balance_payload_invalid' }
  // 常见嵌套 data/result 壳
  const container = value.pointBalance === undefined && value.point_balance === undefined
    ? (value.data && typeof value.data === 'object' ? value.data : value.result && typeof value.result === 'object' ? value.result : value)
    : value
  const pointRaw = container.pointBalance ?? container.point_balance ?? container.balance
  const pointBalance = parseIntegerText(pointRaw)
  if (pointBalance === null) {
    if (pointRaw === undefined || pointRaw === null) return { ok: false, kind: 'missing_point_balance', error: 'point_balance_missing' }
    return { ok: false, kind: 'invalid_point_balance', error: 'point_balance_invalid' }
  }
  const countRaw = container.countBalance ?? container.count_balance ?? container.count
  const count = parseIntegerText(countRaw)
  return {
    ok: true,
    kind: 'balance',
    pointBalance,
    count: count === null ? null : count,
    countUnknown: count === null,
    rawKind,
  }
}

/** 相邻快照差额分类（上升/下降/本地重置/相同）与差值文本。 */
export function balanceView(current, previous) {
  if (!current || current.ok !== true) return { delta: null, deltaKind: 'unknown' }
  if (!previous || previous.ok !== true || previous.pointBalance === undefined) {
    return { delta: null, deltaKind: 'baseline', previous: null }
  }
  const delta = BigInt(current.pointBalance) - BigInt(previous.pointBalance)
  let deltaKind = delta > 0n ? 'increase' : delta < 0n ? 'decrease' : 'same'
  if (deltaKind !== 'same' && current.count !== null && current.count !== undefined
    && previous.count !== null && previous.count !== undefined
    && BigInt(current.count) < BigInt(previous.count)) {
    deltaKind = 'reset'
  }
  return {
    delta: delta.toString(),
    deltaKind,
    previous: {
      pointBalance: previous.pointBalance,
      count: previous.count ?? null,
      fetchedAt: previous.fetchedAt ?? null,
    },
  }
}

function monthOf(ms) {
  return new Date(ms).toISOString().slice(0, 7)
}

/**
 * provider 状态服务：sqlite 缓存/历史 + 解析 + 月汇总。
 * @param {{dataDir: string, now?: () => number}} options
 */
export function createProviderStatus({ dataDir, now = () => Date.now() } = {}) {
  const root = join(dataDir, 'workspace-data', 'provider-status')
  mkdirSync(root, { recursive: true })
  const db = new DatabaseSync(join(root, 'status.db'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS provider_status (
      key TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      fetched_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS provider_balance_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      point_balance TEXT NOT NULL,
      count_balance TEXT,
      delta TEXT,
      delta_kind TEXT,
      raw_json TEXT
    );
    CREATE TABLE IF NOT EXISTS provider_status_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account TEXT NOT NULL,
      at INTEGER NOT NULL,
      outcome TEXT NOT NULL
    );
  `)
  const cacheKey = (accountFingerprint) => `yuandian:balance:${accountFingerprint}`

  function recordReceipt(accountFingerprint, outcome, at = now()) {
    db.prepare('INSERT INTO provider_status_receipts (account, at, outcome) VALUES (?, ?, ?)').run(accountFingerprint, at, outcome)
    return { ok: true, outcome, at }
  }

  function readCached(accountFingerprint) {
    const row = db.prepare('SELECT payload_json, fetched_at FROM provider_status WHERE key = ?').get(cacheKey(accountFingerprint))
    if (!row) return { ok: false, cached: false, error: 'provider_status_missing' }
    let payload = {}
    try { payload = JSON.parse(row.payload_json) } catch {}
    return { ok: payload.ok !== false, cached: true, ...payload, fetchedAt: row.fetched_at }
  }

  function writeStatus(accountFingerprint, payload, at) {
    db.prepare('INSERT INTO provider_status (key, payload_json, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload_json = excluded.payload_json, fetched_at = excluded.fetched_at')
      .run(cacheKey(accountFingerprint), JSON.stringify(payload), at)
  }

  /**
   * 刷新余额：callBalance() 返回 MCP 原始结果（同步/异步）。
   * 成功 → 更新快照 + 历史 + 回执；解析失败/调用失败 → 保留旧缓存并附 refresh_error
   * （无旧值则具名失败，绝不伪造 0）。
   */
  async function refreshBalance({ accountFingerprint, callBalance } = {}) {
    if (typeof accountFingerprint !== 'string' || !accountFingerprint) throw new Error('accountFingerprint is required')
    const at = now()
    let raw
    try {
      raw = await callBalance()
    } catch (error) {
      const code = error?.code ?? error?.name ?? 'error'
      const prior = readCached(accountFingerprint)
      recordReceipt(accountFingerprint, 'failed', at)
      const refreshError = { code: String(code), message: error instanceof Error ? error.message : String(error), at }
      if (prior.cached) {
        const payload = { ...prior, refresh_error: refreshError, stale: true }
        delete payload.cached
        writeStatus(accountFingerprint, payload, prior.fetchedAt ?? at)
        return { ...payload, ok: true, cached: true, stale: true, refresh_error: refreshError }
      }
      return { ok: false, cached: false, error: 'balance_unavailable', errorCode: String(code), refresh_error: refreshError }
    }
    const parsed = parseYuandianBalance(raw)
    if (!parsed.ok) {
      const prior = readCached(accountFingerprint)
      recordReceipt(accountFingerprint, parsed.kind === 'is_error' ? 'is_error' : 'failed', at)
      const refreshError = { code: parsed.kind, message: parsed.error ?? parsed.kind, at }
      if (prior.cached) {
        const payload = { ...prior, refresh_error: refreshError, stale: true }
        delete payload.cached
        writeStatus(accountFingerprint, payload, prior.fetchedAt ?? at)
        return { ...payload, ok: true, cached: true, stale: true, refresh_error: refreshError }
      }
      return { ok: false, cached: false, error: parsed.error ?? parsed.kind, kind: parsed.kind, refresh_error: refreshError }
    }
    const prior = readCached(accountFingerprint)
    const previous = prior.cached ? { ok: true, pointBalance: prior.pointBalance, count: prior.count, fetchedAt: prior.fetchedAt } : undefined
    const view = balanceView(parsed, previous)
    const payload = {
      ok: true,
      accountFingerprint,
      pointBalance: parsed.pointBalance,
      count: parsed.count,
      countUnknown: parsed.countUnknown,
      rawKind: parsed.rawKind,
      fetchedAt: at,
      delta: view.delta,
      deltaKind: view.deltaKind,
      ...(view.previous ? { previous: view.previous } : {}),
      raw: typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : { value: raw },
    }
    writeStatus(accountFingerprint, payload, at)
    db.prepare('INSERT INTO provider_balance_history (account, fetched_at, point_balance, count_balance, delta, delta_kind, raw_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(accountFingerprint, at, parsed.pointBalance, parsed.count, view.delta, view.deltaKind, JSON.stringify(payload.raw))
    recordReceipt(accountFingerprint, 'success', at)
    return { ...payload, cached: false, stale: false }
  }

  /** 月汇总：按 UTC 月聚合本地真实快照差额与回执计数；费用无回执 = UNKNOWN。 */
  function monthOverview(accountFingerprint, { month } = {}) {
    const rows = db.prepare('SELECT fetched_at, point_balance, count_balance, delta, delta_kind FROM provider_balance_history WHERE account = ? ORDER BY fetched_at, id').all(accountFingerprint)
    const receipts = db.prepare('SELECT at, outcome FROM provider_status_receipts WHERE account = ? ORDER BY at').all(accountFingerprint)
    const byMonth = new Map()
    for (const row of rows) {
      const key = monthOf(Number(row.fetched_at))
      if (!byMonth.has(key)) byMonth.set(key, { month: key, snapshots: [], receipts: { success: 0, failed: 0, cached: 0, is_error: 0 } })
      byMonth.get(key).snapshots.push(row)
    }
    for (const row of receipts) {
      const key = monthOf(Number(row.at))
      if (!byMonth.has(key)) byMonth.set(key, { month: key, snapshots: [], receipts: { success: 0, failed: 0, cached: 0, is_error: 0 } })
      const bucket = byMonth.get(key).receipts
      if (row.outcome in bucket) bucket[row.outcome] += 1
    }
    const months = [...byMonth.values()]
      .filter((entry) => !month || entry.month === month)
      .sort((a, b) => b.month.localeCompare(a.month))
      .map(({ month: key, snapshots, receipts: counts }) => {
        const first = snapshots[0]
        const latest = snapshots.at(-1)
        const delta = first && latest ? (BigInt(latest.point_balance) - BigInt(first.point_balance)).toString() : null
        const changes = snapshots.filter((row) => row.delta_kind).map((row) => ({
          at: Number(row.fetched_at), delta: row.delta, deltaKind: row.delta_kind, pointBalance: row.point_balance,
        }))
        return {
          month: key,
          snapshots: snapshots.length,
          first: first ? { at: Number(first.fetched_at), pointBalance: first.point_balance, count: first.count_balance ?? null } : null,
          latest: latest ? { at: Number(latest.fetched_at), pointBalance: latest.point_balance, count: latest.count_balance ?? null } : null,
          delta,
          increases: changes.filter((c) => c.deltaKind === 'increase').length,
          decreases: changes.filter((c) => c.deltaKind === 'decrease').length,
          resets: changes.filter((c) => c.deltaKind === 'reset').length,
          changes,
          receipts: counts,
          cost: 'UNKNOWN',
          costNote: '费用无回执标 UNKNOWN；余额变化不能分解为当日消费（充值/其他客户端/价格变化等）',
        }
      })
    return {
      ok: true,
      accountFingerprint,
      months,
      cost: 'UNKNOWN',
      note: '元典积分计数只来自本地真实 MCP 业务回执，与模型 Token/金额分开展示；费用无回执标 UNKNOWN。',
    }
  }

  return {
    readCached,
    refreshBalance,
    monthOverview,
    recordReceipt,
    parseYuandianBalance,
    balanceView,
    close() { try { db.close() } catch { /* 已关闭 */ } },
  }
}

export function accountFingerprintOf(accountRef) {
  const raw = String(accountRef ?? '').trim() || 'default'
  return createHash('sha256').update(raw).digest('hex').slice(0, 16)
}

/** 受限回环 JSON 调用（仅本机 http，附带 runtime token，不记录 key/正文）。 */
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
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
    signal: signal ?? AbortSignal.timeout(15_000),
  })
  if (!response.ok) {
    let detail = ''
    try { detail = (await response.json())?.error ?? '' } catch {}
    throw Object.assign(new Error(`runtime_http_${response.status}${detail ? ':' + detail : ''}`), { code: `runtime_http_${response.status}` })
  }
  return response.json()
}

/** 在现 MCP 目录中找元典余额工具（serverId/toolName 匹配 yuandian + balance）。 */
export function findYuandianBalanceTool(catalog) {
  const tools = Array.isArray(catalog?.tools) ? catalog.tools
    : Array.isArray(catalog) ? catalog : []
  return tools.find((tool) => {
    const server = String(tool?.serverId ?? '')
    const name = String(tool?.toolName ?? tool?.name ?? '')
    return /yuandian|元典/i.test(server) && /balance|余额|积分/i.test(name)
  }) ?? null
}

/** 首次刷新且未带 threadId 时建/复用一个仅服务状态的线程（无 LLM 回合/案件正文）。 */
async function ensureServiceThread(loopback) {
  const SERVICE_THREAD_TITLE = '服务状态·元典余额'
  try {
    const listed = await loopback('/v1/threads?limit=100', { method: 'GET' })
    const existing = (listed?.threads ?? []).find((row) => row?.title === SERVICE_THREAD_TITLE && row?.id)
    if (existing) return existing.id
  } catch { /* 列表不可用则尝试创建 */ }
  const created = await loopback('/v1/threads', { method: 'POST', body: { title: SERVICE_THREAD_TITLE, mode: 'agent' } })
  if (!created?.id) throw Object.assign(new Error('service_thread_unavailable'), { code: 'service_thread_unavailable' })
  return created.id
}

/**
 * 挂载 /api/juscite-workspace/provider-status/*（cached/refresh/month）。
 * deps: { dataDir, loopback?, accountRef?, callBalance? }（callBalance 仅测试缝）。
 */
export function mountProviderStatus(ctx, { dataDir, loopback = runtimeLoopback, accountRef, callBalance } = {}) {
  const status = createProviderStatus({ dataDir: dataDir ?? process.env.JUSCITE_DATA_DIR })
  ctx.effect(() => () => status.close())
  const resolveAccount = async () => {
    if (typeof accountRef === 'function') return accountRef()
    if (typeof accountRef === 'string' && accountRef) return accountRef
    const fromEnv = process.env.JUSCITE_YUANDIAN_ACCOUNT
    if (fromEnv) return fromEnv
    try {
      const stored = await ctx.keychain?.get?.('provider-status.account')
      if (stored) return stored
    } catch { /* keychain 不可用 → default 指纹 */ }
    return 'default'
  }
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/provider-status${suffix}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return await handler(request)
      } catch (error) {
        return json({ ok: false, error: error?.code ?? error?.name ?? 'provider_status_failed', message: error instanceof Error ? error.message : String(error) }, error?.status ?? 400)
      }
    },
  }))
  route('/cached', ['GET', 'HEAD'], async () => {
    const fingerprint = accountFingerprintOf(await resolveAccount())
    return json(status.readCached(fingerprint))
  })
  route('/refresh', ['POST'], async (request) => {
    let body = {}
    try { body = (await request.json()) ?? {} } catch { body = {} }
    const fingerprint = accountFingerprintOf(body.account ?? await resolveAccount())
    let call
    if (typeof callBalance === 'function') {
      call = () => callBalance()
    } else {
      let catalog
      try { catalog = await loopback('/v1/runtime/mcp/catalog', { method: 'GET', signal: request.signal }) }
      catch (error) {
        return json({ ok: false, error: 'mcp_directory_unavailable', message: error instanceof Error ? error.message : String(error) }, 503)
      }
      const tool = findYuandianBalanceTool(catalog)
      if (!tool) return json({ ok: false, error: 'provider_tool_unavailable', message: '未在 MCP 目录发现元典余额工具（yuandian_get_user_balance）' }, 503)
      let threadId = typeof body.threadId === 'string' && body.threadId ? body.threadId : ''
      if (!threadId) {
        try { threadId = await ensureServiceThread(loopback) }
        catch (error) {
          return json({ ok: false, error: 'provider_thread_unavailable', message: error instanceof Error ? error.message : String(error) }, 503)
        }
      }
      const toolId = String(tool.toolId ?? `${tool.serverId}/${tool.toolName}`)
      call = () => loopback('/v1/runtime/mcp/call', {
        method: 'POST',
        body: { threadId, toolId, arguments: {} },
        signal: request.signal,
      })
    }
    const result = await status.refreshBalance({ accountFingerprint: fingerprint, callBalance: call })
    return json(result, result.ok === false && result.cached !== true && result.error === 'balance_unavailable' ? 503 : 200)
  })
  route('/month', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const fingerprint = accountFingerprintOf(url.searchParams.get('account') ?? await resolveAccount())
    const month = url.searchParams.get('month') || undefined
    return json(status.monthOverview(fingerprint, { month }))
  })
  return status
}

// ---------------------------------------------------------------------------
// A0807：OCR 探针缓存并入 /api/juscite-workspace/provider-status/* 同前缀
// ---------------------------------------------------------------------------
export function mountOcrStatus(ctx, { dataDir, ocrService, probes } = {}) {
  const status = createProviderStatus({ dataDir: dataDir ?? process.env.JUSCITE_DATA_DIR })
  ctx.effect(() => () => status.close())
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/provider-status${suffix}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return await handler(request)
      } catch (error) {
        return json({ ok: false, error: error?.code ?? error?.name ?? 'ocr_status_failed', message: error instanceof Error ? error.message : String(error) }, error?.status ?? 400)
      }
    },
  }))
  route('/ocr', ['GET', 'HEAD'], async () => {
    const cached = probes ? await probes.readAll() : null
    return json({
      ok: true,
      probes: cached ?? {},
      modelList: { available: false, note: '探针只验证连通与凭据，不声明生成质量/strict 支持；模型清单不冒生成质量或 strict 能力。' },
    })
  })
  route('/ocr/verify', ['POST'], async (request) => {
    let body = {}
    try { body = (await request.json()) ?? {} } catch { body = {} }
    const engine = String(body.engine ?? 'user-endpoint')
    if (!probes) return json({ ok: false, error: 'ocr_probe_unavailable', message: 'OCR 探针服务未接线' }, 503)
    const result = await probes.verify(engine, { force: body.force === true, signal: request.signal })
    return json({ ok: true, ...result, modelList: { available: false, note: '探针不声明生成质量/strict 支持' } })
  })
  route('/ocr/config', ['POST'], async (request) => {
    // 配置/凭据/disabled 变化后调用方触发失效（或 verify 内部指纹比对自动失效）
    if (!probes) return json({ ok: false, error: 'ocr_probe_unavailable' }, 503)
    await probes.invalidate()
    return json({ ok: true, invalidated: true })
  })
  return status
}
