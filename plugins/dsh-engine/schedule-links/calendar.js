/** Calendar adapters, hearing manual overrides, ICS parse/import/export, and calendar routes. */
import { randomUUID } from 'node:crypto'
import { BoardApiError, bumpCalendarVersion, createScheduleBoardService } from './board.js'
import { createCalendarConnections } from './lib/calendar-connections.js'
import { DAY_MS, addDays, atomicTx, isoDateTime, trueDate } from './lib/shared.js'

export { createCalendarConnections }

const fail = (code, message, status = 400) => { throw new BoardApiError(code, message, status) }
const CULTURE_RULE = '年支按子1至亥12，取农历月的绝对数（闰月沿同月数）与农历日；上卦=(年支+月+日)除8取余，下卦再加固定午时7除8取余；乾1兑2离3震4巽5坎6艮7坤8，余0作8；动爻同下卦总数除6取余，余0作6，自下向上变爻。'
const CULTURE_NOTICE = '卦象算法及传统历书宜忌只供民俗文化参考，不预测案件结果，不替代法院通知、法定期限或专业判断。'
const HEX_NAMES = ['乾', '兑', '离', '震', '巽', '坎', '艮', '坤']
const HEX_BITS = [7, 3, 5, 1, 6, 2, 4, 0]
const HEX_TABLE = [
  ['乾', '夬', '大有', '大壮', '小畜', '需', '大畜', '泰'], ['履', '兑', '睽', '归妹', '中孚', '节', '损', '临'],
  ['同人', '革', '离', '丰', '家人', '既济', '贲', '明夷'], ['无妄', '随', '噬嗑', '震', '益', '屯', '颐', '复'],
  ['姤', '大过', '鼎', '恒', '巽', '井', '蛊', '升'], ['讼', '困', '未济', '解', '涣', '坎', '蒙', '师'],
  ['遁', '咸', '旅', '小过', '渐', '蹇', '艮', '谦'], ['否', '萃', '晋', '豫', '观', '比', '剥', '坤'],
]

export function calendarCulture(date, Solar) {
  if (!trueDate(date)) fail('validation_error', '历法日期无效')
  const [year, month, day] = date.split('-').map(Number), lunar = Solar.fromYmd(year, month, day).getLunar()
  const sum = lunar.getYearZhiIndex() + 1 + Math.abs(lunar.getMonth()) + lunar.getDay()
  const upper = (sum % 8 || 8) - 1, lower = ((sum + 7) % 8 || 8) - 1, moving = (sum + 7) % 6 || 6
  const changed = (HEX_BITS[lower] | (HEX_BITS[upper] << 3)) ^ (1 << (moving - 1))
  return {
    date,
    lunar: { year: lunar.getYear(), month: lunar.getMonth(), day: lunar.getDay(), monthText: lunar.getMonthInChinese() + '月', dayText: lunar.getDayInChinese(), yearGanZhi: lunar.getYearInGanZhi(), zodiac: lunar.getYearShengXiao(), dayGanZhi: lunar.getDayInGanZhi() },
    hexagram: { name: HEX_TABLE[lower][upper], changedName: HEX_TABLE[HEX_BITS.indexOf(changed & 7)][HEX_BITS.indexOf(changed >> 3)], upper: HEX_NAMES[upper], lower: HEX_NAMES[lower], movingLine: moving },
    yi: lunar.getDayYi(), ji: lunar.getDayJi(), rule: CULTURE_RULE, disclaimer: CULTURE_NOTICE,
    source: { name: 'lunar-javascript 1.7.8（独立传统历书数据；不是法定节假日源）', url: 'https://github.com/6tail/lunar-javascript' },
  }
}

export function ensureHearingOverrideColumns(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(schedule_event)').all().map((row) => String(row.name)))
  for (const [col, type] of [['source_key', 'TEXT'], ['manual_date', 'TEXT'], ['manual_deleted', 'INTEGER NOT NULL DEFAULT 0']]) {
    if (!columns.has(col)) db.exec(`ALTER TABLE schedule_event ADD COLUMN ${col} ${type}`)
  }
}

