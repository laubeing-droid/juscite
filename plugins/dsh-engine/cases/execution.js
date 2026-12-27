import { randomUUID } from 'node:crypto'
import { businessRequest } from './leads.js'
import { jsonResponse } from './lib/shared.js'

const EXECUTION_TABLE_SQL = 'CREATE TABLE IF NOT EXISTS case_execution_numbers(id TEXT PRIMARY KEY,case_id TEXT,exec_case_no TEXT,judgment_doc_fid TEXT,judgment_revision INTEGER,holding_locator TEXT,cutoff_date TEXT,paid_cents TEXT,deduction_order TEXT,year_days TEXT,date_inclusion TEXT,confirmed_source TEXT,revision INTEGER,created_at INTEGER,updated_at INTEGER,params TEXT,UNIQUE(case_id,exec_case_no))'
const check = (ok, message, status = 400) => { if (!ok) throw Object.assign(Error(message), { status }) }
const required = (x) => typeof x === 'string' && x.trim()
const decodeRow = (row) => ({ ...row, ...JSON.parse(row.params), params: undefined })

function readDate(value) {
  check(/^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value), '请核对日期')
  return value
}

function checkSameOriginJson(request) {
  check(
    request.headers.get('sec-fetch-site') !== 'cross-site' &&
    /^application\/json\b/.test(request.headers.get('content-type') || '') &&
    (!request.headers.get('origin') || request.headers.get('origin') === new URL(request.url).origin),
    '仅可从本机提交 JSON',
    403,
  )
}

function parseHoldingCandidates(raw) {
  const match = (pattern) => pattern.exec(raw)?.[1] ?? null
  const candidates = {
    principal_yuan: match(/本金[为：:\s]*(\d+(?:\.\d{1,2})?)元/),
    annual_rate_percent: match(/年利率[为：:\s]*(\d+(?:\.\d+)?)%/),
    deduction_order: /先息后本/.test(raw) && /先费/.test(raw) ? 'fees_first' : /先本后息/.test(raw) ? 'principal_first' : null,
  }
  return { ok: true, candidates, pending: Object.keys(candidates).filter((k) => !candidates[k]), confirmed: false }
}

function validateExecutionFields(input, raw) {
  const { holding_locator, principal_yuan, annual_rate_percent, fee_yuan, year_days, date_inclusion, deduction_order, confirmed_source, exec_case_no } = input
  check(required(holding_locator) && (!raw || raw.includes(holding_locator)), '请核实主文定位，纯文本须填写原文摘录')
  const start = readDate(input.start_date), end = readDate(input.cutoff_date)
  check(required(exec_case_no) && required(confirmed_source) && start <= end, '案号、起止日期及人工确认依据待补')
  check(/^\d+(\.\d{1,2})?$/.test(principal_yuan) && /^\d+(\.\d{1,2})?$/.test(fee_yuan) && /^\d+$/.test(input.paid_cents), '核对本金、费用或已付款分值')
  check(/^\d+(\.\d{1,8})?$/.test(annual_rate_percent), '利率待补')
  check(['360', '365', 'actual'].includes(year_days) && ['both', 'neither', 'start'].includes(date_inclusion) && ['fees_first', 'principal_first'].includes(deduction_order), '人工选择日数、首尾规则及抵扣顺序')
  return { start, end }
}

function saveExecutionNumber(db, cases, actor, q, input, old, start, end, find) {
  const { wiki_id, judgment_doc_fid: documentId, judgment_revision: revision, holding_locator, principal_yuan, annual_rate_percent, fee_yuan, year_days, date_inclusion, deduction_order, confirmed_source, exec_case_no } = input
  check(q.confirmed === true && q.expectedRevision === (old?.revision ?? 0), '人工确认或记录版本无效', 409)
  const id = old?.id ?? randomUUID(), now = Date.now()
  db.exec('BEGIN IMMEDIATE')
  try {
    check((find()?.revision ?? 0) === q.expectedRevision, '记录已更新', 409)
    check(!db.prepare('SELECT id FROM case_execution_numbers WHERE case_id=? AND exec_case_no=? AND id!=?').get(q.caseId, exec_case_no.trim(), id), '案号已存在', 409)
    db.prepare('INSERT OR REPLACE INTO case_execution_numbers VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
      id, q.caseId, exec_case_no.trim(), documentId, revision, holding_locator, end,
      String(input.paid_cents), deduction_order, year_days, date_inclusion, confirmed_source,
      q.expectedRevision + 1, old?.created_at ?? now, now,
      JSON.stringify({ wiki_id, principal_yuan, fee_yuan, annual_rate_percent, start_date: start }),
    )
    cases.appendAudit('execution.confirm', id, { caseId: q.caseId, actor: actor?.principalId, revision: q.expectedRevision + 1, documentId })
    db.exec('COMMIT')
  } catch (e) { db.exec('ROLLBACK'); throw e }
  return jsonResponse({ ok: true, id, revision: q.expectedRevision + 1 })
}

