/** Sole product fee ledger, in the existing calc database. Case records stay in cases. */
import {mountRecords} from './financial-records.js'
import { createDunningService } from './dunning.js'
import { mountFinanceImports } from './finance-import.js'
import { createInvoicesService } from './invoices.js'
import { randomUUID } from 'node:crypto'
import { calcError, centsToYuanString, isoOf, parseDateStrict } from './arithmetic.js'

const day = (value, label) => value === '' || value === undefined ? '' : isoOf(parseDateStrict(value, label))
const cents = (value) => {
  if (!['string', 'number'].includes(typeof value)) throw calcError('amount_cents 必须为非负整数分')
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw calcError('金额必须为可精确表达的整数分')
  if (!/^\d+$/.test(String(value ?? ''))) throw calcError('amount_cents 必须为非负整数分')
  return BigInt(value).toString()
}
const sum = (rows) => rows.reduce((total, row) => total + BigInt(row.amount_cents), 0n)
const yuan = centsToYuanString
const dated = (value, asOf) => !!value && value <= asOf
const isOccurred = (row, asOf) => !row.occurred_on || dated(row.occurred_on, asOf)
export const FINANCE_BOUNDARY = '收案按收案日，结案按结案日，实收按到账日；待收归属费用发生年，表示目前仍未收回的余额，并非历史年末快照。无日期记录请在台账补齐，统计仅供参考。'

export function revenueSummary(records, { asOf, year = '', caseId = '' } = {}) {
  isoOf(parseDateStrict(asOf, '统计日期'))
  const fees = records.filter((row) => !row.deleted_on && (!caseId || row.case_id === caseId))
  const received = fees.filter((row) => row.kind === 'income' && row.status === 'received' && dated(row.received_on, asOf))
  const waiting = fees.filter((row) => row.kind !== 'expense' && row.status === 'pending' && isOccurred(row, asOf))
  const paid = fees.filter((row) => (row.kind === 'expense' && row.status === 'paid' || row.kind === 'advance') && dated(row.paid_on, asOf))
  const current = new Date(`${asOf}T00:00:00Z`), months = []
  for (let offset = 11; offset >= 0; offset--) {
    const month = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - offset, 1)).toISOString().slice(0, 7)
    months.push({ month, received_yuan: yuan(sum(received.filter((row) => row.received_on.startsWith(month)))) })
  }
  const withinYear = (rows, key) => year ? rows.filter((row) => row[key]?.startsWith(year)) : rows
  return { as_of: asOf, case_id: caseId || null, cards: {
    month_received_yuan: yuan(sum(received.filter((row) => row.received_on.startsWith(asOf.slice(0, 7))))),
    year_received_yuan: yuan(sum(received.filter((row) => row.received_on.startsWith(asOf.slice(0, 4))))),
    pending_yuan: yuan(sum(waiting)), fee_pending_yuan: yuan(sum(waiting.filter((row) => row.kind === 'income'))),
    advance_pending_yuan: yuan(sum(waiting.filter((row) => row.kind === 'advance'))), paid_yuan: yuan(sum(paid)),
  }, months: year ? Array.from({ length: 12 }, (_, index) => {
    const month = `${year}-${String(index + 1).padStart(2, '0')}`
    return { month, received_yuan: yuan(sum(received.filter((row) => row.received_on.startsWith(month)))) }
  }) : months, filtered_received_yuan: yuan(sum(withinYear(received, 'received_on'))),
  undated_count: fees.filter((row) => !row.occurred_on || row.kind === 'advance' && !row.paid_on).length,
  boundary: FINANCE_BOUNDARY, received_excludes_advance_recovery: true, received_excludes_client_recovery:true,
  paid_basis: '累计已付费用与实际垫付款，按付款日；垫付收回不作为律师费收入。' }
}

