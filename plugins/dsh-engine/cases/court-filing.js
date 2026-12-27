/**
 * 人民法院在线服务（一张网）在线立案任务层（P 侧封装 court_filing_cli）。
 *
 * 来源仓库：case-ref（standalone/court_filing_cli/，PolyForm Noncommercial License 1.0.0；见 upstream/court_filing_kit/LICENSE.txt，禁止改标为 MIT）
 *
 * 固定适配（P11-W55 / A0422）：
 *   - 凭据仅经 stdin JSON 注入子进程（绝不入 argv / JSONL / 任务快照 / 诊断文件）
 *   - Cookie 存受控目录 dataDir/court-filing/cookies/<accountHash>/
 *   - 未知金额保持 null/空（绝不填 0）；同名联系人必须带稳定 id；执行依据当事人不取 string first
 *   - 取消/超时杀进程树并保留已填范围
 *   - 到达 preview 保持浏览器上下文（返回 sessionId 供人工接续/显式释放）；地址与签章必须人工确认，签章调用计数默认 0
 *   - 未提交状态 submitted=false, receipt=null；最终提交永远在官方界面由人完成，本产品仅在取得回执后人工登记
 */
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineTool as defaultDefineTool } from '@deepseek-ai/dsh-tools'
import { API_PREFIX, NO_STORE_HEADERS, apiError, queryOf } from './lib/shared.js'
import { validateFilingPayload, createCourtFilingService } from './lib/domain/court-filing-jobs.js'
import { COMPONENTS, ENV_DISCLAIMER, ensureCourtFilingJobsSchema, createCourtFilingEnvService } from './lib/domain/court-filing-env.js'

export { validateFilingPayload, createCourtFilingService, COMPONENTS, ENV_DISCLAIMER, ensureCourtFilingJobsSchema, createCourtFilingEnvService }

const HERE = dirname(fileURLToPath(import.meta.url))

function registerFilingRoute(ctx, path, methods, fn) {
  ctx.effect(() => ctx.connection.fetch.register({
    path: API_PREFIX + path, methods, requestBody: 'buffered',
    async fetch(request) {
      const reply = (val, status = 200) => (request.method === 'HEAD'
        ? new Response(null, { status, headers: NO_STORE_HEADERS })
        : Response.json(val, { status, headers: NO_STORE_HEADERS }))
      try {
        const input = request.method === 'POST' ? await request.json() : Object.fromEntries(queryOf(request))
        return reply(await fn(input, request), 200)
      } catch (err) {
        return reply({ ok: false, code: err?.code || 'court_filing_error', error: err?.message || 'error' }, err?.status || 400)
      }
    },
  }))
}

export function mountCourtFiling(ctx, {
  dataDir, db = null, pythonPath, cliPath, timeoutMs, keychain, requirementsPath = null,
  assertOutbound = null, envCheckRunner = null, installerRunner = null, defineTool = defaultDefineTool,
} = {}) {
  const service = createCourtFilingService({ dataDir, pythonPath, cliPath, timeoutMs, keychain })
  const defaultReqPath = join(HERE, '..', '..', '..', 'packaging', 'assets-src', 'office-runtime', 'requirements-court-filing.txt')
  const envService = createCourtFilingEnvService({
    dataDir, db, pythonPath, requirementsPath: requirementsPath || (existsSync(defaultReqPath) ? defaultReqPath : null),
    assertOutbound, envCheckRunner, installerRunner,
  })
  const routes = [
    ['/court-filing/jobs', ['GET', 'HEAD', 'POST'], async (input, req) => {
      if (req.method === 'POST') return await service.createJob(input)
      if (!input?.id) return { ok: true, jobs: service.getJob() }
      const job = service.getJob(input.id)
      if (!job) throw apiError('job_not_found', '立案任务不存在', 404)
      return { ok: true, job }
    }],
    ['/court-filing/jobs/cancel', ['POST'], async (input) => service.cancelJob(input?.id)],
    ['/court-filing/jobs/captcha', ['POST'], async (input) => service.submitCaptcha(input?.id, input)],
    ['/court-filing/jobs/release-browser', ['POST'], async (input) => service.releaseBrowser(input?.id)],
    ['/court-filing/jobs/confirm-manual', ['POST'], async (input) => service.confirmManual(input?.id, input)],
    // P13-W53（A0416）：立案环境体检、一键修复、取消续跑与进度查询（filingExecution 恒为 NOT_RUN）
    ['/court-filing/report', ['GET', 'HEAD'], async (input) => envService.runCheck({ force: input?.force === '1' || input?.force === 'true' })],
    ['/court-filing/install', ['POST'], async (input) => envService.startInstall(input || {})],
    ['/court-filing/cancel', ['POST'], async (input) => envService.cancelInstall(input?.jobId ?? input?.id)],
    ['/court-filing/env-jobs', ['GET', 'HEAD'], async () => envService.listJobs()],
  ]
  for (const [path, methods, fn] of routes) registerFilingRoute(ctx, path, methods, fn)
  ctx.tools.register(defineTool({
    name: 'court_filing_status',
    description: '只读查询人民法院在线服务（一张网）立案任务状态、JSONL 进度尾部与人工确认门禁状态（不发起提交）。',
    parameters: { id: { type: 'string', description: '可选立案任务 ID' } },
    execute: async (args) => (args?.id ? { job: service.getJob(args.id) } : { jobs: service.getJob() }),
    presentCall: () => ({ card: 'generic', title: '查询在线立案状态', kind: 'read' }),
  }))
  return Object.assign(service, { env: envService })
}