async function handleExecutionRequest(db, cases, access, op, request) {
  const read = op === 'list'
  try {
    if (!read) checkSameOriginJson(request)
    const q = read ? Object.fromEntries(new URL(request.url).searchParams) : await request.json()
    check(required(q.caseId), '请选择案件')
    const call = (path, body) => businessRequest('/v1/dsh/plugin-api/api/juscite-' + path, body, request.headers, request.signal)
    return await access.asActor(request.signal, async (actor) => {
      const validate = async () => {
        await access.must(q.caseId, read || op === 'parse' ? 'view' : 'edit')
        const current = cases.get(q.caseId)
        check(current, '案件不存在', 404)
        if (!read && op !== 'parse') check(q.caseRevision === current.revision, '案件已更新', 409)
        return current
      }
      const current = await validate()
      if (read) return jsonResponse({ ok: true, caseRevision: current.revision, items: db.prepare('SELECT * FROM case_execution_numbers WHERE case_id=? ORDER BY rowid').all(q.caseId).map(decodeRow) })
      const find = () => db.prepare('SELECT * FROM case_execution_numbers WHERE id=? AND case_id=?').get(q.id || '', q.caseId)
      const old = find()
      if (q.id) check(old, '本案记录不存在', 404)
      if (op === 'calculate') check(old && old.revision === q.expectedRevision, '记录已更新，需重新核对', 409)
      const input = op === 'calculate' ? decodeRow(old) : q
      const { wiki_id, judgment_doc_fid: documentId, judgment_revision: revision } = input
      check(wiki_id && documentId && Number.isSafeInteger(revision), '主文原件及版本待补')
      const doc = await call('docs/source-versions', { caseId: q.caseId, wiki_id, documentId, revision, action: 'read' })
      check(doc.currentRevision === revision && doc.source_kind === 'original', '主文原件已变更，请重新确认', 409)
      const raw = /\.(txt|md)$/i.test(doc.filename) ? Buffer.from(doc.content, 'base64').toString('utf8') : ''
      if (op === 'parse') return jsonResponse(parseHoldingCandidates(raw))
      const { start, end } = validateExecutionFields(input, raw)
      await validate()
      if (op === 'calculate') {
        check(find()?.revision === old.revision, '记录已更新', 409)
        const result = await call('calc/calculate', {
          case_id: q.caseId, method: 'interest.day_count',
          params: {
            principal_yuan: input.principal_yuan, year_days: input.year_days, date_inclusion: input.date_inclusion,
            fee_yuan: input.fee_yuan, deduction_order: input.deduction_order, paid_cents: input.paid_cents,
            segments: [{ from: start, to: end, annual_rate_percent: input.annual_rate_percent, rate_source: input.confirmed_source }],
          },
        })
        await validate()
        check(find()?.revision === old.revision, '记录已更新', 409)
        return jsonResponse({ ok: true, ...result })
      }
      return saveExecutionNumber(db, cases, actor, q, input, old, start, end, find)
    })
  } catch (error) {
    return jsonResponse({ ok: false, error: error.message }, error.status || 400)
  }
}

export function mountExecutionFace(ctx, { cases, access }) {
  const { db } = cases
  db.exec(EXECUTION_TABLE_SQL)
  for (const op of ['list', 'save', 'parse', 'calculate']) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/juscite-cases/execution/' + op,
      methods: op === 'list' ? ['GET', 'HEAD'] : ['POST'],
      requestBody: 'buffered',
      fetch: (request) => handleExecutionRequest(db, cases, access, op, request),
    }))
  }
}
