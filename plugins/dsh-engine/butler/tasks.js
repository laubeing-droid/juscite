/**
 * Juscite butler tasks — Host half (日程待办域搬迁 2026-11-25).
 *
 * 自 runtime 过渡件 juscite.tasks.board（M10 律所待办，C3 首批+批6）语义逐函数
 * 移植；runtime 模块与 /v1/juscite.tasks.board/* 6 条路由随搬迁退役（I-1 表行
 * −6），承接面 = 本件 6 条 G2 exact 路由[tasks 双面合一条；含审计账读出口共
 * 6 注册行]（响应 JSON 逐字段保持 runtime 版）：
 *
 *   POST /api/juscite-butler/tasks                    建待办（title 必填/due
 *                                                     YYYY-MM-DD/caseId 关联校验）
 *   GET  /api/juscite-butler/tasks?status=&limit=&caseId=   列表；caseId 在场 =
 *                                                     #108 caseList 语义（排序
 *                                                     done ASC → due 空值殿后 →
 *                                                     due ASC → 插入序）
 *   POST /api/juscite-butler/tasks/complete           单向推进 queued→done
 *                                                     （done 再裁决 409/unknown
 *                                                     404；body/query 传 id）
 *   POST /api/juscite-butler/tasks/update             #110 全量替换 title/due/
 *                                                     caseId（''→null 清关联）
 *   POST /api/juscite-butler/tasks/due                #111 setDue
 *   POST /api/juscite-butler/tasks/delete             #112 remove（删行+原案
 *                                                     AGENTS.md 同步）
 *   GET  /api/juscite-butler/tasks/audit-events       插件域审计账只读面
 *
 * 存储（零数据迁移）：node:sqlite 直读直写 runtime 既有模块库文件
 *   <JUSCITE_DATA_DIR>/modules/juscite.tasks.board.db（tasks 表 DDL+幂等列迁移
 *   case_id/source 与 runtime TasksBoardStore 逐字一致；WAL；better-sqlite3↔
 *   node:sqlite 同文件互读写实测过=#124 批1a 先例）。定位链 config.tasksDbPath
 *   > env JUSCITE_TASKS_BOARD_DB > env JUSCITE_DATA_DIR（serve-entry 装配前
 *   注入）；全链无着落 = 挂载期具名抛错 fail-closed，不静默开第二份数据面
 *   （cases 包 resolveRegistryPaths 同口径）。
 *
 * 审计随迁：task.add/toggle/update/due/remove 五类 kind 原名落本库 audit_events
 * 表（只追加）+/tasks/audit-events 读出口——M19 链不再收待办域事件=具名记账
 * （#124 案件域/文书域同款）。批5-02（issue #9）W1 语义说明：runtime 形态的
 * 「auditAppend 缺位=写前 503 具名拒写」在本件为结构保证（审计 sink=同一库
 * 句柄，挂载即在场，不存在缺位态；挂载 fail-closed 已拒掉无库面）——落链异常
 * 仍具名 500，业务行先落行后审计的原序保持（跨账非原子边界声明随迁；同文件
 * 后语义更强但契约不额外主张）。
 *
 * 关联案件校验（create/update 带 caseId 时）：缺案具名 400「关联案件不存在」
 * 原文；查找通道=提供方标准接口（#94 第六节裁定：插件读数据经 data-provider
 * 标准接口，不直开他包库文件——schedule-links「cases store 不直开」同纪律）：
 *   GET <PROVIDER_BASE>/cases?id=X → 200=在案（title 同面取回）/404=缺案/其余
 *   （503 env 缺失、502 回环失败）=查找不可用 → capability_unavailable 503
 *   具名拒写（runtime「回调缺位=503 fail-closed 不静默放行」同语义）。
 *
 * AGENTS.md 同步（workspace.js syncCaseWorkspaceTodos/buildTodoSection EXACT
 * 移植）：目录=<JUSCITE_DATA_DIR>/modules/juscite.cases.registry/cases/<id>
 * （runtime 装配段同式推导；JUSCITE_DATA_DIR 缺失=不同步 fail-silent——同步是
 * 附属面，不阻断主操作），标题经 /cases?id= 同面取回；缺文件建 `# <案件标题>`
 * 骨架、空清单「- （暂无待办）」；只写「## 待办」节不越界。触发序照原版：
 * create/complete/due/remove 同步本案、update 旧案先同步换案再同步。
 *
 * 错误面：RuntimeApiError 同语义具名面 {code,message}+HTTP status（validation_
 * error 400 / not_found 404 / conflict 409 / capability_unavailable 503；#124
 * 批1b NamedApiError 先例同款）——本件为 runtime 读/写路由移植件，错误契约随
 * 原路形；本包既有巡检路由的 {ok,error} 面零触碰（器官禁令）。
 *
 * @module tasks
 */

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** 提供方标准接口基路径（与 butler 主件同款 #122 步3 分派行）。 */
const PROVIDER_BASE = '/v1/dsh/plugin-api/api/juscite-data-provider'