export function hearingRowSourceKey(row) {
  let fields = {}
  try { fields = JSON.parse(row.hearing_json || '{}') } catch {}
  const externalId = typeof fields.registeredFromExternalId === 'string' && fields.registeredFromExternalId ? fields.registeredFromExternalId : null
  return externalId ? `external:${externalId}:${Number(fields.sourceReview?.externalRevision ?? -1)}` : `hearing:${row.id}:${Number(row.revision)}`
}

const manualOverrideDateOk = (v) => typeof v === 'string' && (trueDate(v) || (/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(v) && trueDate(v.slice(0, 10))))
const manualStartOf = (manualDate, previous) => (/^\d{4}-\d{2}-\d{2}T/.test(manualDate) ? manualDate + ':00+08:00' : manualDate + previous.slice(10))

export function setHearingOverride(db, hearingId, { manualDate = '', manualDeleted = false } = {}, expectedSourceKey) {
  const row = db.prepare("SELECT id,revision,hearing_json FROM schedule_event WHERE kind='hearing' AND id=?").get(hearingId)
  if (!row) fail('not_found', '庭期不存在，未写入人工覆盖', 404)
  const date = typeof manualDate === 'string' ? manualDate.trim() : ''
  if (!date && manualDeleted !== true) fail('validation_error', '请填写人工日期，或明确标记删除')
  if (date && !manualOverrideDateOk(date)) fail('validation_error', '人工日期须为真实日期（YYYY-MM-DD 或 YYYY-MM-DDTHH:mm）')
  const currentKey = hearingRowSourceKey(row)
  if (currentKey !== expectedSourceKey) fail('hearing_override_conflict', '该庭期的抽取来源已更新（来源键不符），本次覆盖未写入；请刷新后按当前来源核对重填', 409)
  db.prepare("UPDATE schedule_event SET source_key=?,manual_date=?,manual_deleted=?,revision=revision+1,updated_at=? WHERE kind='hearing' AND id=?")
    .run(expectedSourceKey, date === '' ? null : date, manualDeleted === true ? 1 : 0, Date.now(), hearingId)
  return { ok: true, hearingId, sourceKey: currentKey, manualDate: date === '' ? null : date, manualDeleted: manualDeleted === true }
}

export function clearHearingOverride(db, hearingId) {
  const row = db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND id=?").get(hearingId)
  if (!row) fail('not_found', '庭期不存在，未恢复源值', 404)
  db.prepare("UPDATE schedule_event SET source_key=NULL,manual_date=NULL,manual_deleted=0,revision=revision+1,updated_at=? WHERE kind='hearing' AND id=?").run(Date.now(), hearingId)
  return { ok: true, hearingId, restored: true }
}

export function createEvent(db, input) {
  const title = typeof input?.title === 'string' ? input.title.trim() : ''
  if (!title) fail('validation_error', 'event needs a non-empty string title')
  const start = typeof input?.start === 'string' ? input.start.trim() : ''
  if (!isoDateTime(start)) fail('validation_error', 'event start must be an ISO datetime string')
  const end = input?.end === undefined || input?.end === null ? undefined : typeof input.end === 'string' ? input.end.trim() : NaN
  if (end !== undefined && (typeof end !== 'string' || !isoDateTime(end))) fail('validation_error', 'event end must be an ISO datetime string')
  if (typeof end === 'string' && end < start) fail('validation_error', `event end ${end} < start ${start} (half-open segment convention; negative segment rejected)`)
  const remindLeadMinutes = input?.remindLeadMinutes
  if (remindLeadMinutes !== undefined && (typeof remindLeadMinutes !== 'number' || !Number.isFinite(remindLeadMinutes) || remindLeadMinutes < 0 || remindLeadMinutes > 1440)) {
    fail('validation_error', 'event remindLeadMinutes must be a number in [0, 1440]')
  }
  const channel = typeof input?.sourceChannel === 'string' ? input.sourceChannel.trim() : ''
  const pendingId = typeof input?.pendingId === 'string' ? input.pendingId.trim() : ''
  if (Boolean(channel) !== Boolean(pendingId)) fail('validation_error', '外部来源键需要 sourceChannel 与 pendingId 成对提供')
  const payload = { title, start, ...(typeof end === 'string' ? { end } : {}), ...(typeof remindLeadMinutes === 'number' ? { remindLeadMinutes } : {}) }
  return atomicTx(db, () => {
    if (channel && pendingId) {
      const key = `channel:${channel}:${pendingId}`
      const existing = db.prepare("SELECT id FROM schedule_event WHERE kind='event' AND source_key=?").get(key)
      if (existing) {
        const row = db.prepare("SELECT * FROM schedule_event WHERE id=? AND kind='event'").get(existing.id)
        return { ok: true, created: false, event: { id: row.id, title: row.title, start: row.start, end: row.end, remindLeadMinutes: row.remind_lead_minutes } }
      }
      const created = createScheduleBoardService(db).create(payload)
      db.prepare("UPDATE schedule_event SET source_key=? WHERE id=? AND kind='event'").run(key, created.id)
      return { ok: true, created: true, event: created }
    }
    return { ok: true, created: true, event: createScheduleBoardService(db).create(payload) }
  })
}

