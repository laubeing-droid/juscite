/** P05-W01 statute lookup, five-step verification, document check, citation verify, and authorities mount. */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { API_PREFIX, DATE8_RE } from './shared.js'
import { lawError, mirrorRequest, resolveMirror, requestHeadersSafe, listEndpointTools, mcpCall, registerReadRoute } from './runtime-bridge.js'
import { searchLaws, findDocumentByKey, readLawDetailArticles, citationGateFromRow, EFFECT_CODES } from '../law-reader.js'
import { runVerificationTask, buildStatusPayload, normalizeVerificationInput } from '../verify/lawVerificationService.shared.js'
import { extractLawReferences } from '../verify/lawReferenceExtractor.shared.js'
import { resolveExternalArticleLookup, createArticleLookupCache, parseExternalSearchResult, candidateBindingsForMode, buildExternalSearchInput, normalizeLawName, lawArticleKey, ARTICLE_LOOKUP_TIMEOUT_MS } from '../article-lookup.js'
import { verifyCitation, verifyBatch } from '../citation-verify.js'
import { normalizeEffectiveStatus } from '../sources.js'
import { mountAuthorities } from '../authorities.js'

const foldAsOf = (value) => {
  if (typeof value !== 'string' || value.trim() === '') return null
  const folded = value.trim().replaceAll('-', '')
  if (!DATE8_RE.test(folded)) throw lawError('validation_error', `asOf 须为 YYYYMMDD 或 YYYY-MM-DD，收到：${value}`, 400)
  return folded
}
const statuteCheckDir = () => {
  const base = process.env.JUSCITE_DATA_DIR
  if (!base) throw lawError('law_storage_unavailable', '数据目录未配置（JUSCITE_DATA_DIR 缺失），核验报告无法落盘', 503)
  return join(base, 'legal', 'statute-checks')
}
const lookupTimeoutMs = () => { const p = Number.parseInt(process.env.JUSCITE_LAW_LOOKUP_TIMEOUT_MS ?? '', 10); return Number.isFinite(p) && p >= 1000 ? p : ARTICLE_LOOKUP_TIMEOUT_MS }
const docHitOf = (row) => ({ title: row.BT ?? '', bbbs: (row.WJBS ?? '').trim(), effectiveStatusLabel: EFFECT_CODES[(row.SXX ?? '').trim()] ?? '', promulgationDate: row.GBRQ ?? '', effectiveDate: row.SXRQ ?? '' })
const findArticleByKey = (articles, articleNo) => { const key = lawArticleKey(articleNo); return articles.find((a) => lawArticleKey(a.contentCode) === key) ?? null }
const documentMetaOf = (row, gate) => ({ wjbs: (row.WJBS ?? '').trim(), title: row.BT ?? null, statusLabel: EFFECT_CODES[(row.SXX ?? '').trim()] ?? null, documentNumber: row.FWZH || null, promulgatedOn: row.GBRQ || null, effectiveFrom: row.SXRQ || null, sourceUrl: row.URL || null, validity: { decision: gate.decision, code: gate.code, statusLabel: gate.status_label, signsCurrent: gate.signs_current === true && gate.decision === 'ALLOWED' } })

async function pickAvailableBinding(mode, requestHeaders) {
  for (const binding of candidateBindingsForMode(mode)) {
    if ((await listEndpointTools(binding.endpointId, requestHeaders)).some((t) => t.name === binding.toolName)) return binding
  }
  return null
}

