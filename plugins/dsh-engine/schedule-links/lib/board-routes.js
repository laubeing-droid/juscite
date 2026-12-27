/** HTTP route registrations for schedule-links board face. */
import { mountCalendarFace } from '../calendar.js'
import { scanner } from '../deadline-extract.js'
import { computeGenericRule } from '../period.js'
import { findScheduleConflicts } from './board-services.js'
import { DAY_MS, PLUGIN_API_PREFIX, SCHEDULE_API_PREFIX, dayKey, isoDateTime, json, trueDate } from './shared.js'

const leadMinutesOk = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1440

export async function boardOwnerRead(BoardApiError, config, request, path, stepUp = false, body) {
  let url
  try { url = new URL(path, config?.baseUrl || process.env.JUSCITE_RUNTIME_URL || request.url) } catch { throw new BoardApiError('capability_unavailable', '期限来源尚未就绪', 503) }
  if (url.protocol !== 'http:' || url.username || url.password || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new BoardApiError('capability_unavailable', '期限来源必须是本机运行时', 503)
  const token = process.env.JUSCITE_RUNTIME_TOKEN || '', cookie = request?.headers.get('cookie') || ''
  let response, value
  try {
    response = await fetch(url, {
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}), ...(cookie ? { cookie } : {}), ...(stepUp ? { 'x-juscite-step-up': '1' } : {}) },
      redirect: 'error', signal: AbortSignal.any([request.signal, AbortSignal.timeout(20000)]),
    })
  } catch { throw new BoardApiError('capability_unavailable', '期限来源暂不可读取', 503) }
  try { value = await response.json() } catch { throw new BoardApiError('capability_unavailable', '期限来源响应无法读取', 503) }
  if (response.status === 401 || response.status === 403) {
    throw new BoardApiError(value?.error === 'access_step_up_required' ? 'access_step_up_required' : 'access_login_required', value?.error === 'access_step_up_required' ? '请重新验证身份后继续日历操作' : '请先登录，再读取日程来源', response.status)
  }
  const reason = typeof value?.error === 'string' ? value.error : value?.error?.message || value?.message || ''
  if (!response.ok && path.startsWith('/v1/juscite.deadline.law/calendar') && reason.includes('HOLIDAY_YEAR_UNKNOWN')) {
    throw new BoardApiError('deadline_calendar_unknown', `${url.searchParams.get('year')} 年节假日数据尚未发布或未纳入当前拥有者，请补齐后重新预览`, 409)
  }
  if (!response.ok || value?.ok === false) throw new BoardApiError(response.status === 404 ? 'not_found' : 'capability_unavailable', '期限来源不可用；未作日期推测', [404, 409].includes(response.status) ? response.status : 503)
  return value
}

function handleCoverageQuery(BoardApiError, db, raw) {
  const ids = [...new Set((raw ?? '').split(',').map((v) => v.trim()).filter(Boolean))]
  if (!ids.length) throw new BoardApiError('validation_error', 'coverage needs at least one caseId', 400)
  if (ids.length > 500) throw new BoardApiError('validation_error', 'coverage caseIds 上限 500，请分批读取', 400)
  const rows = db.prepare(`SELECT case_id, kind, status, id FROM schedule_event WHERE case_id IN (${ids.map(() => '?').join(',')}) AND kind IN ('event','deadline','hearing')`).all(...ids)
  const byCase = new Map(ids.map((id) => [id, { caseId: id, deadline_open: 0, hearing_open: 0, event_open: 0, ids: [] }]))
  for (const row of rows) {
    const entry = byCase.get(row.case_id)
    if (!entry) continue
    const open = row.kind === 'hearing' ? ['planned', 'confirmed', 'rescheduled'].includes(row.status) : row.status === 'queued'
    if (!open) continue
    if (row.kind === 'deadline') entry.deadline_open += 1
    else if (row.kind === 'hearing') { entry.hearing_open += 1; entry.ids.push(row.id) }
    else entry.event_open += 1
  }
  return { ok: true, coverage: [...byCase.values()], scope: 'open=各 kind 真实状态闭集内的未销计数（期限/日程=queued，庭期=planned/confirmed/rescheduled）；只读，不推断任何法定期限。' }
}

