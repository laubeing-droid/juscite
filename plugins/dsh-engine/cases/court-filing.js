/**
 * 人民法院在线服务（一张网）在线立案任务层（P 侧封装 court_filing_cli）。
 *
 * 来源仓库：case-board（standalone/court_filing_cli/，PolyForm Noncommercial License 1.0.0；见 upstream/court_filing_cli/LICENSE.txt，禁止改标为 MIT）
 *
 * 固定适配（P11-W55 / A0422）：
 *   - 凭据仅经 stdin JSON 注入子进程（绝不入 argv / JSONL / 任务快照 / 诊断文件）
 *   - Cookie 存受控目录 dataDir/court-filing/cookies/<accountHash>/
 *   - 未知金额保持 null/空（绝不填 0）；同名联系人必须带稳定 id；执行依据当事人不取 string first
 *   - 取消/超时杀进程树并保留已填范围
 *   - 到达 preview 保持浏览器上下文（返回 sessionId 供人工接续/显式释放）；地址与签章必须人工确认，签章调用计数默认 0
 *   - 未提交状态 submitted=false, receipt=null；最终提交永远在官方界面由人完成，本产品仅在取得回执后人工登记
 */
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import { defineTool as defaultDefineTool } from '@deepseek-ai/dsh-tools'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_CLI = join(HERE, 'upstream', 'court_filing_cli', 'cli.py')

function accountHashOf(account) {
  return createHash('sha256').update(String(account ?? '')).digest('hex').slice(0, 16)
}

function redactText(text, secrets = []) {
  let out = String(text ?? '')
  for (const s of secrets) {
    if (typeof s === 'string' && s.length >= 4) out = out.split(s).join('[REDACTED]')
  }
  return out
    .replace(/("password"\s*:\s*")[^"]*(")/gi, '$1[REDACTED]$2')
    .replace(/(--password\s+)\S+/gi, '$1[REDACTED]')
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null) return
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    } else {
      child.kill('SIGTERM')
    }
  } catch { /* ignore */ }
}

/** 校验在线立案案件数据：未知金额不填 0，同名联系人按稳定 ID。 */
export function validateFilingPayload(caseData = {}) {
  const unknownFields = []
  const errors = []
  const filingType = caseData.filing_type === 'execution' ? 'execution' : 'civil'
  if (filingType === 'civil' && (caseData.target_amount === undefined || caseData.target_amount === null || caseData.target_amount === '')) {
    unknownFields.push('target_amount')
  }
  if (filingType === 'execution' && (caseData.execution_amount === undefined || caseData.execution_amount === null || caseData.execution_amount === '')) {
    unknownFields.push('execution_amount')
  }
  const seenNames = new Map()
  for (const group of ['plaintiffs', 'defendants', 'third_parties']) {
    for (const p of Array.isArray(caseData[group]) ? caseData[group] : []) {
      const name = String(p?.name ?? '').trim()
      if (!name) continue
      const prev = seenNames.get(name) || []
      prev.push(p)
      seenNames.set(name, prev)
    }
  }
  for (const [name, list] of seenNames.entries()) {
    if (list.length > 1 && list.some((p) => !p?.id)) {
      errors.push(`同名当事人「${name}」必须提供稳定 id（禁止按名称首项匹配）`)
    }
  }
  if (filingType === 'execution' && caseData.execution_basis_party && typeof caseData.execution_basis_party === 'string') {
    errors.push('执行依据当事人必须使用稳定主体 id，禁止字符串 first 匹配')
  }
  return { ok: errors.length === 0, errors, unknownFields, filingType }
}

