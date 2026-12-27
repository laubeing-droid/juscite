/** Links, case reminders, and case_schedule_meta services for @juscite/dsh-schedule-links. */
import { REMINDER_CATEGORIES } from '../board.js'
import { newId, nowIso, scheduleLinksError, str, withSavepoint } from './shared.js'

const CASE_SCHEDULE_KINDS = Object.freeze({ motion: '动议', evidence: '证据', deadline: '期限跟踪', external: '等待外部', meeting: '会访', other: '其他办案事项' })
const CASE_SCHEDULE_DUE_TYPES = Object.freeze(['due_at', 'waiting_on', 'waiting_since'])
const REMINDER_STATES = Object.freeze(['proposed', 'confirmed'])
const NOT_PROPOSED_SQL = "COALESCE(CASE WHEN json_valid(case_meta_json) THEN json_extract(case_meta_json, '$.state') END, '') <> 'proposed'"
const LINK_SELECT = 'SELECT id, case_id, schedule_id, title, summary, status, created_at FROM case_schedule_links'
const REMINDER_SELECT = 'SELECT id, case_id, title, due_at, remind_minutes, note, done, legacy_id, created_at, case_meta_json, revision, origin_key, category, origin_json, meta_json FROM case_reminders'

const summarize = (value, max = 200) => { const t = str(value).replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max)}…` : t }

function normalizeActive(value) {
  if (value === undefined || value === null || value === '') return undefined
  if (value === true || value === 1 || value === '1' || value === 'true') return true
  if (value === false || value === 0 || value === '0' || value === 'false') return false
  throw scheduleLinksError('active 只能是 true / false（或 1 / 0）', 400)
}

export function reminderDateValue(value, label) {
  const text = str(value)
  if (text === '') return ''
  const day = /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : ''
  const parsed = day === '' ? new Date(text) : new Date(`${day}T00:00:00Z`)
  if (!Number.isFinite(parsed.getTime()) || (day !== '' && parsed.toISOString().slice(0, 10) !== day)) throw scheduleLinksError(`${label} 不是真实日历日期，已拒绝：${text}`, 400)
  return text
}

const toLink = (row) => (row === undefined ? undefined : { id: row.id, case_id: row.case_id, schedule_id: row.schedule_id, title: row.title ?? '', summary: row.summary ?? '', status: row.status ?? '', created_at: row.created_at })

function parseReminderMeta(raw) {
  const empty = { kind: '', due_type: '', source_ref: '', waiting_on: '', waiting_since: '', state: 'confirmed' }
  if (typeof raw !== 'string' || raw.trim() === '') return { meta: empty, metaError: '' }
  try {
    const v = JSON.parse(raw)
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return { meta: empty, metaError: 'case_meta_json 不是 JSON 对象' }
    return { meta: { kind: str(v.kind), due_type: str(v.due_type), source_ref: str(v.source_ref), waiting_on: str(v.waiting_on), waiting_since: str(v.waiting_since), state: v.state === 'proposed' ? 'proposed' : 'confirmed' }, metaError: '' }
  } catch { return { meta: empty, metaError: 'case_meta_json 解析失败' } }
}

function parseJsonObj(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return null
  try { const v = JSON.parse(raw); return v && typeof v === 'object' && !Array.isArray(v) ? v : null } catch { return null }
}

function toReminder(row) {
  if (row === undefined) return undefined
  const { meta, metaError } = parseReminderMeta(row.case_meta_json)
  return {
    id: row.id, case_id: row.case_id, title: row.title ?? '', due_at: row.due_at ?? '', remind_minutes: Number(row.remind_minutes ?? 0),
    note: row.note ?? '', done: Number(row.done ?? 0) === 1, legacy_id: row.legacy_id ?? '', created_at: row.created_at,
    meta, revision: Number(row.revision ?? 0), origin_key: row.origin_key ?? '', category: row.category ?? '其他',
    origin: parseJsonObj(row.origin_json), reminder_meta: parseJsonObj(row.meta_json), ...(metaError === '' ? {} : { meta_error: metaError }),
  }
}

function validateCreateReminderInput(input) {
  const caseKey = str(input.caseId ?? input.case_id), title = str(input.title)
  if (caseKey === '') throw scheduleLinksError('案件 id 不能为空', 400)
  if (title === '') throw scheduleLinksError('提醒标题不能为空', 400)
  const dueAt = reminderDateValue(input.dueAt ?? input.due_at, 'due_at')
  const waitingOn = str(input.waitingOn ?? input.waiting_on), waitingSince = reminderDateValue(input.waitingSince ?? input.waiting_since, 'waiting_since')
  const sourceRef = str(input.sourceRef ?? input.source_ref), kind = str(input.kind)
  if (kind !== '' && !(kind in CASE_SCHEDULE_KINDS)) throw scheduleLinksError(`kind 必须是办案日程六类之一（${Object.entries(CASE_SCHEDULE_KINDS).map(([k, l]) => `${k}=${l}`).join('、')}）`, 400)
  const dueTypeExplicit = str(input.dueType ?? input.due_type)
  if (dueTypeExplicit !== '') {
    if (!CASE_SCHEDULE_DUE_TYPES.includes(dueTypeExplicit)) throw scheduleLinksError(`due_type 必须是 ${CASE_SCHEDULE_DUE_TYPES.join('|')} 之一`, 400)
    if (dueTypeExplicit === 'due_at' && dueAt === '') throw scheduleLinksError('due_type=due_at 需要提供 due_at；未定日不得占位', 400)
    if (dueTypeExplicit === 'waiting_on' && waitingOn === '') throw scheduleLinksError('due_type=waiting_on 需要提供 waiting_on（等谁）', 400)
    if (dueTypeExplicit === 'waiting_since' && waitingSince === '') throw scheduleLinksError('due_type=waiting_since 需要提供 waiting_since（从哪天起等）', 400)
  }
  const dueType = dueTypeExplicit || (dueAt ? 'due_at' : waitingOn ? 'waiting_on' : waitingSince ? 'waiting_since' : 'due_at')
  const stateRaw = str(input.state)
  if (stateRaw !== '' && !REMINDER_STATES.includes(stateRaw)) throw scheduleLinksError(`state 只能是 ${REMINDER_STATES.join('|')}（proposed=材料提取候选待确认）`, 400)
  const category = str(input.category) || '其他'
  if (!REMINDER_CATEGORIES.includes(category)) throw scheduleLinksError(`category 必须是提醒八类之一（${REMINDER_CATEGORIES.join('、')}）`, 400)
  const originInput = input.origin
  const originJson = originInput && typeof originInput === 'object' ? JSON.stringify({
    materialId: str(originInput.materialId),
    ...(Number.isFinite(Number(originInput.revision)) && originInput.revision !== null && originInput.revision !== '' ? { revision: Math.floor(Number(originInput.revision)) } : {}),
    ...(originInput.span === undefined || originInput.span === null ? {} : { span: originInput.span }),
  }) : null
  const minutesRaw = Number(input.remindMinutes ?? input.remind_minutes ?? 0)
  return {
    caseKey, title, dueAt, category, originJson, originKey: str(input.originKey ?? input.origin_key),
    remindMinutes: Number.isFinite(minutesRaw) && minutesRaw > 0 ? Math.floor(minutesRaw) : 0,
    metaJson: JSON.stringify({ kind: kind || 'other', due_type: dueType, source_ref: sourceRef, waiting_on: waitingOn, waiting_since: waitingSince, state: stateRaw || 'confirmed' }),
  }
}

async function linkTaskToCase(db, resolveSchedule, findLink, getLinkRow, caseId, scheduleId, title = '') {
  const caseKey = str(caseId), scheduleKey = str(scheduleId)
  if (caseKey === '') throw scheduleLinksError('案件 id 不能为空', 400)
  if (scheduleKey === '') throw scheduleLinksError('自动化任务 id 不能为空', 400)
  const existing = findLink(caseKey, scheduleKey)
  if (existing !== undefined) return { link: existing, created: false }
  const explicitTitle = str(title), schedule = resolveSchedule()
  let entry = null
  if (schedule !== null) {
    try { const items = Array.isArray((await schedule.list({ limit: 500 }))?.items) ? (await schedule.list({ limit: 500 })).items : []; entry = items.find((i) => String(i?.id ?? '') === scheduleKey) ?? null } catch { entry = null }
  }
  if (entry === null && explicitTitle === '') throw scheduleLinksError(`自动化任务不存在: ${scheduleKey}；如为手工关联，请提供 title（任务标题）`, 400)
  const resolvedTitle = entry ? (explicitTitle || str(entry.title) || scheduleKey) : explicitTitle
  const summary = entry ? summarize(entry.prompt) : '', status = entry ? str(entry.status) : 'manual', id = newId('link')
  try {
    db.prepare('INSERT INTO case_schedule_links (id, case_id, schedule_id, title, summary, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, caseKey, scheduleKey, resolvedTitle, summary, status, nowIso())
  } catch (error) {
    const raced = findLink(caseKey, scheduleKey)
    if (raced !== undefined) return { link: raced, created: false }
    throw error
  }
  return { link: getLinkRow(id), created: true }
}

function listReminderRows(db, input = {}) {
  const caseKey = str(input.caseId ?? input.case_id), includeDone = input.includeDone === true || input.include_done === true
  const includeProposed = input.includeProposed === true || input.include_proposed === true, groupBy = str(input.groupBy), category = str(input.category)
  if (groupBy !== '' && groupBy !== 'origin') throw scheduleLinksError("groupBy 只支持 'origin'（按 case_id+category+due_at 分组，组内保留各自 note/origin）", 400)
  if (category !== '' && !REMINDER_CATEGORIES.includes(category)) throw scheduleLinksError(`category 必须是提醒八类之一（${REMINDER_CATEGORIES.join('、')}）`, 400)
  const limit = Math.min(Math.max(Number(input.limit) || 100, 1), 500), clauses = [], params = []
  if (caseKey !== '') { clauses.push('case_id = ?'); params.push(caseKey) }
  if (!includeDone) clauses.push('done = 0')
  if (!includeProposed) clauses.push(NOT_PROPOSED_SQL)
  if (category !== '') { clauses.push('category = ?'); params.push(category) }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  const rows = db.prepare(`${REMINDER_SELECT} ${where} ORDER BY (due_at = '') ASC, due_at ASC, created_at ASC LIMIT ?`).all(...params, limit)
  if (groupBy !== 'origin') return rows.map(toReminder)
  const groups = [], index = new Map()
  for (const row of rows) {
    const r = toReminder(row), key = `${r.case_id}|${r.category}|${r.due_at}`
    if (!index.has(key)) { const g = { key, case_id: r.case_id, category: r.category, due_at: r.due_at, items: [] }; index.set(key, g); groups.push(g) }
    index.get(key).items.push(r)
  }
  return { grouped: true, groups }
}

function createReminderRow(db, getReminderRow, input = {}) {
  const v = validateCreateReminderInput(input)
  if (v.originKey !== '') {
    const existing = db.prepare(`${REMINDER_SELECT} WHERE origin_key = ?`).get(v.originKey)
    if (existing !== undefined) return toReminder(existing)
  }
  const id = newId('reminder')
  const insert = () => db.prepare(`INSERT INTO case_reminders (id, case_id, title, due_at, remind_minutes, note, done, legacy_id, created_at, case_meta_json, revision, origin_key, category, origin_json, meta_json)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1, ?, ?, ?, ?)`).run(
    id, v.caseKey, v.title.slice(0, 200), v.dueAt, v.remindMinutes, str(input.note).slice(0, 1000),
    str(input.legacyId ?? input.legacy_id), nowIso(), v.metaJson, v.originKey || null, v.category, v.originJson, null,
  )
  if (v.originKey === '') insert()
  else { try { insert() } catch (e) { const raced = db.prepare(`${REMINDER_SELECT} WHERE origin_key = ?`).get(v.originKey); if (raced !== undefined) return toReminder(raced); throw e } }
  return getReminderRow(id)
}

function updateReminderRow(db, getReminderRow, input = {}) {
  const reminderId = str(input.id ?? input.reminder_id ?? input.reminderId)
  if (reminderId === '') throw scheduleLinksError('缺少提醒 id', 400)
  const raw = db.prepare(`${REMINDER_SELECT} WHERE id = ?`).get(reminderId)
  if (raw === undefined) throw scheduleLinksError(`提醒不存在: ${reminderId}`, 404)
  const current = toReminder(raw), expected = Number(input.expectedRevision ?? input.expected_revision)
  if (!Number.isFinite(expected)) throw scheduleLinksError('更新需要 expectedRevision（当前记录 revision）', 400)
  if (expected !== current.revision) throw scheduleLinksError(`更新未生效：记录已被其他窗口修改（当前版本 ${current.revision}，请求版本 ${expected}），请重取后再更新`, 409)
  const title = input.title === undefined ? current.title : str(input.title)
  if (title === '') throw scheduleLinksError('提醒标题不能为空', 400)
  const dueAt = input.due_at === undefined && input.dueAt === undefined ? current.due_at : reminderDateValue(input.dueAt ?? input.due_at, 'due_at')
  const note = input.note === undefined ? current.note : str(input.note).slice(0, 1000)
  const category = str(input.category) || current.category
  if (!REMINDER_CATEGORIES.includes(category)) throw scheduleLinksError(`category 必须是提醒八类之一（${REMINDER_CATEGORIES.join('、')}）`, 400)
  const changed = db.prepare('UPDATE case_reminders SET title = ?, due_at = ?, note = ?, category = ?, revision = revision + 1 WHERE id = ? AND revision = ?').run(title.slice(0, 200), dueAt, note, category, reminderId, current.revision).changes
  if (changed === 0) throw scheduleLinksError('更新未生效：并发修改冲突，请重取后再更新', 409)
  return getReminderRow(reminderId)
}

function confirmReminderRow(db, getReminderRow, input = {}) {
  const reminderId = str(input.id ?? input.reminder_id ?? input.reminderId)
  if (reminderId === '') throw scheduleLinksError('缺少提醒 id', 400)
  const raw = db.prepare(`${REMINDER_SELECT} WHERE id = ?`).get(reminderId)
  if (raw === undefined) throw scheduleLinksError(`提醒不存在: ${reminderId}`, 404)
  const current = toReminder(raw), revision = Number(raw.revision ?? 0), expected = Number(input.expectedRevision ?? input.expected_revision)
  if (!Number.isFinite(expected)) throw scheduleLinksError('确认需要 expectedRevision（当前记录 revision）', 400)
  if (revision !== expected) throw scheduleLinksError(`确认未生效：记录已被其他窗口修改（当前版本 ${revision}，请求版本 ${expected}），请重取后再确认`, 409)
  if (current.meta.state !== 'proposed') return current
  if (current.meta.source_ref === '') throw scheduleLinksError('确认被拒绝：该候选缺少 source_ref 依据（真实文书/版本/段落或会话依据）；请补充依据或按用户明确授权直接登记', 400)
  const changed = db.prepare('UPDATE case_reminders SET case_meta_json = ?, revision = revision + 1 WHERE id = ? AND revision = ?').run(JSON.stringify({ ...current.meta, state: 'confirmed' }), reminderId, revision).changes
  if (changed === 0) throw scheduleLinksError('确认未生效：并发修改冲突，请重取后再确认', 409)
  return getReminderRow(reminderId)
}

export function createScheduleLinksService(db, resolveSchedule = () => null) {
  const getLinkRow = (id) => toLink(db.prepare(`${LINK_SELECT} WHERE id = ?`).get(str(id)))
  const findLink = (caseId, scheduleId) => toLink(db.prepare(`${LINK_SELECT} WHERE case_id = ? AND schedule_id = ?`).get(caseId, scheduleId))
  const getReminderRow = (id) => toReminder(db.prepare(`${REMINDER_SELECT} WHERE id = ?`).get(str(id)))
  const requireReminder = (id) => {
    const rid = str(id)
    if (rid === '') throw scheduleLinksError('缺少提醒 id', 400)
    const row = getReminderRow(rid)
    if (row === undefined) throw scheduleLinksError(`提醒不存在: ${rid}`, 404)
    return { rid, row }
  }
  return {
    async listScheduleTasks(input = {}) {
      const active = normalizeActive(input?.active), limit = Math.min(Math.max(Number(input?.limit) || 50, 1), 500), schedule = resolveSchedule()
      if (schedule === null) return { tasks: [], total: 0, active: active ?? null, error: '日程服务（ctx.schedule）不可用，无法读取原生自动化任务；可用 title 做手工关联' }
      try {
        const page = await schedule.list({ limit, ...(active === undefined ? {} : { active }) }), items = Array.isArray(page?.items) ? page.items : []
        return { tasks: items.map((e) => ({ id: String(e?.id ?? ''), title: str(e?.title), summary: summarize(e?.prompt), status: str(e?.status) })), total: Number(page?.total ?? items.length), active: active ?? null, error: '' }
      } catch (e) { return { tasks: [], total: 0, active: active ?? null, error: `读取日程服务失败: ${e instanceof Error ? e.message : String(e)}` } }
    },
    listLinks: (caseId = '') => (str(caseId) ? db.prepare(`${LINK_SELECT} WHERE case_id = ? ORDER BY created_at ASC, rowid ASC`).all(str(caseId)) : db.prepare(`${LINK_SELECT} ORDER BY created_at DESC, rowid DESC`).all()).map(toLink),
    link: (caseId, scheduleId, title = '') => linkTaskToCase(db, resolveSchedule, findLink, getLinkRow, caseId, scheduleId, title),
    unlink(id) {
      const linkId = str(id)
      if (linkId === '') throw scheduleLinksError('缺少关联 id', 400)
      if (getLinkRow(linkId) === undefined) throw scheduleLinksError(`关联不存在: ${linkId}`, 404)
      db.prepare('DELETE FROM case_schedule_links WHERE id = ?').run(linkId)
      return { ok: true, id: linkId }
    },
    listReminders: (input) => listReminderRows(db, input),
    createReminder: (input) => createReminderRow(db, getReminderRow, input),
    confirmReminder: (input) => confirmReminderRow(db, getReminderRow, input),
    getReminder: (id) => requireReminder(id).row,
    updateReminder: (input) => updateReminderRow(db, getReminderRow, input),
    undoComplete(id) { const { rid, row } = requireReminder(id); if (row.done) db.prepare('UPDATE case_reminders SET done = 0, revision = revision + 1 WHERE id = ?').run(rid); return getReminderRow(rid) },
    completeReminder(id) { const { rid, row } = requireReminder(id); if (!row.done) db.prepare('UPDATE case_reminders SET done = 1, revision = revision + 1 WHERE id = ?').run(rid); return getReminderRow(rid) },
    deleteReminder(id) { const { rid } = requireReminder(id); db.prepare('DELETE FROM case_reminders WHERE id = ?').run(rid); return { ok: true, id: rid } },
    upcomingReminders(input = {}) {
      const hours = Math.min(Math.max(Number(input.withinHours) || 72, 1), 24 * 30), caseKey = str(input.caseId)
      const clauses = ['done = 0', "due_at <> ''", NOT_PROPOSED_SQL], params = []
      if (caseKey !== '') { clauses.push('case_id = ?'); params.push(caseKey) }
      clauses.push('due_at <= ?'); params.push(new Date(Date.now() + hours * 3600 * 1000).toISOString())
      return db.prepare(`${REMINDER_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY due_at ASC LIMIT 200`).all(...params).map(toReminder)
    },
    stats() {
      const count = (sql) => Number(db.prepare(sql).get().n)
      return { links: count('SELECT COUNT(*) AS n FROM case_schedule_links'), cases: count('SELECT COUNT(DISTINCT case_id) AS n FROM case_schedule_links'), reminders: count(`SELECT COUNT(*) AS n FROM case_reminders WHERE ${NOT_PROPOSED_SQL}`), reminders_open: count(`SELECT COUNT(*) AS n FROM case_reminders WHERE done = 0 AND ${NOT_PROPOSED_SQL}`) }
    },
  }
}

export function createCaseScheduleMetaService(db, expireDateReminders = () => 0) {
  const getMeta = (caseId) => {
    const caseKey = str(caseId)
    if (caseKey === '') throw scheduleLinksError('案件 id 不能为空', 400)
    const row = db.prepare('SELECT case_id, meta_json, revision, origin FROM case_schedule_meta WHERE case_id = ?').get(caseKey)
    if (row === undefined) return { ok: true, caseId: caseKey, exists: false, meta: {}, revision: 0, origin: '', ruleVersion: '' }
    let meta = {}, metaError = ''
    try {
      const v = JSON.parse(row.meta_json)
      if (v && typeof v === 'object' && !Array.isArray(v)) meta = v
      else metaError = 'case_schedule_meta.meta_json 不是 JSON 对象'
    } catch { metaError = 'case_schedule_meta.meta_json 解析失败' }
    return { ok: true, caseId: caseKey, exists: true, meta, revision: Number(row.revision ?? 0), origin: row.origin ?? '', ruleVersion: str(meta.ruleVersion), ...(metaError === '' ? {} : { meta_error: metaError }) }
  }
  const saveMeta = (input = {}) => {
    const caseKey = str(input.caseId ?? input.case_id)
    if (caseKey === '') throw scheduleLinksError('案件 id 不能为空', 400)
    if (!input.meta || typeof input.meta !== 'object' || Array.isArray(input.meta)) throw scheduleLinksError('meta 须为对象（联系人/承办/自定义日期/规则版本等按原样透传）', 400)
    const dates = Array.isArray(input.meta.dates) ? input.meta.dates : []
    for (const item of dates) if (item && typeof item === 'object' && str(item.date) !== '') reminderDateValue(item.date, 'meta.dates[].date')
    const previous = getMeta(caseKey), expected = Number(input.expectedRevision ?? input.expected_revision ?? previous.revision)
    if (!Number.isFinite(expected) || expected !== previous.revision) throw scheduleLinksError(`保存未生效：管理信息已被其他窗口修改（当前版本 ${previous.revision}，请求版本 ${expected}），请重取后再保存`, 409)
    const origin = str(input.origin, previous.origin), newDates = new Set(dates.map((it) => (it && typeof it === 'object' ? str(it.date) : '')).filter(Boolean))
    const changedDates = [...new Set((Array.isArray(previous.meta.dates) ? previous.meta.dates : []).map((it) => (it && typeof it === 'object' ? str(it.date) : '')).filter((d) => d && !newDates.has(d)))]
    return withSavepoint(db, 'case_schedule_meta_save', () => {
      db.prepare('INSERT INTO case_schedule_meta(case_id, meta_json, revision, origin) VALUES (?, ?, 1, ?) ON CONFLICT(case_id) DO UPDATE SET meta_json = excluded.meta_json, revision = revision + 1, origin = excluded.origin').run(caseKey, JSON.stringify(input.meta), origin || null)
      const expired = changedDates.length > 0 ? Number(expireDateReminders(caseKey, changedDates)) : 0
      return { ...getMeta(caseKey), ...(changedDates.length > 0 ? { expiredUndelivered: expired, changedDates } : {}) }
    })
  }
  return { getMeta, saveMeta }
}
