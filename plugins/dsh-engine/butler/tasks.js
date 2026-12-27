/**
 * Juscite butler tasks — Host half (待办数据层、服务层、AGENTS.md 同步与路由装配).
 * @module tasks
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DAY_MS, PLUGIN_API_PREFIX, PROVIDER_BASE, atomicTx, dayDiff, safeProviderRead, todayIso, validDateString } from './lib/shared.js'
import { registerTasksFaceRoutes } from './lib/tasks-routes.js'

const CASES_AREA_SEGMENTS = ['modules', 'juscite.cases.registry', 'cases']
export const TASK_ROUTE_VERSION = 'juscite.butler.task-route/v1'

export class TasksApiError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

export function taskRouteSha256(caseId, taskId) {
  return createHash('sha256').update(JSON.stringify([TASK_ROUTE_VERSION, String(caseId), 'case-workspace', String(taskId)]), 'utf8').digest('hex')
}

export function deriveTaskRouteReceipt(task, requestedCaseId) {
  if (!task || typeof task !== 'object' || typeof task.id !== 'string' || task.id === '') return null
  if (task.status === 'cancelled' || task.status === 'deleted') return null
  const taskCaseId = typeof task.caseId === 'string' ? task.caseId.trim() : ''
  const requestCaseId = typeof requestedCaseId === 'string' ? requestedCaseId.trim() : ''
  if (taskCaseId === '' || requestCaseId === '' || taskCaseId !== requestCaseId) return null
  return { ok: true, taskRouteVersion: TASK_ROUTE_VERSION, caseId: taskCaseId, taskId: task.id, taskRouteSha256: taskRouteSha256(taskCaseId, task.id) }
}

export function resolveTasksDbPath(config) {
  if (typeof config?.tasksDbPath === 'string' && config.tasksDbPath.trim() !== '') return config.tasksDbPath
  const envDb = typeof process.env.JUSCITE_TASKS_BOARD_DB === 'string' ? process.env.JUSCITE_TASKS_BOARD_DB.trim() : ''
  if (envDb !== '') return envDb
  const dataDir = typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : ''
  if (dataDir !== '') return join(dataDir, 'modules', 'juscite.tasks.board.db')
  throw new TasksApiError('storage_unresolved', 'tasks board storage location unresolved: need config.tasksDbPath / env JUSCITE_TASKS_BOARD_DB / env JUSCITE_DATA_DIR', 500)
}

function migrateColumns(db) {
  const cols = db.prepare('PRAGMA table_info(tasks)').all().map((c) => c.name)
  const additions = {
    case_id: 'TEXT', source: "TEXT NOT NULL DEFAULT 'manual'", priority: "TEXT NOT NULL DEFAULT 'normal'",
    origin_kind: 'TEXT', origin_id: 'TEXT', origin_action: 'TEXT', project_id: 'TEXT', handoff: 'TEXT',
  }
  for (const [col, type] of Object.entries(additions)) {
    if (!cols.includes(col)) db.exec(`ALTER TABLE tasks ADD COLUMN ${col} ${type}`)
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS tasks_origin_unique ON tasks(origin_kind,origin_id,origin_action) WHERE origin_kind IS NOT NULL')
  if (!cols.includes('state_managed')) {
    db.exec('ALTER TABLE tasks ADD COLUMN state_managed INTEGER NOT NULL DEFAULT 1')
    db.exec("UPDATE tasks SET state_managed=0 WHERE origin_kind IS NULL OR status!='queued'")
  }
}

function ensureEventTriggers(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, case_id TEXT,
      action TEXT NOT NULL, payload_json TEXT NOT NULL DEFAULT '{}',
      actor TEXT NOT NULL DEFAULT 'butler', created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS task_events_case ON task_events(case_id, id);
    CREATE TRIGGER IF NOT EXISTS tasks_created AFTER INSERT ON tasks BEGIN
      INSERT INTO task_events(task_id, case_id, action, created_at)
      VALUES (NEW.id, NEW.case_id, CASE WHEN NEW.origin_kind IS NULL THEN 'create' ELSE 'derive' END, unixepoch('subsec') * 1000);
    END;
    CREATE TRIGGER IF NOT EXISTS tasks_changed AFTER UPDATE ON tasks BEGIN
      INSERT INTO task_events(task_id, case_id, action, created_at)
      SELECT OLD.id, OLD.case_id, 'move', unixepoch('subsec') * 1000 WHERE OLD.case_id IS NOT NEW.case_id;
      INSERT INTO task_events(task_id, case_id, action, created_at)
      VALUES (NEW.id, NEW.case_id, CASE WHEN OLD.case_id IS NOT NEW.case_id THEN 'move'
        WHEN NEW.status = 'cancelled' THEN 'remove' ELSE 'update' END, unixepoch('subsec') * 1000);
    END;
    CREATE TRIGGER IF NOT EXISTS tasks_removed AFTER DELETE ON tasks BEGIN
      INSERT INTO task_events(task_id, case_id, action, created_at)
      VALUES (OLD.id, OLD.case_id, 'remove', unixepoch('subsec') * 1000);
    END;
    CREATE TRIGGER IF NOT EXISTS task_events_no_update BEFORE UPDATE ON task_events BEGIN SELECT RAISE(ABORT, 'append_only'); END;
    CREATE TRIGGER IF NOT EXISTS task_events_no_delete BEFORE DELETE ON task_events BEGIN SELECT RAISE(ABORT, 'append_only'); END;
  `)
}

export function openTasksBoardDatabase(dbPath) {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
      due TEXT, thread_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, subject TEXT, payload_json TEXT, created_at INTEGER NOT NULL
    );`)
  migrateColumns(db)
  ensureEventTriggers(db)
  return db
}

const clampLimit = (raw, fallback = 100) => {
  const n = Number(raw)
  return !Number.isFinite(n) || n <= 0 ? fallback : Math.min(Math.floor(n), 500)
}

function rowToTask(r) {
  return r === undefined ? undefined : {
    id: r.id, title: r.title, status: ['done', 'cancelled'].includes(r.status) ? r.status : 'queued',
    due: r.due, threadId: r.thread_id, caseId: r.case_id, source: r.source ?? 'manual', priority: r.priority ?? 'normal',
    origin: r.origin_kind ? { kind: r.origin_kind, id: r.origin_id, action: r.origin_action } : null,
    originStateManaged: !!r.origin_kind && r.state_managed === 1,
    remainingDays: r.status === 'queued' && typeof r.due === 'string' && validDateString(r.due) ? dayDiff(r.due, todayIso()) : null,
    createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
  }
}

function buildTodoSection(todos) {
  if (todos.length === 0) return '- （暂无待办）'
  return todos.map((t) => `- [${t.done ? 'x' : ' '}] ${t.title.replace(/[\r\n]+/g, ' ').trim()}${t.due?.trim() ? `（截止：${t.due.trim()}）` : ''}`).join('\n')
}

export function syncCaseWorkspaceTodos(caseDir, caseTitle, todos) {
  if (!existsSync(caseDir)) return
  const agentsPath = join(caseDir, 'AGENTS.md'), section = buildTodoSection(todos)
  if (!existsSync(agentsPath)) { writeFileSync(agentsPath, `# ${caseTitle}\n\n## 待办\n\n${section}\n`, 'utf8'); return }
  const current = readFileSync(agentsPath, 'utf8'), matched = /^## 待办\s*$/m.exec(current)
  const next = matched ? (() => {
    const bodyStart = matched.index + matched[0].length
    const nextHeading = /^##(?!#)\s+/m.exec(current.slice(bodyStart))
    const bodyEnd = nextHeading ? bodyStart + nextHeading.index : current.length
    const suffix = current.slice(bodyEnd).replace(/^\s*/, '\n\n')
    return `${current.slice(0, matched.index)}## 待办\n\n${section}${suffix || '\n'}`
  })() : `${current.trimEnd()}\n\n## 待办\n\n${section}\n`
  if (next !== current) writeFileSync(agentsPath, next, 'utf8')
}

