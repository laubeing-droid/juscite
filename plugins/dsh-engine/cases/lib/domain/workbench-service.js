/**
 * 案件工作台核心服务方法（detail / list / save / relocate / closingMaterials / calendarCoverage）。
 */
import { randomUUID } from 'node:crypto'
import { apiError, conflict, invalid, missing, parseJsonSafe, trimStr } from '../shared.js'
import { rowToCase } from '../../registry.js'
import { businessRequest } from '../../leads.js'
import { resolveCaseStatus } from '../../case-status.js'
import {
  CASE_COLUMNS, PROCEDURES, COMMON_NODES, PROCEDURE_NODES, ACTIVE_NODES_SQL,
  caseBelongsToWorkspace, normalizeMatterContext, validateCaseInput,
  validDate, today, endOfWindow, windowOf, matchesCase,
  workflowDocsAndDates, backfillLegacyStageTemplates,
} from './workbench-schema.js'

function withImmediateTx(db, write) {
  if (db.isTransaction === true) return write()
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = write()
    db.exec('COMMIT')
    return value
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function getCaseDetail(ctx, id) {
  const row = ctx.cases.get(id)
  if (!row) throw missing('案件不存在')
  // P07-W01 U0144：笔记行可携带原材料定位（{materialId, page, revision}）
  const notes = ctx.cases.listNotes(id).map((note) => {
    const src = ctx.db.prepare('SELECT source_json FROM notes WHERE id = ?').get(note.id)
    return { ...note, sourceRef: src?.source_json ? JSON.parse(src.source_json) : null }
  })
  const { docs, keyDates } = workflowDocsAndDates(ctx.cases, ctx.evidenceStore, id)
  const workflow = resolveCaseStatus(row, docs, keyDates)
  return { case: row, nodes: ctx.cases.listStages(id), parties: ctx.cases.listParties(id), notes, workflow }
}

function checkIntakeGate(ctx, input) {
  if (input.case_status !== 'active') return null
  if (!input.opponent?.trim()) throw invalid('收案前请填写对方主体并完成冲突检查；信息未齐可先存草稿')
  const check = ctx.cases.checkConflict(input.opponent.trim(), ctx.clients.names())
  if ((check.hitParty || check.hitSource) && !(input.conflictReviewed === true && typeof input.conflictReason === 'string' && input.conflictReason.trim())) {
    throw conflict('命中冲突线索，请进行专业复核并记录理由后再收案', { check })
  }
  return check
}

async function closingMaterialsPrepare(ctx, id, comms, signal) {
  let fees = null
  try {
    const { records } = await comms.internal('calc/fees?case_id=' + encodeURIComponent(id))
    if (Array.isArray(records) && records.every((r) => r.id && r.case_id === id)) fees = records
  } catch (error) {
    signal.throwIfAborted()
    if (error.status === 403) throw error
  }
  const data = getCaseDetail(ctx, id)
  return { ...data, fees, parties: data.parties.map((p) => ({ ...p, client: p.clientId ? ctx.clients.get(p.clientId) : null })) }
}

function buildFilteredCases(ctx, opts) {
  const { caseId, query, status, court, our_role, day, sort, order, dueWindow, month, monthField, asOf, workspaceId, lifecycle } = opts
  const match = matchesCase({ caseId, query, status, court, our_role })
  const key = sort === 'created' ? 'created_at' : 'updated_at', direction = order === 'asc' ? 'ASC' : 'DESC'
  const baseWhere = lifecycle === 'trash' ? "lifecycle='trash'" : "deleted_at='' AND lifecycle<>'trash'"
  const rows = ctx.db.prepare(`SELECT * FROM cases WHERE ${baseWhere} ORDER BY ${key} ${direction}, id`).all()
    .filter((row) => !ctx.cases.access || ctx.cases.access.visible(row.id)).map(rowToCase)
  const counts = new Map(), dated = new Set(), end = endOfWindow(asOf)
  for (const node of ctx.db.prepare(`${ACTIVE_NODES_SQL} AND n.status='open'`).all()) {
    const bucket = windowOf(node.due_date, asOf, end)
    if (!bucket) continue
    dated.add(node.case_id)
    if (bucket !== 'later' && (!dueWindow || dueWindow === 'all' || dueWindow === bucket)) counts.set(node.case_id, (counts.get(node.case_id) || 0) + 1)
  }
  const fields = monthField === 'opened' ? ['opened_on'] : monthField === 'closed' ? ['closed_on'] : ['opened_on', 'closed_on']
  for (const row of rows) row.attentionCount = counts.get(row.id) || 0
  return rows.filter(match).filter((r) => (
    (!month || fields.some((k) => validDate(r[k]) && r[k] <= asOf && r[k].startsWith(month)))
    && (!day || fields.some((k) => r[k] === day && day <= asOf))
    && (!dueWindow || (dueWindow === 'none' ? !dated.has(r.id) : r.attentionCount > 0))
    && caseBelongsToWorkspace(ctx.db, r.id, workspaceId)
  ))
}

function listCases(ctx, {
  query = '', status = '', court = '', our_role = '', caseId = '', day = '', sort = 'updated', order = 'desc',
  dueWindow = '', month = '', monthField = '', asOf = today(), workspaceId = '', page, pageSize, lifecycle = '',
} = {}) {
  const opts = { query, status, court, our_role, caseId, day, sort, order, dueWindow, month, monthField, asOf, workspaceId, lifecycle }
  const paged = Number.isSafeInteger(page) && page > 0 && Number.isSafeInteger(pageSize) && pageSize > 0
  if (!paged) return buildFilteredCases(ctx, opts)
  const advanced = Boolean(caseId || day || dueWindow || month || workspaceId || sort !== 'updated' || order !== 'desc')
  if (advanced) {
    const all = buildFilteredCases(ctx, opts)
    return { cases: all.slice((page - 1) * pageSize, page * pageSize), total: all.length, page, pageSize }
  }
  const result = ctx.cases.pageCases({ query, status, court, our_role, lifecycle: lifecycle === 'trash' ? 'trash' : 'active', page, pageSize })
  return { cases: result.ids.map((id) => ctx.cases.get(id)).filter(Boolean), total: result.total, page, pageSize }
}

/** P12-W14（A0965）：relocate 提交沿现 CaseRegistry 公共根字段做 CAS 更新；旧值不符 409。 */
function relocateCaseWorkspace(ctx, input = {}) {
  const caseId = typeof input.caseId === 'string' ? input.caseId.trim() : ''
  const oldRoot = typeof input.oldRoot === 'string' ? input.oldRoot.trim() : ''
  const newRoot = typeof input.newRoot === 'string' ? input.newRoot.trim() : ''
  if (!caseId) throw invalid('请指定案件')
  if (!oldRoot || !newRoot) throw invalid('请提供原根与新根')
  const columns = new Set(ctx.db.prepare('PRAGMA table_info(cases)').all().map((row) => row.name))
  if (!columns.has('workspace_path')) ctx.db.exec("ALTER TABLE cases ADD COLUMN workspace_path TEXT NOT NULL DEFAULT ''")
  return withImmediateTx(ctx.db, () => {
    const row = ctx.db.prepare('SELECT * FROM cases WHERE id = ?').get(caseId)
    if (!row) throw missing('案件不存在')
    if (input.expectedRevision !== undefined && Number(row.revision) !== Number(input.expectedRevision)) {
      throw apiError('revision_conflict', '案件已被另一窗口修改，请刷新后核对再保存。', 409)
    }
    const current = String(row.workspace_path ?? '')
    if (current !== oldRoot) throw apiError('workspace_root_conflict', '搬迁重指 CAS 旧值不符：案件根已被其他写入修改', 409, { currentRoot: current })
    const changed = ctx.db.prepare('UPDATE cases SET workspace_path = ? WHERE id = ? AND workspace_path = ?').run(newRoot, caseId, oldRoot)
    if (Number(changed.changes) !== 1) throw apiError('workspace_root_conflict', '搬迁重指 CAS 旧值不符：案件根已被其他写入修改', 409, { currentRoot: current })
    ctx.db.prepare('UPDATE cases SET updated_at = ?, revision = revision + 1 WHERE id = ?').run(Date.now(), caseId)
    return { caseId, oldRoot, newRoot, revision: Number(row.revision) + 1, changed: true }
  })
}

function resolveCourtAndContext(ctx, input, current, hasCourtMasterCols) {
  const courtIdVal = typeof input.court_id === 'string' ? input.court_id.trim() : (current?.court_id ?? '')
  let courtSnapshotVal = typeof input.court_name_snapshot === 'string' ? input.court_name_snapshot.trim() : (current?.court_name_snapshot ?? '')
  if (courtIdVal && !courtSnapshotVal) {
    const courtRow = ctx.db.prepare('SELECT name FROM courts WHERE id=?').get(courtIdVal)
    if (courtRow) courtSnapshotVal = courtRow.name
  }
  const courtLegacyVal = typeof input.court_legacy_text === 'string' ? input.court_legacy_text : (current?.court_legacy_text ?? (input.court || current?.court || ''))
  let nextContextJson = current?.context_json || '{}'
  let nextContextRev = Number(current?.context_revision ?? 0)
  if (input.context !== undefined) {
    const prevCtx = parseJsonSafe(current?.context_json || '{}', {}) ?? {}
    nextContextJson = JSON.stringify({ ...prevCtx, ...normalizeMatterContext(input.context, ctx.clients) })
    if (nextContextJson !== (current?.context_json || '{}')) nextContextRev += 1
  }
  return { hasCourtMasterCols, courtIdVal, courtSnapshotVal, courtLegacyVal, nextContextJson, nextContextRev }
}

function upsertCaseStagesAndParties(ctx, row, isNew, current, input, check) {
  const applied = !isNew && (
    ctx.db.prepare('SELECT id FROM case_stage_events WHERE case_id=? AND template_key LIKE ? LIMIT 1').get(row.id, `${input.case_type}:%`)
    || ctx.db.prepare("SELECT id FROM audit_events WHERE subject=? AND kind IN ('case.workbench.create','case.workbench.update') AND json_extract(payload_json,'$.procedure')=? LIMIT 1").get(row.id, input.case_type)
  )
  if ((isNew || current.case_type !== input.case_type) && !applied) {
    const insert = ctx.db.prepare("INSERT INTO case_stage_events(id,case_id,name,status,due_date,completed_at,created_at,position,template_key) VALUES(?,?,?,'open',NULL,NULL,?,?,?) ON CONFLICT(case_id,template_key) WHERE template_key<>'' DO NOTHING")
    const createdAt = Date.now()
    const start = Number(ctx.db.prepare('SELECT COALESCE(MAX(position),0) n FROM case_stage_events WHERE case_id=?').get(row.id).n)
    COMMON_NODES.forEach((name, index) => insert.run(
      `stage_${row.id}_${String(index).padStart(2, '0')}_${randomUUID()}`, row.id,
      `${isNew ? '' : `${PROCEDURES[input.case_type]}：`}${PROCEDURE_NODES[input.case_type][index] || name}`,
      createdAt, start + index + 1, `${input.case_type}:${index}`,
    ))
  }
  const party = ctx.db.prepare('INSERT INTO case_parties(id,case_id,name,role,client_name,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,client_name=excluded.client_name')
  party.run(`party_primary_${row.id}`, row.id, input.party.trim(), 'CLIENT', input.party.trim(), Date.now())
  if (input.opponent?.trim()) party.run(`party_opponent_${row.id}`, row.id, input.opponent.trim(), 'OPPOSING_PARTY', null, Date.now())
  else ctx.db.prepare('DELETE FROM case_parties WHERE id=? AND case_id=?').run(`party_opponent_${row.id}`, row.id)

  const decisionState = input.conflictReviewed === true ? (input.conflictBypass === true ? 'bypass' : 'cleared') : 'pending'
  ctx.cases.appendAudit(isNew ? 'case.workbench.create' : 'case.workbench.update', row.id, {
    procedure: input.case_type, conflictCheck: check?.id ?? null, professionalReview: input.conflictReviewed === true,
    reviewReason: input.conflictReason || '', decisionState,
    bypassReason: input.conflictReviewed === true ? (input.conflictReason || '') : '',
    ...(input.conflictReviewed === true ? { reviewSource: 'detailed-record', conflictCheckId: check?.id ?? null } : {}),
    deadlineRulesApplied: false, caseStatus: input.case_status, openedOn: input.opened_on || '', closedOn: input.closed_on || '',
    ...(current ? { previousCaseStatus: current.case_status, previousClosedOn: current.closed_on } : {}),
    ...(current && (current.party !== input.party.trim() || current.opponent !== (input.opponent || ''))
      ? { previousParties: { party: current.party, opponent: current.opponent } } : {}),
  })
}

function saveCaseRecord(ctx, input) {
  validateCaseInput(input)
  if (input.id && (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1)) throw invalid('编辑案件必须携带读取时的版本号')
  if (typeof input.court_id === 'string' && input.court_id.trim()) {
    const hasCourts = ctx.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='courts'").get()
    if (!hasCourts || !ctx.db.prepare('SELECT 1 FROM courts WHERE id=?').get(input.court_id.trim())) {
      throw invalid(`指定法院主数据不存在：${input.court_id.trim()}`)
    }
  }
  const courtCols = new Set(ctx.db.prepare('PRAGMA table_info(cases)').all().map((col) => col.name))
  const hasCourtMasterCols = courtCols.has('court_id') && courtCols.has('court_name_snapshot') && courtCols.has('court_legacy_text')
  const isNew = !input.id
  const write = () => {
    const current = isNew ? undefined : ctx.cases.get(input.id)
    if (!isNew && !current) throw missing('案件不存在')
    const partiesChanged = current && (current.party !== input.party.trim() || current.opponent !== (input.opponent || ''))
    if (current && input.case_status === 'active' && (current.case_status !== 'active' || partiesChanged)) {
      ctx.cases.access?.walls.clearanceGate(input.id)
      if (ctx.cases.access?.walls.latest(input.id) && partiesChanged) throw apiError('clearance_stale', '请先修订主体并重查', 409)
    }
    const sameIntake = current?.case_status === 'active' && current.party === input.party.trim() && current.opponent === (input.opponent || '')
    const check = sameIntake ? null : checkIntakeGate(ctx, input)
    const row = isNew ? ctx.cases.create({ title: input.title.trim(), party: input.party.trim(), caseNo: input.caseNo || null, owner: input.owner || null, deferDir: true }) : current
    if (!row) throw missing('案件不存在')
    const meta = resolveCourtAndContext(ctx, input, current, hasCourtMasterCols)
    const colKeys = Object.keys(CASE_COLUMNS)
    const colValues = colKeys.map((k) => {
      if (k === 'context_json') return meta.nextContextJson
      if (k === 'context_revision') return meta.nextContextRev
      if (k === 'workflow_stage_locked') return input[k] === undefined ? Number(current?.workflow_stage_locked ?? 0) : (input[k] === true || input[k] === 1 ? 1 : 0)
      if (k === 'amount_cents') return input[k] ?? 0
      if (k === 'agency_fee_cents') return input[k] ?? current?.agency_fee_cents ?? ''
      return input[k] !== undefined ? input[k] : (current?.[k] ?? '')
    })
    ctx.db.prepare(`UPDATE cases SET title=?,party=?,case_no=?,owner=?,${colKeys.map((k) => `${k}=?`).join(',')}${meta.hasCourtMasterCols ? ',court_id=?,court_name_snapshot=?,court_legacy_text=?' : ''},updated_at=?,revision=revision+? WHERE id=?`)
      .run(input.title.trim(), input.party.trim(), input.caseNo || null, input.owner || null, ...colValues,
        ...(meta.hasCourtMasterCols ? [meta.courtIdVal, meta.courtSnapshotVal, meta.courtLegacyVal] : []),
        Date.now(), isNew ? 0 : 1, row.id)
    upsertCaseStagesAndParties(ctx, row, isNew, current, input, check)
    return row.id
  }
  const savedId = isNew ? withImmediateTx(ctx.db, write) : ctx.cases.mutateCase(input.id, input.expectedRevision, write)
  if (isNew) ctx.cases.ensureCaseDir?.(savedId)
  return getCaseDetail(ctx, savedId)
}

// P08-W06（A0536）：缺失日程复查检测——per-case 完整性只读读面。
async function getCalendarCoverage(ctx, caseIds, requestHeaders, signal) {
  if (!Array.isArray(caseIds) || caseIds.length === 0) throw invalid('请提供案件 ID 数组（逗号分隔或数组）')
  const rows = caseIds.map((id) => {
    const row = ctx.cases.get(trimStr(id))
    if (!row) throw missing(`案件不存在：${id}`)
    return row
  })
  let coverageById = null, coverageError = ''
  try {
    const result = await businessRequest('/v1/dsh/plugin-api/api/juscite-schedule-links/coverage?caseIds=' + encodeURIComponent(rows.map((r) => r.id).join(',')), undefined, requestHeaders, signal)
    const list = Array.isArray(result?.coverage) ? result.coverage : null
    if (!list) throw apiError('dependency_invalid', 'schedule 读面未返回每案聚合', 502)
    coverageById = new Map(list.map((entry) => [entry?.caseId, entry]))
  } catch (error) { coverageError = error.message }
  return {
    coverage: rows.map((row) => {
      const declared = String(row.required_event_kinds || '').split(',').map((v) => v.trim()).filter((k) => ['review', 'hearing', 'deadline'].includes(k))
      const waiver = trimStr(row.review_waiver_reason) !== ''
      const entry = coverageById?.get(row.id)
      if (!entry) return { caseId: row.id, hasAnyOpen: false, missing: [], unavailable: true, reason: coverageError || 'schedule 读面不可达，未判缺失' }
      const counts = { review: Number(entry.event_open ?? 0), hearing: Number(entry.hearing_open ?? 0), deadline: Number(entry.deadline_open ?? 0) }
      const missingList = []
      if (row.case_status === 'active') {
        if (counts.review === 0 && !waiver) missingList.push({ kind: 'review', declared: false })
        for (const kind of declared) if (counts[kind] === 0) missingList.push({ kind, declared: true })
      }
      return {
        caseId: row.id, hasAnyOpen: counts.review + counts.hearing + counts.deadline > 0, missing: missingList, unavailable: false,
        open: counts, declaredKinds: declared, ...(waiver ? { reviewWaiverReason: row.review_waiver_reason } : {}), ids: Array.isArray(entry.ids) ? entry.ids : [],
      }
    }),
    ...(coverageError ? { partial: { coverage: `schedule 读面不可达，未判缺失：${coverageError}` } } : {}),
    scope: '基础缺口=在办案无任何下一次开放日程/复查；声明要求缺口按 required_event_kinds 另列；非在办与明确不适用不报缺失；读面不可达返回 unavailable 不判缺失。结果为待核安排而非违法缺期。',
  }
}

export function createCaseWorkbench(cases, clients, extra = {}) {
  const ctx = { db: cases.db, cases, clients, evidenceStore: extra?.evidenceStore ?? null }
  backfillLegacyStageTemplates(ctx.db)
  return {
    detail: (id) => getCaseDetail(ctx, id),
    closingMaterialsPrepare: (id, comms, signal) => closingMaterialsPrepare(ctx, id, comms, signal),
    list: (opts) => listCases(ctx, opts),
    relocateWorkspace: (input) => relocateCaseWorkspace(ctx, input),
    save: (input) => saveCaseRecord(ctx, input),
    calendarCoverage: (caseIds, requestHeaders, signal) => getCalendarCoverage(ctx, caseIds, requestHeaders, signal),
  }
}
