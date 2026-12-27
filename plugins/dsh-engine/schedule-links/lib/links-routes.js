/** HTTP routes for @juscite/dsh-schedule-links (links, reminders, scheduled jobs, case meta, hearing overrides). */
import { REMINDER_CATEGORIES } from '../board.js'
import { clearHearingOverride, hearingRowSourceKey, setHearingOverride } from '../calendar.js'
import { prepareFromText } from '../scheduled-jobs.js'
import { SCHEDULE_API_PREFIX, json, scheduleLinksError, str, withSavepoint } from './shared.js'

const readBody = async (request) => (await request.json()) ?? {}

function registerLinkAndReminderRoutes(apiRoute, links) {
  apiRoute('/state', ['GET', 'HEAD'], async (request) => {
    const sp = new URL(request.url).searchParams, caseId = sp.get('caseId') ?? sp.get('case_id') ?? ''
    return json({ ok: true, caseId: str(caseId), links: links.listLinks(caseId), stats: links.stats() })
  })
  apiRoute('/tasks', ['GET', 'HEAD'], async (request) => {
    const sp = new URL(request.url).searchParams
    return json({ ok: true, ...(await links.listScheduleTasks({ active: sp.get('active') ?? undefined, limit: sp.get('limit') ?? undefined })) })
  })
  apiRoute('/link', ['POST'], async (request) => { const b = await readBody(request); return json({ ok: true, ...(await links.link(b.caseId ?? b.case_id, b.scheduleId ?? b.schedule_id, b.title)) }) })
  apiRoute('/unlink', ['POST'], async (request) => json(links.unlink((await readBody(request)).id)))
  apiRoute('/reminders', ['GET', 'HEAD'], async (request) => {
    const sp = new URL(request.url).searchParams
    const reminders = links.listReminders({
      caseId: sp.get('caseId') ?? sp.get('case_id') ?? '',
      includeDone: sp.get('includeDone') === '1' || sp.get('include_done') === '1',
      includeProposed: sp.get('includeProposed') === '1' || sp.get('include_proposed') === '1',
      ...(sp.get('category') ? { category: sp.get('category') } : {}),
      ...(sp.get('groupBy') ? { groupBy: sp.get('groupBy') } : {}),
      limit: sp.get('limit') ?? undefined,
    })
    return reminders?.grouped === true ? json({ ok: true, count: reminders.groups.length, groups: reminders.groups }) : json({ ok: true, count: reminders.length, reminders })
  })
  apiRoute('/reminders/upcoming', ['GET', 'HEAD'], async (request) => {
    const sp = new URL(request.url).searchParams
    const reminders = links.upcomingReminders({ withinHours: sp.get('withinHours') ?? undefined, caseId: sp.get('caseId') ?? '' })
    return json({ ok: true, count: reminders.length, reminders })
  })
  apiRoute('/reminders/create', ['POST'], async (request) => json({ ok: true, reminder: links.createReminder(await readBody(request)) }))
  apiRoute('/reminders/confirm', ['POST'], async (request) => json({ ok: true, reminder: links.confirmReminder(await readBody(request)) }))
  apiRoute('/reminders/done', ['POST'], async (request) => { const b = await readBody(request); return json({ ok: true, reminder: links.completeReminder(b.id ?? b.reminder_id) }) })
  apiRoute('/reminders/delete', ['POST'], async (request) => json(links.deleteReminder((await readBody(request)).id)))
  apiRoute('/reminders/item', ['GET', 'HEAD'], async (request) => json({ ok: true, reminder: links.getReminder(new URL(request.url).searchParams.get('id') ?? '') }))
  apiRoute('/reminders/update', ['POST'], async (request) => json({ ok: true, reminder: links.updateReminder(await readBody(request)) }))
  apiRoute('/reminders/undo', ['POST'], async (request) => { const b = await readBody(request); return json({ ok: true, reminder: links.undoComplete(b.id ?? b.reminder_id) }) })
  apiRoute('/reminders/categories', ['GET', 'HEAD'], () => json({ ok: true, categories: REMINDER_CATEGORIES }))
}

