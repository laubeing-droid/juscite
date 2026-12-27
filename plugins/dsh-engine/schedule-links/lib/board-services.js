/** Deadline service, hearing service, filter & conflict helpers for @juscite/dsh-schedule-links. */
import { randomUUID } from 'node:crypto'
import { loadYearPack } from '../calendar-data.js'
import { computeGenericRule } from '../period.js'
import { DAY_MS, atomicTx, dayKey, isoDateTime, trueDate } from './shared.js'

export const HEARING_TYPES = Object.freeze(['开庭', '谈话', '宣判', '庭前会议'])
export const HEARING_TRANSITIONS = Object.freeze({
  planned: ['confirmed', 'rescheduled', 'cancelled'],
  confirmed: ['held', 'rescheduled', 'cancelled'],
  held: ['confirmed'],
  rescheduled: ['planned', 'confirmed', 'cancelled'],
  cancelled: ['planned'],
})

export function addFilters(BoardApiError, terms, args, options, kind, cases) {
  const column = kind === 'deadline' ? 'due_date' : 'substr(start,1,10)'
  if (cases) { terms.push('(case_id IS NULL OR case_id IN (SELECT key FROM json_each(?)))'); args.push(JSON.stringify(cases)) }
  for (const [name, op] of [['from', '>='], ['to', '<=']]) {
    if (!options[name]) continue
    if (!trueDate(options[name]) || (options.from && options.to && options.from > options.to)) throw new BoardApiError('validation_error', '日期范围无效')
    terms.push(column + op + '?'); args.push(options[name])
  }
  if (options.assignee) { terms.push('assignee=?'); args.push(options.assignee) }
  if (options.type) {
    const types = options.type.split(',').map((v) => v.trim())
    if (types.some((v) => !v) || types.length > 32) throw new BoardApiError('validation_error', '类型列表无效')
    terms.push((kind === 'deadline' ? 'event_type' : "json_extract(hearing_json,'$.type')") + ' IN (SELECT value FROM json_each(?))')
    args.push(JSON.stringify(types))
  }
  if (options.q) {
    const fields = kind === 'deadline' ? ['title', 'description'] : ['title', ...['caseNo', 'parties', 'courtroom', 'chiefJudge', 'court', 'notes'].map((k) => `json_extract(hearing_json,'$.${k}')`)]
    const found = Object.entries(cases || {}).filter(([, v]) => [v.caseNo, v.title].some((t) => t?.includes(options.q))).map(([id]) => id)
    terms.push('(' + fields.map((k) => k + " LIKE ? ESCAPE '!'").join(' OR ') + ' OR case_id IN (SELECT value FROM json_each(?)))')
    args.push(...fields.map(() => '%' + options.q.replace(/[!_%]/g, '!$&') + '%'), JSON.stringify(found))
  }
}

const withCase = (v, cases) => { const r = cases?.[v.caseId]; return r ? { ...v, caseNo: r.caseNo || '', caseTitle: r.title || '' } : v }

function classifyEvent(BoardApiError, db, id, input, previous) {
  const assignee = input.assignee ?? input.principalId ?? previous?.assignee ?? ''
  const name = input.assigneeName ?? previous?.assigneeName ?? ''
  const type = input.type ?? previous?.type ?? input.computation?.rule?.name ?? '人工登记'
  if ([type, assignee, name].some((v) => typeof v !== 'string' || v.length > 200) || type.includes(',')) throw new BoardApiError('validation_error', '请填写有效的承办标识及类型')
  db.prepare('UPDATE schedule_event SET assignee=?,assignee_label=?,event_type=? WHERE id=?').run(assignee.trim(), assignee.trim() ? name.trim() : '', type.trim(), id)
}