export function businessStatistics(records, cases, { asOf, year = '', caseId = '', sourceConversion } = {}) {
  const fees = records.filter((row) => !row.deleted_on && (!caseId || row.case_id === caseId))
  const caseRows = cases.filter((row) => !caseId || row.id === caseId)
  const years = [...new Set([...caseRows.flatMap((row) => [row.opened_on, row.closed_on]), ...fees.flatMap((row) => [row.occurred_on, row.received_on, row.paid_on])].filter((value) => value && value <= asOf).map((value) => value.slice(0, 4)).concat(sourceConversion?.years || []))].sort()
  const annual = years.map((key) => {
    const waiting = fees.filter((row) => row.kind !== 'expense' && row.status === 'pending' && row.occurred_on?.startsWith(key) && isOccurred(row, asOf))
    const received = fees.filter((row) => row.kind === 'income' && row.status === 'received' && row.received_on?.startsWith(key) && dated(row.received_on, asOf))
    const income = sum(waiting.filter((row) => row.kind === 'income')), advances = sum(waiting.filter((row) => row.kind === 'advance'))
    return { year: key, opened: caseRows.filter((row) => row.opened_on?.startsWith(key) && dated(row.opened_on, asOf)).length,
      closed: caseRows.filter((row) => row.closed_on?.startsWith(key) && dated(row.closed_on, asOf)).length,
      received_yuan: yuan(sum(received)), pending_yuan: yuan(income), advances_yuan: yuan(advances), total_pending_yuan: yuan(income + advances) }
  })
  const selected = year ? annual.filter((row) => row.year === year) : annual
  const filteredCases = year ? caseRows.filter((row) => row.opened_on?.startsWith(year)) : caseRows
  const buckets = (rows, key) => {
    const map = new Map()
    for (const row of rows) { const label = String(row[key] ?? '').trim() || '未登记'; map.set(label, (map.get(label) || 0) + 1) }
    return [...map].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'))
  }
  const addMoney = (key) => yuan(selected.reduce((total, row) => total + BigInt(row[key].replace('.', '')), 0n))
  return { as_of: asOf, year: year || null, case_id: caseId || null, years, annual: selected,
    cards: { opened: selected.reduce((total, row) => total + row.opened, 0), received_yuan: addMoney('received_yuan'), pending_yuan: addMoney('pending_yuan'), advances_yuan: addMoney('advances_yuan') },
    overview: { cases: filteredCases.length, active: filteredCases.filter((row) => row.case_status === 'active').length, closed: filteredCases.filter((row) => ['closed', 'archived'].includes(row.case_status)).length },
    structure: { procedure: buckets(filteredCases, 'case_type'), cause: buckets(filteredCases, 'cause'), court: buckets(filteredCases, 'court'), client: buckets(filteredCases, 'party') },
    workload: buckets(filteredCases.filter((row) => row.case_status === 'active'), 'owner'),
    source_conversion: sourceConversion || { status: 'UNKNOWN', reason: '尚未取得真实案源分母，不能从费用或案件数量推定转化率。' },
    undated: { cases: caseRows.filter((row) => !row.opened_on).length, fees: fees.filter((row) => !row.occurred_on).length },
    boundary: FINANCE_BOUNDARY, annual_undated_policy: '无发生日期的费用不分配到猜测年份，不纳入年度四卡和年度表；总营收待收卡仍保留已登记余额。' }
}

/* ===========================================================================
 * P09-W06（A0384）：流水台账 + 对手方图谱（单一过滤器贯通 iter/list/summarize/graph）
 * 语义来源：vendor-registry law-review-local app/documents/bank_ledger.py（MIT）的
 * _bank_transaction_clause / iter_bank_transactions / list_bank_transactions /
 * summarize_bank_transactions / bank_transaction_graph；适配：币种与方向分组独立
 * 入账（BigInt 整型分），unknown 方向独列不并入 outflow，全量迭代不被客户端页限
 * 截断，图边 key 含 currency+direction+主体，transaction 引用有界投放且保留来源
 * sheet/row 指针。读现 calc 同一财务库（bank_txns），不搬另库。
 * ======================================================================== */
const LEDGER_DIRECTIONS = ['inflow', 'outflow', 'unknown']
const LEDGER_MAX_PAGE = 500
const LEDGER_EDGE_ID_LIMIT = 100
const LEDGER_EDGE_TX_LIMIT = 20

