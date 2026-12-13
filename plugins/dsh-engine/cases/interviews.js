/**
 * Juscite cases — 问卷会话文件面（P01-W52，DAFile 三形态宿主接线）。
 *
 * 来源与裁定：docassemble interview/views.py 的 checkin TTL60s 是 presence 不是
 * 强编辑租约（U0331）；本面用 SQLite 原子 lease+revision，server 验证会话/actor，
 * 不信 client read_only 字段授权——写路径一律要求本会话租约持有者本人 +
 * expectedRevision 相符，旁观者伪造 read_only=false 在 server 侧拒。
 * DAFile/DAFileCollection/DAFileList 三形态原类驻留
 * `upstream/docassemble/base/util.py`（docassemble MIT 1.10.18，登记见
 * upstream/docassemble/SOURCE.md 与 PROVENANCE.md），由 interview-worker.py
 * 按本作业 session file map 装载并提供本机投影（SavedFile 仅
 * 路径/metadata/commit/delete，无 S3/Redis）；旧 do_action/javascript 命令不
 * 原样执行，本面只消费当前题生成的 action token / 结构化 refresh。
 *
 * 表（cases registry 同库，db 注入；列名=施工单清单 + A1264 权限/持久性元数据）：
 *   interview_files(session_id, number, case_id, owner, material_or_doc_id, revision,
 *     filename, mime, size, created_at, UNIQUE(session_id,number)) + private/
 *     persistent/variant/access_json/meta_json（编号/权限/持久性元数据与授权名单）；
 *   interview_leases(session_id PK, actor, lease_until, revision)——单写者强租约；
 *   interview_answers(session_id, revision, answers_json, actor, created_at,
 *     PK(session_id,revision))——答案逐版本快照（U0340 ①改上游答案后旧派生值
 *     失效、回退可恢复原快照的验收所需；施工单两表之外新增，头注记账）。
 *
 * 路由（exact 动词路由，G2 闭集；NamedApiError → {code,message,...}+status，
 * 同 intake.js 具名错误惯例）：
 *   GET/POST /api/juscite-cases/interviews/files            登记/总表
 *   POST     /api/juscite-cases/interviews/files/download   授权下载（no-store）
 *   POST     /api/juscite-cases/interviews/files/access     授权名单（收回即 URL 失效）
 *   GET/POST /api/juscite-cases/interviews/leases           租约/原子提交/快照读/页探针
 *
 * worker：interview-worker.py 单作业进程（JSON stdin/stdout，office-runtime
 * python 惯例同 docs/annotations.js），注册/打开/逐页探针/派生；作业输出
 * manifest 由 Node 在同一 expectedRevision 快照事务中提交，失败不冒成功
 * （U0331「后台失败不变空成功」），具名 interview_worker_failed。
 *
 * @module juscite-interviews
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NamedApiError } from './index.js'
import {mountCollaboration} from './interview-collaboration.js'
import {mountGuest} from './interview-guest.js'
import {businessRequest} from './leads.js'
import {createHash} from 'node:crypto'

const workerPath = fileURLToPath(new URL('./interview-worker.py', import.meta.url))

/** 大原件不内联 base64 的阈值（U0331：大型原件沿已有本机路径）。 */
const LARGE_INLINE_BYTES = 20 * 1024 * 1024

/** 强编辑租约默认时长（原 checkin TTL60s=presence；本面强租约取 300s，可覆写）。 */
const LEASE_TTL_MS_DEFAULT = 5 * 60 * 1000

/** 页探针作业超时（worker 每页原子落 partial 快照，取消保已成页）。 */
const WORKER_TIMEOUT_MS = 90_000

/** 原 webapp SavedFile 目录式样：`{0:012x}` 四段拆分。 */
const hexDirOf = (sessionDir, number) => {
  const hexs = Number(number).toString(16).padStart(12, '0')
  return join(sessionDir, 'files', hexs.slice(0, 3), hexs.slice(3, 6), hexs.slice(6, 9), hexs.slice(9, 12))
}

/** 候选 Python 链：env 显式 > 随包 office-runtime > 系统 py/python3。 */
function pythonCandidates() {
  const list = []
  const supplied = process.env.JUSCITE_OFFICE_PYTHON
  if (supplied && existsSync(supplied)) list.push(supplied)
  for (let dir = dirname(workerPath); ; dir = dirname(dir)) {
    const win = join(dir, 'packaging', 'assets-src', 'office-runtime', 'python', 'python.exe')
    const posix = join(dir, 'packaging', 'assets-src', 'office-runtime', 'python', 'bin', 'python3')
    if (existsSync(win)) list.push(win)
    if (existsSync(posix)) list.push(posix)
    if (dir === dirname(dir)) break
  }
  list.push(process.platform === 'win32' ? 'py' : 'python3')
  return list
}

const pythonPrefix = (command) => (command.toLowerCase().endsWith('py') ? ['-3'] : [])

/** 页探针按原 webapp add_info_about_file 同库 pikepdf；候选逐个探测导入
 * （一次缓存），全不可用回退末位候选（页数按口径退 unknown，具名不冒 1）。 */
const canImportPikepdf = (command) => new Promise((resolve) => {
  const child = spawn(command, [...pythonPrefix(command), '-I', '-B', '-c', 'import pikepdf'], { windowsHide: true, stdio: 'ignore' })
  child.on('error', () => resolve(false))
  child.on('close', (code) => resolve(code === 0))
})