export function spanOf(BoardApiError, start, end, minutes) {
  const day = trueDate(start)
  const stamp = (s) => Date.parse(trueDate(s) ? s + 'T00:00:00+08:00' : /T\d\d:\d\d(:\d\d)?$/.test(s) ? s + '+08:00' : s)
  if (!isoDateTime(start) || (end && !isoDateTime(end)) || (minutes != null && (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 10080))) {
    throw new BoardApiError('validation_error', '时间区间或预计分钟数无效')
  }
  const a = stamp(start), z = end ? stamp(end) : day ? a + DAY_MS : minutes ? a + minutes * 60000 : null
  if (z !== null && !(z > a)) throw new BoardApiError('validation_error', '结束须晚于开始')
  return { a, z, coverage: end || day ? 'exact' : minutes ? 'estimated' : 'incomplete' }
}

export function findScheduleConflicts(BoardApiError, db, input, cases) {
  if (!input || typeof input !== 'object') throw new BoardApiError('validation_error', '请提供日期或时间区间')
  const check = spanOf(BoardApiError, input.start || input.date + 'T' + input.time + ':00+08:00', input.end || input.actualEnd, input.estimatedMinutes)
  const rows = db.prepare("SELECT * FROM schedule_event WHERE kind IN ('hearing','event') AND status NOT IN ('cancelled','held') AND (?='' OR assignee=?) ORDER BY start,id").all(input.assignee || '', input.assignee || '')
  const items = []
  for (const row of rows) {
    if ((row.case_id && !Object.hasOwn(cases, row.case_id)) || row.id === input.excludeId || (input.kinds && !input.kinds.includes(row.kind))) continue
    const fields = JSON.parse(row.hearing_json || '{}')
    let interval
    try { interval = spanOf(BoardApiError, row.start, fields.actualEnd || row.end, fields.estimatedMinutes) } catch { interval = { a: Date.parse(row.start), z: null, coverage: 'incomplete' } }
    if ((interval.z !== null && interval.z <= check.a) || (check.z !== null && check.z <= interval.a)) continue
    items.push({ caseId: row.case_id, eventId: row.id, revision: row.revision, title: row.title, kind: row.kind, start: row.start, end: interval.z ? new Date(interval.z).toISOString() : null, coverage: interval.coverage, assignee: row.assignee })
  }
  return { ok: true, items, coverage: check.coverage, incomplete: check.coverage === 'incomplete' || items.some((v) => v.coverage === 'incomplete') }
}

async function calculateDeadline({ BoardApiError, readCalendarYear }, input, request) {
  if (!trueDate(input?.start)) throw new BoardApiError('validation_error', '起算日必须是真实日历日期')
  if (!trueDate(input.applicableOn)) throw new BoardApiError('validation_error', '请明确填写规则复核的适用时点')
  if (typeof input.rule?.law !== 'string' || !input.rule.law.trim()) throw new BoardApiError('deadline_rule_unknown', '缺少具体规则依据，不能自动给出法律期限', 409)
  const rule = Object.fromEntries(['name', 'cat', 'unit', 'n', 'from', 'skip', 'law', 'desc'].filter((k) => input.rule[k] !== undefined).map((k) => [k, input.rule[k]]))
  const country = input.country ?? 'CN', region = input.region === '' ? null : input.region ?? null
  const calendars = [], holidays = [], makeup = [], loaded = new Set(), needsCalendar = rule.unit === 'work_day' || rule.skip !== false, startYear = Number(input.start.slice(0, 4))
  const addYear = async (year) => {
    const value = await loadYearPack(country, region, year, (c, r, y) => readCalendarYear(c, r, y, request))
    if (value.reason === 'REGION_PACK_UNKNOWN') throw new BoardApiError('REGION_PACK_UNKNOWN', '国家或地区无相应日历包，不能替代', 409)
    if (value?.available !== true || value.year !== year || typeof value.calendar_version !== 'string' || !value.calendar_version || !Array.isArray(value.holidays) || !Array.isArray(value.makeup) || !value.source) {
      throw new BoardApiError('deadline_calendar_unknown', `${year} 年完整节假日数据不可用，不能按空日历推算`, 409)
    }
    for (const [kind, values] of [['holidays', holidays], ['makeup', makeup]]) {
      for (const row of value[kind]) {
        if (!trueDate(row.date) || Number(row.date.slice(0, 4)) !== year) throw new BoardApiError('deadline_calendar_unknown', '年度日历含不适用日期，已拒绝推算', 409)
        values.push(row.date)
      }
    }
    calendars.push({ year, country, region, version: value.calendar_version, source: value.source }); loaded.add(year)
  }
  if (needsCalendar) await addYear(startYear)
  let result
  for (;;) {
    try { result = computeGenericRule({ start: input.start, rule, holidays, makeup }) } catch (e) { if (e.status === 400) throw new BoardApiError(e.code, e.message); throw e }
    if (!trueDate(result.due)) throw new BoardApiError('validation_error', '计算结果超出支持的日期范围')
    const lastYear = Number(result.due.slice(0, 4))
    if (!needsCalendar || loaded.has(lastYear)) break
    for (let y = startYear; y <= lastYear; y++) if (!loaded.has(y)) await addYear(y)
  }
  return { input: { country, region, start: input.start, applicableOn: input.applicableOn, rule }, result, calendars, legalApplicabilityVerified: false, reviewRequired: true, applicability: '具体规则和起算事实须由经办人复核；本服务不自动认定法定期限。' }
}

