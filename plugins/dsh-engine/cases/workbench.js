/** #143/#167: case workbench on the existing registry DB and stage table. */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { NamedApiError } from './index.js'
import { createCaseFiles } from './case-files.js'
import { rowToCase } from './registry.js'
import { businessRequest } from './leads.js'
import { STATUS_DEFS, inferCaseStatus, resolveCaseStatus } from './case-status.js'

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
  const cmp = value => process.platform === 'win32' ? value.toLowerCase() : value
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
  if (!MATTER_POSTURES.includes(lower)) {
    throw invalid(`posture 须为 ${MATTER_POSTURES.join(' / ')} 之一`)
  }
  return lower
}

export function normalizeMatterContext(raw = {}, clients = null) {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw invalid('matter context 须为对象')
  const out = {}
  if (raw.jurisdictions !== undefined) {
    if (!Array.isArray(raw.jurisdictions)) throw invalid('jurisdictions 须为字符串数组')
    out.jurisdictions = [...new Set(raw.jurisdictions.map((j) => String(j ?? '').trim()).filter(Boolean))]
  }
  if (raw.playbookId !== undefined) out.playbookId = String(raw.playbookId ?? '').trim()
  if (raw.playbookRevision !== undefined) {
    if (raw.playbookRevision === null || raw.playbookRevision === '') out.playbookRevision = null
    else {
      const rev = Number(raw.playbookRevision)
      if (!Number.isSafeInteger(rev) || rev < 1) throw invalid('playbookRevision 须为正整数')
      out.playbookRevision = rev
    }
  }
  if (raw.clientId !== undefined) {
    const cid = String(raw.clientId ?? '').trim()
    if (cid && clients && typeof clients.get === 'function' && !clients.get(cid)) {
      throw invalid(`clientId 无效或不存在：${cid}`)
    }
    out.clientId = cid
  }
  if (raw.clientName !== undefined) out.clientName = normalizeClientName(raw.clientName)
  if (raw.posture !== undefined) out.posture = normalizePosture(raw.posture)
  if (raw.source !== undefined) out.source = String(raw.source ?? '').trim()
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
const COMMON_NODES = ['收案核对', '利益冲突复核', '委托手续', '建立案卷目录', '事实整理', '证据登记',
  '受理机关核对', '费用核对', '工作计划', '文书初稿', '独立复核', '材料提交', '办理回执',
  '送达记录', '程序期限确认', '材料补充', '沟通记录', '办理准备', '办理记录',
  '结果接收', '救济或后续方案评估', '履行跟进', '结案归档']
const PROCEDURE_NODES = {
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
const invalid = (message) => new NamedApiError('invalid_request', message, 400)
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8','cache-control':'no-store' } })
export function requireCalendarDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid(`${label} 不是有效日期`)
  const date = new Date(`${value}T00:00:00Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw invalid(`${label} 不是有效日期`)
  return value
}
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value
const today=()=>new Date().toLocaleDateString('sv-SE')
const endOfWindow=asOf=>new Date(Date.parse(asOf+'T00:00:00Z')+7*86400000).toISOString().slice(0,10)
const windowOf=(due,asOf,end)=>!validDate(due)?'':due<asOf?'overdue':due===asOf?'today':due<=end?'next7':'later'
const activeNodes="SELECT n.*,c.title case_title FROM case_stage_events n JOIN cases c ON c.id=n.case_id WHERE c.deleted_at=''"
function caseFilters(params){
  return Object.fromEntries(['caseId','q','status','court','our_role'].filter(key=>params.get(key)).map(key=>[key,params.get(key)]))
}
function matchesCase({caseId,query,status,court,our_role}){
  const needle=(query||'').toLowerCase()
  return r=>(!caseId||r.id===caseId)&&(!status||r.case_status===status)&&(!court||r.court===court)&&(!our_role||r.our_role===our_role)&&
    (!needle||[r.title,r.caseNo,r.party,r.court,r.owner].some(value=>String(value??'').toLowerCase().includes(needle)))
}
function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('请填写案件信息')
  for (const key of ['title', 'party', 'case_type', 'our_role']) {
    if (typeof input[key] !== 'string' || !input[key].trim()) throw invalid(`案件字段 ${key} 必须填写`)
  }
  if (!Object.hasOwn(PROCEDURES, input.case_type)) throw invalid('案件程序类型不在清单内')
  if (!['draft', 'active', 'closed', 'archived'].includes(input.case_status)) throw invalid('案件状态无效')
  if (!Number.isSafeInteger(input.amount_cents) || input.amount_cents < 0) throw invalid('标的额必须按非负整数分提交')
  if (input.agency_fee_cents !== undefined && input.agency_fee_cents !== '' && (typeof input.agency_fee_cents !== 'string' || !/^\d+$/.test(input.agency_fee_cents))) throw invalid('约定代理费须为整数分字符串，与标的额分别登记')
  for (const key of ['caseNo', 'owner', ...Object.keys(CASE_COLUMNS).filter((k) => !['amount_cents', 'workflow_stage_locked', 'context_revision'].includes(k))]) {
    if (input[key] !== undefined && typeof input[key] !== 'string' && !(input[key] === null && ['caseNo','owner'].includes(key))) throw invalid(`案件字段 ${key} 必须是文本`)
  }
  if (input.context_revision !== undefined && (!Number.isSafeInteger(input.context_revision) || input.context_revision < 0)) {
    throw invalid('context_revision 须为非负整数')
  }
  if (input.workflow_stage !== undefined && input.workflow_stage !== '' && !Object.hasOwn(STATUS_DEFS, input.workflow_stage)) {
    throw invalid(`未知工作流状态: ${input.workflow_stage}`)
  }
  if (input.workflow_stage_locked !== undefined && ![0, 1, false, true].includes(input.workflow_stage_locked)) {
    throw invalid('workflow_stage_locked 仅接受 0 或 1')
  }
  for (const key of ['opened_on', 'closed_on']) {
    if (!input[key]) continue
    requireCalendarDate(input[key], key === 'opened_on' ? '收案日期' : '结案日期')
  }
  // P08-W06：声明字段放行空值；非空时须为 review/hearing/deadline 的逗号分隔清单。
  if (input.required_event_kinds) {
    const kinds = String(input.required_event_kinds).split(',').map((value) => value.trim()).filter(Boolean)
    if (!kinds.length || kinds.some((kind) => !['review', 'hearing', 'deadline'].includes(kind))) throw invalid('声明应有节点只允许 review/hearing/deadline，逗号分隔；不适用请改填不适用理由')
  }
  if (input.case_status === 'closed' && !input.closed_on) throw invalid('结案请填写结案日期')
  for (const key of ['court_id', 'court_name_snapshot', 'court_legacy_text']) {
    if (input[key] !== undefined && input[key] !== null && typeof input[key] !== 'string') throw invalid(`案件字段 ${key} 必须是文本`)
  }
}

export function createCaseWorkbench(cases, clients, extra = {}) {
  const db = cases.db
  const evidenceStore = extra?.evidenceStore ?? null
  const workflowDocsAndDates = (caseId) => {
    let docs = []
    if (evidenceStore && typeof evidenceStore.listByCase === 'function') {
      try {
        docs = evidenceStore.listByCase(caseId).map((d) => ({
          id: d.id,
          name: d.name || d.fileName || '',
          category: d.category || '',
          revision: d.revision ?? d.sha256 ?? null,
          deleted_at: d.deletedAt ?? d.deleted_at ?? null,
        }))
      } catch { docs = [] }
    }
    const stages = cases.listStages(caseId) || []
    const keyDates = []
    for (const s of stages) {
      if (!s || !s.dueDate) continue
      const name = String(s.name || '')
      if (name.includes('开庭')) keyDates.push({ event_type: '开庭', date: s.dueDate, documentId: s.id })
      else if (name.includes('判决')) keyDates.push({ event_type: '判决', date: s.dueDate, documentId: s.id })
      else if (name.includes('执行')) keyDates.push({ event_type: '执行立案', date: s.dueDate, documentId: s.id })
    }
    return { docs, keyDates }
  }
  // Only exact full legacy templates receive a provenance key; customized nodes
  // keep their original IDs/facts. New templates have one key per case/type/step.
  for(const {id}of db.prepare('SELECT id FROM cases').all()){
    const existing=db.prepare('SELECT * FROM case_stage_events WHERE case_id=? ORDER BY created_at,id').all(id)
    if(existing.length&&existing.every(node=>node.position===0))existing.forEach((node,index)=>db.prepare('UPDATE case_stage_events SET position=? WHERE id=?').run(index+1,node.id))
    const groups=new Map();for(const node of existing)if(!node.template_key){const group=groups.get(node.created_at)||[];group.push(node);groups.set(node.created_at,group)}
    for(const group of groups.values())if(group.length===23){
      const matches=[];for(const type of Object.keys(PROCEDURES)){const names=COMMON_NODES.map((name,index)=>PROCEDURE_NODES[type][index]||name);for(const prefix of ['',PROCEDURES[type]+'：'])if(names.every(name=>group.filter(node=>node.name===prefix+name).length===1))matches.push({type,names,prefix})}
      if(matches.length===1){const {type,names,prefix}=matches[0];names.forEach((name,index)=>{const node=group.find(node=>node.name===prefix+name),key=type+':'+index;if(!db.prepare('SELECT id FROM case_stage_events WHERE case_id=? AND template_key=?').get(id,key))db.prepare('UPDATE case_stage_events SET template_key=? WHERE id=?').run(key,node.id)})}
    }
  }
  // P07-W01 U0144：笔记行可携带原材料定位（{materialId, page, revision}），
  // 案件详情返回结构追加 notes 定位支持；不改旧形状字段。
  const noteSourceOf = (noteId) => {
    const row = cases.db.prepare('SELECT source_json FROM notes WHERE id = ?').get(noteId)
    return row?.source_json ? JSON.parse(row.source_json) : null
  }
  const detail = (id) => {
    const row = cases.get(id)
    if (!row) throw new NamedApiError('not_found', '案件不存在', 404)
    const notes = cases.listNotes(id).map((note) => ({ ...note, sourceRef: noteSourceOf(note.id) }))
    const { docs, keyDates } = workflowDocsAndDates(id)
    const workflow = resolveCaseStatus(row, docs, keyDates)
    return { case: row, nodes: cases.listStages(id), parties: cases.listParties(id), notes, workflow }
  }
  function gate(input) {
    if (input.case_status !== 'active') return null
    if (!input.opponent?.trim()) throw invalid('收案前请填写对方主体并完成冲突检查；信息未齐可先存草稿')
    const check = cases.checkConflict(input.opponent.trim(), clients.names())
    if ((check.hitParty || check.hitSource) && !(input.conflictReviewed === true && typeof input.conflictReason === 'string' && input.conflictReason.trim())) {
      throw new NamedApiError('conflict', '命中冲突线索，请进行专业复核并记录理由后再收案', 409, { check })
    }
    return check
  }
  return {
    detail,
    async closingMaterialsPrepare(id,comms,signal){
      let fees=null
      try{
        const {records}=await comms.internal('calc/fees?case_id='+encodeURIComponent(id))
        if(Array.isArray(records)&&records.every(r=>r.id&&r.case_id===id))fees=records
      }catch(error){
        signal.throwIfAborted()
        if(error.status===403)throw error
      }
      const data=detail(id)
      return {...data,fees,parties:data.parties.map(p=>({...p,client:p.clientId?clients.get(p.clientId):null}))}
    },
    list({ query = '', status = '', court = '', our_role = '', caseId='',day='',sort='updated', order='desc', dueWindow='', month='', monthField='', asOf=today(), workspaceId='', page, pageSize, lifecycle='' } = {}) {
      const match=matchesCase({caseId,query,status,court,our_role})
      const key=sort==='created'?'created_at':'updated_at',direction=order==='asc'?'ASC':'DESC'
      const buildRows=()=>{
        const baseWhere=lifecycle==='trash'?"lifecycle='trash'":"deleted_at='' AND lifecycle<>'trash'"
        const rows=db.prepare('SELECT * FROM cases WHERE '+baseWhere+' ORDER BY '+key+' '+direction+', id').all().filter(row=>!cases.access||cases.access.visible(row.id)).map(rowToCase)
        const counts=new Map(),dated=new Set(),end=endOfWindow(asOf)
        for(const node of db.prepare(activeNodes+" AND n.status='open'").all()){
          const bucket=windowOf(node.due_date,asOf,end)
          if(!bucket)continue
          dated.add(node.case_id)
          if(bucket!=='later'&&(!dueWindow||dueWindow==='all'||dueWindow===bucket))counts.set(node.case_id,(counts.get(node.case_id)||0)+1)
        }
        const fields=monthField==='opened'?['opened_on']:monthField==='closed'?['closed_on']:['opened_on','closed_on']
        for(const row of rows)row.attentionCount=counts.get(row.id)||0
        return rows.filter(match).filter(r=>(!month||fields.some(k=>validDate(r[k])&&r[k]<=asOf&&r[k].startsWith(month)))&&
          (!day||fields.some(k=>r[k]===day&&day<=asOf))&&(!dueWindow||(dueWindow==='none'?!dated.has(r.id):r.attentionCount>0))&&
          caseBelongsToWorkspace(db,r.id,workspaceId))
      }
      const paged=Number.isSafeInteger(page)&&page>0&&Number.isSafeInteger(pageSize)&&pageSize>0
      if(!paged)return buildRows()
      const advanced=Boolean(caseId||day||dueWindow||month||workspaceId||sort!=='updated'||order!=='desc')
      if(advanced){
        const all=buildRows(),total=all.length
        return {cases:all.slice((page-1)*pageSize,page*pageSize),total,page,pageSize}
      }
      const result=cases.pageCases({query,status,court,our_role,lifecycle:lifecycle==='trash'?'trash':'active',page,pageSize})
      const rows=result.ids.map(id=>cases.get(id)).filter(Boolean)
      return {cases:rows,total:result.total,page,pageSize}
    },
    /** P12-W14（A0965）：relocate 提交沿现 CaseRegistry 公共根字段做 CAS 更新；旧值不符 409。 */
    relocateWorkspace(input = {}) {
      const caseId = typeof input.caseId === 'string' ? input.caseId.trim() : ''
      const oldRoot = typeof input.oldRoot === 'string' ? input.oldRoot.trim() : ''
      const newRoot = typeof input.newRoot === 'string' ? input.newRoot.trim() : ''
      if (!caseId) throw invalid('请指定案件')
      if (!oldRoot || !newRoot) throw invalid('请提供原根与新根')
      const columns = new Set(db.prepare('PRAGMA table_info(cases)').all().map((row) => row.name))
      if (!columns.has('workspace_path')) db.exec("ALTER TABLE cases ADD COLUMN workspace_path TEXT NOT NULL DEFAULT ''")
      const write = () => {
        const row = db.prepare('SELECT * FROM cases WHERE id = ?').get(caseId)
        if (!row) throw new NamedApiError('not_found', '案件不存在', 404)
        if (input.expectedRevision !== undefined && Number(row.revision) !== Number(input.expectedRevision)) {
          throw new NamedApiError('revision_conflict', '案件已被另一窗口修改，请刷新后核对再保存。', 409)
        }
        const current = String(row.workspace_path ?? '')
        if (current !== oldRoot) throw new NamedApiError('workspace_root_conflict', '搬迁重指 CAS 旧值不符：案件根已被其他写入修改', 409, { currentRoot: current })
        const changed = db.prepare('UPDATE cases SET workspace_path = ? WHERE id = ? AND workspace_path = ?').run(newRoot, caseId, oldRoot)
        if (Number(changed.changes) !== 1) throw new NamedApiError('workspace_root_conflict', '搬迁重指 CAS 旧值不符：案件根已被其他写入修改', 409, { currentRoot: current })
        db.prepare('UPDATE cases SET updated_at = ?, revision = revision + 1 WHERE id = ?').run(Date.now(), caseId)
        return { caseId, oldRoot, newRoot, revision: Number(row.revision) + 1, changed: true }
      }
      if (db.isTransaction === true) return write()
      db.exec('BEGIN IMMEDIATE')
      try { const value = write(); db.exec('COMMIT'); return value } catch (error) { db.exec('ROLLBACK'); throw error }
    },
    save(input) {
      validate(input)
      if (input.id && (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1)) throw invalid('编辑案件必须携带读取时的版本号')
      if (typeof input.court_id === 'string' && input.court_id.trim()) {
        const hasCourts = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='courts'").get()
        if (!hasCourts || !db.prepare('SELECT 1 FROM courts WHERE id=?').get(input.court_id.trim())) {
          throw invalid(`指定法院主数据不存在：${input.court_id.trim()}`)
        }
      }
      const isNew = !input.id
      const write = () => {
        const current = isNew ? undefined : cases.get(input.id)
        if (!isNew && !current) throw new NamedApiError('not_found', '案件不存在', 404)
        if(current && input.case_status==='active' && (current.case_status!=='active'||current.party!==input.party.trim()||current.opponent!==(input.opponent||''))) {
          cases.access?.walls.clearanceGate(input.id)
          if(cases.access?.walls.latest(input.id)&&(current.party!==input.party.trim()||current.opponent!==(input.opponent||'')))throw new NamedApiError('clearance_stale','请先修订主体并重查',409)
        }
        const sameIntake = current?.case_status === 'active' && current.party === input.party.trim() && current.opponent === (input.opponent || '')
        const check = sameIntake ? null : gate(input)
        const row = isNew ? cases.create({ title: input.title.trim(), party: input.party.trim(), caseNo: input.caseNo || null, owner: input.owner || null }) : current
        if (!row) throw new NamedApiError('not_found', '案件不存在', 404)
        const courtCols = new Set(db.prepare('PRAGMA table_info(cases)').all().map((col) => col.name))
        const hasCourtMasterCols = courtCols.has('court_id') && courtCols.has('court_name_snapshot') && courtCols.has('court_legacy_text')
        const courtIdVal = typeof input.court_id === 'string' ? input.court_id.trim() : (current?.court_id ?? '')
        let courtSnapshotVal = typeof input.court_name_snapshot === 'string' ? input.court_name_snapshot.trim() : (current?.court_name_snapshot ?? '')
        if (courtIdVal && !courtSnapshotVal) {
          const courtRow = db.prepare('SELECT name FROM courts WHERE id=?').get(courtIdVal)
          if (courtRow) courtSnapshotVal = courtRow.name
        }
        const courtLegacyVal = typeof input.court_legacy_text === 'string' ? input.court_legacy_text : (current?.court_legacy_text ?? (input.court || current?.court || ''))
        let nextContextJson = current?.context_json || '{}'
        let nextContextRev = Number(current?.context_revision ?? 0)
        if (input.context !== undefined) {
          const prevCtx = (() => { try { return JSON.parse(current?.context_json || '{}') } catch { return {} } })()
          const normalizedPatch = normalizeMatterContext(input.context, clients)
          const mergedCtx = { ...prevCtx, ...normalizedPatch }
          nextContextJson = JSON.stringify(mergedCtx)
          if (nextContextJson !== (current?.context_json || '{}')) nextContextRev += 1
        }
        db.prepare(`UPDATE cases SET title=?,party=?,case_no=?,owner=?,${Object.keys(CASE_COLUMNS).map((k) => `${k}=?`).join(',')}${hasCourtMasterCols ? ',court_id=?,court_name_snapshot=?,court_legacy_text=?' : ''},updated_at=?,revision=revision+? WHERE id=?`)
          .run(input.title.trim(), input.party.trim(), input.caseNo || null, input.owner || null,
            ...Object.keys(CASE_COLUMNS).map((k) => {
              if (k === 'context_json') return nextContextJson
              if (k === 'context_revision') return nextContextRev
              if (k === 'workflow_stage_locked') {
                if (input[k] === undefined) return Number(current?.workflow_stage_locked ?? 0)
                return input[k] === true || input[k] === 1 ? 1 : 0
              }
              if (k === 'amount_cents') return input[k] ?? 0
              if (k === 'agency_fee_cents') return input[k] ?? current?.agency_fee_cents ?? ''
              return input[k] !== undefined ? input[k] : (current?.[k] ?? '')
            }),
            ...(hasCourtMasterCols ? [courtIdVal, courtSnapshotVal, courtLegacyVal] : []),
            Date.now(), isNew ? 0 : 1, row.id)
        const applied=!isNew&&(db.prepare("SELECT id FROM case_stage_events WHERE case_id=? AND template_key LIKE ? LIMIT 1").get(row.id,input.case_type+':%')||db.prepare("SELECT id FROM audit_events WHERE subject=? AND kind IN ('case.workbench.create','case.workbench.update') AND json_extract(payload_json,'$.procedure')=? LIMIT 1").get(row.id,input.case_type))
        if ((isNew || current.case_type !== input.case_type)&&!applied) {
          const insert = db.prepare("INSERT INTO case_stage_events(id,case_id,name,status,due_date,completed_at,created_at,position,template_key) VALUES(?,?,?,'open',NULL,NULL,?,?,?) ON CONFLICT(case_id,template_key) WHERE template_key<>'' DO NOTHING")
          const createdAt = Date.now()
          const start=Number(db.prepare('SELECT COALESCE(MAX(position),0) n FROM case_stage_events WHERE case_id=?').get(row.id).n)
          COMMON_NODES.forEach((name, index) => insert.run(`stage_${row.id}_${String(index).padStart(2, '0')}_${randomUUID()}`, row.id, `${isNew ? '' : PROCEDURES[input.case_type] + '：'}${PROCEDURE_NODES[input.case_type][index] || name}`, createdAt,start+index+1,input.case_type+':'+index))
        }
        const party = db.prepare(`INSERT INTO case_parties(id,case_id,name,role,client_name,created_at) VALUES(?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET name=excluded.name,client_name=excluded.client_name`)
        party.run(`party_primary_${row.id}`, row.id, input.party.trim(), 'CLIENT', input.party.trim(), Date.now())
        if (input.opponent?.trim()) party.run(`party_opponent_${row.id}`, row.id, input.opponent.trim(), 'OPPOSING_PARTY', null, Date.now())
        else db.prepare('DELETE FROM case_parties WHERE id=? AND case_id=?').run(`party_opponent_${row.id}`, row.id)
        const decisionState = input.conflictReviewed === true
          ? (input.conflictBypass === true ? 'bypass' : 'cleared')
          : 'pending'
        cases.appendAudit(isNew ? 'case.workbench.create' : 'case.workbench.update', row.id, {
          procedure: input.case_type, conflictCheck: check?.id ?? null, professionalReview: input.conflictReviewed === true,
          reviewReason: input.conflictReason || '',
          decisionState,
          bypassReason: input.conflictReviewed === true ? (input.conflictReason || '') : '',
          ...(input.conflictReviewed === true ? { reviewSource: 'detailed-record', conflictCheckId: check?.id ?? null } : {}),
          deadlineRulesApplied: false,
          caseStatus:input.case_status,openedOn:input.opened_on||'',closedOn:input.closed_on||'',
          ...(current?{previousCaseStatus:current.case_status,previousClosedOn:current.closed_on}:{}),
          ...(current && (current.party !== input.party.trim() || current.opponent !== (input.opponent || ''))
            ? { previousParties: { party: current.party, opponent: current.opponent } } : {}),
        })
        return detail(row.id)
      }
      if (!isNew) return cases.mutateCase(input.id, input.expectedRevision, write)
      if (db.isTransaction) return write()
      db.exec('BEGIN IMMEDIATE')
      try { const result = write(); db.exec('COMMIT'); return result } catch (error) { db.exec('ROLLBACK'); throw error }
    },
    // P08-W06（A0536）：缺失日程复查检测——per-case 完整性只读读面。母本=court-dir
    // ArchiveFileService.getAllWithMissingCalendarEntries 反连接语义（archived=0 且
    // id not in (…done=0)，4223 类型参数重载=按类型反连接），接现 schedule-links
    // /coverage 聚合读面；参数为人工声明的有效案 ID 数组，经现 cases.get 逐个校验
    // 存在。基础缺口=在办案无任何下一次开放日程/复查；声明要求缺口按
    // required_event_kinds 另列；非在办与明确不适用不报缺失；schedule 读面不可达
    // 该案返回 unavailable 不判缺失。不从 23 节点名字自动算期限。
    calendarCoverage: async (caseIds, requestHeaders, signal) => {
      if (!Array.isArray(caseIds) || caseIds.length === 0) throw invalid('请提供案件 ID 数组（逗号分隔或数组）')
      const rows = caseIds.map((id) => {
        const row = cases.get(String(id ?? '').trim())
        if (!row) throw new NamedApiError('not_found', `案件不存在：${id}`, 404)
        return row
      })
      let coverageById = null, coverageError = ''
      try {
        const result = await businessRequest('/v1/dsh/plugin-api/api/juscite-schedule-links/coverage?caseIds=' + encodeURIComponent(rows.map((row) => row.id).join(',')), undefined, requestHeaders, signal)
        const list = Array.isArray(result?.coverage) ? result.coverage : null
        if (!list) throw new NamedApiError('dependency_invalid', 'schedule 读面未返回每案聚合', 502)
        coverageById = new Map(list.map((entry) => [entry?.caseId, entry]))
      } catch (error) { coverageError = error.message }
      return {
        coverage: rows.map((row) => {
          const declared = String(row.required_event_kinds || '').split(',').map((value) => value.trim()).filter((kind) => ['review', 'hearing', 'deadline'].includes(kind))
          const waiver = String(row.review_waiver_reason || '').trim() !== ''
          const entry = coverageById?.get(row.id)
          if (!entry) return { caseId: row.id, hasAnyOpen: false, missing: [], unavailable: true, reason: coverageError || 'schedule 读面不可达，未判缺失' }
          const counts = { review: Number(entry.event_open ?? 0), hearing: Number(entry.hearing_open ?? 0), deadline: Number(entry.deadline_open ?? 0) }
          const missing = []
          if (row.case_status === 'active') {
            if (counts.review === 0 && !waiver) missing.push({ kind: 'review', declared: false })
            for (const kind of declared) if (counts[kind] === 0) missing.push({ kind, declared: true })
          }
          return { caseId: row.id, hasAnyOpen: counts.review + counts.hearing + counts.deadline > 0, missing, unavailable: false,
            open: counts, declaredKinds: declared, ...(waiver ? { reviewWaiverReason: row.review_waiver_reason } : {}), ids: Array.isArray(entry.ids) ? entry.ids : [] }
        }),
        ...(coverageError ? { partial: { coverage: 'schedule 读面不可达，未判缺失：' + coverageError } } : {}),
        scope: '基础缺口=在办案无任何下一次开放日程/复查；声明要求缺口按 required_event_kinds 另列；非在办与明确不适用不报缺失；读面不可达返回 unavailable 不判缺失。结果为待核安排而非违法缺期。',
      }
    },
  }
}

export function mountCaseWorkbench(ctx, { cases, clients, caseFiles, evidenceStore }) {
  const service = createCaseWorkbench(cases, clients, { evidenceStore })
  const requests=new Set(),controllers=new Set();let closing=false
  const headers=()=>({...ctx.connection.requestHeaders?.()??{}})
  const nodeOf=input=>{if(typeof input?.caseId!=='string'||typeof input.nodeId!=='string')throw invalid('请指定案件与真实节点');const owner=service.detail(input.caseId),node=owner.nodes.find(node=>node.id===input.nodeId&&node.caseId===input.caseId);if(!node)throw new NamedApiError('not_found','节点不存在或不属于本案',404);return{owner,node}}
  const ownerRows=async(kind,caseId,requestHeaders,signal)=>{
    const paths={tasks:'/v1/dsh/plugin-api/api/juscite-butler/tasks/board',deadlines:'/v1/dsh/plugin-api/api/juscite-schedule-links/deadlines',hearings:'/v1/dsh/plugin-api/api/juscite-schedule-links/hearings'},rows=[],ids=new Set()
    for(let page=1;;page++){
      const result=await businessRequest(paths[kind]+'?'+new URLSearchParams({caseId,status:'all',page:String(page),pageSize:'100'}),undefined,requestHeaders,signal),values=result[kind]
      if(!Array.isArray(values)||!Number.isSafeInteger(result.total)||result.total<0||result.page!==page)throw new NamedApiError('dependency_invalid','关联拥有者未返回有效分页',502)
      for(const row of values){if(typeof row?.id!=='string'||row.caseId!==caseId||ids.has(row.id))throw new NamedApiError('dependency_invalid','关联拥有者返回重复或异案来源，未接纳为本案数据',502);ids.add(row.id);rows.push(row)}
      if(rows.length>result.total)throw new NamedApiError('dependency_invalid','读取期间关联来源数量变更，请刷新复核',502)
      if(rows.length===result.total)return rows
      if(!values.length)throw new NamedApiError('dependency_invalid','关联拥有者分页不完整，未把缺页当空态',502)
    }
  }
  const syncFee=async(id,requestHeaders,signal)=>{
    const row=service.detail(id).case
    if(!['closed','archived'].includes(row.case_status)||!row.closed_on)throw invalid('案件须先持久保存实际结案状态及结案日期，不提前入账')
    let record,created=false,deleted=false,error=''
    if(row.agency_fee_cents==='')error='约定代理费尚未确认，未以标的额代替；请先在案件主档确认代理费，无偿须明确填0。'
    else try{
      const result=await businessRequest('/v1/dsh/plugin-api/api/juscite-calc/fees/source-close',{source_type:'case',source_id:row.id,name:'案件代理费：'+row.title,amount_cents:row.agency_fee_cents,closed_on:row.closed_on,case_id:row.id,notes:'案件真实结案来源；默认应收，实际到账在唯一费用台账登记。'},requestHeaders,signal)
      if(typeof result.record?.id!=='string'||!result.record.id)throw new NamedApiError('dependency_invalid','费用拥有者未返回真实记录',502)
      record=result.record;created=!!result.created;deleted=!!result.deleted
    }catch(failure){error='案件已保存结案，代理费尚待入账：'+failure.message+'；可重试，不重复登记来源费用。'}
    const sync=error?'pending':deleted?'deleted':'ready'
    cases.db.prepare('UPDATE cases SET closure_fee_id=COALESCE(NULLIF(?,\'\'),closure_fee_id),closure_fee_sync=?,closure_fee_error=? WHERE id=?').run(record?.id||'',sync,error,row.id)
    if(row.closureFee.id!==(record?.id||row.closureFee.id)||row.closureFee.sync!==sync||row.closureFee.error!==error)cases.appendAudit('case.closure-fee.link',row.id,{feeId:record?.id||row.closureFee.id,sync,created,deleted})
    return{...service.detail(row.id),fee:deleted?null:record||null,fee_created:created,fee_deleted:deleted,...(error||deleted||record&&BigInt(record.amount_cents)!==BigInt(row.agency_fee_cents)?{partial:{fee:error||(deleted?'来源费用已由用户删除，重试不复活；请在费用台账复核。':'实际台账金额与当前约定不同，本次保留原费用，变更请在唯一台账复核。')}}:{})}
  }
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/workbench${path}`, methods, requestBody: 'buffered',
    fetch(request) {
      const controller=new AbortController();controllers.add(controller)
      const action=(async()=>{try{if(closing)throw new NamedApiError('case_closing','案件服务正在退出',503);if(request.signal.aborted)throw invalid('操作已取消，未继续写入');return json(await cases.access.route('/workbench'+path,request,()=>handler(request,AbortSignal.any([request.signal,controller.signal]))))}catch(error){return json({code:error.code||'internal_error',message:error.message,...(error.extra||{})},error instanceof SyntaxError?400:error.status||500)}})()
      requests.add(action);action.finally(()=>{requests.delete(action);controllers.delete(controller)});return action
    },
  }))
  // P12-W12（A0349）：对手研究与企业消歧只读前置面（不拦截保存，供 UI 引导补录）
  route('/research-gate', ['GET', 'HEAD'], (request) => {
    const id = new URL(request.url).searchParams.get('id') || ''
    const row = service.detail(id).case
    const missing = []
    if (!String(row.opposing_counsel_name || '').trim()) missing.push('对方代理律师姓名')
    if (!String(row.opposing_counsel_firm || '').trim()) missing.push('对方律所')
    if (String(row.opposing_company_name || '').trim() && !String(row.opposing_company_uscc || '').trim()) {
      missing.push('统一社会信用代码')
    }
    return {
      ok: missing.length === 0,
      caseId: row.id,
      missing,
      opponentResearchReady: Boolean(String(row.opposing_counsel_name || '').trim() && String(row.opposing_counsel_firm || '').trim()),
      companyDisambiguationReady: !String(row.opposing_company_name || '').trim() || Boolean(String(row.opposing_company_uscc || '').trim()),
    }
  })
  // P12-W12（A0437）：11 档工作流状态自动推断读面（人工锁定优先；appeal_window 不含剩余天数）
  route('/workflow-suggest', ['GET', 'HEAD'], (request) => {
    const q = new URL(request.url).searchParams
    const id = q.get('id') || ''
    const asOf = q.get('asOf') || undefined
    const row = cases.get(id)
    if (!row) throw new NamedApiError('not_found', '案件不存在', 404)
    let docs = []
    if (evidenceStore && typeof evidenceStore.listByCase === 'function') {
      try {
        docs = evidenceStore.listByCase(id).map((d) => ({
          id: d.id,
          name: d.name || d.fileName || '',
          category: d.category || '',
          revision: d.revision ?? d.sha256 ?? null,
          deleted_at: d.deletedAt ?? d.deleted_at ?? null,
        }))
      } catch { docs = [] }
    }
    const stages = cases.listStages(id) || []
    const keyDates = []
    for (const s of stages) {
      if (!s || !s.dueDate) continue
      const name = String(s.name || '')
      if (name.includes('开庭')) keyDates.push({ event_type: '开庭', date: s.dueDate, documentId: s.id })
      else if (name.includes('判决')) keyDates.push({ event_type: '判决', date: s.dueDate, documentId: s.id })
      else if (name.includes('执行')) keyDates.push({ event_type: '执行立案', date: s.dueDate, documentId: s.id })
    }
    const resolved = resolveCaseStatus(row, docs, keyDates, asOf ? { today: asOf } : {})
    cases.db.prepare('UPDATE cases SET workflow_inferred_json = ? WHERE id = ?').run(JSON.stringify(resolved.inferred), id)
    return { ok: true, caseId: id, ...resolved }
  })
  route('/meta', ['GET', 'HEAD'], () => ({ procedures: PROCEDURES, nodesAreWorkChecklist: true, automaticLegalDeadlines: false }))
  // P12-W11（A0401）：新建案件默认法院下拉只列 deactivated=0 的名录记录。
  route('/courts-select', ['GET', 'HEAD'], () => {
    const hasCourts = cases.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='courts'").get()
    if (!hasCourts) return { courts: [] }
    const rows = cases.db.prepare('SELECT id, name, level, court_kind FROM courts WHERE deactivated = 0 ORDER BY name ASC, id ASC').all()
    return { courts: rows.map((r) => ({ id: r.id, name: r.name, level: r.level, kind: r.court_kind })) }
  })
  route('/cases', ['GET', 'HEAD'], (request) => {
    const q = new URL(request.url).searchParams
    const lifecycleRaw = q.get('lifecycle') || ''
    if (lifecycleRaw && !['active', 'archived', 'trash'].includes(lifecycleRaw)) throw invalid('lifecycle 仅支持 active/archived/trash')
    const workspaceId = q.get('workspaceId') || ''
    const applied={...caseFilters(q),...(lifecycleRaw?{lifecycle:lifecycleRaw}:{}),...(workspaceId?{workspaceId}:{}),...(q.has('day')?{day:requireCalendarDate(q.get('day'),'日报日期')}:{}),sort:q.get('sort')==='created'?'created':'updated',order:q.get('order')==='asc'?'asc':'desc',
      dueWindow:['overdue','today','next7','none','all'].includes(q.get('dueWindow'))?q.get('dueWindow'):'',
      month:/^\d{4}-(0[1-9]|1[0-2])$/.test(q.get('month'))?q.get('month'):'',
      monthField:['opened','closed'].includes(q.get('monthField'))?q.get('monthField'):'',asOf:requireCalendarDate(q.get('asOf')||today(),'汇总日期')}
    // P13-W21（K0475）：快捷搜索显式分页（带 limit 才裁切并回真实 total；无 limit 保持既有契约不裁切）。
    const limitRaw = q.get('limit')
    if (limitRaw !== null) {
      const limitNumber = Number(limitRaw)
      if (!Number.isFinite(limitNumber) || limitNumber < 1) throw invalid('分页参数 limit 须为正整数')
      const limit = Math.min(Math.floor(limitNumber), 200)
      const offsetNumber = Number(q.get('offset') ?? '0')
      const offset = Number.isFinite(offsetNumber) && Number.isInteger(offsetNumber) && offsetNumber >= 0 ? offsetNumber : 0
      const all = service.list({ ...applied, query: applied.q })
      return { cases: all.slice(offset, offset + limit), total: all.length, offset, limit }
    }
    const pageRaw = q.get('page'), pageSizeRaw = q.get('pageSize')
    let page, pageSize
    if (pageRaw !== null || pageSizeRaw !== null) {
      page = Number(pageRaw ?? '1'); pageSize = Number(pageSizeRaw ?? '20')
      if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 500) {
        throw invalid('分页参数 page/pageSize 必须为正整数（pageSize 1..500）')
      }
    }
    const result = service.list({ ...applied, query: applied.q, ...(page !== undefined ? { page, pageSize } : {}) })
    if (Array.isArray(result)) return { cases: result, count: result.length, applied }
    return { cases: result.cases, count: result.cases.length, total: result.total, page: result.page, pageSize: result.pageSize, applied }
  })
  route('/case', ['GET', 'HEAD'], (request) => {
    const q = new URL(request.url).searchParams
    const id = q.get('id')
    if (q.get('workspaceId') && !caseBelongsToWorkspace(cases.db, id, q.get('workspaceId'))) throw new NamedApiError('not_found', '案件不在指定工作区', 404)
    return service.detail(id)
  })
  route('/relocate', ['POST'], async request => service.relocateWorkspace(await request.json() ?? {}))
  const openItems=(kind,rows)=>rows.filter(row=>kind==='hearings'?['planned','confirmed'].includes(row.status):!['done','cancelled','completed'].includes(row.status))
  route('/attention',['GET','HEAD'],async(request,signal)=>{
    const q=new URL(request.url).searchParams,caseId=q.get('caseId'),asOf=requireCalendarDate(q.get('asOf')||today(),'汇总日期'),windowEnd=endOfWindow(asOf)
    const caseTitle=caseId?service.detail(caseId).case.title:''
    const rows=[],partial={},counts={overdue:0,today:0,next7:0},requestHeaders=headers()
    let missingDueDate=0
    try{
      for(const n of cases.db.prepare(activeNodes+" AND n.status='open'"+(caseId?' AND n.case_id=?':'')).all(...(caseId?[caseId]:[]))){
        if(cases.access&&!cases.access.visible(n.case_id))continue
        const key=windowOf(n.due_date,asOf,windowEnd)
        if(!key){missingDueDate++;continue}
        if(key==='later')continue
        counts[key]++
        rows.push({id:n.id,kind:'node',title:n.name,due:n.due_date,caseId:n.case_id,caseTitle:n.case_title,sourceKey:'node:'+(n.template_key||'')})
      }
    }catch(error){partial.node=error.message}
    if(caseId)for(const kind of ['deadline','hearing']){
      try{
        const domain=kind+'s',items=openItems(domain,await ownerRows(domain,caseId,requestHeaders,signal))
        for(const row of items){
          const due=kind==='deadline'?row.dueDate:row.date||row.start?.slice(0,10)
          if(validDate(due)&&due<=windowEnd)rows.push({kind,id:row.id,title:row.title,due,caseId,caseTitle,sourceKey:kind+':'+row.id})
        }
      }catch(error){signal.throwIfAborted();partial[kind]=error.message}
    }
    rows.sort((a,b)=>a.due.localeCompare(b.due)||a.id.localeCompare(b.id))
    const page=Math.max(1,parseInt(q.get('page'),10)||1)
    return {rows:rows.slice((page-1)*12,page*12),total:rows.length,remaining:Math.max(0,rows.length-page*12),counts:partial.node?null:counts,missingDueDate,asOf,windowEnd,partial,caseId}
  })
  route('/closure-preflight',['GET','HEAD'],async(request,signal)=>{
    const caseId=new URL(request.url).searchParams.get('id'),row=service.detail(caseId).case,checks={},requestHeaders=headers(),asOf=today()
    for(const kind of ['tasks','deadlines','hearings','fees','mail']){
      signal.throwIfAborted()
      try{
        let items
        if(kind==='fees'){
          const {records}=await businessRequest('/v1/dsh/plugin-api/api/juscite-calc/fees?case_id='+encodeURIComponent(caseId),undefined,requestHeaders,signal)
          if(!Array.isArray(records)||records.some(r=>!r.id||r.case_id!==caseId))throw invalid('费用来源无效或异案')
          items=records.filter(r=>r.status==='pending').map(r=>({id:r.id,title:r.name,status:r.status}))
        }else if(kind==='mail'){
          items=cases.db.prepare('SELECT m.id FROM case_mail_messages m JOIN case_mail_threads t ON t.id=m.thread_id WHERE t.case_id=? AND m.business_read=0 ORDER BY m.id').all(caseId)
        }else{
          items=openItems(kind,await ownerRows(kind,caseId,requestHeaders,signal)).map(r=>{
            const due=r.due||r.dueDate||r.date||r.start?.slice(0,10)
            return {id:r.id,title:r.title,status:r.status,due,overdue:validDate(due)&&due<asOf}
          }).sort((a,b)=>Number(b.overdue)-Number(a.overdue))
        }
        checks[kind]={available:true,total:items.length,items:items.slice(0,20)}
      }catch(error){signal.throwIfAborted();checks[kind]={available:false,reason:kind==='fees'?'费用台账不可读，可人工填「未核」继续':error.message}}
    }
    return {caseId,checks,agencyFeeUnconfirmed:row.agency_fee_cents==='',scope:'预检只读。保存结案不会自动完成待办、日程或标记邮件已读，法律期限独立保留。'}
  })
  route('/links',['GET','HEAD'],async(request,signal)=>{
    const requestHeaders=headers(),caseId=new URL(request.url).searchParams.get('caseId');service.detail(caseId)
    const available={},partial={},value={};await Promise.all(['tasks','deadlines','hearings'].map(async kind=>{try{value[kind]=await ownerRows(kind,caseId,requestHeaders,signal);available[kind]=true}catch(error){value[kind]=null;available[kind]=false;partial[kind]=error.message}}))
    return{caseId,...value,available,...(Object.keys(partial).length?{partial}:{}),scope:'待办只在Butler，期限和庭期只在schedule；期限按真实nodeId关联，庭期仅按caseId，不猜节点或法律日期。'}
  })
  // P13-W51（U0205）：发前引用新鲜度检查点。一次回环读本案证据面后按 id 比对提交快照
  // 的 revision（证据表在证据库，不逐项回环）；本路由不发送，只供引用消费方发送前调用。
  route('/freshness',['GET','HEAD'],async(request,signal)=>{
    const q=new URL(request.url).searchParams,caseId=q.get('caseId')??''
    service.detail(caseId)
    let refs
    try{refs=JSON.parse(q.get('refs')??'')}catch{throw invalid('refs 须为 JSON 数组字符串')}
    if(!Array.isArray(refs)||refs.length>50)throw invalid('refs 须为 JSON 数组且不超过 50 项')
    for(const ref of refs){
      if(!ref||typeof ref!=='object'||typeof ref.evidenceId!=='string'||!ref.evidenceId.trim())throw invalid('refs 每项须含非空字符串 evidenceId')
      if(!Number.isSafeInteger(ref.revision)||ref.revision<1)throw invalid('refs 每项须含正整数 revision')
    }
    const requestHeaders=headers()
    const listed=await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/evidence?caseId='+encodeURIComponent(caseId),undefined,requestHeaders,signal)
    const rows=Array.isArray(listed?.evidence)?listed.evidence:[]
    const byId=new Map(rows.map(row=>[row.id,row]))
    const results=refs.map(ref=>{
      const row=byId.get(ref.evidenceId)
      return{evidenceId:ref.evidenceId,fresh:!!row&&Number(row.revision??1)===ref.revision,approved:!!row&&typeof row.approvedBy==='string'&&row.approvedBy!==''}
    })
    return{caseId,results,caseRevision:cases.get(caseId).revision,scope:'发前检查点；发送按钮由引用消费方调用'}
  })
  route('/node',['POST'],async request=>{
    const input=await request.json();nodeOf(input)
    if(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1)throw invalid('调整节点须携带案件expectedRevision')
    if(input.name!==undefined&&(typeof input.name!=='string'||!input.name.trim()))throw invalid('节点名称不能为空')
    if(input.dueDate!==undefined&&input.dueDate!==null)requireCalendarDate(input.dueDate,'工作清单日期')
    if(input.move!==undefined&&!['up','down'].includes(input.move))throw invalid('节点移动方向无效')
    return cases.mutateCase(input.caseId,input.expectedRevision,()=>{
      const before=cases.getStage(input.nodeId),name=input.name===undefined?before.name:input.name.trim(),due=input.dueDate===undefined?before.dueDate:input.dueDate,ordered=cases.listStages(input.caseId),index=ordered.findIndex(row=>row.id===before.id),next=index+(input.move==='up'?-1:1),move=!!input.move&&next>=0&&next<ordered.length
      if(name!==before.name||due!==before.dueDate||move){cases.db.prepare('UPDATE case_stage_events SET name=?,due_date=? WHERE id=? AND case_id=?').run(name,due,before.id,input.caseId);if(move){[ordered[index],ordered[next]]=[ordered[next],ordered[index]];ordered.forEach((row,position)=>cases.db.prepare('UPDATE case_stage_events SET position=? WHERE id=?').run(position+1,row.id))}cases.db.prepare('UPDATE cases SET revision=revision+1,updated_at=? WHERE id=?').run(Date.now(),input.caseId);cases.appendAudit('case.node.adjust',before.id,{caseId:input.caseId,before,name,dueDate:due,move:move?input.move:null,legalDeadlineChanged:false})}
      return service.detail(input.caseId)
    })
  })
  route('/node-task',['POST'],async(request,signal)=>{
    const requestHeaders=headers(),input=await request.json(),{node}=nodeOf(input),tasks=await ownerRows('tasks',input.caseId,requestHeaders,signal),existing=tasks.find(task=>task.origin?.kind==='case-node'&&task.origin.id===node.id&&task.origin.action==='execute')
    if(node.status==='done'&&!existing)throw invalid('已完成节点不自动新建待办；需要办理时先恢复真实节点')
    if(input.priority!==undefined&&!['low','normal','high'].includes(input.priority))throw invalid('待办优先级无效')
    const result=await businessRequest('/v1/dsh/plugin-api/api/juscite-butler/tasks/derive',{origin:{kind:'case-node',id:node.id,action:'execute'},caseId:input.caseId,title:node.name,...(node.dueDate?{due:node.dueDate}:{}),priority:input.priority||'normal'},requestHeaders,signal)
    if(typeof result.task?.id!=='string'||result.task.caseId!==input.caseId)throw new NamedApiError('dependency_invalid','待办拥有者未返回同案真实事项',502)
    let task=result.task,taskSync,partial
    try{const current=cases.getStage(node.id),synced=await businessRequest('/v1/dsh/plugin-api/api/juscite-butler/tasks/derive-state',{origin:{kind:'case-node',id:node.id,action:'execute'},caseId:input.caseId,status:current.status==='done'?'done':'queued'},requestHeaders,signal);if(synced.task?.id!==result.task.id||typeof synced.applied!=='boolean')throw new NamedApiError('dependency_invalid','待办状态拥有者回执无效，未确认同步',502);task=synced.task;taskSync={status:'ready',applied:synced.applied,reason:synced.reason}}
    catch(error){taskSync={status:'pending'};partial={task:'真实待办已关联，最新节点状态尚待同步：'+error.message+'；可在节点同步，不重复创建。'}}
    return{...service.detail(input.caseId),task,created:result.created,taskSync,...(partial?{partial}:{})}
  })
  route('/node-state',['POST'],async(request,signal)=>{
    const requestHeaders=headers(),input=await request.json(),{owner,node}=nodeOf(input)
    if(!['open','done'].includes(input.status))throw invalid('节点状态只能为open或done')
    if(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1||input.expectedRevision>owner.case.revision)throw invalid('节点状态须携带有效案件expectedRevision')
    if(node.status!==input.status)cases.mutateCase(input.caseId,input.expectedRevision,()=>{cases.db.prepare('UPDATE case_stage_events SET status=?,completed_at=? WHERE id=? AND case_id=?').run(input.status,input.status==='done'?Date.now():null,node.id,input.caseId);cases.db.prepare('UPDATE cases SET revision=revision+1,updated_at=? WHERE id=?').run(Date.now(),input.caseId);cases.appendAudit('case.node.state',node.id,{caseId:input.caseId,before:node.status,after:input.status,legalDeadlineChanged:false})})
    try{
      const tasks=await ownerRows('tasks',input.caseId,requestHeaders,signal),task=tasks.find(task=>task.origin?.kind==='case-node'&&task.origin.id===node.id&&task.origin.action==='execute')
      if(!task)return{...service.detail(input.caseId),task:null,taskSync:{status:'not_derived'}}
      const result=await businessRequest('/v1/dsh/plugin-api/api/juscite-butler/tasks/derive-state',{origin:{kind:'case-node',id:node.id,action:'execute'},caseId:input.caseId,status:input.status==='done'?'done':'queued'},requestHeaders,signal)
      if(result.task?.id!==task.id||typeof result.applied!=='boolean')throw new NamedApiError('dependency_invalid','待办状态拥有者回执无效，未确认同步',502)
      return{...service.detail(input.caseId),task:result.task,taskSync:{status:'ready',applied:result.applied,reason:result.reason}}
    }catch(error){return{...service.detail(input.caseId),taskSync:{status:'pending'},partial:{task:'节点状态已保存，待办关联或状态尚待同步：'+error.message+'；可重试同一状态，不重写节点事实。'}}}
  })
  route('/save', ['POST'], async(request,signal)=>{
    const requestHeaders=headers(),input=await request.json()
    const previous=!input?.id?null:cases.get(input.id)
    const result=service.save(input)
    if(input?.id&&previous&&previous.case_status!=='closed'&&input.case_status==='closed'&&typeof caseFiles?.buildCloseCaseArchive==='function'){
      try{result.closeArchive=caseFiles.buildCloseCaseArchive(result.case.id)}
      catch(error){result.closeArchiveError=error?.message??String(error)}
    }
    if(['closed','archived'].includes(result.case.case_status)&&result.case.closed_on){
      const synced=await syncFee(result.case.id,requestHeaders,signal)
      if(result.closeArchive!==undefined)synced.closeArchive=result.closeArchive
      if(result.closeArchiveError!==undefined)synced.closeArchiveError=result.closeArchiveError
      return synced
    }
    return result
  })
  // P12-W50（A0101）：matter-context 只读事实源（带版本号与最后利冲复核态），供审查/起草方冻结快照。
  route('/matter-context', ['GET', 'HEAD'], (request) => {
    const caseId = new URL(request.url).searchParams.get('caseId') || ''
    if (!caseId.trim()) throw invalid('请指定 caseId')
    const row = cases.get(caseId.trim())
    if (!row) throw new NamedApiError('not_found', '案件不存在', 404)
    let context = {}
    try { context = JSON.parse(row.context_json || '{}') } catch {}
    const lastAudit = cases.db.prepare(`SELECT payload_json, created_at FROM audit_events WHERE subject = ? AND kind IN ('case.workbench.create','case.workbench.update') ORDER BY created_at DESC LIMIT 1`).get(row.id)
    let lastReview = null
    if (lastAudit) {
      try {
        const p = JSON.parse(lastAudit.payload_json || '{}')
        lastReview = {
          decisionState: p.decisionState || (p.professionalReview ? 'cleared' : 'pending'),
          bypassReason: p.bypassReason || p.reviewReason || '',
          reviewedAt: lastAudit.created_at,
        }
      } catch {}
    }
    return {
      caseId: row.id,
      context,
      contextRevision: Number(row.context_revision ?? 0),
      caseRevision: Number(row.revision ?? 1),
      conflict: { lastReview },
    }
  })
  // P12-W07 A0501：lifecycle 三态路由（归档/移入回收站/恢复/永久清理），均经 mutateCase(expectedRevision)；
  // 永久清理需人工 confirm:true，阻止项由 purgeCase 逐项列出（purge_blocked 409）。
  const lifecycleRoute = (path, method) => route(path, ['POST'], async (request) => {
    const input = await request.json() ?? {}
    if (typeof input.id !== 'string' || !input.id.trim()) throw invalid('请指定案件 id')
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) throw invalid('请携带案件 expectedRevision 正整数')
    const updated = cases[method](input.id, input.expectedRevision, method === 'trashCase' ? { retentionDays: input.retentionDays } : undefined)
    if (!updated) throw new NamedApiError('not_found', '案件不存在', 404)
    return service.detail(input.id)
  })
  lifecycleRoute('/archive', 'archiveCase')
  lifecycleRoute('/trash', 'trashCase')
  lifecycleRoute('/restore', 'restoreCase')
  route('/purge', ['POST'], async (request) => {
    const input = await request.json() ?? {}
    if (typeof input.id !== 'string' || !input.id.trim()) throw invalid('请指定案件 id')
    return cases.purgeCase(input.id, { confirm: input.confirm === true })
  })
  // P08-W06（A0536）：日程覆盖读面路由——query caseIds 逗号分隔；schedule 读面不可达
  // 时该案返回 coverage unavailable，不把全案判缺失。
  route('/calendar-coverage', ['GET', 'HEAD'], (request, signal) => {
    const raw = new URL(request.url).searchParams.get('caseIds') || ''
    return service.calendarCoverage(raw.split(',').map((value) => value.trim()).filter(Boolean), headers(), signal)
  })
  // P07-W01 U0144 阅卷定位：本案笔记动作接受可选 sourceRef（{materialId,page,revision}），
  // 写入笔记元数据供回跳原材料；路由形状新增，不改既有路由。
  route('/note-source',['POST'],async request=>{
    const input=await request.json()
    if(typeof input?.caseId!=='string'||typeof input?.noteId!=='string')throw invalid('请指定案件与笔记')
    service.detail(input.caseId)
    const row=cases.db.prepare('SELECT * FROM notes WHERE id=?').get(input.noteId)
    if(!row)throw new NamedApiError('not_found','笔记不存在',404)
    if(row.case_id!==input.caseId)throw invalid('笔记不属于当前案件')
    if(!input.sourceRef||typeof input.sourceRef!=='object'||typeof input.sourceRef.materialId!=='string')throw invalid('原材料定位须为 {materialId, page, revision}')
    cases.db.prepare('UPDATE notes SET source_json=?, base_revision=? WHERE id=?').run(
      JSON.stringify(input.sourceRef),
      Number.isSafeInteger(input.sourceRef.revision)?input.sourceRef.revision:row.base_revision,
      row.id)
    return {...service.detail(input.caseId), noteSource:{noteId:row.id, sourceRef:JSON.parse(cases.db.prepare('SELECT source_json FROM notes WHERE id=?').get(row.id).source_json)}}
  })
  route('/closure-fee',['GET','HEAD','POST'],async(request,signal)=>{
    const requestHeaders=headers()
    if(request.method==='POST'){const input=await request.json();if(typeof input?.id!=='string'||!input.id)throw invalid('请指定真实案件');return syncFee(input.id,requestHeaders,signal)}
    const result=service.detail(new URL(request.url).searchParams.get('id')),row=result.case
    try{const records=(await businessRequest('/v1/dsh/plugin-api/api/juscite-calc/fees',undefined,requestHeaders,signal)).records,fee=records.find(value=>value.source_key===`case:${row.id}:closed`);return{fee:fee||null,fee_deleted:row.closureFee.sync==='deleted',...(fee&&row.agency_fee_cents!==''&&BigInt(fee.amount_cents)!==BigInt(row.agency_fee_cents)?{partial:{fee:'实际台账金额与当前约定不同，本次保留原费用，变更请在唯一台账复核。'}}:!fee&&['closed','archived'].includes(row.case_status)?{partial:{fee:row.closureFee.sync==='deleted'?'来源费用已删除，重复结案不会恢复。':row.closureFee.error||'结案来源费用尚未补记或已移出台账，请复核或重试。'}}:{})}}
    catch(error){return{fee:null,partial:{fee:'案件可读取，实际费用读面暂不可用：'+error.message}}}
  })
  // ── P10-W54（A0190）：显式「当庭呈示」面——只公开选定材料的独占公开副本，
  //    非自动公开整目录；公开副本列表与撤回数据由本服务返回。路由闸在 handler
  //    内经 cases.access.must 落地（团队模式按案校验，本地模式恒过）；呈现入参
  //    caseId+materialId+party，材料归属走 access.ownerCaseOf 共享真源。 ──
  const presentations = createCaseFiles({ cases })
  route('/evidence/present', ['POST'], async (request) => presentations.presentCaseEvidence(await request.json() ?? {}))
  route('/evidence/presented', ['GET', 'HEAD'], async (request) => {
    const q = new URL(request.url).searchParams
    const caseId = q.get('caseId') ?? ''
    if (!caseId.trim()) throw invalid('请指定案件')
    if (cases.access?.team) await cases.access.must(caseId, 'view')
    return presentations.list(caseId, { includeRettracted: q.get('includeRettracted') !== '0' })
  })
  route('/evidence/retract', ['POST'], async (request) => {
    const input = await request.json() ?? {}
    if (typeof input?.id !== 'string' || !input.id) throw invalid('请指定呈示记录 ID')
    return presentations.retract(input.id, { caseId: typeof input.caseId === 'string' ? input.caseId : undefined, actor: input.actor })
  })
  ctx.effect(()=>async()=>{closing=true;for(const controller of controllers)controller.abort();await Promise.all([...requests])})
  return service
}

