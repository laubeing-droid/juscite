/**
 * 在线立案任务执行与状态持久化（从 court-filing.js 拆出；PolyForm Noncommercial License 1.0.0）。
 */
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { apiError, parseJsonSafe, trimStr } from '../shared.js'

const CASES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEFAULT_CLI = join(CASES_DIR, 'upstream', 'court_filing_kit', 'cli.py')

const accountHashOf = (account) => createHash('sha256').update(String(account ?? '')).digest('hex').slice(0, 16)

function redactText(text, secrets = []) {
  let out = String(text ?? '')
  for (const s of secrets) if (typeof s === 'string' && s.length >= 4) out = out.split(s).join('[REDACTED]')
  return out.replace(/("password"\s*:\s*")[^"]*(")/gi, '$1[REDACTED]$2').replace(/(--password\s+)\S+/gi, '$1[REDACTED]')
}

export function killProcessTree(child) {
  if (!child || child.exitCode !== null) return
  try {
    if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    else child.kill('SIGTERM')
  } catch { /* ignore */ }
}

/** 校验在线立案案件数据：未知金额不填 0，同名联系人按稳定 ID。 */
export function validateFilingPayload(caseData = {}) {
  const unknownFields = [], errors = []
  const filingType = caseData.filing_type === 'execution' ? 'execution' : 'civil'
  const amtKey = filingType === 'execution' ? 'execution_amount' : 'target_amount'
  if (caseData[amtKey] === undefined || caseData[amtKey] === null || caseData[amtKey] === '') unknownFields.push(amtKey)
  const seenNames = new Map()
  for (const group of ['plaintiffs', 'defendants', 'third_parties']) {
    for (const p of Array.isArray(caseData[group]) ? caseData[group] : []) {
      const name = trimStr(p?.name)
      if (!name) continue
      const prev = seenNames.get(name) || []
      prev.push(p)
      seenNames.set(name, prev)
    }
  }
  for (const [name, list] of seenNames.entries()) {
    if (list.length > 1 && list.some((p) => !p?.id)) errors.push(`同名当事人「${name}」必须提供稳定 id（禁止按名称首项匹配）`)
  }
  if (filingType === 'execution' && caseData.execution_basis_party && typeof caseData.execution_basis_party === 'string') {
    errors.push('执行依据当事人必须使用稳定主体 id，禁止字符串 first 匹配')
  }
  return { ok: errors.length === 0, errors, unknownFields, filingType }
}

function loadJobsState(storePath) {
  if (!existsSync(storePath)) return { jobs: [] }
  const parsed = parseJsonSafe(readFileSync(storePath, 'utf8'), null)
  return { jobs: Array.isArray(parsed?.jobs) ? parsed.jobs : [] }
}

function saveJobsState(storeDir, storePath, state) {
  mkdirSync(storeDir, { recursive: true })
  const tmp = `${storePath}.tmp`
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
  renameSync(tmp, storePath)
}

function readJsonlTail(jobsDir, id, limit = 50) {
  const p = join(jobsDir, `${id}.jsonl`)
  if (!existsSync(p)) return []
  return readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean).slice(-limit)
    .map((line) => parseJsonSafe(line, { raw: line }))
}

function applyStdoutEvent(job, activeSessions, ev) {
  if (ev.stage && ev.stage !== 'cli.params' && !job.filledScope.includes(ev.stage)) job.filledScope.push(ev.stage)
  if (ev.stage === 'captcha.required') { job.captchaPending = true; job.captchaRound = Number(ev.round || job.captchaRound + 1) }
  if (ev.stage === 'captcha.round_ok' || ev.stage === 'captcha.answered') job.captchaPending = false
  if (ev.stage === 'upload.failed' || ev.stage === 'upload.slot_missing') job.failedSlot = String(ev.slot ?? '')
  if (ev.stage === 'preview.reached') {
    job.browserActive = true
    job.sessionId = ev.session_id || `sess-${job.id}`
    job.sealCallCount = Number(ev.seal_call_count || 0)
    activeSessions.set(job.id, { sessionId: job.sessionId, openedAt: new Date().toISOString() })
  }
  if (ev.stage === 'cli.done' && ev.result) {
    if (ev.result.failed_slot) job.failedSlot = String(ev.result.failed_slot)
    if (typeof ev.result.seal_call_count === 'number') job.sealCallCount = ev.result.seal_call_count
  }
}

function spawnFilingProcess(ctx, py, job, args, account, usePassword, secrets) {
  const jlPath = join(ctx.jobsDir, `${job.id}.jsonl`)
  return new Promise((resolveDone) => {
    const child = spawn(py, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    ctx.activeProcesses.set(job.id, child)
    const timer = setTimeout(() => { job.status = 'timeout'; job.error = 'filing_timeout'; killProcessTree(child) }, ctx.timeoutMs)
    // 凭据只走 stdin JSON（绝不进入 argv / JSONL / 日志）
    try { child.stdin.write(JSON.stringify({ account: String(account || ''), password: usePassword }) + '\n'); child.stdin.end() } catch { /* ignore */ }
    let buf = ''
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line) continue
        const safeLine = redactText(line, secrets)
        appendFileSync(jlPath, safeLine + '\n', { mode: 0o600 })
        const ev = parseJsonSafe(safeLine, null)
        if (ev) applyStdoutEvent(job, ctx.activeSessions, ev)
      }
    })
    child.stderr.on('data', () => { /* keep secrets out of stderr echoes */ })
    child.on('close', (code) => {
      clearTimeout(timer)
      ctx.activeProcesses.delete(job.id)
      job.exitCode = code
      if (job.status !== 'cancelled' && job.status !== 'timeout') job.status = code === 0 ? (job.browserActive ? 'preview' : 'completed') : 'failed'
      job.updatedAt = new Date().toISOString()
      const st = loadJobsState(ctx.storePath)
      const idx = st.jobs.findIndex((j) => j.id === job.id)
      if (idx >= 0) st.jobs[idx] = job
      else st.jobs.push(job)
      saveJobsState(ctx.storeDir, ctx.storePath, st)
      resolveDone()
    })
  })
}

