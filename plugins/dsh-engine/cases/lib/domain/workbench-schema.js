/**
 * 案件工作台公共常量、字段校验、工作区归属过滤与工作流素材提取（从 workbench.js 拆出）。
 */
import { readFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { invalid, parseJsonSafe, trimStr } from '../shared.js'
import { STATUS_DEFS } from '../../case-status.js'

/** P12-W14：只读消费 workspace-roots.json 的 workspaceId → 根/案件归属过滤。 */
export function readWorkspaceRootsRegistry(dataDir = process.env.JUSCITE_DATA_DIR) {
  if (typeof dataDir !== 'string' || dataDir === '') return []
  try {
    const rows = JSON.parse(readFileSync(join(dataDir, 'workspace-roots.json'), 'utf8'))
    return Array.isArray(rows)
      ? rows.filter((row) => row && typeof row.workspaceId === 'string' && typeof row.root === 'string' && row.root !== '')
      : []
  } catch { return [] }
}

/** 案件是否属于指定 workspaceId（caseIds 显式绑定优先；否则看 workspace_path 是否在根内；未传 workspaceId 不过滤）。 */
export function caseBelongsToWorkspace(db, caseId, workspaceId, dataDir = process.env.JUSCITE_DATA_DIR) {
  if (workspaceId === undefined || workspaceId === null || workspaceId === '') return true
  const entry = readWorkspaceRootsRegistry(dataDir).find((row) => row.workspaceId === workspaceId)
  if (!entry) return false
  if (Array.isArray(entry.caseIds) && entry.caseIds.includes(caseId)) return true
  let target = ''
  try {
    const columns = new Set(db.prepare('PRAGMA table_info(cases)').all().map((row) => row.name))
    if (columns.has('workspace_path')) target = String(db.prepare('SELECT workspace_path FROM cases WHERE id = ?').get(caseId)?.workspace_path ?? '')
  } catch { target = '' }
  if (target === '') return false
  const cmp = (value) => (process.platform === 'win32' ? value.toLowerCase() : value)
  const base = resolve(entry.root), full = resolve(target)
  if (cmp(base) === cmp(full)) return true
  const rel = relative(base, full)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

export const CASE_COLUMNS = {
  case_type: "TEXT NOT NULL DEFAULT ''", cause: "TEXT NOT NULL DEFAULT ''",
  court: "TEXT NOT NULL DEFAULT ''", our_role: "TEXT NOT NULL DEFAULT ''",
  procedure_code: "TEXT NOT NULL DEFAULT ''",
  opponent: "TEXT NOT NULL DEFAULT ''", amount_cents: 'INTEGER NOT NULL DEFAULT 0',
  agency_fee_cents: "TEXT NOT NULL DEFAULT ''",
  opened_on: "TEXT NOT NULL DEFAULT ''", closed_on: "TEXT NOT NULL DEFAULT ''",
  case_status: "TEXT NOT NULL DEFAULT 'draft'",
  // P08-W06（A0536）：程序节点声明字段——人工声明本案应有复查/庭期/期限（逗号分隔，
  // 取值 review/hearing/deadline）与不适用理由；不从 23 节点名字自动算期限。
  required_event_kinds: "TEXT NOT NULL DEFAULT ''",
  review_waiver_reason: "TEXT NOT NULL DEFAULT ''",
  // P12-W12（A0349）：著录扩展五列（上游参考 @stale-rules-ref/db-schema sqlite/cases.js:30-38；已同义复用 court/case_no）
  judge_name: "TEXT NOT NULL DEFAULT ''",
  opposing_counsel_name: "TEXT NOT NULL DEFAULT ''",
  opposing_counsel_firm: "TEXT NOT NULL DEFAULT ''",
  opposing_company_name: "TEXT NOT NULL DEFAULT ''",
  opposing_company_uscc: "TEXT NOT NULL DEFAULT ''",
  // P12-W12（A0437）：11 档工作流状态三列（与 case_status/case_type 分开；人工锁定优先）
  workflow_stage: "TEXT NOT NULL DEFAULT ''",
  workflow_stage_locked: 'INTEGER NOT NULL DEFAULT 0',
  workflow_inferred_json: "TEXT NOT NULL DEFAULT ''",
  // P12-W50（A0101）：matter 上下文（来源 upstream-docs matter.ts，GPL-3.0）
  context_json: "TEXT NOT NULL DEFAULT '{}'",
  context_revision: 'INTEGER NOT NULL DEFAULT 0',
}

/* ── P12-W50（A0101）：upstream-docs services/ingest/src/matter.ts（GPL-3.0）纯字段规范转写 ── */
export const MATTER_POSTURES = ['client-favorable', 'balanced', 'conservative']
export const MATTER_CLIENT_MAX_LENGTH = 200

export function normalizeClientName(value) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string') throw invalid('client 须为字符串')
  const cleaned = value.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim()
  if (cleaned.length > MATTER_CLIENT_MAX_LENGTH) {
    throw invalid(`client 长度不得超过 ${MATTER_CLIENT_MAX_LENGTH} 字符（收到 ${cleaned.length}），拒绝截断`)
  }
  return cleaned
}

export function normalizePosture(value) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string') throw invalid('posture 须为字符串')
  const lower = value.trim().toLowerCase()
  if (!lower) return ''
  if (!MATTER_POSTURES.includes(lower)) throw invalid(`posture 须为 ${MATTER_POSTURES.join(' / ')} 之一`)
  return lower
}