/** 单一过滤器对象（列表/汇总/图谱/全量迭代同一份；空串=不筛选）。 */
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
  const rawDirection = String(row.direction ?? 'unknown')
  const direction = LEDGER_DIRECTIONS.includes(rawDirection) ? rawDirection : 'unknown'
  const raw = row.raw && typeof row.raw === 'object' ? row.raw : null
  const statusText = String(row.status ?? '')
  return {
    id: String(row.id ?? ''),
    caseId: String(row.caseId ?? row.case_id ?? ''),
    account: String(row.account ?? ''),
    counterparty: String(row.counterparty ?? ''),
    direction,
    amountCents: cents === null ? null : cents.toString(),
    currency: (String(row.currency ?? raw?.currency ?? 'CNY').trim() || 'CNY').toUpperCase(),
    occurredOn: String(row.occurredOn ?? row.value_date ?? row.valueDate ?? row.transaction_time ?? ''),
    memo: String(row.memo ?? ''),
    status: statusText,
    pending: row.pending === true || statusText === 'pending',
    sheet: String(row.sheet ?? ''),
    row: row.row === undefined || row.row === null ? null : Number(row.row),
    sourceId: String(row.sourceId ?? row.source_id ?? ''),
    sourceRevision: String(row.sourceRevision ?? row.source_revision ?? ''),
    _cents: cents,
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

function ledgerPublic(item) {
  const { _cents, ...rest } = item
  return { ...rest, amountYuan: _cents === null ? null : centsToYuanString(_cents) }
}

/** 全量迭代（不隐藏、不按页截断）：汇总/图谱/导出与列表消费同一过滤器。 */
export function* iterLedger(rows, { filters = {} } = {}) {
  const active = normalizeLedgerFilters(filters)
  const matched = []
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
  const all = [...iterLedger(rows, { filters: active })]
  const start = (page - 1) * pageSize
  return {
    transactions: all.slice(start, start + pageSize).map(ledgerPublic),
    total: all.length,
    pagination: { total: all.length, page, pageSize, pages: Math.max(1, Math.ceil(all.length / pageSize)) },
    filters: active,
  }
}

function bucketSums(map) {
  return Object.fromEntries([...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, value.toString()]))
}