let workerPythonPromise = null
const resolveWorkerPython = () => {
  if (!workerPythonPromise) {
    workerPythonPromise = (async () => {
      const candidates = pythonCandidates()
      for (const command of candidates) {
        if (await canImportPikepdf(command)) return command
      }
      return candidates[candidates.length - 1]
    })()
  }
  return workerPythonPromise
}

import {mountQuestionnaires} from './questionnaire.js'

/**
 * 挂载问卷会话文件面：两（+快照）表、原子租约、授权下载、AJAX token 幂等。
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ db: import('node:sqlite').DatabaseSync, apiRoute: Function, json: Function, cases: object }} deps -
 *   db=cases registry 同库句柄；apiRoute/json=cases/index.js apply() 现惯例；
 *   cases=registry store（caseRoot 定位会话文件区、get 校验案件、appendAudit 审计）。
 */
export function mountInterviews(ctx, { db, apiRoute, json, cases, comms, defineTool }) {
  if(comms&&defineTool)mountQuestionnaires(ctx,comms,defineTool)
  db.exec(`
    CREATE TABLE IF NOT EXISTS interview_files (
      session_id TEXT NOT NULL,
      number INTEGER NOT NULL,
      case_id TEXT NOT NULL DEFAULT '',
      owner TEXT NOT NULL DEFAULT '',
      material_or_doc_id TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1,
      filename TEXT NOT NULL,
      mime TEXT NOT NULL DEFAULT 'application/octet-stream',
      size INTEGER NOT NULL DEFAULT 0,
      private INTEGER NOT NULL DEFAULT 1,
      persistent INTEGER NOT NULL DEFAULT 0,
      variant TEXT NOT NULL DEFAULT '',
      access_json TEXT NOT NULL DEFAULT '[]',
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      UNIQUE(session_id, number)
    );
    CREATE INDEX IF NOT EXISTS idx_interview_files_session ON interview_files(session_id, number);
    CREATE TABLE IF NOT EXISTS interview_leases (
      session_id TEXT PRIMARY KEY,
      actor TEXT NOT NULL,
      lease_until INTEGER NOT NULL,
      revision INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS interview_answers (
      session_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      answers_json TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      PRIMARY KEY(session_id, revision)
    );
  `)

  const sessionDirOf = (session) => {
    const root = cases?.caseRoot
    if (typeof root !== 'string' || root.trim() === '') {
      throw new NamedApiError('interview_storage_unresolved', '案件文件区未定位，问卷会话文件面不可用（fail-closed，不静默开第二份数据面）', 500)
    }
    return join(root, 'interviews', session)
  }

  const transaction = (fn) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  const leaseRow = (session) => db.prepare('SELECT * FROM interview_leases WHERE session_id = ?').get(session) ?? null

  /** 会话成员（server 侧真源）：文件 owner ∪ 租约持有者 ∪ 答案提交者。 */
  const sessionActors = (session) => {
    const actors = new Set()
    for (const row of db.prepare("SELECT DISTINCT owner FROM interview_files WHERE session_id = ? AND owner <> ''").all(session)) {
      actors.add(row.owner)
    }
    for (const row of db.prepare("SELECT DISTINCT actor FROM interview_answers WHERE session_id = ? AND actor <> ''").all(session)) {
      actors.add(row.actor)
    }
    const lease = leaseRow(session)
    if (lease) actors.add(lease.actor)
    return actors
  }

  const leaseConflict = (extra) => new NamedApiError(
    'interview_lease_conflict',
    '会话已被另一窗口占用或提交版本已过期；草稿已保留，请刷新核对后再提交。',
    409,
    extra,
  )

  /** 租约闸判定（须在事务内调用）：他人有效租约/expectedRevision 不符 → 具名冲突。
   * 返回当前 revision；不写行（写入由调用方在同一事务完成）。 */
  const leaseGate = (session, actor, expectedRevision) => {
    const row = leaseRow(session)
    const now = Date.now()
    if (row && row.lease_until > now && row.actor !== actor) {
      throw leaseConflict({ holder: row.actor, leaseUntil: row.lease_until })
    }
    const revision = row?.revision ?? 1
    if (expectedRevision !== undefined && Number(expectedRevision) !== revision) {
      throw leaseConflict({ current: revision, submitted: Number(expectedRevision) })
    }
    return revision
  }

  const renewLease = (session, actor, ttlMs, revision) => {
    db.prepare(
      `INSERT INTO interview_leases (session_id, actor, lease_until, revision) VALUES (?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET actor = excluded.actor, lease_until = excluded.lease_until, revision = excluded.revision`,
    ).run(session, actor, Date.now() + ttlMs, revision)
  }

  /** 纯租约面：presence/续租/接管（原子，revision 不动）。 */
  const acquireLease = (session, actor, expectedRevision, ttlMs = LEASE_TTL_MS_DEFAULT) => transaction(() => {
    const revision = leaseGate(session, actor, expectedRevision)
    renewLease(session, actor, ttlMs, revision)
    return revision
  })

  /** 原子提交（答案快照/重置）：租约闸 + 快照落账 + revision+1 同一事务；
   * 冲突即整体回滚 = 草稿保留。 */
  const commitSnapshot = (session, actor, expectedRevision, ttlMs, answersJson) => transaction(() => {
    const revision = leaseGate(session, actor, expectedRevision)
    const nextRevision = revision + 1
    renewLease(session, actor, ttlMs, nextRevision)
    db.prepare('INSERT INTO interview_answers (session_id, revision, answers_json, actor, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(session, nextRevision, answersJson, actor, Date.now())
    return nextRevision
  })

  /** 请求者身份：body/query actor 或 x-juscite-actor 头；缺 = 未认证具名 401
   * （private=false 仍需认证的 server 侧闸）。 */
  const actorOf = (request, body) => {
    const headerActor = typeof request.headers?.get === 'function' ? (request.headers.get('x-juscite-actor') ?? '') : ''
    const queryActor = new URL(request.url).searchParams.get('actor') ?? ''
    const bodyActor = body && typeof body.actor === 'string' && body.actor.trim() ? body.actor.trim() : ''
    const actor = bodyActor || queryActor.trim() || headerActor.trim()
    if (!actor) throw new NamedApiError('interview_authentication_required', '请求未携带 actor 身份，请先认证。', 401)
    return actor
  }

  const strField = (value, what) => {
    if (typeof value !== 'string' || !value.trim()) {
      throw new NamedApiError('validation_error', `${what} 须为非空文本`)
    }
    return value.trim()
  }

  const filesOf = (session) => db.prepare('SELECT * FROM interview_files WHERE session_id = ? ORDER BY number ASC').all(session)

  const fileMeta = (row) => {
    let meta = {}
    let access = []
    try { meta = JSON.parse(row.meta_json || '{}') } catch { meta = {} }
    try { access = JSON.parse(row.access_json || '[]') } catch { access = [] }
    return { meta, access }
  }

  const rowToDto = (row) => {
    const { meta, access } = fileMeta(row)
    return {
      session: row.session_id,
      number: row.number,
      caseId: row.case_id,
      owner: row.owner,
      materialOrDocId: row.material_or_doc_id,
      revision: row.revision,
      filename: row.filename,
      mime: row.mime,
      size: row.size,
      private: !!row.private,
      persistent: !!row.persistent,
      variant: row.variant,
      access,
      meta,
      createdAt: row.created_at,
    }
  }

  // ── worker 链 ──
  const spawnWorker = async () => {
    const command = await resolveWorkerPython()
    return spawn(command, [...pythonPrefix(command), '-I', '-B', '-X', 'utf8', workerPath],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  }

  const runWorker = (payload, timeoutMs = WORKER_TIMEOUT_MS) => new Promise(async (resolve) => {
    const child = await spawnWorker()
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.stdin.on('error', () => { /* EPIPE 时以 close 分态收尾 */ })
    child.on('error', () => {
      clearTimeout(timer)
      resolve({ ok: false, code: 'interview_worker_failed', message: '问卷作业环境无法启动' })
    })
    child.on('close', () => {
      clearTimeout(timer)
      try {
        const value = JSON.parse(stdout)
        resolve(value && typeof value === 'object' ? value : { ok: false, code: 'interview_worker_failed', message: 'worker 无有效输出' })
      } catch {
        resolve({ ok: false, code: 'interview_worker_failed', message: '问卷作业未正常完成：' + stderr.slice(-200) })
      }
    })
    child.stdin.end(JSON.stringify(payload))
  })

  const fileRowsPayload = (session) => filesOf(session).map((row) => {
    const { meta, access } = fileMeta(row)
    const extension = (row.filename.split('.').pop() ?? '').toLowerCase()
    return {
      number: row.number,
      filename: row.filename,
      extension,
      mime: row.mime,
      size: row.size,
      private: !!row.private,
      persistent: !!row.persistent,
      access,
      meta,
    }
  })

  // ── AJAX action token 幂等账（server 侧；同 token 重放返回已记录结果，不重复执行业务动作）──
  const tokens = new Map()
  /** 运行中的页探针作业（取消/中止用）：token → {child, session, number, partialPath, revision}。 */
  const jobs = new Map()

  const readJsonFile = (path) => {
    try {
      return JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      return null
    }
  }

  /** 页探针收尾：完成 → 逐页结果；被杀 → partial 快照保已成页，缺口=总页数-已探测页。 */
  const pageProbeDone = (token, job, killed) => {
    const tokenKey = job.session + '\u0000pages\u0000' + token
    const record = { ok: true, action: 'pages', token, revision: job.revision, number: job.number }
    if (!killed) {
      const result = readJsonBuffer(job.stdout)
      if (result && result.ok) {
        record.status = 'done'
        record.pages = result.pages
        record.total = result.total
        record.okCount = result.okCount
        record.gapPages = result.gapPages
        record.gap = result.gapPages.length ? { pages: result.gapPages, reason: 'page_fault' } : null
      } else {
        record.status = 'failed'
        record.error = result?.message ?? '页探针作业失败'
        record.gap = { pages: [], reason: 'worker_failed' }
      }
    } else {
      const partial = readJsonFile(job.partialPath)
      const pages = Array.isArray(partial?.pages) ? partial.pages : []
      const donePages = pages.map((item) => item.page)
      record.status = 'cancelled'
      record.pages = pages
      record.okCount = pages.filter((item) => item.ok).length
      const row = db.prepare('SELECT meta_json FROM interview_files WHERE session_id = ? AND number = ?').get(job.session, job.number)
      const total = readJsonBuffer(row?.meta_json || '{}')?.pages ?? null
      record.gapPages = total !== null
        ? Array.from({ length: total }, (_, index) => index + 1).filter((page) => !donePages.includes(page))
        : []
      record.gap = { pages: record.gapPages, reason: 'cancelled' }
    }
    tokens.set(tokenKey, record)
    jobs.delete(token)
  }

  const readJsonBuffer = (text) => {
    try {
      const value = JSON.parse(text)
      return value && typeof value === 'object' ? value : null
    } catch {
      return null
    }
  }

  /** 成功统一 Response（json 自带 no-store）；NamedApiError → code/message/status，
   * 与 evRoute/intake 同惯例。 */
  const route = (path, methods, handler) => apiRoute(path, methods, async (request) => {
    try {
      if (comms && path.startsWith('/interviews/')) {
        const session = request.method==='POST' ? (await request.clone().json())?.session : new URL(request.url).searchParams.get('session')
        if (typeof session==='string' && db.prepare('SELECT 1 FROM interview_sessions WHERE id=?').get(session.trim()))
          throw new NamedApiError('interview_forbidden','协作问卷须使用本人角色凭据',403)
      }
      const value = await handler(request)
      return value instanceof Response ? value : json(value)
    } catch (error) {
      if (error instanceof NamedApiError) {
        return json({ ok: false, code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
      }
      throw error
    }
  })

  const readBody = async (request) => {
    const text = await request.text()
    if (text === '') return undefined
    try {
      return JSON.parse(text)
    } catch {
      throw new NamedApiError('validation_error', 'request body must be valid JSON')
    }
  }

  // ── GET/POST /interviews/leases：租约 / 原子提交 / 快照读 / 页探针 / 取消 ──
  route('/interviews/leases', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const query = new URL(request.url).searchParams
      const session = query.get('session') ?? ''
      if (!session.trim()) throw new NamedApiError('validation_error', 'leases 读面须携带 session')
      const revisionParam = query.get('revision')
      const lease = leaseRow(session)
      const current = lease?.revision ?? null
      if (revisionParam !== null) {
        // 快照读（回退可恢复原快照）：旧 revision 快照自带 stale 标记（旧派生值失效）。
        const snapshot = db.prepare('SELECT * FROM interview_answers WHERE session_id = ? AND revision = ?').get(session, Number(revisionParam))
        if (!snapshot) throw new NamedApiError('not_found', `该版本不存在快照: ${revisionParam}`, 404)
        const answers = readJsonBuffer(snapshot.answers_json) ?? {}
        return {
          ok: true,
          session,
          revision: snapshot.revision,
          actor: snapshot.actor,
          answers,
          current,
          stale: current !== null && snapshot.revision !== current,
          createdAt: snapshot.created_at,
        }
      }
      return {
        ok: true,
        session,
        lease: lease ? { actor: lease.actor, leaseUntil: lease.lease_until, revision: lease.revision } : null,
      }
    }
    const body = await readBody(request)
    if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const session = strField(body.session, 'session')
    const actor = actorOf(request, body)
    const ttlMs = Number.isFinite(Number(body.ttlSeconds)) && Number(body.ttlSeconds) > 0
      ? Math.floor(Number(body.ttlSeconds) * 1000)
      : LEASE_TTL_MS_DEFAULT
    const action = body.action
    if (action !== undefined && action !== null) {
      if (!action || typeof action !== 'object' || typeof action.kind !== 'string') {
        throw new NamedApiError('validation_error', 'action 须为带 kind 的对象')
      }
      if (action.kind === 'answers') {
        // 原子提交：租约+revision 校验、token 幂等、快照落账、revision+1 同一事务。
        if (typeof action.token !== 'string' || !action.token.trim()) {
          throw new NamedApiError('validation_error', '提交须携带 action token（AJAX 同 token 幂等）')
        }
        if (!action.answers || typeof action.answers !== 'object' || Array.isArray(action.answers)) {
          throw new NamedApiError('validation_error', 'answers 须为对象')
        }
        const tokenKey = session + '\u0000answers\u0000' + action.token
        if (tokens.has(tokenKey)) return tokens.get(tokenKey)
        const nextRevision = commitSnapshot(session, actor, body.expectedRevision, ttlMs, JSON.stringify(action.answers))
        const response = {
          ok: true,
          action: 'answers',
          token: action.token,
          revision: nextRevision,
          answers: action.answers,
          savedAt: Date.now(),
        }
        tokens.set(tokenKey, response)
        cases?.appendAudit?.('interview.answers', session, { actor, revision: nextRevision, token: action.token })
        return response
      }
      if (action.kind === 'reinitialize') {
        // 重置答案=新 revision 空答案快照；原材料与旧 docs 版本/快照一律不删。
        const nextRevision = commitSnapshot(session, actor, body.expectedRevision, ttlMs, '{}')
        cases?.appendAudit?.('interview.reinitialize', session, { actor, revision: nextRevision })
        return { ok: true, action: 'reinitialize', revision: nextRevision, reinitialized: true, filesKept: filesOf(session).length }
      }
      if (action.kind === 'derive') {
        // 派生产物带 revision 戳：版本推进后旧派生值按 stamp 判失效（不重算不冒新）。
        const revision = acquireLease(session, actor, body.expectedRevision, ttlMs)
        const result = await runWorker({
          op: 'derive',
          session,
          sessionDir: sessionDirOf(session),
          answers: action.answers ?? {},
          numbers: action.numbers ?? [],
        })
        if (!result.ok) {
          throw new NamedApiError(result.code === 'backend_unavailable' ? 'interview_backend_unavailable' : 'interview_worker_failed', result.message ?? '派生作业失败', 502)
        }
        return { ok: true, action: 'derive', derived: { text: result.text, attached: result.attached ?? [], stamp: revision }, stale: false }
      }
      if (action.kind === 'pages') {
        // 混合材料逐页探针（可取消）：token 幂等；取消保已成页、缺口如实上报。
        if (typeof action.token !== 'string' || !action.token.trim()) {
          throw new NamedApiError('validation_error', '页探针须携带 action token')
        }
        const tokenKey = session + '\u0000pages\u0000' + action.token
        if (tokens.has(tokenKey)) return tokens.get(tokenKey)
        const number = Number(action.number)
        if (!Number.isSafeInteger(number)) throw new NamedApiError('validation_error', '页探针须携带 number')
        const row = db.prepare('SELECT * FROM interview_files WHERE session_id = ? AND number = ?').get(session, number)
        if (!row) throw new NamedApiError('not_found', `该会话不存在文件号 ${number}`, 404)
        const revision = acquireLease(session, actor, body.expectedRevision, ttlMs)
        const sessionDir = sessionDirOf(session)
        mkdirSync(join(sessionDir, 'jobs'), { recursive: true })
        const partialPath = join(sessionDir, 'jobs', `partial-${action.token}.json`)
        const child = await spawnWorker()
        let stdout = ''
        child.stdout.setEncoding('utf8')
        child.stdout.on('data', (chunk) => { stdout += chunk })
        const job = { child, session, number, partialPath, revision }
        tokens.set(tokenKey, { ok: true, action: 'pages', status: 'running', token: action.token, revision, number })
        jobs.set(action.token, job)
        child.on('close', () => {
          if (jobs.has(action.token)) pageProbeDone(action.token, { ...job, stdout }, false)
        })
        child.on('error', () => {
          if (jobs.has(action.token)) pageProbeDone(action.token, { ...job, stdout: '' }, true)
        })
        child.stdin.end(JSON.stringify({ op: 'pages', session, sessionDir, number, files: fileRowsPayload(session), partialPath }))
        return { ok: true, action: 'pages', status: 'running', token: action.token, revision, number }
      }
      if (action.kind === 'cancel') {
        const job = jobs.get(action.token)
        if (!job) throw new NamedApiError('not_found', '没有正在运行的该 token 作业', 404)
        job.child.kill()
        pageProbeDone(action.token, job, true)
        const record = tokens.get(session + '\u0000pages\u0000' + action.token)
        return { ok: true, action: 'cancel', ...record }
      }
      throw new NamedApiError('validation_error', `未知 action kind: ${action.kind}`)
    }
    // 纯租约面：presence/续租/接管（强编辑租约，非原 checkin TTL60s presence）。
    const revision = acquireLease(session, actor, body.expectedRevision, ttlMs)
    const lease = leaseRow(session)
    cases?.appendAudit?.('interview.lease', session, { actor, revision, until: lease.lease_until })
    return { ok: true, lease: { actor: lease.actor, leaseUntil: lease.lease_until, revision: lease.revision } }
  })

  route('/interviews/ocr-result', ['GET'], async request=>{
    const query=new URL(request.url).searchParams
    const session=strField(query.get('session'),'session'), actor=actorOf(request,null)
    const id=strField(query.get('id'),'id'), revision=Number(query.get('revision'))
    const row=filesOf(session).find(file=>file.number===Number(query.get('number')))
    if(!row||row.owner!==actor||!row.case_id)throw new NamedApiError('not_found','未找到可用的会话原件',404)
    leaseGate(session,actor,revision)
    const params=new URLSearchParams({caseId:row.case_id,id})
    const {job}=await businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/materials/job?'+params,undefined,request.headers,request.signal)
    if(job.id!==id||job.caseId!==row.case_id||job.path!==row.material_or_doc_id)
      throw new NamedApiError('interview_ocr_mismatch','不是同一份材料',409)
    const receipt={id,status:job.status,revision:job.revision,total:job.total,options:job.options,
      missing:job.missing,pages:job.pages,error:job.error}
    if(!['partial','completed'].includes(job.status)||!job.pages.some(page=>page.text))return {ok:true,updated:false,receipt}
    const opened=await runWorker({op:'open',session,sessionDir:sessionDirOf(session),number:row.number,files:fileRowsPayload(session)})
    if(!opened.ok||!opened.dataBase64||createHash('sha256').update(Buffer.from(opened.dataBase64,'base64')).digest('hex').slice(0,16)!==job.revision)
      throw new NamedApiError('interview_ocr_mismatch','原件版本已改变',409)
    request.signal.throwIfAborted()
    transaction(()=>{
      leaseGate(session,actor,revision)
      const current=filesOf(session).find(file=>file.number===row.number)
      if(!current||current.owner!==actor||current.revision!==row.revision||current.material_or_doc_id!==row.material_or_doc_id)
        throw new NamedApiError('interview_ocr_mismatch','文件映射已改变',409)
      const meta={...fileMeta(current).meta,ocr:receipt}
      db.prepare('UPDATE interview_files SET meta_json=? WHERE session_id=? AND number=? AND revision=?')
        .run(JSON.stringify(meta),session,row.number,row.revision)
    })
    return {ok:true,updated:true,receipt}
  })

  // ── GET/POST /interviews/files：登记 / 总表 ──
  route('/interviews/files', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const query = new URL(request.url).searchParams
      const session = query.get('session') ?? ''
      if (!session.trim()) throw new NamedApiError('validation_error', 'files 读面须携带 session')
      actorOf(request, null)
      const files = filesOf(session).map(rowToDto)
      const failed = files.filter((file) => file.meta?.pagesError
        || (Array.isArray(file.meta?.perPage) && file.meta.perPage.some((item) => !item.ok))).length
      return { ok: true, session, files, count: files.length, failed }
    }
    const body = await readBody(request)
    if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const session = strField(body.session, 'session')
    const actor = actorOf(request, body)
    if (!Array.isArray(body.files) || body.files.length === 0) {
      throw new NamedApiError('validation_error', 'files 须为非空数组')
    }
    const caseId = typeof body.caseId === 'string' && body.caseId.trim() ? body.caseId.trim() : ''
    if (caseId && cases?.get?.(caseId) === undefined) {
      throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
    }
    const uploads = body.files.map((item, index) => {
      if (!item || typeof item !== 'object') throw new NamedApiError('validation_error', `files[${index}] 须为对象`)
      const name = typeof item.name === 'string' ? item.name : ''
      if (!name.trim()) throw new NamedApiError('validation_error', `files[${index}] 须携带非空文件名（中文保真，不改写）`)
      if (!(typeof item.dataBase64 === 'string' && item.dataBase64) && !(typeof item.fromPath === 'string' && item.fromPath.trim())) {
        throw new NamedApiError('validation_error', `files[${index}] 须携带 dataBase64 或 fromPath`)
      }
      return {
        name,
        mime: typeof item.mime === 'string' ? item.mime : '',
        dataBase64: item.dataBase64,
        fromPath: typeof item.fromPath === 'string' ? item.fromPath.trim() : '',
        private: item.private === undefined ? true : !!item.private,
        persistent: !!item.persistent,
        variant: typeof item.variant === 'string' ? item.variant : '',
        materialOrDocId: typeof item.materialOrDocId === 'string' ? item.materialOrDocId : '',
        perPage: !!item.perPage,
      }
    })
    const sessionDir = sessionDirOf(session)
    // 先过租约/revision 闸（原子续租，不动版本）；同 session counter 分配连号。
    const expectedRevision = body.expectedRevision
    acquireLease(session, actor, expectedRevision, ttlOf(body))
    const startNumber = transaction(() => {
      const row = db.prepare('SELECT COALESCE(MAX(number), 0) AS n FROM interview_files WHERE session_id = ?').get(session)
      return Number(row.n) + 1
    })
    const numbered = uploads.map((item, index) => ({ ...item, number: startNumber + index }))
    const result = await runWorker({
      op: 'register',
      session,
      sessionDir,
      startNumber,
      uploads: numbered,
      ...(body.shapes && typeof body.shapes === 'object' && !Array.isArray(body.shapes) ? { shapes: body.shapes } : {}),
    })
    if (!result.ok || !Array.isArray(result.files)) {
      throw new NamedApiError('interview_worker_failed', result.message ?? '登记作业未产出 manifest', 502)
    }
    // manifest 在同一 expectedRevision 快照事务中提交（A1264）；期间版本被他人
    // 推进 → 冲突具名并清理已落盘文件（不占号）。
    let committed
    try {
      committed = transaction(() => {
        const revision = leaseGate(session, actor, expectedRevision)
        const nextRevision = revision + 1
        const inserted = []
        for (const manifest of result.files) {
          const upload = numbered.find((item) => item.number === manifest.number)
          db.prepare(
            `INSERT INTO interview_files (session_id, number, case_id, owner, material_or_doc_id, revision,
              filename, mime, size, private, persistent, variant, access_json, meta_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            session, manifest.number, caseId, actor, upload?.materialOrDocId ?? '', nextRevision,
            manifest.filename, manifest.mimetype || upload?.mime || 'application/octet-stream', Number(manifest.size) || 0,
            upload?.private === false ? 0 : 1, upload?.persistent ? 1 : 0, upload?.variant ?? '',
            '[]', JSON.stringify(manifest.meta ?? {}), Date.now(),
          )
          inserted.push(manifest.number)
        }
        renewLease(session, actor, ttlOf(body), nextRevision)
        return { nextRevision, inserted }
      })
    } catch (error) {
      for (const manifest of result.files) {
        rmSync(hexDirOf(sessionDir, manifest.number), { force: true, recursive: true })
      }
      throw error
    }
    cases?.appendAudit?.('interview.files.register', session, {
      actor, caseId, count: result.files.length, revision: committed.nextRevision,
      persistent: numbered.filter((item) => item.persistent).length,
    })
    const rows = committed.inserted.map((number) => db.prepare('SELECT * FROM interview_files WHERE session_id = ? AND number = ?').get(session, number))
    return {
      ok: true,
      session,
      revision: committed.nextRevision,
      files: rows.map(rowToDto),
      ...(result.list ? { list: result.list } : {}),
      ...(result.collection ? { collection: result.collection } : {}),
    }
  })

  const ttlOf = (body) => (Number.isFinite(Number(body?.ttlSeconds)) && Number(body?.ttlSeconds) > 0
    ? Math.floor(Number(body.ttlSeconds) * 1000)
    : LEASE_TTL_MS_DEFAULT)

  // ── POST /interviews/files/download：case/session/revision 授权下载（no-store）──
  route('/interviews/files/download', ['POST'], async (request) => {
    const body = await readBody(request)
    if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const session = strField(body.session, 'session')
    const actor = actorOf(request, body)
    const number = Number(body.number)
    if (!Number.isSafeInteger(number)) throw new NamedApiError('validation_error', 'number 须为整数')
    const row = db.prepare('SELECT * FROM interview_files WHERE session_id = ? AND number = ?').get(session, number)
    // 别案/换 session 的 file number 在本会话不存在 → 拒（404 不泄露他会话内容）。
    if (!row) throw new NamedApiError('not_found', `该会话不存在文件号 ${number}`, 404)
    const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : ''
    if (row.case_id !== '' && caseId !== '' && caseId !== row.case_id) {
      throw new NamedApiError('interview_case_mismatch', `文件号 ${number} 属于案件 ${row.case_id}，不是 ${caseId}`, 403)
    }
    const { access } = fileMeta(row)
    if (row.private) {
      // 授权=会话成员或文件授权名单；名单收回（access 面）后原 URL 即失效。
      const allowed = sessionActors(session).has(actor) || access.includes(actor) || row.owner === actor
      if (!allowed) throw new NamedApiError('interview_forbidden', '当前身份无权读取该附件。', 403)
    }
    if (body.revision !== undefined && Number(body.revision) !== row.revision) {
      // 旧版附件 ID/过期 revision 不再可读（U0331：换 session 或旧版附件 ID 不能读取）。
      throw new NamedApiError('interview_revision_gone', `文件号 ${number} 的版本 ${Number(body.revision)} 已失效（当前 ${row.revision}）。`, 410)
    }
    const result = await runWorker({ op: 'open', session, sessionDir: sessionDirOf(session), number, files: fileRowsPayload(session) })
    if (!result.ok) throw new NamedApiError('interview_worker_failed', result.message ?? '打开作业失败', 502)
    const base = { ok: true, session, number, filename: result.filename, mime: result.mimetype, size: result.size }
    if (Number(result.size) > LARGE_INLINE_BYTES) {
      const extension = (result.filename.split('.').pop() ?? '').toLowerCase()
      return { ...base, localPath: join(hexDirOf(sessionDirOf(session), number), 'file' + (extension ? '.' + extension : '')) }
    }
    return { ...base, dataBase64: result.dataBase64 }
  })

  // ── POST /interviews/files/access：授权名单管理（收回 → 后续下载即失效）──
  route('/interviews/files/access', ['POST'], async (request) => {
    const body = await readBody(request)
    if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const session = strField(body.session, 'session')
    const actor = actorOf(request, body)
    const number = Number(body.number)
    if (!Number.isSafeInteger(number)) throw new NamedApiError('validation_error', 'number 须为整数')
    const row = db.prepare('SELECT * FROM interview_files WHERE session_id = ? AND number = ?').get(session, number)
    if (!row) throw new NamedApiError('not_found', `该会话不存在文件号 ${number}`, 404)
    const lease = leaseRow(session)
    if (row.owner !== actor && (!lease || lease.actor !== actor)) {
      throw new NamedApiError('interview_forbidden', '只有文件 owner 或会话租约持有者可管理授权名单。', 403)
    }
    const { access } = fileMeta(row)
    let next
    if (body.disallowAll === true) {
      next = []
    } else {
      const grants = Array.isArray(body.allow) ? body.allow.filter((item) => typeof item === 'string' && item.trim()) : []
      const revokes = Array.isArray(body.disallow) ? body.disallow.filter((item) => typeof item === 'string' && item.trim()) : []
      next = access.filter((item) => !revokes.includes(item))
      for (const item of grants) if (!next.includes(item)) next.push(item)
    }
    db.prepare('UPDATE interview_files SET access_json = ? WHERE session_id = ? AND number = ?')
      .run(JSON.stringify(next), session, number)
    cases?.appendAudit?.('interview.files.access', session, { actor, number, access: next })
    return { ok: true, session, number, access: next }
  })

  // ── P01-W53 incoming_mail 事件消费：mail.js 入库路由落 case_mail_incoming(pending)，
  // 本面提供待核草稿列表与确认/驳回——律师/已验证参与人（会话成员）确认后才把待核草稿
  // 写入问卷答案 revision（过同一租约闸），驳回不改答案；未确认草稿单独列表展示
  // （含原始邮件链接与附件）。事件表/短码表由 mail.js 建，此处只消费同库行。 ──
  const incomingRow = (id) => {
    const row = db.prepare('SELECT * FROM case_mail_incoming WHERE id = ?').get(String(id ?? ''))
    if (!row) throw new NamedApiError('not_found', '待核邮件草稿不存在', 404)
    return row
  }

  const incomingDto = (row) => {
    const mailRow = db.prepare('SELECT id, thread_id, subject, sender, content_json FROM case_mail_messages WHERE id = ?').get(row.mail_id)
    const content = mailRow ? JSON.parse(mailRow.content_json) : {}
    return {
      id: row.id,
      session: row.session_id,
      alias: row.alias,
      declaredFrom: row.declared_from,
      identityBasis: 'declared_sender_unverified',
      status: row.status,
      revisionApplied: row.revision_applied,
      createdAt: row.created_at,
      decidedAt: row.decided_at,
      decidedBy: row.decided_by,
      mail: mailRow ? {
        id: mailRow.id,
        threadId: mailRow.thread_id,
        subject: mailRow.subject,
        sender: mailRow.sender,
        text: content.text ?? '',
        attachments: (content.attachments ?? []).map((item, index) => ({ ...item, download: '/api/juscite-cases/mail/attachment?id=' + encodeURIComponent(mailRow.id) + '&index=' + index })),
        signatureIntegrity: content.signatureIntegrity ?? null,
        certificateTrust: content.certificateTrust ?? null,
        parseError: content.parse_error ?? null,
        rawDownload: '/api/juscite-cases/mail/export?id=' + encodeURIComponent(mailRow.id),
      } : null,
    }
  }

  /** 会话成员闸：律师/已验证参与人=会话成员（文件 owner ∪ 答案提交者 ∪ 租约持有者）。 */
  const requireSessionMember = (session, actor) => {
    if (!sessionActors(session).has(actor)) {
      throw new NamedApiError('interview_forbidden', '只有本会话成员（律师/已验证参与人）可处理待核邮件草稿。', 403)
    }
  }

  route('/mail/inbox', ['GET', 'HEAD'], async (request) => {
    const session = new URL(request.url).searchParams.get('session') ?? ''
    if (!session.trim()) throw new NamedApiError('validation_error', 'inbox 读面须携带 session')
    const rows = db.prepare('SELECT * FROM case_mail_incoming WHERE session_id = ? ORDER BY created_at ASC, id ASC').all(session)
    const items = rows.map(incomingDto)
    return {
      ok: true,
      session,
      items,
      pending: items.filter((item) => item.status === 'pending'),
      decided: items.filter((item) => item.status !== 'pending'),
    }
  })

  route('/mail/inbox/confirm', ['POST'], async (request) => {
    const body = await readBody(request)
    if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const id = strField(body.id, 'id')
    const actor = actorOf(request, body)
    const row = incomingRow(id)
    if (row.status !== 'pending') throw new NamedApiError('incoming_already_decided', `该待核草稿已${row.status === 'confirmed' ? '确认' : '驳回'}，不重复处理`, 409)
    requireSessionMember(row.session_id, actor)
    const mailRow = db.prepare('SELECT id, subject, content_json FROM case_mail_messages WHERE id = ?').get(row.mail_id)
    if (!mailRow) throw new NamedApiError('not_found', '原始邮件已不存在，无法确认', 404)
    const content = JSON.parse(mailRow.content_json)
    const draftKey = 'incoming_mail:' + row.mail_id
    const current = db.prepare('SELECT * FROM interview_answers WHERE session_id = ? ORDER BY revision DESC LIMIT 1').get(row.session_id)
    const answers = current ? (readJsonBuffer(current.answers_json) ?? {}) : {}
    // 确认=待核草稿写入问卷答案新 revision（合并既有答案，不动原材料）；驳回路径不改 revision。
    const merged = { ...answers, [draftKey]: { mailId: row.mail_id, subject: mailRow.subject, text: content.text ?? '', attachments: (content.attachments ?? []).map((item) => item.name), alias: row.alias, declaredFrom: row.declared_from, signatureIntegrity: content.signatureIntegrity ?? null, certificateTrust: content.certificateTrust ?? null } }
    const nextRevision = commitSnapshot(row.session_id, actor, body.expectedRevision, LEASE_TTL_MS_DEFAULT, JSON.stringify(merged))
    db.prepare("UPDATE case_mail_incoming SET status = 'confirmed', revision_applied = ?, decided_at = ?, decided_by = ? WHERE id = ?")
      .run(nextRevision, Date.now(), actor, row.id)
    cases?.appendAudit?.('interview.incoming.confirm', row.session_id, { actor, id: row.id, mailId: row.mail_id, revision: nextRevision })
    return { ok: true, id: row.id, status: 'confirmed', revision: nextRevision, draftKey }
  })

  route('/mail/inbox/reject', ['POST'], async (request) => {
    const body = await readBody(request)
    if (!body || typeof body !== 'object') throw new NamedApiError('validation_error', 'body must be an object')
    const id = strField(body.id, 'id')
    const actor = actorOf(request, body)
    const row = incomingRow(id)
    if (row.status !== 'pending') throw new NamedApiError('incoming_already_decided', `该待核草稿已${row.status === 'confirmed' ? '确认' : '驳回'}，不重复处理`, 409)
    requireSessionMember(row.session_id, actor)
    db.prepare("UPDATE case_mail_incoming SET status = 'rejected', decided_at = ?, decided_by = ? WHERE id = ?")
      .run(Date.now(), actor, row.id)
    cases?.appendAudit?.('interview.incoming.reject', row.session_id, { actor, id: row.id, mailId: row.mail_id })
    return { ok: true, id: row.id, status: 'rejected', revision: leaseRow(row.session_id)?.revision ?? null }
  })

  const service=comms && mountCollaboration(comms)
  if(service)mountGuest(apiRoute,service)
  ctx.effect(() => () => {
    for (const job of jobs.values()) {
      try { job.child.kill() } catch { /* 已退出 */ }
    }
  })
  return service
}
