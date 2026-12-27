/** P05-W07 pkulaw provider + research query confirmation chain + P10-W04 search privacy reviewer. */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { API_PREFIX } from './shared.js'
import { lawError, requestHeadersSafe, listEndpointTools, mcpCall, resolveWorkspaceModule } from './runtime-bridge.js'
import { createPkulawProvider } from '../providers/pkulaw.js'
import { buildSearchPayload, reviewOutboundPayload, registerPrivacyReviewer, payloadRevisionOf } from '../search-privacy.js'

function createPkulawAdapter(ctx) {
  return createPkulawProvider({
    listEndpointTools,
    callTool: async (_endpointId, toolId, args, signal, { threadId } = {}) => {
      const result = await mcpCall(toolId, args, { threadId, requestHeaders: requestHeadersSafe(ctx), signal })
      if (result.isError === true || result.result?.isError === true) {
        const notice = Array.isArray(result.result?.content) && result.result.content
          .filter(p => p?.type === 'text' && typeof p.text === 'string')
          .flatMap(p => p.text.match(/积分不足|余额不足|额度不足|后续查询将计费|需付费|需要付费|本次查询将扣除\d+积分/g) ?? [])
          .join('，')
        throw lawError('law_external_tool_error', notice || '外部法源工具返回 isError', 502)
      }
      return result.result
    },
  })
}

