/** P05-W06 legal consult RAG, deep research lifecycle, jurisdiction/rule-table, and federated context tools + read routes. */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { API_PREFIX } from './shared.js'
import { lawError, mirrorRequest, resolveMirror, requestHeadersSafe, listCatalogTools, mcpCall, resolveWorkspaceModule, loadJsonArray, saveJsonArray, registerReadRoute } from './runtime-bridge.js'
import { CASE_LIST_TOOL_NAMES, loadCaseResearchRuns, saveCaseResearchRuns } from './mount-case-research.js'
import { searchLaws, findDocumentByKey, readLawDetailArticles, citationGateFromRow, EFFECT_CODES } from '../law-reader.js'
import { reviewOutboundPayload } from '../search-privacy.js'
import { runCaseSearch } from '../case-search.js'
import { runLegalConsult, consultError } from '../research.js'
import { buildWebSearchQuery } from '../upstream/research-ref/fact-verification.mjs'
import { startDeepResearch, getDeepResearchStatus, getDeepResearchReport, cancelDeepResearch } from '../deep-research.js'
import { assembleLegalContext } from '../federated-context.mjs'
import { assembleJurisdictionContext, getJurisdictionProfile, listJurisdictions, buildRuleTable } from '../jurisdictions.js'

const deepResearchRunsFile = (dataDir) => join(dataDir, 'legal', 'deep-research-runs.json')
const loadDeepResearchRuns = () => loadJsonArray(deepResearchRunsFile(process.env.JUSCITE_DATA_DIR))
const saveDeepResearchRuns = (runs) => saveJsonArray(deepResearchRunsFile(process.env.JUSCITE_DATA_DIR), runs)
const consultDir = () => {
  const base = process.env.JUSCITE_DATA_DIR
  if (!base) throw lawError('law_storage_unavailable', '数据目录未配置（JUSCITE_DATA_DIR 缺失），咨询结果无法落盘', 503)
  return join(base, 'legal', 'consults')
}

async function requestLawSearch(ctx, { q, scope, limit }, { signal } = {}) {
  const params = new URLSearchParams({ q: String(q ?? ''), scope: String(scope ?? 'articles'), limit: String(Number(limit) || 5) })
  return mirrorRequest(`/v1/juscite.law.library/search?${params}`, requestHeadersSafe(ctx), { signal })
}

