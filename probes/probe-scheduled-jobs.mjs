/** P08-W01 隔离探针：真实 DSH Cron（vendor 原件）＋ fake turn transport（不耗模型 API）。
 * 固定 fixture：now=2026-12-07T02:00Z、daily '0 9 * * *' Asia/Shanghai、
 * interval everyMinutes=10 锚定、at 一次性、并发 tick 100 次。跑法 node probes/probe-scheduled-jobs.mjs */
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createScheduledJobsService, SCHEDULER_INTERVAL_MS, TASK_RESPONSE_TIMEOUT_MS } from '../plugins/dsh-engine/schedule-links/scheduled-jobs.js'

assert.equal(SCHEDULER_INTERVAL_MS, 30_000)
assert.equal(TASK_RESPONSE_TIMEOUT_MS, 30 * 60_000)

// SCHEDULE-JOBS-SQL-01 proposed_ddl_same_existing_db（与 index.js openScheduleLinksDatabase 同文）
const DDL = `
CREATE TABLE IF NOT EXISTS scheduled_jobs(
 id TEXT PRIMARY KEY,title TEXT NOT NULL,prompt TEXT NOT NULL,workspace_root TEXT NOT NULL,
 model_id TEXT NOT NULL,mode TEXT NOT NULL DEFAULT 'chat',schedule_json TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1,revision INTEGER NOT NULL DEFAULT 1,next_run_at TEXT,
 last_status TEXT NOT NULL DEFAULT 'idle',last_message TEXT NOT NULL DEFAULT '',
 last_thread_id TEXT,last_turn_id TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,deleted_at TEXT);
CREATE INDEX IF NOT EXISTS scheduled_jobs_due ON scheduled_jobs(enabled,deleted_at,next_run_at);
CREATE TABLE IF NOT EXISTS scheduled_job_runs(
 id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES scheduled_jobs(id),occurrence_key TEXT NOT NULL,
 trigger_kind TEXT NOT NULL,scheduled_at TEXT,job_revision INTEGER NOT NULL,config_json TEXT NOT NULL,
 status TEXT NOT NULL,thread_id TEXT,turn_id TEXT,client_request_id TEXT NOT NULL,
 started_at TEXT NOT NULL,finished_at TEXT,result_summary TEXT NOT NULL DEFAULT '',error_code TEXT,error_message TEXT,
 UNIQUE(job_id,occurrence_key));
CREATE INDEX IF NOT EXISTS scheduled_job_runs_status ON scheduled_job_runs(status,job_id);
`

/** fake runtime：可断言的 thread/turn/终态（幂等接纳同 clientRequestId；interrupt 置 cancelled）。 */
function makeRuntime() {
  const calls = []
  const threads = new Map()
  const turns = new Map()
  const state = { fail: null } // null | 401 | 403
  const transport = async ({ path, method = 'GET', body }) => {
    calls.push({ path, method, body })
    if (state.fail) return { ok: false, status: state.fail, json: { message: 'fake auth rejected' } }
    if (path === '/v1/threads' && method === 'POST') {
      const id = `thread_${threads.size + 1}`
      threads.set(id, { id, turns: [] })
      return { ok: true, status: 200, json: { id } }
    }
    const post = path.match(/^\/v1\/threads\/([^/]+)\/turns$/)
    if (post && method === 'POST') {
      const threadId = post[1]
      const clientRequestId = body?.clientRequestId
      for (const t of turns.values()) {
        if (t.threadId === threadId && t.clientRequestId === clientRequestId) {
          return { ok: true, status: 200, json: { turnId: t.id, duplicate: true } }
        }
      }
      const id = `turn_${turns.size + 1}`
      turns.set(id, { id, threadId, clientRequestId, status: 'running', error: null, items: [] })
      threads.get(threadId)?.turns.push(id)
      return { ok: true, status: 200, json: { turnId: id } }
    }
    const get = path.match(/^\/v1\/threads\/([^/]+)\/turns\/([^/]+)$/)
    if (get && method === 'GET') {
      const turn = turns.get(get[2])
      if (!turn) return { ok: false, status: 404, json: { message: 'turn not found' } }
      return { ok: true, status: 200, json: turn }
    }
    const interrupt = path.match(/^\/v1\/threads\/([^/]+)\/turns\/([^/]+)\/interrupt$/)
    if (interrupt && method === 'POST') {
      const turn = turns.get(interrupt[2])
      if (turn) turn.status = 'cancelled'
      return { ok: true, status: 200, json: { ok: true, discard: false } }
    }
    return { ok: false, status: 404, json: { message: 'fake route missing' } }
  }
  const finish = (turnId, status, text = '') => {
    const turn = turns.get(turnId)
    turn.status = status
    if (status === 'failed') turn.error = 'fake failure reason'
    if (text) turn.items.push({ kind: 'assistant_text', turnId, text })
  }
  return { calls, threads, turns, state, transport, finish }
}

