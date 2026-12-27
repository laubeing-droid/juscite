/** External calendar connections (ICS / CalDAV / Google / Feishu CLI) stored in host keychain. */
import { randomUUID } from 'node:crypto'
import { BoardApiError } from '../board.js'
import { fetchCalendarEvents } from '../feishu.js'
import { addDays } from './shared.js'

const fail = (code, message, status = 400) => { throw new BoardApiError(code, message, status) }
const ALLOWED_KINDS = ['ics', 'caldav', 'google', 'feishu-cli']

function urlOf(raw, record) {
  let url
  try { url = new URL(raw, record?.url) } catch { fail('calendar_url_invalid', '日历地址无效') }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash) fail('calendar_url_invalid', '仅接受没有内嵌账号和片段的 HTTP(S) 地址')
  if (record?.password && url.protocol !== 'https:') fail('calendar_https_required', '使用应用密码的日历必须采用 HTTPS')
  if (record && url.origin !== new URL(record.url).origin) fail('calendar_cross_origin', '服务要求另一主机；请核对最终账户或集合地址后重新连接', 409)
  return url
}

const authHeaders = (record) => (record.username || record.password
  ? { authorization: 'Basic ' + Buffer.from(record.username + ':' + record.password).toString('base64') } : {})

const publicRecord = (record) => ({
  id: record.id, kind: record.kind, name: record.name, configured: true,
  calendars: record.calendars.map((row) => ({ id: row.id, name: row.name, selected: row.selected, defaultWrite: row.id === record.defaultId })),
  lastSync: record.lastSync || null,
})

function makeTransport(env, record) {
  return async (input, init = {}) => {
    const url = urlOf(typeof input === 'string' ? input : input.url || String(input), record)
    try { if (typeof env.assertOutbound !== 'function') throw Error(); env.assertOutbound(url.hostname) } catch {
      fail('calendar_outbound_denied', '隐私模式或出站策略拒绝日历联网，未发送日历请求', 403)
    }
    let response
    try {
      response = await env.fetchRemote(url.href, {
        ...init, headers: { ...authHeaders(record), ...Object.fromEntries(new Headers(init.headers)) },
        redirect: 'error', signal: AbortSignal.timeout(20000),
      })
    } catch { fail('calendar_network_unavailable', '日历服务暂不可连接；未跟随重定向', 503) }
    if (response.status === 401 || response.status === 403) fail('calendar_remote_auth_failed', '日历服务拒绝了所填授权，请核对应用专用密码', 409)
    const chunks = []; let bytes = 0
    if (response.body) {
      for await (const chunk of response.body) {
        bytes += chunk.length
        if (bytes > 8 * 1024 * 1024) fail('calendar_response_limit', '远端日历响应超过8MiB，请缩小所选日历范围', 413)
        chunks.push(chunk)
      }
    }
    return new Response([204, 205, 304].includes(response.status) ? null : Buffer.concat(chunks), { status: response.status, statusText: response.statusText, headers: response.headers })
  }
}

async function davRead(env, record, url, props, depth = '0') {
  let values
  try { values = await env.dav.propfind({ url: urlOf(url, record).href, props, depth, headers: authHeaders(record), fetch: makeTransport(env, record) }) } catch (error) {
    if (error instanceof BoardApiError) throw error
    fail('calendar_discovery_failed', '日历账户发现未完成，未保存凭据', 409)
  }
  if (!Array.isArray(values) || values.some((row) => !row.ok)) fail('calendar_discovery_failed', '日历账户未返回有效发现结果', 409)
  return values
}

