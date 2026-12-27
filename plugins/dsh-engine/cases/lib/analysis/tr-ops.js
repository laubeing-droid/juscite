import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { NamedApiError, NO_STORE_HEADERS } from '../shared.js'
import { businessRequest } from '../../leads.js'
import {
  MODES, ROLES, HUMAN, MODE_LABELS, MAX_ROUNDS, DEFAULT_ROUNDS,
  invalid, roleLabel, stepsFor, findStepIndex, readRunRow, publicRun,
  insertTurn, saveRunPatch, assertRunRevision, readCaseRow, readParties,
  collectEvidence, packRunResult,
} from './tr-core.js'
import { fetchCatalogModelIds, humanHint, executeStepAndCommit, completeRun, advanceAfterHuman } from './tr-turns.js'
import { listTrialRuns, getTrialItem, getTrialReport, exportRehearsalReport } from './tr-report.js'

function makeActiveEntry() {
  let resolveDone
  const done = new Promise(resolve => { resolveDone = resolve })
  return { controller: new AbortController(), threadId: '', turnId: '', role: '', seq: 0, done, resolveDone }
}

function finishActive(deps, id, entry) {
  try { entry.resolveDone?.() } catch { /* noop */ }
  if (deps.active.get(id) === entry) deps.active.delete(id)
}

function parseStartRoles(rolesInput, catalogIds, parties) {
  if (!Array.isArray(rolesInput) || !rolesInput.length) throw invalid('请配置至少一个角色模型', 'roles_required')
  const roles = {}
  for (const item of rolesInput) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw invalid('角色配置须为对象')
    const role = typeof item.role === 'string' ? item.role.trim() : ''
    if (!ROLES.includes(role)) throw invalid(`角色须为 ${ROLES.join('/')}`, 'invalid_role')
    if (roles[role]) throw invalid(`角色重复配置：${role}`, 'duplicate_role')
    const model = typeof item.model === 'string' ? item.model.trim() : ''
    if (!model) throw invalid(`角色 ${role} 须配置模型`, 'model_required')
    if (!catalogIds.has(model)) throw new NamedApiError('unknown_model', `角色 ${role} 的模型 ${model} 不在当前可用模型目录中（须精确名称，拒绝子串匹配）`, 400, { role, model })
    const partyId = typeof item.partyId === 'string' && item.partyId.trim() ? item.partyId.trim() : ''
    if (partyId && !parties.some(p => p.id === partyId)) throw new NamedApiError('party_not_found', `角色 ${role} 绑定的当事人不属于本案：${partyId}`, 404)
    roles[role] = { partyId: partyId || null, model, threadId: '' }
  }
  return roles
}

