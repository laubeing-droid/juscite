/** #163: one notification fact store in the existing butler/tasks database. */
import { createHash, randomUUID } from 'node:crypto'
import { DAY_MS, atomicTx, todayIso, validDateString } from './lib/shared.js'

export const NOTIFICATION_KINDS = Object.freeze([
  'todo', 'deadline', 'hearing', 'intake', 'lead', 'advance', 'mail',
  'doc_share', 'comment', 'review_pending', 'status_change', 'batch_done', 'batch_failed',
  'renewal_brief', 'docs-sign-reminder',
])
export const NOTIFICATION_EVENT_KINDS = Object.freeze([
  'doc_share', 'comment', 'review_pending', 'status_change', 'batch_done', 'batch_failed',
])
export const NOTIFICATION_CHANNELS = Object.freeze(['inApp', 'desktop'])
export const NOTIFICATION_KIND_LABELS = Object.freeze({
  todo: '待办', deadline: '期限', hearing: '开庭', intake: '材料', lead: '案源', advance: '垫付款', mail: '邮件',
  doc_share: '文书分享', comment: '评论', review_pending: '待复核', status_change: '状态改变', batch_done: '批次完成', batch_failed: '批次失败',
  renewal_brief: '续期简报', 'docs-sign-reminder': '签署催签提醒',
})
const DEFAULT_ROUTES = {
  todo: 'butler-tasks', deadline: 'butler-deadlines', hearing: 'hearing-calendar', intake: 'case-intake',
  lead: 'case-leads', advance: 'calculations', mail: 'case-mail',
  doc_share: 'butler-notifications', comment: 'butler-notifications', review_pending: 'butler-notifications',
  status_change: 'butler-notifications', batch_done: 'butler-notifications', batch_failed: 'butler-notifications',
  renewal_brief: 'butler-notifications', 'docs-sign-reminder': 'docs-signatures',
}
const UNCONFIGURED_EMAIL = Object.freeze({ channel: 'email', configured: false, reason: '邮件通道尚未配置' })

export class NotificationError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status }
}
const invalid = (message) => new NotificationError('invalid_request', message)
const invalidKind = (kind) => new NotificationError('notification_invalid_kind', `通知分类无效：${String(kind)}`, 400)
const canonical = (value) => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value

export function notificationDate(value) {
  if (!value) return null
  const date = String(value).slice(0, 10)
  if (!validDateString(date)) throw invalid('通知来源日期无效')
  return date
}
export const notificationToday = (now = new Date()) => todayIso(now)
export const notificationWindowEnd = (today) => new Date(Date.parse(today + 'T00:00:00Z') + 7 * DAY_MS).toISOString().slice(0, 10)

export function sourceNotification(kind, row) {
  if (typeof row?.id !== 'string' || !row.id) throw invalid('通知来源标识无效')
  const date = notificationDate(row.due ?? row.nextFollowUp ?? row.start)
  return {
    kind, title: row.title, detail: row.detail ?? date ?? '', route: row.route ?? DEFAULT_ROUTES[kind],
    target: { sourceId: String(row.id), caseId: row.caseId ?? null }, date,
  }
}

export function aggregateNotifications(sources, today) {
  const end = notificationWindowEnd(today), rows = []
  for (const kind of NOTIFICATION_KINDS) {
    if (sources.available?.[kind] !== true) continue
    if (!Array.isArray(sources[kind])) throw invalid('通知来源未提供完整列表')
    for (const row of sources[kind]) {
      if (kind === 'todo' && (row.done === true || row.status === 'done' || row.status === 'cancelled')) continue
      if (kind === 'deadline' && ['done', 'cancelled'].includes(row.status)) continue
      if (kind === 'hearing' && ['held', 'cancelled', 'rescheduled'].includes(row.status)) continue
      if (kind === 'intake' && row.archived === true) continue
      if (kind === 'lead' && ['converted', 'closed', 'archived'].includes(row.status)) continue
      if (kind === 'advance' && !(row.direction === 'advance' && row.paid === true && row.recovered === false)) continue
      const notice = sourceNotification(kind, row)
      if (kind !== 'mail' && (!notice.date || notice.date > end)) continue
      const { date: _d, ...value } = notice
      rows.push(value)
    }
  }
  return rows
}