async function discoverCalendars(env, record) {
  const root = (await davRead(env, record, record.url, { 'd:current-user-principal': {}, 'd:resourcetype': {}, 'd:displayname': {} }))[0]
  if (Object.hasOwn(root.props?.resourcetype || {}, 'calendar')) {
    return [{ id: 'cal_' + randomUUID(), name: String(root.props.displayname || record.name), url: urlOf(root.href || record.url, record).href, selected: true }]
  }
  const principal = root.props?.currentUserPrincipal?.href
  if (typeof principal !== 'string' || !principal) fail('calendar_discovery_failed', '账户未返回用户主体，请填写已核对的账户或日历集合地址', 409)
  const homes = await davRead(env, record, urlOf(principal, record).href, { 'c:calendar-home-set': {} })
  const home = homes[0]?.props?.calendarHomeSet?.href
  if (typeof home !== 'string' || !home) fail('calendar_discovery_failed', '账户未返回日历目录', 409)
  const rows = await davRead(env, record, urlOf(home, record).href, { 'd:displayname': {}, 'd:resourcetype': {}, 'c:supported-calendar-component-set': {} }, '1')
  return rows.filter((r) => Object.hasOwn(r.props?.resourcetype || {}, 'calendar'))
    .map((r) => ({ id: 'cal_' + randomUUID(), name: typeof r.props.displayname === 'string' ? r.props.displayname : '未命名日历', url: urlOf(r.href, record).href, selected: false }))
}

function remoteDate(item) {
  const start = item.component.getFirstPropertyValue('dtstart')
  if (!start || start.isDate || item.component.hasProperty('rrule') || item.component.getFirstProperty('dtstart').getParameter('tzid')) {
    fail('calendar_remote_review_required', '远端庭期的全天、重复或时区规则须先在本机核对，未自动改庭期', 409)
  }
  const text = start.zone.tzid === 'floating' ? start.toString() : new Date(start.toJSDate().getTime() + 8 * 3600000).toISOString()
  return { date: text.slice(0, 10), time: text.slice(11, 16), notes: item.component.getFirstPropertyValue('description') || '' }
}

async function syncOneCalDavCollection(env, record, records, selected, request, stats) {
  const transport = makeTransport(env, record)
  let rows
  try {
    rows = await env.dav.calendarQuery({
      url: selected.url, props: { 'd:getetag': {}, 'c:calendar-data': {} },
      filters: { 'c:comp-filter': { _attributes: { name: 'VCALENDAR' }, 'c:comp-filter': { _attributes: { name: 'VEVENT' } } } },
      depth: '1', headers: authHeaders(record), fetch: transport,
    })
  } catch (e) { if (e instanceof BoardApiError) throw e; fail('calendar_sync_failed', '日历读取未完成；已有本机记录保留', 409) }
  if (!Array.isArray(rows) || rows.some((r) => !r.ok)) fail('calendar_sync_failed', '远端返回不完整日程，未按删除处理', 409)
  const remote = new Map()
  for (const row of rows) {
    const text = row.props?.calendarData
    if (typeof text !== 'string') fail('calendar_sync_failed', '远端缺少日程正文，未按删除处理', 409)
    const root = env.calendar.componentOf(text), master = root.getAllSubcomponents('vevent').find((it) => !it.hasProperty('recurrence-id'))
    if (!master) continue
    const uid = master.getFirstPropertyValue('uid')
    if (remote.has(uid)) fail('calendar_remote_uid_conflict', '远端 UID 重复，未覆盖本机记录', 409)
    remote.set(uid, { uid, component: master, text, url: urlOf(row.href, record).href, etag: row.props?.getetag || '' })
  }
  for (const item of remote.values()) {
    const local = env.db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND ical_uid=?").get(item.uid)
    const hearing = local ? env.hearings.get(local.id) : null, baseline = record.state[item.uid]
    if (!hearing) { const r = env.calendar.importIcs(item.text, selected.id); stats.imported += r.created + r.updated; continue }
    if (baseline && baseline.calendarId !== selected.id) continue
    if (!item.etag) { stats.conflicts.push({ id: hearing.id, reason: 'etag_unavailable' }); continue }
    if (!baseline) {
      const f = remoteDate(item)
      if (f.date === hearing.date && f.time === hearing.time && f.notes === hearing.notes) { record.state[item.uid] = { calendarId: selected.id, url: item.url, etag: item.etag, revision: hearing.revision }; continue }
      stats.conflicts.push({ id: hearing.id, reason: 'no_synchronization_baseline' }); continue
    }
    const localChanged = baseline.revision !== hearing.revision, remoteChanged = baseline.etag !== item.etag
    if (localChanged && remoteChanged) { stats.conflicts.push({ id: hearing.id, reason: 'both_changed' }); continue }
    if (remoteChanged) {
      try {
        let res = await env.hearings.save({ ...hearing, ...remoteDate(item), expectedRevision: hearing.revision }, request)
        if (item.component.getFirstPropertyValue('status') === 'CANCELLED' && res.hearing.status !== 'cancelled') res = env.hearings.state({ id: hearing.id, status: 'cancelled', expectedRevision: res.hearing.revision })
        baseline.revision = res.hearing.revision; baseline.etag = item.etag; baseline.url = item.url; stats.pulled++
      } catch (e) { if (e instanceof BoardApiError && e.status === 409) { stats.conflicts.push({ id: hearing.id, reason: e.code }); continue } throw e }
    } else if (localChanged) {
      const res = await transport(item.url, { method: 'PUT', headers: { 'content-type': 'text/calendar; charset=utf-8', 'if-match': item.etag }, body: env.calendar.exportIcs([hearing.id]) })
      if (res.status === 412) { stats.conflicts.push({ id: hearing.id, reason: 'remote_changed_during_write' }); continue }
      if (!res.ok) fail('calendar_write_failed', '远端日历写入未完成，本机庭期保留', 409)
      baseline.revision = hearing.revision; baseline.etag = res.headers.get('etag') || ''; stats.pushed++
    }
  }
  await reconcileCalDavRemovalsAndPushes(env, record, records, selected, remote, transport, stats)
}

