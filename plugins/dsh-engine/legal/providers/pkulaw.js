/**
 * Juscite legal — 北大法宝检索 Provider（P05-W07 / A0887 fail-closed / A0889 字段校验 / M013 单发无重试）。
 * 字段映射委托 case-comparison-worker.py；默认无配置具名 pkulaw_not_configured。来源见 PROVENANCE.md。
 */

import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveOfficePythonLauncher, resolvePkulawEndpoints } from '../lib/runtime-bridge.js'

const here = dirname(fileURLToPath(import.meta.url))
const WORKER_PATH = join(here, 'case-comparison-worker.py')
const DEFAULT_WORKER_TIMEOUT_MS = 30_000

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

async function runCaseCompareWorker(request, { signal, timeoutMs = DEFAULT_WORKER_TIMEOUT_MS } = {}) {
  const interpreter = resolveOfficePythonLauncher(here, { checkModule: 'pydantic' })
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
function mapTransportError(error) {
  if (error?.name === 'AbortError') return pkulawError('legal_research_query_cancelled', '本次检索已取消：不重试、不重发。', { status: 409 })
  const status = Number(error?.status), message = String(error?.message ?? error)
  if (status === 401 || status === 403) return pkulawError(PKULAW_ERROR.AUTHENTICATION, `北大法宝认证或授权失败（含 Key 过期；远程状态 ${status}）：${message}`, { status: 401, details: { remote_status: status } })
  if (status === 429) return pkulawError(PKULAW_ERROR.RATE_LIMITED, `北大法宝限流（429）：${message}`, { status: 429, retryable: true, details: { remote_status: status } })
  return pkulawError(PKULAW_ERROR.UNAVAILABLE, `北大法宝服务不可用（断网/未接通/服务错误）：${message}`, { status: 503 })
}

async function listEndpointToolsAll(listEndpointTools, requestHeaders) {
  const found = []
  for (const endpointId of resolvePkulawEndpoints()) {
    try { found.push({ endpointId, tools: await listEndpointTools(endpointId, requestHeaders) }) }
    catch { found.push({ endpointId, tools: [] }) }
  }
  return found
}

async function invokePkulawBound({ resolveBinding, callTool, workerTimeoutMs }, { buildPayload, parsePayload, cancelMessage }, { requestHeaders, signal, threadId } = {}) {
  if (signal?.aborted) throw pkulawError('legal_research_query_cancelled', cancelMessage, { status: 409 })
  const binding = await resolveBinding(requestHeaders)
  if (!binding.configured) throw pkulawError(PKULAW_ERROR.CONFIGURATION, binding.message, { status: 503, details: { reason: binding.reason } })
  const built = assertWorkerOk(await runCaseCompareWorker({ mode: 'parse-source', payload: buildPayload }, { signal, timeoutMs: workerTimeoutMs }))
  let raw
  try { raw = await callTool(binding.endpointId, binding.toolId, built.arguments, signal, { threadId }) }
  catch (error) { throw mapTransportError(error) }
  const validated = assertWorkerOk(await runCaseCompareWorker({ mode: 'parse-source', payload: parsePayload(raw) }, { signal, timeoutMs: workerTimeoutMs }))
  return { binding: { endpointId: binding.endpointId, toolId: binding.toolId }, built, validated }
}

export function createPkulawProvider({ listEndpointTools, callTool, workerTimeoutMs } = {}) {
  let contractCache = null
  const contract = async () => {
    if (!contractCache) {
      const result = assertWorkerOk(await runCaseCompareWorker({ mode: 'parse-source', payload: { op: 'contract' } }, { timeoutMs: workerTimeoutMs }))
      contractCache = { searchTool: result.search_tool, articleTool: result.article_tool }
    }
    return contractCache
  }
  const resolveBinding = async (requestHeaders) => {
    const names = await contract()
    const endpoints = typeof listEndpointTools === 'function' ? await listEndpointToolsAll(listEndpointTools, requestHeaders) : []
    for (const endpoint of endpoints) {
      const hit = endpoint.tools.find((tool) => tool.name === names.searchTool)
      if (hit) return { configured: true, endpointId: endpoint.endpointId, toolId: hit.toolId, ...names }
    }
    return { configured: false, reason: 'pkulaw_not_configured', message: `北大法宝检索未接入：当前 MCP 目录没有已配置的 ${names.searchTool} 工具（fail-closed，不静默换 provider/端点）`, ...names }
  }
  const bound = { resolveBinding, callTool, workerTimeoutMs }
  return {
    contract, resolveBinding, runCaseCompareWorker,
    status: (requestHeaders) => resolveBinding(requestHeaders),
    async callPkulawSearch(requestPayload, opts = {}) {
      const { binding, built, validated } = await invokePkulawBound(bound, { buildPayload: { op: 'build-search', payload: requestPayload }, parsePayload: (result) => ({ op: 'parse-search', result }), cancelMessage: '本次检索已取消：不执行、不重试、不重发。' }, opts)
      if (!validated.sources.length) throw pkulawError(PKULAW_ERROR.NO_RESULTS, '北大法宝未返回符合当前查询与支持文种的来源（真实空结果）。', { status: 404 })
      return { sources: validated.sources, unsupported: validated.unsupported ?? [], binding, sentFieldNames: built.sent_field_names }
    },
    async callPkulawArticle(providerRecordId, currentSource, opts = {}) {
      const { binding, validated } = await invokePkulawBound(bound, { buildPayload: { op: 'build-article', provider_record_id: providerRecordId, current_source: currentSource }, parsePayload: (result) => ({ op: 'parse-article', result, current_source: currentSource }), cancelMessage: '本次读条已取消：不执行、不重试、不重发。' }, opts)
      return { sources: validated.sources, binding }
    },
    async validateWithSchemas(result, { kind = 'search', currentSource = null } = {}) {
      const validated = assertWorkerOk(await runCaseCompareWorker({ mode: 'parse-source', payload: kind === 'article' ? { op: 'parse-article', result, current_source: currentSource } : { op: 'parse-search', result } }, { timeoutMs: workerTimeoutMs }))
      return { sources: validated.sources, unsupported: validated.unsupported ?? [] }
    },
    validateComparison: async (response, context, { signal } = {}) => assertWorkerOk(await runCaseCompareWorker({ mode: 'validate-comparison', payload: { response, context } }, { signal, timeoutMs: workerTimeoutMs })),
  }
}