export function summarizeLedger(rows, { filters = {} } = {}) {
  const active = normalizeLedgerFilters(filters)
  const buckets = new Map()
  let total = 0, pendingCount = 0
  const pendingCents = new Map()
  for (const item of iterLedger(rows, { filters: active })) {
    total += 1
    if (!buckets.has(item.currency)) buckets.set(item.currency, {
      count: 0, inflow_count: 0, outflow_count: 0, unknown_count: 0,
      inflow_cents: 0n, outflow_cents: 0n, unknown_cents: 0n,
      by_account: new Map(), by_counterparty: new Map(), by_period: new Map(),
    })
    const bucket = buckets.get(item.currency)
    bucket.count += 1
    if (item.direction === 'inflow') bucket.inflow_count += 1
    else if (item.direction === 'outflow') bucket.outflow_count += 1
    else bucket.unknown_count += 1
    if (item._cents !== null) {
      const amount = item._cents
      if (item.direction === 'inflow') bucket.inflow_cents += amount
      else if (item.direction === 'outflow') bucket.outflow_cents += amount
      else bucket.unknown_cents += amount
      const add = (map, key) => map.set(key, (map.get(key) ?? 0n) + amount)
      add(bucket.by_account, item.account || '(空)')
      add(bucket.by_counterparty, item.counterparty || '(空)')
      if (item.occurredOn) add(bucket.by_period, item.occurredOn.slice(0, 7))
    }
    if (item.pending) {
      pendingCount += 1
      pendingCents.set(item.currency, (pendingCents.get(item.currency) ?? 0n) + (item._cents ?? 0n))
    }
  }
  const byCurrency = {}
  for (const [currency, bucket] of [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const net = bucket.inflow_cents - bucket.outflow_cents
    byCurrency[currency] = {
      count: bucket.count, inflow_count: bucket.inflow_count, outflow_count: bucket.outflow_count, unknown_count: bucket.unknown_count,
      inflow_cents: bucket.inflow_cents.toString(), outflow_cents: bucket.outflow_cents.toString(),
      unknown_cents: bucket.unknown_cents.toString(), net_cents: net.toString(),
      inflow_yuan: yuan(bucket.inflow_cents), outflow_yuan: yuan(bucket.outflow_cents),
      unknown_yuan: yuan(bucket.unknown_cents), net_yuan: yuan(net),
      by_account: bucketSums(bucket.by_account), by_counterparty: bucketSums(bucket.by_counterparty), by_period: bucketSums(bucket.by_period),
    }
  }
  return {
    transaction_count: total,
    currencies: Object.keys(byCurrency),
    by_currency: byCurrency,
    pending_count: pendingCount,
    pending_by_currency: bucketSums(pendingCents),
    unknown_not_merged_into_outflow: true,
    boundary: FINANCE_BOUNDARY,
  }
}

export function counterpartyGraph(rows, { filters = {} } = {}) {
  const active = normalizeLedgerFilters(filters)
  const nodes = new Map(), edges = new Map()
  let total = 0
  for (const item of iterLedger(rows, { filters: active })) {
    total += 1
    const accountLabel = item.account || '(空)'
    const partyLabel = item.counterparty || '(空)'
    const accountKey = `account:${accountLabel}`
    const partyKey = `party:${partyLabel}`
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
  return {
    nodes: [...nodes.values()],
    edges: [...edges.values()].map(({ _cents, ...edge }) => ({ ...edge, amount_cents: _cents.toString(), amount_yuan: yuan(_cents) })),
    transaction_count: total,
    filters: active,
    boundary: FINANCE_BOUNDARY,
  }
}

export function mountFinanceFace(db, route, runtimeJson) {
  db.exec(`CREATE TABLE IF NOT EXISTS fees (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, amount_cents TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL,
    occurred_on TEXT NOT NULL, received_on TEXT NOT NULL, paid_on TEXT NOT NULL, due_on TEXT NOT NULL DEFAULT '', case_id TEXT NOT NULL,
    source_type TEXT NOT NULL, source_id TEXT NOT NULL, source_key TEXT UNIQUE, notes TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_on TEXT NOT NULL DEFAULT ''
  ); CREATE INDEX IF NOT EXISTS fees_case ON fees(case_id,occurred_on)`)
  if (!db.prepare('PRAGMA table_info(fees)').all().some((column) => column.name === 'due_on')) db.exec("ALTER TABLE fees ADD COLUMN due_on TEXT NOT NULL DEFAULT ''")
  const today = () => new Date().toLocaleDateString('sv-SE')
  const all = () => db.prepare("SELECT * FROM fees WHERE deleted_on='' AND source_type IS NOT 'finance' ORDER BY occurred_on DESC,created_at DESC").all()
  const get = (id) => {
    const row = db.prepare("SELECT * FROM fees WHERE id=? AND deleted_on='' AND source_type IS NOT 'finance'").get(String(id ?? ''))
    if (!row) throw calcError('费用记录不存在或已删除', 404)
    return row
  }
  const cases = async (signal, requestHeaders) => (await runtimeJson('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases', undefined, signal, requestHeaders)).cases
  const validate = (input) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw calcError('请填写费用资料')
    if (typeof input.name !== 'string' || !input.name.trim()) throw calcError('请填写费用名目')
    for (const key of ['case_id', 'source_type', 'source_id', 'notes']) if (input[key] !== undefined && typeof input[key] !== 'string') throw calcError(`${key} 必须是文本`)
    if (input.source_type !== undefined && !['manual', 'case', 'consultation', 'advance', 'other'].includes(input.source_type)) throw calcError('费用来源类别不在清单内')
    if (!['income', 'expense', 'advance'].includes(input.kind)) throw calcError('请选择收入、支出或垫付款')
    if (!(input.kind === 'expense' ? ['pending', 'paid'] : ['pending', 'received']).includes(input.status)) throw calcError('收付状态与费用类别不符')
    const occurred = day(input.occurred_on, '费用发生日'), received = day(input.received_on, '到账日'), paid = day(input.paid_on, '付款日'), due = day(input.due_on, '约定收付/垫付回收日')
    if (input.status === 'received' && !received) throw calcError('已收款必须填写实际到账日期')
    if (input.status === 'paid' && !paid) throw calcError('已付款必须填写实际付款日期')
    return { name: input.name.trim(), amount_cents: cents(input.amount_cents), kind: input.kind, status: input.status, occurred_on: occurred,
      received_on: input.status === 'received' ? received : '', paid_on: input.kind === 'advance' || input.status === 'paid' ? paid : '', due_on: due,
      case_id: String(input.case_id ?? ''), source_type: String(input.source_type ?? 'manual'), source_id: String(input.source_id ?? ''), notes: String(input.notes ?? '') }
  }
  const save = async (input, signal, sourceKey = null, requestHeaders) => {
    const value = validate(input), timestamp = new Date().toISOString(), current = input.id ? get(input.id) : undefined
    if (current?.source_key) {
      if (value.kind !== current.kind) throw calcError('来源联动费用不能更改收支类别，请在来源复核')
      value.source_type = current.source_type; value.source_id = current.source_id
      if (current.source_type === 'case') value.case_id = current.case_id
    }
    if (value.case_id && value.case_id !== current?.case_id && !(await cases(signal, requestHeaders)).some((row) => row.id === value.case_id)) throw calcError('关联案件不存在，请重新选择')
    if (input.id) {
      if (!Number.isSafeInteger(input.expected_revision) || input.expected_revision < 1) throw calcError('编辑费用必须携带读取时的版本号')
      const changed = db.prepare(`UPDATE fees SET ${Object.keys(value).map((key) => `${key}=?`).join(',')},updated_at=?,revision=revision+1 WHERE id=? AND revision=? AND deleted_on=''`)
        .run(...Object.values(value), timestamp, String(input.id), input.expected_revision).changes
      if (!changed) throw calcError('费用已被其他操作更新，请重新读取后修改', 409)
      return { record: get(input.id), created: false }
    }
    const id = randomUUID()
    const changed = db.prepare(`INSERT INTO fees (id,${Object.keys(value).join(',')},source_key,created_at,updated_at) VALUES (${Array(Object.keys(value).length + 4).fill('?').join(',')}) ON CONFLICT(source_key) DO NOTHING`)
      .run(id, ...Object.values(value), sourceKey, timestamp, timestamp).changes
    return { record: changed ? get(id) : db.prepare('SELECT * FROM fees WHERE source_key=?').get(sourceKey), created: !!changed }
  }
  const json = (body) => Response.json(body, { headers: { 'cache-control': 'no-store' } })
  const readInput = async (request) => {
    const input = await request.json()
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw calcError('请提供费用资料对象')
    return input
  }
  // Only the admitted session can establish actor and visibility. Never accept identity or case labels from forms.
  function transaction(write){
    db.exec('BEGIN IMMEDIATE')
    try {const result=write();db.exec('COMMIT');return result}
    catch(e){db.exec('ROLLBACK');throw e}
  }
  const records=mountRecords({db,face,transaction,today})
  const invoices=createInvoicesService(db,{transaction,today,releaseTime:records.release}),dunning=createDunningService(db,{transaction,today})
  async function financialActor(signal,headers){
    const call=(path,body)=>runtimeJson('/v1/dsh/plugin-api/api/juscite-'+path,body,signal,headers)
    const identity=await call('cases/access/preview')
    const personal=identity.identity_basis==='local_single_user'&&process.env.JUSCITE_TEAM_MODE!=='1'
    const prefs=personal?{organizationId:'local',principalId:'local'}:await call('workspace/team/prefs')
    if(!prefs.organizationId||!identity.principalId||identity.principalId!==prefs.principalId)throw calcError('账户身份不可核实',403)
    const visible=new Set(identity.caseIds)
    const authorized=(await cases(signal,headers)).filter(row=>visible.has(row.id))
    const check=async(caseId,action)=>{
      if(!visible.has(caseId))throw calcError('案件不可见',404)
      const result=await call('cases/access/check',{caseId,resourceType:'case',resourceId:caseId,action})
      if(!result.allowed||result.caseId!==caseId)throw calcError('案件访问被拒绝',403)
    }
    return {signal,headers,id:identity.principalId,org:prefs.organizationId,manager:personal||identity.admin&&prefs.stepUp===true,
      cases:authorized,call,check}
  }
  function face(name,write,execute){
    route(name,write==='both'?['GET','HEAD','POST']:write?['POST']:['GET','HEAD'],async(request,headers)=>{
      const url=new URL(request.url)
      if(request.headers.get('sec-fetch-site')==='cross-site'||request.headers.has('origin')&&request.headers.get('origin')!==url.origin)
        throw calcError('请求来源无效',403)
      if(request.method==='POST'&&!/^application\/json\b/i.test(request.headers.get('content-type')||''))throw calcError('需要 JSON 请求',415)
      const post=request.method==='POST'
      const q=post?await readInput(request):Object.fromEntries(url.searchParams)
      const actor=await financialActor(request.signal,headers)
      const data=await execute(q,actor,request)
      return request.method==='HEAD'?new Response(null,{headers:{'cache-control':'no-store'}}):json({ok:true,...data})
    })
  }
  face('finance/setup',false,(_,a)=>{
    const visible=new Set(a.cases.map(item=>item.id))
    return {principal:a.id,manager:a.manager,cases:a.cases.map(({id,title})=>({id,title})),
      fees:all().filter(f=>visible.has(f.case_id)).map(({id,name,case_id,revision})=>({id,name,case_id,revision})),
      stages:dunning.stages(a),...invoices.setup(a)}
  })
  face('dunning/original',false,async(q,a)=>{
    await a.check(q.caseId,'export')
    return dunning.original(q,a)
  })
  face('dunning/stages',true,dunning.stageConfigSave)
  for(const [name,fn] of [['status',dunning.getStatusAt],['draft',dunning.draft],['events',dunning.register],['review',dunning.review]]){
    face('dunning/'+name,name!=='status',async(q,a)=>{
      await a.check(q.caseId,name==='status'?'view':'edit')
      return fn(q,a)
    })
  }
  face('invoices/pools',true,invoices.poolSave)
  face('invoices/grant',true,async(q,a)=>{
    if(!q.revoke&&q.principal!==a.id){
      const members=a.org==='local'?[]:(await a.call('workspace/team/members')).members
      if(!members.some(p=>p.id===q.principal&&!p.disabledAt))throw calcError('未找到有效团队成员',404)
    }
    return invoices.poolGrant(q,a)
  })
  face('invoices/templates',true,invoices.templateSave)
  mountFinanceImports({db,face,invoices,transaction,financialActor})
  face('invoices/next',true,async(q,a)=>{
    await a.check(q.caseId,'edit')
    return invoices.numberNext(q,a)
  })
  for(const [name,fn] of [['tax',invoices.invoiceImport],['state',invoices.change],['original',invoices.original]]){
    face('invoices/'+name,name!=='original',async(q,a)=>{
      await a.check(invoices.selected(q,a).case_id,name==='original'?'export':'edit')
      return fn(q,a)
    })
  }
  face('invoices',false,(q,a)=>invoices.list(q,a))
  face('invoices/export',false,async(q,a)=>{
    // Export also enforces each case's clearance gate; never silently broaden a filtered list.
    const result=invoices.list(q,a,true)
    for(const caseId of new Set(result.items.map(item=>item.case_id)))await a.check(caseId,'export')
    return result
  })
  route('fees', ['GET', 'HEAD'], async (request) => {
    const id = new URL(request.url).searchParams.get('case_id'), rows = all()
    return json({ ok: true, records: id === null ? rows : rows.filter((row) => row.case_id === id) })
  })
  route('notification-sources', ['GET', 'HEAD'], async () => {
    const asOf = today(), pending = all().filter((row) => row.kind === 'advance' && row.status === 'pending')
    const paid = pending.filter((row) => dated(row.paid_on, asOf)), missingDue = paid.filter((row) => !row.due_on).length, missingPaid = pending.filter((row) => !row.paid_on).length
    return json({ ok: true, as_of: asOf, available: { advance: true }, advance: paid.filter((row) => row.due_on).map((row) => ({ id: row.id, title: row.name, due: row.due_on, caseId: row.case_id, direction: 'advance', paid: true, recovered: false, route: 'juscite-revenue' })),
      partial: { advance: { status: missingDue || missingPaid ? 'PARTIAL' : 'COMPLETE', missing_due_on: missingDue, missing_paid_on: missingPaid, note: '仅已实际垫付、未收回且具名填写约定回收日的记录进入提醒；缺日期不猜测，已收回/删除不返回。' } } })
  })
  route('fees/save', ['POST'], async (request, requestHeaders) => json({ ok: true, ...await save(await readInput(request), request.signal, null, requestHeaders) }))
  route('fees/state', ['POST'], async (request, requestHeaders) => {
    const input = await readInput(request), current = get(input.id)
    return json({ ok: true, ...await save({ ...current, status: input.status, received_on: input.received_on ?? current.received_on, paid_on: input.paid_on ?? current.paid_on, expected_revision: input.expected_revision }, request.signal, null, requestHeaders) })
  })
  route('fees/delete', ['POST'], async (request) => {
    const input = await readInput(request); get(input.id)
    if (!Number.isSafeInteger(input.expected_revision) || input.expected_revision < 1) throw calcError('删除费用须携带读取时的版本号')
    const changed = db.prepare("UPDATE fees SET deleted_on=?,updated_at=?,revision=revision+1 WHERE id=? AND revision=? AND deleted_on=''").run(new Date().toISOString(), new Date().toISOString(), String(input.id), input.expected_revision).changes
    if (!changed) throw calcError('费用记录已更新，请刷新后重试', 409)
    return json({ ok: true, deleted: true })
  })
  route('fees/source-close', ['POST'], async (request, requestHeaders) => {
    const input = await readInput(request)
    if (!['case', 'consultation'].includes(input.source_type) || typeof input.source_id !== 'string' || !input.source_id.trim()) throw calcError('来源结案入账须提供 source_type（case/consultation）与 source_id')
    const key = `${input.source_type}:${input.source_id}:closed`, existing = db.prepare('SELECT * FROM fees WHERE source_key=?').get(key)
    if (existing) return json({ ok: true, created: false, deleted: !!existing.deleted_on, record: existing })
    const closed = day(input.closed_on, '来源结案日')
    if (!closed) throw calcError('结案入账须有来源实际结案日期')
    let sourceCaseId = input.source_type === 'case' ? input.source_id : input.case_id ?? '', sourceReceipt = input.received_on
    if (input.source_type === 'case') {
      const source = (await cases(request.signal, requestHeaders)).find((row) => row.id === input.source_id)
      if (!source || !['closed', 'archived'].includes(source.case_status) || source.closed_on !== closed) throw calcError('案件尚未按该日期完成结案，不提前登记结案代理费')
      if (source.agency_fee_cents !== input.amount_cents) throw calcError('代理费须与案件主档独立登记的约定代理费一致，不以标的额代替')
    } else {
      const source = (await runtimeJson('/v1/dsh/plugin-api/api/juscite-cases/consultations/item?' + new URLSearchParams({ id: input.source_id, source_only: 'true' }), undefined, request.signal, requestHeaders)).consultation
      if (!source || source.status !== 'closed' || source.closed_on !== closed) throw calcError('咨询尚未按该日期完成结案，不提前登记咨询费')
      if (source.quoted_fee_cents !== input.amount_cents) throw calcError('咨询费须与已持久化来源金额一致，金额变更请在唯一费用台账复核')
      sourceCaseId = source.case_id
      sourceReceipt = source.planned_payment_status === 'received' ? source.initial_received_on : ''
    }
    const result = await save({ ...input, id: undefined, kind: 'income', case_id: sourceCaseId, received_on: sourceReceipt, occurred_on: closed, status: sourceReceipt ? 'received' : 'pending' }, request.signal, key, requestHeaders)
    return json({ ok: true, ...result, deleted: !!result.record.deleted_on })
  })
  route('revenue', ['GET', 'HEAD'], async (request, requestHeaders) => {
    const q = new URL(request.url).searchParams
    const year = q.get('year') || ''; if (year && !/^\d{4}$/.test(year)) throw calcError('统计年份须为四位数字')
    return json({ ok: true, ...revenueSummary([...all(),...await records.extraFees(requestHeaders,request.signal,financialActor)], { asOf: today(), caseId: q.get('case_id') || '', year }) })
  })
  route('statistics', ['GET', 'HEAD'], async (request, requestHeaders) => {
    const q = new URL(request.url).searchParams
    const year = q.get('year') || ''; if (year && !/^\d{4}$/.test(year)) throw calcError('统计年份须为四位数字')
    let sourceConversion
    try { sourceConversion = await runtimeJson('/v1/dsh/plugin-api/api/juscite-cases/leads/statistics?' + new URLSearchParams({ year, case_id: q.get('case_id') || '' }), undefined, request.signal, requestHeaders) }
    catch (error) { sourceConversion = { status: 'UNKNOWN', reason: `案源统计暂不可用：${error.message}；不以收案数代替分母。` } }
    return json({ ok: true, ...businessStatistics([...all(),...await records.extraFees(requestHeaders,request.signal,financialActor)], await cases(request.signal, requestHeaders), { asOf: today(), caseId: q.get('case_id') || '', year, sourceConversion }) })
  })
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
  const ledgerFiltersFrom = (query) => normalizeLedgerFilters({
    caseId: query.get('case_id') ?? query.get('caseId') ?? '',
    account: query.get('account') ?? '',
    counterparty: query.get('counterparty') ?? '',
    direction: query.get('direction') ?? '',
    currency: query.get('currency') ?? '',
    dateFrom: query.get('date_from') ?? query.get('dateFrom') ?? '',
    dateTo: query.get('date_to') ?? query.get('dateTo') ?? '',
    q: query.get('q') ?? '',
  })
  route('ledger', ['GET', 'HEAD'], async (request) => {
    const query = new URL(request.url).searchParams
    const filters = ledgerFiltersFrom(query)
    const rows = ledgerRows()
    const page = Number(query.get('page') ?? 1)
    const pageSize = Number(query.get('pageSize') ?? query.get('page_size') ?? 50)
    return json({ ok: true, ...listLedger(rows, { filters, page, pageSize }), summary: summarizeLedger(rows, { filters }), graph: counterpartyGraph(rows, { filters }) })
  })
  route('ledger/graph', ['GET', 'HEAD'], async (request) => {
    const filters = ledgerFiltersFrom(new URL(request.url).searchParams)
    const rows = ledgerRows()
    return json({ ok: true, ...counterpartyGraph(rows, { filters }), summary: summarizeLedger(rows, { filters }) })
  })
  route('ledger/deliver', ['POST'], async (request, requestHeaders) => {
    const body = await readInput(request)
    const filters = normalizeLedgerFilters(body.filters ?? {})
    const rows = ledgerRows()
    const summary = summarizeLedger(rows, { filters })
    const graph = counterpartyGraph(rows, { filters })
    const sourceRevision = typeof body.sourceRevision === 'string' ? body.sourceRevision
      : typeof body.source_revision === 'string' ? body.source_revision : ''
    const result = await runtimeJson('/v1/dsh/plugin-api/api/juscite-docs/deliveries/ledger-graph', {
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : '流水台账对手方图谱',
      sourceRevision,
      artifacts: { filters, summary, graph, transactionCount: summary.transaction_count },
    }, request.signal, requestHeaders)
    return json({ ok: true, delivery: result.delivery ?? result })
  })
  return financialActor
}