function handleDeadlineOrigin(ctx, input, link, origin, originKey, dueDate) {
  const { BoardApiError, db, get, audit, now } = ctx
  if (input.id) throw new BoardApiError('conflict', '不能用候选覆盖已有记录', 409)
  if (origin.release) {
    const matches = db.prepare("SELECT id FROM schedule_event WHERE kind='deadline' AND case_id=? AND status!='cancelled' AND json_extract(origin_json,'$.assetKey')=?").all(link.caseId, origin.assetKey)
    if (!matches.length && input.releaseId) {
      const closed = get(input.releaseId)
      if (closed?.caseId === link.caseId && closed.status === 'cancelled' && closed.origin?.assetKey === origin.assetKey) return { ok: true, deadline: closed, preserved: true }
    }
    if (matches.length !== 1 || input.releaseId !== matches[0].id) throw new BoardApiError('review_required', '请核对唯一关联的保全记录及版本', 409)
    const before = get(matches[0].id)
    if (before.revision !== input.releaseRevision) throw new BoardApiError('conflict', '原保全已修改，请重读', 409)
    db.prepare("UPDATE schedule_event SET status='cancelled',revision=revision+1,updated_at=? WHERE id=?").run(now().getTime(), before.id)
    const deadline = get(before.id)
    audit('preservation.release', before.id, { before, after: deadline, origin, reason: '人工核对解除材料，仅取消提醒：' + origin.quote })
    return { ok: true, deadline, created: false }
  }
  const existing = db.prepare('SELECT id FROM schedule_event WHERE origin_key=?').get(originKey)
  if (!existing) return null
  const before = get(existing.id)
  if (origin.assetKey && before.origin?.revision !== origin.revision && before.status === 'queued'
    && !db.prepare("SELECT 1 FROM audit_events WHERE subject=? AND kind IN ('deadline.update','deadline.state','preservation.release')").get(existing.id)) {
    db.prepare('UPDATE schedule_event SET start=?,due_date=?,origin_json=?,revision=revision+1,updated_at=? WHERE id=?').run(dueDate, dueDate, JSON.stringify(origin), now().getTime(), existing.id)
    const deadline = get(existing.id)
    audit('preservation.reconfirm', existing.id, { before, after: deadline })
    return { ok: true, deadline, created: false }
  }
  return { ok: true, deadline: before, created: false, preserved: true }
}

