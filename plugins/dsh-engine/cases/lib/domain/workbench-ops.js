/**
 * 案件工作台跨模块操作处理器（attention / preflight / links / freshness / node-* / closure-fee）。
 */
import { apiError, invalid, missing, queryOf } from '../shared.js'
import { businessRequest } from '../../leads.js'
import { ACTIVE_NODES_SQL, requireCalendarDate, validDate, today, endOfWindow, windowOf } from './workbench-schema.js'

const OWNER_PATHS = {
  tasks: '/v1/dsh/plugin-api/api/juscite-butler/tasks/board',
  deadlines: '/v1/dsh/plugin-api/api/juscite-schedule-links/deadlines',
  hearings: '/v1/dsh/plugin-api/api/juscite-schedule-links/hearings',
}
const nodeOrigin = (nodeId) => ({ kind: 'case-node', id: nodeId, action: 'execute' })

export function nodeOf(service, input) {
  if (typeof input?.caseId !== 'string' || typeof input.nodeId !== 'string') throw invalid('请指定案件与真实节点')
  const owner = service.detail(input.caseId)
  const node = owner.nodes.find((n) => n.id === input.nodeId && n.caseId === input.caseId)
  if (!node) throw missing('节点不存在或不属于本案')
  return { owner, node }
}

export async function ownerRows(kind, caseId, requestHeaders, signal) {
  const rows = [], ids = new Set()
  for (let page = 1; ; page++) {
    const result = await businessRequest(`${OWNER_PATHS[kind]}?${new URLSearchParams({ caseId, status: 'all', page: String(page), pageSize: '100' })}`, undefined, requestHeaders, signal)
    const values = result[kind]
    if (!Array.isArray(values) || !Number.isSafeInteger(result.total) || result.total < 0 || result.page !== page) throw apiError('dependency_invalid', '关联拥有者未返回有效分页', 502)
    for (const row of values) {
      if (typeof row?.id !== 'string' || row.caseId !== caseId || ids.has(row.id)) throw apiError('dependency_invalid', '关联拥有者返回重复或异案来源，未接纳为本案数据', 502)
      ids.add(row.id); rows.push(row)
    }
    if (rows.length > result.total) throw apiError('dependency_invalid', '读取期间关联来源数量变更，请刷新复核', 502)
    if (rows.length === result.total) return rows
    if (!values.length) throw apiError('dependency_invalid', '关联拥有者分页不完整，未把缺页当空态', 502)
  }
}

export const openItems = (kind, rows) => rows.filter((row) => (
  kind === 'hearings' ? ['planned', 'confirmed'].includes(row.status) : !['done', 'cancelled', 'completed'].includes(row.status)
))

async function deriveNodeTaskState(caseId, nodeId, status, expectedTaskId, requestHeaders, signal) {
  const synced = await businessRequest('/v1/dsh/plugin-api/api/juscite-butler/tasks/derive-state', {
    origin: nodeOrigin(nodeId), caseId, status,
  }, requestHeaders, signal)
  if (synced.task?.id !== expectedTaskId || typeof synced.applied !== 'boolean') {
    throw apiError('dependency_invalid', '待办状态拥有者回执无效，未确认同步', 502)
  }
  return { task: synced.task, taskSync: { status: 'ready', applied: synced.applied, reason: synced.reason } }
}

export async function syncClosureFee({ cases, service }, id, requestHeaders, signal) {
  const row = service.detail(id).case
  if (!['closed', 'archived'].includes(row.case_status) || !row.closed_on) throw invalid('案件须先持久保存实际结案状态及结案日期，不提前入账')
  let record, created = false, deleted = false, error = ''
  if (row.agency_fee_cents === '') {
    error = '约定代理费尚未确认，未以标的额代替；请先在案件主档确认代理费，无偿须明确填0。'
  } else {
    try {
      const result = await businessRequest('/v1/dsh/plugin-api/api/juscite-calc/fees/source-close', {
        source_type: 'case', source_id: row.id, name: `案件代理费：${row.title}`, amount_cents: row.agency_fee_cents,
        closed_on: row.closed_on, case_id: row.id, notes: '案件真实结案来源；默认应收，实际到账在唯一费用台账登记。',
      }, requestHeaders, signal)
      if (typeof result.record?.id !== 'string' || !result.record.id) throw apiError('dependency_invalid', '费用拥有者未返回真实记录', 502)
      record = result.record; created = !!result.created; deleted = !!result.deleted
    } catch (failure) {
      error = `案件已保存结案，代理费尚待入账：${failure.message}；可重试，不重复登记来源费用。`
    }
  }
  const sync = error ? 'pending' : deleted ? 'deleted' : 'ready'
  cases.db.prepare("UPDATE cases SET closure_fee_id=COALESCE(NULLIF(?,''),closure_fee_id),closure_fee_sync=?,closure_fee_error=? WHERE id=?")
    .run(record?.id || '', sync, error, row.id)
  if (row.closureFee.id !== (record?.id || row.closureFee.id) || row.closureFee.sync !== sync || row.closureFee.error !== error) {
    cases.appendAudit('case.closure-fee.link', row.id, { feeId: record?.id || row.closureFee.id, sync, created, deleted })
  }
  const mismatch = record && BigInt(record.amount_cents) !== BigInt(row.agency_fee_cents)
  const partialMsg = error || (deleted ? '来源费用已由用户删除，重试不复活；请在费用台账复核。' : '实际台账金额与当前约定不同，本次保留原费用，变更请在唯一台账复核。')
  return {
    ...service.detail(row.id), fee: deleted ? null : record || null, fee_created: created, fee_deleted: deleted,
    ...(error || deleted || mismatch ? { partial: { fee: partialMsg } } : {}),
  }
}