function registerEventAndCoverageRoutes(boardRoute, h) {
  const { BoardApiError, db, board, bumpCalendarVersion, computeDeadline, remind, readBody, q, bodyId } = h
  boardRoute('/notification-sources', ['GET', 'HEAD'], () => ({
    ok: true, available: { deadline: true, hearing: true },
    deadline: db.prepare("SELECT id,title,start,case_id caseId,status,due_date due FROM schedule_event WHERE kind IN ('event','deadline') ORDER BY start,id").all(),
    hearing: db.prepare("SELECT id,title,start,case_id caseId,status FROM schedule_event WHERE kind='hearing' ORDER BY start,id").all(),
    partial: { deadline: { status: board.count() ? 'PARTIAL' : 'COMPLETE', legacy_schedule_dates: board.count(), note: '历史日程日期继续提醒，但未自动认定为法定期限。' } },
  }))
  boardRoute('/coverage', ['GET', 'HEAD'], (request) => handleCoverageQuery(BoardApiError, db, q(request, 'caseIds')))
  boardRoute('/events', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const b = await readBody(request)
      if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) throw new BoardApiError('validation_error', 'event needs a non-empty string title', 400)
      if (!isoDateTime(b.start)) throw new BoardApiError('validation_error', 'event start must be an ISO datetime string', 400)
      if (b.end !== undefined && b.end !== null && !isoDateTime(b.end)) throw new BoardApiError('validation_error', 'event end must be an ISO datetime string', 400)
      if (b.remindLeadMinutes !== undefined && !leadMinutesOk(b.remindLeadMinutes)) throw new BoardApiError('validation_error', 'event remindLeadMinutes must be a number in [0, 1440]', 400)
      const created = board.create({ title: b.title, start: b.start, ...(typeof b.end === 'string' ? { end: b.end } : {}), ...(typeof b.remindLeadMinutes === 'number' ? { remindLeadMinutes: b.remindLeadMinutes } : {}) })
      bumpCalendarVersion(db, { eventId: created.id, kind: 'event', deleted: false })
      return created
    }
    const events = board.list(q(request, 'limit') !== null ? { limit: Number(q(request, 'limit')) } : {})
    return { events, count: events.length }
  })
  boardRoute('/events/update', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object') throw new BoardApiError('validation_error', 'patch body must be an object', 400)
    if (b.title !== undefined && (typeof b.title !== 'string' || !b.title.trim())) throw new BoardApiError('validation_error', 'event title must be a non-empty string', 400)
    if (b.start !== undefined && !isoDateTime(b.start)) throw new BoardApiError('validation_error', 'event start must be an ISO datetime string', 400)
    if (b.remindLeadMinutes !== undefined && !leadMinutesOk(b.remindLeadMinutes)) throw new BoardApiError('validation_error', 'event remindLeadMinutes must be a number in [0, 1440]', 400)
    const id = bodyId(b, request)
    const updated = board.update(id, { ...(typeof b.title === 'string' ? { title: b.title } : {}), ...(typeof b.start === 'string' ? { start: b.start } : {}), ...(b.end === null || typeof b.end === 'string' ? { end: b.end } : {}), ...(typeof b.remindLeadMinutes === 'number' ? { remindLeadMinutes: b.remindLeadMinutes } : {}) })
    if (!updated) throw new BoardApiError('not_found', `schedule event not found: ${id}`, 404)
    bumpCalendarVersion(db, { eventId: updated.id, kind: 'event', deleted: false })
    return updated
  })
  boardRoute('/events/delete', ['POST'], async (request) => {
    const id = bodyId(await readBody(request), request)
    if (!board.remove(id)) throw new BoardApiError('not_found', `schedule event not found: ${id}`, 404)
    bumpCalendarVersion(db, { eventId: id, kind: 'event', deleted: true })
    return { deleted: id }
  })
  boardRoute('/events/remind', ['POST'], async (request) => {
    const id = bodyId(await readBody(request), request), ev = board.get(id)
    if (!ev) throw new BoardApiError('not_found', `schedule event not found: ${id}`, 404)
    return remind(ev)
  })
  boardRoute('/deadline', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      try { return { ok: true, result: computeGenericRule(await readBody(request)) } } catch (e) { if (e.status === 400) throw new BoardApiError(e.code, e.message, 400); throw e }
    }
    return computeDeadline(q(request, 'start') ?? '', Number(q(request, 'days')))
  })
}