async function saveDeadlineRow(ctx, input, request, origin) {
  const { BoardApiError, db, get, requireLink, audit, now, readCalendarYear } = ctx
  if (typeof input?.title !== 'string' || !input.title.trim()) throw new BoardApiError('validation_error', '期限标题不能为空')
  const link = await requireLink(input, request)
  let calculation = null, dueDate
  if (input.mode === 'computed') {
    if (input.reviewedInput && (input.reviewedInput.country !== (input.computation?.country ?? 'CN') || input.reviewedInput.region !== (input.computation?.region || null))) throw new BoardApiError('deadline_review_required', '地区变更，请重新预览', 409)
    calculation = await calculateDeadline({ BoardApiError, readCalendarYear }, input.computation, request)
    if (input.confirmed !== true || input.reviewedDue !== calculation.result.due || JSON.stringify(input.reviewedInput) !== JSON.stringify(calculation.input) || JSON.stringify(input.reviewedCalendars) !== JSON.stringify(calculation.calendars)) {
      throw new BoardApiError('deadline_review_required', '请重新核对当前计算结果和日历版本，再确认保存', 409)
    }
    dueDate = calculation.result.due
    calculation = { ...calculation, reviewRequired: false, confirmation: { confirmedAt: now().toISOString(), declaration: '用户已复核所填规则、起算事实和当前预览', legalApplicabilityCertified: false } }
  } else if (input.mode === 'manual') {
    if (!trueDate(input.dueDate)) throw new BoardApiError('validation_error', '登记日期必须是真实日历日期')
    dueDate = input.dueDate
  } else throw new BoardApiError('validation_error', '请选择人工登记或期间推算')
  return atomicTx(db, () => {
    const previous = input.id ? get(input.id) : undefined
    if (input.id && !previous) throw new BoardApiError('not_found', '期限不存在', 404)
    if (previous && input.expectedRevision !== previous.revision) throw new BoardApiError('conflict', '期限已被修改，请刷新后重新复核', 409)
    if (previous?.origin && previous.caseId !== link.caseId) throw new BoardApiError('conflict', '不得移动已绑定来源的期限', 409)
    const originKey = origin && JSON.stringify([link.caseId, origin.materialId, ...(origin.assetKey ? [origin.assetKey, origin.page, origin.segment, origin.occurrence] : [origin.revision, origin.page, origin.offset, origin.end])])
    if (origin) { const handled = handleDeadlineOrigin(ctx, input, link, origin, originKey, dueDate); if (handled) return handled }
    if (link.nodeId) {
      const existing = db.prepare("SELECT id FROM schedule_event WHERE kind='deadline' AND case_id=? AND node_id=?").get(link.caseId, link.nodeId)
      if (existing && existing.id !== previous?.id) {
        if (previous) throw new BoardApiError('conflict', '该程序节点已有期限，请打开原记录复核', 409)
        return { ok: true, deadline: get(existing.id), created: false, preserved: true }
      }
    }
    const id = previous?.id || 'dl_' + randomUUID(), time = now().getTime(), desc = typeof input.description === 'string' ? input.description : '', calcJson = calculation ? JSON.stringify(calculation) : null
    if (previous) db.prepare("UPDATE schedule_event SET title=?,start=?,due_date=?,case_id=?,node_id=?,description=?,calculation_json=?,revision=revision+1,updated_at=? WHERE id=? AND kind='deadline'").run(input.title.trim(), dueDate, dueDate, link.caseId, link.nodeId, desc, calcJson, time, id)
    else db.prepare("INSERT INTO schedule_event(id,title,start,remind_lead_minutes,created_at,updated_at,kind,case_id,node_id,status,due_date,description,calculation_json,revision) VALUES(?,?,?,0,?,?,'deadline',?,?,'queued',?,?,?,1)").run(id, input.title.trim(), dueDate, time, time, link.caseId, link.nodeId, dueDate, desc, calcJson)
    classifyEvent(BoardApiError, db, id, input, previous)
    if (origin) db.prepare('UPDATE schedule_event SET origin_json=?,origin_key=? WHERE id=?').run(JSON.stringify(origin), originKey, id)
    const deadline = get(id)
    audit(previous ? 'deadline.update' : 'deadline.create', id, { before: previous || null, after: deadline })
    return { ok: true, deadline, created: !previous }
  })
}

