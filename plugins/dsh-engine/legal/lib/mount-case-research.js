/** P05-W04 case research tools, party/judge/company research, and weike optional worker. */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { lawError, mirrorRequest, requestHeadersSafe, listCatalogTools, listEndpointTools, mcpCall, loadJsonArray, saveJsonArray } from './runtime-bridge.js'
import { mountCaseMap } from '../case-map-routes.js'
import { collectCaseEvidence } from '../case-source-guard.js'
import { runCaseSearch, confirmNoResults, loadCaseSearchRuns, saveCaseSearchRuns } from '../case-search.js'
import { runCaseResearch, caseResearchStatus, collectFeedback } from '../case-research.js'
import { runOpponentCaseResearch, runJudgeCaseResearch, runOpposingCompanyResearch } from '../research-parties.js'

export const CASE_SOURCE_TOOL_NAMES = new Set(['yuandian_search_judicial_cases', 'search_cases_by_keyword', 'yuandian_get_case_detail', 'yuandian_rh_case_details'])
export const CASE_LIST_TOOL_NAMES = new Set(['yuandian_search_judicial_cases', 'search_cases_by_keyword'])
const COMPANY_PRIMARY_TOOL_NAMES = new Set(['yuandian_search_companies', 'yuandian_get_company_basic_profile', 'yuandian_get_company_litigation_statistics', 'yuandian_list_company_litigation_document_summaries', 'yuandian_list_company_judicial_enforcement_records', 'yuandian_list_company_judgment_defaulter_records'])
const WEIKE_CLI_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'weike_cli.py')

export const caseResearchRunsFile = (dataDir) => join(dataDir, 'legal', 'case-research-runs.json')
export const loadCaseResearchRuns = () => loadJsonArray(caseResearchRunsFile(process.env.JUSCITE_DATA_DIR))
export const saveCaseResearchRuns = (runs) => saveJsonArray(caseResearchRunsFile(process.env.JUSCITE_DATA_DIR), runs)