function createVerifyPorts({ verifyRows, sediment, requestHeaders, threadId, signal, asOf }) {
  const articleCache = createArticleLookupCache(100)
  const callTool = async (sourceId, toolIdOrName, args, ownSignal) => {
    const tools = await listEndpointTools(sourceId, requestHeaders).catch(() => [])
    const finalId = tools.find((t) => t.name === toolIdOrName || t.toolId === toolIdOrName)?.toolId ?? toolIdOrName
    const result = await mcpCall(finalId, args, { threadId, requestHeaders, signal: ownSignal ?? signal })
    if (result.isError === true) throw lawError('law_external_tool_error', '外部法源工具返回 isError', 502)
    return result.result
  }
  const mirrorSearch = async (lawKey) => {
    const snap = await resolveMirror(requestHeaders), res = await searchLaws(snap.root, { query: lawKey, filters: { sxx: 'all' }, pageSize: 100 })
    if (res.matched > res.items.length) return { kind: 'unavailable', reason: `同名候选未穷尽（命中 ${res.matched}，仅取回 ${res.items.length}），不拿前 100 假称唯一` }
    const cands = []
    for (const hit of res.items) { if (normalizeLawName(hit.BT) === normalizeLawName(lawKey)) { const row = await findDocumentByKey(snap.root, hit.WJBS); if (row) cands.push(row) } }
    if (!cands.length) return { kind: 'not_found' }
    if (cands.length > 1) {
      const allowed = cands.filter((row) => citationGateFromRow(row, asOf).decision === 'ALLOWED')
      if (asOf && allowed.length === 1) return { kind: 'hit', hits: [docHitOf(allowed[0])] }
      return { kind: 'unavailable', reason: asOf ? '同名多版本在查询时点无可唯一定位版本，不取单一版本' : '同名多版本未指定查询时点（asOf），不取单一版本' }
    }
    return { kind: 'hit', hits: [docHitOf(cands[0])] }
  }
  const mirrorGetArticle = async (bbbs, keyword, ref) => {
    const detail = await readLawDetailArticles((await resolveMirror(requestHeaders)).root, bbbs, { limit: 2000 })
    if (!detail.articles.length) return { kind: 'unavailable', reason: '条文载体空（该法规无条文正文行），本条未核验' }
    if (ref?.articleNo) { const found = findArticleByKey(detail.articles, ref.articleNo); if (found) return { kind: 'hit', fragments: [found.text] } }
    const kw = typeof keyword === 'string' ? keyword : '', frags = (kw ? detail.articles.filter((a) => a.text.includes(kw)) : []).slice(0, 5).map((a) => a.text)
    return { kind: 'hit', fragments: frags.length ? frags : detail.articles.slice(0, 3).map((a) => a.text) }
  }
  return {
    async search(lawKey) {
      let binding; try { binding = await pickAvailableBinding('search_laws', requestHeaders) } catch (e) { return { kind: 'unavailable', reason: `外部法源目录不可用：${e.message}` } }
      if (!binding) return mirrorSearch(lawKey)
      let raw; try { raw = await callTool(binding.endpointId, binding.toolName, buildExternalSearchInput(binding, { lawName: lawKey, limit: 5 })) } catch (e) { return { kind: 'unavailable', reason: `外部法源检索失败：${e.message}` } }
      const parsed = parseExternalSearchResult(raw, binding, 'search_laws')
      if (!parsed.ok) return { kind: 'unavailable', reason: parsed.reason }
      const hits = parsed.laws.map((l) => ({ title: l.lawTitle, bbbs: l.sourceUrl || l.lawKey, effectiveStatusLabel: l.effectiveStatus, promulgationDate: l.promulgatedOn, effectiveDate: l.effectiveFrom }))
      return hits.length ? { kind: 'hit', hits } : { kind: 'not_found' }
    },
    async getArticle(bbbs, keyword, ref) {
      let binding; try { binding = await pickAvailableBinding('lookup', requestHeaders) } catch (e) { return { kind: 'unavailable', reason: `外部法源目录不可用：${e.message}` } }
      if (!binding) return mirrorGetArticle(bbbs, keyword, ref)
      const outcome = await resolveExternalArticleLookup({ lawKey: ref?.lawKey ?? '', lawName: ref?.lawName ?? ref?.lawKey ?? '', articleNo: ref?.articleNo ?? '', sourceId: ref?.sourceId ?? bbbs }, { listEndpointTools: (eid) => listEndpointTools(eid, requestHeaders), callTool, cache: articleCache, signal, asOf: asOf ?? '', timeoutMs: lookupTimeoutMs() })
      if (outcome.kind === 'inactive') return mirrorGetArticle(bbbs, keyword, ref)
      if (outcome.kind === 'failure') return { kind: 'unavailable', reason: outcome.reason }
      return outcome.kind === 'not_found' ? { kind: 'not_found' } : { kind: 'hit', fragments: [outcome.article.content], article: outcome.article }
    },
    async getByWJBS(bbbs, articleNo) {
      const detail = await readLawDetailArticles((await resolveMirror(requestHeaders)).root, bbbs, { limit: 2000 })
      if (!detail.articles.length) return { kind: 'unavailable', reason: '条文载体空（该法规无条文正文行），本条未核验' }
      const found = findArticleByKey(detail.articles, articleNo)
      return found ? { kind: 'hit', fragments: [found.text] } : { kind: 'not_found' }
    },
    citationGate: normalizeEffectiveStatus,
    readExisting: (caseId, lawKey, articleNo) => verifyRows.get(`${caseId}::${lawKey}::${articleNo}`) ?? null,
    readCachedArticle: (lawKey, articleNo) => sediment.get(`${lawKey}::${articleNo}`) ?? null,
    generateId: () => `vr_${randomUUID()}`, now: () => new Date(),
  }
}

