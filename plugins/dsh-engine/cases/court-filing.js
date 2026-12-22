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
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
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

export function mountCourtFiling(ctx, { dataDir, pythonPath, cliPath, timeoutMs, keychain, defineTool = defaultDefineTool } = {}) {
  const service = createCourtFilingService({ dataDir, pythonPath, cliPath, timeoutMs, keychain })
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

  return service
}
