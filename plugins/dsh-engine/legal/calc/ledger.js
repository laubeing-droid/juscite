/** P09-W06 bank ledger filters, summaries, counterparty graph, and routes. */
import { calcError, centsToYuanString as yuan } from './arithmetic.js'

const LEDGER_DIRECTIONS = ['inflow', 'outflow', 'unknown']
const LEDGER_MAX_PAGE = 500
const LEDGER_EDGE_ID_LIMIT = 100
const LEDGER_EDGE_TX_LIMIT = 20

export const FINANCE_BOUNDARY = '收案按收案日，结案按结案日，实收按到账日；待收归属费用发生年，表示目前仍未收回的余额，并非历史年末快照。无日期记录请在台账补齐，统计仅供参考。'

export function normalizeLedgerFilters(input = {}) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const pick = (...keys) => { for (const key of keys) if (source[key] !== undefined && source[key] !== null) return source[key]; return undefined }
  const text = (value, label, max = 200) => {
    if (value === undefined) return ''
    if (typeof value !== 'string') throw calcError(`${label}须为文本`)
    if (value.length > max) throw calcError(`${label}过长`)
    return value.trim()
  }
  const caseId = text(pick('caseId', 'case_id'), '案件筛选')
  const account = text(pick('account'), '账号筛选')
  const counterparty = text(pick('counterparty'), '对手方筛选')
  const currency = text(pick('currency'), '币种筛选').toUpperCase()
  const q = text(pick('q', 'query'), '关键词筛选')
  const direction = text(pick('direction'), '方向筛选')
  if (direction !== '' && !LEDGER_DIRECTIONS.includes(direction)) throw calcError('流水方向筛选须为 inflow/outflow/unknown')
  const dateFrom = text(pick('dateFrom', 'date_from'), '起始日期', 10)
  const dateTo = text(pick('dateTo', 'date_to'), '截止日期', 10)
  for (const [value, label] of [[dateFrom, '起始日期'], [dateTo, '截止日期']]) {
    if (value !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw calcError(`${label}须为 YYYY-MM-DD`)
  }
  if (dateFrom !== '' && dateTo !== '' && dateFrom > dateTo) throw calcError('流水日期范围无效')
  return { caseId, account, counterparty, currency, direction, dateFrom, dateTo, q }
}

function normalizeLedgerRow(row = {}) {
  const rawAmount = row.amountCents ?? row.amount_cents ?? row.amount_minor
  let cents = null
  if (rawAmount !== undefined && rawAmount !== null && rawAmount !== '') {
    if (typeof rawAmount === 'bigint') cents = rawAmount
    else if (/^-?\d+$/.test(String(rawAmount))) cents = BigInt(String(rawAmount))
  }
  const rawDirection = String(row.direction ?? 'unknown'), raw = row.raw && typeof row.raw === 'object' ? row.raw : null, statusText = String(row.status ?? '')
  return {
    id: String(row.id ?? ''), caseId: String(row.caseId ?? row.case_id ?? ''), account: String(row.account ?? ''), counterparty: String(row.counterparty ?? ''),
    direction: LEDGER_DIRECTIONS.includes(rawDirection) ? rawDirection : 'unknown',
    amountCents: cents === null ? null : cents.toString(),
    currency: (String(row.currency ?? raw?.currency ?? 'CNY').trim() || 'CNY').toUpperCase(),
    occurredOn: String(row.occurredOn ?? row.value_date ?? row.valueDate ?? row.transaction_time ?? ''),
    memo: String(row.memo ?? ''), status: statusText, pending: row.pending === true || statusText === 'pending',
    sheet: String(row.sheet ?? ''), row: row.row === undefined || row.row === null ? null : Number(row.row),
    sourceId: String(row.sourceId ?? row.source_id ?? ''), sourceRevision: String(row.sourceRevision ?? row.source_revision ?? ''), _cents: cents,
  }
}

function matchesLedgerFilters(item, filters) {
  if (filters.caseId !== '' && item.caseId !== filters.caseId) return false
  if (filters.account !== '' && !item.account.includes(filters.account)) return false
  if (filters.counterparty !== '' && !item.counterparty.includes(filters.counterparty)) return false
  if (filters.direction !== '' && item.direction !== filters.direction) return false
  if (filters.currency !== '' && item.currency !== filters.currency) return false
  if (filters.dateFrom !== '' && (item.occurredOn === '' || item.occurredOn < filters.dateFrom)) return false
  if (filters.dateTo !== '' && (item.occurredOn === '' || item.occurredOn > filters.dateTo)) return false
  if (filters.q !== '' && !`${item.memo} ${item.counterparty} ${item.account}`.includes(filters.q)) return false
  return true
}

