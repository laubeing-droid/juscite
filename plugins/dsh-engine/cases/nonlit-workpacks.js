/**
 * 非诉项目与咨询 12 类通用工作包（P07-W08 / N001–N014）。
 *
 * 单表 `nonlit_workpacks` + 12 类种子定义 `WORKPACK_KINDS`，落入现 `registry.cases.db`：
 *   - 复用 `nonlit.route` / `nonlit.transaction` / `nonlit.revision`（不建 12 张表、不另造主库）。
 *   - 价款/出资/原债等金额字段一律为整数分字符串（`''`/`null` = 未知，与 `'0'` 明确区分）；
 *     交易价款与律师费分字段记录，互不顶替。
 *   - 行内引用（`courier_id` / `intake_id` / `review_id` / `client_id` / `mail_message_id` /
 *     `evidence_id`）保存前核存在（悬空具名 400）；读取时复核来源存活，删除后标「来源已移除」
 *     不伪造定位。
 *   - AI 建议只出 `status: 'candidate'` 候选行（无模型/断网具名失败不改已有行）；
 *     采纳/驳回与全部模板字段修改均由律师显式完成。
 */
import { randomUUID } from 'node:crypto'
import { NamedApiError } from './index.js'
import { businessRequest } from './leads.js'

const invalid = (code, message) => new NamedApiError(code, message, 400)
const OWNER_TYPES = ['project', 'consultation', 'case']
const WORKPACK_STATUSES = ['open', 'in_progress', 'closed', 'archived']
const CENT_FIELDS = new Set([
  'amount_cents',
  'lawyer_fee_cents',
  'subscribed_cents',
  'paid_cents',
  'original_cents',
  'proposed_cents',
])

const CONTRACT_LEDGER_COLUMNS = [
  { key: 'title', label: '合同/事项名称', type: 'text' },
  { key: 'counterparty', label: '相对方/员工', type: 'text' },
  { key: 'amount_cents', label: '交易价款（分）', type: 'cents' },
  { key: 'currency', label: '币种', type: 'text' },
  { key: 'lawyer_fee_cents', label: '律师费（独立账，分）', type: 'cents' },
  { key: 'signed_on', label: '签订日', type: 'date' },
  { key: 'effective_on', label: '生效日', type: 'date' },
  { key: 'milestone', label: '履行/续订节点', type: 'text' },
  { key: 'review_id', label: '合同审查关联 ID', type: 'ref' },
  { key: 'parent_contract_ref', label: '补充协议所变更主合同', type: 'text' },
  { key: 'status', label: '状态', type: 'text' },
  { key: 'notes', label: '备注/留痕', type: 'text' },
]