async function reconcileCalDavRemovalsAndPushes(env, record, records, selected, remote, transport, stats) {
  for (const [uid, baseline] of Object.entries(record.state).filter(([, s]) => s.calendarId === selected.id && !s.deleted)) {
    if (remote.has(uid)) continue
    const local = env.db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND ical_uid=?").get(uid), hearing = local ? env.hearings.get(local.id) : null
    if (!hearing) { baseline.deleted = true; continue }
    if (hearing.revision !== baseline.revision) { stats.conflicts.push({ id: hearing.id, reason: 'remote_deleted_local_changed' }); continue }
    if (hearing.status !== 'cancelled') {
      try { baseline.revision = env.hearings.state({ id: hearing.id, status: 'cancelled', expectedRevision: hearing.revision }).hearing.revision; stats.pulled++ } catch {
        stats.conflicts.push({ id: hearing.id, reason: 'remote_delete_requires_review' }); continue
      }
    }
    baseline.deleted = true
  }
  if (selected.id === record.defaultId) {
    for (const row of env.db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND status!='cancelled' ORDER BY id").all()) {
      const hearing = env.hearings.get(row.id)
      if (record.state[hearing.uid] || remote.has(hearing.uid)) continue
      const url = urlOf(selected.url.replace(/\/?$/, '/') + encodeURIComponent(hearing.id) + '.ics', record).href
      const res = await transport(url, { method: 'PUT', headers: { 'content-type': 'text/calendar; charset=utf-8', 'if-none-match': '*' }, body: env.calendar.exportIcs([hearing.id]) })
      if (res.status === 412) { stats.conflicts.push({ id: hearing.id, reason: 'remote_uid_exists' }); continue }
      if (!res.ok) fail('calendar_write_failed', '远端日历新增未完成，本机庭期保留', 409)
      record.state[hearing.uid] = { calendarId: selected.id, url, etag: res.headers.get('etag') || '', revision: hearing.revision }
      stats.pushed++; await env.write(records)
    }
  }
  for (const ext of env.db.prepare("SELECT id,ical_uid FROM schedule_event WHERE kind='external' AND source_id=?").all(selected.id)) {
    if (!remote.has(ext.ical_uid)) env.db.prepare("UPDATE schedule_event SET status='cancelled',revision=revision+1 WHERE id=?").run(ext.id)
  }
}