export function parseIcsPlan(text, sourceId = 'file-import', ICAL) {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > 2 * 1024 * 1024) fail('calendar_ics_invalid', 'ICS 须为不超过2MiB的UTF-8文本')
  let root
  try { root = new ICAL.Component(ICAL.parse(text)); if (root.name !== 'vcalendar') throw Error() } catch { fail('calendar_ics_invalid', '文件不是有效的 VCALENDAR；未导入任何记录') }
  const components = root.getAllSubcomponents('vevent')
  if (components.length > 2000) fail('calendar_ics_limit', '单次导入最多2000个VEVENT，请分批导入')
  const groups = new Map()
  for (const component of components) {
    const uid = component.getFirstPropertyValue('uid'), start = component.getFirstPropertyValue('dtstart')
    if (typeof uid !== 'string' || !uid || !start) fail('calendar_ics_invalid', '每项日程须有 UID 和 DTSTART，未导入任何记录')
    if (!groups.has(uid)) groups.set(uid, [])
    groups.get(uid).push(component)
  }
  const records = []
  for (const [uid, items] of groups) {
    const master = items.find((item) => !item.hasProperty('recurrence-id')) || items[0], event = new ICAL.Event(master)
    const calendar = new ICAL.Component(['vcalendar', [], []])
    calendar.updatePropertyWithValue('version', '2.0'); calendar.updatePropertyWithValue('prodid', '-//Juscite//Calendar//ZH-CN')
    for (const zone of root.getAllSubcomponents('vtimezone')) calendar.addSubcomponent(new ICAL.Component(zone.toJSON()))
    for (const item of items) calendar.addSubcomponent(new ICAL.Component(item.toJSON()))
    const startVal = master.getFirstPropertyValue('dtstart')
    records.push({
      uid, sourceId, title: event.summary || '未命名外部日程', start: event.startDate.toString(),
      allDay: Boolean(startVal?.isDate), timeZone: master.getFirstProperty('dtstart')?.getParameter('tzid') || (startVal?.isDate ? 'floating' : 'UTC'),
      hasRecurrence: master.hasProperty('rrule'), exceptionCount: items.filter((it) => it.hasProperty('recurrence-id')).length,
      status: event.component.getFirstPropertyValue('status') === 'CANCELLED' ? 'cancelled' : 'queued', json: JSON.stringify(calendar.toJSON()),
    })
  }
  return { records, groups }
}