function makeEnv({ nowMs = Date.parse('2026-12-07T02:00:00.000Z') } = {}) {
  const db = new DatabaseSync(':memory:')
  db.exec(DDL)
  const runtime = makeRuntime()
  let current = nowMs
  const clock = () => current
  const advance = (ms) => { current += ms }
  const service = createScheduledJobsService({ db, clock, transport: runtime.transport })
  return { db, runtime, service, clock, advance, get now() { return current }, set now(v) { current = v } }
}

const DAILY = { kind: 'daily', hour: 9, minute: 0, timeZone: 'Asia/Shanghai' }
const waitPoll = () => new Promise((r) => setTimeout(r, 1700))

async function caseDailyCatchesUpOnlyLatestMissedRound() {
  const env = makeEnv()
  const { job } = env.service.create({ title: '每日简报', prompt: '生成今日案件摘要', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3', schedule: DAILY })
  // 创建时 09 点（UTC 01:00）已过 → 首期游标是 12/08
  assert.equal(job.nextRunAt, '2026-12-08T01:00:00.000Z', 'daily 首期落在明天 09 点（IANA）')
  // 模拟漏跑两天：游标回拨到 12/05，快进时钟跨过漏跑窗口
  env.db.prepare("UPDATE scheduled_jobs SET next_run_at = '2026-12-05T01:00:00.000Z' WHERE id = ?").run(job.id)
  await env.service.admitSession({ headers: { cookie: 'sid=synthetic' } })
  await env.service.tick(env.now)
  await waitPoll()
  const page = env.service.list({})
  assert.equal(page.items[0].nextRunAt, '2026-12-08T01:00:00.000Z', '只补 12/07 最近一轮并落 12/08，不按轮询漂移')
  const detail = env.service.get({ id: job.id })
  assert.equal(detail.runs.length, 1, '漏跑两天只落一条 run（合并最近一轮）')
  assert.equal(detail.runs[0].scheduledAt, '2026-12-07T01:00:00.000Z', '补跑回合时间 = 12/07 09 点（UTC 01:00）')
  await env.service.close()
}

async function caseConcurrentTickExactlyOneTurn() {
  const env = makeEnv()
  const { job } = env.service.create({ title: '并发任务', prompt: '只跑一次', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3', schedule: DAILY })
  env.db.prepare('UPDATE scheduled_jobs SET next_run_at = ? WHERE id = ?').run(new Date(env.now - 1000).toISOString(), job.id)
  await env.service.admitSession({ headers: {} })
  await Promise.all(Array.from({ length: 100 }, () => env.service.tick(env.now)))
  await waitPoll()
  const turnPosts = env.runtime.calls.filter((c) => c.method === 'POST' && c.path === '/v1/threads')
  const turnStarts = env.runtime.calls.filter((c) => c.method === 'POST' && /\/turns$/.test(c.path))
  assert.equal(turnPosts.length, 1, '恰好 1 次 POST /v1/threads')
  assert.equal(turnStarts.length, 1, '恰好 1 次 POST turns（在途不重叠）')
  const detail = env.service.get({ id: job.id })
  assert.equal(detail.runs.length, 1, '恰好 1 条 run')
  await env.service.close()
}

async function caseDuplicateManualRunSameRun() {
  const env = makeEnv()
  const { job } = env.service.create({ title: '手动任务', prompt: '手动跑', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3', schedule: { kind: 'manual' } })
  await env.service.admitSession({ headers: {} })
  const first = await env.service.run({ id: job.id, expectedRevision: job.revision, clientRunId: 'synthetic-run-1' })
  const second = await env.service.run({ id: job.id, expectedRevision: job.revision, clientRunId: 'synthetic-run-1' })
  assert.equal(first.run.id, second.run.id, '同 clientRunId 重复请求返回同一条 run')
  await waitPoll()
  const turnStarts = env.runtime.calls.filter((c) => c.method === 'POST' && /\/turns$/.test(c.path))
  assert.equal(turnStarts.length, 1, '不产生第二个 turn')
  await env.service.close()
}

async function caseStaleRevision409AndPauseNoCancel() {
  const env = makeEnv()
  const { job } = env.service.create({ title: '锁任务', prompt: '锁测试', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3', schedule: { kind: 'manual' } })
  await env.service.admitSession({ headers: {} })
  const started = await env.service.run({ id: job.id, expectedRevision: job.revision, clientRunId: 'lock-1' })
  await waitPoll()
  assert.throws(() => env.service.update({ id: job.id, expectedRevision: job.revision + 5, title: '新标题' }),
    (e) => e.scheduleLinksStatus === 409, '旧 expectedRevision 更新回 409')
  const { job: paused } = env.service.pause({ id: job.id, expectedRevision: job.revision })
  assert.equal(paused.enabled, false, 'pause 后 enabled=0')
  const turnId = env.service.get({ id: job.id }).runs[0].turnId
  assert.ok(turnId, '投递后 run 带真实 turnId')
  env.runtime.finish(turnId, 'completed', '真实完成结果')
  await waitPoll()
  const run = env.service.get({ id: job.id }).runs[0]
  assert.equal(run.status, 'completed', 'pause 只阻止新轮、不悄悄取消在途轮（在途正常完成）')
  assert.equal(run.resultSummary, '真实完成结果', '真实结果回写 result_summary')
  await env.service.close()
}

async function caseCancelRunInterruptsAndWaitsRealTerminal() {
  const env = makeEnv()
  const { job } = env.service.create({ title: '取消任务', prompt: '取消测试', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3', schedule: { kind: 'manual' } })
  await env.service.admitSession({ headers: {} })
  await env.service.run({ id: job.id, expectedRevision: job.revision, clientRunId: 'cancel-1' })
  await waitPoll() // 等 dispatch 落 thread/turn（有真实回合才走 interrupt 路径）
  const inFlight = env.service.get({ id: job.id }).runs[0]
  assert.ok(inFlight.turnId, '取消前回合已在途')
  const cancelled = await env.service.cancelRun({ runId: inFlight.id })
  assert.equal(cancelled.run.status, 'cancelling', 'cancel-run 先落 cancelling（等待真实终态）')
  assert.equal(env.runtime.state.fail, null)
  const interrupts = env.runtime.calls.filter((c) => c.path.endsWith('/interrupt') && c.method === 'POST')
  assert.equal(interrupts.length, 1, '显式 POST interrupt(discard:false) 一次')
  assert.deepEqual(interrupts[0].body, { discard: false })
  await waitPoll()
  const run = env.service.get({ id: job.id }).runs[0]
  assert.equal(run.status, 'cancelled', '真实终态 cancelled 落库后才标记')
  await env.service.close()
}

async function caseNoAdmitNoRunNoOutbound() {
  const env = makeEnv()
  const { job } = env.service.create({ title: '未登录任务', prompt: '不该跑', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3', schedule: DAILY })
  env.db.prepare('UPDATE scheduled_jobs SET next_run_at = ? WHERE id = ?').run(new Date(env.now - 1000).toISOString(), job.id)
  await env.service.tick(env.now)
  await waitPoll()
  assert.equal(env.runtime.calls.length, 0, '未 admit 无出站 HTTP')
  const detail = env.service.get({ id: job.id })
  assert.equal(detail.runs.length, 0, '未 admit 无 run 行')
  assert.equal(detail.runtimeStatus, 'unauthenticated')
  await env.service.close()
}

async function case401ClearsCredentialsAndPauses() {
  const env = makeEnv()
  const { job } = env.service.create({ title: '鉴权任务', prompt: '鉴权测试', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3', schedule: DAILY })
  env.db.prepare('UPDATE scheduled_jobs SET next_run_at = ? WHERE id = ?').run(new Date(env.now - 1000).toISOString(), job.id)
  await env.service.admitSession({ headers: { cookie: 'sid=synthetic', authorization: 'Bearer synthetic' } })
  env.runtime.state.fail = 401
  await env.service.tick(env.now)
  await waitPoll()
  const detail = env.service.get({ id: job.id })
  assert.equal(detail.runtimeStatus, 'auth_paused', '401 清凭据并置 auth_paused')
  assert.equal(detail.runs[0].status, 'queued', 'run 保持 queued（preserve due cursor，不落失败）')
  // 恢复 admit 后补最近一轮
  env.runtime.state.fail = null
  await env.service.admitSession({ headers: { cookie: 'sid=synthetic' } })
  await waitPoll()
  const recovered = env.service.get({ id: job.id }).runs[0]
  assert.ok(['running', 'completed'].includes(recovered.status), '重新 admit 后同 run 续投')
  assert.ok(env.runtime.turns.size >= 1, '续投后真实回合存在')
  await env.service.close()
}

async function caseRestartCompletedNotResentQueuedResumes() {
  const env = makeEnv()
  const { job } = env.service.create({ title: '重启任务', prompt: '重启测试', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3', schedule: { kind: 'manual' } })
  await env.service.admitSession({ headers: {} })
  const done = await env.service.run({ id: job.id, expectedRevision: job.revision, clientRunId: 'restart-done' })
  await waitPoll()
  env.runtime.finish(done.run.turnId || env.service.get({ id: job.id }).runs[0].turnId, 'completed', '重启前已完成')
  await waitPoll()
  const before = env.runtime.calls.filter((c) => /\/turns$/.test(c.path) && c.method === 'POST').length
  // 「重启」：关闭旧服务，同 db 开新服务
  await env.service.close()
  const runtime2 = makeRuntime()
  const service2 = createScheduledJobsService({ db: env.db, clock: env.clock, transport: runtime2.transport })
  await service2.admitSession({ headers: {} })
  await service2.recoverRuns()
  await waitPoll()
  const resent = runtime2.calls.filter((c) => /\/turns$/.test(c.path) && c.method === 'POST').length
  assert.equal(resent, 0, '重启后已 completed 的 run 不重发（不重新付费）')
  const after = service2.get({ id: job.id })
  assert.equal(after.runs[0].status, 'completed', '已完成结果保留')
  // queued 缺 thread 的按 recovery 续投：手工造一条
  const info = env.db.prepare(`INSERT INTO scheduled_job_runs
    (id, job_id, occurrence_key, trigger_kind, scheduled_at, job_revision, config_json, status, client_request_id, started_at)
    VALUES ('run_syn_queued', ?, 'occ:synthetic', 'scheduled', '2026-12-07T01:00:00.000Z', 1, '{"title":"续投","prompt":"续投提示词","workspaceRoot":"D:/synthetic/ws","modelId":"glm-5.3","mode":"agent","schedule":{"kind":"manual"}}', 'queued', 'run_syn_queued', '2026-12-07T01:00:00.000Z')
    ON CONFLICT(job_id, occurrence_key) DO NOTHING`).run(job.id)
  assert.equal(info.changes, 1)
  await service2.recoverRuns()
  await waitPoll()
  const resumed = runtime2.calls.filter((c) => /\/turns$/.test(c.path) && c.method === 'POST')
  assert.equal(resumed.length, 1, 'queued 缺 thread 的按 recovery 续投一次')
  assert.equal(resumed[0].body.clientRequestId, 'run_syn_queued', '续投带同 clientRequestId（同 ID 不产生第二个 turn）')
  const turn = runtime2.turns.get([...runtime2.turns.keys()][0])
  await service2.close()
}

async function caseFailedTurnRealTerminalNoFakeSuccess() {
  const env = makeEnv()
  const { job } = env.service.create({ title: '失败任务', prompt: '失败测试', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3', schedule: { kind: 'manual' } })
  await env.service.admitSession({ headers: {} })
  const started = await env.service.run({ id: job.id, expectedRevision: job.revision, clientRunId: 'fail-1' })
  await waitPoll()
  env.runtime.finish(env.service.get({ id: job.id }).runs[0].turnId, 'failed')
  await waitPoll()
  const run = env.service.get({ id: job.id }).runs[0]
  assert.equal(run.status, 'failed', 'fake turn 返回 failed 时 run 落真实终态')
  assert.equal(run.errorMessage, 'fake failure reason', 'error_message 落真实错误，不冒成功')
  await env.service.close()
}

async function caseCloseAbortsPollingNoFalseCancelled() {
  const env = makeEnv()
  const { job } = env.service.create({ title: '关闭任务', prompt: '关闭测试', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3', schedule: { kind: 'manual' } })
  await env.service.admitSession({ headers: { cookie: 'sid=synthetic' } })
  const started = await env.service.run({ id: job.id, expectedRevision: job.revision, clientRunId: 'close-1' })
  await env.service.close()
  const run = env.service.get({ id: job.id }).runs[0]
  assert.ok(['queued', 'running'].includes(run.status), 'close 后未结束的回合不谎写为已取消')
  assert.equal(env.service.list({}).runtimeStatus, 'unauthenticated', 'close 擦除已收凭据')
}

async function caseIntervalAnchoredAdvance() {
  const env = makeEnv({ nowMs: Date.parse('2026-12-07T02:00:00.000Z') })
  const { job } = env.service.create({
    title: '间隔任务', prompt: '每十分钟', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3',
    schedule: { kind: 'interval', everyMinutes: 10, anchorAt: '2026-12-07T01:50:00.000Z' },
  })
  assert.equal(job.nextRunAt, '2026-12-07T01:50:00.000Z', 'interval 首期 = 锚点')
  await env.service.admitSession({ headers: {} })
  await env.service.tick(env.now) // now=02:00Z，锚定 01:50 推进
  await waitPoll()
  const detail = env.service.get({ id: job.id })
  assert.equal(detail.runs[0].scheduledAt, '2026-12-07T02:00:00.000Z', 'interval 整数周期推进到 02:00')
  assert.equal(detail.job.nextRunAt, '2026-12-07T02:10:00.000Z', '下一期锚定 02:10（不按轮询/完成时间漂移）')
  await env.service.close()
}

async function caseAtOneShotEnabledZeroAfterClaim() {
  const env = makeEnv({ nowMs: Date.parse('2026-12-07T05:01:00.000Z') })
  const { job } = env.service.create({
    title: '一次性任务', prompt: '只跑一次', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3',
    schedule: { kind: 'at', at: '2026-12-07T05:00:00.000Z' },
  })
  await env.service.admitSession({ headers: {} })
  await env.service.tick(env.now)
  await waitPoll()
  const detail = env.service.get({ id: job.id })
  assert.equal(detail.job.enabled, false, 'at 任务 claim 后 enabled=0（失败也不重复）')
  assert.equal(detail.runs.length, 1, 'at 只落一次 run')
  await env.service.close()
}

async function caseUpdateResetsCadenceFromNow() {
  const env = makeEnv()
  const { job } = env.service.create({ title: '改节奏', prompt: '节奏测试', workspaceRoot: 'D:/synthetic/ws', modelId: 'glm-5.3', schedule: DAILY })
  const { job: updated } = env.service.update({ id: job.id, expectedRevision: job.revision, schedule: { kind: 'interval', everyMinutes: 10, anchorAt: '2026-12-07T01:55:00.000Z' } })
  assert.equal(updated.revision, job.revision + 1, 'revision 前进')
  assert.equal(updated.nextRunAt, '2026-12-07T01:55:00.000Z', '新节奏从 now/锚点起算')
  assert.equal(updated.schedule.kind, 'interval')
  await env.service.close()
}

const cases = [
  caseDailyCatchesUpOnlyLatestMissedRound,
  caseConcurrentTickExactlyOneTurn,
  caseDuplicateManualRunSameRun,
  caseStaleRevision409AndPauseNoCancel,
  caseCancelRunInterruptsAndWaitsRealTerminal,
  caseNoAdmitNoRunNoOutbound,
  case401ClearsCredentialsAndPauses,
  caseRestartCompletedNotResentQueuedResumes,
  caseFailedTurnRealTerminalNoFakeSuccess,
  caseCloseAbortsPollingNoFalseCancelled,
  caseIntervalAnchoredAdvance,
  caseAtOneShotEnabledZeroAfterClaim,
  caseUpdateResetsCadenceFromNow,
]

let failed = 0
for (const item of cases) {
  try { await item(); console.log('PASS ' + item.name) }
  catch (error) { failed++; console.log('FAIL ' + item.name + ': ' + (error && error.message)) }
}
console.log(`PROBE scheduled-jobs ${cases.length - failed}/${cases.length}`)
process.exit(failed ? 1 : 0)
