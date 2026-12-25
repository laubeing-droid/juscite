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
 * 骨架、空清单「- （暂无待办）」；只写「## 待办」节不越界。触发序照技术储备原型：
 * create/complete/due/remove 同步本案、update 旧案先同步换案再同步。
 *
 * 错误面：RuntimeApiError 同语义具名面 {code,message}+HTTP status（validation_
 * error 400 / not_found 404 / conflict 409 / capability_unavailable 503；#124
 * 批1b NamedApiError 先例同款）——本件为 runtime 读/写路由移植件，错误契约随
 * 原路形；本包既有巡检路由的 {ok,error} 面零触碰（器官禁令）。
 *
 * @module tasks
 */

import { createHash, randomUUID } from 'node:crypto'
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

/** A1183 任务路由回执版本（固定案内 workspace 类型识别；与早期旧协议不互通）。 */
export const TASK_ROUTE_VERSION = 'juscite.butler.task-route/v1'

/**
 * 任务路由回执哈希：UTF-8 JSON 固定顺序数组
 * [juscite.butler.task-route/v1, caseId, case-workspace, taskId] 单次 SHA-256。
 * 不含标题/到期日/路径/线程 ID/parent/base/dirty——改标题、改到期日、移动工作区
 * 目录或重启均稳定。导出仅供探针直调。
 */
export function taskRouteSha256(caseId, taskId) {
  const payload = JSON.stringify([TASK_ROUTE_VERSION, String(caseId), 'case-workspace', String(taskId)])
  return createHash('sha256').update(payload, 'utf8').digest('hex')
}

/**
 * 纯函数回执投影：只从已授权当前待办行读 task.id 与 caseId；无案/错案/取消
 * 一律 null（不搜索相近任务、不暴露部分信息）。
 */
export function deriveTaskRouteReceipt(task, requestedCaseId) {
  if (!task || typeof task !== 'object' || typeof task.id !== 'string' || task.id === '') return null
  if (task.status === 'cancelled' || task.status === 'deleted') return null
  const taskCaseId = typeof task.caseId === 'string' ? task.caseId.trim() : ''
  const requestCaseId = typeof requestedCaseId === 'string' ? requestedCaseId.trim() : ''
  if (taskCaseId === '' || requestCaseId === '' || taskCaseId !== requestCaseId) return null
  return {
    ok: true,
    taskRouteVersion: TASK_ROUTE_VERSION,
    caseId: taskCaseId,
    taskId: task.id,
    taskRouteSha256: taskRouteSha256(taskCaseId, task.id),
  }
}

const DUE_RE = /^\d{4}-\d{2}-\d{2}$/
const validDate = value => DUE_RE.test(value) && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value
const PRIORITIES = ['low', 'normal', 'high']
const todayKey = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` }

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
  db.exec('PRAGMA busy_timeout = 5000')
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
  // P14-W72（A1040）：任务事件只增流。触发器与业务写同一 SQLite 事务，
  // 覆盖 create/derive/update/complete/setDue/remove/跨案移动；payload 仅 {}，不含正文/参数。
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      case_id TEXT,
      action TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      actor TEXT NOT NULL DEFAULT 'butler',
      created_at INTEGER NOT NULL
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
    CREATE TRIGGER IF NOT EXISTS task_events_no_update BEFORE UPDATE ON task_events BEGIN
      SELECT RAISE(ABORT, 'append_only');
    END;
    CREATE TRIGGER IF NOT EXISTS task_events_no_delete BEFORE DELETE ON task_events BEGIN
      SELECT RAISE(ABORT, 'append_only');
    END;
  `)
  return db
}

/** 批6 #108/#110：case_id / source 列幂等迁移（既有库 ALTER 追加，新库 CREATE
 * 后补齐同形状）。 */