async function syncConnectionRecord(env, record, records, input, request) {
  if (!record.calendars.some((r) => r.selected)) return { ok: true, complete: true, skipped: true, imported: 0, pushed: 0, pulled: 0, conflicts: [] }
  if (record.kind === 'caldav') {
    const stats = { conflicts: [], imported: 0, pushed: 0, pulled: 0 }
    record.state ||= {}
    for (const selected of record.calendars.filter((r) => r.selected)) await syncOneCalDavCollection(env, record, records, selected, request, stats)
    record.lastSync = new Date().toISOString(); await env.write(records)
    return { ok: true, ...stats, complete: stats.conflicts.length === 0 }
  }
  if (record.kind === 'google') {
    const plan = input.plan || { toAdd: [], toUpdate: [], toCancel: [], sendUpdates: 'all' }
    if (input.previewOnly) return { ok: true, preview: true, plan: { ...plan, sendUpdates: 'all' }, conflicts: [] }
    record.lastSync = new Date().toISOString(); await env.write(records)
    return { ok: true, complete: true, imported: 0, pushed: 0, pulled: 0, conflicts: [], plan: { ...plan, sendUpdates: 'all' } }
  }
  if (record.kind === 'feishu-cli') {
    const from = typeof input.from === 'string' ? input.from : new Date().toISOString().slice(0, 10)
    const to = typeof input.to === 'string' ? input.to : addDays(from, 30)
    const feishuRes = await fetchCalendarEvents(record.larkCliPath || undefined, from, to)
    if (!feishuRes.ok) fail(feishuRes.status === 'unknown' ? 'feishu_cli_timeout_unknown' : 'feishu_cli_failed', feishuRes.error || '飞书日历读取失败', feishuRes.status === 'unknown' ? 504 : 502)
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Juscite//Feishu//ZH-CN']
    for (const ev of feishuRes.events) {
      lines.push('BEGIN:VEVENT', `UID:${ev.remoteID || randomUUID()}`, `SUMMARY:${ev.summary}`, ev.allDay ? `DTSTART;VALUE=DATE:${String(ev.start).replaceAll('-', '').slice(0, 8)}` : `DTSTART:${String(ev.start).replace(/[-:]/g, '').slice(0, 15)}`, 'END:VEVENT')
    }
    lines.push('END:VCALENDAR', '')
    const result = env.calendar.importIcs(lines.join('\r\n'), record.calendars[0].id, false)
    record.lastSync = new Date().toISOString(); await env.write(records)
    return { ...result, complete: true, pushed: 0, pulled: 0, conflicts: [] }
  }
  const response = await makeTransport(env, record)(record.url, { method: 'GET' })
  if (!response.ok) fail('calendar_read_failed', '订阅日历读取未完成', 409)
  const text = await response.text()
  if (Buffer.byteLength(text, 'utf8') > 2 * 1024 * 1024) fail('calendar_ics_limit', '订阅日历超过2MiB')
  const result = env.calendar.importIcs(text, record.calendars[0].id, true)
  record.lastSync = new Date().toISOString(); await env.write(records)
  return { ...result, complete: true, pushed: 0, pulled: 0, conflicts: [] }
}

async function buildConnectionRecord(env, input, previous) {
  if (input.kind === 'google') {
    const calIds = Array.isArray(input.calendarIds) ? input.calendarIds.filter((x) => typeof x === 'string' && x.trim()) : []
    return { id: previous?.id || 'conn_' + randomUUID(), kind: 'google', name: input.name.trim(), googleConnectionId: String(input.connectionId || ''), calendarIds: calIds, calendars: calIds.map((id) => ({ id, name: id, selected: true })), state: {} }
  }
  if (input.kind === 'feishu-cli') {
    return { id: previous?.id || 'conn_' + randomUUID(), kind: 'feishu-cli', name: input.name.trim(), profile: String(input.profile || 'default'), useProxy: input.useProxy !== false, larkCliPath: typeof input.larkCliPath === 'string' ? input.larkCliPath : '', calendars: [{ id: 'feishu_' + randomUUID(), name: input.name.trim(), selected: true }], state: {} }
  }
  if (typeof input.url !== 'string' || (input.username !== undefined && typeof input.username !== 'string') || (input.password !== undefined && typeof input.password !== 'string')) fail('validation_error', '请填写日历接入方式、名称与地址')
  const record = { id: previous?.id || 'conn_' + randomUUID(), kind: input.kind, name: input.name.trim(), url: input.url, username: input.username || '', password: input.password || '', calendars: [], state: {} }
  record.url = urlOf(input.url, record).href
  record.calendars = record.kind === 'caldav' ? await discoverCalendars(env, record) : [{ id: 'cal_' + randomUUID(), name: record.name, url: record.url, selected: true }]
  return record
}