function createWeikeBranch() {
  const cache = new Map()
  const endpoint = () => (process.env.WEIKE_SESSION_ENDPOINT ?? '').trim()
  const launcher = () => {
    if (cache.has('interpreter')) return cache.get('interpreter')
    const candidates = [], supplied = process.env.JUSCITE_OFFICE_PYTHON
    if (supplied && existsSync(supplied)) candidates.push({ command: supplied, prefix: supplied.toLowerCase().endsWith('py') ? ['-3'] : [] })
    for (let dir = dirname(WEIKE_CLI_PATH), level = 0; level < 9; level++) {
      const managed = join(dir, 'packaging', 'assets-src', 'office-runtime', 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
      if (existsSync(managed)) candidates.push({ command: managed, prefix: [] })
      if (dirname(dir) === dir) break
      dir = dirname(dir)
    }
    candidates.push(process.platform === 'win32' ? { command: 'py', prefix: ['-3'] } : { command: 'python3', prefix: [] })
    cache.set('interpreter', candidates[0])
    return candidates[0]
  }
  return {
    endpoint,
    run(request, { signal, timeoutMs = 120_000 } = {}) {
      if (!endpoint()) return Promise.resolve({ ok: false, kind: 'weike_endpoint_not_configured', error: '未配置受管浏览器端点（browserSessionEndpoint），weike DOM 分支具名不可用' })
      const interp = launcher()
      return new Promise((resolve, reject) => {
        const child = spawn(interp.command, [...interp.prefix, WEIKE_CLI_PATH], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, WEIKE_SESSION_ENDPOINT: endpoint(), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' } })
        const abort = () => child.kill(), timer = setTimeout(abort, timeoutMs)
        if (signal?.aborted) abort()
        signal?.addEventListener('abort', abort, { once: true })
        const chunks = []; let stderrText = ''
        child.stdout.on('data', (c) => chunks.push(c)); child.stderr.on('data', (c) => { stderrText = `${stderrText}${c}`.slice(-4000) })
        child.once('error', (e) => { clearTimeout(timer); reject(lawError('weike_worker_unavailable', `weike worker 无法启动：${e.message}`, 503)) })
        child.once('close', (code) => {
          clearTimeout(timer); signal?.removeEventListener('abort', abort)
          const text = Buffer.concat(chunks).toString('utf8').trim()
          if (!text) return reject(lawError('weike_worker_invalid_response', `weike worker 无输出（exit ${code}）${stderrText ? `：${stderrText.split('\n')[0]}` : ''}`, 502))
          try { resolve(JSON.parse(text)) } catch { reject(lawError('weike_worker_invalid_response', 'weike worker 输出不是合法 JSON', 502)) }
        })
        child.stdin.on('error', () => {}); child.stdin.end(`${JSON.stringify(request)}\n`)
      })
    },
  }
}

async function resolvePartyBindings(requestHeaders) {
  const tools = await listCatalogTools(requestHeaders), byServer = new Map()
  for (const t of tools) { if (t.transport === 'plugin') continue; if (!byServer.has(t.serverId)) byServer.set(t.serverId, new Set()); byServer.get(t.serverId).add(t.toolName) }
  const party = []
  for (const [serverId, names] of byServer) {
    if (names.has('yuandian_search_judicial_cases')) party.push({ connectorId: serverId, slug: 'yuandian-case', displayName: serverId, listTool: 'yuandian_search_judicial_cases', ...(names.has('yuandian_get_case_detail') ? { detailTool: 'yuandian_get_case_detail' } : {}) })
    else if (names.has('search_cases_by_keyword')) party.push({ connectorId: serverId, slug: 'pkulaw-case-keyword', displayName: serverId, listTool: 'search_cases_by_keyword' })
  }
  const companyServer = [...byServer.entries()].find(([, n]) => [...COMPANY_PRIMARY_TOOL_NAMES].every((k) => n.has(k)))
  const detailServer = [...byServer.entries()].find(([, n]) => n.has('yuandian_get_case_detail'))
  return { party, company: companyServer ? { connectorId: companyServer[0], displayName: companyServer[0], tools: companyServer[1] } : null, caseDetail: detailServer ? { connectorId: detailServer[0], displayName: detailServer[0], tools: detailServer[1] } : null }
}

async function getTurnToolResults(ctx, threadId, turnId) {
  if (!threadId || !turnId) return []
  const hdrs = requestHeadersSafe(ctx)
  const [detail, tools] = await Promise.all([mirrorRequest(`/v1/threads/${encodeURIComponent(threadId)}`, hdrs).catch(() => null), listCatalogTools(hdrs).catch(() => [])])
  const nameToId = new Map(tools.map((t) => [t.toolName, t.toolId]))
  const turn = (Array.isArray(detail?.turns) ? detail.turns : []).find((t) => t?.id === turnId)
  return !Array.isArray(turn?.items) ? [] : turn.items.filter((i) => i?.kind === 'tool_result').map((i) => ({ callId: i.callId ?? null, toolId: i.toolId ?? nameToId.get(i.toolName ?? '') ?? null, toolName: i.toolName ?? null, text: typeof i.output === 'string' ? i.output : i.output == null ? '' : JSON.stringify(i.output) }))
}

function registerCaseResearchTools(ctx, { dataDir, configuredCaseSources, getTurnResults, weikeBranch }) {
  const hdrs = () => requestHeadersSafe(ctx)
  const scoreModelPort = async () => ({ ok: false, reason: 'response_schema_unavailable: DSH-SCHEMA-PAYLOAD-02 实装前不做无 schema 猜分' })
  const callPartyTool = (exec) => async (binding, toolName, callArgs, signal) => {
    const tools = await listEndpointTools(binding.connectorId, hdrs()).catch(() => [])
    const rec = tools.find((t) => t.toolId === toolName || t.name === toolName)
    const result = await mcpCall(rec?.toolId ?? toolName, callArgs, { threadId: exec?.threadId, requestHeaders: hdrs(), signal: signal ?? exec?.signal, unauthorizedAsCode: true })
    return { data: result.result, isError: result.isError === true, rawText: JSON.stringify(result.result ?? ''), callId: exec?.callId ?? null }
  }
  const makeCallSource = (exec) => async (toolId, callArgs, signal) => {
    const result = await mcpCall(toolId, callArgs, { threadId: exec?.threadId, requestHeaders: hdrs(), signal, unauthorizedAsCode: true })
    return { data: result.result, isError: result.isError === true, rawText: JSON.stringify(result.result ?? ''), callId: exec?.callId ?? null }
  }
  const specs = [
    ['case_search', '类案检索（专用案例工具，fail-closed）：只调现 MCP 目录已配置的司法案例源；无案号的响应一律记 nonCaseItems 不伪案例；401/授权失败/断网具名不当零命中；空结果落同操作 ID 结果记录（case-search-runs.json）——同 run 重投不再实际检索，改条件后旧确认拒绝（revision_mismatch）；无结果=本次来源与查询空，不是世上无类案。', { query: { type: 'string', required: true, description: '检索词（本案查询）。' }, sources: { type: 'array', description: '想用的案例源 [{toolId,label}]；缺省=目录里全部已配置案例源。', items: { type: 'object', additionalProperties: true } }, run_id: { type: 'string', description: '重投时给原 run id：同版本复用已存结果，不再实际检索。' }, confirm_no_results: { type: 'boolean', description: 'true=对 run_id+query_revision 做空结果人工确认（同操作 ID 落结果记录）。' }, query_revision: { type: 'string', description: 'confirm_no_results=true 时必带：确认绑定的查询版本。' } }, 'on-request', '类案检索', 'read', async (args, exec) => {
      if (args?.confirm_no_results === true) return confirmNoResults(String(args?.run_id ?? ''), String(args?.query_revision ?? ''), { loadRuns: () => loadCaseSearchRuns(dataDir), saveRuns: (r) => saveCaseSearchRuns(dataDir, r) })
      const list = (await configuredCaseSources()).filter((s) => CASE_LIST_TOOL_NAMES.has(s.toolName))
      const normalized = (Array.isArray(args?.sources) ? args.sources : list).map((s) => (typeof s === 'string' ? { toolId: s } : s)).filter((s) => s?.toolId)
      return runCaseSearch({ query: args?.query, sources: normalized, runId: args?.run_id || undefined, signal: exec?.signal }, { callSourceTool: makeCallSource(exec), allowedSourceTools: new Set(list.map((s) => s.toolId)), loadRuns: () => loadCaseSearchRuns(dataDir), saveRuns: (r) => saveCaseSearchRuns(dataDir, r), newId: () => `cs_${randomUUID()}` })
    }],
    ['case_research_run', '类案检索引擎（A1301）：主查询先、候选不足再扩展、伪相关反馈最多原配置次数；每条 query 保 {来源,候选数,扫描数,命中数} trace 与预算；六项混分如实名（bm25_proxy/char_vector，无 embedding 不标 sem）；结构化评分走 responseSchema，未实装前具名 unverified 不猜分；报告收口一律过 applyCaseRefsSourceGuard（假案号/仅 case_list/网页案号卡去除并计数）；界面标启发式排序，非类案成立/法律正确。', { query: { type: 'string', required: true, description: '本案主查询词。' }, case_summary: { type: 'string', description: '本案摘要（进 query；候选自身标题/摘要不进 query）。' }, case_id: { type: 'string', description: '案件 id（反馈与报告归属）。' }, court: { type: 'string', description: '律师指定法院（强条件，扩展查询不静默改写）。' }, cause_of_action: { type: 'string', description: '律师指定案由（强条件）。' }, time_range: { type: 'string', description: '律师指定时间范围（强条件）。' }, sources: { type: 'array', description: '案例源子集 [{toolId,label}]；缺省=全部已配置案例源。', items: { type: 'object', additionalProperties: true } }, expansion_queries: { type: 'array', description: '扩展查询候选（模型推断案由/同义词；只作候选展示）。', items: { type: 'string' } }, feedback_term_weights: { type: 'object', additionalProperties: true, description: '上轮反馈调权（明示范围传入；缺省=默认权重）。' }, run_id: { type: 'string', description: '断点续跑 run id（重启恢复）。' } }, 'on-request', '类案检索编排', 'read', async (args, exec) => {
      const all = await configuredCaseSources(), list = all.filter((s) => CASE_LIST_TOOL_NAMES.has(s.toolName))
      const normalized = (Array.isArray(args?.sources) ? args.sources : list).map((s) => (typeof s === 'string' ? { toolId: s } : s)).filter((s) => s?.toolId)
      return runCaseResearch({ query: args?.query, caseSummary: args?.case_summary, caseId: args?.case_id, court: args?.court, causeOfAction: args?.cause_of_action, timeRange: args?.time_range, sources: normalized, expansionQueries: args?.expansion_queries, feedbackTermWeights: args?.feedback_term_weights, runId: args?.run_id || undefined, threadId: exec?.threadId, turnId: exec?.turnId, signal: exec?.signal }, { callSourceTool: makeCallSource(exec), allowedSourceTools: new Set(list.map((s) => s.toolId)), loadRuns: loadCaseResearchRuns, saveRuns: saveCaseResearchRuns, newId: () => `cr_${randomUUID()}`, scoreModel: scoreModelPort, reviewModel: scoreModelPort, guard: { buildEvidence: async (tid, turnId) => collectCaseEvidence(await getTurnResults(tid, turnId), new Set(all.filter((s) => CASE_SOURCE_TOOL_NAMES.has(s.toolName)).map((s) => s.toolId))) }, weike: weikeBranch })
    }],
    ['case_research_status', '读取类案检索 run 状态与每条 query trace（重启恢复：run 状态与 trace 重开一致）。', { run_id: { type: 'string', required: true, description: 'run id。' } }, 'auto', '类案检索状态', 'read', async (args) => caseResearchStatus(String(args?.run_id ?? ''), { loadRuns: loadCaseResearchRuns })],
    ['case_research_feedback', '保存律师对候选类案的反馈标签（hit_true/hit_false/missed_case）：同 case/source/query-run 一条记录，重复点击更新同条不累加；权重变动只作用于后续 run 的明示范围（feedback_term_weights），默认配置可回退，不全局跨事项污染。', { case_id: { type: 'string', required: true, description: '案件 id。' }, source_id: { type: 'string', required: true, description: '来源 id（数据源）。' }, run_id: { type: 'string', required: true, description: 'query-run id。' }, doc_id: { type: 'string', required: true, description: '候选文档 id。' }, label: { type: 'string', required: true, description: "标签：'hit_true'（相关）/ 'hit_false'（误报）/ 'missed_case'（漏案）。" } }, 'on-request', '类案反馈', 'other', async (args) => collectFeedback({ caseId: args?.case_id, sourceId: args?.source_id, runId: args?.run_id, docId: args?.doc_id, label: args?.label }, { dataDir })],
    ['opponent_research', '对手公开文书研究（A0356）：律师分支按姓名+律所双字段硬前置（同名不同律所剔除/同所另一律师 firm-only/当事人同名剔除）；企业分支走法定全称+统一社会信用代码（18 字符只是格式校验，多码要求明确身份）；源调用只走现 MCP 真实工具并引用真实 callId；coverage/fetched/verified/omitted 对账，缺连接器/授权/配额/详读不足各具名；报告标公开样本范围，不当胜率/预测。', { counsel_name: { type: 'string', description: '对方律师姓名（律师分支必填，与 law_firm 双字段齐备才发起检索）。' }, law_firm: { type: 'string', description: '对方律所名称或关键词（律师分支必填）。' }, company_name: { type: 'string', description: '对方企业法定全称（企业分支入口；给了它就走企业分支）。' }, uscc: { type: 'string', description: '已知统一社会信用代码（企业分支多码时用于明确身份）。' }, court_name: { type: 'string', description: '本项目法院（可选）。' }, judge_name: { type: 'string', description: '承办法官（可选，法院相遇核真用）。' }, cause_of_action: { type: 'string', description: '本案案由（可选）。' } }, 'on-request', '对手研究', 'read', async (args, exec) => {
      const bindings = await resolvePartyBindings(hdrs()), callTool = callPartyTool(exec)
      return args?.company_name
        ? runOpposingCompanyResearch({ companyName: String(args.company_name ?? ''), uscc: args?.uscc, bindings: { company: bindings.company, ...(bindings.caseDetail ? { caseDetail: bindings.caseDetail } : {}) }, callTool, signal: exec?.signal })
        : runOpponentCaseResearch({ counselName: String(args?.counsel_name ?? ''), lawFirm: String(args?.law_firm ?? ''), courtName: args?.court_name, judgeName: args?.judge_name, causeOfAction: args?.cause_of_action, bindings: bindings.party, callTool, signal: exec?.signal })
    }],
    ['judge_research', '法官公开文书研究（A0403）：逐条核验审判人员后归纳——同名书记员/非审判角色/未详读拒入；合议庭不归因个人意志（panel 标注）；裁定与判决分开（pool）；reasoning 只取详情 court_reasoning 字段（excerptKind=court_reasoning），取不到保 excerptKind=header 不做裁判理由归纳；coverage 带 fetched/verified/omitted 对账与预算状态；取消立即停止，不产生新卡不遗留半截报告。', { judge_name: { type: 'string', required: true, description: '承办法官姓名。' }, court_name: { type: 'string', required: true, description: '法院名称。' }, cause_of_action: { type: 'string', description: '本案案由（同案由层/本院口径层需要）。' } }, 'on-request', '法官研究', 'read', async (args, exec) => {
      const bindings = await resolvePartyBindings(hdrs())
      return runJudgeCaseResearch({ judgeName: String(args?.judge_name ?? ''), courtName: String(args?.court_name ?? ''), causeOfAction: args?.cause_of_action, bindings: bindings.party, callTool: callPartyTool(exec), signal: exec?.signal })
    }],
  ]
  for (const [name, description, parameters, policy, title, kind, execute] of specs) {
    ctx.tools.register(defineTool({ name, description, parameters, policy, execute, presentCall: () => ({ card: 'generic', title, kind }) }))
  }
}

export function mountCaseResearch(ctx) {
  const dataDir = process.env.JUSCITE_DATA_DIR
  if (!dataDir) throw lawError('law_storage_unavailable', '数据目录未配置（JUSCITE_DATA_DIR 缺失），类案检索无法落盘', 503)
  const configuredCaseSources = async () => (await listCatalogTools(requestHeadersSafe(ctx)))
    .filter((t) => (CASE_SOURCE_TOOL_NAMES.has(t.toolName) || COMPANY_PRIMARY_TOOL_NAMES.has(t.toolName)) && t.transport !== 'plugin')
    .map((t) => ({ toolId: t.toolId, serverId: t.serverId, toolName: t.toolName, label: `${t.serverId}:${t.toolName}` }))
  const getTurnResults = (tid, turnId) => getTurnToolResults(ctx, tid, turnId)
  mountCaseMap(ctx, defineTool, { getTurnToolResults: getTurnResults, configuredCaseSources })
  registerCaseResearchTools(ctx, { dataDir, configuredCaseSources, getTurnResults, weikeBranch: createWeikeBranch() })
}