export async function handleAttention({ cases, service, headers }, request, signal) {
  const q = queryOf(request), caseId = q.get('caseId')
  const asOf = requireCalendarDate(q.get('asOf') || today(), '汇总日期'), windowEnd = endOfWindow(asOf)
  const caseTitle = caseId ? service.detail(caseId).case.title : ''
  const rows = [], partial = {}, counts = { overdue: 0, today: 0, next7: 0 }, requestHeaders = headers()
  let missingDueDate = 0
  try {
    for (const n of cases.db.prepare(`${ACTIVE_NODES_SQL} AND n.status='open'${caseId ? ' AND n.case_id=?' : ''}`).all(...(caseId ? [caseId] : []))) {
      if (cases.access && !cases.access.visible(n.case_id)) continue
      const key = windowOf(n.due_date, asOf, windowEnd)
      if (!key) { missingDueDate++; continue }
      if (key === 'later') continue
      counts[key]++
      rows.push({ id: n.id, kind: 'node', title: n.name, due: n.due_date, caseId: n.case_id, caseTitle: n.case_title, sourceKey: `node:${n.template_key || ''}` })
    }
  } catch (error) { partial.node = error.message }
  if (caseId) {
    for (const kind of ['deadline', 'hearing']) {
      try {
        for (const row of openItems(`${kind}s`, await ownerRows(`${kind}s`, caseId, requestHeaders, signal))) {
          const due = kind === 'deadline' ? row.dueDate : row.date || row.start?.slice(0, 10)
          if (validDate(due) && due <= windowEnd) rows.push({ kind, id: row.id, title: row.title, due, caseId, caseTitle, sourceKey: `${kind}:${row.id}` })
        }
      } catch (error) { signal.throwIfAborted(); partial[kind] = error.message }
    }
  }
  rows.sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id))
  const page = Math.max(1, parseInt(q.get('page'), 10) || 1)
  return {
    rows: rows.slice((page - 1) * 12, page * 12), total: rows.length, remaining: Math.max(0, rows.length - page * 12),
    counts: partial.node ? null : counts, missingDueDate, asOf, windowEnd, partial, caseId,
  }
}

export async function handleClosurePreflight({ cases, service, headers }, request, signal) {
  const caseId = queryOf(request).get('id'), row = service.detail(caseId).case
  const checks = {}, requestHeaders = headers(), asOf = today()
  for (const kind of ['tasks', 'deadlines', 'hearings', 'fees', 'mail']) {
    signal.throwIfAborted()
    try {
      let items
      if (kind === 'fees') {
        const { records } = await businessRequest('/v1/dsh/plugin-api/api/juscite-calc/fees?case_id=' + encodeURIComponent(caseId), undefined, requestHeaders, signal)
        if (!Array.isArray(records) || records.some((r) => !r.id || r.case_id !== caseId)) throw invalid('费用来源无效或异案')
        items = records.filter((r) => r.status === 'pending').map((r) => ({ id: r.id, title: r.name, status: r.status }))
      } else if (kind === 'mail') {
        items = cases.db.prepare('SELECT m.id FROM case_mail_messages m JOIN case_mail_threads t ON t.id=m.thread_id WHERE t.case_id=? AND m.business_read=0 ORDER BY m.id').all(caseId)
      } else {
        items = openItems(kind, await ownerRows(kind, caseId, requestHeaders, signal)).map((r) => {
          const due = r.due || r.dueDate || r.date || r.start?.slice(0, 10)
          return { id: r.id, title: r.title, status: r.status, due, overdue: validDate(due) && due < asOf }
        }).sort((a, b) => Number(b.overdue) - Number(a.overdue))
      }
      checks[kind] = { available: true, total: items.length, items: items.slice(0, 20) }
    } catch (error) {
      signal.throwIfAborted()
      checks[kind] = { available: false, reason: kind === 'fees' ? '费用台账不可读，可人工填「未核」继续' : error.message }
    }
  }
  return { caseId, checks, agencyFeeUnconfirmed: row.agency_fee_cents === '', scope: '预检只读。保存结案不会自动完成待办、日程或标记邮件已读，法律期限独立保留。' }
}