export function normalizeMatterContext(raw = {}, clients = null) {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw invalid('matter context 须为对象')
  const out = {}
  if (raw.jurisdictions !== undefined) {
    if (!Array.isArray(raw.jurisdictions)) throw invalid('jurisdictions 须为字符串数组')
    out.jurisdictions = [...new Set(raw.jurisdictions.map((j) => trimStr(j)).filter(Boolean))]
  }
  if (raw.playbookId !== undefined) out.playbookId = trimStr(raw.playbookId)
  if (raw.playbookRevision !== undefined) {
    if (raw.playbookRevision === null || raw.playbookRevision === '') out.playbookRevision = null
    else {
      const rev = Number(raw.playbookRevision)
      if (!Number.isSafeInteger(rev) || rev < 1) throw invalid('playbookRevision 须为正整数')
      out.playbookRevision = rev
    }
  }
  if (raw.clientId !== undefined) {
    const cid = trimStr(raw.clientId)
    if (cid && clients && typeof clients.get === 'function' && !clients.get(cid)) throw invalid(`clientId 无效或不存在：${cid}`)
    out.clientId = cid
  }
  if (raw.clientName !== undefined) out.clientName = normalizeClientName(raw.clientName)
  if (raw.posture !== undefined) out.posture = normalizePosture(raw.posture)
  if (raw.source !== undefined) out.source = trimStr(raw.source)
  return out
}

export const PROCEDURES = {
  civil_first: '民事一审', civil_second: '民事二审', civil_retrial: '民事再审',
  criminal_investigation: '刑事侦查', criminal_prosecution: '刑事审查起诉',
  criminal_first: '刑事一审', criminal_second: '刑事二审',
  administrative_first: '行政一审', administrative_second: '行政二审',
  labour_arbitration: '劳动仲裁', commercial_arbitration: '商事仲裁',
  enforcement: '强制执行', nonlitigation: '非诉专项',
}

export const COMMON_NODES = [
  '收案核对', '利益冲突复核', '委托手续', '建立案卷目录', '事实整理', '证据登记',
  '受理机关核对', '费用核对', '工作计划', '文书初稿', '独立复核', '材料提交', '办理回执',
  '送达记录', '程序期限确认', '材料补充', '沟通记录', '办理准备', '办理记录',
  '结果接收', '救济或后续方案评估', '履行跟进', '结案归档',
]