export function createCourtFilingService({
  dataDir,
  pythonPath = null,
  cliPath = DEFAULT_CLI,
  timeoutMs = 120000,
  keychain = null,
} = {}) {
  const storeDir = join(resolve(dataDir), 'court-filing')
  const jobsDir = join(storeDir, 'jobs')
  const cookiesRoot = join(storeDir, 'cookies')
  const storePath = join(storeDir, 'jobs.json')
  mkdirSync(jobsDir, { recursive: true })
  mkdirSync(cookiesRoot, { recursive: true })

  const activeProcesses = new Map()
  const activeSessions = new Map()

  function loadState() {
    if (!existsSync(storePath)) return { jobs: [] }
    try {
      const p = JSON.parse(readFileSync(storePath, 'utf8'))
      return { jobs: Array.isArray(p?.jobs) ? p.jobs : [] }
    } catch {
      return { jobs: [] }
    }
  }

  function saveState(state) {
    mkdirSync(storeDir, { recursive: true })
    const tmp = storePath + '.tmp'
    writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
    renameSync(tmp, storePath)
  }

  function jsonlPathOf(id) {
    return join(jobsDir, `${id}.jsonl`)
  }

  function readJsonlTail(id, limit = 50) {
    const p = jsonlPathOf(id)
    if (!existsSync(p)) return []
    const lines = readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean)
    return lines.slice(-limit).map((l) => {
      try { return JSON.parse(l) } catch { return { raw: l } }
    })
  }

  function resolvePython() {
    const py = pythonPath || process.env.JUSCITE_OFFICE_PYTHON || ''
    if (!py || !existsSync(py)) {
      return null
    }
    return py
  }

  async function createJob({
    caseId = '',
    caseData = {},
    materials = {},
    account = '',
    password = '',
    secretRef = '',
    fixturePath = null,
    retryFailedOnly = false,
    completedSlots = [],
    captchaAnswers = null,
    simulate = null,
  } = {}) {
    const check = validateFilingPayload(caseData)
    if (!check.ok) {
      throw Object.assign(new Error(check.errors.join('；')), { code: 'filing_validation_failed', status: 400 })
    }
    const py = resolvePython()
    if (!py) {
      throw Object.assign(new Error('office_python_unavailable: 未配置随包 Office Python，拒绝暗退宿主全权执行'), { code: 'office_python_unavailable', status: 503 })
    }
    let usePassword = String(password ?? '')
    if (!usePassword && secretRef && keychain && typeof keychain.get === 'function') {
      usePassword = String((await keychain.get(secretRef)) ?? '')
    }
    const jobId = 'cfj_' + randomUUID().slice(0, 12)
    const accHash = accountHashOf(account || 'anonymous')
    const cookieDir = join(cookiesRoot, accHash)
    mkdirSync(cookieDir, { recursive: true })
    const outDir = join(jobsDir, `${jobId}_out`)
    mkdirSync(outDir, { recursive: true })

    // 绝不在任务记录保存明文账号密码
    const job = {
      id: jobId,
      caseId: String(caseId || ''),
      filingType: check.filingType,
      status: 'running',
      accountHash: accHash,
      cookieDir,
      outputDir: outDir,
      unknownFields: check.unknownFields,
      filledScope: [],
      failedSlot: null,
      sealCallCount: 0,
      addressConfirmed: false,
      sealConfirmed: false,
      browserActive: false,
      sessionId: null,
      submitted: false,
      receipt: null,
      captchaRound: 0,
      captchaPending: false,
      exitCode: null,
      error: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }

    const state = loadState()
    state.jobs.push(job)
    saveState(state)

    const args = ['-X', 'utf8', '-I', cliPath, '--credentials-stdin', '--output-dir', outDir, '--cookie-dir', cookieDir, '--task-id', jobId, '--filing-type', check.filingType]
    if (retryFailedOnly) args.push('--retry-failed-only')

    let activeFixture = fixturePath
    if (!activeFixture && simulate !== null) {
      activeFixture = join(outDir, 'fixture.json')
      writeFileSync(activeFixture, JSON.stringify({
        task_id: jobId,
        case_data: caseData,
        materials,
        simulate,
        completed_slots: completedSlots,
        captcha_answers: captchaAnswers || [],
      }, null, 2), { mode: 0o600 })
    }
    if (activeFixture) args.push('--fixture', activeFixture)

    const secrets = [account, usePassword].filter((s) => s && s.length >= 4)
    const jlPath = jsonlPathOf(jobId)

    await new Promise((resolveDone) => {
      const child = spawn(py, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      activeProcesses.set(jobId, child)
      const timer = setTimeout(() => {
        job.status = 'timeout'
        job.error = 'filing_timeout'
        killProcessTree(child)
      }, timeoutMs)

      // 凭据只走 stdin JSON（绝不进入 argv / JSONL / 日志）
      try {
        child.stdin.write(JSON.stringify({ account: String(account || ''), password: usePassword }) + '\n')
        child.stdin.end()
      } catch { /* ignore */ }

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
          try {
            const ev = JSON.parse(safeLine)
            if (ev.stage && ev.stage !== 'cli.params') {
              if (!job.filledScope.includes(ev.stage)) job.filledScope.push(ev.stage)
            }
            if (ev.stage === 'captcha.required') {
              job.captchaPending = true
              job.captchaRound = Number(ev.round || job.captchaRound + 1)
            }
            if (ev.stage === 'captcha.round_ok' || ev.stage === 'captcha.answered') {
              job.captchaPending = false
            }
            if (ev.stage === 'upload.failed' || ev.stage === 'upload.slot_missing') {
              job.failedSlot = String(ev.slot ?? '')
            }
            if (ev.stage === 'preview.reached') {
              job.browserActive = true
              job.sessionId = ev.session_id || `sess-${jobId}`
              job.sealCallCount = Number(ev.seal_call_count || 0)
              activeSessions.set(jobId, { sessionId: job.sessionId, openedAt: new Date().toISOString() })
            }
            if (ev.stage === 'cli.done' && ev.result) {
              if (ev.result.failed_slot) job.failedSlot = String(ev.result.failed_slot)
              if (typeof ev.result.seal_call_count === 'number') job.sealCallCount = ev.result.seal_call_count
            }
          } catch { /* ignore non-JSON */ }
        }
      })

      child.stderr.on('data', () => { /* keep secrets out of stderr echoes */ })

      child.on('close', (code) => {
        clearTimeout(timer)
        activeProcesses.delete(jobId)
        job.exitCode = code
        if (job.status !== 'cancelled' && job.status !== 'timeout') {
          job.status = code === 0 ? (job.browserActive ? 'preview' : 'completed') : 'failed'
        }
        job.updatedAt = new Date().toISOString()
        const st = loadState()
        const idx = st.jobs.findIndex((j) => j.id === jobId)
        if (idx >= 0) st.jobs[idx] = job
        else st.jobs.push(job)
        saveState(st)
        resolveDone()
      })
    })

    return { ok: true, job, jsonlTail: readJsonlTail(jobId, 30) }
  }

  function getJob(id) {
    const state = loadState()
    if (!id) return state.jobs.slice(-50).reverse()
    const job = state.jobs.find((j) => j.id === String(id))
    if (!job) return null
    return { ...job, jsonlTail: readJsonlTail(job.id, 50) }
  }

  function cancelJob(id) {
    const jobId = String(id ?? '')
    const child = activeProcesses.get(jobId)
    if (child) killProcessTree(child)
    const state = loadState()
    const job = state.jobs.find((j) => j.id === jobId)
    if (!job) throw Object.assign(new Error('立案任务不存在'), { code: 'job_not_found', status: 404 })
    job.status = 'cancelled'
    job.updatedAt = new Date().toISOString()
    saveState(state)
    return { ok: true, job }
  }

  function submitCaptcha(id, { round, answer } = {}) {
    const jobId = String(id ?? '')
    const state = loadState()
    const job = state.jobs.find((j) => j.id === jobId)
    if (!job) throw Object.assign(new Error('立案任务不存在'), { code: 'job_not_found', status: 404 })
    if (Number(round) !== Number(job.captchaRound)) {
      throw Object.assign(new Error(`验证码轮次不匹配（期望 ${job.captchaRound}，收到 ${round}），旧答案拒收`), { code: 'captcha_round_stale', status: 409 })
    }
    const ans = String(answer ?? '').trim()
    if (!ans) throw Object.assign(new Error('验证码答案不能为空'), { code: 'captcha_empty', status: 400 })
    writeFileSync(join(job.outputDir, 'captcha_answer.json'), JSON.stringify({
      task_id: jobId,
      round: Number(round),
      answer: ans,
    }), { mode: 0o600 })
    job.captchaPending = false
    job.updatedAt = new Date().toISOString()
    saveState(state)
    return { ok: true, taskId: jobId, round: Number(round), accepted: true }
  }

  function confirmManual(id, { addressConfirmed, sealConfirmed, receiptNo, submittedAt } = {}) {
    const jobId = String(id ?? '')
    const state = loadState()
    const job = state.jobs.find((j) => j.id === jobId)
    if (!job) throw Object.assign(new Error('立案任务不存在'), { code: 'job_not_found', status: 404 })
    if (addressConfirmed === true) job.addressConfirmed = true
    if (sealConfirmed === true) {
      job.sealConfirmed = true
      job.sealCallCount += 1
    }
    if (receiptNo && String(receiptNo).trim()) {
      job.submitted = true
      job.status = 'submitted_manual'
      job.receipt = {
        receiptNo: String(receiptNo).trim(),
        submittedAt: submittedAt || new Date().toISOString(),
        recordedBy: 'manual',
      }
    }
    job.updatedAt = new Date().toISOString()
    saveState(state)
    return { ok: true, job }
  }

  function releaseBrowser(id) {
    const jobId = String(id ?? '')
    activeSessions.delete(jobId)
    const state = loadState()
    const job = state.jobs.find((j) => j.id === jobId)
    if (!job) throw Object.assign(new Error('立案任务不存在'), { code: 'job_not_found', status: 404 })
    job.browserActive = false
    job.sessionId = null
    job.updatedAt = new Date().toISOString()
    saveState(state)
    return { ok: true, job }
  }

  return {
    createJob,
    getJob,
    cancelJob,
    submitCaptcha,
    confirmManual,
    releaseBrowser,
    validateFilingPayload,
    storePath,
  }
}