/** 案件文件区根（runtime 装配段同式：<JUSCITE_DATA_DIR>/modules/<cases 模块>/cases）。 */
const CASES_AREA_SEGMENTS = ['modules', 'juscite.cases.registry', 'cases']

/** 具名 API 错误（runtime RuntimeApiError 同语义：code + HTTP status）。 */
export class TasksApiError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

const DUE_RE = /^\d{4}-\d{2}-\d{2}$/

/** Resolve the tasks database path (config > env > JUSCITE_DATA_DIR). */
export function resolveTasksDbPath(config) {
  if (typeof config?.tasksDbPath === 'string' && config.tasksDbPath.trim() !== '') return config.tasksDbPath
  const envDb = typeof process.env.JUSCITE_TASKS_BOARD_DB === 'string' ? process.env.JUSCITE_TASKS_BOARD_DB.trim() : ''
  if (envDb !== '') return envDb
  const dataDir = typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : ''
  if (dataDir !== '') return join(dataDir, 'modules', 'juscite.tasks.board.db')
  throw new TasksApiError(
    'storage_unresolved',
    'tasks board storage location unresolved: need config.tasksDbPath / env JUSCITE_TASKS_BOARD_DB / env JUSCITE_DATA_DIR'
      + '（runtime serve-entry 在插件装配前把 runtime dataDir 注入 JUSCITE_DATA_DIR；'
      + '全链无着落=挂载期具名抛错 fail-closed，不静默开第二份数据面）',
    500,
  )
}

/**
 * Open (or create) the tasks-board database, its schema and the plugin-domain
 * audit account. DDL/列迁移与 runtime TasksBoardStore 逐字一致（零数据迁移）。
 * @param {string} dbPath - path to `juscite.tasks.board.db`.
 * @returns {DatabaseSync} the open writable database handle.
 */
export function openTasksBoardDatabase(dbPath) {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      due TEXT,
      thread_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      subject TEXT,
      payload_json TEXT,
      created_at INTEGER NOT NULL
    );
  `)
  migrateColumns(db)
  return db
}

/** 批6 #108/#110：case_id / source 列幂等迁移（既有库 ALTER 追加，新库 CREATE
 * 后补齐同形状）。 */
function migrateColumns(db) {
  const cols = db.prepare('PRAGMA table_info(tasks)').all().map((c) => c.name)
  if (!cols.includes('case_id')) db.exec('ALTER TABLE tasks ADD COLUMN case_id TEXT')
  if (!cols.includes('source')) db.exec("ALTER TABLE tasks ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'")
}

function clampLimit(raw) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 100
  return Math.min(Math.floor(n), 500)
}

function rowToTask(r) {
  return r === undefined ? undefined : {
    id: r.id,
    title: r.title,
    status: r.status === 'done' ? 'done' : 'queued',
    due: r.due,
    threadId: r.thread_id,
    caseId: r.case_id,
    source: r.source ?? 'manual',
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }
}

/* ------------------------------------------------- AGENTS.md 同步（EXACT 移植）-- */

function buildTodoSection(todos) {
  if (todos.length === 0) return '- （暂无待办）'
  return todos
    .map((todo) => {
      const title = todo.title.replace(/[\r\n]+/g, ' ').trim()
      const due = todo.due?.trim() ? `（截止：${todo.due.trim()}）` : ''
      return `- [${todo.done ? 'x' : ' '}] ${title}${due}`
    })
    .join('\n')
}

export function syncCaseWorkspaceTodos(caseDir, caseTitle, todos) {
  if (!existsSync(caseDir)) return
  const agentsPath = join(caseDir, 'AGENTS.md')
  const section = buildTodoSection(todos)
  if (!existsSync(agentsPath)) {
    writeFileSync(agentsPath, `# ${caseTitle}\n\n## 待办\n\n${section}\n`, 'utf8')
    return
  }
  const current = readFileSync(agentsPath, 'utf8')
  const heading = /^## 待办\s*$/m
  const matched = heading.exec(current)
  const next = matched
    ? (() => {
        const bodyStart = matched.index + matched[0].length
        const nextHeading = /^##\s+/m.exec(current.slice(bodyStart))
        const bodyEnd = nextHeading ? bodyStart + nextHeading.index : current.length
        const suffix = current.slice(bodyEnd).replace(/^\s*/, '\n\n')
        return `${current.slice(0, matched.index)}## 待办\n\n${section}${suffix || '\n'}`
      })()
    : `${current.trimEnd()}\n\n## 待办\n\n${section}\n`
  writeFileSync(agentsPath, next, 'utf8')
}