/** Same live registry, no dashboard snapshot or replacement legal-deadline source. */
/* ── P12-W12 (A0491): 律师洞察纯快照（转写自 CaseWorkspace lawyer_insights.rs，PolyForm-NC-1.0.0）── */
function buildInsights(rows, asOf) {
  const total = rows.length
  const sampleIds = rows.map((r) => r.id)
  const byStatus = Object.fromEntries(['draft', 'active', 'closed', 'archived'].map((st) => [st, rows.filter((r) => r.case_status === st).length]))
  const roundRatio = (v) => (total === 0 ? 0 : Math.round((v / total) * 1000) / 1000)
  const bucketize = (labelOf, threshold) => {
    const map = new Map()
    for (const r of rows) {
      const label = labelOf(r)
      const prev = map.get(label) || { count: 0, amountCents: 0n }
      prev.count += 1
      prev.amountCents += BigInt(Number.isSafeInteger(r.amount_cents) && r.amount_cents > 0 ? r.amount_cents : 0)
      map.set(label, prev)
    }
    return [...map.entries()]
      .map(([label, v]) => {
        const concentration = roundRatio(v.count)
        const isCandidate = threshold > 0 && label !== '未填写' && concentration >= threshold
        return {
          label,
          count: v.count,
          concentration,
          amountCents: v.amountCents.toString(),
          ...(isCandidate ? { candidate: '样本集中度候选' } : {}),
        }
      })
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'))
  }
  const causeBuckets = bucketize((r) => String(r.cause || '').trim() || '未填写', 0.30)
  const courtBuckets = bucketize((r) => String(r.court || '').trim() || '未填写', 0.30)
  const ourRoleBuckets = bucketize((r) => String(r.our_role || '').trim() || '未填写', 0.50)
  const stageBuckets = bucketize((r) => String(r.workflow_stage || r.case_status || '').trim() || '未填写', 0)
  const amountRows = rows.filter((r) => Number.isSafeInteger(r.amount_cents) && r.amount_cents > 0)
  let totalAmountCents = 0n
  for (const r of amountRows) totalAmountCents += BigInt(r.amount_cents)
  const avgAmountCents = amountRows.length > 0 ? (totalAmountCents / BigInt(amountRows.length)).toString() : null
  const missing = ['胜诉率', '收入', '回购']
  const note = '阈值仅为集中度候选标签，非擅长/胜率结论'
  const currencyNote = '未采集币种，不做跨币种合计'
  const mdLines = [
    '# 办案洞察报告',
    '',
    `> 时点：${asOf} · 样本数：${total} · ${note}`,
    '',
    '## 一、核心概览',
    `- 案件总数：${total}`,
    `- 明确枚举状态：草稿 ${byStatus.draft} / 在办 ${byStatus.active} / 已结 ${byStatus.closed} / 归档 ${byStatus.archived}`,
    `- 标的额合计（整分）：${totalAmountCents.toString()}（${currencyNote}）`,
    `- 平均标的额（整分）：${avgAmountCents ?? '暂无'}`,
    '',
    '## 二、案由分布（30% 候选阈值）',
    ...causeBuckets.map((b) => `- ${b.label}：${b.count} 件（${Math.round(b.concentration * 100)}%）${b.candidate ? ' [' + b.candidate + ']' : ''}`),
    '',
    '## 三、法院分布（30% 候选阈值）',
    ...courtBuckets.map((b) => `- ${b.label}：${b.count} 件（${Math.round(b.concentration * 100)}%）${b.candidate ? ' [' + b.candidate + ']' : ''}`),
    '',
    '## 四、我方立场分布（50% 候选阈值）',
    ...ourRoleBuckets.map((b) => `- ${b.label}：${b.count} 件（${Math.round(b.concentration * 100)}%）${b.candidate ? ' [' + b.candidate + ']' : ''}`),
    '',
    '## 五、未采集指标',
    ...missing.map((m) => `- ${m}（未采集，不推断）`),
    '',
    `样本 ID：${sampleIds.join(', ')}`,
  ]
  return {
    asOf,
    total,
    sampleIds,
    byStatus,
    buckets: {
      cause: causeBuckets,
      court: courtBuckets,
      ourRole: ourRoleBuckets,
      stage: stageBuckets,
    },
    amounts: {
      basis: 'amount_cents',
      count: amountRows.length,
      totalCents: totalAmountCents.toString(),
      avgCents: avgAmountCents,
      note: currencyNote,
    },
    missing,
    note,
    markdown: mdLines.join('\n'),
  }
}