function ensureNotificationSchema(db) {
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY, scope TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
      detail TEXT NOT NULL, route TEXT NOT NULL, target_json TEXT NOT NULL, signature TEXT NOT NULL,
      read_at INTEGER, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      generation TEXT NOT NULL, legacy_json TEXT
    );
    CREATE INDEX IF NOT EXISTS notification_active_read ON notifications(scope,active,read_at,updated_at);
    CREATE TABLE IF NOT EXISTS notification_prefs (
      kind TEXT NOT NULL, channel TEXT NOT NULL, identity TEXT NOT NULL DEFAULT 'local',
      enabled INTEGER NOT NULL, scope TEXT NOT NULL DEFAULT 'personal',
      PRIMARY KEY(kind, channel, identity, scope)
    );`)
  const columns = new Set(db.prepare('PRAGMA table_info(notifications)').all().map((row) => row.name))
  if (!columns.has('source_key')) db.exec('ALTER TABLE notifications ADD COLUMN source_key TEXT')
  if (!columns.has('source_revision')) db.exec('ALTER TABLE notifications ADD COLUMN source_revision TEXT')
}

function validateNotificationRow(value) {
  if (!value || typeof value.kind !== 'string' || !NOTIFICATION_KINDS.includes(value.kind)) throw invalidKind(value?.kind)
  if (typeof value.title !== 'string' || !value.title.trim() || typeof value.detail !== 'string' || typeof value.route !== 'string') throw invalid('通知标题、详情或定位信息无效')
  if (!value.target || typeof value.target.sourceId !== 'string' || !value.target.sourceId || (value.target.caseId !== null && typeof value.target.caseId !== 'string')) throw invalid('通知来源标识无效')
  if (/^(?:[a-z]+:|\/\/)/i.test(value.route)) throw invalid('通知仅可定位应用内页面')
  const target = canonical(value.target)
  const sourceKey = typeof value.sourceKey === 'string' && value.sourceKey !== '' ? value.sourceKey : null
  const sourceRevision = value.sourceRevision !== undefined && value.sourceRevision !== null ? String(value.sourceRevision) : null
  return {
    ...value, sourceKey, sourceRevision, id: value.kind + ':' + target.sourceId, target,
    signature: createHash('sha256').update(JSON.stringify([value.kind, value.title, value.detail, value.route, target])).digest('hex'),
  }
}

function normalizeEventInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('通知事件必须是对象')
  if (typeof input.kind !== 'string' || !NOTIFICATION_KINDS.includes(input.kind)) throw invalidKind(input.kind)
  const sourceId = [input.sourceId, input.sourceKey, input.target?.sourceId].find((v) => typeof v === 'string' && v.trim() !== '')?.trim() ?? ''
  if (sourceId === '') throw invalid('通知事件缺来源稳定标识')
  const revisionRaw = input.revision ?? input.sourceRevision ?? input.source_revision
  if (revisionRaw === undefined || revisionRaw === null || String(revisionRaw).trim() === '') throw invalid('通知事件缺来源版本 revision')
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (title === '') throw invalid('通知事件标题不能为空')
  const detail = typeof input.detail === 'string' ? input.detail : (typeof input.body === 'string' ? input.body : '')
  const route = typeof input.route === 'string' && input.route.trim() !== '' ? input.route.trim() : (DEFAULT_ROUTES[input.kind] || 'butler-notifications')
  if (/^(?:[a-z]+:|\/\/)/i.test(route)) throw invalid('通知仅可定位应用内页面')
  const caseId = [input.caseId, input.target?.caseId].find((v) => typeof v === 'string' && v.trim() !== '')?.trim() ?? null
  const documentId = [input.documentId, input.target?.documentId].find((v) => typeof v === 'string' && v.trim() !== '')?.trim() ?? null
  return { kind: input.kind, sourceId, revision: String(revisionRaw), title, detail, route, caseId, documentId }
}

function listNotifications(ctx, { kind, unread = false, page = 1, pageSize = 20 } = {}) {
  if (kind !== undefined && kind !== '' && (typeof kind !== 'string' || !NOTIFICATION_KINDS.includes(kind))) throw invalidKind(kind)
  page = Number.isFinite(Number(page)) ? Math.max(1, Math.floor(Number(page))) : 1
  pageSize = Number.isFinite(Number(pageSize)) ? Math.max(10, Math.min(100, Math.floor(Number(pageSize)))) : 20
  const allowed = ctx.enabledKinds(), byKind = ctx.counts()
  const unreadCount = Object.values(byKind).reduce((a, b) => a + b, 0)
  if (allowed.length === 0 || (kind && !allowed.includes(kind))) {
    return { ok: true, items: [], total: 0, page, pageSize, unread: unreadCount, counts: byKind }
  }
  const where = ["scope='business'", 'active=1', `kind IN (${allowed.map(() => '?').join(',')})`], args = [...allowed]
  if (kind) { where.push('kind=?'); args.push(kind) }
  if (unread === true || unread === '1') where.push('read_at IS NULL')
  const filter = where.join(' AND ')
  const total = Number(ctx.db.prepare('SELECT count(*) n FROM notifications WHERE ' + filter).get(...args).n)
  const items = ctx.db.prepare('SELECT id,kind,title,detail,route,target_json,read_at,created_at,updated_at,source_key,source_revision FROM notifications WHERE ' + filter + ' ORDER BY (read_at IS NULL) DESC,updated_at DESC,id ASC LIMIT ? OFFSET ?')
    .all(...args, pageSize, (page - 1) * pageSize).map(({ target_json, ...item }) => ({ ...item, target: JSON.parse(target_json) }))
  return { ok: true, items, total, page, pageSize, unread: unreadCount, counts: byKind }
}

function setNotificationPref(ctx, input) {
  const { kind, channel, enabled, scope } = input ?? {}
  if (typeof kind !== 'string' || !NOTIFICATION_KINDS.includes(kind)) throw invalidKind(kind)
  if (typeof channel !== 'string' || !NOTIFICATION_CHANNELS.includes(channel)) {
    throw new NotificationError('notification_invalid_channel', `通知通道无效：${String(channel)}（仅支持 ${NOTIFICATION_CHANNELS.join('/')}）`, 400)
  }
  if (typeof enabled !== 'boolean') throw invalid('通知偏好 enabled 须为布尔值')
  if (scope !== undefined && scope !== 'personal') throw new NotificationError('notification_pref_scope_unsupported', '仅支持个人作用域偏好；组织级设置不得冒充个人', 400)
  if (input?.identity !== undefined && input.identity !== ctx.identity) throw new NotificationError('notification_pref_identity_forbidden', '不能修改其他身份的通知偏好', 403)
  ctx.db.prepare(`INSERT INTO notification_prefs(kind,channel,identity,enabled,scope) VALUES(?,?,?,?,'personal')
    ON CONFLICT(kind,channel,identity,scope) DO UPDATE SET enabled=excluded.enabled`).run(kind, channel, ctx.identity, enabled ? 1 : 0)
  ctx.emit('prefs')
  return { ok: true, pref: { kind, channel, enabled, scope: 'personal', identity: ctx.identity } }
}

function getNotificationPrefs(ctx, query = {}) {
  const kind = query?.kind
  if (kind !== undefined && kind !== '' && (typeof kind !== 'string' || !NOTIFICATION_KINDS.includes(kind))) throw invalidKind(kind)
  const rows = ctx.db.prepare('SELECT kind,channel,enabled FROM notification_prefs WHERE identity=? AND scope=?').all(ctx.identity, 'personal')
  const stored = new Map(rows.map((row) => [row.kind + '|' + row.channel, row.enabled === 1]))
  const prefs = []
  for (const k of (kind ? [kind] : NOTIFICATION_KINDS)) {
    for (const channel of NOTIFICATION_CHANNELS) {
      const key = k + '|' + channel
      prefs.push({ kind: k, channel, enabled: stored.has(key) ? stored.get(key) : true, scope: 'personal', identity: ctx.identity, configured: true })
    }
  }
  return { ok: true, scope: 'personal', identity: ctx.identity, channels: NOTIFICATION_CHANNELS, prefs, unconfigured: [UNCONFIGURED_EMAIL] }
}

function recordEventRow(ctx, input) {
  const event = normalizeEventInput(input)
  const existing = ctx.db.prepare("SELECT id FROM notifications WHERE scope='business' AND kind=? AND source_key=? AND source_revision=? ORDER BY created_at LIMIT 1")
    .get(event.kind, event.sourceId, event.revision)
  if (existing) return { ok: true, created: false, duplicate: true, id: existing.id, kind: event.kind, sourceKey: event.sourceId, sourceRevision: event.revision }
  const target = { sourceId: event.sourceId, caseId: event.caseId, ...(event.documentId ? { documentId: event.documentId } : {}), revision: event.revision }
  const row = validateNotificationRow({ kind: event.kind, title: event.title, detail: event.detail, route: event.route, target, sourceKey: event.sourceId, sourceRevision: event.revision })
  const changed = atomicTx(ctx.db, () => ctx.upsert(row, randomUUID(), null))
  if (changed) ctx.emit('event')
  return { ok: true, created: changed, duplicate: false, id: row.id, kind: row.kind, sourceKey: event.sourceId, sourceRevision: event.revision }
}

function recordPatrolRow(ctx, row) {
  if (!row || typeof row !== 'object' || typeof row.kind !== 'string') throw invalid('巡检通知无效')
  if (NOTIFICATION_EVENT_KINDS.includes(row.kind) || row.kind === 'renewal_brief' || row.sourceKey !== undefined || row.sourceRevision !== undefined || row.source_key !== undefined || row.source_revision !== undefined) {
    return recordEventRow(ctx, row).created
  }
  if (typeof row.id !== 'string' || typeof row.title !== 'string') throw invalid('巡检通知无效')
  if (['deadline', 'deadline_overdue'].includes(row.kind) && row.ref?.eventId) {
    const { date: _d, ...value } = sourceNotification('deadline', { id: row.ref.eventId, title: row.title.replace(/^期限(?:提醒|已过期)：/, ''), start: row.ref.start })
    const changed = atomicTx(ctx.db, () => ctx.upsert(validateNotificationRow(value), randomUUID(), row))
    if (changed) ctx.emit('patrol')
    return changed
  }
  const id = 'patrol:' + row.id
  if (ctx.db.prepare('SELECT id FROM notifications WHERE id=?').get(id)) return false
  atomicTx(ctx.db, () => {
    const time = ctx.now()
    ctx.put.run(id, 'advisory', row.kind, row.title, String(row.body || ''), 'butler-notifications', '{}', '', time, time, '', JSON.stringify(row), null, null)
    ctx.db.prepare("DELETE FROM notifications WHERE scope='advisory' AND id NOT IN (SELECT id FROM notifications WHERE scope='advisory' ORDER BY updated_at DESC,id LIMIT 200)").run()
  })
  return true
}

function projectSignReminderRows(ctx, summary = {}) {
  const items = Array.isArray(summary?.items) ? summary.items : []
  let written = 0
  atomicTx(ctx.db, () => {
    for (const r of items) {
      if (!r?.enabled || ['completed', 'declined', 'revoked', 'expired'].includes(r.status)) continue
      const row = validateNotificationRow({
        kind: 'docs-sign-reminder', title: `待签提醒：${r.requestId}`,
        detail: r.senderConfigured ? `已发 ${r.sentCount ?? 0}/${r.maxReminders ?? 15} · 最近 ${r.lastResult || '待触发'}` : '未配置发件人（未运行）',
        route: 'docs-signatures', target: { sourceId: String(r.requestId), caseId: null },
      })
      ctx.upsert(row, 'docs-sign-reminder', null)
      written += 1
    }
  })
  if (written > 0) ctx.emit('docs-sign-reminder')
  return { ok: true, written }
}

function buildNotificationContext(db, { now = Date.now, onChange, identity = 'local' }) {
  ensureNotificationSchema(db)
  const serviceIdentity = typeof identity === 'string' && identity.trim() !== '' ? identity.trim() : 'local'
  const listeners = new Set(onChange ? [onChange] : [])
  const put = db.prepare(`INSERT INTO notifications(id,scope,kind,title,detail,route,target_json,signature,read_at,active,created_at,updated_at,generation,legacy_json,source_key,source_revision)
    VALUES(?,?,?,?,?,?,?,?,NULL,1,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    title=excluded.title,detail=excluded.detail,route=excluded.route,target_json=excluded.target_json,
    read_at=CASE WHEN notifications.signature=excluded.signature AND notifications.active=1 THEN notifications.read_at ELSE NULL END,
    updated_at=CASE WHEN notifications.signature=excluded.signature AND notifications.active=1 THEN notifications.updated_at ELSE excluded.updated_at END,
    signature=excluded.signature,active=1,generation=excluded.generation,legacy_json=COALESCE(excluded.legacy_json,notifications.legacy_json),
    source_key=COALESCE(excluded.source_key,notifications.source_key),source_revision=COALESCE(excluded.source_revision,notifications.source_revision)`)
  const prefEnabled = (kind, channel) => {
    const row = db.prepare('SELECT enabled FROM notification_prefs WHERE kind=? AND channel=? AND identity=? AND scope=?').get(kind, channel, serviceIdentity, 'personal')
    return row === undefined ? true : row.enabled === 1
  }
  const enabledKinds = () => NOTIFICATION_KINDS.filter((kind) => prefEnabled(kind, 'inApp'))
  const counts = () => {
    const allowed = new Set(enabledKinds())
    const rows = db.prepare("SELECT kind,count(*) n FROM notifications WHERE scope='business' AND active=1 AND read_at IS NULL GROUP BY kind").all()
    return Object.fromEntries(rows.filter((row) => allowed.has(row.kind)).map((row) => [row.kind, Number(row.n)]))
  }
  const emit = (reason) => {
    const byKind = counts()
    const event = { type: 'notifications.changed', reason, unread: Object.values(byKind).reduce((a, b) => a + b, 0), counts: byKind }
    for (const listener of listeners) listener(event)
  }
  const upsert = (row, generation, legacy) => {
    const before = db.prepare('SELECT signature,active FROM notifications WHERE id=?').get(row.id)
    const time = now()
    put.run(row.id, 'business', row.kind, row.title, row.detail, row.route, JSON.stringify(row.target), row.signature, time, time, generation, legacy ? JSON.stringify(legacy) : null, row.sourceKey ?? null, row.sourceRevision ?? null)
    return !before || before.signature !== row.signature || before.active !== 1
  }
  return { db, now, identity: serviceIdentity, listeners, put, prefEnabled, enabledKinds, counts, emit, upsert }
}

export function createNotificationService(db, options = {}) {
  const ctx = buildNotificationContext(db, options)
  const service = {
    identity: ctx.identity,
    subscribe: (listener) => { ctx.listeners.add(listener); return () => ctx.listeners.delete(listener) },
    refresh(values, available = Object.fromEntries(NOTIFICATION_KINDS.map((kind) => [kind, true]))) {
      if (!Array.isArray(values)) throw invalid('通知汇总必须是数组')
      const rows = values.map(validateNotificationRow)
      if (new Set(rows.map((r) => r.id)).size !== rows.length) throw invalid('同一来源的通知重复')
      let changed = 0
      atomicTx(db, () => {
        const generation = randomUUID()
        for (const row of rows) changed += ctx.upsert(row, generation) ? 1 : 0
        for (const kind of NOTIFICATION_KINDS.filter((k) => k !== 'mail' && available[k] === true)) {
          changed += Number(db.prepare("UPDATE notifications SET active=0 WHERE scope='business' AND active=1 AND kind=? AND generation!=?").run(kind, generation).changes)
        }
      })
      if (changed) ctx.emit('refresh')
      return { ok: true, changed }
    },
    recordMail(value) {
      if (value?.kind !== undefined && value.kind !== 'mail') throw invalidKind(value.kind)
      const row = validateNotificationRow({ ...value, kind: 'mail' })
      if (atomicTx(db, () => ctx.upsert(row, randomUUID()))) ctx.emit('mail')
      return { ok: true, id: row.id }
    },
    recordEvent: (input) => recordEventRow(ctx, input),
    setPref: (input) => setNotificationPref(ctx, input),
    getPrefs: (query) => getNotificationPrefs(ctx, query),
    isEnabled: (kind, channel) => ctx.prefEnabled(kind, channel),
    catalog: () => ({
      ok: true, scope: 'personal', identity: ctx.identity,
      channels: [{ id: 'inApp', label: '应用内', configured: true }, { id: 'desktop', label: '桌面', configured: true }, { id: 'email', label: '邮件', configured: false, reason: UNCONFIGURED_EMAIL.reason }],
      kinds: NOTIFICATION_KINDS.map((kind) => ({
        kind, label: NOTIFICATION_KIND_LABELS[kind] ?? kind,
        channels: { inApp: { configured: true }, desktop: { configured: true }, email: { configured: false, reason: UNCONFIGURED_EMAIL.reason } },
      })),
    }),
    markRead({ ids = [], all_active = false } = {}) {
      if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string') || typeof all_active !== 'boolean' || (!all_active && !ids.length)) throw invalid('请选择要标为已读的通知')
      let changed = 0
      atomicTx(db, () => {
        if (all_active) changed = Number(db.prepare("UPDATE notifications SET read_at=? WHERE scope='business' AND active=1 AND read_at IS NULL").run(ctx.now()).changes)
        else for (const id of ids) changed += Number(db.prepare("UPDATE notifications SET read_at=? WHERE scope='business' AND active=1 AND read_at IS NULL AND id=?").run(ctx.now(), id).changes)
      })
      if (changed) ctx.emit('read')
      return { ok: true }
    },
    list: (opts) => listNotifications(ctx, opts),
    refreshTodos(today = notificationToday()) {
      const todo = db.prepare("SELECT id,title,due,case_id caseId,status FROM tasks WHERE status!='done' AND due IS NOT NULL").all()
      return service.refresh(aggregateNotifications({ available: { todo: true }, todo }, today), { todo: true })
    },
    recordPatrol: (row) => recordPatrolRow(ctx, row),
    patrolRows: () => db.prepare('SELECT legacy_json FROM notifications WHERE active=1 AND legacy_json IS NOT NULL ORDER BY created_at DESC,id').all().map((row) => JSON.parse(row.legacy_json)),
    projectSignReminders: (summary) => projectSignReminderRows(ctx, summary),
  }
  return service
}