async function handleDashboardQuery({ db, hearings, deps, visible }, request) {
  const allowed = JSON.stringify(await visible(request, '')), scope = ' AND (case_id IS NULL OR case_id IN (SELECT key FROM json_each(?)))'
  const now = deps.now ? deps.now() : new Date(), today = dayKey(now), end = new Date(Date.parse(today + 'T00:00:00Z') + 7 * DAY_MS).toISOString().slice(0, 10)
  const dc = db.prepare("SELECT count(*) total,SUM(status='queued') queued,SUM(status='done') done,SUM(status='cancelled') cancelled,SUM(status='queued' AND due_date<?) overdue,SUM(status='queued' AND due_date=?) today,SUM(status='queued' AND due_date>=? AND due_date<=?) near7 FROM schedule_event WHERE kind='deadline'" + scope).get(today, today, today, end, allowed)
  const next = (days) => db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND status IN ('planned','confirmed') AND julianday(start)>=julianday(?) AND julianday(start)<=julianday(?,'+'||?||' days')" + scope + ' ORDER BY start,id').all(now.toISOString(), now.toISOString(), days, allowed).map((r) => hearings.get(r.id))
  const week = db.prepare("SELECT id,title,due_date date,case_id caseId FROM schedule_event WHERE kind='deadline' AND status='queued' AND due_date>=? AND due_date<=?" + scope + ' ORDER BY due_date,id').all(today, end, allowed)
  return {
    ok: true, as_of: today, deadlines: Object.fromEntries(Object.entries(dc).map(([k, v]) => [k, Number(v || 0)])),
    hearing: { total: db.prepare("SELECT count(*) n FROM schedule_event WHERE kind='hearing'" + scope).get(allowed).n, near7: next(7).length, near14: next(14).length },
    week, excludedLegacyScheduleDates: Number(db.prepare("SELECT count(*) n FROM schedule_event WHERE kind='event'").get()?.n || 0),
    boundary: '期限仅计已登记或复核的期限；未分类历史日程不自动认定为法律期限。近期开庭按当前时刻至未来7/14天，状态须为计划中或已确认。',
  }
}

