/**
 * Juscite legal — 北大法宝检索 Provider（P05-W07 / A0887 fail-closed + A0889 字段校验）。
 *
 * 来源登记（主审集中令 2026-12-10：集中 plugins/dsh-engine/PROVENANCE.md 本包节）：
 * - 调用面语义取 case_compare backend legal_research providers（factory.py 的显式配置
 *   fail-closed、mcp_transport.py 的具名状态映射、pkulaw_schemas.py 的四函数契约）；
 *   338 行字段映射原样在 legal/upstream/case-comparison-engine/legal_research/ 原件里，经同目录
 *   case-comparison-worker.py（标准 IO JSON）调用——JS 只传 JSON，不重写映射。
 * - fail-closed（A0887）：产品路径不注册 Fake Provider；工具名/端点只来自现 MCP
 *   目录里真实配置的服务；默认无真实配置显示「未接入」（pkulaw_not_configured）；
 *   无 Key（配置缺失）/401·403（含 Key 过期）/断网/真实空结果各具名，不静默换
 *   provider、不换端点、不换另一账号 Key。
 * - M013（P 侧）：本模块每次检索/读条只发一次 callTool——无重试循环、无第三次
 *   物理调用；重连重试只属现 runtime manager（runtime/src/mcp/provider.ts
 *   callToolOnce：仅 readOnlyHint/idempotentHint 显式 true 才一次重连，写结果不明
 *   具名 MCP_WRITE_RESULT_UNKNOWN）。
 */

import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const WORKER_PATH = join(here, 'case-comparison-worker.py')
const DEFAULT_WORKER_TIMEOUT_MS = 30_000

/** 与 upstream/case-comparison-engine/legal_research/errors.py 同名具名码（语义照原表；未在本
 * 文引入新语义，只把原码带到 JS 边界）。 */
export const PKULAW_ERROR = {
  CONFIGURATION: 'LEGAL_RESEARCH_PROVIDER_CONFIGURATION_ERROR',
  UNAVAILABLE: 'LEGAL_RESEARCH_MCP_UNAVAILABLE',
  AUTHENTICATION: 'LEGAL_RESEARCH_MCP_AUTHENTICATION_FAILED',
  RATE_LIMITED: 'LEGAL_RESEARCH_MCP_RATE_LIMITED',
  INVALID_RESPONSE: 'LEGAL_RESEARCH_MCP_INVALID_RESPONSE',
  NO_RESULTS: 'LEGAL_RESEARCH_MCP_NO_RESULTS',
  SOURCE_VERSION_UNKNOWN: 'LEGAL_RESEARCH_SOURCE_VERSION_UNKNOWN',
}

const pkulawError = (code, message, { status = 502, retryable = false, details } = {}) =>
  Object.assign(new Error(message), { code, status, retryable, details })

/** 随包受管解释器（docs/docx-metadata.js officePythonLauncher 同款优先级：
 * JUSCITE_OFFICE_PYTHON → 随包 office-runtime → py -3 / python3）。能力预检
 * （workspace/privacy.js verifiedNode 同款：spawnSync 探一次并缓存）：case_compare
 * 原件依赖 pydantic v2——候选里选第一个可 import pydantic 的解释器；全部不行
 * 时保受管首选，worker 具名报 case_compare_worker_dependency_missing（缺哪只 wheel
 * 报哪个：P04-W06 负责把 packaging/pip-wheels 同份 wheel 装入受管解释器）。 */