function registerResearchProviderTools(ctx, { getChain, providerStatus }) {
  const hdrs = () => requestHeadersSafe(ctx)
  const specs = [
    ['pkulaw_status', '查看北大法宝检索工具是否已接入本机 MCP 目录。不会调用业务工具或检查账户额度。', {}, 'auto', '北大法宝接入状态', 'read', async () => ({ ...await providerStatus(), billingNotice: '实际检索可能扣费或消耗积分。请在确认前核对账户额度与服务条款。' })],
    ['pkulaw_search', '北大法宝检索查询构造（外部法源，fail-closed）：按 11 字段白名单构造本次载荷（逐项用户可见），非白名单字段/未授权案件文本丢弃并计数；产出新查询修订等待律师确认——research_query_confirm 后 research_query_run 才执行；改词/加材料产生新修订，旧确认失效。Provider 未配置显示未接入，不静默换源。', { run_id: { type: 'string', description: '确认链 run id；缺省自动开一个链 run（同一研究记录主档）并回带 run_id。' }, key: { type: 'string', required: true, description: '查询键（同一争点的修订共用一键）。' }, case_context: { type: 'object', required: true, additionalProperties: true, description: '案件上下文（白名单字段 + summaries/authorizedCases）；白名单外键丢弃并计数。' }, fields: { type: 'array', description: '想带出的白名单字段子集；缺省=白名单内可用的全部。' } }, 'on-request', '北大法宝检索构造', 'read', async (args) => {
      const key = String(args?.key ?? '')
      if (!key) throw lawError('validation_error', 'pkulaw_search 需要非空 key', 400)
      const chain = await getChain(), runId = String(args?.run_id ?? '') || chain.openRun({ caseId: String(args?.case_id ?? '') }).runId
      const built = buildSearchPayload(args?.case_context ?? {}, Array.isArray(args?.fields) ? args.fields : undefined)
      const revised = chain.reviseQuery(runId, key, built.payload), binding = await providerStatus()
      return { ok: true, runId, key, revision: revised.revision, status: revised.status, payload: built.payload, carriers: built.carriers, dropped: built.dropped, droppedCount: built.droppedCount, provider: binding, ...(binding.configured ? {} : { reason: binding.reason }), note: (binding.configured ? '' : binding.message + '。') + '载荷已构造为待确认修订：须 research_query_confirm 后 research_query_run 才执行；改词/加材料须重新确认。' }
    }],
    ['research_query_confirm', '确认检索查询（单条或批量）：保存用户确认的载荷版本；执行前比对引用版，改词/加材料后旧确认不能执行（revision_mismatch 具名）。', { run_id: { type: 'string', required: true, description: '确认链 run id。' }, queries: { type: 'array', required: true, description: '确认清单：每项 {key, revision}（允许一次批量确认已展示的多个查询）。', items: { type: 'object', additionalProperties: true } } }, 'on-request', '确认检索查询', 'other', async (args) => {
      const runId = String(args?.run_id ?? '')
      if (!runId) throw lawError('validation_error', 'research_query_confirm 需要非空 run_id', 400)
      return { ok: true, ...(await getChain()).confirmQueries(runId, Array.isArray(args?.queries) ? args.queries : []) }
    }],
    ['research_query_run', '执行已确认的检索查询：短事务占位 → 网络调用在事务外（北大法宝，出站先过隐私审查）→ 回写 CAS；改词后旧确认执行具名 revision_mismatch；失败/断网/401/空结果各具名，不把已存来源清空；结果带确定性排序（relevance=unassessed 不伪装 AI 相关性）与 coverage（截断展示可点全文）。', { run_id: { type: 'string', required: true, description: '确认链 run id。' }, key: { type: 'string', required: true, description: '查询键。' } }, 'on-request', '执行检索查询', 'read', async (args, exec) => {
      const runId = String(args?.run_id ?? ''), key = String(args?.key ?? '')
      if (!runId || !key) throw lawError('validation_error', 'research_query_run 需要非空 run_id 与 key', 400)
      return (await getChain()).runQuery(runId, key, { signal: exec?.signal, callContext: { threadId: exec?.threadId, requestHeaders: hdrs() } })
    }],
    ['research_query_revalidate', '重新验证一条已存来源：重验结果为新版本引用（旧报告回查仍指旧版本原文，不静默替换）；与当前版本一致不生成新版本；partial（仅摘要）覆盖始终可见。', { run_id: { type: 'string', required: true, description: '确认链 run id。' }, source_id: { type: 'string', required: true, description: '来源 id（runQuery 结果里的 sourceId）。' } }, 'on-request', '重验来源', 'read', async (args, exec) => {
      const runId = String(args?.run_id ?? ''), sourceId = String(args?.source_id ?? '')
      if (!runId || !sourceId) throw lawError('validation_error', 'research_query_revalidate 需要非空 run_id 与 source_id', 400)
      return (await getChain()).revalidateSource(runId, sourceId, { signal: exec?.signal, callContext: { threadId: exec?.threadId, requestHeaders: hdrs() } })
    }],
    ['research_query_publish', '发布检索研究草稿（版本链）：快照深拷贝不可被同 run 后续修订改写；partial 覆盖列缺口可草稿发布；本地查阅/手工写稿不强制先发布。', { run_id: { type: 'string', required: true, description: '确认链 run id。' }, reason: { type: 'string', description: '发布原因（随版本记录）。' } }, 'on-request', '发布检索研究', 'other', async (args) => {
      const runId = String(args?.run_id ?? '')
      if (!runId) throw lawError('validation_error', 'research_query_publish 需要非空 run_id', 400)
      return { ok: true, ...(await getChain()).publishRun(runId, { reason: String(args?.reason ?? '') }) }
    }],
    ['pkulaw_article', '读取已存来源的原文（按版本）：缺省回当前版本快照（离线可复现）；version_index 读历史版本（旧报告回查旧原文）；refresh=true 重验取新版本（不在旧版本上静默替换）。', { run_id: { type: 'string', required: true, description: '确认链 run id。' }, source_id: { type: 'string', required: true, description: '来源 id。' }, version_index: { type: 'integer', description: '要读的版本号；缺省=当前版本。' }, refresh: { type: 'boolean', description: 'true=先重验再回最新版本。' } }, 'auto', '来源原文', 'read', async (args, exec) => {
      const runId = String(args?.run_id ?? ''), sourceId = String(args?.source_id ?? '')
      if (!runId || !sourceId) throw lawError('validation_error', 'pkulaw_article 需要非空 run_id 与 source_id', 400)
      const chain = await getChain()
      if (args?.refresh === true) await chain.revalidateSource(runId, sourceId, { signal: exec?.signal, callContext: { threadId: exec?.threadId, requestHeaders: hdrs() } })
      return { ok: true, ...chain.readSourceVersion(runId, sourceId, args?.version_index ?? undefined) }
    }],
  ]
  for (const [name, description, parameters, policy, title, kind, execute] of specs) {
    ctx.tools.register(defineTool({ name, description, parameters, policy, execute, presentCall: () => ({ card: 'generic', title, kind }) }))
  }
}