async function createFilingJob(ctx, opts = {}) {
  const { caseId = '', caseData = {}, materials = {}, account = '', password = '', secretRef = '', fixturePath = null, retryFailedOnly = false, completedSlots = [], captchaAnswers = null, simulate = null } = opts
  const check = validateFilingPayload(caseData)
  if (!check.ok) throw apiError('filing_validation_failed', check.errors.join('；'), 400)
  const py = (ctx.pythonPath || process.env.JUSCITE_OFFICE_PYTHON || '')
  if (!py || !existsSync(py)) throw apiError('office_python_unavailable', 'office_python_unavailable: 未配置随包 Office Python，拒绝暗退宿主全权执行', 503)
  let usePassword = String(password ?? '')
  if (!usePassword && secretRef && ctx.keychain && typeof ctx.keychain.get === 'function') usePassword = String((await ctx.keychain.get(secretRef)) ?? '')
  const jobId = 'cfj_' + randomUUID().slice(0, 12), accHash = accountHashOf(account || 'anonymous')
  const cookieDir = join(ctx.cookiesRoot, accHash), outDir = join(ctx.jobsDir, `${jobId}_out`)
  mkdirSync(cookieDir, { recursive: true })
  mkdirSync(outDir, { recursive: true })
  // 绝不在任务记录保存明文账号密码
  const nowIso = new Date().toISOString()
  const job = {
    id: jobId, caseId: String(caseId || ''), filingType: check.filingType, status: 'running',
    accountHash: accHash, cookieDir, outputDir: outDir, unknownFields: check.unknownFields,
    filledScope: [], failedSlot: null, sealCallCount: 0, addressConfirmed: false, sealConfirmed: false,
    browserActive: false, sessionId: null, submitted: false, receipt: null, captchaRound: 0,
    captchaPending: false, exitCode: null, error: null, createdAt: nowIso, updatedAt: nowIso,
  }
  const state = loadJobsState(ctx.storePath)
  state.jobs.push(job)
  saveJobsState(ctx.storeDir, ctx.storePath, state)

  const args = ['-X', 'utf8', '-I', ctx.cliPath, '--credentials-stdin', '--output-dir', outDir, '--cookie-dir', cookieDir, '--task-id', jobId, '--filing-type', check.filingType]
  if (retryFailedOnly) args.push('--retry-failed-only')
  let activeFixture = fixturePath
  if (!activeFixture && simulate !== null) {
    activeFixture = join(outDir, 'fixture.json')
    writeFileSync(activeFixture, JSON.stringify({ task_id: jobId, case_data: caseData, materials, simulate, completed_slots: completedSlots, captcha_answers: captchaAnswers || [] }, null, 2), { mode: 0o600 })
  }
  if (activeFixture) args.push('--fixture', activeFixture)
  await spawnFilingProcess(ctx, py, job, args, account, usePassword, [account, usePassword].filter((s) => s && s.length >= 4))
  return { ok: true, job, jsonlTail: readJsonlTail(ctx.jobsDir, jobId, 30) }
}