export function buildDeadlineService({ BoardApiError, bumpCalendarVersion }, db, { readCalendarYear, readCase, now = () => new Date() } = {}) {
  const get = (id) => {
    const row = db.prepare("SELECT * FROM schedule_event WHERE kind='deadline' AND id=?").get(id)
    return row ? {
      id: row.id, title: row.title, kind: 'deadline', caseId: row.case_id, nodeId: row.node_id,
      assignee: row.assignee, principalId: row.assignee, assigneeName: row.assignee_label, type: row.event_type,
      origin: JSON.parse(row.origin_json || 'null'), dueDate: row.due_date, status: row.status, description: row.description,
      calculation: row.calculation_json ? JSON.parse(row.calculation_json) : null, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at,
      remainingDays: row.status === 'queued' ? Math.round((Date.parse(row.due_date + 'T00:00:00Z') - Date.parse(dayKey(now()) + 'T00:00:00Z')) / DAY_MS) : null,
    } : undefined
  }
  const requireLink = async (input, request) => {
    const caseId = typeof input.caseId === 'string' && input.caseId.trim() ? input.caseId.trim() : null
    const nodeId = typeof input.nodeId === 'string' && input.nodeId.trim() ? input.nodeId.trim() : null
    if (nodeId && !caseId) throw new BoardApiError('validation_error', '程序节点必须指定所属案件')
    if (caseId) {
      const result = await readCase(caseId, request)
      if (result?.case?.id !== caseId) throw new BoardApiError('not_found', '关联案件不存在', 404)
      if (nodeId && !result.nodes?.some((n) => n.id === nodeId && n.caseId === caseId)) throw new BoardApiError('not_found', '该案件中不存在关联程序节点', 404)
    }
    return { caseId, nodeId }
  }
  const audit = (kind, id, payload) => {
    const version = bumpCalendarVersion(db, { eventId: id, kind, deleted: payload?.after?.status === 'cancelled' || payload?.deleted === true })
    db.prepare('INSERT INTO audit_events(id,kind,subject,payload_json,created_at) VALUES(?,?,?,?,?)').run('aud_' + randomUUID(), kind, id, JSON.stringify({ ...payload, version, deleted: payload?.after?.status === 'cancelled' || payload?.deleted === true }), now().getTime())
  }
  const ctx = { BoardApiError, db, get, requireLink, audit, now, readCalendarYear }
  return {
    get,
    async preview(input, request) { await requireLink(input, request); return calculateDeadline({ BoardApiError, readCalendarYear }, input, request) },
    list(options = {}, cases) {
      const terms = ["kind='deadline'"], args = [], today = dayKey(now())
      for (const [k, col] of [['caseId', 'case_id'], ['nodeId', 'node_id']]) if (options[k]) { terms.push(col + '=?'); args.push(options[k]) }
      if (options.status && options.status !== 'all') { terms.push('status=?'); args.push(options.status) } else if (!options.status) terms.push("status!='cancelled'")
      addFilters(BoardApiError, terms, args, options, 'deadline', cases)
      if (options.window === 'overdue') { terms.push("status='queued' AND due_date<?"); args.push(today) }
      if (options.window === 'seven') { terms.push("status='queued' AND due_date>=? AND due_date<=?"); args.push(today, new Date(Date.parse(today + 'T00:00:00Z') + 7 * DAY_MS).toISOString().slice(0, 10)) }
      const where = terms.join(' AND '), total = Number(db.prepare('SELECT COUNT(*) n FROM schedule_event WHERE ' + where).get(...args).n)
      const pageSize = Math.min(100, Math.max(1, Number(options.pageSize) || 20)), page = Math.max(1, Number(options.page) || 1)
      const ids = db.prepare(`SELECT id FROM schedule_event WHERE ${where} ORDER BY (status!='queued'),due_date,id LIMIT ? OFFSET ?`).all(...args, pageSize, (page - 1) * pageSize)
      return { ok: true, deadlines: ids.map((row) => withCase(get(row.id), cases)), total, page, pageSize, asOf: today }
    },
    save: (input, request, origin) => saveDeadlineRow(ctx, input, request, origin),
    state(input) {
      if (!['queued', 'done', 'cancelled'].includes(input?.status)) throw new BoardApiError('validation_error', '期限状态无效')
      return atomicTx(db, () => {
        const previous = get(input.id)
        if (!previous) throw new BoardApiError('not_found', '期限不存在', 404)
        if (input.expectedRevision !== previous.revision) throw new BoardApiError('conflict', '期限已被修改，请刷新后重试', 409)
        if (previous.status === input.status) return { ok: true, deadline: previous, changed: false }
        db.prepare("UPDATE schedule_event SET status=?,revision=revision+1,updated_at=? WHERE kind='deadline' AND id=?").run(input.status, now().getTime(), input.id)
        const deadline = get(input.id)
        audit('deadline.state', input.id, { before: previous, after: deadline })
        return { ok: true, deadline, changed: true }
      })
    },
    history: (id) => db.prepare('SELECT kind,payload_json,created_at FROM audit_events WHERE subject=? ORDER BY created_at,id').all(id).map((r) => ({ kind: r.kind, at: r.created_at, ...JSON.parse(r.payload_json) })),
  }
}

