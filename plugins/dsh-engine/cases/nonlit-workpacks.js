/**
 * 非诉项目与咨询 12 类通用工作包（P07-W08 / N001–N014）。
 * 单表 `nonlit_workpacks` + 12 类种子定义 `WORKPACK_KINDS`，落入现 `registry.cases.db`。
 */
import { randomUUID } from 'node:crypto'
import { NamedApiError } from './lib/shared.js'
import { notFound } from './lib/contracts/http.js'
import { businessRequest } from './leads.js'
import { WORKPACK_KINDS } from './lib/contracts/workpack-kinds.js'

export { WORKPACK_KINDS }

const invalid = (code, message) => new NamedApiError(code, message, 400)
const OWNER_TYPES = ['project', 'consultation', 'case']
const WORKPACK_STATUSES = ['open', 'in_progress', 'closed', 'archived']
const CENT_FIELDS = new Set(['amount_cents', 'lawyer_fee_cents', 'subscribed_cents', 'paid_cents', 'original_cents', 'proposed_cents'])

const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
const refExists = (db, table, id) => hasTable(db, table) && Boolean(db.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(String(id)))

function parsePayload(raw) {
  try {
    const parsed = JSON.parse(raw || '{}')
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.rows)) return parsed
  } catch { /* fallback */ }
  return { rows: [] }
}

function validateAmountField(key, value, rowIndex) {
  if (value === undefined || value === null || value === '') return
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw invalid('invalid_amount_cents', `第 ${rowIndex + 1} 行字段 ${key} 须为非负整数分字符串（未知留空，免费/零填 '0'）`)
  }
}

function assertOwnerExists({ db, nonlit, cases }, ownerType, ownerId) {
  if (!OWNER_TYPES.includes(ownerType)) throw invalid('invalid_owner_type', `owner_type 无效：${ownerType}`)
  const oid = String(ownerId ?? '').trim()
  if (!oid) throw invalid('invalid_owner_id', '缺少 owner_id')
  if (ownerType === 'project') nonlit.project(oid)
  else if (ownerType === 'consultation') {
    if (!hasTable(db, 'consultations') || !db.prepare('SELECT id FROM consultations WHERE id=?').get(oid)) throw notFound(`咨询记录不存在：${oid}`)
  } else if (ownerType === 'case' && (!cases || !cases.get(oid))) throw notFound(`关联案件不存在：${oid}`)
  return oid
}

function validateRowRefs({ db, clients, options }, row, rowIndex) {
  const check = (field, table, label, optionalTable = false) => {
    const val = row[field]
    if (val === undefined || val === null || String(val).trim() === '') return
    if (optionalTable && !hasTable(db, table)) return
    if (!refExists(db, table, String(val).trim())) throw invalid('dangling_reference', `第 ${rowIndex + 1} 行引用悬空：${label} ${val} 不存在`)
  }
  check('courier_id', 'case_couriers', '寄收记录')
  check('intake_id', 'case_intakes', '来件记录')
  check('review_id', 'nonlit_reviews', '合同审查记录', true)
  check('mail_message_id', 'case_mail_messages', '邮件记录', true)
  if (row.client_id !== undefined && row.client_id !== null && String(row.client_id).trim() !== '') {
    if (!clients || !clients.get(String(row.client_id).trim())) throw invalid('dangling_reference', `第 ${rowIndex + 1} 行引用悬空：当事人 ${row.client_id} 不存在`)
  }
  if (row.evidence_id !== undefined && row.evidence_id !== null && String(row.evidence_id).trim() !== '') {
    const eid = String(row.evidence_id).trim()
    if (typeof options.evidenceStore?.get === 'function' && !options.evidenceStore.get(eid)) throw invalid('dangling_reference', `第 ${rowIndex + 1} 行引用悬空：证据 ${eid} 不存在`)
  }
}

function decorateRowSources({ db, options }, row) {
  const sources = {}
  const mark = (key, id, ok) => { sources[key] = ok ? { id, available: true } : { id, available: false, label: '来源已移除' } }
  if (row.courier_id) mark('courier', row.courier_id, refExists(db, 'case_couriers', row.courier_id))
  if (row.intake_id) mark('intake', row.intake_id, refExists(db, 'case_intakes', row.intake_id))
  if (row.review_id && hasTable(db, 'nonlit_reviews')) mark('review', row.review_id, refExists(db, 'nonlit_reviews', row.review_id))
  if (row.evidence_id && typeof options.evidenceStore?.get === 'function') mark('evidence', row.evidence_id, Boolean(options.evidenceStore.get(row.evidence_id)))
  return Object.keys(sources).length ? { ...row, sources } : row
}