function buildHearingComponent(ICAL, hearing) {
  const component = new ICAL.Component('vevent'), event = new ICAL.Event(component)
  event.uid = hearing.uid; event.summary = hearing.title; event.description = hearing.notes
  event.location = [hearing.court, hearing.courtroom].filter(Boolean).join(' · ')
  event.startDate = ICAL.Time.fromJSDate(new Date(hearing.start), true)
  event.endDate = ICAL.Time.fromJSDate(new Date(Date.parse(hearing.start) + 3600000), true)
  component.updatePropertyWithValue('dtstamp', ICAL.Time.fromJSDate(new Date(hearing.updatedAt), true))
  component.updatePropertyWithValue('sequence', hearing.revision)
  component.updatePropertyWithValue('status', hearing.status === 'cancelled' ? 'CANCELLED' : hearing.status === 'planned' ? 'TENTATIVE' : 'CONFIRMED')
  for (const key of ['type', 'date', 'time', 'status', 'court', 'courtroom', 'chiefJudge', 'judge', 'clerk', 'caseId', 'caseTitle', 'caseNo', 'parties']) {
    component.updatePropertyWithValue('x-juscite-' + key.toLowerCase(), hearing[key] || '')
  }
  return component
}

function attachScopedZones(ICAL, root, components) {
  for (const component of components) {
    for (const key of ['dtstart', 'dtend', 'recurrence-id']) {
      const property = component.getFirstProperty(key)
      const zone = property?.getParameter('tzid')
      if (!zone || zone === 'UTC') continue
      const definition = root.getAllSubcomponents('vtimezone').find((it) => it.getFirstPropertyValue('tzid') === zone)
      if (definition) property.getFirstValue().zone = new ICAL.Timezone({ component: definition })
      else if (['Asia/Shanghai', 'Asia/Taipei', 'Asia/Hong_Kong'].includes(zone)) {
        property.getFirstValue().zone = new ICAL.Timezone({ tzid: zone, component: new ICAL.Component(['vtimezone', [['tzid', {}, 'text', zone]], [['standard', [['dtstart', {}, 'date-time', '1970-01-01T00:00:00'], ['tzoffsetfrom', {}, 'utc-offset', '+08:00'], ['tzoffsetto', {}, 'utc-offset', '+08:00']], []]]]) })
      } else throw Error('unsupported_zone')
    }
  }
}

function expandExternalEvents(db, ICAL, from, to) {
  if (!trueDate(from) || !trueDate(to) || to < from || Date.parse(to) - Date.parse(from) > 370 * DAY_MS) fail('validation_error', '外部日程查询须为不超过371天的真实日期范围')
  const events = [], issues = [], minimum = Date.parse(from + 'T00:00:00+08:00'), maximum = Date.parse(addDays(to, 1) + 'T00:00:00+08:00')
  for (const row of db.prepare("SELECT * FROM schedule_event WHERE kind='external' AND status!='cancelled'").all()) {
    try {
      const root = new ICAL.Component(JSON.parse(row.calendar_json)), components = root.getAllSubcomponents('vevent')
      const master = components.find((it) => !it.hasProperty('recurrence-id')) || components[0], event = new ICAL.Event(master)
      for (const exc of components.filter((it) => it !== master)) event.relateException(new ICAL.Event(exc))
      attachScopedZones(ICAL, root, components)
      const iterator = event.iterator(); let count = 0, next
      while ((next = iterator.next())) {
        if (++count > 100000) { issues.push({ id: row.id, reason: 'recurrence_expansion_limit' }); break }
        const details = event.getOccurrenceDetails(next), start = details.startDate
        let date, time, instant
        if (start.isDate || start.zone.tzid === 'floating') {
          date = start.toString().slice(0, 10); time = start.isDate ? '' : start.toString().slice(11, 16)
          instant = Date.parse(date + 'T' + (time || '00:00') + ':00+08:00')
        } else {
          instant = start.toJSDate().getTime(); const local = new Date(instant + 8 * 3600000).toISOString()
          date = local.slice(0, 10); time = local.slice(11, 16)
        }
        if (instant >= maximum) break
        if (instant < minimum) continue
        if (events.length >= 5000) { issues.push({ id: row.id, reason: 'range_event_limit' }); break }
        const owned = db.prepare("SELECT id,title,start,hearing_json FROM schedule_event WHERE kind='hearing' AND ical_uid=?").get(row.ical_uid), notes = details.item.description || ''
        const ownedFields = owned ? JSON.parse(owned.hearing_json) : null
        if (owned && owned.start.slice(0, 10) === date && owned.start.slice(11, 16) === time && ((ownedFields.registeredFromExternalId === row.id && ownedFields.sourceReview.externalRevision === row.revision) || (owned.title === (details.item.summary || row.title) && ownedFields.notes === notes))) {
          if (!event.isRecurring()) break; continue
        }
        const registrationHint = {}
        for (const key of ['type', 'caseId', 'court', 'courtroom', 'chiefJudge', 'judge', 'clerk']) {
          const v = details.item.component.getFirstPropertyValue('x-juscite-' + key.toLowerCase())
          if (typeof v === 'string') registrationHint[key] = v
        }
        events.push({ id: row.id, revision: row.revision, occurrenceId: row.id + ':' + start.toString(), kind: 'external', title: details.item.summary || row.title, date, time, uid: row.ical_uid, sourceId: row.source_id, description: notes, location: details.item.location || '', status: row.status, registrationHint: { ...registrationHint, confirmedState: details.item.component.getFirstPropertyValue('x-juscite-status') || 'planned' }, requiresCourtNoticeConfirmation: true, legalMeaning: '未核对法院通知的外部日程' })
        if (!event.isRecurring()) break
      }
    } catch { issues.push({ id: row.id, reason: 'calendar_occurrence_unavailable' }) }
  }
  return { events, issues }
}