export const PROCEDURE_NODES = {
  civil_first: { 12: '立案回执', 17: '开庭准备', 18: '庭审记录', 19: '裁判接收' },
  civil_second: { 9: '上诉或答辩文书', 12: '二审受理回执', 17: '二审准备', 18: '二审办理记录' },
  civil_retrial: { 9: '再审申请或答辩', 12: '再审审查记录', 18: '再审办理记录' },
  criminal_investigation: { 5: '线索与材料登记', 9: '会见及法律意见', 17: '会见准备', 18: '会见记录' },
  criminal_prosecution: { 5: '阅卷材料登记', 9: '审查起诉法律意见', 18: '阅卷与沟通记录' },
  criminal_first: { 9: '辩护或代理意见', 17: '刑事庭审准备', 18: '刑事庭审记录' },
  criminal_second: { 9: '刑事二审意见', 17: '二审办理准备', 18: '二审办理记录' },
  administrative_first: { 9: '行政起诉或答辩', 17: '行政庭审准备', 18: '行政庭审记录' },
  administrative_second: { 9: '行政上诉或答辩', 17: '行政二审准备', 18: '行政二审记录' },
  labour_arbitration: { 9: '仲裁申请或答辩', 17: '仲裁开庭准备', 18: '仲裁庭审记录' },
  commercial_arbitration: { 6: '仲裁条款与机构核对', 9: '商事仲裁文书', 18: '商事仲裁记录' },
  enforcement: { 5: '执行依据与财产线索', 9: '执行申请或异议', 18: '执行进展记录' },
  nonlitigation: { 6: '项目范围核对', 9: '服务成果初稿', 18: '服务交付记录', 19: '委托人反馈' },
}