const ledgerPublic = ({ _cents, ...rest }) => ({ ...rest, amountYuan: _cents === null ? null : yuan(_cents) })
const bucketSums = (map) => Object.fromEntries([...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, value.toString()]))

export function* iterLedger(rows, { filters = {} } = {}) {
  const active = normalizeLedgerFilters(filters), matched = []
  for (const row of rows ?? []) {
    const item = normalizeLedgerRow(row)
    if (matchesLedgerFilters(item, active)) matched.push(item)
  }
  matched.sort((a, b) => (a.occurredOn < b.occurredOn ? -1 : a.occurredOn > b.occurredOn ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  for (const item of matched) yield item
}

export function listLedger(rows, { filters = {}, page = 1, pageSize = 50 } = {}) {
  const active = normalizeLedgerFilters(filters)
  if (!Number.isSafeInteger(page) || page < 1) throw calcError('台账页码无效')
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > LEDGER_MAX_PAGE) throw calcError(`台账每页数量须在 1..${LEDGER_MAX_PAGE}`)
  const all = [...iterLedger(rows, { filters: active })], start = (page - 1) * pageSize
  return {
    transactions: all.slice(start, start + pageSize).map(ledgerPublic), total: all.length,
    pagination: { total: all.length, page, pageSize, pages: Math.max(1, Math.ceil(all.length / pageSize)) }, filters: active,
  }
}

export function summarizeLedger(rows, { filters = {} } = {}) {
  const active = normalizeLedgerFilters(filters), buckets = new Map(), pendingCents = new Map()
  let total = 0, pendingCount = 0
  for (const item of iterLedger(rows, { filters: active })) {
    total += 1
    if (!buckets.has(item.currency)) buckets.set(item.currency, { count: 0, inflow_count: 0, outflow_count: 0, unknown_count: 0, inflow_cents: 0n, outflow_cents: 0n, unknown_cents: 0n, by_account: new Map(), by_counterparty: new Map(), by_period: new Map() })
    const bucket = buckets.get(item.currency)
    bucket.count += 1
    bucket[`${item.direction}_count`] += 1
    if (item._cents !== null) {
      const amount = item._cents
      bucket[`${item.direction}_cents`] += amount
      const add = (map, key) => map.set(key, (map.get(key) ?? 0n) + amount)
      add(bucket.by_account, item.account || '(空)')
      add(bucket.by_counterparty, item.counterparty || '(空)')
      if (item.occurredOn) add(bucket.by_period, item.occurredOn.slice(0, 7))
    }
    if (item.pending) { pendingCount += 1; pendingCents.set(item.currency, (pendingCents.get(item.currency) ?? 0n) + (item._cents ?? 0n)) }
  }
  const byCurrency = {}
  for (const [currency, bucket] of [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const net = bucket.inflow_cents - bucket.outflow_cents
    byCurrency[currency] = {
      count: bucket.count, inflow_count: bucket.inflow_count, outflow_count: bucket.outflow_count, unknown_count: bucket.unknown_count,
      inflow_cents: bucket.inflow_cents.toString(), outflow_cents: bucket.outflow_cents.toString(), unknown_cents: bucket.unknown_cents.toString(), net_cents: net.toString(),
      inflow_yuan: yuan(bucket.inflow_cents), outflow_yuan: yuan(bucket.outflow_cents), unknown_yuan: yuan(bucket.unknown_cents), net_yuan: yuan(net),
      by_account: bucketSums(bucket.by_account), by_counterparty: bucketSums(bucket.by_counterparty), by_period: bucketSums(bucket.by_period),
    }
  }
  return { transaction_count: total, currencies: Object.keys(byCurrency), by_currency: byCurrency, pending_count: pendingCount, pending_by_currency: bucketSums(pendingCents), unknown_not_merged_into_outflow: true, boundary: FINANCE_BOUNDARY }
}

export function counterpartyGraph(rows, { filters = {} } = {}) {
  const active = normalizeLedgerFilters(filters), nodes = new Map(), edges = new Map()
  let total = 0
  for (const item of iterLedger(rows, { filters: active })) {
    total += 1
    const accountLabel = item.account || '(空)', partyLabel = item.counterparty || '(空)'
    const accountKey = `account:${accountLabel}`, partyKey = `party:${partyLabel}`
    if (!nodes.has(accountKey)) nodes.set(accountKey, { id: accountKey, kind: 'account', label: accountLabel, raw: item.account })
    if (!nodes.has(partyKey)) nodes.set(partyKey, { id: partyKey, kind: 'party', label: partyLabel, raw: item.counterparty })
    const unknown = item.direction === 'unknown'
    const from = unknown ? accountKey : item.direction === 'inflow' ? partyKey : accountKey
    const to = unknown ? partyKey : item.direction === 'inflow' ? accountKey : partyKey
    const key = `${from}\u0000${to}\u0000${item.currency}\u0000${item.direction}`
    if (!edges.has(key)) edges.set(key, {
      id: `edge:${edges.size}`, from, to, relation_type: unknown ? '资金链路（方向待核）' : '资金链路',
      currency: item.currency, direction: item.direction, unknown_direction: unknown,
      account: accountLabel, counterparty: partyLabel, count: 0, _cents: 0n,
      transaction_ids: [], transactions: [], truncated_ids: false, truncated_transactions: false,
    })
    const edge = edges.get(key)
    edge.count += 1
    if (item._cents !== null) edge._cents += item._cents
    if (edge.transaction_ids.length < LEDGER_EDGE_ID_LIMIT) edge.transaction_ids.push(item.id)
    else edge.truncated_ids = true
    if (edge.transactions.length < LEDGER_EDGE_TX_LIMIT) edge.transactions.push({
      id: item.id, sheet: item.sheet, row: item.row, sourceId: item.sourceId, sourceRevision: item.sourceRevision,
      occurredOn: item.occurredOn, amountCents: item.amountCents, amountYuan: item._cents === null ? null : yuan(item._cents),
      currency: item.currency, direction: item.direction, counterparty: item.counterparty, account: item.account, memo: item.memo,
    })
    else edge.truncated_transactions = true
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()].map(({ _cents, ...edge }) => ({ ...edge, amount_cents: _cents.toString(), amount_yuan: yuan(_cents) })), transaction_count: total, filters: active, boundary: FINANCE_BOUNDARY }
}

export function mountLedgerRoutes(db, route, json, readInput, runtimeJson) {
  const ledgerRows = () => {
    if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='bank_txns'").get()) return []
    return db.prepare('SELECT * FROM bank_txns ORDER BY value_date, row, id').all().map((row) => {
      let raw = {}
      try { raw = JSON.parse(row.raw_json || '{}') || {} } catch { raw = {} }
      return {
        id: row.id, caseId: row.case_id, sourceId: row.source_id, sourceRevision: row.source_revision,
        sheet: row.sheet, row: row.row, direction: row.direction, amountCents: row.amount_cents,
        currency: raw.currency, occurredOn: row.value_date, account: row.account, memo: row.memo,
        counterparty: row.counterparty, status: raw.status ?? row.status,
        pending: raw.pending === true || raw.settlement === 'pending' || raw.status === 'pending',
      }
    })
  }
  const filtersFrom = (q) => normalizeLedgerFilters({
    caseId: q.get('case_id') ?? q.get('caseId') ?? '', account: q.get('account') ?? '', counterparty: q.get('counterparty') ?? '',
    direction: q.get('direction') ?? '', currency: q.get('currency') ?? '',
    dateFrom: q.get('date_from') ?? q.get('dateFrom') ?? '', dateTo: q.get('date_to') ?? q.get('dateTo') ?? '', q: q.get('q') ?? '',
  })
  route('ledger', ['GET', 'HEAD'], async (request) => {
    const q = new URL(request.url).searchParams, filters = filtersFrom(q), rows = ledgerRows()
    return json({ ok: true, ...listLedger(rows, { filters, page: Number(q.get('page') ?? 1), pageSize: Number(q.get('pageSize') ?? q.get('page_size') ?? 50) }), summary: summarizeLedger(rows, { filters }), graph: counterpartyGraph(rows, { filters }) })
  })
  route('ledger/graph', ['GET', 'HEAD'], async (request) => {
    const filters = filtersFrom(new URL(request.url).searchParams), rows = ledgerRows()
    return json({ ok: true, ...counterpartyGraph(rows, { filters }), summary: summarizeLedger(rows, { filters }) })
  })
  route('ledger/deliver', ['POST'], async (request, requestHeaders) => {
    const body = await readInput(request), filters = normalizeLedgerFilters(body.filters ?? {}), rows = ledgerRows()
    const summary = summarizeLedger(rows, { filters }), graph = counterpartyGraph(rows, { filters })
    const sourceRevision = typeof body.sourceRevision === 'string' ? body.sourceRevision : typeof body.source_revision === 'string' ? body.source_revision : ''
    const result = await runtimeJson('/v1/dsh/plugin-api/api/juscite-docs/deliveries/ledger-graph', {
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : '流水台账对手方图谱',
      sourceRevision, artifacts: { filters, summary, graph, transactionCount: summary.transaction_count },
    }, request.signal, requestHeaders)
    return json({ ok: true, delivery: result.delivery ?? result })
  })
}