export async function handleLinks({ service, headers }, request, signal) {
  const requestHeaders = headers(), caseId = queryOf(request).get('caseId')
  service.detail(caseId)
  const available = {}, partial = {}, value = {}
  await Promise.all(['tasks', 'deadlines', 'hearings'].map(async (kind) => {
    try { value[kind] = await ownerRows(kind, caseId, requestHeaders, signal); available[kind] = true }
    catch (error) { value[kind] = null; available[kind] = false; partial[kind] = error.message }
  }))
  return {
    caseId, ...value, available, ...(Object.keys(partial).length ? { partial } : {}),
    scope: '待办只在Butler，期限和庭期只在schedule；期限按真实nodeId关联，庭期仅按caseId，不猜节点或法律日期。',
  }
}

export async function handleFreshness({ cases, service, headers }, request, signal) {
  const q = queryOf(request), caseId = q.get('caseId') ?? ''
  service.detail(caseId)
  let refs
  try { refs = JSON.parse(q.get('refs') ?? '') } catch { throw invalid('refs 须为 JSON 数组字符串') }
  if (!Array.isArray(refs) || refs.length > 50) throw invalid('refs 须为 JSON 数组且不超过 50 项')
  for (const ref of refs) {
    if (!ref || typeof ref !== 'object' || typeof ref.evidenceId !== 'string' || !ref.evidenceId.trim()) throw invalid('refs 每项须含非空字符串 evidenceId')
    if (!Number.isSafeInteger(ref.revision) || ref.revision < 1) throw invalid('refs 每项须含正整数 revision')
  }
  const listed = await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/evidence?caseId=' + encodeURIComponent(caseId), undefined, headers(), signal)
  const byId = new Map((Array.isArray(listed?.evidence) ? listed.evidence : []).map((row) => [row.id, row]))
  const results = refs.map((ref) => {
    const row = byId.get(ref.evidenceId)
    return { evidenceId: ref.evidenceId, fresh: !!row && Number(row.revision ?? 1) === ref.revision, approved: !!row && typeof row.approvedBy === 'string' && row.approvedBy !== '' }
  })
  return { caseId, results, caseRevision: cases.get(caseId).revision, scope: '发前检查点；发送按钮由引用消费方调用' }
}

export async function handleNodeAdjust({ cases, service }, request) {
  const input = await request.json()
  nodeOf(service, input)
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) throw invalid('调整节点须携带案件expectedRevision')
  if (input.name !== undefined && (typeof input.name !== 'string' || !input.name.trim())) throw invalid('节点名称不能为空')
  if (input.dueDate !== undefined && input.dueDate !== null) requireCalendarDate(input.dueDate, '工作清单日期')
  if (input.move !== undefined && !['up', 'down'].includes(input.move)) throw invalid('节点移动方向无效')
  return cases.mutateCase(input.caseId, input.expectedRevision, () => {
    const before = cases.getStage(input.nodeId), name = input.name === undefined ? before.name : input.name.trim()
    const due = input.dueDate === undefined ? before.dueDate : input.dueDate, ordered = cases.listStages(input.caseId)
    const index = ordered.findIndex((row) => row.id === before.id), next = index + (input.move === 'up' ? -1 : 1)
    const move = !!input.move && next >= 0 && next < ordered.length
    if (name !== before.name || due !== before.dueDate || move) {
      cases.db.prepare('UPDATE case_stage_events SET name=?,due_date=? WHERE id=? AND case_id=?').run(name, due, before.id, input.caseId)
      if (move) {
        ;[ordered[index], ordered[next]] = [ordered[next], ordered[index]]
        ordered.forEach((row, pos) => cases.db.prepare('UPDATE case_stage_events SET position=? WHERE id=?').run(pos + 1, row.id))
      }
      cases.db.prepare('UPDATE cases SET revision=revision+1,updated_at=? WHERE id=?').run(Date.now(), input.caseId)
      cases.appendAudit('case.node.adjust', before.id, { caseId: input.caseId, before, name, dueDate: due, move: move ? input.move : null, legalDeadlineChanged: false })
    }
    return service.detail(input.caseId)
  })
}