/* ------------------------------------------------------- 提供方查找通道 ---- */

/** Resolve the runtime loopback base URL (config > env); '' when unconfigured. */
function resolveBaseUrl(config) {
  if (typeof config?.baseUrl === 'string' && config.baseUrl.trim() !== '') {
    return config.baseUrl.trim().replace(/\/+$/, '')
  }
  const fromEnv = typeof process.env.JUSCITE_RUNTIME_URL === 'string' ? process.env.JUSCITE_RUNTIME_URL.trim() : ''
  return fromEnv === '' ? '' : fromEnv.replace(/\/+$/, '')
}

/** 提供方单案读（/cases?id=；返回 {status, body}；不抛）。 */
async function providerCaseRead(config, caseId) {
  const base = resolveBaseUrl(config)
  if (base === '') return { status: 0, body: null }
  const token = typeof process.env.JUSCITE_RUNTIME_TOKEN === 'string' ? process.env.JUSCITE_RUNTIME_TOKEN.trim() : ''
  try {
    const res = await fetch(`${base}${PROVIDER_BASE}/cases?id=${encodeURIComponent(caseId)}`, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        ...(token === '' ? {} : { authorization: `Bearer ${token}` }),
      },
      signal: AbortSignal.timeout(20_000),
    })
    const body = await res.json().catch(() => null)
    return { status: res.status, body }
  } catch {
    return { status: 0, body: null }
  }
}

/** 在案性三态：true=在案 / false=缺案(404) / null=查找不可用（503 fail-closed）。 */
async function caseExistsOf(config, caseId) {
  const r = await providerCaseRead(config, caseId)
  if (r.status === 200) return true
  if (r.status === 404) return false
  return null
}

/** 案件文件区定位：dir=案件文件区根/<id>（JUSCITE_DATA_DIR 同式推导），title
 * 经提供方同面取回；任一不着落 = null（同步 fail-silent 照原版）。 */
async function caseWorkspaceOf(config, caseId) {
  const dataDir = typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : ''
  if (dataDir === '') return null
  const r = await providerCaseRead(config, caseId)
  if (r.status !== 200 || !r.body || typeof r.body !== 'object') return null
  const title = typeof r.body.case?.title === 'string' && r.body.case.title.trim() !== '' ? r.body.case.title : '未命名案件'
  return { dir: join(dataDir, ...CASES_AREA_SEGMENTS, caseId), title }
}

/* ----------------------------------------------------------------- 服务核 ---- */

/**
 * Build the tasks-board service over one open database.
 * @param {DatabaseSync} db - handle from {@link openTasksBoardDatabase}.
 * @param {object} [deps] - { config, caseExists, caseWorkspace, auditAppend }
 *   （caseExists/caseWorkspace/auditAppend 缺省由本件装配；探针可注入合成面）。
 */