const providerCaseRead = (config, caseId, request) => safeProviderRead(config, `${PROVIDER_BASE}/cases?id=${encodeURIComponent(caseId)}`, request)

async function caseWorkspaceOf(config, caseId, request) {
  const dataDir = typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : ''
  if (dataDir === '') return null
  const r = await providerCaseRead(config, caseId, request)
  if (r.status !== 200 || !r.body || typeof r.body !== 'object') return null
  const title = typeof r.body.case?.title === 'string' && r.body.case.title.trim() !== '' ? r.body.case.title : '未命名案件'
  return { dir: join(dataDir, ...CASES_AREA_SEGMENTS, caseId), title }
}

function createTaskRow(db, getTask, input) {
  const now = Date.now()
  const channel = typeof input.sourceChannel === 'string' ? input.sourceChannel.trim() : ''
  const pendingId = typeof input.pendingId === 'string' ? input.pendingId.trim() : ''
  if (channel && pendingId) {
    return atomicTx(db, () => {
      const originKey = { kind: `channel:${channel}`, id: pendingId, action: 'confirm' }
      const previous = db.prepare('SELECT * FROM tasks WHERE origin_kind=? AND origin_id=? AND origin_action=?').get(originKey.kind, originKey.id, originKey.action)
      if (previous) return { ...rowToTask(previous), created: false }
      const id = `task_${randomUUID()}`
      db.prepare(`INSERT INTO tasks (id, title, status, due, thread_id, case_id, source, priority, origin_kind, origin_id, origin_action, created_at, updated_at)
        VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        id, input.title, input.due ?? null, input.threadId ?? null, input.caseId ?? null,
        input.source ?? 'manual', input.priority ?? 'normal', originKey.kind, originKey.id, originKey.action, now, now,
      )
      return getTask(id)
    })
  }
  const id = `task_${randomUUID()}`
  db.prepare(`INSERT INTO tasks (id, title, status, due, thread_id, case_id, source, priority, created_at, updated_at)
    VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)`).run(
    id, input.title, input.due ?? null, input.threadId ?? null, input.caseId ?? null, input.source ?? 'manual', input.priority ?? 'normal', now, now,
  )
  return getTask(id)
}

function queryBoard(db, opts = {}) {
  const today = todayIso(), terms = [], args = []
  if (opts.caseId) { terms.push('case_id=?'); args.push(opts.caseId) }
  if (opts.q) { terms.push('(title LIKE ? OR id LIKE ?)'); args.push('%' + opts.q + '%', '%' + opts.q + '%') }
  if (opts.priority) { terms.push('priority=?'); args.push(opts.priority) }
  const where = terms.length ? 'WHERE ' + terms.join(' AND ') : ''
  const counts = db.prepare(`SELECT SUM(status='queued') queued,SUM(status='done') done,SUM(status='cancelled') cancelled,
    SUM(status='queued' AND date(due)=due AND due<?) overdue,SUM(status='queued' AND due=?) today FROM tasks ${where}`).get(today, today, ...args)
  if (opts.status && opts.status !== 'all') { terms.push('status=?'); args.push(opts.status) }
  else if (opts.status !== 'all') terms.push("status!='cancelled'")
  if (opts.due === 'undated') terms.push("status='queued' AND (due IS NULL OR due='')")
  else if (opts.due) {
    terms.push("status='queued' AND date(due)=due")
    if (opts.due === 'overdue') { terms.push('due<?'); args.push(today) }
    if (opts.due === 'today') { terms.push('due=?'); args.push(today) }
    if (opts.due === 'upcoming') { terms.push('due>?'); args.push(today) }
  }
  const filtered = terms.length ? 'WHERE ' + terms.join(' AND ') : ''
  const total = Number(db.prepare(`SELECT COUNT(*) n FROM tasks ${filtered}`).get(...args).n)
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(opts.pageSize) || 20))), page = Math.max(1, Math.floor(Number(opts.page) || 1))
  const order = opts.sort === 'priority' ? "CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,(due IS NULL),due"
    : opts.sort === 'updatedAt' ? 'updated_at DESC' : "(status!='queued'),(due IS NULL OR due=''),due,CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END"
  const tasks = db.prepare(`SELECT * FROM tasks ${filtered} ORDER BY ${order},created_at,id LIMIT ? OFFSET ?`).all(...args, pageSize, (page - 1) * pageSize).map(rowToTask)
  return { ok: true, tasks, total, page, pageSize, asOf: today, counts: Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, Number(v || 0)])) }
}

function queryDashboard(db) {
  const today = todayIso(), end = new Date(Date.parse(today + 'T00:00:00Z') + 7 * DAY_MS).toISOString().slice(0, 10)
  const counts = db.prepare("SELECT count(*) total,SUM(status='queued') queued,SUM(status='done') done,SUM(status='cancelled') cancelled,SUM(status='queued' AND date(due)=due AND due<?) overdue,SUM(status='queued' AND due=?) today,SUM(status='queued' AND (due IS NULL OR due='' OR date(due) IS NULL OR date(due)!=due)) undated FROM tasks").get(today, today)
  const totals = Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, Number(v || 0)]))
  const urgentWhere = "status='queued' AND date(due)=due AND due<=?"
  const urgentTotal = Number(db.prepare('SELECT count(*) n FROM tasks WHERE ' + urgentWhere).get(end).n)
  const items = db.prepare(`SELECT * FROM tasks WHERE ${urgentWhere} ORDER BY due,CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,created_at,id LIMIT 8`).all(end).map(rowToTask)
  const week = db.prepare("SELECT id,title,due date,case_id caseId,priority FROM tasks WHERE status='queued' AND date(due)=due AND due>=? AND due<=? ORDER BY due,id").all(today, end)
  return { ok: true, as_of: today, totals, completion: { done: totals.done, total: totals.queued + totals.done }, urgent: { items, total: urgentTotal, limit: 8, window: 'overdue+today+next7', ordering: 'date_then_priority' }, week }
}

function deriveTaskRow(db, getTask, auditAppend, input) {
  return atomicTx(db, () => {
    const { kind, id: originId, action } = input.origin
    const previous = db.prepare('SELECT * FROM tasks WHERE origin_kind=? AND origin_id=? AND origin_action=?').get(kind, originId, action)
    if (previous) return { task: rowToTask(previous), created: false }
    const now = Date.now(), id = `task_${randomUUID()}`
    db.prepare('INSERT INTO tasks(id,title,status,due,case_id,source,priority,origin_kind,origin_id,origin_action,created_at,updated_at) VALUES(?,?,\'queued\',?,?,?,?,?,?,?,?,?)')
      .run(id, input.title, input.due ?? null, input.caseId, 'derived', input.priority ?? 'normal', kind, originId, action, now, now)
    if (kind === 'nonlit-service') db.prepare('UPDATE tasks SET project_id=?,handoff=?,state_managed=0 WHERE id=?').run(input.projectId, JSON.stringify(input.handoff), id)
    if (kind === 'compliance-remedy') db.prepare('UPDATE tasks SET state_managed=0 WHERE id=?').run(id)
    auditAppend({ kind: 'task.derive', subject: id, payload: { origin: input.origin, caseId: input.caseId } })
    return { task: getTask(id), created: true }
  })
}

function changeTaskStatus(db, getTask, auditAppend, id, status, { automatic = false } = {}) {
  return atomicTx(db, () => {
    const current = getTask(id)
    if (!current) return { notFound: true }
    if (automatic && !current.originStateManaged) return { task: current, applied: false, reason: 'manual_state_preserved' }
    if (current.status === status) return { task: current, applied: false }
    if (!automatic && current.status === 'cancelled' && status === 'done') return { conflict: true }
    db.prepare('UPDATE tasks SET status=?,state_managed=?,updated_at=? WHERE id=?').run(status, automatic ? 1 : 0, Date.now(), id)
    auditAppend({
      kind: automatic ? 'task.origin-state' : status === 'done' ? 'task.toggle' : status === 'queued' ? 'task.restore' : 'task.cancel',
      subject: id, payload: { status, automatic, ...(status === 'done' ? { done: true } : {}) },
    })
    return { task: getTask(id), applied: true }
  })
}

function mutateTaskFields(db, getTask, id, sql, args) {
  const cur = getTask(id)
  if (!cur) return { notFound: true }
  if (cur.origin?.kind === 'nonlit-service') throw new TasksApiError('conflict', '关联任务须从原项目核对条件及交接', 409)
  db.prepare(sql).run(...args, Date.now(), id)
  return { task: getTask(id) }
}

function listAuditEvents(db, opts = {}) {
  const limit = clampLimit(opts.limit, 200)
  const rows = opts.kind ? db.prepare('SELECT * FROM audit_events WHERE kind = ? ORDER BY created_at DESC, id LIMIT ?').all(opts.kind, limit)
    : db.prepare('SELECT * FROM audit_events ORDER BY created_at DESC, id LIMIT ?').all(limit)
  return rows.map((r) => ({ id: r.id, kind: r.kind, subject: r.subject, payload: r.payload_json ? JSON.parse(r.payload_json) : null, createdAt: Number(r.created_at) }))
}

async function requireCaseRefHelper(deps, caseId, request) {
  if (!caseId) return
  const exists = deps.caseExists ? await deps.caseExists(caseId) : await providerCaseRead(deps.config, caseId, request).then((r) => (r.status === 200 ? true : r.status === 404 ? false : null))
  if (exists === null) throw new TasksApiError('capability_unavailable', 'case registry lookup is unavailable (data-provider loopback not reachable)', 503)
  if (!exists) throw new TasksApiError('validation_error', '关联案件不存在', 400)
}

export function createTasksBoardService(db, deps = {}) {
  const auditAppend = deps.auditAppend ?? ((input) => db.prepare('INSERT INTO audit_events (id, kind, subject, payload_json, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(`aud_${randomUUID()}`, input.kind, input.subject ?? null, input.payload === undefined ? null : JSON.stringify(input.payload), Date.now()))
  const get = (id) => rowToTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id))
  const svc = {
    listEvents(caseId, since) {
      if (typeof caseId !== 'string' || !caseId.trim() || caseId !== caseId.trim() || !/^(0|[1-9]\d*)$/.test(String(since)) || !Number.isSafeInteger(Number(since))) throw new TasksApiError('validation_error', '请提供明确的案件及有效游标', 400)
      const events = db.prepare('SELECT id, task_id AS taskId, case_id AS caseId, action, actor, created_at AS createdAt FROM task_events WHERE case_id = ? AND id > ? ORDER BY id LIMIT 200').all(caseId, Number(since))
      return { events, since: events.at(-1)?.id ?? Number(since), more: events.length === 200 }
    },
    async authorizeEvents(caseId, request) {
      if (!caseId || caseId !== caseId.trim()) throw new TasksApiError('validation_error', '缺少案件范围', 400)
      const r = await safeProviderRead(deps.config, `${PLUGIN_API_PREFIX}/api/juscite-cases/access/check`, request, { resourceType: 'case', resourceId: caseId, caseId, action: 'view' })
      if (r.status !== 200 || r.body?.allowed !== true || r.body.caseId !== caseId) throw new TasksApiError('case_view_required', '案件无权查看或不存在', 403)
    },
    create: (input) => createTaskRow(db, get, input),
    derive: (input) => deriveTaskRow(db, get, auditAppend, input),
    get,
    getByOrigin: (o) => rowToTask(db.prepare('SELECT * FROM tasks WHERE origin_kind=? AND origin_id=? AND origin_action=?').get(o.kind, o.id, o.action)),
    board: (opts) => queryBoard(db, opts),
    dashboard: () => queryDashboard(db),
    changeStatus: (id, status, opts) => changeTaskStatus(db, get, auditAppend, id, status, opts),
    list: (opts = {}) => (opts.status
      ? db.prepare('SELECT * FROM tasks WHERE status = ? ORDER BY created_at DESC, id LIMIT ?').all(opts.status, clampLimit(opts.limit))
      : db.prepare("SELECT * FROM tasks WHERE status!='cancelled' ORDER BY created_at DESC, id LIMIT ?").all(clampLimit(opts.limit))).map(rowToTask),
    listByCase: (caseId, limit = 500) => db.prepare("SELECT * FROM tasks WHERE case_id = ? AND status!='cancelled' ORDER BY (status = 'done') ASC, (due IS NULL OR due = '') ASC, due ASC, created_at ASC, id ASC LIMIT ?").all(caseId, clampLimit(limit)).map(rowToTask),
    complete(id) {
      const cur = get(id)
      if (!cur) return { notFound: true }
      if (cur.status === 'done') return { conflict: true }
      db.prepare("UPDATE tasks SET status = 'done', updated_at = ? WHERE id = ?").run(Date.now(), id)
      return { task: get(id) }
    },
    update: (id, input) => mutateTaskFields(db, get, id, 'UPDATE tasks SET title = ?, due = ?, case_id = ?, priority=?, updated_at = ? WHERE id = ?', [input.title, input.due, input.caseId, input.priority ?? get(id)?.priority]),
    setDue: (id, due) => mutateTaskFields(db, get, id, 'UPDATE tasks SET due = ?, updated_at = ? WHERE id = ?', [due]),
    remove(id) {
      const cur = get(id)
      if (!cur) return { notFound: true }
      if (cur.origin) db.prepare("UPDATE tasks SET status='cancelled',state_managed=0,updated_at=? WHERE id=?").run(Date.now(), id)
      else db.prepare('DELETE FROM tasks WHERE id = ?').run(id)
      return { removed: cur }
    },
    count: () => Number(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n),
    listAudit: (opts) => listAuditEvents(db, opts),
    close: () => db.close(),
    syncTodos: async (caseId, request) => {
      if (!caseId) return
      try {
        const ws = deps.caseWorkspace ? await deps.caseWorkspace(caseId) : await caseWorkspaceOf(deps.config, caseId, request)
        if (ws) syncCaseWorkspaceTodos(ws.dir, ws.title || '未命名案件', svc.listByCase(caseId).map((t) => ({ title: t.title, done: t.status === 'done', due: t.due })))
      } catch { /* fail-silent */ }
    },
    requireCaseRef: (caseId, request) => requireCaseRefHelper(deps, caseId, request),
    audit: (kind, subject, payload) => auditAppend({ kind, subject, payload }),
  }
  return svc
}

export function mountTasksFace(ctx, config, deps = {}) {
  const db = openTasksBoardDatabase(resolveTasksDbPath(config))
  const svc = createTasksBoardService(db, { ...deps, config })
  ctx.effect(() => () => { try { db.close() } catch {} })
  registerTasksFaceRoutes(ctx, { TasksApiError, db, svc, config, deps, deriveTaskRouteReceipt })
  return { svc, db }
}