function registerJobAndMetaRoutes(apiRoute, { db, boardDb, links, scheduler, caseSchedule }) {
  apiRoute('/scheduled-jobs/list', ['GET', 'HEAD'], async (request) => {
    const sp = new URL(request.url).searchParams, active = sp.get('active')
    return json({ ok: true, ...scheduler.list({ limit: sp.get('limit') ?? undefined, ...(active === null ? {} : { active }) }) })
  })
  apiRoute('/scheduled-jobs/get', ['GET', 'HEAD'], async (request) => json({ ok: true, ...scheduler.get({ id: new URL(request.url).searchParams.get('id') ?? '' }) }))
  apiRoute('/scheduled-jobs/create', ['POST'], async (request) => json({ ok: true, ...scheduler.create(await readBody(request)) }))
  apiRoute('/scheduled-jobs/update', ['POST'], async (request) => json({ ok: true, ...scheduler.update(await readBody(request)) }))
  apiRoute('/scheduled-jobs/pause', ['POST'], async (request) => json({ ok: true, ...scheduler.pause(await readBody(request)) }))
  apiRoute('/scheduled-jobs/delete', ['POST'], async (request) => json({ ok: true, ...scheduler.delete(await readBody(request)) }))
  apiRoute('/scheduled-jobs/run', ['POST'], async (request) => json({ ok: true, ...(await scheduler.run(await readBody(request))) }))
  apiRoute('/scheduled-jobs/cancel-run', ['POST'], async (request) => json({ ok: true, ...(await scheduler.cancelRun(await readBody(request))) }))
  apiRoute('/scheduled-jobs/session/admit', ['POST'], async (request) => json(scheduler.admitSession(request)))
  apiRoute('/jobs/prepare-from-text', ['POST'], async (request) => {
    const body = await readBody(request), text = typeof body?.text === 'string' ? body.text : ''
    if (text.trim() === '') throw scheduleLinksError('缺少待解析文本 text；请输入一句带时间/范围/目标任务的话', 400)
    return json({ ok: true, ...prepareFromText(text, Date.now()) })
  })
  apiRoute('/case-schedule/meta', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') return json(caseSchedule.saveMeta(await readBody(request)))
    const sp = new URL(request.url).searchParams
    return json(caseSchedule.getMeta(sp.get('caseId') ?? sp.get('case_id') ?? ''))
  })
  apiRoute('/case-schedule/propose', ['POST'], async (request) => json({ ok: true, reminder: links.createReminder({ ...(await readBody(request)), state: 'proposed' }) }))
  apiRoute('/case-schedule/confirm', ['POST'], async (request) => {
    const body = await readBody(request)
    return json({ ok: true, reminder: withSavepoint(db, 'case_schedule_confirm', () => links.confirmReminder(body)) })
  })
  apiRoute('/hearings/override', ['POST'], async (request) => {
    const b = await readBody(request)
    return json(setHearingOverride(boardDb, String(b?.id ?? ''), { manualDate: b?.manualDate, manualDeleted: b?.manualDeleted === true }, typeof b?.expectedSourceKey === 'string' ? b.expectedSourceKey : undefined))
  })
  apiRoute('/hearings/clear-override', ['POST'], async (request) => json(clearHearingOverride(boardDb, String((await readBody(request))?.id ?? ''))))
  apiRoute('/hearings/overrides', ['GET', 'HEAD'], () => json({
    ok: true,
    items: boardDb.prepare("SELECT id, revision, hearing_json, source_key, manual_date, manual_deleted FROM schedule_event WHERE kind='hearing' ORDER BY start, id LIMIT 2000").all()
      .map((row) => ({ id: row.id, sourceKey: hearingRowSourceKey(row), manualDate: row.manual_date ?? null, manualDeleted: Number(row.manual_deleted ?? 0) === 1 })),
  }))
}

export function registerScheduleLinksRoutes(ctx, deps) {
  const apiRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `${SCHEDULE_API_PREFIX}${path}`, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try { return await handler(request) } catch (error) {
        return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, Number(error?.scheduleLinksStatus ?? error?.status) || 400)
      }
    },
  }), `juscite-schedule-links: ${SCHEDULE_API_PREFIX}${path}`)
  registerLinkAndReminderRoutes(apiRoute, deps.links)
  registerJobAndMetaRoutes(apiRoute, deps)
}