export function createTasksBoardService(db, deps = {}) {
  const auditAppend = deps.auditAppend ?? ((input) => {
    db.prepare('INSERT INTO audit_events (id, kind, subject, payload_json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(`aud_${randomUUID()}`, input.kind, input.subject ?? null, input.payload === undefined ? null : JSON.stringify(input.payload), Date.now())
  })

  const svc = {
    create(input) {
      const now = Date.now()
      const id = `task_${randomUUID()}`
      db.prepare(
        `INSERT INTO tasks (id, title, status, due, thread_id, case_id, source, created_at, updated_at)
         VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?)`,
      ).run(id, input.title, input.due ?? null, input.threadId ?? null, input.caseId ?? null, input.source ?? 'manual', now, now)
      return this.get(id)
    },

    get(id) {
      return rowToTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id))
    },

    list(opts = {}) {
      const limit = clampLimit(opts.limit)
      const rows = opts.status
        ? db.prepare('SELECT * FROM tasks WHERE status = ? ORDER BY created_at DESC, id LIMIT ?').all(opts.status, limit)
        : db.prepare('SELECT * FROM tasks ORDER BY created_at DESC, id LIMIT ?').all(limit)
      return rows.map(rowToTask)
    },

    /** #108 caseList（原版 ORDER BY done ASC, (due IS NULL OR due = ''), due
     * ASC, rowid 同款——done 未完成排前；rowid 对齐 created_at, id 插入序）。 */
    listByCase(caseId, limit = 500) {
      return db.prepare(
        `SELECT * FROM tasks WHERE case_id = ?
         ORDER BY (status = 'done') ASC, (due IS NULL OR due = '') ASC, due ASC, created_at ASC, id ASC
         LIMIT ?`,
      ).all(caseId, clampLimit(limit)).map(rowToTask)
    },

    /** 单向推进 queued → done（借 harness run 编排口径）。done 再裁决 → 409；
     * unknown → 404。 */
    complete(id) {
      const cur = this.get(id)
      if (!cur) return { notFound: true }
      if (cur.status === 'done') return { conflict: true }
      db.prepare(`UPDATE tasks SET status = 'done', updated_at = ? WHERE id = ?`).run(Date.now(), id)
      return { task: this.get(id) }
    },

    /** #110 update（原版 tasks:update 语义：title/due/caseId 三字段全量替换；
     * 不限状态——done 任务标题/期限仍可改，完成推进只走 complete）。 */
    update(id, input) {
      const cur = this.get(id)
      if (!cur) return { notFound: true }
      db.prepare('UPDATE tasks SET title = ?, due = ?, case_id = ?, updated_at = ? WHERE id = ?')
        .run(input.title, input.due, input.caseId, Date.now(), id)
      return { task: this.get(id) }
    },

    /** #111 setDue（原版 tasks:setDue 语义：只动 due 列）。 */
    setDue(id, due) {
      const cur = this.get(id)
      if (!cur) return { notFound: true }
      db.prepare('UPDATE tasks SET due = ?, updated_at = ? WHERE id = ?').run(due, Date.now(), id)
      return { task: this.get(id) }
    },

    /** #112 remove（原版 tasks:remove 语义：删行；返回删前快照供同步/审计）。 */
    remove(id) {
      const cur = this.get(id)
      if (!cur) return { notFound: true }
      db.prepare('DELETE FROM tasks WHERE id = ?').run(id)
      return { removed: cur }
    },

    count() {
      return Number(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n)
    },

    /** 插件域审计账只读出口（倒序截断；kind 可选过滤）。 */
    listAudit(opts = {}) {
      const limitRaw = Number(opts.limit)
      const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 500) : 200
      const rows = opts.kind
        ? db.prepare('SELECT * FROM audit_events WHERE kind = ? ORDER BY created_at DESC, id LIMIT ?').all(opts.kind, limit)
        : db.prepare('SELECT * FROM audit_events ORDER BY created_at DESC, id LIMIT ?').all(limit)
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        subject: r.subject,
        payload: r.payload_json ? JSON.parse(r.payload_json) : null,
        createdAt: Number(r.created_at),
      }))
    },

    close() {
      db.close()
    },
  }

  /** 原版 syncCaseTodos 收敛语义：附属面失败不阻断主操作（fail-silent）。 */
  svc.syncTodos = async (caseId) => {
    if (!caseId) return
    try {
      const ws = deps.caseWorkspace ? await deps.caseWorkspace(caseId) : await caseWorkspaceOf(deps.config, caseId)
      if (!ws) return
      const todos = svc
        .listByCase(caseId)
        .map((t) => ({ title: t.title, done: t.status === 'done', due: t.due }))
      syncCaseWorkspaceTodos(ws.dir, ws.title || '未命名案件', todos)
    } catch {
      // 原版 console.warn 同款 fail-silent：同步失败不回滚主操作
    }
  }

  /** 关联案件校验：缺案 400「关联案件不存在」原文；查找不可用 503 具名拒写。 */
  svc.requireCaseRef = async (caseId) => {
    if (!caseId) return
    const exists = deps.caseExists ? await deps.caseExists(caseId) : await caseExistsOf(deps.config, caseId)
    if (exists === null) {
      throw new TasksApiError('capability_unavailable', 'case registry lookup is unavailable (data-provider loopback not reachable)', 503)
    }
    if (!exists) {
      throw new TasksApiError('validation_error', '关联案件不存在', 400)
    }
  }

  svc.audit = (kind, subject, payload) => auditAppend({ kind, subject, payload })
  return svc
}