async function saveHearingRow({ BoardApiError, db, get, audit, readCase, now }, input, request) {
  if (!HEARING_TYPES.includes(input?.type) || !trueDate(input.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)) throw new BoardApiError('validation_error', '请填写四种庭期类型之一及真实日期、时分')
  if (input.caseId !== undefined && input.caseId !== null && typeof input.caseId !== 'string') throw new BoardApiError('validation_error', '关联案件标识无效')
  if (input.externalId !== undefined && (typeof input.externalId !== 'string' || !input.externalId || input.id)) throw new BoardApiError('validation_error', '外部日程只能经单独复核登记为庭期')
  if (input.externalId && (input.courtNoticeConfirmed !== true || (input.confirmedState && !Object.hasOwn(HEARING_TRANSITIONS, input.confirmedState)))) throw new BoardApiError('hearing_notice_review_required', '请先核对法院通知、关联案件、类型、时间与状态，再明确确认登记', 409)
  if (!input.externalId && input.confirmedState) throw new BoardApiError('validation_error', '初始确认状态仅用于已复核的外部日程登记')
  for (const key of ['court', 'courtroom', 'chiefJudge', 'judge', 'clerk', 'notes']) if (input[key] !== undefined && typeof input[key] !== 'string') throw new BoardApiError('validation_error', '庭期文本字段无效')
  const caseId = typeof input.caseId === 'string' && input.caseId.trim() ? input.caseId.trim() : null
  let source
  if (caseId) { source = await readCase(caseId, request); if (source?.case?.id !== caseId) throw new BoardApiError('not_found', '关联案件不存在', 404) }
  const actualEnd = input.actualEnd || null, estimatedMinutes = actualEnd ? null : input.estimatedMinutes ?? null
  const start = input.date + 'T' + input.time + ':00+08:00'
  spanOf(BoardApiError, start, actualEnd, estimatedMinutes)
  const fields = { actualEnd, estimatedMinutes, conflictNote: input.conflictNote || '', type: input.type, caseTitle: source?.case?.title || '', caseNo: source?.case?.caseNo || '', parties: source?.case?.party || '', court: input.court || '', courtroom: input.courtroom || '', chiefJudge: input.chiefJudge || '', judge: input.judge || '', clerk: input.clerk || '', notes: input.notes || '' }
  const title = (fields.caseTitle || '未关联案件') + ' · ' + fields.type
  return atomicTx(db, () => {
    const previous = input.id ? get(input.id) : undefined
    if (input.id && !previous) throw new BoardApiError('not_found', '庭期不存在', 404)
    if (previous && input.expectedRevision !== previous.revision) throw new BoardApiError('conflict', '庭期已被修改，请刷新后重试', 409)
    const external = input.externalId ? db.prepare("SELECT id,title,start,revision,ical_uid FROM schedule_event WHERE kind='external' AND id=?").get(input.externalId) : null
    if (input.externalId && (!external || external.revision !== input.externalRevision)) throw new BoardApiError('conflict', '外部日程已改变或不存在，请重新读取后核对', 409)
    if (external) {
      const existing = db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND ical_uid=?").get(external.ical_uid)
      if (existing) return { ok: true, hearing: get(existing.id), created: false, preserved: true }
      Object.assign(fields, { registeredFromExternalId: external.id, sourceReview: { externalRevision: external.revision, externalUid: external.ical_uid, externalTitle: external.title, externalStart: external.start, courtNoticeConfirmed: true, confirmedAt: now().toISOString() } })
    }
    if (previous?.registeredFromExternalId) Object.assign(fields, { registeredFromExternalId: previous.registeredFromExternalId, sourceReview: previous.sourceReview })
    const id = previous?.id || 'hr_' + randomUUID(), time = now().getTime(), state = previous && previous.start !== start ? 'rescheduled' : previous?.status || (external ? input.confirmedState || 'planned' : 'planned')
    if (previous) db.prepare("UPDATE schedule_event SET title=?,start=?,case_id=?,status=?,hearing_json=?,revision=revision+1,updated_at=? WHERE kind='hearing' AND id=?").run(title, start, caseId, state, JSON.stringify(fields), time, id)
    else db.prepare("INSERT INTO schedule_event(id,title,start,remind_lead_minutes,created_at,updated_at,kind,case_id,status,hearing_json,ical_uid) VALUES(?,?,?,0,?,?,'hearing',?,?,?,?)").run(id, title, start, time, time, caseId, state, JSON.stringify(fields), external?.ical_uid || id + '@juscite.local')
    classifyEvent(BoardApiError, db, id, input, previous)
    audit(previous ? 'hearing.update' : 'hearing.create', id, previous)
    return { ok: true, hearing: get(id), created: !previous }
  })
}