function buildConsultPorts(ctx) {
  const hdrs = () => requestHeadersSafe(ctx)
  return {
    statutes: {
      sourceId: 'local-law-mirror',
      async search({ query, asOf }) {
        const snap = await resolveMirror(hdrs()), result = await searchLaws(snap.root, { query, filters: { sxx: 'all' }, pageSize: 15 }), citations = []
        for (const hit of result.items.slice(0, 5)) {
          const row = await findDocumentByKey(snap.root, hit.WJBS)
          if (!row) continue
          const gate = citationGateFromRow(row, asOf ?? null), wjbs = (row.WJBS ?? '').trim()
          let article = null
          try { const detail = await readLawDetailArticles(snap.root, wjbs, { limit: 200 }); if (detail.articles.length) article = { articleNo: detail.articles[0].contentCode, snippet: detail.articles[0].text.slice(0, 160) } } catch { /* metadata only */ }
          citations.push({ route: 'statutes', sourceId: 'local-law-mirror', wjbs, title: row.BT ?? hit.BT, statusLabel: EFFECT_CODES[(row.SXX ?? '').trim()] ?? gate.status_label, inForceWindow: gate.in_force_window, unverifiedCurrent: gate.decision !== 'ALLOWED', legalAuthority: true, ...(article ?? {}) })
        }
        for (const hit of result.items.slice(5, 15)) citations.push({ route: 'statutes', sourceId: 'local-law-mirror', wjbs: hit.WJBS, title: hit.BT, statusLabel: hit.status, inForceWindow: 'unknown', unverifiedCurrent: true, legalAuthority: true })
        return { citations, applicableDate: asOf ?? null }
      },
    },
    cases: {
      sourceId: 'consult-case-sources',
      async search({ query, asOf, signal, threadId }) {
        const reviewed = await reviewOutboundPayload({ confirmed_terms: [query], ...(asOf ? { key_dates: [asOf] } : {}) })
        if (reviewed.status !== 'allowed') throw consultError(reviewed.code ?? 'search_privacy_blocked', '类案检索词未通过隐私审查', 403)
        signal?.throwIfAborted()
        const sources = (await listCatalogTools(hdrs())).filter((t) => CASE_LIST_TOOL_NAMES.has(t.toolName) && t.transport !== 'plugin').map((t) => ({ toolId: t.toolId, label: `${t.serverId}:${t.toolName}` }))
        signal?.throwIfAborted()
        const outcome = await runCaseSearch({ query, sources, signal }, {
          callSourceTool: async (toolId, callArgs, ownSignal) => { const r = await mcpCall(toolId, callArgs, { threadId, requestHeaders: hdrs(), signal: ownSignal, unauthorizedAsCode: true }); return { data: r.result, isError: r.isError === true, rawText: JSON.stringify(r.result ?? ''), callId: null } },
          allowedSourceTools: new Set(sources.map((s) => s.toolId)), loadRuns: loadCaseResearchRuns, saveRuns: saveCaseResearchRuns, newId: () => `cs_${randomUUID()}`,
        })
        if (outcome.status === 'failed') throw consultError('case_route_failed', outcome.failures.map((f) => f.message).join('；') || '类案路来源调用失败', 502)
        const citations = (outcome.cases ?? []).map((i) => ({ route: 'cases', sourceId: i.toolId ?? 'consult-case-sources', caseNumber: i.caseNumber ?? null, title: i.title ?? i.caseNumber ?? '类案命中', court: i.court ?? null, legalAuthority: true }))
        return { citations, applicableDate: asOf ?? null, ...(outcome.status === 'partial_results' ? { note: `类案路部分来源失败：${outcome.failures.map((f) => f.message).join('；')}` } : {}), ...(outcome.status === 'empty' ? { note: '类案路空命中：是本次来源与本次查询为空，不是世上无类案' } : {}) }
      },
    },
    web: {
      sourceId: 'web-search',
      async search({ query, signal, threadId, turnId }) {
        const reviewed = await reviewOutboundPayload({ confirmed_terms: [query] })
        if (reviewed.status !== 'allowed') throw consultError(reviewed.code ?? 'search_privacy_blocked', `网络路出站被隐私审查阻止：${(reviewed.findings ?? []).join('；') || reviewed.note || '本次载荷不外发'}`, 403)
        const { result } = await mcpCall('juscite-dsh/web_search', { query }, { signal, threadId, turnId, requestHeaders: hdrs(), unauthorizedAsCode: true })
        if (result?.error_code || typeof result?.content !== 'string' || !result.content.trim()) throw consultError(result?.error_code ?? 'web_route_unavailable', result?.error ?? '网络检索未返回可引用结果', 503)
        return { citations: [{ route: 'web', sourceId: 'web-search', title: 'web_search 公开网页结果（预算内）', text: String(result.content ?? ''), freshnessUnverified: true, legalAuthority: false }], applicableDate: null, note: '公开网页内容：时效未核、不具法律权威' }
      },
    },
  }
}

async function deepRetrieve(ctx, { domains, asOf, signal }) {
  signal?.throwIfAborted()
  const snap = await resolveMirror(requestHeadersSafe(ctx)), sources = []
  for (const domain of domains) {
    signal?.throwIfAborted()
    const result = await searchLaws(snap.root, { query: domain, filters: { sxx: 'all' }, pageSize: 10 })
    for (const hit of result.items.slice(0, 5)) {
      const row = await findDocumentByKey(snap.root, hit.WJBS)
      if (!row) continue
      const gate = citationGateFromRow(row, asOf ?? null), wjbs = (row.WJBS ?? '').trim()
      let excerpt = null, contentCode = null
      try { const d = await readLawDetailArticles(snap.root, wjbs, { limit: 200 }); if (d.articles.length) { contentCode = d.articles[0].contentCode; excerpt = d.articles[0].text.slice(0, 160) } } catch { /* metadata only */ }
      sources.push({ sourceId: `local-law-mirror:${wjbs}`, ok: true, title: row.BT ?? hit.BT, wjbs, ...(contentCode ? { contentCode } : {}), ...(excerpt ? { excerpt } : {}), ...(asOf ? { applicableDate: asOf } : {}), effectivity: { statusLabel: EFFECT_CODES[(row.SXX ?? '').trim()] ?? gate.status_label, inForceWindow: gate.in_force_window, decision: gate.decision } })
    }
  }
  return { sources, requiredSourceIds: [] }
}

