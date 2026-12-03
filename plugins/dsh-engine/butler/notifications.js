/** #163: one notification fact store in the existing butler/tasks database. */
import { createHash, randomUUID } from 'node:crypto'

export const NOTIFICATION_KINDS = Object.freeze(['todo', 'deadline', 'hearing', 'intake', 'lead', 'advance', 'mail'])
export class NotificationError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status }
}
const invalid = message => new NotificationError('invalid_request', message)
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value
export function notificationDate(value) {
  if (!value) return null
  const date = String(value).slice(0, 10)
  const parsed = new Date(date + 'T00:00:00Z')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw invalid('通知来源日期无效')
  return date
}
export const notificationToday = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
export const notificationWindowEnd = today => new Date(Date.parse(today + 'T00:00:00Z') + 7 * 86400000).toISOString().slice(0, 10)
export function sourceNotification(kind, row) {
  if (typeof row?.id !== 'string' || !row.id) throw invalid('通知来源标识无效')
  const date = notificationDate(row.due ?? row.nextFollowUp ?? row.start)
  return { kind, title: row.title, detail: row.detail ?? date ?? '', route: row.route ?? ({ todo: 'butler-tasks', deadline: 'butler-deadlines', hearing: 'hearing-calendar', intake: 'case-intake', lead: 'case-leads', advance: 'calculations', mail: 'case-mail' })[kind],
    target: { sourceId: String(row.id), caseId: row.caseId ?? null }, date }
}
/** No inference of legal rules. Only explicit source dates/statuses decide the seven-day view. */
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
      const { date, ...value } = notice
      rows.push(value)
    }
  }
  return rows
}