export function buildHearingService({ BoardApiError, bumpCalendarVersion }, db, { readCase, now = () => new Date() } = {}) {
  const get = (id) => {
    const row = db.prepare("SELECT * FROM schedule_event WHERE kind='hearing' AND id=?").get(id)
    if (!row) return undefined
    return {
      id: row.id, title: row.title, kind: 'hearing', caseId: row.case_id, date: row.start.slice(0, 10),
      assignee: row.assignee, principalId: row.assignee, assigneeName: row.assignee_label, time: row.start.slice(11, 16),
      start: row.start, status: row.status, ...JSON.parse(row.hearing_json), revision: row.revision, uid: row.ical_uid,
      createdAt: row.created_at, updatedAt: row.updated_at,
      countdownSeconds: ['planned', 'confirmed'].includes(row.status) ? Math.ceil((Date.parse(row.start) - now().getTime()) / 1000) : null,
    }
  }
  const audit = (kind, id, before) => {
    const after = get(id), deleted = after?.status === 'cancelled', version = bumpCalendarVersion(db, { eventId: id, kind, deleted })
    db.prepare('INSERT INTO audit_events VALUES(?,?,?,?,?)').run('aud_' + randomUUID(), kind, id, JSON.stringify({ before: before || null, after, version, deleted }), now().getTime())
  }
  return {
    get,
    list(options = {}, cases) {
      if (options.status && options.status !== 'all' && !Object.hasOwn(HEARING_TRANSITIONS, options.status)) throw new BoardApiError('validation_error', '庭期状态无效')
      const cols = { start: 'start', type: "json_extract(hearing_json,'$.type')", case: "json_extract(hearing_json,'$.caseTitle')", court: "json_extract(hearing_json,'$.court')", courtroom: "json_extract(hearing_json,'$.courtroom')", chiefJudge: "json_extract(hearing_json,'$.chiefJudge')", status: 'status', countdown: 'start', actions: 'updated_at' }
      if ((options.sort && !Object.hasOwn(cols, options.sort)) || (options.direction && !['asc', 'desc'].includes(options.direction))) throw new BoardApiError('validation_error', '庭期排序无效')
      for (const k of ['page', 'pageSize']) if (options[k] && (!Number.isSafeInteger(Number(options[k])) || Number(options[k]) <= 0)) throw new BoardApiError('validation_error', '庭期分页无效')
      for (const k of ['from', 'to']) if (options[k] && !trueDate(options[k])) throw new BoardApiError('validation_error', '日期范围无效')
      if (options.from && options.to && options.to < options.from) throw new BoardApiError('validation_error', '日期范围先后无效')
      const terms = ["kind='hearing'"], args = []
      if (options.caseId) { terms.push('case_id=?'); args.push(options.caseId) }
      if (options.status && options.status !== 'all') { terms.push('status=?'); args.push(options.status) } else if (!options.status) terms.push("status!='cancelled'")
      if (options.from) { terms.push('substr(start,1,10)>=?'); args.push(options.from) }
      if (options.to) { terms.push('substr(start,1,10)<=?'); args.push(options.to) }
      addFilters(BoardApiError, terms, args, options, 'hearing', cases)
      const where = terms.join(' AND '), total = Number(db.prepare('SELECT count(*) n FROM schedule_event WHERE ' + where).get(...args).n)
      const pageSize = Math.min(500, Math.max(1, Number(options.pageSize) || 50)), page = Math.max(1, Number(options.page) || 1)
      const ids = db.prepare(`SELECT id FROM schedule_event WHERE ${where} ORDER BY ${cols[options.sort] || 'start'} ${options.direction === 'desc' ? 'DESC' : 'ASC'},id LIMIT ? OFFSET ?`).all(...args, pageSize, (page - 1) * pageSize)
      const vis = cases ? ' AND (case_id IS NULL OR case_id IN (SELECT key FROM json_each(?)))' : '', params = cases ? [JSON.stringify(cases)] : []
      const count = Number(db.prepare("SELECT count(*) n FROM schedule_event WHERE kind='hearing'" + vis).get(...params).n)
      const near30 = Number(db.prepare("SELECT count(*) n FROM schedule_event WHERE kind='hearing' AND status IN ('planned','confirmed') AND julianday(start)>=julianday(?) AND julianday(start)<=julianday(?,'+30 days')" + vis).get(now().toISOString(), now().toISOString(), ...params).n)
      return { ok: true, hearings: ids.map((row) => withCase(get(row.id), cases)), total, page, pageSize, summary: { count, near30 }, asOf: now().toISOString(), timeZone: 'Asia/Shanghai' }
    },
    save: (input, request) => saveHearingRow({ BoardApiError, db, get, audit, readCase, now }, input, request),
    state(input) {
      if (typeof input?.id !== 'string' || !input.id || !Object.hasOwn(HEARING_TRANSITIONS, input.status)) throw new BoardApiError('validation_error', '请指定庭期及有效状态')
      return atomicTx(db, () => {
        const previous = get(input?.id)
        if (!previous) throw new BoardApiError('not_found', '庭期不存在', 404)
        if (input.expectedRevision !== previous.revision) throw new BoardApiError('conflict', '庭期已被修改，请刷新后重试', 409)
        if (input.status === previous.status) return { ok: true, hearing: previous, changed: false }
        if (!HEARING_TRANSITIONS[previous.status].includes(input.status)) throw new BoardApiError('hearing_state_invalid', '此状态变更不可直接进行，请按确认、开庭或改期事实操作', 409)
        db.prepare("UPDATE schedule_event SET status=?,revision=revision+1,updated_at=? WHERE kind='hearing' AND id=?").run(input.status, now().getTime(), input.id)
        audit('hearing.state', input.id, previous)
        return { ok: true, hearing: get(input.id), changed: true }
      })
    },
    history: (id) => db.prepare('SELECT kind,payload_json,created_at FROM audit_events WHERE subject=? ORDER BY created_at,id').all(id).map((r) => ({ kind: r.kind, at: r.created_at, ...JSON.parse(r.payload_json) })),
  }
}