function registerConsultAndDeepTools(ctx, { consultPorts, resolveRecordStore, deepPorts, readThreadRun }) {
  ctx.tools.register(defineTool({
    name: 'legal_consult',
    description: '法律咨询 RAG 编排链（门控→三路并行→生成→卡片）：按已选案件行为时点查适用法（法条路不默认排掉已废止历史法，效力窗口逐条签注）；类案路走专用案例源；网络路先过新鲜度路由（仅附件/显式不联网=零出站）再经隐私审查与现 web_search 档位。每路保来源ID/适用日期/成败；缺一路远端源仍用本地材料草拟并明列未取得源；同一材料引用按引用键去重；取消真实中止在途子请求；top15/5 是初始显示/预算不是全量核查完成证据。',
    parameters: { question: { type: 'string', required: true, description: '咨询问题（可信用户任务文本；新鲜度路由只看它）。' }, case_id: { type: 'string', description: '已选案件 id（行为时点归属）。' }, attachments_only: { type: 'boolean', description: '仅附件模式，关闭三路检索。' }, confirmed_search_terms: { type: 'array', description: '律师已确认可提交隐私审查的检索词。', items: { type: 'string' } }, as_of: { type: 'string', description: '案件行为时点 YYYYMMDD/YYYY-MM-DD（透传法条路与类案路）。' }, sources: { type: 'array', description: '每路来源指定 [{route,sourceId}]；缺省用链路默认源。', items: { type: 'object', additionalProperties: true } } },
    policy: 'on-request',
    async execute(args, exec) {
      const confirmedTerms = () => { const t = (args?.confirmed_search_terms ?? []).map((s) => s.trim()).filter(Boolean).join(' '); if (!t) throw consultError('search_terms_confirmation_required', '外部检索需要律师确认检索词', 403); return t }
      const result = await runLegalConsult({ question: args?.question, caseId: args?.case_id, asOf: args?.as_of, sources: args?.sources, signal: exec?.signal, attachmentsOnly: args?.attachments_only }, { ...consultPorts, web: { ...consultPorts.web, search: (i) => consultPorts.web.search({ ...i, query: buildWebSearchQuery(confirmedTerms()), threadId: exec?.threadId, turnId: exec?.turnId }) }, cases: { ...consultPorts.cases, search: (i) => consultPorts.cases.search({ ...i, query: confirmedTerms(), threadId: exec?.threadId }) } })
      let recordError = null, recordId = null
      try {
        const records = await resolveRecordStore(), created = records.createResearchRecord({ kind: 'legal_consult', asOf: result.asOf }, result.caseId ?? '')
        recordId = created.id
        records.appendResearchEvent(created.id, { kind: 'consult_fanout', routes: result.routes.map(({ route, sourceId, ok }) => ({ route, sourceId, ok })), citationCount: result.citations.length, missingSources: result.missingSources.map(({ route, sourceId }) => ({ route, sourceId })) })
      } catch (e) { recordError = String(e?.message ?? e) }
      const consultId = `lc_${randomUUID()}`, dir = consultDir()
      mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${consultId}.json`), JSON.stringify({ id: consultId, createdAt: new Date().toISOString(), ...result }), 'utf8')
      return { ok: true, consultId, question: result.question, caseId: result.caseId, asOf: result.asOf, webRequired: result.webRequired, routes: result.routes, citations: result.citations, missingSources: result.missingSources, draft: result.draft, researchRecordId: recordId, ...(recordError ? { recordError } : {}), consultQuery: `${API_PREFIX.legal}/consults?id=${encodeURIComponent(consultId)}` }
    },
    presentCall: () => ({ card: 'generic', title: '法律咨询编排', kind: 'read' }),
  }))
  const deepSpecs = [
    ['legal_research_start', '发起本地深度研究任务（start）：未给司法辖区先问辖区不建任务；最多三域；14 类问题（原文/单件摘要/统计/计算/预测/起草/人物查询/未覆盖域/超三域/布尔/执行/穷举结果/案由/穷举事实）命中即改走现有适用入口不建研究任务；同会话续问带原 run_id 追加新报告版本，原稿不覆盖。', { question: { type: 'string', required: true, description: '研究问题（自然语言框定）。' }, jurisdiction: { type: 'string', description: '司法辖区；未给不建任务。' }, as_of: { type: 'string', description: '研究时点 YYYYMMDD/YYYY-MM-DD。' }, domains: { type: 'array', required: true, description: '研究域（1-3 个）。', items: { type: 'string' } }, run_id: { type: 'string', description: '续问：原研究任务 run id。' } }, 'on-request', '发起深度研究', 'other', async (args, exec) => ({ ok: true, ...(await startDeepResearch({ question: args?.question, jurisdiction: args?.jurisdiction, asOf: args?.as_of, domains: args?.domains, runId: args?.run_id, signal: exec?.signal, threadId: exec?.threadId }, { ...deepPorts(), retrieve: (q) => deepRetrieve(ctx, q) })) })],
    ['legal_research_status', '读取深度研究任务状态：阶段、已取得来源计数与清单；断网与无命中分开显示。', { run_id: { type: 'string', required: true, description: '研究任务 run id。' } }, 'auto', '深度研究状态', 'read', async (args, exec) => ({ ok: true, ...getDeepResearchStatus(readThreadRun(args, exec), deepPorts()) })],
    ['legal_research_report', '读取深度研究报告：仅成功终态发布（带法源/时点/条款原文锚点）；续问历史报告按 version 回读，原稿不覆盖；取消/失败/未完成不返回报告（具名原因）。', { run_id: { type: 'string', required: true, description: '研究任务 run id。' }, version: { type: 'integer', description: '报告版本号；缺省=最新版。' } }, 'auto', '深度研究报告', 'read', async (args, exec) => { const v = typeof args?.version === 'number' && Number.isSafeInteger(args.version) ? args.version : undefined; return { ok: true, ...getDeepResearchReport(readThreadRun(args, exec), deepPorts(), v === undefined ? {} : { version: v }) } }],
    ['legal_research_cancel', '取消深度研究任务：真实中断在途检索并丢弃草稿；取消后无报告。', { run_id: { type: 'string', required: true, description: '研究任务 run id。' } }, 'on-request', '取消深度研究', 'other', async (args, exec) => ({ ok: true, ...cancelDeepResearch(readThreadRun(args, exec), deepPorts()) })],
  ]
  for (const [name, description, parameters, policy, title, kind, execute] of deepSpecs) {
    ctx.tools.register(defineTool({ name, description, parameters, policy, execute, presentCall: () => ({ card: 'generic', title, kind }) }))
  }
}

function registerJurisdictionAndContextTools(ctx) {
  const hdrs = () => requestHeadersSafe(ctx)
  const scopeFields = { caseId: { type: 'string', description: '案件 ID；省略 codes 时读取该案显式法域。' }, codes: { type: 'array', items: { type: 'string' }, description: '仅限本次人工选定的法域代码。' }, assumptions: { type: 'array', items: { type: 'string' }, description: '逐条法域假设（含无资料包法域），不从城市推断。' }, summary: { type: 'string', description: '材料摘要，不作为权威正文。' } }
  const scopeOf = (args, signal) => assembleJurisdictionContext(args, id => mirrorRequest(`${API_PREFIX.pluginApi}/api/juscite-cases/asset-bindings?assetType=jurisdiction&caseId=${encodeURIComponent(id)}`, hdrs(), { signal }))
  ctx.tools.register(defineTool({ name: 'jurisdiction_list', description: '本机法域资料目录，非准据法认定。', parameters: {}, policy: 'auto', execute: async () => ({ packs: listJurisdictions() }) }))
  ctx.tools.register(defineTool({ name: 'jurisdiction_get', description: '只读所选法域的分层权威与引用资料，待核。', policy: 'auto', parameters: { code: { type: 'string', required: true, description: '法域代码' } }, execute: async args => getJurisdictionProfile(args.code) }))
  ctx.tools.register(defineTool({
    name: 'rule_table_run', description: '在当前侧会话先不传 rows 获取单主题四层采集指令，按指令加载技能、读取原文后同回合提交 rows，存为文书版本。', policy: 'on-request',
    parameters: { ...scopeFields, caseId: { ...scopeFields.caseId, required: true }, court: { type: 'string', required: true, description: '法院、法官和提交事项标识' }, topic: { type: 'string', required: true, description: '单主题，如 AI、期限、字数' }, rows: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '逐行提交采集结果，字段见首次调用。' } },
    async execute(args, exec) {
      const result = await buildRuleTable(args, await scopeOf(args, exec.signal), async () => (await mirrorRequest('/v1/threads/' + encodeURIComponent(exec.threadId), hdrs(), { signal: exec.signal })).turns.find(t => t.id === exec.turnId)?.items ?? [])
      return result.rows ? mirrorRequest(`${API_PREFIX.pluginApi}/api/juscite-docs/rule-tables/run`, hdrs(), { body: result, signal: exec.signal }) : result
    },
  }))
  ctx.tools.register(defineTool({ name: 'rule_table_diff', description: '逐行比较同一规则表家族的两个归档版本及运行日期。', policy: 'on-request', parameters: { familyId: { type: 'string', required: true, description: '文书家族 ID' }, runA: { type: 'integer', required: true, description: '旧版' }, runB: { type: 'integer', required: true, description: '新版' } }, execute: async (body, exec) => mirrorRequest(`${API_PREFIX.pluginApi}/api/juscite-docs/rule-tables/diff`, hdrs(), { body, signal: exec.signal }) }))
  ctx.tools.register(defineTool({
    name: 'legal_context_assemble',
    description: '联邦法律上下文三分区（official/user_private/agent_interpretation）只读组装：仅 confirm_no_case_data 严格布尔 true 才可请求（缺省/false/字符串 true 全拒且请求计数为零）；official 栏走现镜像检索面只用 articles 数组（empty 不被 items 冒充；镜像不可达=unavailable 不等同 empty）；user_private 默认 disabled（明确请求=unavailable 说明私库未取）；解释栏默认 disabled，启用时只接用户选定、有原解释来源定位的本机解释结果，逐条 agent_derived、legal_authority=false；分栏前后不做交叉替换，不合并排名。',
    parameters: { ...scopeFields, query: { type: 'string', required: true, description: '检索问句（仅本机镜像 official 栏使用，不送云不写研究记录）。' }, limit: { type: 'integer', description: '每分区条数上限（至多 5）。' }, confirm_no_case_data: { type: 'boolean', required: true, description: '无案情数据确认：必须布尔严格 true（字符串 true 拒绝）。' }, include_private: { type: 'boolean', description: 'true=请求私库栏（将得到 unavailable 说明）。' }, include_agent_interpretation: { type: 'boolean', description: 'true=启用解释栏（须随选 selected_interpretations）。' }, selected_interpretations: { type: 'array', description: '用户选定解释 [{sourceRef,text?,title?}]；sourceRef=原解释来源定位，缺定位拒收。', items: { type: 'object', additionalProperties: true } } },
    policy: 'on-request',
    async execute(args, exec) {
      const scope = args?.confirm_no_case_data === true && args.query?.trim() ? await scopeOf(args, exec.signal) : null
      const context = await assembleLegalContext({ query: args?.query, limit: args?.limit, confirm_no_case_data: args?.confirm_no_case_data, include_private: args?.include_private, include_agent_interpretation: args?.include_agent_interpretation, selectedInterpretations: args?.selected_interpretations }, (q, o) => requestLawSearch(ctx, q, o))
      if (scope) context.partitions.official = { scope, ...context.partitions.official }
      return context
    },
    presentCall: () => ({ card: 'generic', title: '三分区上下文组装', kind: 'read' }),
  }))
}

export function mountLegalResearch(ctx) {
  const dataDir = process.env.JUSCITE_DATA_DIR
  if (!dataDir) throw lawError('law_storage_unavailable', '数据目录未配置（JUSCITE_DATA_DIR 缺失），法律研究编排无法落盘', 503)
  let recordStorePromise = null
  const resolveRecordStore = () => {
    recordStorePromise ??= resolveWorkspaceModule(dataDir, 'research-record.js', 'research_record_unavailable', 'workspace 研究记录模块不可用（workspace 插件未挂载或未拷贝 research-record.js）')
      .then((m) => m.createResearchRecordStore({ dataDir })).catch((e) => { recordStorePromise = null; throw e })
    return recordStorePromise
  }
  const deepPorts = () => ({ loadRuns: loadDeepResearchRuns, saveRuns: saveDeepResearchRuns, now: () => new Date().toISOString() })
  const readThreadRun = (args, exec) => {
    const id = String(args?.run_id ?? '')
    if (!exec?.threadId || !loadDeepResearchRuns().some((r) => r.runId === id && r.threadId === exec.threadId)) throw lawError('not_found', '当前会话没有该研究任务', 404)
    return id
  }
  registerConsultAndDeepTools(ctx, { consultPorts: buildConsultPorts(ctx), resolveRecordStore, deepPorts, readThreadRun })
  registerJurisdictionAndContextTools(ctx)
  registerReadRoute(ctx, `${API_PREFIX.legal}/jurisdictions`, () => ({ packs: listJurisdictions() }), 'legal_research_read_failed')
  registerReadRoute(ctx, `${API_PREFIX.legal}/consults`, (q) => {
    if ([...q.keys()].some((k) => k !== 'id' || q.getAll(k).length !== 1)) throw lawError('consult_query_invalid', '咨询读取只接受单一 id 参数', 400)
    const id = q.get('id')
    if (!id || !/^lc_[A-Za-z0-9-]+$/.test(id)) throw lawError('validation_error', '咨询 id 形态非法（lc_…）', 400)
    let raw; try { raw = readFileSync(join(consultDir(), `${id}.json`), 'utf8') } catch { throw lawError('not_found', `未找到该咨询结果（可能未生成或已清理）：${id}`, 404) }
    return { ok: true, consult: JSON.parse(raw) }
  }, 'legal_research_read_failed')
  registerReadRoute(ctx, `${API_PREFIX.legal}/research-runs`, (q) => {
    if ([...q.keys()].some((k) => !['id', 'version', 'token'].includes(k) || q.getAll(k).length !== 1)) throw lawError('research_run_query_invalid', '研究读取只接受 id、token 与可选 version', 400)
    const id = q.get('id')
    if (!id || !/^dr_[A-Za-z0-9-]+$/.test(id)) throw lawError('validation_error', '研究任务 id 形态非法（dr_…）', 400)
    const run = loadDeepResearchRuns().find((i) => i.runId === id)
    if (!run?.readToken || q.get('token') !== run.readToken) throw lawError('not_found', '未找到该研究任务', 404)
    if (run.status !== 'completed') throw lawError('report_unavailable', run.status === 'cancelled' ? '任务已取消：无报告' : `任务未完成（${run.status}）：仅成功终态发布报告`, 409)
    const vRaw = q.get('version'), v = vRaw === null ? undefined : Number(vRaw)
    if (vRaw !== null && (!Number.isSafeInteger(v) || v < 1)) throw lawError('validation_error', `version 须为正整数，收到：${vRaw}`, 400)
    const report = getDeepResearchReport(id, deepPorts(), v === undefined ? {} : { version: v })
    return { ok: true, run: { runId: run.runId, question: run.question, jurisdiction: run.jurisdiction, asOf: run.asOf, domains: run.domains, status: run.status }, report }
  }, 'legal_research_read_failed')
}