export function mountCaseDashboard(ctx,{cases},leads) {
  const readDashboardRows = async (request, filters) => {
    const scope = cases.access.team ? await cases.access.asActor(request.signal, async actor => {
      if (filters.caseId) await cases.access.must(filters.caseId)
      return cases.access.visibleCaseIds(actor)
    }) : null
    const match = matchesCase({ ...filters, query: filters.q })
    const rows = cases.db.prepare("SELECT * FROM cases WHERE deleted_at=''").all()
      .filter(row => !scope || scope.has(row.id)).map(rowToCase).filter(match)
    return { rows, scope }
  }
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-cases/insights',
    methods: ['GET', 'HEAD'],
    async fetch(request) {
      try {
        const q = new URL(request.url).searchParams
        const asOf = requireCalendarDate(q.get('asOf') || new Date().toLocaleDateString('sv-SE'), '汇总日期')
        const filters = caseFilters(q)
        const { rows } = await readDashboardRows(request, filters)
        return Response.json({ ok: true, ...buildInsights(rows, asOf) }, { headers: { 'cache-control': 'no-store' } })
      } catch (error) {
        return json({ ok: false, code: error.code || 'internal_error', message: error.message }, error.status || 500)
      }
    },
  }), 'juscite-cases: /insights')
  ctx.effect(()=>ctx.connection.fetch.register({path:'/api/juscite-cases/dashboard-summary',methods:['GET','HEAD'],async fetch(request){
    try{
      const q=new URL(request.url).searchParams,asOf=requireCalendarDate(q.get('asOf')||new Date().toLocaleDateString('sv-SE'),'汇总日期'),monthIndex=Number(asOf.slice(0,4))*12+Number(asOf.slice(5,7))-1
      const monthOf=index=>`${String(Math.floor(index/12)).padStart(4,'0')}-${String(index%12+1).padStart(2,'0')}`
      const fromMonth=q.get('fromMonth')||monthOf(monthIndex-5)
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(fromMonth)||fromMonth>asOf.slice(0,7))throw invalid('起始月份须为不晚于汇总日期的YYYY-MM')
      if([...q.keys()].some(key=>q.getAll(key).length>1))throw invalid('请勿重复传入汇总条件')
      const filters=caseFilters(q),match=matchesCase({...filters,query:filters.q})
      const scope=cases.access.team?await cases.access.asActor(request.signal,async actor=>{
        if(filters.caseId)await cases.access.must(filters.caseId)
        return cases.access.visibleCaseIds(actor)
      }):null
      const rows=cases.db.prepare("SELECT * FROM cases WHERE deleted_at=''").all()
        .filter(row=>!scope||scope.has(row.id)).map(rowToCase).filter(match)
      const ids=new Set(rows.map(row=>row.id))
      const nodes=cases.db.prepare(activeNodes).all().filter(row=>ids.has(row.case_id))
      const filtered=!!scope||Object.keys(filters).length>0
      const byStatus=Object.fromEntries(['draft','active','closed','archived'].map(status=>[status,rows.filter(row=>row.case_status===status).length]))
      const group=field=>Object.entries(rows.reduce((all,row)=>{if(row[field])all[row[field]]=(all[row[field]]||0)+1;return all},Object.create(null))).map(([name,count])=>({name,count})).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'zh-CN'))
      const monthly=[],firstIndex=Number(fromMonth.slice(0,4))*12+Number(fromMonth.slice(5,7))-1
      for(let index=firstIndex;index<=monthIndex;index++){const month=monthOf(index);monthly.push({month,opened:rows.filter(row=>validDate(row.opened_on)&&row.opened_on<=asOf&&row.opened_on.startsWith(month)).length,closed:rows.filter(row=>validDate(row.closed_on)&&row.closed_on<=asOf&&row.closed_on.startsWith(month)).length})}
      const open=nodes.filter(row=>row.status==='open'),dated=open.filter(row=>validDate(row.due_date)),windowEnd=endOfWindow(asOf)
      const attention={overdue:dated.filter(row=>row.due_date<asOf).length,today:dated.filter(row=>row.due_date===asOf).length,next7:dated.filter(row=>row.due_date>asOf&&row.due_date<=windowEnd).length,windowEnd};attention.total=attention.overdue+attention.today+attention.next7
      const leadStats=filtered?{status:'unavailable'}:leads.statistics({asOf}),activeLeads=filtered?[]:leads.list().filter(row=>['lead','prospect'].includes(row.status))
      const partial={cases:{missingOpenedOn:rows.filter(row=>!row.opened_on).length,invalidOpenedOn:rows.filter(row=>row.opened_on&&!validDate(row.opened_on)).length,missingClosedOn:rows.filter(row=>['closed','archived'].includes(row.case_status)&&!row.closed_on).length,invalidClosedOn:rows.filter(row=>row.closed_on&&!validDate(row.closed_on)).length,missingCourt:rows.filter(row=>!row.court).length,missingOurRole:rows.filter(row=>!row.our_role).length,missingCaseType:rows.filter(row=>!row.case_type).length,unknownStatus:rows.filter(row=>!Object.hasOwn(byStatus,row.case_status)).length},nodes:{missingDueDate:open.filter(row=>!row.due_date).length,invalidDueDate:open.filter(row=>row.due_date&&!validDate(row.due_date)).length},leads:{missingNextFollowUp:activeLeads.filter(row=>!row.next_follow_up).length}}
      const drill=extra=>'/workbench/cases?'+new URLSearchParams({...filters,asOf,...extra})
      const daily={
        status:['missingOpenedOn','invalidOpenedOn','missingClosedOn','invalidClosedOn'].some(key=>partial.cases[key])?'partial':'complete',
        opened:rows.filter(row=>row.opened_on===asOf).length,closed:rows.filter(row=>row.closed_on===asOf).length,
        links:{all:drill({}),opened:drill({day:asOf,monthField:'opened'}),closed:drill({day:asOf,monthField:'closed'})}
      }
      const insights=buildInsights(rows,asOf)
      return Response.json({ok:true,asOf,fromMonth,realtime:true,daily,cases:{total:rows.length,byStatus,byType:group('case_type'),monthly,courtTop:group('court').slice(0,5),ourRoleTop:group('our_role').slice(0,5),dateBasis:'当前明确登记opened_on/closed_on，不以created_at补日期，不重建历史状态'},nodes:{total:nodes.length,done:nodes.filter(row=>row.status==='done').length,open:open.length,attention,scope:'当前范围的工作清单；仅open且明确有效due_date进入关注窗口，不是法定期限，不因案件结束推定节点完成'},leads:leadStats,insights,partial},{headers:{'cache-control':'no-store'}})
    }catch(error){return json({ok:false,code:error.code||'internal_error',message:error.message},error.status||500)}
  }}))
}