/* --------------------------------------------------------------- 路由面 ---- */

/**
 * Register the tasks face (7 G2 exact routes).
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ tasksDbPath?: string, baseUrl?: string }} [config] - 存储定位与
 *   提供方回环地址（与 butler 主件同款 per-request 解析）。
 * @param {object} [deps] - 合成注入面（探针用；缺省=提供方通道）。
 * @returns {{ svc: object }} 服务句柄。
 */
export function mountTasksFace(ctx, config, deps = {}) {
  const db = openTasksBoardDatabase(resolveTasksDbPath(config))
  const svc = createTasksBoardService(db, deps)
  ctx.effect(() => () => { try { db.close() } catch {} })

  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
  /** 路由包装：TasksApiError → {code,message}+status（RuntimeApiError 同语义）。 */
  const tasksRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-butler${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return json(await handler(request))
      } catch (error) {
        if (error instanceof TasksApiError) return json({ code: error.code, message: error.message }, error.status)
        return json({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-butler: /api/juscite-butler${path}`)

  const readBody = async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') return undefined
    const text = await request.text()
    if (text === '') return undefined
    try { return JSON.parse(text) } catch { throw new TasksApiError('validation_error', 'request body must be valid JSON', 400) }
  }
  const q = (request, key) => new URL(request.url).searchParams.get(key)
  const bodyId = (body, request) => String(body?.id ?? q(request, 'id') ?? '')

  // POST /tasks 建待办 + GET /tasks 列表（双面合一条注册；caseId 在场 = #108
  // caseList 语义，原版缺案返空数组不校验存在性，同款）。
  tasksRoute('/tasks', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const b = await readBody(request)
      if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) {
        throw new TasksApiError('validation_error', 'task needs a non-empty string title', 400)
      }
      if (b.due !== undefined && b.due !== null && typeof b.due !== 'string') {
        throw new TasksApiError('validation_error', 'task due must be a string (ISO date)', 400)
      }
      if (typeof b.due === 'string' && b.due.trim() && !DUE_RE.test(b.due.trim())) {
        throw new TasksApiError('validation_error', '截止日期格式应为 YYYY-MM-DD', 400)
      }
      if (b.threadId !== undefined && typeof b.threadId !== 'string') {
        throw new TasksApiError('validation_error', 'task threadId must be a string', 400)
      }
      const caseId = typeof b.caseId === 'string' && b.caseId.trim() ? b.caseId.trim() : undefined
      await svc.requireCaseRef(caseId ?? null)
      const task = svc.create({
        title: b.title,
        ...(typeof b.due === 'string' && b.due.trim() ? { due: b.due.trim() } : {}),
        ...(typeof b.threadId === 'string' ? { threadId: b.threadId } : {}),
        ...(caseId ? { caseId } : {}),
        ...(typeof b.source === 'string' && b.source.trim() ? { source: b.source.trim() } : {}),
      })
      svc.audit('task.add', task.id, { title: task.title, caseId: task.caseId })
      await svc.syncTodos(task.caseId)
      return task
    }
    const caseId = q(request, 'caseId')
    if (caseId !== null && caseId.trim()) {
      const tasks = svc.listByCase(caseId.trim())
      return { tasks, count: tasks.length }
    }
    const status = q(request, 'status') ?? undefined
    if (status && status !== 'queued' && status !== 'done') {
      throw new TasksApiError('validation_error', "task status filter must be 'queued' | 'done'", 400)
    }
    const tasks = svc.list({
      ...(status ? { status } : {}),
      ...(q(request, 'limit') !== null ? { limit: Number(q(request, 'limit')) } : {}),
    })
    return { tasks, count: tasks.length }
  })

  // POST /tasks/complete —— 单向推进 + task.toggle 审计 + 原案 AGENTS.md 同步。
  tasksRoute('/tasks/complete', ['POST'], async (request) => {
    const body = await readBody(request)
    const res = svc.complete(bodyId(body, request))
    if ('notFound' in res) throw new TasksApiError('not_found', `task not found: ${bodyId(body, request)}`, 404)
    if ('conflict' in res) throw new TasksApiError('conflict', `task already done: ${bodyId(body, request)}`, 409)
    svc.audit('task.toggle', res.task.id, { done: true })
    await svc.syncTodos(res.task.caseId)
    return res.task
  })

  // POST /tasks/update —— #110（title 必填 / due / caseId ''→null；原版触发序：
  // 旧案先同步，换案再同步新案）。
  tasksRoute('/tasks/update', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object') throw new TasksApiError('validation_error', 'task update needs a JSON body', 400)
    const title = typeof b.title === 'string' ? b.title.trim() : ''
    if (!title) throw new TasksApiError('validation_error', '待办标题不能为空', 400)
    const due = typeof b.due === 'string' && b.due.trim() ? b.due.trim() : null
    if (due && !DUE_RE.test(due)) throw new TasksApiError('validation_error', '截止日期格式应为 YYYY-MM-DD', 400)
    const rawCaseId = typeof b.caseId === 'string' ? b.caseId.trim() : ''
    const caseId = rawCaseId || null
    await svc.requireCaseRef(caseId)
    const prev = svc.get(bodyId(b, request))
    if (!prev) throw new TasksApiError('not_found', `task not found: ${bodyId(b, request)}`, 404)
    const res = svc.update(bodyId(b, request), { title, due, caseId })
    if ('notFound' in res) throw new TasksApiError('not_found', `task not found: ${bodyId(b, request)}`, 404)
    svc.audit('task.update', res.task.id, { title, due, caseId })
    if (prev.caseId) await svc.syncTodos(prev.caseId)
    if (caseId && caseId !== prev.caseId) await svc.syncTodos(caseId)
    return res.task
  })

  // POST /tasks/due —— #111 setDue。
  tasksRoute('/tasks/due', ['POST'], async (request) => {
    const b = await readBody(request)
    const due = b && typeof b.due === 'string' && b.due.trim() ? b.due.trim() : null
    if (due && !DUE_RE.test(due)) throw new TasksApiError('validation_error', '截止日期格式应为 YYYY-MM-DD', 400)
    const res = svc.setDue(bodyId(b, request), due)
    if ('notFound' in res) throw new TasksApiError('not_found', `task not found: ${bodyId(b, request)}`, 404)
    svc.audit('task.due', res.task.id, { due: due ?? '未设置' })
    await svc.syncTodos(res.task.caseId)
    return res.task
  })

  // POST /tasks/delete —— #112 remove。
  tasksRoute('/tasks/delete', ['POST'], async (request) => {
    const body = await readBody(request)
    const res = svc.remove(bodyId(body, request))
    if ('notFound' in res) throw new TasksApiError('not_found', `task not found: ${bodyId(body, request)}`, 404)
    svc.audit('task.remove', res.removed.id)
    await svc.syncTodos(res.removed.caseId)
    return { removed: true, task: res.removed }
  })

  // GET /tasks/audit-events —— 插件域审计账只读面（kind/limit 过滤）。
  tasksRoute('/tasks/audit-events', ['GET', 'HEAD'], async (request) => {
    const kind = q(request, 'kind') ?? undefined
    const events = svc.listAudit({ ...(kind ? { kind } : {}), limit: q(request, 'limit') ?? undefined })
    return { events, count: events.length }
  })

  return { svc, db }
}