export function requireCalendarDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid(`${label} 不是有效日期`)
  const date = new Date(`${value}T00:00:00Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw invalid(`${label} 不是有效日期`)
  return value
}

export const validDate = (value) => (
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
)
export const today = () => new Date().toLocaleDateString('sv-SE')
export const endOfWindow = (asOf) => new Date(Date.parse(`${asOf}T00:00:00Z`) + 7 * 86400000).toISOString().slice(0, 10)
export const windowOf = (due, asOf, end) => (!validDate(due) ? '' : due < asOf ? 'overdue' : due === asOf ? 'today' : due <= end ? 'next7' : 'later')
export const ACTIVE_NODES_SQL = "SELECT n.*,c.title case_title FROM case_stage_events n JOIN cases c ON c.id=n.case_id WHERE c.deleted_at=''"

export function caseFilters(params) {
  return Object.fromEntries(['caseId', 'q', 'status', 'court', 'our_role'].filter((key) => params.get(key)).map((key) => [key, params.get(key)]))
}

export function matchesCase({ caseId, query, status, court, our_role }) {
  const needle = (query || '').toLowerCase()
  return (r) => (!caseId || r.id === caseId) && (!status || r.case_status === status) && (!court || r.court === court)
    && (!our_role || r.our_role === our_role)
    && (!needle || [r.title, r.caseNo, r.party, r.court, r.owner].some((value) => String(value ?? '').toLowerCase().includes(needle)))
}

export function validateCaseInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('请填写案件信息')
  for (const key of ['title', 'party', 'case_type', 'our_role']) {
    if (typeof input[key] !== 'string' || !input[key].trim()) throw invalid(`案件字段 ${key} 必须填写`)
  }
  if (!Object.hasOwn(PROCEDURES, input.case_type)) throw invalid('案件程序类型不在清单内')
  if (!['draft', 'active', 'closed', 'archived'].includes(input.case_status)) throw invalid('案件状态无效')
  if (!Number.isSafeInteger(input.amount_cents) || input.amount_cents < 0) throw invalid('标的额必须按非负整数分提交')
  if (input.agency_fee_cents !== undefined && input.agency_fee_cents !== '' && (typeof input.agency_fee_cents !== 'string' || !/^\d+$/.test(input.agency_fee_cents))) {
    throw invalid('约定代理费须为整数分字符串，与标的额分别登记')
  }
  const textKeys = ['caseNo', 'owner', ...Object.keys(CASE_COLUMNS).filter((k) => !['amount_cents', 'workflow_stage_locked', 'context_revision'].includes(k))]
  for (const key of textKeys) {
    if (input[key] !== undefined && typeof input[key] !== 'string' && !(input[key] === null && ['caseNo', 'owner'].includes(key))) {
      throw invalid(`案件字段 ${key} 必须是文本`)
    }
  }
  if (input.context_revision !== undefined && (!Number.isSafeInteger(input.context_revision) || input.context_revision < 0)) throw invalid('context_revision 须为非负整数')
  if (input.workflow_stage !== undefined && input.workflow_stage !== '' && !Object.hasOwn(STATUS_DEFS, input.workflow_stage)) throw invalid(`未知工作流状态: ${input.workflow_stage}`)
  if (input.workflow_stage_locked !== undefined && ![0, 1, false, true].includes(input.workflow_stage_locked)) throw invalid('workflow_stage_locked 仅接受 0 或 1')
  for (const key of ['opened_on', 'closed_on']) {
    if (input[key]) requireCalendarDate(input[key], key === 'opened_on' ? '收案日期' : '结案日期')
  }
  if (input.required_event_kinds) {
    const kinds = String(input.required_event_kinds).split(',').map((v) => v.trim()).filter(Boolean)
    if (!kinds.length || kinds.some((kind) => !['review', 'hearing', 'deadline'].includes(kind))) {
      throw invalid('声明应有节点只允许 review/hearing/deadline，逗号分隔；不适用请改填不适用理由')
    }
  }
  if (input.case_status === 'closed' && !input.closed_on) throw invalid('结案请填写结案日期')
  for (const key of ['court_id', 'court_name_snapshot', 'court_legacy_text']) {
    if (input[key] !== undefined && input[key] !== null && typeof input[key] !== 'string') throw invalid(`案件字段 ${key} 必须是文本`)
  }
}

export function workflowDocsAndDates(cases, evidenceStore, caseId) {
  let docs = []
  if (evidenceStore && typeof evidenceStore.listByCase === 'function') {
    try {
      docs = evidenceStore.listByCase(caseId).map((d) => ({
        id: d.id, name: d.name || d.fileName || '', category: d.category || '',
        revision: d.revision ?? d.sha256 ?? null, deleted_at: d.deletedAt ?? d.deleted_at ?? null,
      }))
    } catch { docs = [] }
  }
  const keyDates = []
  for (const s of cases.listStages(caseId) || []) {
    if (!s || !s.dueDate) continue
    const name = String(s.name || '')
    if (name.includes('开庭')) keyDates.push({ event_type: '开庭', date: s.dueDate, documentId: s.id })
    else if (name.includes('判决')) keyDates.push({ event_type: '判决', date: s.dueDate, documentId: s.id })
    else if (name.includes('执行')) keyDates.push({ event_type: '执行立案', date: s.dueDate, documentId: s.id })
  }
  return { docs, keyDates }
}

/** Only exact full legacy templates receive a provenance key; customized nodes keep original IDs/facts. */
export function backfillLegacyStageTemplates(db) {
  for (const { id } of db.prepare('SELECT id FROM cases').all()) {
    const existing = db.prepare('SELECT * FROM case_stage_events WHERE case_id=? ORDER BY created_at,id').all(id)
    if (existing.length && existing.every((node) => node.position === 0)) {
      existing.forEach((node, index) => db.prepare('UPDATE case_stage_events SET position=? WHERE id=?').run(index + 1, node.id))
    }
    const groups = new Map()
    for (const node of existing) {
      if (node.template_key) continue
      const group = groups.get(node.created_at) || []
      group.push(node)
      groups.set(node.created_at, group)
    }
    for (const group of groups.values()) {
      if (group.length !== 23) continue
      const matches = []
      for (const type of Object.keys(PROCEDURES)) {
        const names = COMMON_NODES.map((name, index) => PROCEDURE_NODES[type][index] || name)
        for (const prefix of ['', `${PROCEDURES[type]}：`]) {
          if (names.every((name) => group.filter((node) => node.name === prefix + name).length === 1)) matches.push({ type, names, prefix })
        }
      }
      if (matches.length !== 1) continue
      const { type, names, prefix } = matches[0]
      names.forEach((name, index) => {
        const node = group.find((n) => n.name === prefix + name), key = `${type}:${index}`
        if (!db.prepare('SELECT id FROM case_stage_events WHERE case_id=? AND template_key=?').get(id, key)) {
          db.prepare('UPDATE case_stage_events SET template_key=? WHERE id=?').run(key, node.id)
        }
      })
    }
  }
}

export { parseJsonSafe }