export const WORKPACK_KINDS = Object.freeze({
  scope_confirmation: {
    kind: 'scope_confirmation',
    title: '顾问事项受理与服务范围确认',
    recordId: 'N001',
    defaultOwner: 'consultation',
    columns: [
      { key: 'item', label: '受理事项', type: 'text' },
      { key: 'entity', label: '服务主体（缺失填未知）', type: 'text' },
      { key: 'in_scope', label: '范围内说明', type: 'text' },
      { key: 'excluded', label: '明示排除项', type: 'text' },
      { key: 'out_of_scope_flag', label: '范围外转立项提示', type: 'boolean' },
      { key: 'received_on', label: '收到日', type: 'date' },
      { key: 'service_on', label: '实际服务日', type: 'date' },
      { key: 'due_on', label: '预期交付日', type: 'date' },
      { key: 'confirmed_by', label: '确认人', type: 'text' },
      { key: 'confirmed_on', label: '确认日', type: 'date' },
      { key: 'status', label: '状态', type: 'text' },
    ],
    defaultRow: { item: '', entity: '未知（待核）', in_scope: '', excluded: '', out_of_scope_flag: false, received_on: '', service_on: '', due_on: '', confirmed_by: '', confirmed_on: '', status: 'pending' },
  },
  counterparty_checks: {
    kind: 'counterparty_checks',
    title: '交易相对方资质和签约权限核对包',
    recordId: 'N002',
    defaultOwner: 'project',
    columns: [
      { key: 'entity', label: '相对方名称', type: 'text' },
      { key: 'doc_type', label: '证照/授权文件类型', type: 'text' },
      { key: 'issue_kind', label: '问题类型（expired/undated/same_name/ok/pending）', type: 'text' },
      { key: 'valid_until', label: '有效期', type: 'date' },
      { key: 'evidence_id', label: '材料/证据 ID', type: 'ref' },
      { key: 'page_ref', label: '页码锚点', type: 'text' },
      { key: 'checked_by', label: '核对人', type: 'text' },
      { key: 'conclusion', label: '核对结论（未外部核验保待核）', type: 'text' },
      { key: 'status', label: '状态', type: 'text' },
    ],
    defaultRow: { entity: '', doc_type: '营业执照/授权书', issue_kind: 'pending', valid_until: '', evidence_id: '', page_ref: '', checked_by: '', conclusion: '待核（未取得外部登记信息）', status: 'pending' },
  },
  contract_ledger: {
    kind: 'contract_ledger',
    title: '合同审签和履约台账',
    recordId: 'N003',
    ledgerKind: 'general',
    defaultOwner: 'project',
    columns: CONTRACT_LEDGER_COLUMNS,
    defaultRow: { ledger_kind: 'general', title: '', counterparty: '', amount_cents: '', currency: 'CNY', lawyer_fee_cents: '', signed_on: '', effective_on: '', milestone: '', review_id: '', parent_contract_ref: '', status: 'draft', notes: '' },
  },
  labour_contract_ledger: {
    kind: 'labour_contract_ledger',
    title: '劳动合同签订、续订和通知台账',
    recordId: 'N007',
    ledgerKind: 'labour',
    defaultOwner: 'project',
    columns: [
      ...CONTRACT_LEDGER_COLUMNS,
      { key: 'term_type', label: '期限类型', type: 'text' },
      { key: 'notified_on', label: '通知送达日期', type: 'date' },
      { key: 'renewal_status', label: '续订/签署状态', type: 'text' },
    ],
    defaultRow: { ledger_kind: 'labour', title: '', counterparty: '', amount_cents: '', currency: 'CNY', lawyer_fee_cents: '', signed_on: '', effective_on: '', milestone: '', review_id: '', parent_contract_ref: '', term_type: '未知', notified_on: '', renewal_status: 'draft', status: 'draft', notes: '' },
  },
  authorizations: {
    kind: 'authorizations',
    title: '授权文书生命周期登记',
    recordId: 'N004',
    defaultOwner: 'project',
    columns: [
      { key: 'grantor', label: '授权主体', type: 'text' },
      { key: 'agent', label: '被授权人', type: 'text' },
      { key: 'scope', label: '授权范围', type: 'text' },
      { key: 'term', label: '授权期限', type: 'text' },
      { key: 'document_id', label: '授权文书 ID（引用 docs）', type: 'ref' },
      { key: 'status', label: '状态（draft/signed/delivered/withdrawn/reclaimed）', type: 'text' },
      { key: 'issued_on', label: '发放日期', type: 'date' },
      { key: 'reclaimed_on', label: '回收/撤销日期', type: 'date' },
      { key: 'evidence_id', label: '签署/撤回凭证 ID', type: 'ref' },
    ],
    defaultRow: { grantor: '', agent: '', scope: '', term: '', document_id: '', status: 'draft', issued_on: '', reclaimed_on: '', evidence_id: '' },
  },
  service_of_process: {
    kind: 'service_of_process',
    title: '通知催告送达证据包',
    recordId: 'N005',
    defaultOwner: 'project',
    columns: [
      { key: 'notice_title', label: '通知/律师函名称', type: 'text' },
      { key: 'channel', label: '送达方式（mail/courier/both）', type: 'text' },
      { key: 'address', label: '地址/收件人', type: 'text' },
      { key: 'courier_id', label: '寄收记录 ID（couriers）', type: 'ref' },
      { key: 'mail_message_id', label: '邮件记录 ID（mail）', type: 'ref' },
      { key: 'evidence_id', label: '签收/退回凭证 ID', type: 'ref' },
      { key: 'deemed_clause', label: '合同约定视为送达条款', type: 'text' },
      { key: 'actual_event', label: '实际签收/退回事件', type: 'text' },
      { key: 'status', label: '状态（draft/sent/received/returned）', type: 'text' },
    ],
    defaultRow: { notice_title: '', channel: 'courier', address: '', courier_id: '', mail_message_id: '', evidence_id: '', deemed_clause: '', actual_event: '', status: 'draft' },
  },
  dispute_intake_brief: {
    kind: 'dispute_intake_brief',
    title: '纠纷来件与处理简报',
    recordId: 'N006',
    defaultOwner: 'case',
    columns: [
      { key: 'intake_id', label: '来件 ID（case_intakes）', type: 'ref' },
      { key: 'source', label: '来件来源', type: 'text' },
      { key: 'received_on', label: '实际送达/收到日（未知留空）', type: 'date' },
      { key: 'internal_facts', label: '内部事实说明要点', type: 'text' },
      { key: 'conflict_note', label: '与原文冲突并存说明', type: 'text' },
      { key: 'preliminary_advice', label: '初步处理建议（草稿）', type: 'text' },
      { key: 'status', label: '状态', type: 'text' },
    ],
    defaultRow: { intake_id: '', source: '', received_on: '', internal_facts: '', conflict_note: '', preliminary_advice: '', status: 'draft' },
  },
  labour_termination: {
    kind: 'labour_termination',
    title: '劳动解除事实—事由—证据工作页',
    recordId: 'N008',
    defaultOwner: 'project',
    columns: [
      { key: 'ground', label: '解除事由分类', type: 'text' },
      { key: 'fact_summary', label: '事实锚点描述', type: 'text' },
      { key: 'evidence_id', label: '证据 ID', type: 'ref' },
      { key: 'dispute_note', label: '员工反对/反证与争议', type: 'text' },
      { key: 'gap_note', label: '缺口说明', type: 'text' },
      { key: 'calc_params', label: '赔偿计算参数（缺则留空待核）', type: 'text' },
      { key: 'status', label: '状态（待核，不自动判合法）', type: 'text' },
    ],
    defaultRow: { ground: '', fact_summary: '', evidence_id: '', dispute_note: '', gap_note: '', calc_params: '', status: 'pending_review' },
  },
  governance_register: {
    kind: 'governance_register',
    title: '章程治理与股东出资台账',
    recordId: 'N010',
    defaultOwner: 'project',
    columns: [
      { key: 'item', label: '治理/出资事项', type: 'text' },
      { key: 'document_id', label: '章程/决议文件 ID', type: 'ref' },
      { key: 'doc_version', label: '适用版本（不清并列待核）', type: 'text' },
      { key: 'event_on', label: '日期', type: 'date' },
      { key: 'subscribed_cents', label: '认缴义务（分）', type: 'cents' },
      { key: 'paid_cents', label: '实缴证据金额（分）', type: 'cents' },
      { key: 'transfer_evidence_id', label: '权属转移凭证 ID', type: 'ref' },
      { key: 'gap_note', label: '缺口/待核说明', type: 'text' },
      { key: 'status', label: '状态', type: 'text' },
    ],
    defaultRow: { item: '', document_id: '', doc_version: '待核', event_on: '', subscribed_cents: '', paid_cents: '', transfer_evidence_id: '', gap_note: '', status: 'pending' },
  },
  client_goals: {
    kind: 'client_goals',
    title: '客户目标、方案汇报与会谈纪要',
    recordId: 'N011',
    defaultOwner: 'consultation',
    columns: [
      { key: 'goal', label: '客户目标', type: 'text' },
      { key: 'audience', label: '汇报受众', type: 'text' },
      { key: 'document_id', label: '方案/纪要文书 ID（不复制正文）', type: 'ref' },
      { key: 'feedback', label: '客户反馈原话', type: 'text' },
      { key: 'goal_status', label: '目标状态（proposed/feedback/agreed/adjusted/pending_decision）', type: 'text' },
      { key: 'internal_risk_note', label: '内部风险备注（不默认对外）', type: 'text' },
      { key: 'create_todo', label: '勾选转待办', type: 'boolean' },
      { key: 'status', label: '行状态', type: 'text' },
    ],
    defaultRow: { goal: '', audience: '', document_id: '', feedback: '', goal_status: 'pending_decision', internal_risk_note: '', create_todo: false, status: 'open' },
  },
  field_visit_memos: {
    kind: 'field_visit_memos',
    title: '现场访谈、第三方核验与受限事项底稿',
    recordId: 'N012',
    defaultOwner: 'project',
    columns: [
      { key: 'interviewee', label: '访谈对象', type: 'text' },
      { key: 'visit_meta', label: '时间/地点/方式', type: 'text' },
      { key: 'statement', label: '对方原话', type: 'text' },
      { key: 'third_party_note', label: '第三方核验资料/冲突原文', type: 'text' },
      { key: 'restriction', label: '现场限制（如仅看3页/禁复印）', type: 'text' },
      { key: 'check_result', label: '核查结果（consistent/inconsistent/unconfirmed）', type: 'text' },
      { key: 'sign_status', label: '签字状态（unsigned/signed/refused）', type: 'text' },
      { key: 'evidence_id', label: '底稿/材料锚点 ID', type: 'ref' },
      { key: 'status', label: '状态', type: 'text' },
    ],
    defaultRow: { interviewee: '', visit_meta: '', statement: '', third_party_note: '', restriction: '', check_result: 'unconfirmed', sign_status: 'unsigned', evidence_id: '', status: 'open' },
  },
  settlement_obligations: {
    kind: 'settlement_obligations',
    title: '执行和解义务对应表',
    recordId: 'N014',
    defaultOwner: 'project',
    columns: [
      { key: 'old_row', label: '原义务/裁判条款', type: 'text' },
      { key: 'original_cents', label: '原未履行金额（分）', type: 'cents' },
      { key: 'new_row', label: '拟议/新和解条款', type: 'text' },
      { key: 'proposed_cents', label: '拟议和解金额（分）', type: 'cents' },
      { key: 'negotiation_state', label: '协商状态（proposed/countered/agreed/signed）', type: 'text' },
      { key: 'source_note', label: '协商来源/日期', type: 'text' },
      { key: 'document_id', label: '协议草稿 ID（未签不标已签）', type: 'ref' },
      { key: 'signed_on', label: '实际补签日期', type: 'date' },
      { key: 'status', label: '状态', type: 'text' },
    ],
    defaultRow: { old_row: '', original_cents: '', new_row: '', proposed_cents: '', negotiation_state: 'proposed', source_note: '', document_id: '', signed_on: '', status: 'draft' },
  },
})