async function resolveStatuteRef(ctx, ref, { asOf, signal }) {
  const lawName = normalizeLawName(ref.lawName ?? ''), wjbs = typeof ref.wjbs === 'string' ? ref.wjbs.trim() : ''
  const snap = await resolveMirror(requestHeadersSafe(ctx), signal)
  const readArticlesOf = async (rowWjbs, articleNo) => {
    const detail = await readLawDetailArticles(snap.root, rowWjbs, { limit: 2000 })
    if (!detail.articles.length) return { carrier: 'missing', total: 0, capped: false }
    if (articleNo) { const f = findArticleByKey(detail.articles, articleNo); return { carrier: 'ok', article: f ? { articleNo: f.contentCode, content: f.text } : null, total: detail.total, capped: detail.capped } }
    return { carrier: 'ok', articles: detail.articles, total: detail.total, capped: detail.capped }
  }
  if (wjbs !== '') {
    const row = await findDocumentByKey(snap.root, wjbs)
    if (!row) return { status: 'not_found', code: 'not_found_in_source', reason: `本机镜像未找到该 WJBS：${wjbs.slice(-40)}` }
    const gate = citationGateFromRow(row, asOf), articles = ref.articleNo ? await readArticlesOf((row.WJBS ?? '').trim(), ref.articleNo) : null
    return { status: 'ok', document: documentMetaOf(row, gate), gate, ...(articles ? { articles } : {}) }
  }
  if (!lawName) return { status: 'unverified', reason: '未提供可解析的法律名/WJBS，无法核验' }
  const result = await searchLaws(snap.root, { query: lawName, filters: { sxx: 'all' }, pageSize: 100 }), candidates = []
  for (const hit of result.items) { if (normalizeLawName(hit.BT) === lawName) { const r = await findDocumentByKey(snap.root, hit.WJBS); if (r) candidates.push(r) } }
  if (result.matched > result.items.length) return { status: 'needs_review', code: 'candidates_not_exhausted', reason: `同名候选未穷尽（检索命中 ${result.matched}，仅取回 ${result.items.length}）：不自动选第一，请给精确 WJBS 或收窄名称`, candidates: candidates.slice(0, 10).map((r) => documentMetaOf(r, citationGateFromRow(r, asOf))) }
  if (!candidates.length) return { status: 'not_found', code: 'not_found_in_source', reason: '本机镜像未收录该法规名（本地未收录≠全球不存在）' }
  const gates = candidates.map((r) => citationGateFromRow(r, asOf))
  if (candidates.length === 1) {
    const articles = ref.articleNo ? await readArticlesOf((candidates[0].WJBS ?? '').trim(), ref.articleNo) : null
    return { status: 'ok', document: documentMetaOf(candidates[0], gates[0]), gate: gates[0], ...(articles ? { articles } : {}) }
  }
  const allowedIdx = gates.map((g, i) => (g.decision === 'ALLOWED' ? i : -1)).filter((i) => i >= 0)
  if (asOf && allowedIdx.length === 1) {
    const chosen = allowedIdx[0], articles = ref.articleNo ? await readArticlesOf((candidates[chosen].WJBS ?? '').trim(), ref.articleNo) : null
    return { status: 'ok', document: documentMetaOf(candidates[chosen], gates[chosen]), gate: gates[chosen], candidates: candidates.map((r, i) => ({ ...documentMetaOf(r, gates[i]), chosen: i === chosen })), ...(articles ? { articles } : {}) }
  }
  return { status: 'needs_review', code: 'version_ambiguous', reason: asOf ? '同名多版本在查询时点无法唯一定位版本，不返任一条文' : '同名多版本且未指定查询时点（asOf）：只返候选元数据，不返条文', candidates: candidates.map((r, i) => documentMetaOf(r, gates[i])) }
}