export function mountCourtFiling(ctx, { dataDir, db = null, pythonPath, cliPath, timeoutMs, keychain, requirementsPath = null, assertOutbound = null, envCheckRunner = null, installerRunner = null, defineTool = defaultDefineTool } = {}) {
  const service = createCourtFilingService({ dataDir, pythonPath, cliPath, timeoutMs, keychain })
  const defaultReqPath = join(HERE, '..', '..', '..', 'packaging', 'assets-src', 'office-runtime', 'requirements-court-filing.txt')
  const effectiveReqPath = requirementsPath || (existsSync(defaultReqPath) ? defaultReqPath : null)
  const envService = createCourtFilingEnvService({ dataDir, db, pythonPath, requirementsPath: effectiveReqPath, assertOutbound, envCheckRunner, installerRunner })
  const route = (path, methods, fn) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-cases' + path,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      const headers = { 'cache-control': 'no-store' }
      const reply = (val, status = 200) => request.method === 'HEAD'
        ? new Response(null, { status, headers })
        : Response.json(val, { status, headers })
      try {
        const url = new URL(request.url)
        const input = request.method === 'POST' ? await request.json() : Object.fromEntries(url.searchParams)
        return reply(await fn(input, request), 200)
      } catch (err) {
        return reply({ ok: false, code: err?.code || 'court_filing_error', error: err?.message || 'error' }, err?.status || 400)
      }
    },
  }))

  route('/court-filing/jobs', ['GET', 'HEAD', 'POST'], async (input, req) => {
    if (req.method === 'POST') return await service.createJob(input)
    if (input?.id) {
      const job = service.getJob(input.id)
      if (!job) throw Object.assign(new Error('立案任务不存在'), { code: 'job_not_found', status: 404 })
      return { ok: true, job }
    }
    return { ok: true, jobs: service.getJob() }
  })
  route('/court-filing/jobs/cancel', ['POST'], async (input) => service.cancelJob(input?.id))
  route('/court-filing/jobs/captcha', ['POST'], async (input) => service.submitCaptcha(input?.id, input))
  route('/court-filing/jobs/release-browser', ['POST'], async (input) => service.releaseBrowser(input?.id))
  route('/court-filing/jobs/confirm-manual', ['POST'], async (input) => service.confirmManual(input?.id, input))
  // P13-W53（A0416）：立案环境体检、一键修复、取消续跑与进度查询（filingExecution 恒为 NOT_RUN）
  route('/court-filing/report', ['GET', 'HEAD'], async (input) => envService.runCheck({ force: input?.force === '1' || input?.force === 'true' }))
  route('/court-filing/install', ['POST'], async (input) => envService.startInstall(input || {}))
  route('/court-filing/cancel', ['POST'], async (input) => envService.cancelInstall(input?.jobId ?? input?.id))
  route('/court-filing/env-jobs', ['GET', 'HEAD'], async () => envService.listJobs())

  ctx.tools.register(defineTool({
    name: 'court_filing_status',
    description: '只读查询人民法院在线服务（一张网）立案任务状态、JSONL 进度尾部与人工确认门禁状态（不发起提交）。',
    parameters: {
      id: { type: 'string', description: '可选立案任务 ID' },
    },
    execute: async (args) => {
      if (args?.id) return { job: service.getJob(args.id) }
      return { jobs: service.getJob() }
    },
    presentCall: () => ({ card: 'generic', title: '查询在线立案状态', kind: 'read' }),
  }))

  return Object.assign(service, { env: envService })
}