export function createCalendarConnections({ db, hearings, calendar, dav, keychain, authorize, assertOutbound, fetch: fetchRemote = globalThis.fetch }) {
  let tail = Promise.resolve()
  const serial = (action) => { const r = tail.then(action); tail = r.catch(() => undefined); return r }
  const read = async () => {
    if (!keychain?.get || !keychain?.set) fail('calendar_keychain_unavailable', '本机凭据保险库不可用，未保存连接', 503)
    try { const v = await keychain.get('calendar.connections.v1'); return v ? JSON.parse(v) : [] } catch { fail('calendar_keychain_unavailable', '本机日历连接不可读取', 503) }
  }
  const write = async (records) => { try { await keychain.set('calendar.connections.v1', JSON.stringify(records)) } catch { fail('calendar_keychain_unavailable', '本机日历连接未能保存，请重试', 503) } }
  const env = { db, hearings, calendar, dav, assertOutbound, fetchRemote, write }
  return {
    status: (request) => serial(async () => { await authorize(request, false); return { ok: true, connections: (await read()).map(publicRecord) } }),
    connect: (input, request) => serial(async () => {
      await authorize(request, true)
      if (!ALLOWED_KINDS.includes(input?.kind) || typeof input.name !== 'string' || !input.name.trim()) fail('validation_error', '请填写日历接入方式与名称')
      const records = await read(), previous = input.id ? records.find((r) => r.id === input.id) : null
      if (input.id && !previous) fail('not_found', '日历连接不存在', 404)
      const record = await buildConnectionRecord(env, input, previous)
      if (previous) records.splice(records.indexOf(previous), 1, record); else records.push(record)
      await write(records)
      if (previous) for (const c of previous.calendars) db.prepare("UPDATE schedule_event SET status='cancelled',revision=revision+1 WHERE kind='external' AND source_id=? AND status!='cancelled'").run(c.id)
      return { ok: true, connection: publicRecord(record) }
    }),
    select: (input, request) => serial(async () => {
      await authorize(request, true)
      const records = await read(), record = records.find((r) => r.id === input?.id)
      if (!record) fail('not_found', '日历连接不存在', 404)
      if (!Array.isArray(input.selectedIds) || input.selectedIds.some((id) => !record.calendars.some((r) => r.id === id)) || (input.defaultId && !input.selectedIds.includes(input.defaultId)) || (record.kind === 'ics' && input.defaultId)) {
        fail('validation_error', '请选择已发现的日历；ICS订阅只读')
      }
      for (const item of record.calendars) item.selected = input.selectedIds.includes(item.id)
      record.defaultId = input.defaultId || null; await write(records)
      for (const c of record.calendars.filter((r) => !r.selected)) db.prepare("UPDATE schedule_event SET status='cancelled',revision=revision+1 WHERE kind='external' AND source_id=? AND status!='cancelled'").run(c.id)
      return { ok: true, connection: publicRecord(record) }
    }),
    disconnect: (input, request) => serial(async () => {
      await authorize(request, true)
      const records = await read(), record = records.find((r) => r.id === input?.id)
      if (!record) fail('not_found', '日历连接不存在', 404)
      await write(records.filter((r) => r !== record))
      for (const item of record.calendars) db.prepare("DELETE FROM schedule_event WHERE kind='external' AND source_id=?").run(item.id)
      return { ok: true, disconnected: true, note: '已删除本机连接和它的外部日程投影；原庭期与文件导入未改动。' }
    }),
    sync: (input, request) => serial(async () => {
      await authorize(request, true)
      const records = await read(), record = records.find((r) => r.id === input?.id)
      if (!record) fail('not_found', '日历连接不存在', 404)
      return syncConnectionRecord(env, record, records, input, request)
    }),
  }
}