export async function handleNodeTask({ cases, service, headers }, request, signal) {
  const requestHeaders = headers(), input = await request.json(), { node } = nodeOf(service, input)
  const tasks = await ownerRows('tasks', input.caseId, requestHeaders, signal)
  const existing = tasks.find((t) => t.origin?.kind === 'case-node' && t.origin.id === node.id && t.origin.action === 'execute')
  if (node.status === 'done' && !existing) throw invalid('已完成节点不自动新建待办；需要办理时先恢复真实节点')
  if (input.priority !== undefined && !['low', 'normal', 'high'].includes(input.priority)) throw invalid('待办优先级无效')
  const result = await businessRequest('/v1/dsh/plugin-api/api/juscite-butler/tasks/derive', {
    origin: nodeOrigin(node.id), caseId: input.caseId, title: node.name, ...(node.dueDate ? { due: node.dueDate } : {}), priority: input.priority || 'normal',
  }, requestHeaders, signal)
  if (typeof result.task?.id !== 'string' || result.task.caseId !== input.caseId) throw apiError('dependency_invalid', '待办拥有者未返回同案真实事项', 502)
  let task = result.task, taskSync, partial
  try {
    const synced = await deriveNodeTaskState(input.caseId, node.id, cases.getStage(node.id).status === 'done' ? 'done' : 'queued', result.task.id, requestHeaders, signal)
    task = synced.task; taskSync = synced.taskSync
  } catch (error) {
    taskSync = { status: 'pending' }
    partial = { task: `真实待办已关联，最新节点状态尚待同步：${error.message}；可在节点同步，不重复创建。` }
  }
  return { ...service.detail(input.caseId), task, created: result.created, taskSync, ...(partial ? { partial } : {}) }
}

export async function handleNodeState({ cases, service, headers }, request, signal) {
  const requestHeaders = headers(), input = await request.json(), { owner, node } = nodeOf(service, input)
  if (!['open', 'done'].includes(input.status)) throw invalid('节点状态只能为open或done')
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1 || input.expectedRevision > owner.case.revision) throw invalid('节点状态须携带有效案件expectedRevision')
  if (node.status !== input.status) {
    cases.mutateCase(input.caseId, input.expectedRevision, () => {
      cases.db.prepare('UPDATE case_stage_events SET status=?,completed_at=? WHERE id=? AND case_id=?').run(input.status, input.status === 'done' ? Date.now() : null, node.id, input.caseId)
      cases.db.prepare('UPDATE cases SET revision=revision+1,updated_at=? WHERE id=?').run(Date.now(), input.caseId)
      cases.appendAudit('case.node.state', node.id, { caseId: input.caseId, before: node.status, after: input.status, legalDeadlineChanged: false })
    })
  }
  try {
    const tasks = await ownerRows('tasks', input.caseId, requestHeaders, signal)
    const task = tasks.find((t) => t.origin?.kind === 'case-node' && t.origin.id === node.id && t.origin.action === 'execute')
    if (!task) return { ...service.detail(input.caseId), task: null, taskSync: { status: 'not_derived' } }
    const synced = await deriveNodeTaskState(input.caseId, node.id, input.status === 'done' ? 'done' : 'queued', task.id, requestHeaders, signal)
    return { ...service.detail(input.caseId), ...synced }
  } catch (error) {
    return { ...service.detail(input.caseId), taskSync: { status: 'pending' }, partial: { task: `节点状态已保存，待办关联或状态尚待同步：${error.message}；可重试同一状态，不重写节点事实。` } }
  }
}

export async function handleClosureFee(deps, request, signal) {
  const requestHeaders = deps.headers()
  if (request.method === 'POST') {
    const input = await request.json()
    if (typeof input?.id !== 'string' || !input.id) throw invalid('请指定真实案件')
    return syncClosureFee(deps, input.id, requestHeaders, signal)
  }
  const row = deps.service.detail(queryOf(request).get('id')).case
  try {
    const records = (await businessRequest('/v1/dsh/plugin-api/api/juscite-calc/fees', undefined, requestHeaders, signal)).records
    const fee = records.find((v) => v.source_key === `case:${row.id}:closed`)
    const partial = fee && row.agency_fee_cents !== '' && BigInt(fee.amount_cents) !== BigInt(row.agency_fee_cents)
      ? { fee: '实际台账金额与当前约定不同，本次保留原费用，变更请在唯一台账复核。' }
      : (!fee && ['closed', 'archived'].includes(row.case_status)
        ? { fee: row.closureFee.sync === 'deleted' ? '来源费用已删除，重复结案不会恢复。' : row.closureFee.error || '结案来源费用尚未补记或已移出台账，请复核或重试。' }
        : null)
    return { fee: fee || null, fee_deleted: row.closureFee.sync === 'deleted', ...(partial ? { partial } : {}) }
  } catch (error) {
    return { fee: null, partial: { fee: `案件可读取，实际费用读面暂不可用：${error.message}` } }
  }
}