/* ── P13-W53（A0416）：立案环境一键检测与修复（仅环境面，不含自动网上立案执行） ──
 * 来源：case-board `src-tauri/src/court_filing_env.rs:1-13` & `standalone/court_filing_cli/env_check.py`
 * 许可：PolyForm-Noncommercial-1.0.0（原 LICENSE.txt 保留，禁止改标 MIT）
 */
export const COMPONENTS = Object.freeze([
  { key: 'python', label: '随包 Python' },
  { key: 'venv', label: '独立运行环境（venv）' },
  { key: 'playwright', label: 'playwright 依赖' },
  { key: 'chromium', label: 'Chromium 内核' },
  { key: 'core_import', label: 'CLI 核心模块 import' },
  { key: 'blank_page', label: '本地空白页启动（10s）' },
  { key: 'captcha_manual', label: '人工验证码路径' },
])

export const ENV_DISCLAIMER = '环境就绪仅代表本机运行面可用；法院登录与填单执行未启用（自动网上立案不在产品范围）'
const DEFAULT_PROXY_URL = 'http://127.0.0.1:10808'

export function ensureCourtFilingJobsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS court_filing_jobs (
      id TEXT PRIMARY KEY,
      component TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      error TEXT NOT NULL DEFAULT '',
      lines TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `)
}

export function createCourtFilingEnvService({
  dataDir,
  db = null,
  pythonPath = null,
  venvDir = null,
  upstreamDir = join(HERE, 'upstream'),
  requirementsPath = null,
  assertOutbound = null,
  envCheckRunner = null,
  installerRunner = null,
  defaultProxy = DEFAULT_PROXY_URL,
  cacheTtlMs = 60_000,
  now = () => Date.now(),
} = {}) {
  const effectiveDataDir = dataDir ? resolve(dataDir) : process.cwd()
  const effectiveVenv = venvDir ? resolve(venvDir) : join(effectiveDataDir, 'court-filing', 'venv')
  const bundledPython = pythonPath || join(effectiveDataDir, 'runtime', 'python', 'python.exe')
  const venvPython = process.platform === 'win32'
    ? join(effectiveVenv, 'Scripts', 'python.exe')
    : join(effectiveVenv, 'bin', 'python')
  const activeProcs = new Map()
  let lastReport = null
  let lastCheckedAt = 0
  let running = false

  if (db) {
    ensureCourtFilingJobsSchema(db)
    // 挂载时将残留 running 行置为 interrupted（无假成功）
    db.prepare("UPDATE court_filing_jobs SET status = 'interrupted', error = '应用重启，前次安装中断；可复跑续补缺件', updated_at = ? WHERE status = 'running'")
      .run(now())
  }

  const upsertJob = (id, component, status, error = '', lines = '') => {
    if (!db) return { id, component, status, error, lines, created_at: now(), updated_at: now() }
    const ts = now()
    db.prepare(`INSERT INTO court_filing_jobs (id, component, status, error, lines, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, error = excluded.error, lines = excluded.lines, updated_at = excluded.updated_at`)
      .run(id, component, status, String(error || ''), String(lines || ''), ts, ts)
    return db.prepare('SELECT * FROM court_filing_jobs WHERE id = ?').get(id)
  }

  const appendJobLine = (id, line) => {
    if (!db) return
    const row = db.prepare('SELECT lines FROM court_filing_jobs WHERE id = ?').get(id)
    const next = row?.lines ? `${row.lines}\n${line}` : line
    db.prepare('UPDATE court_filing_jobs SET lines = ?, updated_at = ? WHERE id = ?').run(next, now(), id)
  }

  const listJobs = () => {
    const rows = db ? db.prepare('SELECT * FROM court_filing_jobs ORDER BY created_at DESC, id ASC').all() : []
    return {
      ok: true,
      jobs: rows.map((r) => ({ ...r, lineItems: r.lines ? String(r.lines).split(/\r?\n/).filter(Boolean) : [] })),
      filingExecution: 'NOT_RUN',
      disclaimer: ENV_DISCLAIMER,
    }
  }

  const resolveBundledPython = () => {
    if (bundledPython && existsSync(bundledPython)) return bundledPython
    if (process.env.JUSCITE_OFFICE_PYTHON && existsSync(process.env.JUSCITE_OFFICE_PYTHON)) return process.env.JUSCITE_OFFICE_PYTHON
    return null
  }

  const isDirWritable = (dir) => {
    try {
      const target = existsSync(dir) ? dir : dirname(dir)
      if (!existsSync(target)) mkdirSync(target, { recursive: true })
      const probe = join(target, `.w53-write-test-${now()}.tmp`)
      writeFileSync(probe, 'ok', 'utf8')
      try { unlinkSync(probe) } catch {}
      return true
    } catch {
      return false
    }
  }

  const runCheck = async ({ force = false } = {}) => {
    if (!force && lastReport && now() - lastCheckedAt < cacheTtlMs) {
      return { ...lastReport, cached: true }
    }
    const results = []
    if (typeof envCheckRunner === 'function') {
      const custom = await envCheckRunner({ components: COMPONENTS, venvDir: effectiveVenv, upstreamDir })
      for (const def of COMPONENTS) {
        const hit = (custom || []).find((c) => c.key === def.key) || { status: 'missing', detail: '未检测' }
        results.push({ key: def.key, label: def.label, status: hit.status, detail: String(hit.detail || '') })
      }
    } else {
      const py = resolveBundledPython()
      if (!py) {
        results.push({ key: 'python', label: '随包 Python', status: 'missing', detail: '未找到随包 Python（不回退系统 PATH）' })
      } else {
        const r = spawnSync(py, ['-c', 'import sys;print(sys.version)'], { windowsHide: true, encoding: 'utf8', timeout: 5000 })
        results.push({ key: 'python', label: '随包 Python', status: r.status === 0 ? 'ok' : 'failed', detail: (r.stdout || r.stderr || r.error?.message || '执行失败').trim().slice(0, 120) })
      }

      if (!isDirWritable(effectiveVenv)) {
        results.push({ key: 'venv', label: '独立运行环境（venv）', status: 'failed', detail: `目录不可写: ${effectiveVenv}` })
      } else if (!existsSync(venvPython)) {
        results.push({ key: 'venv', label: '独立运行环境（venv）', status: 'missing', detail: `尚未建立: ${effectiveVenv}` })
      } else {
        results.push({ key: 'venv', label: '独立运行环境（venv）', status: 'ok', detail: effectiveVenv })
      }

      if (existsSync(venvPython)) {
        const pw = spawnSync(venvPython, ['-c', 'import playwright;print(playwright.__file__)'], { windowsHide: true, encoding: 'utf8', timeout: 8000 })
        results.push({ key: 'playwright', label: 'playwright 依赖', status: pw.status === 0 ? 'ok' : 'missing', detail: (pw.stdout || pw.stderr || '未安装 playwright').trim().slice(0, 120) })
        const core = spawnSync(venvPython, ['-c', "import importlib;importlib.import_module('court_filing_cli.env_check')"], { cwd: upstreamDir, windowsHide: true, encoding: 'utf8', timeout: 8000 })
        results.push({ key: 'core_import', label: 'CLI 核心模块 import', status: core.status === 0 ? 'ok' : 'failed', detail: (core.status === 0 ? 'court_filing_cli.env_check 可 import' : (core.stderr || 'import 失败')).trim().slice(0, 120) })
        const chr = spawnSync(venvPython, ['-c', 'import os;from playwright.sync_api import sync_playwright;p=sync_playwright().start();exe=p.chromium.executable_path;p.stop();assert exe and os.path.exists(exe);print(exe)'], { windowsHide: true, encoding: 'utf8', timeout: 10000 })
        results.push({ key: 'chromium', label: 'Chromium 内核', status: chr.status === 0 ? 'ok' : 'missing', detail: (chr.stdout || chr.stderr || '未安装 Chromium').trim().slice(0, 120) })
        const bp = spawnSync(venvPython, ['-c', 'from playwright.sync_api import sync_playwright;p=sync_playwright().start();b=p.chromium.launch(headless=True);page=b.new_page();page.goto("about:blank");b.close();p.stop();print("ok")'], { windowsHide: true, encoding: 'utf8', timeout: 10000 })
        results.push({ key: 'blank_page', label: '本地空白页启动（10s）', status: bp.status === 0 ? 'ok' : 'failed', detail: bp.error?.code === 'ETIMEDOUT' ? 'blank_page 10 秒超时' : (bp.stdout || bp.stderr || '启动失败').trim().slice(0, 120) })
        const cm = spawnSync(venvPython, ['-c', "import importlib;importlib.import_module('court_filing_cli.captcha_manual')"], { cwd: upstreamDir, windowsHide: true, encoding: 'utf8', timeout: 8000 })
        results.push({ key: 'captcha_manual', label: '人工验证码路径', status: cm.status === 0 ? 'ok' : 'missing', detail: (cm.status === 0 ? 'captcha_manual 可 import' : (cm.stderr || '缺失')).trim().slice(0, 120) })
      } else {
        for (const [k, l] of [['playwright', 'playwright 依赖'], ['chromium', 'Chromium 内核'], ['core_import', 'CLI 核心模块 import'], ['blank_page', '本地空白页启动（10s）'], ['captcha_manual', '人工验证码路径']]) {
          results.push({ key: k, label: l, status: 'missing', detail: '依赖 venv，请先创建独立运行环境' })
        }
      }
    }

    for (const c of results) {
      upsertJob(`check_${c.key}`, c.key, c.status, c.status === 'ok' ? '' : c.detail, c.detail)
    }
    const allOk = results.every((c) => c.status === 'ok')
    lastReport = {
      ok: true,
      components: results,
      verdict: allOk ? 'ready' : 'repairable',
      filingExecution: 'NOT_RUN',
      disclaimer: ENV_DISCLAIMER,
      checkedAt: new Date(now()).toISOString(),
    }
    lastCheckedAt = now()
    return { ...lastReport, cached: false }
  }

  const startInstall = async ({ components = [], proxyUrl = undefined } = {}) => {
    if (running) {
      throw Object.assign(new Error('已有安装任务正在运行'), { code: 'installation_busy', status: 409 })
    }
    const effectiveProxy = proxyUrl !== undefined ? String(proxyUrl).trim() : String(defaultProxy || '').trim()
    if (!effectiveProxy) {
      throw Object.assign(new Error('未配置本机代理（HTTP_PROXY/HTTPS_PROXY），请先填写如 http://127.0.0.1:10808 后重试'), { code: 'proxy_unconfigured', status: 400 })
    }
    const requested = Array.isArray(components) && components.length ? components : ['venv', 'playwright', 'chromium']
    const validKeys = new Set(COMPONENTS.map((c) => c.key))
    const targets = requested.filter((k) => validKeys.has(k))
    if (!targets.length) {
      throw Object.assign(new Error('未指定需要修复的合法组件'), { code: 'install_components_empty', status: 400 })
    }

    if (targets.includes('playwright') && typeof assertOutbound === 'function') {
      assertOutbound('pypi.tuna.tsinghua.edu.cn')
    }
    if (targets.includes('chromium') && typeof assertOutbound === 'function') {
      assertOutbound('playwright.azureedge.net')
    }

    running = true
    const createdJobs = []
    try {
      for (const comp of targets) {
        const jobId = `inst_${comp}_${randomUUID().slice(0, 8)}`
        // 若 venv / chromium 当前检测已 ok，不重复重建或下载
        const cachedComp = lastReport?.components?.find((c) => c.key === comp)
        if (cachedComp?.status === 'ok') {
          upsertJob(jobId, comp, 'ok', '', `${comp} 已就绪，跳过重建/重复下载`)
          createdJobs.push({ id: jobId, component: comp, status: 'ok', skipped: true })
          continue
        }
        upsertJob(jobId, comp, 'running', '', `开始修复 ${comp}（代理：${effectiveProxy}）`)
        if (typeof installerRunner === 'function') {
          const outcome = await installerRunner({
            jobId,
            component: comp,
            proxyUrl: effectiveProxy,
            requirementsPath,
            venvDir: effectiveVenv,
            onLine: (line) => appendJobLine(jobId, line),
            registerProc: (proc) => activeProcs.set(jobId, proc),
          })
          activeProcs.delete(jobId)
          const st = outcome?.cancelled ? 'cancelled' : (outcome?.ok ? 'ok' : 'failed')
          const cur = db?.prepare('SELECT lines FROM court_filing_jobs WHERE id = ?').get(jobId)
          upsertJob(jobId, comp, st, outcome?.error || '', cur?.lines || '')
          createdJobs.push({ id: jobId, component: comp, status: st })
          if (outcome?.cancelled || !outcome?.ok) break
          continue
        }
        // 真实安装路径（仅缺件时触发；离线探针通过 installerRunner 注入假源）
        const py = resolveBundledPython()
        if (!py) {
          upsertJob(jobId, comp, 'failed', '未找到随包 Python', '')
          createdJobs.push({ id: jobId, component: comp, status: 'failed' })
          break
        }
        const env = { ...process.env, HTTP_PROXY: effectiveProxy, HTTPS_PROXY: effectiveProxy, PIP_RETRIES: '3', PYTHONIOENCODING: 'utf-8' }
        let cmd = py
        let args = ['-m', 'venv', effectiveVenv]
        if (comp === 'playwright') {
          cmd = venvPython
          args = requirementsPath && existsSync(requirementsPath)
            ? ['-m', 'pip', 'install', '-r', requirementsPath, '--index-url', 'https://pypi.tuna.tsinghua.edu.cn/simple']
            : ['-m', 'pip', 'install', 'playwright>=1.40,<2.0', '--index-url', 'https://pypi.tuna.tsinghua.edu.cn/simple']
        } else if (comp === 'chromium') {
          cmd = venvPython
          args = ['-m', 'playwright', 'install', 'chromium']
        }
        const exitCode = await new Promise((done) => {
          const proc = spawn(cmd, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
          activeProcs.set(jobId, proc)
          proc.stdout?.on('data', (c) => {
            for (const ln of c.toString('utf8').split(/\r?\n/)) if (ln.trim()) appendJobLine(jobId, ln)
          })
          proc.stderr?.on('data', (c) => {
            for (const ln of c.toString('utf8').split(/\r?\n/)) if (ln.trim()) appendJobLine(jobId, ln)
          })
          proc.on('close', (code) => { activeProcs.delete(jobId); done(code ?? 1) })
          proc.on('error', (err) => { activeProcs.delete(jobId); appendJobLine(jobId, err.message); done(1) })
        })
        const row = db?.prepare('SELECT status, lines FROM court_filing_jobs WHERE id = ?').get(jobId)
        const finalStatus = row?.status === 'cancelled' ? 'cancelled' : (exitCode === 0 ? 'ok' : 'failed')
        upsertJob(jobId, comp, finalStatus, finalStatus === 'failed' ? `退出码 ${exitCode}` : '', row?.lines || '')
        createdJobs.push({ id: jobId, component: comp, status: finalStatus })
        if (finalStatus !== 'ok') break
      }
      // 保留未触及组件的已检 ok 状态供复跑续补跳过；将 lastCheckedAt 归零以确保下次 runCheck 重新体检
      if (lastReport?.components) {
        const touched = new Map(createdJobs.filter((j) => !j.skipped).map((j) => [j.component, j.status]))
        lastReport = {
          ...lastReport,
          components: lastReport.components.map((c) => touched.has(c.key) ? { ...c, status: touched.get(c.key) } : c),
        }
      }
      lastCheckedAt = 0
      return { ok: true, jobs: createdJobs, filingExecution: 'NOT_RUN', disclaimer: ENV_DISCLAIMER }
    } finally {
      running = false
    }
  }

  const cancelInstall = (jobId) => {
    const id = String(jobId || '').trim()
    const proc = activeProcs.get(id)
    if (proc) {
      killProcessTree(proc)
      activeProcs.delete(id)
    }
    if (db) {
      const target = id
        ? db.prepare('SELECT * FROM court_filing_jobs WHERE id = ?').get(id)
        : db.prepare("SELECT * FROM court_filing_jobs WHERE status = 'running' ORDER BY created_at DESC LIMIT 1").get()
      if (target) {
        db.prepare("UPDATE court_filing_jobs SET status = 'cancelled', error = '用户取消安装（已装组件保留，可复跑续补）', updated_at = ? WHERE id = ?")
          .run(now(), target.id)
        return { ok: true, cancelled: true, jobId: target.id, status: 'cancelled' }
      }
    }
    return { ok: true, cancelled: true, jobId: id, status: 'cancelled' }
  }

  return {
    COMPONENTS,
    runCheck,
    startInstall,
    cancelInstall,
    listJobs,
    isRunning: () => running,
  }
}