function mutateJob(ctx, id, updater) {
  const jobId = String(id ?? '')
  const state = loadJobsState(ctx.storePath)
  const job = state.jobs.find((j) => j.id === jobId)
  if (!job) throw apiError('job_not_found', '立案任务不存在', 404)
  const custom = updater(job, jobId)
  job.updatedAt = new Date().toISOString()
  saveJobsState(ctx.storeDir, ctx.storePath, state)
  return custom ?? { ok: true, job }
}

function getFilingJob(ctx, id) {
  const state = loadJobsState(ctx.storePath)
  if (!id) return state.jobs.slice(-50).reverse()
  const job = state.jobs.find((j) => j.id === String(id))
  return job ? { ...job, jsonlTail: readJsonlTail(ctx.jobsDir, job.id, 50) } : null
}

function submitFilingCaptcha(ctx, id, { round, answer } = {}) {
  return mutateJob(ctx, id, (job, jobId) => {
    if (Number(round) !== Number(job.captchaRound)) {
      throw apiError('captcha_round_stale', `验证码轮次不匹配（期望 ${job.captchaRound}，收到 ${round}），旧答案拒收`, 409)
    }
    const ans = trimStr(answer)
    if (!ans) throw apiError('captcha_empty', '验证码答案不能为空', 400)
    writeFileSync(join(job.outputDir, 'captcha_answer.json'), JSON.stringify({ task_id: jobId, round: Number(round), answer: ans }), { mode: 0o600 })
    job.captchaPending = false
    return { ok: true, taskId: jobId, round: Number(round), accepted: true }
  })
}

function confirmFilingManual(ctx, id, { addressConfirmed, sealConfirmed, receiptNo, submittedAt } = {}) {
  return mutateJob(ctx, id, (job) => {
    if (addressConfirmed === true) job.addressConfirmed = true
    if (sealConfirmed === true) { job.sealConfirmed = true; job.sealCallCount += 1 }
    if (receiptNo && String(receiptNo).trim()) {
      job.submitted = true
      job.status = 'submitted_manual'
      job.receipt = { receiptNo: String(receiptNo).trim(), submittedAt: submittedAt || new Date().toISOString(), recordedBy: 'manual' }
    }
  })
}

export function createCourtFilingService({
  dataDir, pythonPath = null, cliPath = DEFAULT_CLI, timeoutMs = 120000, keychain = null,
} = {}) {
  const storeDir = join(resolve(dataDir), 'court-filing'), jobsDir = join(storeDir, 'jobs'), cookiesRoot = join(storeDir, 'cookies'), storePath = join(storeDir, 'jobs.json')
  mkdirSync(jobsDir, { recursive: true })
  mkdirSync(cookiesRoot, { recursive: true })
  const ctx = { storeDir, jobsDir, cookiesRoot, storePath, pythonPath, cliPath, timeoutMs, keychain, activeProcesses: new Map(), activeSessions: new Map() }
  return {
    createJob: (opts) => createFilingJob(ctx, opts),
    getJob: (id) => getFilingJob(ctx, id),
    cancelJob: (id) => { const c = ctx.activeProcesses.get(String(id ?? '')); if (c) killProcessTree(c); return mutateJob(ctx, id, (job) => { job.status = 'cancelled' }) },
    submitCaptcha: (id, opts) => submitFilingCaptcha(ctx, id, opts),
    confirmManual: (id, opts) => confirmFilingManual(ctx, id, opts),
    releaseBrowser: (id) => { ctx.activeSessions.delete(String(id ?? '')); return mutateJob(ctx, id, (job) => { job.browserActive = false; job.sessionId = null }) },
    validateFilingPayload,
    storePath,
  }
}