export function mountResearchProvider(ctx) {
  const dataDir = process.env.JUSCITE_DATA_DIR
  if (!dataDir) throw lawError('law_storage_unavailable', '数据目录未配置（JUSCITE_DATA_DIR 缺失），检索确认链无法落盘', 503)
  let chainModulePromise = null, chainInstance = null
  const provider = createPkulawAdapter(ctx)
  const getChain = async () => {
    if (!chainInstance) {
      chainModulePromise ??= resolveWorkspaceModule(dataDir, 'research.js', 'research_chain_unavailable', 'workspace 研究模块不可用（workspace 插件未挂载或未拷贝 research.js），检索确认链具名拒绝，不绕行').catch((e) => { chainModulePromise = null; throw e })
      const mod = await chainModulePromise
      chainInstance = mod.createResearchQueryChain({
        dataDir,
        pkulaw: {
          search: async (payload, { signal, callContext } = {}) => {
            const reviewed = await reviewOutboundPayload(payload)
            if (reviewed.status !== 'allowed') throw lawError(reviewed.code ?? 'search_privacy_blocked', `检索出站被隐私审查阻止：${(reviewed.findings ?? []).join('；') || reviewed.note || '本次载荷不外发'}`, 403)
            return provider.callPkulawSearch(reviewed.payload, { requestHeaders: callContext?.requestHeaders ?? requestHeadersSafe(ctx), signal, threadId: callContext?.threadId })
          },
          article: async (id, src, { signal, callContext } = {}) => provider.callPkulawArticle(id, src, { requestHeaders: callContext?.requestHeaders ?? requestHeadersSafe(ctx), signal, threadId: callContext?.threadId }),
        },
      })
    }
    return chainInstance
  }
  const providerStatus = () => provider.status(requestHeadersSafe(ctx)).catch((e) => ({ configured: false, reason: 'pkulaw_catalog_unavailable', message: `MCP 目录不可用：${e.message}` }))
  registerResearchProviderTools(ctx, { getChain, providerStatus })
}

function collectPayloadStrings(value, out = [], depth = 0) {
  if (out.length >= 512 || depth > 8) return out
  if (typeof value === 'string') { if (value) out.push(value.length > 65536 ? value.slice(0, 65536) : value) }
  else if (Array.isArray(value)) { for (const item of value) collectPayloadStrings(item, out, depth + 1) }
  else if (value && typeof value === 'object') { for (const item of Object.values(value)) collectPayloadStrings(item, out, depth + 1) }
  return out
}

export function mountSearchPrivacyReviewer() {
  registerPrivacyReviewer(async (payload) => {
    const base = process.env.JUSCITE_RUNTIME_URL
    if (!base) return { ok: false, code: 'search_privacy_reviewer_unavailable', findings: ['本机业务接口未接通'], note: 'fail-closed：无规则链不外发' }
    let snapshot
    try {
      const url = new URL(`${API_PREFIX.pluginApi}/api/juscite-workspace/privacy/rules`, base)
      if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('仅允许本机127.0.0.1')
      const headers = { accept: 'application/json', ...(process.env.JUSCITE_RUNTIME_TOKEN ? { authorization: `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}` } : {}) }
      const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) })
      snapshot = await response.json()
      if (!response.ok || snapshot?.ok !== true || snapshot?.schemaVersion !== 'custom-rules-v1') throw new Error(typeof snapshot?.error === 'string' ? snapshot.error : 'rules_unavailable')
    } catch (error) {
      return { ok: false, code: 'search_privacy_reviewer_unavailable', findings: [`脱敏规则链未就绪（${error instanceof Error ? error.message : String(error)}）`], note: 'fail-closed：规则链不可用不外发' }
    }
    const whitelist = new Set((Array.isArray(snapshot.whitelist) ? snapshot.whitelist : []).map(String))
    const blacklist = (Array.isArray(snapshot.blacklist) ? snapshot.blacklist : []).map(String).filter(Boolean)
    const compiled = []
    for (const rule of (Array.isArray(snapshot.rules) ? snapshot.rules : []).filter(r => r && r.enabled !== false && typeof r.pattern === 'string' && r.pattern)) {
      try { compiled.push({ id: String(rule.id ?? rule.label ?? 'rule'), pattern: new RegExp(rule.pattern) }) } catch { /* skip invalid regex */ }
    }
    const findings = new Set()
    for (const text of collectPayloadStrings(payload)) {
      if (whitelist.has(text)) continue
      for (const value of blacklist) if (text.includes(value)) findings.add('blacklist_hit')
      for (const rule of compiled) if (rule.pattern.test(text)) findings.add('rule:' + rule.id)
      if (findings.size >= 32) break
    }
    if (findings.size > 0) return { ok: false, code: 'search_privacy_blocked', findings: [...findings], note: '出站载荷命中脱敏黑名单/启用规则：本次不外发（命中值不回显）' }
    return { ok: true, revision: payloadRevisionOf(payload), note: '出站载荷已过现脱敏规则链复用审查（rules-only 确定性匹配）并绑定载荷 revision' }
  })
}