function registerDeadlineAndHearingRoutes(boardRoute, h) {
  const { BoardApiError, db, board, deadlines, hearings, scan, visible, requireExisting, readBody, q } = h
  boardRoute('/deadlines/extract/start', ['POST'], async (request) => scan.start(await readBody(request), request))
  boardRoute('/deadlines/extract/batch', ['POST'], async (request) => scan.batch(await readBody(request), request))
  boardRoute('/conflicts', ['POST'], async (request) => findScheduleConflicts(BoardApiError, db, await readBody(request), await visible(request, '')))
  boardRoute('/deadlines', ['GET', 'HEAD'], async (request) => {
    const opts = Object.fromEntries(new URL(request.url).searchParams)
    if (opts.status && !['all', 'queued', 'done', 'cancelled'].includes(opts.status)) throw new BoardApiError('validation_error', '期限状态筛选无效')
    if (opts.window && !['overdue', 'seven'].includes(opts.window)) throw new BoardApiError('validation_error', '期限窗口筛选无效')
    for (const k of ['page', 'pageSize']) if (opts[k] && (!Number.isSafeInteger(Number(opts[k])) || Number(opts[k]) <= 0)) throw new BoardApiError('validation_error', '期限分页无效')
    return deadlines.list(opts, await visible(request, 'deadline', opts.caseId, opts.export === '1'))
  })
  boardRoute('/deadlines/item', ['GET', 'HEAD'], async (request) => {
    const id = q(request, 'id'), deadline = deadlines.get(id), legacyEvent = deadline ? undefined : board.get(id)
    if ((!deadline && !legacyEvent) || (deadline && q(request, 'caseId') && deadline.caseId !== q(request, 'caseId'))) throw new BoardApiError('not_found', '所选案件中不存在此期限', 404)
    await requireExisting(deadline, request)
    if (deadline?.origin) {
      try { deadline.stale = (await scan.current(request, deadline.origin)) !== deadline.origin.quote } catch (e) { if (![404, 409].includes(e.status)) throw e; deadline.stale = true }
    }
    return { ok: true, ...(deadline ? { deadline, history: deadlines.history(id) } : { legacyEvent, note: '这是历史日程日期，尚未认定为法定期限。' }) }
  })
  boardRoute('/deadlines/preview', ['POST'], async (request) => ({ ok: true, calculation: await deadlines.preview(await readBody(request), request) }))
  boardRoute('/deadlines/save', ['POST'], async (request) => {
    const input = await readBody(request)
    if (input.id) await requireExisting(deadlines.get(input.id), request)
    const origin = await scan.confirm(input, request)
    request.signal.throwIfAborted()
    return deadlines.save(input, request, origin)
  })
  boardRoute('/deadlines/state', ['POST'], async (request) => { const input = await readBody(request); await requireExisting(deadlines.get(input.id), request); return deadlines.state(input) })
  boardRoute('/hearings', ['GET', 'HEAD'], async (request) => { const opts = Object.fromEntries(new URL(request.url).searchParams); return hearings.list(opts, await visible(request, 'hearing', null, opts.export === '1')) })
  boardRoute('/hearings/item', ['GET', 'HEAD'], async (request) => {
    const hearing = hearings.get(q(request, 'id'))
    await requireExisting(hearing, request)
    if (!hearing || (q(request, 'caseId') && q(request, 'caseId') !== hearing.caseId)) throw new BoardApiError('not_found', '所选案件中没有此庭期', 404)
    return { ok: true, hearing, history: hearings.history(hearing.id) }
  })
  boardRoute('/hearings/save', ['POST'], async (request) => {
    const input = await readBody(request)
    if (input.id) await requireExisting(hearings.get(input.id), request)
    if (input.reviewedConflicts !== undefined || input.actualEnd || input.estimatedMinutes) {
      const hits = findScheduleConflicts(BoardApiError, db, { date: input.date, time: input.time, actualEnd: input.actualEnd, estimatedMinutes: input.estimatedMinutes, assignee: input.assignee, excludeId: input.id }, await visible(request, ''))
      if ((hits.items.length || hits.incomplete) && (!input.conflictNote?.trim() || JSON.stringify(input.reviewedConflicts) !== JSON.stringify(hits.items))) {
        throw new BoardApiError('conflict_review_required', '请重新核对冲突和覆盖，说明后再登记', 409)
      }
    }
    return hearings.save(input, request)
  })
  boardRoute('/hearings/state', ['POST'], async (request) => { const input = await readBody(request); await requireExisting(hearings.get(input.id), request); return hearings.state(input) })
  boardRoute('/dashboard', ['GET', 'HEAD'], (request) => handleDashboardQuery(h, request))
}