export function createNotificationService(db, { now = Date.now, onChange } = {}) {
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY, scope TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
      detail TEXT NOT NULL, route TEXT NOT NULL, target_json TEXT NOT NULL, signature TEXT NOT NULL,
      read_at INTEGER, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      generation TEXT NOT NULL, legacy_json TEXT
    );
    CREATE INDEX IF NOT EXISTS notification_active_read ON notifications(scope,active,read_at,updated_at);`)
  const listeners = new Set(onChange ? [onChange] : [])
  const validate = value => {
    if (!value || !NOTIFICATION_KINDS.includes(value.kind)) throw invalid('通知分类无效')
    if (typeof value.title !== 'string' || !value.title.trim() || typeof value.detail !== 'string' || typeof value.route !== 'string') throw invalid('通知标题、详情或定位信息无效')
    if (!value.target || typeof value.target.sourceId !== 'string' || !value.target.sourceId || (value.target.caseId !== null && typeof value.target.caseId !== 'string')) throw invalid('通知来源标识无效')
    if (/^(?:[a-z]+:|\/\/)/i.test(value.route)) throw invalid('通知仅可定位应用内页面')
    const target = canonical(value.target)
    return { ...value, id: value.kind + ':' + target.sourceId, target,
      signature: createHash('sha256').update(JSON.stringify([value.kind, value.title, value.detail, value.route, target])).digest('hex') }
  }
  const put = db.prepare(`INSERT INTO notifications(id,scope,kind,title,detail,route,target_json,signature,read_at,active,created_at,updated_at,generation,legacy_json)
    VALUES(?,?,?,?,?,?,?,?,NULL,1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    title=excluded.title,detail=excluded.detail,route=excluded.route,target_json=excluded.target_json,
    read_at=CASE WHEN notifications.signature=excluded.signature AND notifications.active=1 THEN notifications.read_at ELSE NULL END,
    updated_at=CASE WHEN notifications.signature=excluded.signature AND notifications.active=1 THEN notifications.updated_at ELSE excluded.updated_at END,
    signature=excluded.signature,active=1,generation=excluded.generation,legacy_json=COALESCE(excluded.legacy_json,notifications.legacy_json)`)
  const transaction = action => { db.exec('BEGIN IMMEDIATE'); try { const result = action(); db.exec('COMMIT'); return result } catch (error) { db.exec('ROLLBACK'); throw error } }
  const counts = () => {
    const rows = db.prepare("SELECT kind,count(*) n FROM notifications WHERE scope='business' AND active=1 AND read_at IS NULL GROUP BY kind").all()
    return Object.fromEntries(rows.map(row => [row.kind, Number(row.n)]))
  }
  const emit = reason => {
    const byKind = counts(), event = { type: 'notifications.changed', reason, unread: Object.values(byKind).reduce((a, b) => a + b, 0), counts: byKind }
    for (const listener of listeners) listener(event)
  }
  const upsert = (row, generation, legacy) => {
    const before = db.prepare('SELECT signature,active FROM notifications WHERE id=?').get(row.id)
    const time = now()
    put.run(row.id, 'business', row.kind, row.title, row.detail, row.route, JSON.stringify(row.target), row.signature, time, time, generation, legacy ? JSON.stringify(legacy) : null)
    return !before || before.signature !== row.signature || before.active !== 1
  }
  const service = {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    refresh(values, available = Object.fromEntries(NOTIFICATION_KINDS.map(kind => [kind, true]))) {
      if (!Array.isArray(values)) throw invalid('通知汇总必须是数组')
      const rows = values.map(validate), ids = new Set(rows.map(row => row.id))
      if (ids.size !== rows.length) throw invalid('同一来源的通知重复')
      let changed = 0
      transaction(() => {
        const generation = randomUUID()
        for (const row of rows) changed += upsert(row, generation) ? 1 : 0
        for (const kind of NOTIFICATION_KINDS.filter(kind => kind !== 'mail' && available[kind] === true)) {
          changed += Number(db.prepare("UPDATE notifications SET active=0 WHERE scope='business' AND active=1 AND kind=? AND generation!=?").run(kind, generation).changes)
        }
      })
      if (changed) emit('refresh')
      return { ok: true, changed }
    },
    recordMail(value) {
      if (value?.kind !== undefined && value.kind !== 'mail') throw invalid('通知分类无效')
      const row = validate({ ...value, kind: 'mail' })
      const changed = transaction(() => upsert(row, randomUUID()))
      if (changed) emit('mail')
      return { ok: true, id: row.id }
    },
    markRead({ ids = [], all_active = false } = {}) {
      if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string') || typeof all_active !== 'boolean' || (!all_active && !ids.length)) throw invalid('请选择要标为已读的通知')
      let changed = 0
      transaction(() => {
        if (all_active) changed = Number(db.prepare("UPDATE notifications SET read_at=? WHERE scope='business' AND active=1 AND read_at IS NULL").run(now()).changes)
        else for (const id of ids) changed += Number(db.prepare("UPDATE notifications SET read_at=? WHERE scope='business' AND active=1 AND read_at IS NULL AND id=?").run(now(), id).changes)
      })
      if (changed) emit('read')
      return { ok: true }
    },
    list({ kind, unread = false, page = 1, pageSize = 20 } = {}) {
      if (kind !== undefined && kind !== '' && !NOTIFICATION_KINDS.includes(kind)) throw invalid('通知分类无效')
      page = Number.isFinite(Number(page)) ? Math.max(1, Math.floor(Number(page))) : 1
      pageSize = Number.isFinite(Number(pageSize)) ? Math.max(10, Math.min(100, Math.floor(Number(pageSize)))) : 20
      const where = ["scope='business'", 'active=1'], args = []
      if (kind) { where.push('kind=?'); args.push(kind) }
      if (unread === true || unread === '1') where.push('read_at IS NULL')
      const filter = where.join(' AND '), total = Number(db.prepare('SELECT count(*) n FROM notifications WHERE ' + filter).get(...args).n)
      const items = db.prepare('SELECT id,kind,title,detail,route,target_json,read_at,created_at,updated_at FROM notifications WHERE ' + filter + ' ORDER BY (read_at IS NULL) DESC,updated_at DESC,id ASC LIMIT ? OFFSET ?').all(...args, pageSize, (page - 1) * pageSize).map(row => {
        const { target_json, ...item } = row
        return { ...item, target: JSON.parse(target_json) }
      })
      const byKind = counts()
      return { ok: true, items, total, page, pageSize, unread: Object.values(byKind).reduce((a, b) => a + b, 0), counts: byKind }
    },
    refreshTodos(today = notificationToday()) {
      const todo = db.prepare("SELECT id,title,due,case_id caseId,status FROM tasks WHERE status!='done' AND due IS NOT NULL").all()
      return service.refresh(aggregateNotifications({ available: { todo: true }, todo }, today), { todo: true })
    },
    /** Compatibility patrol projection; all records now share this SQLite fact store. */
    recordPatrol(row) {
      if (!row || typeof row.id !== 'string' || typeof row.kind !== 'string' || typeof row.title !== 'string') throw invalid('巡检通知无效')
      if (['deadline', 'deadline_overdue'].includes(row.kind) && row.ref?.eventId) {
        const raw = sourceNotification('deadline', { id: row.ref.eventId, title: row.title.replace(/^期限(?:提醒|已过期)：/, ''), start: row.ref.start })
        const { date, ...value } = raw
        const normalized = validate(value)
        const changed = transaction(() => upsert(normalized, randomUUID(), row))
        if (changed) emit('patrol')
        return changed
      }
      const id = 'patrol:' + row.id
      if (db.prepare('SELECT id FROM notifications WHERE id=?').get(id)) return false
      transaction(() => {
        const time = now()
        put.run(id, 'advisory', row.kind, row.title, String(row.body || ''), 'butler-notifications', '{}', '', time, time, '', JSON.stringify(row))
        db.prepare("DELETE FROM notifications WHERE scope='advisory' AND id NOT IN (SELECT id FROM notifications WHERE scope='advisory' ORDER BY updated_at DESC,id LIMIT 200)").run()
      })
      return true
    },
    patrolRows() { return db.prepare('SELECT legacy_json FROM notifications WHERE active=1 AND legacy_json IS NOT NULL ORDER BY created_at DESC,id').all().map(row => JSON.parse(row.legacy_json)) },
  }
  return service
}