function hasTable(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
}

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

export function mountNonlitWorkpacks(ctx, nonlit, registry = {}, options = {}) {
  const db = nonlit.db
  const { cases, clients } = registry
  db.exec(`CREATE TABLE IF NOT EXISTS nonlit_workpacks(
    id TEXT PRIMARY KEY,
    owner_type TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    payload_json TEXT NOT NULL DEFAULT '{"rows":[]}',
    revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_nonlit_workpacks_owner ON nonlit_workpacks(owner_type, owner_id, kind)`)

  const assertOwnerExists = (ownerType, ownerId) => {
    if (!OWNER_TYPES.includes(ownerType)) throw invalid('invalid_owner_type', `owner_type 无效：${ownerType}`)
    const oid = String(ownerId ?? '').trim()
    if (!oid) throw invalid('invalid_owner_id', '缺少 owner_id')
    if (ownerType === 'project') {
      nonlit.project(oid)
    } else if (ownerType === 'consultation') {
      if (!hasTable(db, 'consultations') || !db.prepare('SELECT id FROM consultations WHERE id=?').get(oid)) {
        throw new NamedApiError('not_found', `咨询记录不存在：${oid}`, 404)
      }
    } else if (ownerType === 'case') {
      if (!cases || !cases.get(oid)) {
        throw new NamedApiError('not_found', `关联案件不存在：${oid}`, 404)
      }
    }
    return oid
  }

  const refExists = (table, id) => {
    if (!hasTable(db, table)) return false
    return Boolean(db.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(String(id)))
  }

  const validateRowRefs = (row, rowIndex) => {
    const check = (field, table, label) => {
      const val = row[field]
      if (val === undefined || val === null || String(val).trim() === '') return
      if (!refExists(table, String(val).trim())) {
        throw invalid('dangling_reference', `第 ${rowIndex + 1} 行引用悬空：${label} ${val} 不存在`)
      }
    }
    check('courier_id', 'case_couriers', '寄收记录')
    check('intake_id', 'case_intakes', '来件记录')
    if (hasTable(db, 'nonlit_reviews')) check('review_id', 'nonlit_reviews', '合同审查记录')
    if (hasTable(db, 'case_mail_messages')) check('mail_message_id', 'case_mail_messages', '邮件记录')
    if (row.client_id !== undefined && row.client_id !== null && String(row.client_id).trim() !== '') {
      if (!clients || !clients.get(String(row.client_id).trim())) {
        throw invalid('dangling_reference', `第 ${rowIndex + 1} 行引用悬空：当事人 ${row.client_id} 不存在`)
      }
    }
    if (row.evidence_id !== undefined && row.evidence_id !== null && String(row.evidence_id).trim() !== '') {
      const eid = String(row.evidence_id).trim()
      if (options.evidenceStore && typeof options.evidenceStore.get === 'function') {
        if (!options.evidenceStore.get(eid)) {
          throw invalid('dangling_reference', `第 ${rowIndex + 1} 行引用悬空：证据 ${eid} 不存在`)
        }
      }
    }
  }

  const decorateRowSources = (row) => {
    const sources = {}
    if (row.courier_id) {
      const ok = refExists('case_couriers', row.courier_id)
      sources.courier = ok
        ? { id: row.courier_id, available: true }
        : { id: row.courier_id, available: false, label: '来源已移除' }
    }
    if (row.intake_id) {
      const ok = refExists('case_intakes', row.intake_id)
      sources.intake = ok
        ? { id: row.intake_id, available: true }
        : { id: row.intake_id, available: false, label: '来源已移除' }
    }
    if (row.review_id && hasTable(db, 'nonlit_reviews')) {
      const ok = refExists('nonlit_reviews', row.review_id)
      sources.review = ok
        ? { id: row.review_id, available: true }
        : { id: row.review_id, available: false, label: '来源已移除' }
    }
    if (row.evidence_id && options.evidenceStore && typeof options.evidenceStore.get === 'function') {
      const ok = Boolean(options.evidenceStore.get(row.evidence_id))
      sources.evidence = ok
        ? { id: row.evidence_id, available: true }
        : { id: row.evidence_id, available: false, label: '来源已移除' }
    }
    return Object.keys(sources).length ? { ...row, sources } : row
  }

  const getRaw = (id) => {
    const row = db.prepare('SELECT * FROM nonlit_workpacks WHERE id=?').get(String(id ?? ''))
    if (!row) throw new NamedApiError('not_found', `工作包不存在：${id}`, 404)
    return row
  }

  const decorateWorkpack = (row) => {
    const payload = parsePayload(row.payload_json)
    const def = WORKPACK_KINDS[row.kind] || null
    const rows = payload.rows.map((r) => decorateRowSources(r && typeof r === 'object' ? r : {}))
    return {
      ...row,
      payload: { ...payload, rows },
      rows,
      columns: def?.columns || [],
      recordId: def?.recordId || '',
      ledgerKind: def?.ledgerKind || null,
    }
  }

  const createWorkpack = (input = {}) => nonlit.transaction(() => {
    const ownerType = String(input.owner_type ?? input.ownerType ?? '').trim()
    const ownerId = assertOwnerExists(ownerType, input.owner_id ?? input.ownerId)
    const kind = String(input.kind ?? '').trim()
    if (!Object.prototype.hasOwnProperty.call(WORKPACK_KINDS, kind)) {
      throw invalid('invalid_workpack_kind', `不支持的工作包类型：${kind}`)
    }
    const def = WORKPACK_KINDS[kind]
    const title = String(input.title ?? '').trim() || def.title
    const status = String(input.status ?? 'open').trim() || 'open'
    if (!WORKPACK_STATUSES.includes(status)) throw invalid('invalid_status', `工作包状态无效：${status}`)
    const initialRows = Array.isArray(input.rows) ? input.rows : []
    initialRows.forEach((r, idx) => {
      if (!r || typeof r !== 'object' || Array.isArray(r)) throw invalid('invalid_row', `第 ${idx + 1} 行须为对象`)
      for (const field of CENT_FIELDS) validateAmountField(field, r[field], idx)
      validateRowRefs(r, idx)
    })
    const id = `wp_${randomUUID()}`
    const now = Date.now()
    const payloadJson = JSON.stringify({ rows: initialRows })
    db.prepare(`INSERT INTO nonlit_workpacks(id,owner_type,owner_id,kind,title,status,payload_json,revision,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,1,?,?)`).run(id, ownerType, ownerId, kind, title, status, payloadJson, now, now)
    cases?.appendAudit?.('nonlit.workpack.create', id, { ownerType, ownerId, kind })
    return decorateWorkpack(getRaw(id))
  })

  const saveWorkpackRows = ({ id, rows, expectedRevision } = {}) => nonlit.transaction(() => {
    const current = getRaw(id)
    nonlit.revision(current, expectedRevision)
    if (!Array.isArray(rows)) throw invalid('invalid_rows', 'rows 须为数组')
    const normalized = rows.map((row, idx) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw invalid('invalid_row', `第 ${idx + 1} 行须为对象`)
      for (const field of CENT_FIELDS) validateAmountField(field, row[field], idx)
      // 严禁把律师费字段误当交易价款
      if (row.lawyer_fee_as_price === true) {
        throw invalid('invalid_amount_cents', `第 ${idx + 1} 行禁止将律师费顶替交易价款`)
      }
      validateRowRefs(row, idx)
      const nextRow = { ...row }
      if (current.kind === 'scope_confirmation' && nextRow.out_of_scope_flag === true && !nextRow.scope_notice) {
        nextRow.scope_notice = '范围外事项提示转立项，不自动扩范围'
      }
      return nextRow
    })
    const prevPayload = parsePayload(current.payload_json)
    const nextPayload = { ...prevPayload, rows: normalized }
    db.prepare('UPDATE nonlit_workpacks SET payload_json=?,revision=revision+1,updated_at=? WHERE id=?')
      .run(JSON.stringify(nextPayload), Date.now(), current.id)
    cases?.appendAudit?.('nonlit.workpack.rows', current.id, { rowCount: normalized.length, kind: current.kind })
    return decorateWorkpack(getRaw(current.id))
  })

  const updateWorkpackStatus = ({ id, status, expectedRevision } = {}) => nonlit.transaction(() => {
    const current = getRaw(id)
    nonlit.revision(current, expectedRevision)
    if (!WORKPACK_STATUSES.includes(status)) throw invalid('invalid_status', `工作包状态无效：${status}`)
    db.prepare('UPDATE nonlit_workpacks SET status=?,revision=revision+1,updated_at=? WHERE id=?')
      .run(status, Date.now(), current.id)
    cases?.appendAudit?.('nonlit.workpack.status', current.id, { status })
    return decorateWorkpack(getRaw(current.id))
  })

  const suggestWorkpack = async (input = {}, headers = {}, signal) => {
    if (signal?.aborted) throw new NamedApiError('cancelled', 'AI 建议已取消，已采纳行保持不变', 499)
    const current = getRaw(input.id)
    const def = WORKPACK_KINDS[current.kind]
    if (!def) throw invalid('invalid_workpack_kind', `不支持的工作包类型：${current.kind}`)
    let suggestionText = ''
    try {
      if (typeof options.suggestFn === 'function') {
        const res = await options.suggestFn({ workpack: decorateWorkpack(current), input, signal })
        suggestionText = typeof res === 'string' ? res : String(res?.text ?? '')
      } else {
        const res = await businessRequest(
          '/v1/dsh/plugin-api/api/juscite-workspace/side-session/complete',
          {
            toolPolicy: 'none',
            memoryPolicy: 'none',
            prompt: `请为非诉工作包「${def.title}」生成一行待律师复核的候选要点：${String(input.prompt ?? '').trim()}`,
          },
          headers,
          signal,
        )
        suggestionText = typeof res?.text === 'string' ? res.text : ''
      }
    } catch (error) {
      if (signal?.aborted) throw new NamedApiError('cancelled', 'AI 建议已取消，已采纳行保持不变', 499)
      throw new NamedApiError('suggest_unavailable', `AI 建议暂不可用（已有行未变动）：${error?.message || error}`, 503)
    }
    if (signal?.aborted) throw new NamedApiError('cancelled', 'AI 建议已取消，已采纳行保持不变', 499)
    if (!suggestionText.trim()) {
      throw new NamedApiError('suggest_unavailable', 'AI 建议返回空内容，未写入候选行', 502)
    }
    return nonlit.transaction(() => {
      const fresh = getRaw(current.id)
      const payload = parsePayload(fresh.payload_json)
      const candidate = {
        ...def.defaultRow,
        id: `cand_${randomUUID().slice(0, 8)}`,
        status: 'candidate',
        ai_generated: true,
        suggestion: suggestionText.trim(),
      }
      payload.rows.push(candidate)
      db.prepare('UPDATE nonlit_workpacks SET payload_json=?,revision=revision+1,updated_at=? WHERE id=?')
        .run(JSON.stringify(payload), Date.now(), fresh.id)
      return { candidate, workpack: decorateWorkpack(getRaw(fresh.id)) }
    })
  }

  nonlit.route('/workpacks/kinds', ['GET', 'HEAD'], () => ({
    kinds: Object.values(WORKPACK_KINDS),
    total: Object.keys(WORKPACK_KINDS).length,
  }))
  nonlit.route('/workpacks', ['GET', 'HEAD'], (request) => {
    const q = new URL(request.url).searchParams
    const ownerType = q.get('owner_type') || ''
    const ownerId = q.get('owner_id') || ''
    if (ownerType && !OWNER_TYPES.includes(ownerType)) throw invalid('invalid_owner_type', `owner_type 无效：${ownerType}`)
    const rows = db.prepare('SELECT * FROM nonlit_workpacks ORDER BY updated_at DESC, id').all()
      .filter((row) => (!ownerType || row.owner_type === ownerType) && (!ownerId || row.owner_id === ownerId))
      .map(decorateWorkpack)
    return { workpacks: rows, total: rows.length }
  })
  nonlit.route('/workpacks/item', ['GET', 'HEAD'], (request) => {
    const id = new URL(request.url).searchParams.get('id') || ''
    return { workpack: decorateWorkpack(getRaw(id)) }
  })
  nonlit.route('/workpacks/create', ['POST'], (_, input) => ({ workpack: createWorkpack(input) }))
  nonlit.route('/workpacks/rows', ['POST'], (_, input) => ({ workpack: saveWorkpackRows(input) }))
  nonlit.route('/workpacks/status', ['POST'], (_, input) => ({ workpack: updateWorkpackStatus(input) }))
  nonlit.route('/workpacks/suggest', ['POST'], (request, input, headers) => suggestWorkpack(input, headers, request.signal))

  return { createWorkpack, saveWorkpackRows, updateWorkpackStatus, suggestWorkpack, decorateWorkpack, WORKPACK_KINDS }
}