function exportIcsCalendar(db, hearings, ICAL, ids, cases) {
  const calendar = new ICAL.Component(['vcalendar', [], []])
  calendar.updatePropertyWithValue('version', '2.0'); calendar.updatePropertyWithValue('prodid', '-//Juscite//Calendar//ZH-CN'); calendar.updatePropertyWithValue('calscale', 'GREGORIAN')
  const hearingRows = (ids ? ids.map((id) => hearings.get(id)).filter(Boolean) : db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' ORDER BY start,id").all().map((r) => hearings.get(r.id)))
    .filter((v) => !cases || !v.caseId || Object.hasOwn(cases, v.caseId))
  const used = new Set(hearingRows.map((r) => r.uid)), zones = new Map()
  const overrides = new Map(db.prepare("SELECT id,manual_date,manual_deleted FROM schedule_event WHERE kind='hearing' AND (manual_deleted=1 OR manual_date IS NOT NULL)").all().map((r) => [r.id, r]))
  for (const h of hearingRows) {
    const ov = overrides.get(h.id)
    if (ov?.manual_deleted === 1) continue
    calendar.addSubcomponent(buildHearingComponent(ICAL, ov?.manual_date ? { ...h, start: manualStartOf(ov.manual_date, h.start) } : h))
  }
  if (!ids) {
    for (const row of db.prepare("SELECT ical_uid,calendar_json FROM schedule_event WHERE kind='external' ORDER BY start,id").all()) {
      if (used.has(row.ical_uid)) continue
      const source = new ICAL.Component(JSON.parse(row.calendar_json))
      for (const zone of source.getAllSubcomponents('vtimezone')) {
        const id = zone.getFirstPropertyValue('tzid'), def = JSON.stringify(zone.toJSON())
        if (zones.has(id) && zones.get(id) !== def) fail('calendar_timezone_conflict', '外部日历含同名不同定义的时区，请分来源导出', 409)
        if (!zones.has(id)) { zones.set(id, def); calendar.addSubcomponent(new ICAL.Component(zone.toJSON())) }
      }
      for (const child of source.getAllSubcomponents('vevent')) calendar.addSubcomponent(new ICAL.Component(child.toJSON()))
      used.add(row.ical_uid)
    }
  }
  return calendar.toString() + '\r\n'
}

export function createCalendarService({ db, hearings, ICAL, now = () => new Date() }) {
  const componentOf = (text) => {
    try { const v = new ICAL.Component(ICAL.parse(text)); if (v.name !== 'vcalendar') throw Error(); return v } catch { fail('calendar_ics_invalid', '文件不是有效的 VCALENDAR；未导入任何记录') }
  }
  const importIcs = (text, sourceId = 'file-import', replace = false) => {
    const { records, groups } = parseIcsPlan(text, sourceId, ICAL)
    return atomicTx(db, () => {
      let created = 0, updated = 0, removed = 0
      for (const r of records) {
        const old = db.prepare("SELECT id,status,calendar_json FROM schedule_event WHERE kind='external' AND source_id=? AND ical_uid=?").get(sourceId, r.uid), time = now().getTime()
        if (old) {
          if (old.calendar_json !== r.json || old.status !== r.status) {
            db.prepare("UPDATE schedule_event SET title=?,start=?,status=?,calendar_json=?,updated_at=?,revision=revision+1 WHERE id=? AND kind='external'").run(r.title, r.start, r.status, r.json, time, old.id)
            bumpCalendarVersion(db, { eventId: old.id, kind: 'external', deleted: r.status === 'cancelled' }); updated++
          }
        } else {
          const newId = 'ext_' + randomUUID()
          db.prepare("INSERT INTO schedule_event(id,title,start,remind_lead_minutes,created_at,updated_at,kind,status,source_id,ical_uid,calendar_json) VALUES(?,?,?,0,?,?,'external',?,?,?,?)").run(newId, r.title, r.start, time, time, r.status, sourceId, r.uid, r.json)
          bumpCalendarVersion(db, { eventId: newId, kind: 'external', deleted: false }); created++
        }
      }
      if (replace) {
        for (const row of db.prepare("SELECT id,ical_uid FROM schedule_event WHERE kind='external' AND source_id=? AND status!='cancelled'").all(sourceId)) {
          if (!groups.has(row.ical_uid)) {
            removed += Number(db.prepare("UPDATE schedule_event SET status='cancelled',revision=revision+1,updated_at=? WHERE id=?").run(now().getTime(), row.id).changes)
            bumpCalendarVersion(db, { eventId: row.id, kind: 'external', deleted: true })
          }
        }
      }
      return { ok: true, created, updated, removed, unchanged: records.length - created - updated, note: '已导入外部日程；未自动建立开庭或法定期限，请核对法院通知。' }
    })
  }
  return { importIcs, exportIcs: (ids, cases) => exportIcsCalendar(db, hearings, ICAL, ids, cases), external: (f, t) => expandExternalEvents(db, ICAL, f, t), componentOf, componentForHearing: (h) => buildHearingComponent(ICAL, h) }
}

export function mountCalendarFace(ctx, options) {
  const { db, hearings, boardRoute, readBody, ownerRead } = options
  ensureHearingOverrideColumns(db)
  let libraries, connections
  const deps = async () => (libraries ||= options.libraries ? Promise.resolve(options.libraries) : Promise.all([import('ical.js'), import('lunar-javascript')]).then(([ical, lunar]) => ({ ICAL: ical.default, Solar: (lunar.default || lunar).Solar })).catch(() => { libraries = null; fail('calendar_dependency_unavailable', '本机日历依赖尚未配置', 503) }))
  const calendar = async () => createCalendarService({ db, hearings, ...(await deps()), ...(options.now ? { now: options.now } : {}) })
  const connected = async () => (connections ||= createCalendarConnections({ db, hearings, calendar: await calendar(), dav: options.dav || await import('tsdav'), keychain: ctx.keychain, authorize: options.authorize || ((req, stepUp) => ownerRead('/v1/dsh/plugin-api/api/juscite-workspace/access/authorize', req, stepUp)), assertOutbound: (d) => ctx.connection.assertOutbound(d), ...(options.fetchRemote ? { fetch: options.fetchRemote } : {}) }))
  boardRoute('/calendar', ['GET', 'HEAD'], async (request) => {
    const q = new URL(request.url).searchParams, from = q.get('from'), to = q.get('to'), selected = q.get('selected') || from
    if (!trueDate(from) || !trueDate(to) || to < from || Date.parse(to) - Date.parse(from) > 62 * DAY_MS || !trueDate(selected)) fail('validation_error', '日历须指定不超过63天的有效范围和所选日期')
    const visible = await options.visible(request, ''), authorized = (v) => !v.caseId || Object.hasOwn(visible, v.caseId)
    const { Solar } = await deps(), service = await calendar(), rows = hearings.list({ from, to, status: 'all', pageSize: 500 }, visible), external = service.external(from, to)
    const allDeadlines = db.prepare("SELECT id,title,due_date date,case_id caseId,status FROM schedule_event WHERE kind='deadline' AND status='queued' AND due_date>=? AND due_date<=? ORDER BY due_date,id").all(from, to)
    let tasks = [], taskStatus = 'available'
    try { tasks = (await ownerRead('/v1/dsh/plugin-api/api/juscite-butler/tasks/calendar?' + new URLSearchParams({ from, to }), request)).tasks.map((r) => ({ ...r, kind: 'todo' })) } catch (e) { taskStatus = e.status === 401 || e.status === 403 ? 'authorization_required' : 'unavailable' }
    const calendars = []
    for (const year of new Set([from.slice(0, 4), to.slice(0, 4)])) {
      try { calendars.push(await ownerRead('/v1/juscite.deadline.law/calendar?year=' + year, request)) } catch { calendars.push({ year: Number(year), available: false, reason: '年度节假日尚不可用，未按空日历标记' }) }
    }
    const days = []; for (let d = from; d <= to; d = addDays(d, 1)) days.push({ date: d, lunar: calendarCulture(d, Solar).lunar })
    const hearingRows = db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND substr(start,1,10)>=? AND substr(start,1,10)<=? ORDER BY start,id").all(from, to).map((r) => hearings.get(r.id))
    const events = db.prepare("SELECT id,title,start FROM schedule_event WHERE kind='event' AND substr(start,1,10)>=? AND substr(start,1,10)<=? ORDER BY start,id").all(from, to).map((r) => ({ ...r, kind: 'event', date: r.start.slice(0, 10), time: r.start.slice(11, 16) }))
    return { ok: true, ...rows, hearings: hearingRows.filter(authorized), events, external: external.events, issues: external.issues, deadlines: allDeadlines.filter(authorized).map((r) => ({ ...r, kind: 'deadline' })), tasks, sourceStatus: { todo: taskStatus, hearing: 'available' }, days, calendars, culture: calendarCulture(selected, Solar), aggregationEnd: addDays(selected, 6) }
  })
  boardRoute('/ics/preview', ['POST'], async (request) => {
    const body = await readBody(request), { ICAL } = await deps(), sourceId = String(body?.sourceId || 'file-import')
    const { records } = parseIcsPlan(body?.text, sourceId, ICAL)
    const items = records.map((r) => {
      const sameSource = db.prepare("SELECT id FROM schedule_event WHERE kind='external' AND source_id=? AND ical_uid=?").get(sourceId, r.uid)
      const otherSource = db.prepare("SELECT id,source_id FROM schedule_event WHERE kind='external' AND source_id!=? AND ical_uid=?").get(sourceId, r.uid)
      return { uid: r.uid, sourceId, title: r.title, start: r.start, allDay: r.allDay, timeZone: r.timeZone, hasRecurrence: r.hasRecurrence, exceptionCount: r.exceptionCount, status: r.status, duplicateInSource: Boolean(sameSource), duplicateOtherSource: otherSource ? otherSource.source_id : null }
    })
    return { ok: true, preview: true, items, note: '预览零写入；仅导入勾选确认项，外部日程不会自动成为法定庭期。' }
  })
  boardRoute('/ics/import', ['POST'], async (request) => { const b = await readBody(request); return (await calendar()).importIcs(b?.text, b?.sourceId || 'file-import', b?.replace === true) })
  boardRoute('/events/confirm', ['POST'], async (request) => createEvent(db, await readBody(request)))
  boardRoute('/ics/export', ['GET', 'HEAD'], async (request) => ({ ok: true, fileName: 'juscite-calendar.ics', contentType: 'text/calendar; charset=utf-8', text: (await calendar()).exportIcs(null, await options.visible(request, 'hearing', null, true)) }))
  boardRoute('/calendars/status', ['GET', 'HEAD'], async (request) => (await connected()).status(request))
  for (const action of ['connect', 'select', 'disconnect', 'sync']) {
    boardRoute('/calendars/' + action, ['POST'], async (request) => (await connected())[action](await readBody(request), request))
  }
}