/** POST /api/juscite-cases/trial/start */
export async function startRehearsal(deps, input, headers, signal) {
  const { db, evidenceStore } = deps
  const caseId = typeof input?.caseId === 'string' ? input.caseId.trim() : ''
  if (!caseId) throw invalid('缺少案件 caseId')
  const caseRow = readCaseRow(db, caseId), parties = readParties(db, caseId)
  const mode = typeof input?.mode === 'string' ? input.mode.trim() : ''
  if (!MODES.includes(mode)) throw invalid(`演练模式须为 ${MODES.join('/')}`, 'invalid_mode')
  const levelRaw = input.level ?? input.trialLevel ?? input.trial_level ?? 'first'
  if (!['first', 'second'].includes(levelRaw)) throw invalid('审级须为 first 或 second', 'invalid_level')
  const roundsRaw = input.rounds ?? input.debateRounds ?? DEFAULT_ROUNDS
  if (!Number.isSafeInteger(roundsRaw) || roundsRaw < 1 || roundsRaw > MAX_ROUNDS) throw invalid(`辩论轮数须为 1 到 ${MAX_ROUNDS} 的整数`, 'invalid_rounds')
  const rawEvidence = input.evidenceIds ?? [], rawFocus = input.focusIds ?? []
  if (!Array.isArray(rawEvidence) || rawEvidence.some(x => typeof x !== 'string' || !x.trim())) throw invalid('evidenceIds 须为字符串数组')
  if (!Array.isArray(rawFocus) || rawFocus.some(x => typeof x !== 'string' || !x.trim())) throw invalid('focusIds 须为字符串数组')
  const evidenceIds = [...new Set(rawEvidence.map(x => x.trim()))], focusIds = [...new Set(rawFocus.map(x => x.trim()))]
  if (mode === 'adversarial') {
    if (!evidenceIds.length) throw invalid('对抗质证须选择至少一份有正文的证据', 'evidence_required')
    collectEvidence(evidenceStore, caseId, evidenceIds, { requiredText: true })
  } else if (evidenceIds.length) collectEvidence(evidenceStore, caseId, evidenceIds, { requiredText: false })
  if (mode === 'debate' && !focusIds.length) throw invalid('焦点辩论须选择至少一个候选焦点', 'focus_required')
  const roles = parseStartRoles(input.roles, await fetchCatalogModelIds(headers, signal), parties)
  const steps = stepsFor(mode, { level: levelRaw, rounds: roundsRaw, evidenceIds })
  if (!steps.length) throw invalid('没有可执行的演练阶段', 'no_steps')
  for (const role of [...new Set(steps.filter(s => s.role !== HUMAN).map(s => s.role))]) {
    if (!roles[role]?.model) throw new NamedApiError('role_model_missing', `模式 ${MODE_LABELS[mode]} 需要角色 ${roleLabel(role)} 的模型配置`, 400, { role })
  }
  for (const role of Object.keys(roles)) {
    const thread = await businessRequest('/v1/threads', { title: `模拟庭审 · ${MODE_LABELS[mode]} · ${roleLabel(role)}`, mode: 'agent' }, headers, signal)
    if (typeof thread?.id !== 'string' || !thread.id) throw new NamedApiError('thread_missing', `角色 ${role} 的演练线程未建立`, 502)
    roles[role].threadId = thread.id
  }
  const first = steps[0], id = `trial_${randomUUID()}`, now = Date.now()
  db.prepare(`INSERT INTO trial_runs(id, case_id, mode, status, stage, round, next_role, waiting, roles_json, evidence_ids_json, focus_ids_json, transcript_table, report_json, revision, created_at, updated_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, caseId, mode, first.waiting ? 'waiting' : 'active', first.stage, first.round, first.role, first.waiting ? 1 : 0, JSON.stringify(roles), JSON.stringify(evidenceIds), JSON.stringify(focusIds), 'trial_turns', JSON.stringify({ config: { level: levelRaw, rounds: roundsRaw } }), 1, now, now)
  const row = readRunRow(db, id)
  deps.appendAudit('trial.start', id, { caseId, mode, level: levelRaw, rounds: roundsRaw, evidenceIds, focusIds, roles: Object.fromEntries(Object.entries(roles).map(([r, cfg]) => [r, { model: cfg.model, partyId: cfg.partyId, threadId: cfg.threadId }])) })
  return { run: publicRun(row), stagePlan: steps.map(s => ({ stage: s.stage, round: s.round, role: s.role, waiting: Boolean(s.waiting), label: s.label })), caseTitle: caseRow.title || '' }
}

async function withActiveRun(deps, id, expectedRevision, inactiveMessage, fn) {
  const { db } = deps
  readRunRow(db, id)
  if (deps.active.has(id)) throw new NamedApiError('run_busy', '该演练已有回合正在执行，不能并发推进', 409)
  const entry = makeActiveEntry()
  deps.active.set(id, entry)
  try {
    const row = readRunRow(db, id)
    assertRunRevision(row, expectedRevision)
    const run = publicRun(row)
    if (['completed', 'cancelled', 'partial'].includes(run.status)) throw new NamedApiError('run_not_active', inactiveMessage(run.status), 409)
    const steps = stepsFor(run.mode, { level: run.level, rounds: run.rounds, evidenceIds: run.evidenceIds })
    const stepIndex = findStepIndex(steps, run.stage, run.round, run.nextRole)
    if (stepIndex < 0) throw new NamedApiError('run_state_invalid', '演练阶段指针无效，请重新开始', 409)
    return await fn({ row, run, steps, stepIndex, step: steps[stepIndex], entry })
  } finally { finishActive(deps, id, entry) }
}

/** POST /api/juscite-cases/trial/advance：下一角色需人工时只置 waiting=true，不发模型；否则执行当前一步 turnOnce。 */
export async function advanceStage(deps, input, headers, signal) {
  const id = typeof input?.id === 'string' ? input.id.trim() : ''
  if (!id) throw invalid('缺少演练 id', 'run_required')
  if (!Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision < 1) throw new NamedApiError('revision_required', 'advance 须携带 expectedRevision', 400)
  return withActiveRun(deps, id, input.expectedRevision, st => `演练已处于 ${st} 状态，不能再推进`, async ({ row, run, steps, stepIndex, step, entry }) => {
    if (step.waiting) {
      if (!run.waiting || run.status !== 'waiting') {
        const updated = saveRunPatch(deps.db, run, { waiting: 1, status: 'waiting' })
        deps.appendAudit('trial.wait', id, { caseId: run.caseId, stage: step.stage, round: step.round, role: step.role })
        return { ...packRunResult(updated), hint: humanHint(step, run) }
      }
      return { ...packRunResult(row), hint: humanHint(step, run) }
    }
    return packRunResult(await executeStepAndCommit(deps, run, step, stepIndex, steps, headers, signal, entry))
  })
}

/** POST /api/juscite-cases/trial/speak：落 kind='human' turn 后只执行下一步 turnOnce（不连发）。 */
export async function submitHumanTurn(deps, input, headers, signal) {
  const id = typeof input?.id === 'string' ? input.id.trim() : ''
  if (!id) throw invalid('缺少演练 id', 'run_required')
  const text = typeof input?.text === 'string' ? input.text.trim() : ''
  if (!text) throw new NamedApiError('text_required', '请填写发言内容', 400)
  if (!Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision < 1) throw new NamedApiError('revision_required', 'speak 须携带 expectedRevision', 400)
  return withActiveRun(deps, id, input.expectedRevision, st => `演练已处于 ${st} 状态`, async ({ run, steps, stepIndex, step, entry }) => {
    if (!step.waiting || !run.waiting) throw new NamedApiError('not_waiting', '当前阶段不需人工发言，请先推进到等待阶段', 409)
    const compact = text.replace(/\s+/g, '')
    if (step.control === 'decision') {
      const isNext = ['下一份', 'next'].includes(compact), isSkip = ['跳过', 'skip'].includes(compact), isEnd = ['结束', '结束演练', '结束辩论', 'end'].includes(compact)
      if (!isNext && !isSkip && !isEnd) throw new NamedApiError('invalid_command', '质证后请回复 下一份 / 跳过 / 结束', 400)
      insertTurn(deps.db, run, { role: HUMAN, kind: 'human', speaker: HUMAN, text, stage: step.stage, round: step.round })
      if (isSkip || isEnd) return packRunResult(completeRun(deps, run, step))
      return advanceAfterHuman(deps, run, step, stepIndex, steps, headers, signal, entry)
    }
    if (step.control === 'focus') {
      let chosen = /^\d+$/.test(compact) ? (run.focusIds[Number(compact) - 1] || '') : ''
      if (!chosen && run.focusIds.includes(text)) chosen = text
      if (!chosen) throw new NamedApiError('focus_invalid', `请选择 1-${run.focusIds.length} 的焦点编号或焦点名称`, 400)
      insertTurn(deps.db, run, { role: HUMAN, kind: 'human', speaker: HUMAN, text: chosen, stage: step.stage, round: step.round })
      return advanceAfterHuman(deps, run, step, stepIndex, steps, headers, signal, entry)
    }
    insertTurn(deps.db, run, { role: step.role, kind: 'human', speaker: step.role, text, stage: step.stage, round: step.round })
    if (step.control === 'argument' && ['结束辩论', '结束', '结束演练', 'end'].includes(compact)) return packRunResult(completeRun(deps, run, step))
    return advanceAfterHuman(deps, run, step, stepIndex, steps, headers, signal, entry)
  })
}

async function interruptActiveEntry(entry, headers) {
  const interrupted = []
  let interruptError = null
  if (!entry.threadId || !entry.turnId) return { interrupted, interruptError }
  const target = `/v1/threads/${encodeURIComponent(entry.threadId)}/turns/${encodeURIComponent(entry.turnId)}`
  try {
    await businessRequest(`${target}/interrupt`, { discard: false, reason: 'user-stop' }, headers, AbortSignal.timeout(15000))
    interrupted.push({ threadId: entry.threadId, turnId: entry.turnId })
  } catch (error) {
    interruptError = error instanceof NamedApiError ? error : new NamedApiError('interrupt_failed', error?.message || String(error), 502)
  }
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    try {
      const status = (await businessRequest(target, undefined, headers, AbortSignal.timeout(5000)))?.status
      if (!status || !['running', 'queued', 'pending'].includes(status)) break
    } catch { /* 网络抖动时继续等到超时 */ }
    await sleep(150, undefined, { signal: AbortSignal.timeout(1000) }).catch(() => {})
  }
  return { interrupted, interruptError }
}

/** POST /api/juscite-cases/trial/cancel：对在途 turn interrupt(discard:false)、等终态、cancelled。 */
export async function cancelRehearsal(deps, input, headers) {
  const { db } = deps
  const id = typeof input?.id === 'string' ? input.id.trim() : ''
  if (!id) throw invalid('缺少演练 id', 'run_required')
  let run = readRunRow(db, id)
  const entry = deps.active.get(id)
  if (!entry) {
    if (['cancelled', 'completed'].includes(run.status)) return { run: publicRun(run), interrupted: [] }
    const updated = saveRunPatch(db, run, { status: 'cancelled', waiting: 0 })
    deps.appendAudit('trial.cancel', id, { caseId: run.case_id, active: false, interrupted: 0 })
    return { run: publicRun(updated), interrupted: [] }
  }
  const waitStart = Date.now()
  while ((!entry.threadId || !entry.turnId) && Date.now() - waitStart < 3000) await sleep(25)
  run = readRunRow(db, id)
  if (run.status !== 'cancelled') run = saveRunPatch(db, run, { status: 'cancelled', waiting: 0 })
  const { interrupted, interruptError } = await interruptActiveEntry(entry, headers)
  entry.controller?.abort()
  await Promise.race([entry.done, sleep(15000)])
  const current = readRunRow(db, id)
  run = current.status !== 'cancelled' ? saveRunPatch(db, current, { status: 'cancelled', waiting: 0 }) : current
  deps.appendAudit('trial.cancel', id, { caseId: run.case_id, active: true, interrupted: interrupted.length, ...(interruptError ? { error: interruptError.message } : {}) })
  return { run: publicRun(run), interrupted, ...(interruptError ? { interruptError: interruptError.message } : {}) }
}

function createTrialRouter(ctx) {
  return (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-cases/trial' + path, methods, requestBody: 'buffered',
    async fetch(request) {
      try {
        if (request.signal.aborted) throw invalid('操作已取消，未保存')
        let input
        if (request.method === 'POST') {
          try { input = await request.json() } catch (error) { if (error instanceof SyntaxError) throw invalid('JSON请求格式错误'); throw error }
          if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('请提供资料对象')
        }
        const headers = { ...(ctx.connection.requestHeaders?.() ?? {}) }
        const params = request.method === 'POST' ? undefined : Object.fromEntries(new URL(request.url).searchParams)
        const value = await handler(request, request.method === 'POST' ? input : params, headers, request.signal)
        return Response.json({ ok: true, ...value }, { headers: NO_STORE_HEADERS })
      } catch (error) {
        const code = error?.code || 'internal_error', status = error?.status || 500, raw = error?.message || String(error)
        return Response.json({
          ok: false, code, reason: code,
          message: status === 400 && code !== 'invalid_request' ? `${code}: ${raw}` : raw,
          ...(error?.extra && typeof error.extra === 'object' && !Array.isArray(error.extra) ? error.extra : {}),
        }, { status })
      }
    },
  }))
}

/** 挂载 /api/juscite-cases/trial* 路由。 */
export function mountTrialRehearsal(ctx, workspace) {
  const db = workspace?.db
  if (!db) throw new Error('mountTrialRehearsal requires cases db')
  const evidenceStore = workspace?.evidenceStore
  if (!evidenceStore) throw new Error('mountTrialRehearsal requires evidenceStore')
  db.exec(`CREATE TABLE IF NOT EXISTS trial_runs(
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
    stage TEXT NOT NULL, round INTEGER NOT NULL DEFAULT 1, next_role TEXT NOT NULL, waiting INTEGER NOT NULL DEFAULT 0,
    roles_json TEXT NOT NULL DEFAULT '{}', evidence_ids_json TEXT NOT NULL DEFAULT '[]', focus_ids_json TEXT NOT NULL DEFAULT '[]',
    transcript_table TEXT NOT NULL DEFAULT 'trial_turns', report_json TEXT NOT NULL DEFAULT '{}', revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS trial_turns(
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL, seq INTEGER NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL,
    speaker TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, stage TEXT NOT NULL, round INTEGER NOT NULL,
    thread_id TEXT NOT NULL DEFAULT '', turn_id TEXT NOT NULL DEFAULT '', usage_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS trial_turns_run ON trial_turns(run_id, seq);
    CREATE INDEX IF NOT EXISTS trial_runs_case ON trial_runs(case_id, updated_at)`)
  const deps = { db, evidenceStore, appendAudit: typeof workspace.appendAudit === 'function' ? workspace.appendAudit : () => {}, active: new Map() }
  ctx.effect(() => () => { for (const entry of deps.active.values()) { try { entry.controller?.abort() } catch { /* noop */ } } })
  const route = createTrialRouter(ctx)
  route('/start', ['POST'], (request, input, headers, signal) => startRehearsal(deps, input, headers, signal))
  route('/advance', ['POST'], (request, input, headers, signal) => advanceStage(deps, input, headers, signal))
  route('/speak', ['POST'], (request, input, headers, signal) => submitHumanTurn(deps, input, headers, signal))
  route('/cancel', ['POST'], (request, input, headers, signal) => cancelRehearsal(deps, input, headers, signal))
  route('/export', ['POST'], (request, input, headers, signal) => exportRehearsalReport(deps, input, headers, signal))
  route('/report', ['GET', 'HEAD'], (request, params) => getTrialReport(deps, params))
  route('/runs', ['GET', 'HEAD'], (request, params) => listTrialRuns(deps, params))
  route('/item', ['GET', 'HEAD'], (request, params) => getTrialItem(deps, params))
  return { deps }
}