let resolvedPython = null
function officePythonLauncher() {
  if (resolvedPython) return resolvedPython
  const candidates = []
  const supplied = process.env.JUSCITE_OFFICE_PYTHON
  if (supplied && existsSync(supplied)) {
    candidates.push({ command: supplied, prefix: supplied.toLowerCase().endsWith('py') ? ['-3'] : [] })
  }
  let dir = here
  for (let level = 0; level < 9; level++) {
    const managed = process.platform === 'win32'
      ? join(dir, 'packaging', 'assets-src', 'office-runtime', 'python', 'python.exe')
      : join(dir, 'packaging', 'assets-src', 'office-runtime', 'python', 'bin', 'python3')
    if (existsSync(managed)) candidates.push({ command: managed, prefix: [] })
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  candidates.push(process.platform === 'win32' ? { command: 'py', prefix: ['-3'] } : { command: 'python3', prefix: [] })
  for (const candidate of candidates) {
    try {
      const probe = spawnSync(candidate.command, [...candidate.prefix, '-c', 'import pydantic'], { windowsHide: true, encoding: 'utf8', timeout: 20_000 })
      if (probe.status === 0) { resolvedPython = candidate; return resolvedPython }
    } catch { /* 探测失败换下一候选 */ }
  }
  resolvedPython = candidates[0]
  return resolvedPython
}

/** 一次 worker 往返：stdin 一行 JSON，stdout 一行 JSON；单发无重试（M013）；
 * 信号已中止（含传入前就 aborted）立即杀子进程，不重试。 */
async function runCaseCompareWorker(request, { signal, timeoutMs = DEFAULT_WORKER_TIMEOUT_MS } = {}) {
  const interpreter = officePythonLauncher()
  const child = spawn(interpreter.command, [...interpreter.prefix, WORKER_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' },
  })
  const timer = setTimeout(() => child.kill(), timeoutMs)
  const abort = () => child.kill()
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort, { once: true })
  const chunks = []
  let stderrText = ''
  try {
    const done = new Promise((resolveDone, rejectDone) => {
      child.stdout.on('data', (chunk) => chunks.push(chunk))
      child.stderr.on('data', (chunk) => { stderrText = `${stderrText}${chunk}`.slice(-4000) })
      child.once('error', (error) => rejectDone(pkulawError(PKULAW_ERROR.UNAVAILABLE, `case_compare worker 无法启动：${error.message}`, { status: 503 })))
      child.once('close', (code) => {
        const text = Buffer.concat(chunks).toString('utf8').trim()
        if (code !== 0) {
          rejectDone(pkulawError(PKULAW_ERROR.INVALID_RESPONSE, `case_compare worker 非正常退出（exit ${code}）`))
          return
        }
        if (!text) {
          rejectDone(pkulawError(PKULAW_ERROR.INVALID_RESPONSE, `case_compare worker 无输出（exit ${code}）${stderrText ? `：${stderrText.split('\n')[0]}` : ''}`))
          return
        }
        try { resolveDone(JSON.parse(text)) } catch {
          rejectDone(pkulawError(PKULAW_ERROR.INVALID_RESPONSE, 'case_compare worker 输出不是合法 JSON'))
        }
      })
    })
    child.stdin.on('error', () => { /* 子进程早退时 EPIPE；close 分支具名收口 */ })
    child.stdin.end(`${JSON.stringify(request)}\n`)
    return await done
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

/** worker ok:false → 具名抛出（code/message/status/retryable/details 原样带边界）。 */
function assertWorkerOk(result) {
  if (result?.ok) return result
  const detail = result?.error ?? {}
  throw pkulawError(String(detail.code ?? PKULAW_ERROR.INVALID_RESPONSE), String(detail.message ?? 'case_compare worker 校验失败'), {
    status: Number.isFinite(detail.status_code) ? detail.status_code : 502,
    retryable: detail.retryable === true,
    details: detail.details,
  })
}

/**
 * 北大法宝 Provider 工厂。callTool/listEndpointTools 由挂载方注入（legal/index.js
 * 的 makeCallTool/listEndpointTools 同一实现——目录解析 + 现审批闸一次）。
 * callTool 约定：(endpointId, toolId, args, signal, {threadId}) —— threadId 缺失
 * 由注入方具名拒绝（同 statute_verify 外部法源调用纪律）。
 * @param {{ listEndpointTools?: Function, callTool?: Function, workerTimeoutMs?: number }} deps
 */
export function createPkulawProvider({ listEndpointTools, callTool, workerTimeoutMs } = {}) {
  let contractCache = null

  /** 原件契约（search_tool/article_tool 从 upstream 原件读出，不在 JS 重复）。 */
  async function contract() {
    if (!contractCache) {
      const result = await runCaseCompareWorker({ mode: 'parse-source', payload: { op: 'contract' } }, { timeoutMs: workerTimeoutMs })
      assertWorkerOk(result)
      contractCache = { searchTool: result.search_tool, articleTool: result.article_tool }
    }
    return contractCache
  }

  /** 目录绑定探测（fail-closed）：只认现 MCP 目录里真实配置的 search_tool；
   * 全目录无该工具 = 未接入，不静默换源。 */
  async function resolveBinding(requestHeaders) {
    const names = await contract()
    const endpoints = typeof listEndpointTools === 'function' ? await listEndpointToolsAll(requestHeaders) : []
    for (const endpoint of endpoints) {
      const hit = endpoint.tools.find((tool) => tool.name === names.searchTool)
      if (hit) return { configured: true, endpointId: endpoint.endpointId, toolId: hit.toolId, ...names }
    }
    return {
      configured: false,
      reason: 'pkulaw_not_configured',
      message: `北大法宝检索未接入：当前 MCP 目录没有已配置的 ${names.searchTool} 工具（fail-closed，不静默换 provider/端点）`,
      ...names,
    }
  }

  /** 全目录并查（注入的 listEndpointTools 按端点逐个；每端点一次目录读）。 */
  async function listEndpointToolsAll(requestHeaders) {
    const endpointIds = typeof process.env.JUSCITE_PKULAW_ENDPOINTS === 'string' && process.env.JUSCITE_PKULAW_ENDPOINTS.trim() !== ''
      ? process.env.JUSCITE_PKULAW_ENDPOINTS.split(/[,，]/).map((id) => id.trim()).filter(Boolean)
      : ['pkulaw', 'pkulaw-law-item-keyword']
    const found = []
    for (const endpointId of endpointIds) {
      try {
        const tools = await listEndpointTools(endpointId, requestHeaders)
        found.push({ endpointId, tools })
      } catch {
        // 目录不可达：该端点记空集；全部不可达时 resolveBinding 落未接入（不冒充）
        found.push({ endpointId, tools: [] })
      }
    }
    return found
  }

  /** 具名状态映射（mcp_transport.py _raise_http_status 语义：401/403 认证失败
   * ——含 Key 过期；429 限流；其余（断网/5xx/未接通）服务不可用）；AbortError
   * → 取消具名（不重试不重发）。 */
  function mapTransportError(error) {
    if (error?.name === 'AbortError') {
      return pkulawError('legal_research_query_cancelled', '本次检索已取消：不重试、不重发。', { status: 409 })
    }
    const status = Number(error?.status)
    const message = String(error?.message ?? error)
    if (status === 401 || status === 403) {
      return pkulawError(PKULAW_ERROR.AUTHENTICATION, `北大法宝认证或授权失败（含 Key 过期；远程状态 ${status}）：${message}`, { status: 401, details: { remote_status: status } })
    }
    if (status === 429) {
      return pkulawError(PKULAW_ERROR.RATE_LIMITED, `北大法宝限流（429）：${message}`, { status: 429, retryable: true, details: { remote_status: status } })
    }
    return pkulawError(PKULAW_ERROR.UNAVAILABLE, `北大法宝服务不可用（断网/未接通/服务错误）：${message}`, { status: 503 })
  }

  return {
    contract,
    resolveBinding,
    runCaseCompareWorker,

    /** Provider 状态（状态页查询）：无配置 = configured:false「未接入」。 */
    async status(requestHeaders) {
      const binding = await resolveBinding(requestHeaders)
      return binding
    },

    /** 检索：11 字段白名单请求 → 原件 build_search_arguments → callTool 一次 →
     * 原件 _parse_search_result/_map_record/to_provider_source → 规范 DTO。
     * 空结果具名 MCP_NO_RESULTS；不静默换源。 */
    async callPkulawSearch(requestPayload, { requestHeaders, signal, threadId } = {}) {
      if (signal?.aborted) throw pkulawError('legal_research_query_cancelled', '本次检索已取消：不执行、不重试、不重发。', { status: 409 })
      const binding = await resolveBinding(requestHeaders)
      if (!binding.configured) throw pkulawError(PKULAW_ERROR.CONFIGURATION, binding.message, { status: 503, details: { reason: binding.reason } })
      const built = await runCaseCompareWorker({ mode: 'parse-source', payload: { op: 'build-search', payload: requestPayload } }, { signal, timeoutMs: workerTimeoutMs })
      assertWorkerOk(built)
      let raw
      try {
        raw = await callTool(binding.endpointId, binding.toolId, built.arguments, signal, { threadId })
      } catch (error) {
        throw mapTransportError(error)
      }
      const validated = await runCaseCompareWorker({ mode: 'parse-source', payload: { op: 'parse-search', result: raw } }, { signal, timeoutMs: workerTimeoutMs })
      assertWorkerOk(validated)
      if (!validated.sources.length) {
        throw pkulawError(PKULAW_ERROR.NO_RESULTS, '北大法宝未返回符合当前查询与支持文种的来源（真实空结果）。', { status: 404 })
      }
      return { sources: validated.sources, unsupported: validated.unsupported ?? [], binding: { endpointId: binding.endpointId, toolId: binding.toolId }, sentFieldNames: built.sent_field_names }
    },

    /** 读条：provider_record_id + 已存来源 → 原件 build_article_arguments →
     * callTool 一次 → _parse_article_result。版本/来源 ID 不一致具名。 */
    async callPkulawArticle(providerRecordId, currentSource, { requestHeaders, signal, threadId } = {}) {
      if (signal?.aborted) throw pkulawError('legal_research_query_cancelled', '本次读条已取消：不执行、不重试、不重发。', { status: 409 })
      const binding = await resolveBinding(requestHeaders)
      if (!binding.configured) throw pkulawError(PKULAW_ERROR.CONFIGURATION, binding.message, { status: 503, details: { reason: binding.reason } })
      const built = await runCaseCompareWorker({ mode: 'parse-source', payload: { op: 'build-article', provider_record_id: providerRecordId, current_source: currentSource } }, { signal, timeoutMs: workerTimeoutMs })
      assertWorkerOk(built)
      let raw
      try {
        raw = await callTool(binding.endpointId, binding.toolId, built.arguments, signal, { threadId })
      } catch (error) {
        throw mapTransportError(error)
      }
      const validated = await runCaseCompareWorker({ mode: 'parse-source', payload: { op: 'parse-article', result: raw, current_source: currentSource } }, { signal, timeoutMs: workerTimeoutMs })
      assertWorkerOk(validated)
      return { sources: validated.sources, binding: { endpointId: binding.endpointId, toolId: binding.toolId } }
    },

    /** A0889 校验入口：把已有 MCP 结果 JSON 送原件校验（无网络；测试/回放共用）。 */
    async validateWithSchemas(result, { kind = 'search', currentSource = null } = {}) {
      const validated = await runCaseCompareWorker({
        mode: 'parse-source',
        payload: kind === 'article'
          ? { op: 'parse-article', result, current_source: currentSource }
          : { op: 'parse-search', result },
      }, { timeoutMs: workerTimeoutMs })
      assertWorkerOk(validated)
      return { sources: validated.sources, unsupported: validated.unsupported ?? [] }
    },

    /** validate-comparison（供 P05-W60 消费）：原件 validate_comparison；ID 边界
     * int→稳定 str 在 worker 输出折算。 */
    async validateComparison(response, context, { signal } = {}) {
      const validated = await runCaseCompareWorker({ mode: 'validate-comparison', payload: { response, context } }, { signal, timeoutMs: workerTimeoutMs })
      return assertWorkerOk(validated)
    },
  }
}