async function runCheckStatutes(ctx, args, exec) {
  const documentId = String(args?.documentId ?? '').trim()
  if (!documentId) throw lawError('validation_error', 'statute_check_document 需要非空 documentId', 400)
  const revision = typeof args?.revision === 'number' && Number.isSafeInteger(args.revision) ? args.revision : null, asOf = foldAsOf(args?.asOf)
  let text = typeof args?.text === 'string' ? args.text : ''
  if (!text.trim()) {
    const res = await mirrorRequest(`/api/juscite-docs/documents/get?id=${encodeURIComponent(documentId)}`, requestHeadersSafe(ctx)).catch((e) => { throw lawError('document_unreadable', `文书正文未取到（docs 域不可达）：${e.message}`, 502) })
    text = typeof res?.document?.content === 'string' ? res.document.content : ''
    if (!text.trim()) throw lawError('document_unreadable', '文书正文为空，不核验（不判虚构）', 502)
  }
  const plan = extractLawReferences(text), entries = []
  for (let index = 0; index < plan.references.length; index++) {
    exec?.signal?.throwIfAborted()
    const ref = plan.references[index], base = { index, raw: ref.raw, span: [ref.anchor.start, ref.anchor.end], line: ref.anchor.line, lawName: ref.lawName, articleNo: ref.articleNo, ...(ref.paragraph ? { paragraph: ref.paragraph } : {}) }
    try {
      const outcome = await resolveStatuteRef(ctx, { lawName: ref.lawName, articleNo: ref.articleNo, sourceId: ref.sourceId }, { asOf, signal: exec?.signal })
      if (outcome.status === 'ok') {
        const a = outcome.articles, vBase = { decision: outcome.gate.decision, code: outcome.gate.code }
        if (a?.carrier === 'missing') entries.push({ ...base, status: 'UNKNOWN', code: 'carrier_missing', reason: '该法规无条文正文载体，不判虚构', document: outcome.document, validity: vBase })
        else if (a?.article === null) entries.push({ ...base, status: 'needs_review', code: 'article_not_in_source', reason: '该版本真实正文中无此条号：显式缺条不就近替代', document: outcome.document, validity: vBase })
        else entries.push({ ...base, status: 'verified', document: outcome.document, ...(a?.article ? { article: { articleNo: a.article.articleNo, content: a.article.content } } : {}), validity: { ...vBase, statusLabel: outcome.gate.status_label, signsCurrent: outcome.gate.signs_current === true && outcome.gate.decision === 'ALLOWED' }, sourceRef: { wjbs: outcome.document?.wjbs ?? null, sourceUrl: outcome.document?.sourceUrl ?? null, asOf } })
      } else if (outcome.status === 'not_found') entries.push({ ...base, status: 'UNKNOWN', code: outcome.code ?? 'not_found_in_source', reason: outcome.reason })
      else entries.push({ ...base, status: outcome.status, ...(outcome.code ? { code: outcome.code } : {}), reason: outcome.reason, ...(outcome.candidates ? { candidates: outcome.candidates } : {}) })
    } catch (e) { entries.push({ ...base, status: 'unverified', reason: `解析失败：${e.message}` }) }
  }
  exec?.signal?.throwIfAborted()
  if (exec?.auditOnly === true) return { references: entries }
  const counts = {}; for (const e of entries) counts[e.status] = (counts[e.status] ?? 0) + 1
  const report = { id: `sc_${randomUUID()}`, documentId, revision, asOf, queriedAt: new Date().toISOString(), text, total: entries.length, counts, references: entries, unsupportedFormats: plan.unsupportedFormats, note: !entries.length && !plan.unsupportedFormats.length ? '未提取到成对法条引用（零引用只报未提取，不全绿）' : '逐条范围记账：无文档级 PASS 笼统结论；效力/正文定位/来源逐条随行。' }
  const dir = statuteCheckDir(); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${report.id}.json`), JSON.stringify(report), 'utf8')
  return { ok: true, id: report.id, documentId, revision, asOf, total: report.total, counts, unsupportedFormats: plan.unsupportedFormats, note: report.note, reportQuery: `${API_PREFIX.legal}/statute-checks?id=${encodeURIComponent(report.id)}` }
}

function registerStatuteTools(ctx, { verifyRows, sediment, checkStatutes, citationPorts }) {
  const sedimentWrite = (row) => {
    if (row.verificationStatus !== 'verified' || row.source !== 'flk' || typeof row.officialContentSnapshot !== 'string' || !row.officialContentSnapshot.trim() || !row.lawKey || !row.sourceId) return
    sediment.set(`${row.lawKey}::${row.articleNo}`, { articleContent: row.officialContentSnapshot, lawTitle: row.lawTitle, bbbs: row.bbbs ?? '', effectiveStatus: row.effectiveStatus ?? '', promulgatedOn: row.promulgatedOn ?? '', effectiveFrom: row.effectiveFrom ?? '', collectedAt: new Date().toISOString() })
  }
  const specs = [
    ['statute_lookup', '法条定位与版本选择（本机 lccc 镜像）：按《法规名》+条号（中文/阿拉伯/全角/之N/款项）或精确 WJBS 定位唯一候选；同名多版本未指定 asOf 只返回候选元数据（needs_review，不返条文），指定 asOf 后按效力闸（时点口径）取唯一可引版本；候选超 100 未穷尽明确 needs_review 不自动选第一；零候选 not_found（本地未收录≠全球不存在）。效力/时点判定走现镜像引证闸，不复制第二套。', { lawName: { type: 'string', description: '法规名（可含《》）；与 wjbs 二选一。' }, articleNo: { type: 'string', description: '条号（第十二条/第12条/第１２条/第十二条之二/第二款均可）。' }, wjbs: { type: 'string', description: '精确 WJBS（唯一记录直读；旧版可回读，效力仍取 asOf 闸）。' }, asOf: { type: 'string', description: '查询时点 YYYYMMDD 或 YYYY-MM-DD；未给=不签现行（fail-closed）。' } }, 'auto', '法条定位', async (args) => {
      const outcome = await resolveStatuteRef(ctx, { lawName: args?.lawName, articleNo: args?.articleNo, wjbs: args?.wjbs }, { asOf: foldAsOf(args?.asOf) })
      if (outcome.status !== 'ok') return { status: outcome.status, ...(outcome.code ? { code: outcome.code } : {}), reason: outcome.reason, ...(outcome.candidates ? { candidates: outcome.candidates } : {}), note: '版本/时点 fail-closed：needs_review 须人工确认，不自动取任一版本。' }
      const { document, gate, articles } = outcome
      if (articles?.carrier === 'missing') return { status: 'ok', document, citation: gate, article: null, carrierMissing: true, note: '该法规仅有元数据行、无条文正文载体（carrier_missing）；不编造条文。' }
      if (articles?.article === null) return { status: 'needs_review', code: 'article_not_in_source', document, citation: gate, reason: `该版本真实正文中无此条号（${args?.articleNo}）：显式缺条不就近替代。` }
      return { status: 'ok', document, citation: gate, ...(articles?.article ? { article: articles.article } : {}), ...(articles?.articles && !articles?.article ? { articles: articles.articles.slice(0, 20), articleCount: articles.total } : {}), ...(articles?.capped ? { capped: true, cappedNote: '条文读取达单次限量，非全库无遗漏（限量扫描可见）' } : {}), note: '只回定位与原文面，不产出报告体；效力签注取 asOf 效力闸结果。' }
    }],
    ['statute_verify', '法条核验五步管线（提取→缓存查证→精查→四态判定→沉淀）：对一段文稿逐条核验《法规名》第N条引用，产出 verified/mismatched/not_found/unverified 四态、效力时点签注与具名未核原因；单任务法源调用 ≤30 次（预算超限标 unverified 不抛错）；「之N」子条取不到完整条号正文不冒主条；mode=reverify 补核验，refreshSource=true 真刷新当前源（verified/not_found 不永久短路旧版）。外部法源已配置时走外部（失败/超时 0 本地 fallback），仅全池未启用才走本机镜像。', { draftText: { type: 'string', required: true, description: '待核验文稿文本（合成/真实材料均可；只解析《》成对引用）。' }, caseId: { type: 'string', description: '案件 id（跨案隔离；缺省 adhoc）。' }, documentId: { type: 'string', description: '关联文书 id（随结果存，锚点不跨版本串写）。' }, revision: { type: 'integer', description: '文书版本号（随结果存）。' }, asOf: { type: 'string', description: '查询时点 YYYYMMDD/YYYY-MM-DD；未给=效力签注 fail-closed。' }, mode: { type: 'string', description: "仅 'reverify'=补核验（unverified/mismatched 重走精查）。" }, refreshSource: { type: 'boolean', description: 'true=真刷新当前源：verified/not_found 一律重查不短路。' } }, 'on-request', '法条核验', async (args, exec) => {
      const input = normalizeVerificationInput({ caseId: typeof args?.caseId === 'string' && args.caseId.trim() ? args.caseId.trim() : 'adhoc', generatedResultId: typeof args?.generatedResultId === 'string' && args.generatedResultId.trim() ? args.generatedResultId.trim() : `gv_${randomUUID()}`, draftText: args?.draftText, mode: args?.mode, refreshSource: args?.refreshSource === true, documentId: args?.documentId, revision: typeof args?.revision === 'number' ? args.revision : undefined, asOf: typeof args?.asOf === 'string' ? args.asOf : undefined, sourceIdentity: typeof args?.sourceIdentity === 'string' ? args.sourceIdentity : undefined })
      if (!input) throw lawError('validation_error', '核验入参不完整：draftText 必须为文本；asOf 须为 YYYYMMDD/YYYY-MM-DD', 400)
      const rows = await runVerificationTask(input, createVerifyPorts({ verifyRows, sediment, requestHeaders: requestHeadersSafe(ctx), threadId: exec?.threadId, signal: exec?.signal, asOf: foldAsOf(input.asOf ?? undefined) }))
      for (const row of rows) { verifyRows.set(`${row.caseId}::${row.lawKey}::${row.articleNo}`, row); sedimentWrite(row) }
      const plan = extractLawReferences(input.draftText)
      return { ...buildStatusPayload(rows, input.caseId, input.generatedResultId), unsupportedFormats: plan.unsupportedFormats, note: plan.unsupportedFormats.length > 0 ? '存在未支持形式（如裸条号），列 unsupported_formats，不算已核分母。' : '四态与效力签注逐条随行；unverified 均带具名原因。' }
    }],
    ['statute_check_document', '文书内法规引用逐条核查：对 documentId+revision（或直接给 text 文稿）抽取全部《法规名》第N条引用，逐条输出 span/status/validity/sourceRef（绑定文书版本与查询时点）；镜像缺标题→UNKNOWN/not_found_in_source、载体空→UNKNOWN/carrier_missing（不判虚构）；版本歧义/候选未穷尽/显式缺条→needs_review；零引用只报未提取不全绿；裸条号列 unsupported_formats 不算已核。报告落盘可重启后按 id 重开逐条定位。', { documentId: { type: 'string', required: true, description: '文书 id（报告绑定与重启读取键）。' }, revision: { type: 'integer', description: '文书版本号（随报告存）。' }, asOf: { type: 'string', description: '查询时点 YYYYMMDD/YYYY-MM-DD；未给=效力签注 UNKNOWN（不签现行）。' }, text: { type: 'string', description: '直接给文稿文本（隔离核验用）；不给则经现文书读面取正文，取不到具名失败。' } }, 'on-request', '文书法规引用核查', checkStatutes],
    ['citation_verify', '单条引用核验三态叶子（fail-closed）：ok=精确命中（带正文/版本/源链接）；needs_review=显式缺条/重名/版本歧义（不就近替代）；unverified=缺权限/失联（具名原因）；零候选 not_found。仅给 query 关键词时结果只标 candidate，永不标已核验。', { lawName: { type: 'string', description: '法规名（精确解析链入口）。' }, articleNo: { type: 'string', description: '条号。' }, wjbs: { type: 'string', description: '精确 WJBS。' }, asOf: { type: 'string', description: '查询时点 YYYYMMDD/YYYY-MM-DD。' }, query: { type: 'string', description: '纯关键词（候选面；结果只标 candidate 不标已核）。' }, jurisdiction: { type: 'string', description: '中国法 CN，外法仅保留候选。' }, primary: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '主候选全保。候选模式只定位，不查法源。' }, secondary: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '候选 {sourceDocumentId,revision,rangeId?,reference_type,start,end,layer:grammar或llm,confidence?}，正文或指定范围内 UTF-16 半开区间。' }, documents: { type: 'array', items: { type: 'object', additionalProperties: true }, description: '材料清单 {id,revision,title}。' } }, 'auto', '引用核验', (args) => verifyCitation(args ?? {}, citationPorts())],
    ['citation_verify_batch', '批量引用核验：逐条增量执行，随时可取消（signal 中断保已核/未核分母：已完成条目真实结果原样保留，未核条目 unverified 占位并计入 pendingCount）。返回 { results, verifiedCount, pendingCount, cancelled }；不自动网上提交；corpus.lookup/search 注入现有来源，不建语料库。', { refs: { type: 'array', required: true, description: '引用清单（≤50）：每项同 citation_verify，支持法规、关键词或 {primary?,secondary?,documents?} 候选组及 jurisdiction。', items: { type: 'object', additionalProperties: true } } }, 'on-request', '批量引用核验', (args, exec) => { const refs = Array.isArray(args?.refs) ? args.refs : []; if (!refs.length) throw lawError('validation_error', 'citation_verify_batch 需要非空 refs 清单', 400); if (refs.length > 50) throw lawError('validation_error', 'refs 上限 50 条（单批），请分批', 400); return verifyBatch(refs, { ...citationPorts(), signal: exec?.signal }) }],
  ]
  for (const [name, description, parameters, policy, title, execute] of specs) {
    ctx.tools.register(defineTool({ name, description, parameters, policy, execute, presentCall: () => ({ card: 'generic', title, kind: 'read' }) }))
  }
}

export function mountStatuteVerification(ctx) {
  const verifyRows = new Map(), sediment = new Map()
  const checkStatutes = (args, exec) => runCheckStatutes(ctx, args, exec)
  const citationPorts = () => {
    let mirror
    return {
      lookup: async (ref) => resolveStatuteRef(ctx, ref, { asOf: foldAsOf(ref?.asOf) }),
      search: async (query) => {
        try {
          const snap = await (mirror ??= resolveMirror(requestHeadersSafe(ctx)))
          const res = await searchLaws(snap.root, { query, filters: { sxx: 'all' }, pageSize: 20 })
          return { kind: 'items', items: res.items.map((h) => ({ wjbs: h.WJBS, title: h.BT, status: h.status, documentNumber: h.FWZH ?? null })) }
        } catch (error) { return { kind: 'unavailable', reason: `关键词检索不可用：${error.message}` } }
      },
    }
  }
  mountAuthorities(ctx, defineTool, mirrorRequest, ref => verifyCitation(ref, citationPorts()))
  registerStatuteTools(ctx, { verifyRows, sediment, checkStatutes, citationPorts })
  registerReadRoute(ctx, `${API_PREFIX.legal}/statute-checks`, (q) => {
    const id = (q.get('id') ?? '').trim()
    if (!id) throw lawError('validation_error', '报告读取需要非空 id（query 参数）', 400)
    if (!/^sc_[A-Za-z0-9-]+$/.test(id)) throw lawError('validation_error', '报告 id 形态非法（sc_…）', 400)
    let raw; try { raw = readFileSync(join(statuteCheckDir(), `${id}.json`), 'utf8') } catch { throw lawError('not_found', `未找到该核验报告（可能未生成或已清理）：${id}`, 404) }
    return { ok: true, report: JSON.parse(raw) }
  }, 'statute_check_read_failed')
  return checkStatutes
}