const getRawWorkpack = (db, id) => {
  const row = db.prepare('SELECT * FROM nonlit_workpacks WHERE id=?').get(String(id ?? ''))
  if (!row) throw notFound(`工作包不存在：${id}`)
  return row
}

function decorateWorkpack(state, row) {
  const payload = parsePayload(row.payload_json), def = WORKPACK_KINDS[row.kind] || null
  const rows = payload.rows.map((r) => decorateRowSources(state, r && typeof r === 'object' ? r : {}))
  return { ...row, payload: { ...payload, rows }, rows, columns: def?.columns || [], recordId: def?.recordId || '', ledgerKind: def?.ledgerKind || null }
}

function createWorkpack(state, input = {}) {
  const { db, nonlit, cases } = state
  return nonlit.transaction(() => {
    const ownerType = String(input.owner_type ?? input.ownerType ?? '').trim()
    const ownerId = assertOwnerExists(state, ownerType, input.owner_id ?? input.ownerId)
    const kind = String(input.kind ?? '').trim()
    if (!Object.prototype.hasOwnProperty.call(WORKPACK_KINDS, kind)) throw invalid('invalid_workpack_kind', `不支持的工作包类型：${kind}`)
    const def = WORKPACK_KINDS[kind], title = String(input.title ?? '').trim() || def.title, status = String(input.status ?? 'open').trim() || 'open'
    if (!WORKPACK_STATUSES.includes(status)) throw invalid('invalid_status', `工作包状态无效：${status}`)
    const initialRows = Array.isArray(input.rows) ? input.rows : []
    initialRows.forEach((r, idx) => {
      if (!r || typeof r !== 'object' || Array.isArray(r)) throw invalid('invalid_row', `第 ${idx + 1} 行须为对象`)
      for (const field of CENT_FIELDS) validateAmountField(field, r[field], idx)
      validateRowRefs(state, r, idx)
    })
    const id = `wp_${randomUUID()}`, now = Date.now()
    db.prepare('INSERT INTO nonlit_workpacks(id,owner_type,owner_id,kind,title,status,payload_json,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,1,?,?)')
      .run(id, ownerType, ownerId, kind, title, status, JSON.stringify({ rows: initialRows }), now, now)
    cases?.appendAudit?.('nonlit.workpack.create', id, { ownerType, ownerId, kind })
    return decorateWorkpack(state, getRawWorkpack(db, id))
  })
}

function saveWorkpackRows(state, { id, rows, expectedRevision } = {}) {
  const { db, nonlit, cases } = state
  return nonlit.transaction(() => {
    const current = getRawWorkpack(db, id)
    nonlit.revision(current, expectedRevision)
    if (!Array.isArray(rows)) throw invalid('invalid_rows', 'rows 须为数组')
    const normalized = rows.map((row, idx) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw invalid('invalid_row', `第 ${idx + 1} 行须为对象`)
      for (const field of CENT_FIELDS) validateAmountField(field, row[field], idx)
      if (row.lawyer_fee_as_price === true) throw invalid('invalid_amount_cents', `第 ${idx + 1} 行禁止将律师费顶替交易价款`)
      validateRowRefs(state, row, idx)
      const nextRow = { ...row }
      if (current.kind === 'scope_confirmation' && nextRow.out_of_scope_flag === true && !nextRow.scope_notice) nextRow.scope_notice = '范围外事项提示转立项，不自动扩范围'
      return nextRow
    })
    const nextPayload = { ...parsePayload(current.payload_json), rows: normalized }
    db.prepare('UPDATE nonlit_workpacks SET payload_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(nextPayload), Date.now(), current.id)
    cases?.appendAudit?.('nonlit.workpack.rows', current.id, { rowCount: normalized.length, kind: current.kind })
    return decorateWorkpack(state, getRawWorkpack(db, current.id))
  })
}

function updateWorkpackStatus(state, { id, status, expectedRevision } = {}) {
  const { db, nonlit, cases } = state
  return nonlit.transaction(() => {
    const current = getRawWorkpack(db, id)
    nonlit.revision(current, expectedRevision)
    if (!WORKPACK_STATUSES.includes(status)) throw invalid('invalid_status', `工作包状态无效：${status}`)
    db.prepare('UPDATE nonlit_workpacks SET status=?,revision=revision+1,updated_at=? WHERE id=?').run(status, Date.now(), current.id)
    cases?.appendAudit?.('nonlit.workpack.status', current.id, { status })
    return decorateWorkpack(state, getRawWorkpack(db, current.id))
  })
}