function registerReminderAndFeedRoutes(ctx, boardRoute, h) {
  const { BoardApiError, db, deadlines, hearings, config, deps, visible, requireExisting, ownerRead, readBody, parseReminderCandidates, queryCalendarDelta, issueFeedToken, rotateFeedToken, revokeFeedToken, verifyFeedToken } = h
  boardRoute('/reminders/summary', ['GET', 'HEAD'], async (request) => {
    const allowed = JSON.stringify(await visible(request, ''))
    const rows = db.prepare("SELECT event_id, window_key, channel, status, queued_at, sent_at FROM reminder_delivery WHERE status != 'viewed' AND event_id NOT IN (SELECT id FROM schedule_event WHERE case_id IS NOT NULL AND case_id NOT IN (SELECT key FROM json_each(?))) ORDER BY queued_at, event_id, window_key").all(allowed)
    const byEvent = new Map()
    for (const row of rows) { if (!byEvent.has(row.event_id)) byEvent.set(row.event_id, { deadlineId: row.event_id, count: 0 }); byEvent.get(row.event_id).count += 1 }
    const list = [...byEvent.values()].map((e) => { const ev = db.prepare('SELECT id,title,start,case_id FROM schedule_event WHERE id=?').get(e.deadlineId); return { ...e, title: ev?.title ?? '', start: ev?.start ?? '', caseId: ev?.case_id ?? null } })
    return { ok: true, unviewedCount: rows.length, deadlineCount: list.length, deadlines: list }
  })
  boardRoute('/reminders/viewed', ['POST'], async (request) => {
    const body = await readBody(request), eventId = String(body?.eventId ?? '')
    if (eventId === '') throw new BoardApiError('validation_error', 'viewed needs a non-empty string eventId', 400)
    await requireExisting(deadlines.get(eventId) || hearings.get(eventId), request)
    const updated = typeof body?.channel === 'string' && body.channel !== ''
      ? db.prepare("UPDATE reminder_delivery SET status='viewed', viewed_at=? WHERE event_id=? AND channel=? AND status!='viewed'").run(Date.now(), eventId, body.channel)
      : db.prepare("UPDATE reminder_delivery SET status='viewed', viewed_at=? WHERE event_id=? AND status!='viewed'").run(Date.now(), eventId)
    return { ok: true, eventId, viewed: Number(updated.changes) }
  })
  boardRoute('/reminders/parse', ['POST'], async (request) => {
    const body = await readBody(request)
    if (typeof body?.text !== 'string' || body.text.trim() === '') throw new BoardApiError('validation_error', 'parse needs a non-empty string text', 400)
    const { candidates, unparsed } = parseReminderCandidates(body.text)
    const rows = db.prepare("SELECT id,title,start FROM schedule_event WHERE kind='event'").all()
    return {
      ok: true, unparsed,
      candidates: candidates.map((c) => {
        const hit = rows.find((r) => r.title === c.title && String(r.start).slice(0, 16) === c.date + 'T' + (c.time ?? '00:00'))
        return hit ? { ...c, confirmedEventId: hit.id } : c
      }),
    }
  })
  mountCalendarFace(ctx, { db, visible, hearings, deadlines, boardRoute, readBody, ownerRead, config, ...deps })
  boardRoute('/calendar/delta', ['GET', 'HEAD'], async (request) => {
    const p = new URL(request.url).searchParams, authorizedCaseIds = new Set(Object.keys((await visible(request, '')) || {}))
    return { ok: true, ...queryCalendarDelta(db, { from: p.get('from'), to: p.get('to'), afterVersion: p.get('afterVersion'), scopeKey: p.get('scopeKey') || 'default', lastScopeKey: p.get('lastScopeKey'), queryKey: p.get('queryKey') || '', lastQueryKey: p.get('lastQueryKey'), limit: p.get('limit') ? Number(p.get('limit')) : 200, authorizedCaseIds }) }
  })
  boardRoute('/calendar-feed/issue', ['POST'], async (req) => { const b = await readBody(req); return { ok: true, ...issueFeedToken(db, { owner: req.headers.get('x-juscite-principal') || 'local', scope: b?.scope || 'all', ttlDays: b?.ttlDays || 90 }) } })
  boardRoute('/calendar-feed/rotate', ['POST'], async (req) => { const b = await readBody(req); return { ok: true, ...rotateFeedToken(db, { owner: req.headers.get('x-juscite-principal') || 'local', scope: b?.scope || 'all', ttlDays: b?.ttlDays || 90 }) } })
  boardRoute('/calendar-feed/revoke', ['POST'], async (req) => ({ ok: true, ...revokeFeedToken(db, (await readBody(req))?.token) }))
  boardRoute('/calendar-feed/content', ['GET'], async (request) => {
    const p = new URL(request.url).searchParams, check = verifyFeedToken(db, p.get('token') || '', { requiredScope: p.get('scope') || null })
    if (!check.ok) return json({ ok: false, error: check.code }, check.status)
    const rows = db.prepare("SELECT * FROM schedule_event WHERE kind IN ('hearing','external') ORDER BY start, id").all()
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Juscite//CalendarFeed//ZH-CN', 'CALSCALE:GREGORIAN', 'X-JUSCITE-OFFLINE-NOTE:应用关闭时离线']
    for (const r of rows) {
      if (check.scope !== 'all' && r.case_id !== check.scope) continue
      const dt = String(r.start || '').replace(/[-:]/g, '').replace(/\+.*$/, '').slice(0, 15)
      lines.push('BEGIN:VEVENT', `UID:${r.ical_uid || `${r.id}@juscite.local`}`, `SUMMARY:${String(r.title || '').replace(/[\r\n]/g, ' ')}`, `DTSTART:${dt || '20260101T090000'}`, `SEQUENCE:${Number(r.revision || 1)}`, `STATUS:${r.status === 'cancelled' ? 'CANCELLED' : r.status === 'planned' ? 'TENTATIVE' : 'CONFIRMED'}`, 'END:VEVENT')
    }
    lines.push('END:VCALENDAR', '')
    return new Response(lines.join('\r\n'), { status: 200, headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-store' } })
  })
}

export function registerAllBoardRoutes(ctx, h) {
  const { BoardApiError, db, config, deps, ownerRead } = h
  const boardRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `${SCHEDULE_API_PREFIX}${path}`, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try {
        const res = await handler(request)
        return res instanceof Response ? res : json(res)
      } catch (error) {
        if (error instanceof BoardApiError) {
          if (error.code === 'invalid_request') return json({ ok: false, error: error.message, code: 'invalid_request', retryable: false, action: 'check_request' }, 400)
          return json({ code: error.code, message: error.message, ...(error.code.startsWith('access_') ? { error: error.code } : {}) }, error.status)
        }
        return json({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-schedule-links: ${SCHEDULE_API_PREFIX}${path}`)
  const readBody = async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') return undefined
    const text = await request.text()
    if (text === '') return undefined
    try { return JSON.parse(text) } catch { throw new BoardApiError('validation_error', 'request body must be valid JSON', 400) }
  }
  const q = (request, key) => new URL(request.url).searchParams.get(key)
  const bodyId = (body, request) => String(body?.id ?? q(request, 'id') ?? '')
  const read = (path, request, body) => boardOwnerRead(BoardApiError, config, request, path, false, body)
  const authorize = async (caseId, request, action) => {
    if (!caseId || typeof caseId !== 'string') throw new BoardApiError('validation_error', '请选择案件')
    const grant = await read(`${PLUGIN_API_PREFIX}/api/juscite-cases/access/check`, request, { caseId, resourceId: caseId, resourceType: 'case', action })
    if (!grant.allowed || grant.caseId !== caseId) throw new BoardApiError('forbidden', '当前案件权限不足', 403)
    if (process.env.JUSCITE_TEAM_MODE !== '1') return 'local'
    const prefs = await read(`${PLUGIN_API_PREFIX}/api/juscite-workspace/team/prefs`, request)
    if (!prefs.principalId || !prefs.organizationId) throw new BoardApiError('forbidden', '团队身份不可用', 403)
    return JSON.stringify([prefs.organizationId, prefs.principalId])
  }
  const scan = scanner(db, { fail: (c, m, s = 400) => new BoardApiError(c, m, s), read, authorize, validDate: trueDate, complete: (i) => ctx.modelText.complete(i) })
  ctx.effect(() => () => scan.stop())
  const sourceCase = deps.readCase || ((id, request) => ownerRead(`${PLUGIN_API_PREFIX}/api/juscite-cases/workbench/case?id=${encodeURIComponent(id)}`, request))
  const visible = async (request, kind, only, exporting = false) => {
    const cases = Object.create(null)
    for (const { id } of db.prepare("SELECT DISTINCT case_id id FROM schedule_event WHERE case_id IS NOT NULL AND (?='' OR kind=?) AND (?='' OR case_id=?)").all(kind, kind, only || '', only || '')) {
      try {
        const res = await sourceCase(id, request)
        if (res?.case?.id !== id) continue
        if (exporting) await authorize(id, request, 'export')
        cases[id] = { title: res.case.title, caseNo: res.case.caseNo }
      } catch (e) { if (![403, 404].includes(e.status)) throw e }
    }
    return cases
  }
  const requireExisting = async (item, request) => {
    if (item?.caseId && (await sourceCase(item.caseId, request))?.case?.id !== item.caseId) throw new BoardApiError('not_found', '记录不可用', 404)
  }
  const all = { ...h, readBody, q, bodyId, scan, visible, requireExisting }
  registerEventAndCoverageRoutes(boardRoute, all)
  registerDeadlineAndHearingRoutes(boardRoute, all)
  registerReminderAndFeedRoutes(ctx, boardRoute, all)
}