function migrateColumns(db) {
  const cols = db.prepare('PRAGMA table_info(tasks)').all().map((c) => c.name)
  if (!cols.includes('case_id')) db.exec('ALTER TABLE tasks ADD COLUMN case_id TEXT')
  if (!cols.includes('source')) db.exec("ALTER TABLE tasks ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'")
  for (const [name, type] of Object.entries({ priority: "TEXT NOT NULL DEFAULT 'normal'", origin_kind: 'TEXT', origin_id: 'TEXT', origin_action: 'TEXT' })) {
    if (!cols.includes(name)) db.exec(`ALTER TABLE tasks ADD COLUMN ${name} ${type}`)
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS tasks_origin_unique ON tasks(origin_kind,origin_id,origin_action) WHERE origin_kind IS NOT NULL')
  if (!cols.includes('project_id')) db.exec('ALTER TABLE tasks ADD COLUMN project_id TEXT')
  if (!cols.includes('handoff')) db.exec('ALTER TABLE tasks ADD COLUMN handoff TEXT')
  if (!cols.includes('state_managed')) {
    db.exec('ALTER TABLE tasks ADD COLUMN state_managed INTEGER NOT NULL DEFAULT 1')
    db.exec("UPDATE tasks SET state_managed=0 WHERE origin_kind IS NULL OR status!='queued'")
  }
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
    status: ['done', 'cancelled'].includes(r.status) ? r.status : 'queued',
    due: r.due,
    threadId: r.thread_id,
    caseId: r.case_id,
    source: r.source ?? 'manual',
    priority: r.priority ?? 'normal',
    origin: r.origin_kind ? { kind: r.origin_kind, id: r.origin_id, action: r.origin_action } : null,
    originStateManaged: !!r.origin_kind && r.state_managed === 1,
    remainingDays: r.status === 'queued' && typeof r.due === 'string' && validDate(r.due)
      ? Math.round((Date.parse(r.due + 'T00:00:00Z') - Date.parse(todayKey() + 'T00:00:00Z')) / 86400000) : null,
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
        // 只写本产品『## 待办』标记块：边界=下一个二级标题（###/#### 是用户内容，
        // 显式 (?!#) 排除，不吞用户小节）
        const nextHeading = /^##(?!#)\s+/m.exec(current.slice(bodyStart))
        const bodyEnd = nextHeading ? bodyStart + nextHeading.index : current.length
        const suffix = current.slice(bodyEnd).replace(/^\s*/, '\n\n')
        return `${current.slice(0, matched.index)}## 待办\n\n${section}${suffix || '\n'}`
      })()
    : `${current.trimEnd()}\n\n## 待办\n\n${section}\n`
  // 收紧②：内容无变化不落盘（用户同时段在编辑器里的修改不被无谓 mtime 覆盖）
  if (next === current) return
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
async function providerRead(config, path, request, bodyData) {
  const base = resolveBaseUrl(config)
  if (base === '') return { status: 0, body: null }
  let url
  try { url = new URL(path, base) } catch { return { status: 0, body: null } }
  if (url.protocol !== 'http:' || url.username || url.password || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return { status: 0, body: null }
  const token = typeof process.env.JUSCITE_RUNTIME_TOKEN === 'string' ? process.env.JUSCITE_RUNTIME_TOKEN.trim() : ''
  try {
    const res = await fetch(url, {
      method: bodyData ? 'POST' : 'GET',
      ...(bodyData ? {body:JSON.stringify(bodyData)} : {}),
      headers: {
        accept: 'application/json', ...(bodyData?{'content-type':'application/json'}:{}),
        ...(token === '' ? {} : { authorization: `Bearer ${token}` }),
        ...(request?.headers.get('cookie') ? { cookie: request.headers.get('cookie') } : {}),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    })
    const body = await res.json().catch(() => null)
    return { status: res.status, body }
  } catch {
    return { status: 0, body: null }
  }
}
const providerCaseRead = (config, caseId, request) => providerRead(config, `${PROVIDER_BASE}/cases?id=${encodeURIComponent(caseId)}`, request)

async function readTaskOrigin(config, origin, caseId, request) {
  if (!origin || typeof origin.id !== 'string' || !origin.id.trim()) throw new TasksApiError('validation_error', '派生待办需要稳定来源标识')
  const remedy = origin.kind === 'compliance-remedy' && origin.action === 'execute'
  const obligation = origin.kind === 'contract-obligation' && origin.action === 'execute'
  // P04-W10（A0089）：doc-insight 来源分支——文档快览 high/medium 注意项「确认为待办」
  // 落 butler 任务；按现 lead-action 分支同样式校验 origin.id 对应 docs 洞察条目存在且
  // 未确认（读 docs 插件 GET /insights/item，只给元数据不给正文），通过才放行；
  // 重复登记由 tasks_origin_unique 唯一索引自动防重。
  const docInsight = origin.kind === 'doc-insight' && origin.action === 'confirm'
  if (!(origin.kind === 'lead-action' && origin.action === 'retainer') && !(origin.kind === 'case-node' && origin.action === 'execute') && !obligation && !remedy && !docInsight) {
    throw new TasksApiError('task_origin_action_unavailable', '来源尚无实际已接通的待办动作', 409)
  }
  if (origin.kind === 'case-node' && (typeof caseId !== 'string' || !caseId.trim())) throw new TasksApiError('validation_error', '程序节点派生待办必须指定所属案件')
  let path
  if (remedy) {
    if (!caseId) throw new TasksApiError('validation_error', '整改待办需要关联案件')
    path = '/v1/dsh/plugin-api/api/juscite-workspace/compliance/task-source?' + new URLSearchParams({id:origin.id,caseId})
  } else if (obligation) {
    const anchor = /^(dctr_[\da-f-]+):(\d+):(\d+)$/.exec(origin.id)
    if (!anchor || typeof caseId !== 'string' || !caseId.trim()) throw new TasksApiError('validation_error', '派生义务待办需要同案合同、表版本及义务行')
    path = '/v1/dsh/plugin-api/api/juscite-cases/contracts/obligations/task-source?' +
      new URLSearchParams({ contractId: anchor[1], revision: anchor[2], index: anchor[3] })
  } else if (docInsight) {
    path = '/v1/dsh/plugin-api/api/juscite-docs/insights/item?' + new URLSearchParams({ id: origin.id })
  } else {
    path = origin.kind === 'lead-action' ? '/v1/dsh/plugin-api/api/juscite-cases/leads/item?id=' + encodeURIComponent(origin.id)
      : '/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=' + encodeURIComponent(caseId)
  }
  const source = await providerRead(config, path, request)
  if (source.status === 401 || source.status === 403) throw new TasksApiError('access_login_required', '请先登录再核对来源', source.status)
  if (source.status === 404) throw new TasksApiError('not_found', '派生来源不存在', 404)
  if (remedy && source.status === 409) throw new TasksApiError('revision_conflict', '整改来源已变化', 409)
  if (obligation && source.status === 409) throw new TasksApiError('revision_conflict', '义务版本已经变化，请先复核原待办', 409)
  if (source.status !== 200 || source.body?.ok === false) throw new TasksApiError('capability_unavailable', '派生来源暂不可读取', 503)
  if (obligation || remedy) {
    const row = source.body.source
    if (row?.id !== origin.id || row.caseId !== caseId || typeof row.title !== 'string' || !row.title.trim()) {
      throw new TasksApiError('validation_error', '已确认义务与关联案件不一致')
    }
    return { caseId, title: row.title }
  }
  if (docInsight) {
    const item = source.body?.source
    if (item?.id !== origin.id) throw new TasksApiError('not_found', '洞察条目不存在', 404)
    if (item.analyzed !== 'yes') throw new TasksApiError('conflict', '快览未分析成功（缺模型/读取失败），未确认风险不生成任务', 409)
    if (item.confirmed !== false) throw new TasksApiError('conflict', '洞察条目已确认过，不重复派生待办', 409)
    return { caseId, title: `文档注意项核办：${item.summary || item.location || origin.id}` }
  }
  if (origin.kind === 'lead-action') {
    const lead = source.body?.lead
    if (lead?.id !== origin.id || lead.status !== 'converted' || typeof lead.case_id !== 'string' || !lead.case_id) throw new TasksApiError('conflict', '只有已真实建案的委托线索可以生成手续待办', 409)
    if (caseId && caseId !== lead.case_id) throw new TasksApiError('validation_error', '来源与关联案件不一致')
    return { caseId: lead.case_id, title: `委托手续核对：${lead.title}` }
  }
  const node = Array.isArray(source.body?.nodes) ? source.body.nodes.find(node => node.id === origin.id && node.caseId === caseId) : undefined
  if (source.body?.case?.id !== caseId || !node) throw new TasksApiError('not_found', '该案件中不存在来源程序节点', 404)
  return { caseId, title: `完成节点：${node.name}`, node, case: source.body.case }
}

/** 在案性三态：true=在案 / false=缺案(404) / null=查找不可用（503 fail-closed）。 */
async function caseExistsOf(config, caseId, request) {
  const r = await providerCaseRead(config, caseId, request)
  if (r.status === 200) return true
  if (r.status === 404) return false
  return null
}

/** 案件文件区定位：dir=案件文件区根/<id>（JUSCITE_DATA_DIR 同式推导），title
 * 经提供方同面取回；任一不着落 = null（同步 fail-silent 照技术储备原型）。 */
async function caseWorkspaceOf(config, caseId, request) {
  const dataDir = typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : ''
  if (dataDir === '') return null
  const r = await providerCaseRead(config, caseId, request)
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
    // P14-W72（A1040）：分案事件流（since 游标按 id ASC，每批最多 200；非法案号/游标拒）。
    listEvents(caseId, since) {
      if (typeof caseId !== 'string' || !caseId.trim() || caseId !== caseId.trim()
        || !/^(0|[1-9]\d*)$/.test(String(since)) || !Number.isSafeInteger(Number(since))) {
        throw new TasksApiError('validation_error', '请提供明确的案件及有效游标', 400)
      }
      const events = db.prepare(`SELECT id, task_id AS taskId, case_id AS caseId, action, actor, created_at AS createdAt
        FROM task_events WHERE case_id = ? AND id > ? ORDER BY id LIMIT 200`).all(caseId, Number(since))
      return { events, since: events.at(-1)?.id ?? Number(since), more: events.length === 200 }
    },

    /** 事件流读授权：案号严格匹配且经现 cases access/check 回环判 view。 */
    async authorizeEvents(caseId, request) {
      if (!caseId || caseId !== caseId.trim()) throw new TasksApiError('validation_error', '缺少案件范围', 400)
      const result = await providerRead(deps.config, '/v1/dsh/plugin-api/api/juscite-cases/access/check', request,
        { resourceType: 'case', resourceId: caseId, caseId, action: 'view' })
      if (result.status !== 200 || result.body?.allowed !== true || result.body.caseId !== caseId) {
        throw new TasksApiError('case_view_required', '案件无权查看或不存在', 403)
      }
    },

    create(input) {
      const now = Date.now()
      // P01-W05（A0470）：外部来源键幂等——渠道助理（sourceChannel+pendingId）
      // 在 owner 事务内按 origin 唯一索引查重，命中返回已存在记录（同确认超时
      // 重试只留一条真实待办）；不跨插件私写 SQLite（写仍在本 owner 服务内）。
      const channel = typeof input.sourceChannel === 'string' ? input.sourceChannel.trim() : ''
      const pendingId = typeof input.pendingId === 'string' ? input.pendingId.trim() : ''
      if (channel && pendingId) {
        db.exec('BEGIN IMMEDIATE')
        try {
          const originKey = { kind: `channel:${channel}`, id: pendingId, action: 'confirm' }
          const previous = db.prepare('SELECT * FROM tasks WHERE origin_kind=? AND origin_id=? AND origin_action=?')
            .get(originKey.kind, originKey.id, originKey.action)
          if (previous) { db.exec('COMMIT'); return { ...rowToTask(previous), created: false } }
          const id = `task_${randomUUID()}`
          db.prepare(
            `INSERT INTO tasks (id, title, status, due, thread_id, case_id, source, priority, origin_kind, origin_id, origin_action, created_at, updated_at)
             VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(id, input.title, input.due ?? null, input.threadId ?? null, input.caseId ?? null,
            input.source ?? 'manual', input.priority ?? 'normal', originKey.kind, originKey.id, originKey.action, now, now)
          db.exec('COMMIT')
          return this.get(id)
        } catch (error) { db.exec('ROLLBACK'); throw error }
      }
      const id = `task_${randomUUID()}`
      db.prepare(
        `INSERT INTO tasks (id, title, status, due, thread_id, case_id, source, priority, created_at, updated_at)
         VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, input.title, input.due ?? null, input.threadId ?? null, input.caseId ?? null, input.source ?? 'manual', input.priority ?? 'normal', now, now)
      return this.get(id)
    },

    /** One origin in this SAME table. Retrying never writes the existing row. */
    derive(input) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const { kind, id: originId, action } = input.origin
        const previous = db.prepare('SELECT * FROM tasks WHERE origin_kind=? AND origin_id=? AND origin_action=?').get(kind, originId, action)
        if (previous) { db.exec('COMMIT'); return { task: rowToTask(previous), created: false } }
        const now = Date.now(), id = `task_${randomUUID()}`
        db.prepare(`INSERT INTO tasks(id,title,status,due,case_id,source,priority,origin_kind,origin_id,origin_action,created_at,updated_at)
          VALUES(?,?,'queued',?,?,?,?,?,?,?,?,?)`).run(id, input.title, input.due ?? null, input.caseId,
          'derived', input.priority ?? 'normal', kind, originId, action, now, now)
        if (kind==='nonlit-service') db.prepare('UPDATE tasks SET project_id=?,handoff=?,state_managed=0 WHERE id=?')
          .run(input.projectId,JSON.stringify(input.handoff),id)
        if (kind==='compliance-remedy') db.prepare('UPDATE tasks SET state_managed=0 WHERE id=?').run(id)
        auditAppend({ kind: 'task.derive', subject: id, payload: { origin: input.origin, caseId: input.caseId } })
        const task = this.get(id)
        db.exec('COMMIT')
        return { task, created: true }
      } catch (error) { db.exec('ROLLBACK'); throw error }
    },

    get(id) {
      return rowToTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id))
    },

    getByOrigin(origin) { return rowToTask(db.prepare('SELECT * FROM tasks WHERE origin_kind=? AND origin_id=? AND origin_action=?').get(origin.kind, origin.id, origin.action)) },

    board(opts = {}) {
      const today = todayKey(), terms = [], args = []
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
      return { ok: true, tasks, total, page, pageSize, asOf: today, counts: Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, Number(value || 0)])) }
    },

    dashboard() {
      const today=todayKey(),end=new Date(Date.parse(today+'T00:00:00Z')+7*86400000).toISOString().slice(0,10)
      const counts=db.prepare("SELECT count(*) total,SUM(status='queued') queued,SUM(status='done') done,SUM(status='cancelled') cancelled,SUM(status='queued' AND date(due)=due AND due<?) overdue,SUM(status='queued' AND due=?) today,SUM(status='queued' AND (due IS NULL OR due='' OR date(due) IS NULL OR date(due)!=due)) undated FROM tasks").get(today,today)
      const totals=Object.fromEntries(Object.entries(counts).map(([key,value])=>[key,Number(value||0)]))
      const urgentWhere="status='queued' AND date(due)=due AND due<=?"
      const urgentTotal=Number(db.prepare('SELECT count(*) n FROM tasks WHERE '+urgentWhere).get(end).n)
      const items=db.prepare(`SELECT * FROM tasks WHERE ${urgentWhere} ORDER BY due,CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,created_at,id LIMIT 8`).all(end).map(rowToTask)
      const week=db.prepare("SELECT id,title,due date,case_id caseId,priority FROM tasks WHERE status='queued' AND date(due)=due AND due>=? AND due<=? ORDER BY due,id").all(today,end)
      return{ok:true,as_of:today,totals,completion:{done:totals.done,total:totals.queued+totals.done},urgent:{items,total:urgentTotal,limit:8,window:'overdue+today+next7',ordering:'date_then_priority'},week}
    },
    changeStatus(id, status, { automatic = false } = {}) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const current = this.get(id)
        if (!current) { db.exec('COMMIT'); return { notFound: true } }
        if (automatic && !current.originStateManaged) { db.exec('COMMIT'); return { task: current, applied: false, reason: 'manual_state_preserved' } }
        if (current.status === status) { db.exec('COMMIT'); return { task: current, applied: false } }
        if (!automatic && current.status === 'cancelled' && status === 'done') { db.exec('COMMIT'); return { conflict: true } }
        db.prepare('UPDATE tasks SET status=?,state_managed=?,updated_at=? WHERE id=?').run(status, automatic ? 1 : 0, Date.now(), id)
        auditAppend({ kind: automatic ? 'task.origin-state' : status === 'done' ? 'task.toggle' : status === 'queued' ? 'task.restore' : 'task.cancel',
          subject: id, payload: { status, automatic, ...(status === 'done' ? { done: true } : {}) } })
        const task = this.get(id)
        db.exec('COMMIT'); return { task, applied: true }
      } catch (error) { db.exec('ROLLBACK'); throw error }
    },

    list(opts = {}) {
      const limit = clampLimit(opts.limit)
      const rows = opts.status
        ? db.prepare('SELECT * FROM tasks WHERE status = ? ORDER BY created_at DESC, id LIMIT ?').all(opts.status, limit)
        : db.prepare("SELECT * FROM tasks WHERE status!='cancelled' ORDER BY created_at DESC, id LIMIT ?").all(limit)
      return rows.map(rowToTask)
    },

    /** #108 caseList（技术储备原型 ORDER BY done ASC, (due IS NULL OR due = ''), due
     * ASC, rowid 同款——done 未完成排前；rowid 对齐 created_at, id 插入序）。 */
    listByCase(caseId, limit = 500) {
      return db.prepare(
        `SELECT * FROM tasks WHERE case_id = ? AND status!='cancelled'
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

    /** #110 update（技术储备原型 tasks:update 语义：title/due/caseId 三字段全量替换；
     * 不限状态——done 任务标题/期限仍可改，完成推进只走 complete）。 */
    update(id, input) {
      const cur = this.get(id)
      if (!cur) return { notFound: true }
      if (cur.origin?.kind==='nonlit-service') throw new TasksApiError('conflict','关联任务须从原项目核对条件及交接',409)
      db.prepare('UPDATE tasks SET title = ?, due = ?, case_id = ?, priority=?, updated_at = ? WHERE id = ?')
        .run(input.title, input.due, input.caseId, input.priority ?? cur.priority, Date.now(), id)
      return { task: this.get(id) }
    },

    /** #111 setDue（技术储备原型 tasks:setDue 语义：只动 due 列）。 */
    setDue(id, due) {
      const cur = this.get(id)
      if (!cur) return { notFound: true }
      if (cur.origin?.kind==='nonlit-service') throw new TasksApiError('conflict','关联任务须从原项目核对条件及交接',409)
      db.prepare('UPDATE tasks SET due = ?, updated_at = ? WHERE id = ?').run(due, Date.now(), id)
      return { task: this.get(id) }
    },

    /** #112 remove（技术储备原型 tasks:remove 语义：删行；返回删前快照供同步/审计）。 */
    remove(id) {
      const cur = this.get(id)
      if (!cur) return { notFound: true }
      if (cur.origin) db.prepare("UPDATE tasks SET status='cancelled',state_managed=0,updated_at=? WHERE id=?").run(Date.now(), id)
      else db.prepare('DELETE FROM tasks WHERE id = ?').run(id)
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

  /** 技术储备原型 syncCaseTodos 收敛语义：附属面失败不阻断主操作（fail-silent）。 */
  svc.syncTodos = async (caseId, request) => {
    if (!caseId) return
    try {
      const ws = deps.caseWorkspace ? await deps.caseWorkspace(caseId) : await caseWorkspaceOf(deps.config, caseId, request)
      if (!ws) return
      const todos = svc
        .listByCase(caseId)
        .map((t) => ({ title: t.title, done: t.status === 'done', due: t.due }))
      syncCaseWorkspaceTodos(ws.dir, ws.title || '未命名案件', todos)
    } catch {
      // 技术储备原型 console.warn 同款 fail-silent：同步失败不回滚主操作
    }
  }

  /** 关联案件校验：缺案 400「关联案件不存在」原文；查找不可用 503 具名拒写。 */
  svc.requireCaseRef = async (caseId, request) => {
    if (!caseId) return
    const exists = deps.caseExists ? await deps.caseExists(caseId) : await caseExistsOf(deps.config, caseId, request)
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
 * Register the tasks face (12 G2 exact routes; existing six stay first).
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ tasksDbPath?: string, baseUrl?: string }} [config] - 存储定位与
 *   提供方回环地址（与 butler 主件同款 per-request 解析）。
 * @param {object} [deps] - 合成注入面（探针用；缺省=提供方通道）。
 * @returns {{ svc: object }} 服务句柄。
 */
export function mountTasksFace(ctx, config, deps = {}) {
  const db = openTasksBoardDatabase(resolveTasksDbPath(config))
  const svc = createTasksBoardService(db, { ...deps, config })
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

  async function projectHandoff(input,request) {
    const {action,projectId,caseId}=input
    const deny=(message,status=400)=>{throw new TasksApiError('project_task',message,status)}
    if (![projectId,caseId].every(x=>typeof x==='string' && x.trim()) || !['list','import','revise','open'].includes(action))
      deny('请选择案件、项目与动作')
    const path='/v1/dsh/plugin-api/api/juscite-'
    const authorize=async()=>{
      const access=await providerRead(config,path+'cases/access/check',request,{caseId,resourceId:caseId,resourceType:'case',action:['list','open'].includes(action)?'view':'edit'})
      if(access.status!==200 || !access.body?.allowed || access.body.caseId!==caseId) deny('没有项目权限',403)
      const owner=await providerRead(config,path+'cases/nonlit/item?id='+encodeURIComponent(projectId),request)
      if(owner.status!==200 || owner.body?.project?.id!==projectId || owner.body.project.case_id!==caseId) deny('项目与案件不匹配',403)
      return owner.body
    }
    const source=await authorize()
    const current=()=>db.prepare('SELECT * FROM tasks WHERE project_id=? AND case_id=? AND origin_kind=? ORDER BY created_at,id')
      .all(projectId,caseId,'nonlit-service')
    const document=async({docId,revision})=>{
      if(!docId || !Number.isSafeInteger(revision) || revision<1) deny('请指定成果文书与版本')
      const res=await providerRead(config,path+'docs/documents/get?'+new URLSearchParams({caseId,id:docId,revision}),request)
      const doc=res.body?.document
      if(res.status!==200 || doc?.id!==docId || doc.case_id!==caseId || doc.revision!==revision) deny('成果不可见或版本不匹配',409)
      return {title:doc.title,content:doc.content,revision}
    }
    const row=current().find(r=>r.id===input.id)
    if(action==='open'){
      if(!row) deny('未找到关联任务',404)
      const doc=await document(JSON.parse(row.handoff))
      await authorize()
      if(!current().some(r=>r.id===row.id && r.handoff===row.handoff)) deny('成果已变更，请刷新',409)
      return {document:doc}
    }
    if(action==='import' || action==='revise'){
      const service=source.services.find(s=>s.id===input.serviceId && s.project_id===projectId)
      if(!service) deny('来源事项不存在',404)
      if(action==='revise' && (!row || JSON.parse(row.handoff).serviceId!==service.id || input.expected!==row.updated_at)) deny('任务已变更，请刷新',409)
      const meta={serviceId:service.id}
      for(const k of ['assignee','cc','condition','blocker','next','contact','confirmVia','controls','docId','basis']){
        meta[k]=String(input[k]??'').trim()
        if(meta[k].length>500) deny('交接信息过长')
      }
      const due=input.due||null
      if(due && (meta.condition || typeof due!=='string' || !validDate(due))) deny('条件期限不可换算为确定日期')
      if(meta.docId){
        meta.revision=input.revision
        meta.docTitle=(await document(meta)).title
        const fresh=await authorize()
        if(!fresh.services.some(s=>s.id===service.id && s.revision===service.revision)) deny('事项已变更，请刷新',409)
      }
      request.signal.throwIfAborted()
      if(action==='import'){
        svc.derive({origin:{kind:'nonlit-service',id:JSON.stringify([caseId,projectId,service.id]),action:'follow'},title:service.title,caseId,projectId,due,handoff:meta})
      }else{

        const done=input.done===true
        if(done && !meta.basis && !meta.docId && input.confirmed!==true) deny('完成需要依据、成果或人工确认')
        if(row.status==='cancelled') deny('已取消的任务请先恢复',409)
        const changed=db.prepare(`UPDATE tasks SET handoff=?,due=?,status=?,updated_at=? WHERE id=? AND updated_at=? AND status=?`)
          .run(JSON.stringify(meta),due,done?'done':row.status,Math.max(Date.now(),row.updated_at+1),row.id,input.expected,row.status)
        if(!changed.changes) deny('任务已变更，请刷新',409)
        svc.audit('task.project',row.id,{projectId,caseId,done})
      }
    }
    const tasks=current().map(r=>({...JSON.parse(r.handoff),id:r.id,title:r.title,status:r.status,due:r.due,expected:r.updated_at}))
    const active=tasks.filter(t=>t.status!=='cancelled')
    return {tasks,completed:active.filter(t=>t.status==='done').length,total:active.length}
  }

  const readBody = async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') return undefined
    const text = await request.text()
    if (text === '') return undefined
    try { return JSON.parse(text) } catch { throw new TasksApiError('validation_error', 'request body must be valid JSON', 400) }
  }
  const q = (request, key) => new URL(request.url).searchParams.get(key)
  const bodyId = (body, request) => String(body?.id ?? q(request, 'id') ?? '')

  // POST /tasks 建待办 + GET /tasks 列表（双面合一条注册；caseId 在场 = #108
  // caseList 语义，技术储备原型缺案返空数组不校验存在性，同款）。
  tasksRoute('/tasks', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const b = await readBody(request)
      if (b?.projectTask) return projectHandoff(b.projectTask,request)
      if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) {
        throw new TasksApiError('validation_error', 'task needs a non-empty string title', 400)
      }
      if (b.due !== undefined && b.due !== null && typeof b.due !== 'string') {
        throw new TasksApiError('validation_error', 'task due must be a string (ISO date)', 400)
      }
      if (typeof b.due === 'string' && b.due.trim() && !validDate(b.due.trim())) {
        throw new TasksApiError('validation_error', '截止日期格式应为 YYYY-MM-DD', 400)
      }
      if (b.threadId !== undefined && typeof b.threadId !== 'string') {
        throw new TasksApiError('validation_error', 'task threadId must be a string', 400)
      }
      if (b.priority !== undefined && !PRIORITIES.includes(b.priority)) throw new TasksApiError('validation_error', '待办优先级无效')
      // P01-W05（A0470）：外部来源键（sourceChannel+pendingId）必须成对出现且为
      // 非空字符串；带键走幂等 create（命中返回已存在记录 created:false）。
      const sourceChannel = typeof b.sourceChannel === 'string' ? b.sourceChannel.trim() : ''
      const pendingId = typeof b.pendingId === 'string' ? b.pendingId.trim() : ''
      if (Boolean(sourceChannel) !== Boolean(pendingId)) {
        throw new TasksApiError('validation_error', '外部来源键需要 sourceChannel 与 pendingId 成对提供', 400)
      }
      const caseId = typeof b.caseId === 'string' && b.caseId.trim() ? b.caseId.trim() : undefined
      await svc.requireCaseRef(caseId ?? null, request)
      const task = svc.create({
        title: b.title,
        ...(typeof b.due === 'string' && b.due.trim() ? { due: b.due.trim() } : {}),
        ...(typeof b.threadId === 'string' ? { threadId: b.threadId } : {}),
        ...(caseId ? { caseId } : {}),
        priority: b.priority ?? 'normal',
        ...(typeof b.source === 'string' && b.source.trim() ? { source: b.source.trim() } : {}),
        ...(sourceChannel && pendingId ? { sourceChannel, pendingId } : {}),
      })
      svc.audit('task.add', task.id, { title: task.title, caseId: task.caseId })
      await svc.syncTodos(task.caseId, request)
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
    const res = svc.changeStatus(bodyId(body, request), 'done')
    if ('notFound' in res) throw new TasksApiError('not_found', `task not found: ${bodyId(body, request)}`, 404)
    if ('conflict' in res || !res.applied) throw new TasksApiError('conflict', `task already done or cancelled: ${bodyId(body, request)}`, 409)
    await svc.syncTodos(res.task.caseId, request)
    return res.task
  })
  // POST /tasks/update —— #110（title 必填 / due / caseId ''→null；技术储备原型触发序：
  // 旧案先同步，换案再同步新案）。
  tasksRoute('/tasks/update', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object') throw new TasksApiError('validation_error', 'task update needs a JSON body', 400)
    const title = typeof b.title === 'string' ? b.title.trim() : ''
    if (!title) throw new TasksApiError('validation_error', '待办标题不能为空', 400)
    const due = typeof b.due === 'string' && b.due.trim() ? b.due.trim() : null
    if (due && !validDate(due)) throw new TasksApiError('validation_error', '截止日期格式应为 YYYY-MM-DD', 400)
    if (b.priority !== undefined && !PRIORITIES.includes(b.priority)) throw new TasksApiError('validation_error', '待办优先级无效')
    const rawCaseId = typeof b.caseId === 'string' ? b.caseId.trim() : ''
    const caseId = rawCaseId || null
    await svc.requireCaseRef(caseId, request)
    const prev = svc.get(bodyId(b, request))
    if (!prev) throw new TasksApiError('not_found', `task not found: ${bodyId(b, request)}`, 404)
    if (prev.origin && caseId !== prev.caseId) throw new TasksApiError('validation_error', '派生待办保持来源案件关联')
    const res = svc.update(bodyId(b, request), { title, due, caseId, priority: b.priority })
    if ('notFound' in res) throw new TasksApiError('not_found', `task not found: ${bodyId(b, request)}`, 404)
    svc.audit('task.update', res.task.id, { title, due, caseId })
    if (prev.caseId) await svc.syncTodos(prev.caseId, request)
    if (caseId && caseId !== prev.caseId) await svc.syncTodos(caseId, request)
    return res.task
  })

  // POST /tasks/due —— #111 setDue。
  tasksRoute('/tasks/due', ['POST'], async (request) => {
    const b = await readBody(request)
    const due = b && typeof b.due === 'string' && b.due.trim() ? b.due.trim() : null
    if (due && !validDate(due)) throw new TasksApiError('validation_error', '截止日期格式应为 YYYY-MM-DD', 400)
    const res = svc.setDue(bodyId(b, request), due)
    if ('notFound' in res) throw new TasksApiError('not_found', `task not found: ${bodyId(b, request)}`, 404)
    svc.audit('task.due', res.task.id, { due: due ?? '未设置' })
    await svc.syncTodos(res.task.caseId, request)
    return res.task
  })

  // POST /tasks/delete —— #112 remove。
  tasksRoute('/tasks/delete', ['POST'], async (request) => {
    const body = await readBody(request)
    const res = svc.remove(bodyId(body, request))
    if ('notFound' in res) throw new TasksApiError('not_found', `task not found: ${bodyId(body, request)}`, 404)
    svc.audit('task.remove', res.removed.id)
    await svc.syncTodos(res.removed.caseId, request)
    return { removed: true, task: res.removed }
  })

  // GET /tasks/audit-events —— 插件域审计账只读面（kind/limit 过滤）。
  tasksRoute('/tasks/audit-events', ['GET', 'HEAD'], async (request) => {
    const kind = q(request, 'kind') ?? undefined
    const events = svc.listAudit({ ...(kind ? { kind } : {}), limit: q(request, 'limit') ?? undefined })
    return { events, count: events.length }
  })

  tasksRoute('/tasks/derive', ['POST'], async request => {
    const input = await readBody(request), origin = input?.origin
    if (origin?.kind === 'compliance-remedy' && (input.confirmCreateTask !== true || input.title !== undefined)) throw new TasksApiError('validation_error', '请确认整改待办，标题由来源读取')
    const obligation = origin?.kind === 'contract-obligation'
    if (obligation && (input.confirmCreateTask !== true || input.due || input.title !== undefined)) {
      throw new TasksApiError('validation_error', '请人工确认义务待办；标题由义务原行读取，推演日期不写入')
    }
    const source = await readTaskOrigin(config, origin, input?.caseId, request), caseId = source.caseId, title = input.title ?? source.title
    if (typeof title !== 'string' || !title.trim()) throw new TasksApiError('validation_error', '待办标题不能为空')
    if (input.due !== undefined && input.due !== null && (typeof input.due !== 'string' || input.due && !validDate(input.due))) throw new TasksApiError('validation_error', '截止日期必须是有效的 YYYY-MM-DD')
    if (input.priority !== undefined && !PRIORITIES.includes(input.priority)) throw new TasksApiError('validation_error', '待办优先级无效')
    await svc.requireCaseRef(caseId, request)
    const result = svc.derive({ origin: { kind: origin.kind, id: origin.id, action: origin.action }, title: title.trim(), caseId,
      due: input.due || null, priority: input.priority ?? 'normal' })
    if (result.created) await svc.syncTodos(caseId, request)
    return { ok: true, ...result }
  })

  tasksRoute('/tasks/derive-state', ['POST'], async request => {
    const input = await readBody(request), origin = input?.origin
    if (!['queued', 'done', 'cancelled'].includes(input?.status)) throw new TasksApiError('validation_error', '派生任务状态无效')
    const source = await readTaskOrigin(config, origin, input.caseId, request)
    if (origin.kind !== 'case-node') throw new TasksApiError('task_origin_state_unavailable', '该来源当前没有实际完成或撤销事实', 409)
    const consistent = input.status === 'done' ? source.node.status === 'done' : input.status === 'queued' ? source.node.status === 'open'
      : ['closed', 'archived'].includes(source.case.case_status)
    if (!consistent) throw new TasksApiError('conflict', '请求状态与来源节点事实不一致', 409)
    const current = svc.getByOrigin(origin)
    if (!current || current.caseId !== source.caseId) throw new TasksApiError('not_found', '未找到同案派生待办', 404)
    const result = svc.changeStatus(current.id, input.status, { automatic: true })
    if (result.applied) await svc.syncTodos(current.caseId, request)
    return { ok: true, ...result }
  })

  tasksRoute('/tasks/board', ['GET', 'HEAD'], request => {
    const query = new URL(request.url).searchParams, options = Object.fromEntries(query)
    if (options.status && !['all', 'queued', 'done', 'cancelled'].includes(options.status)) throw new TasksApiError('validation_error', '待办状态筛选无效')
    if (options.priority && !PRIORITIES.includes(options.priority)) throw new TasksApiError('validation_error', '待办优先级无效')
    if (options.due && !['overdue', 'today', 'upcoming', 'undated'].includes(options.due)) throw new TasksApiError('validation_error', '待办日期筛选无效')
    if (options.sort && !['due', 'priority', 'updatedAt'].includes(options.sort)) throw new TasksApiError('validation_error', '待办排序无效')
    for (const key of ['page', 'pageSize']) if (options[key] && (!Number.isSafeInteger(Number(options[key])) || Number(options[key]) <= 0)) throw new TasksApiError('validation_error', '分页参数无效')
    return svc.board(options)
  })
  tasksRoute('/tasks/item', ['GET', 'HEAD'], request => {
    const task = svc.get(q(request, 'id'))
    if (!task || q(request, 'caseId') && task.caseId !== q(request, 'caseId')) throw new TasksApiError('not_found', '待办不存在于所选案件', 404)
    return { ok: true, task }
  })

  for (const [action, status] of [['restore', 'queued'], ['cancel', 'cancelled']]) tasksRoute('/tasks/' + action, ['POST'], async request => {
    const body = await readBody(request), result = svc.changeStatus(bodyId(body, request), status)
    if (result.notFound) throw new TasksApiError('not_found', '待办不存在', 404)
    if (result.conflict) throw new TasksApiError('conflict', '当前待办状态不允许该操作', 409)
    if (result.applied) await svc.syncTodos(result.task.caseId, request)
    return { ok: true, ...result }
  })


  tasksRoute('/tasks/calendar', ['GET', 'HEAD'], request => {
    const from=q(request,'from'),to=q(request,'to')
    if(!validDate(from||'')||!validDate(to||'')||to<from||Date.parse(to)-Date.parse(from)>62*86400000)throw new TasksApiError('validation_error','待办日历须指定不超过63天的有效日期范围')
    const tasks=db.prepare("SELECT id,title,due date,case_id caseId,status FROM tasks WHERE status='queued' AND due>=? AND due<=? ORDER BY due,id").all(from,to)
    return{ok:true,tasks,total:tasks.length,from,to}
  })
  tasksRoute('/tasks/dashboard',['GET','HEAD'],()=>svc.dashboard())
  // P03-W13（A0587）：案件建案/改名后的工作区待办块同步入口——cases 侧经回环调本
  // 路由，落到现 svc.syncTodos（内部走既有 syncCaseWorkspaceTodos，函数体未改）。
  // syncTodos 本身 fail-silent（案件文件区/提供方读不着落时静默返回），路由恒 ok。
  // A1183（主审改口 2026-12-13）：宿主 exact GET /tasks/route?id=&caseId= 只读回执。
  // 纯 GET：不写业务行、不写审计、不复制 transcript、不返回 threadId/路径/模型内容、
  // 不自动派发 Agent；请求案须严格等于 task.caseId 且经现案件 provider 授权可读。
  // 错案/无案/取消/无权限/读面不可用一律 404 {ok:false,reason:'task_route_unavailable'}。
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-butler/tasks/route',
    methods: ['GET', 'HEAD'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const unavailable = () => json({ ok: false, reason: 'task_route_unavailable' }, 404)
      try {
        const query = new URL(request.url).searchParams
        const id = (query.get('id') ?? '').trim()
        const caseId = (query.get('caseId') ?? '').trim()
        if (id === '' || caseId === '') return unavailable()
        const task = svc.get(id)
        const receipt = deriveTaskRouteReceipt(task, caseId)
        if (!receipt) return unavailable()
        let readable
        if (typeof deps.caseReadable === 'function') readable = (await deps.caseReadable(caseId, request)) === true
        else readable = (await providerCaseRead(config, caseId, request)).status === 200
        if (!readable) return unavailable()
        return json(receipt)
      } catch {
        return unavailable()
      }
    },
  }), 'juscite-butler: /api/juscite-butler/tasks/route')
  tasksRoute('/tasks/workspace-sync', ['POST'], async request => {
    const b = await readBody(request)
    const caseId = String(b?.caseId ?? b?.case_id ?? '')
    if (!caseId) throw new TasksApiError('validation_error', 'workspace-sync 需要案件 id（caseId）', 400)
    await svc.syncTodos(caseId, request)
    return { ok: true, synced: true, caseId }
  })
  return { svc, db }
}