async function suggestWorkpack(state, input = {}, headers = {}, signal) {
  const { db, nonlit, options } = state
  if (signal?.aborted) throw new NamedApiError('cancelled', 'AI 建议已取消，已采纳行保持不变', 499)
  const current = getRawWorkpack(db, input.id), def = WORKPACK_KINDS[current.kind]
  if (!def) throw invalid('invalid_workpack_kind', `不支持的工作包类型：${current.kind}`)
  let suggestionText = ''
  try {
    if (typeof options.suggestFn === 'function') {
      const res = await options.suggestFn({ workpack: decorateWorkpack(state, current), input, signal })
      suggestionText = typeof res === 'string' ? res : String(res?.text ?? '')
    } else {
      const res = await businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/side-session/complete', {
        toolPolicy: 'none', memoryPolicy: 'none',
        prompt: `请为非诉工作包「${def.title}」生成一行待律师复核的候选要点：${String(input.prompt ?? '').trim()}`,
      }, headers, signal)
      suggestionText = typeof res?.text === 'string' ? res.text : ''
    }
  } catch (error) {
    if (signal?.aborted) throw new NamedApiError('cancelled', 'AI 建议已取消，已采纳行保持不变', 499)
    throw new NamedApiError('suggest_unavailable', `AI 建议暂不可用（已有行未变动）：${error?.message || error}`, 503)
  }
  if (signal?.aborted) throw new NamedApiError('cancelled', 'AI 建议已取消，已采纳行保持不变', 499)
  if (!suggestionText.trim()) throw new NamedApiError('suggest_unavailable', 'AI 建议返回空内容，未写入候选行', 502)
  return nonlit.transaction(() => {
    const fresh = getRawWorkpack(db, current.id), payload = parsePayload(fresh.payload_json)
    const candidate = { ...def.defaultRow, id: `cand_${randomUUID().slice(0, 8)}`, status: 'candidate', ai_generated: true, suggestion: suggestionText.trim() }
    payload.rows.push(candidate)
    db.prepare('UPDATE nonlit_workpacks SET payload_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(payload), Date.now(), fresh.id)
    return { candidate, workpack: decorateWorkpack(state, getRawWorkpack(db, fresh.id)) }
  })
}

export function mountNonlitWorkpacks(ctx, nonlit, registry = {}, options = {}) {
  const db = nonlit.db, state = { db, nonlit, cases: registry.cases, clients: registry.clients, options }
  db.exec(`CREATE TABLE IF NOT EXISTS nonlit_workpacks(
    id TEXT PRIMARY KEY, owner_type TEXT NOT NULL, owner_id TEXT NOT NULL, kind TEXT NOT NULL,
    title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', payload_json TEXT NOT NULL DEFAULT '{"rows":[]}',
    revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_nonlit_workpacks_owner ON nonlit_workpacks(owner_type, owner_id, kind)`)
  const api = {
    createWorkpack: (input) => createWorkpack(state, input),
    saveWorkpackRows: (input) => saveWorkpackRows(state, input),
    updateWorkpackStatus: (input) => updateWorkpackStatus(state, input),
    suggestWorkpack: (input, headers, signal) => suggestWorkpack(state, input, headers, signal),
    decorateWorkpack: (row) => decorateWorkpack(state, row),
    WORKPACK_KINDS,
  }
  nonlit.route('/workpacks/kinds', ['GET', 'HEAD'], () => ({ kinds: Object.values(WORKPACK_KINDS), total: Object.keys(WORKPACK_KINDS).length }))
  nonlit.route('/workpacks', ['GET', 'HEAD'], (req) => {
    const q = new URL(req.url).searchParams, ownerType = q.get('owner_type') || '', ownerId = q.get('owner_id') || ''
    if (ownerType && !OWNER_TYPES.includes(ownerType)) throw invalid('invalid_owner_type', `owner_type 无效：${ownerType}`)
    const rows = db.prepare('SELECT * FROM nonlit_workpacks ORDER BY updated_at DESC, id').all()
      .filter((r) => (!ownerType || r.owner_type === ownerType) && (!ownerId || r.owner_id === ownerId)).map(api.decorateWorkpack)
    return { workpacks: rows, total: rows.length }
  })
  nonlit.route('/workpacks/item', ['GET', 'HEAD'], (req) => ({ workpack: api.decorateWorkpack(getRawWorkpack(db, new URL(req.url).searchParams.get('id') || '')) }))
  nonlit.route('/workpacks/create', ['POST'], (_, input) => ({ workpack: api.createWorkpack(input) }))
  nonlit.route('/workpacks/rows', ['POST'], (_, input) => ({ workpack: api.saveWorkpackRows(input) }))
  nonlit.route('/workpacks/status', ['POST'], (_, input) => ({ workpack: api.updateWorkpackStatus(input) }))
  nonlit.route('/workpacks/suggest', ['POST'], (req, input, headers) => api.suggestWorkpack(input, headers, req.signal))
  return api
}
