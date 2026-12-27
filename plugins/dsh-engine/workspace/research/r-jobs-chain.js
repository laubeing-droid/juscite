import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { nowIso, sha256Hex } from '../lib/shared.js'
import { completeTurn, ResearchTransportError } from './pi-adapter.js'
import { loopback, researchError } from './r-quality.js'

const IMPROVE_PROMPT_SURFACES = {
  chat: { label: '对话提问', constraint: '这份提示将用于与法律助手的对话提问：改写后应把要问的法律问题、已知背景与希望得到的回答形式分步说清。' },
  legalTool: { label: '法律工具指令', constraint: '这份提示将用于驱动法律检索/核查类工具：改写后应把检索对象、效力或版本要求、输出条数与引用格式分步说清。' },
  drafting: { label: '文书起草', constraint: '这份提示将用于文书起草页：改写后应把文书类型、已知事实与当事人、结构要求与禁止改动的部分分步说清。' },
}

function extractJsonPayload(text) {
  const raw = String(text ?? '').trim()
  const body = (raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? raw).trim()
  const start = body.indexOf('{'), end = body.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try { return JSON.parse(body.slice(start, end + 1)) } catch { return null }
}

async function improvePromptImpl(improves, surface, prompt, { requestId } = {}) {
  const branch = IMPROVE_PROMPT_SURFACES[surface], text = String(prompt ?? '')
  if (!branch) throw researchError(`surface 只接受 ${Object.keys(IMPROVE_PROMPT_SURFACES).join('/')}`, 400)
  if (text.trim() === '') throw researchError('缺少待改写的提示（prompt）', 400)
  const id = typeof requestId === 'string' && requestId !== '' ? requestId : randomUUID()
  const controller = new AbortController()
  improves.set(id, controller)
  const keep = (notes) => ({ original: text, improved: text, changed: false, requestId: id, notes })
  try {
    const result = await completeTurn({
      prompt: `[提示改写]\n你是法律文书提示词编辑。只改写下面「原始提示」的指令组织（结构、分步、输出要求），不得改变其中任何已知事实、当事人表述、金额、日期与既有结论。\n原文中的未知信息（主体、金额、日期等）必须保持原占位写法（如「【金额待补】」），不得填造任何数值。\n${branch.constraint}\n输出 JSON（不输出 JSON 以外的任何文字）：\n{"original": <原样回带原始提示全文>, "improved": <改写后的提示全文>, "changed": <true|false>, "notes": [<一句说明改了什么或为什么没改>]}\n若原提示已足够清晰、无需改写，输出 {"original":..., "improved": <与原文相同>, "changed": false, "notes": ["nochange"]}。\n\n[原始提示]\n${text}`,
      toolPolicy: 'none', signal: controller.signal,
    })
    const payload = extractJsonPayload(result.text)
    if (result.status === 'cancelled') return keep(['已取消（保原值）'])
    if (payload === null) return keep(['模型未返回可解析 JSON（保原值）'])
    const improved = typeof payload.improved === 'string' ? payload.improved.trim() : ''
    if (improved === '') return keep(['模型改写结果为空（保原值）'])
    if (payload.changed !== true) return { original: text, improved: text, changed: false, requestId: id, notes: ['nochange'] }
    return { original: text, improved, changed: true, requestId: id, notes: Array.isArray(payload.notes) ? payload.notes.map(String) : [] }
  } catch (error) {
    if (error instanceof ResearchTransportError && (error.cancelled || controller.signal.aborted)) return keep(['已取消（保原值）'])
    return keep([`改写失败（保原值）：${error instanceof Error ? error.message : String(error)}`])
  } finally { improves.delete(id) }
}

async function reportPersistImpl(report, { title, caseId = '', reportDocId = '', artifactRole = 'deliverable' } = {}) {
  const content = String(report ?? '')
  if (content.trim() === '') throw researchError('报告正文为空，不能落盘', 400)
  if (!reportDocId) {
    const payload = await loopback('/api/juscite-docs/documents/create', { method: 'POST', body: { title: String(title ?? '').trim() || '调研研判报告', caseId, content, artifactRole } })
    const created = payload?.document?.id ?? ''
    if (!created) throw researchError('docs 未返回文书 id', 502)
    return { reportDocId: created, created: true, revision: Number(payload?.document?.revision ?? 1) }
  }
  const current = await loopback(`/api/juscite-docs/documents/get?id=${encodeURIComponent(reportDocId)}`)
  const expectedRevision = Number(current?.document?.revision)
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw researchError('无法读取报告文书当前版本', 502)
  const payload = await loopback('/api/juscite-docs/documents/update', { method: 'POST', body: { id: reportDocId, content, expected_revision: expectedRevision } })
  return { reportDocId, created: false, revision: Number(payload?.document?.revision ?? expectedRevision) }
}

async function attachReportToDocsImpl({ reportDocId, expectedRevision, contentBase64, note = '研究报告 DOCX 附回', changes } = {}) {
  const documentId = String(reportDocId ?? '')
  if (!documentId) throw researchError('缺少 reportDocId', 400)
  if (!Number.isSafeInteger(Number(expectedRevision)) || Number(expectedRevision) < 1) throw researchError('缺少读取时的文书版本（expectedRevision）', 400)
  if (typeof contentBase64 !== 'string' || !contentBase64) throw researchError('缺少 DOCX 产物（contentBase64）', 400)
  return loopback('/api/juscite-docs/docx/save', { method: 'POST', body: { documentId, expectedRevision: Number(expectedRevision), contentBase64, note, ...(changes === undefined ? {} : { changes }) } })
}

export function createResearchJobs() {
  const improves = new Map()
  return {
    improvePrompt: (surface, prompt, opts) => improvePromptImpl(improves, surface, prompt, opts),
    requestImprove(requestId) {
      const c = improves.get(String(requestId ?? ''))
      if (!c) return { ok: false, reason: 'request_not_found' }
      c.abort('user-stop')
      return { ok: true, status: 'cancelling' }
    },
    reportPersist: reportPersistImpl,
    attachReportToDocs: attachReportToDocsImpl,
    dispose() { for (const c of improves.values()) c.abort('disposed'); improves.clear() },
  }
}

const CHAIN_STATUS_ORDER = { effective: 0, amended: 1, unknown: 2, not_yet_effective: 3, repealed: 4 }

function chainHash(value) {
  const stable = (item) => Array.isArray(item) ? item.map(stable)
    : item && typeof item === 'object' ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, stable(v)])) : item
  return sha256Hex(JSON.stringify(stable(value))).slice(0, 32)
}

const identityOf = (s) => `${s.provider ?? ''}:${s.provider_record_id ?? ''}`
const contentHashOf = (s) => chainHash({
  title: s.title, article_number: s.article_number, article_text: s.article_text, provider_summary: s.provider_summary,
  status: s.status, version_label: s.version_label, effective_date: s.effective_date, expiry_date: s.expiry_date,
})

function rankChainSources(entries) {
  const ordered = [...entries].sort((a, b) => {
    const l = CHAIN_STATUS_ORDER[a.latest.status] ?? 5, r = CHAIN_STATUS_ORDER[b.latest.status] ?? 5
    return l !== r ? l - r : String(a.id).localeCompare(String(b.id))
  })
  return {
    execution_mode: 'deterministic', ranking_status: 'deterministic',
    note: '内置排序按效力状态排列（无 LLM）：relevance=unassessed 不伪装 AI 相关性；截断展示带 coverage，全文按 sourceId 经 pkulaw_article 点开。',
    ordered: ordered.map((e, i) => ({
      rank: i + 1, sourceId: e.id, title: e.latest.title, status: e.latest.status, relevance: 'unassessed',
      coverage: { hasFullText: e.coverage === 'full_text', truncatedTo: e.coverage === 'full_text' ? 1600 : null, fullTextRef: e.id },
    })),
  }
}

function loadChainRun(runsDir, runId) {
  const key = String(runId ?? '')
  if (!/^[0-9a-f-]{36}$/i.test(key)) throw researchError('runId 无效', 400)
  try {
    const run = JSON.parse(readFileSync(join(runsDir, `${key}.json`), 'utf8'))
    if (!run.chain || typeof run.chain !== 'object') run.chain = { queries: {}, sources: [], publishedVersions: [] }
    if (!run.chain.queries || typeof run.chain.queries !== 'object') run.chain.queries = {}
    if (!Array.isArray(run.chain.sources)) run.chain.sources = []
    if (!Array.isArray(run.chain.publishedVersions)) run.chain.publishedVersions = []
    return run
  } catch (error) {
    if (error?.code === 'ENOENT') throw researchError(`研究任务不存在: ${key}`, 404)
    throw error
  }
}

const saveChainRun = (runsDir, run) => writeFileSync(join(runsDir, `${run.id}.json`), `${JSON.stringify(run, null, 2)}\n`, 'utf8')

function applyExecutedQuerySources(cctx, fresh, name, fq, result) {
  fq.status = 'executed'; fq.phase = 'completed'; fq.executedAt = cctx.now()
  const linkedSourceIds = []
  for (const source of result.sources ?? []) {
    const identity = identityOf(source), contentHash = contentHashOf(source)
    let entry = fresh.chain.sources.find((it) => it.identityHash === identity && it.versions.at(-1).contentHash === contentHash)
    if (!entry) {
      entry = {
        id: `src_${randomUUID()}`, identityHash: identity, contentHash, revision: 0, latest: source,
        versions: [{ versionIndex: 0, fetchedAt: cctx.now(), contentHash, coverage: source.article_text ? 'full_text' : 'summary_only', snapshot: source }],
        coverage: source.article_text ? 'full_text' : 'summary_only', citations: [],
      }
      fresh.chain.sources.push(entry)
    }
    if (!entry.citations.includes(name)) entry.citations.push(name)
    linkedSourceIds.push(entry.id)
  }
  fq.unsupported = result.unsupported ?? []
  fq.sources = linkedSourceIds
  fq.ranking = rankChainSources(linkedSourceIds.map((id) => fresh.chain.sources.find((it) => it.id === id)))
  const keys = Object.values(fresh.chain.queries)
  fresh.status = keys.length > 0 && keys.every((it) => it.status === 'executed') ? 'completed' : 'awaiting_review'
  saveChainRun(cctx.runsDir, fresh)
  return { key: name, status: fq.status, sources: linkedSourceIds, unsupported: fq.unsupported, ranking: fq.ranking }
}

async function runChainQueryImpl(cctx, runId, key, { signal, callContext } = {}) {
  const run = loadChainRun(cctx.runsDir, runId), name = String(key ?? ''), query = run.chain.queries[name]
  if (!query) throw researchError(`查询不存在: ${name}`, 404)
  if (query.confirmedRevision == null) throw researchError('检索条件尚未人工确认（LEGAL_RESEARCH_QUERY_NOT_CONFIRMED）。', 409)
  if (query.revision !== query.confirmedRevision) throw researchError('检索请求内容已变化，请重新确认（LEGAL_RESEARCH_QUERY_STALE / revision_mismatch）。', 409)
  query.status = 'searching'; query.phase = 'searching'; query.attemptedRevision = query.revision
  saveChainRun(cctx.runsDir, run)
  let result
  try {
    if (typeof cctx.pkulaw?.search !== 'function') throw researchError('外部法源 Provider 未注入（无配置不静默换源）。', 503)
    result = await cctx.pkulaw.search(query.request, { signal, ...(callContext ? { callContext } : {}) })
  } catch (error) {
    const fresh = loadChainRun(cctx.runsDir, runId), fq = fresh.chain?.queries?.[name]
    if (fq && fq.revision === query.revision && fq.status === 'searching') {
      fq.status = 'failed'; fq.phase = 'failed'
      fq.error = { code: error?.code ?? 'legal_research_query_failed', message: String(error?.message ?? error) }
      saveChainRun(cctx.runsDir, fresh)
    }
    throw error
  }
  const fresh = loadChainRun(cctx.runsDir, runId), fq = fresh.chain?.queries?.[name]
  if (!fq || fq.revision !== query.revision || fq.status !== 'searching') {
    throw researchError('执行期间查询已被修订（CAS 冲突）：本次结果不写入，请重新确认后执行。', 409)
  }
  return applyExecutedQuerySources(cctx, fresh, name, fq, result)
}

async function revalidateSourceImpl(cctx, runId, sourceId, { signal, callContext } = {}) {
  const run = loadChainRun(cctx.runsDir, runId)
  const source = run.chain.sources.find((it) => it.id === String(sourceId ?? ''))
  if (!source) throw researchError(`来源不存在: ${sourceId}`, 404)
  if (typeof cctx.pkulaw?.article !== 'function') throw researchError('外部法源 Provider 未注入读条能力（无配置不静默换源）。', 503)
  const current = source.versions.at(-1)
  const result = await cctx.pkulaw.article(source.latest.provider_record_id, { ...source.latest }, { signal, ...(callContext ? { callContext } : {}) })
  const next = result.sources?.[0]
  if (!next) throw researchError('重验未返回该来源的新版本（真实空结果，不虚构）。', 404)
  const nextHash = contentHashOf(next)
  if (nextHash === current.contentHash) return { changed: false, sourceId: source.id, revision: source.revision, note: '重验结果与当前版本一致：不生成新版本引用。' }
  source.versions.push({ versionIndex: source.versions.length, fetchedAt: cctx.now(), contentHash: nextHash, coverage: next.article_text ? 'full_text' : 'summary_only', snapshot: next })
  source.revision += 1; source.contentHash = nextHash; source.coverage = next.article_text ? 'full_text' : 'summary_only'; source.latest = next
  saveChainRun(cctx.runsDir, run)
  return {
    changed: true, sourceId: source.id, revision: source.revision,
    oldVersion: { versionIndex: current.versionIndex, contentHash: current.contentHash, coverage: current.coverage },
    newVersion: { versionIndex: source.versions.at(-1).versionIndex, contentHash: nextHash, coverage: source.coverage },
    note: '重验生成新版本引用：旧报告回查仍指旧版本原文（不静默替换）。',
  }
}

function publishChainRunImpl(cctx, runId, { reason = '' } = {}) {
  const run = loadChainRun(cctx.runsDir, runId), chain = run.chain, keys = Object.values(chain.queries)
  const executed = keys.filter((q) => q.status === 'executed')
  if (!executed.length) throw researchError('至少需要一条已执行查询与来源，才能发布（LEGAL_RESEARCH_NO_SELECTED_SOURCE）。', 409)
  const uncovered = keys.filter((q) => q.status !== 'executed').map((q) => ({ key: q.key, revision: q.revision, status: q.status }))
  const snapshot = {
    queries: executed.map((q) => ({ key: q.key, revision: q.revision, confirmedRevision: q.confirmedRevision, request: q.request, executedAt: q.executedAt, unsupported: q.unsupported ?? [], ranking: q.ranking ?? null })),
    sources: JSON.parse(JSON.stringify(chain.sources)),
    coverage: { covered: executed.map((q) => q.key), uncovered, partial: uncovered.length > 0, partialCoverageNote: uncovered.length > 0 ? '已发布研究仍有未执行查询：缺口逐条列出，律师可择期补充检索并发布新版本。' : '' },
  }
  const publishedVersion = chain.publishedVersions.length + 1
  const entry = { publishedVersion, digest: chainHash(snapshot), publishedAt: cctx.now(), reason: String(reason ?? ''), snapshot }
  chain.publishedVersions.push(entry); run.status = 'published'; run.publishedVersion = publishedVersion
  saveChainRun(cctx.runsDir, run)
  return { publishedVersion, digest: entry.digest, publishedAt: entry.publishedAt, coverage: snapshot.coverage }
}

function getChainImpl(runsDir, runId) {
  const run = loadChainRun(runsDir, runId), chain = run.chain, pub = chain.publishedVersions.at(-1) ?? null
  return {
    runId: run.id, status: run.status, queries: Object.values(chain.queries).map((q) => ({ ...q })),
    sources: chain.sources.map((s) => ({ id: s.id, provider: s.latest.provider, providerRecordId: s.latest.provider_record_id, title: s.latest.title, articleNumber: s.latest.article_number, status: s.latest.status, coverage: s.coverage, revision: s.revision, citations: [...s.citations], versions: s.versions.map((v) => ({ versionIndex: v.versionIndex, fetchedAt: v.fetchedAt, contentHash: v.contentHash, coverage: v.coverage })) })),
    published: pub ? { publishedVersion: pub.publishedVersion, digest: pub.digest, publishedAt: pub.publishedAt, coverage: pub.snapshot.coverage } : null,
    publishedVersions: chain.publishedVersions.map((e) => ({ publishedVersion: e.publishedVersion, digest: e.digest, publishedAt: e.publishedAt })),
  }
}

function confirmQueriesImpl(cctx, runId, items) {
  const run = loadChainRun(cctx.runsDir, runId), confirmed = [], failed = []
  for (const item of Array.isArray(items) ? items : []) {
    const key = String(item?.key ?? ''), q = run.chain.queries[key]
    if (!q) { failed.push({ key, code: 'query_not_found' }); continue }
    if (q.revision !== Number(item?.revision)) { failed.push({ key, code: 'revision_mismatch', currentRevision: q.revision, note: '该查询已改词/加材料：请确认当前版本' }); continue }
    q.confirmedRevision = q.revision; q.status = 'confirmed'; q.phase = 'pending'; q.confirmedAt = cctx.now()
    confirmed.push({ key, revision: q.revision, status: q.status })
  }
  saveChainRun(cctx.runsDir, run)
  return { confirmed, failed }
}

export function createResearchQueryChain({ dataDir, pkulaw, now = () => nowIso() } = {}) {
  if (!dataDir) throw researchError('缺少 dataDir', 400)
  const runsDir = join(dataDir, 'workspace-data', 'legal-research', 'runs')
  mkdirSync(runsDir, { recursive: true })
  const cctx = { runsDir, pkulaw, now }
  const load = (id) => loadChainRun(runsDir, id)
  return {
    openRun({ caseId = '', request = '' } = {}) {
      const runId = randomUUID()
      const run = { id: runId, caseId: String(caseId ?? ''), request: String(request ?? ''), rrId: '', status: 'awaiting_review', mode: 'query-chain', chain: { queries: {}, sources: [], publishedVersions: [] }, createdAt: now() }
      saveChainRun(runsDir, run)
      return { runId, caseId: run.caseId, request: run.request, status: run.status, mode: run.mode }
    },
    getChain: (runId) => getChainImpl(runsDir, runId),
    reviseQuery(runId, key, requestPayload) {
      const run = load(runId), name = String(key ?? '').trim()
      if (!name) throw researchError('缺少查询键（key）', 400)
      const prev = run.chain.queries[name], revision = (prev?.revision ?? 0) + 1
      run.chain.queries[name] = { key: name, revision, ...(prev ? { parentRevision: prev.revision } : {}), request: requestPayload && typeof requestPayload === 'object' ? requestPayload : { request: String(requestPayload ?? '') }, status: 'draft', phase: 'awaiting_review', confirmedRevision: prev?.confirmedRevision ?? null, updatedAt: now() }
      run.status = 'awaiting_review'; saveChainRun(runsDir, run)
      return { ...run.chain.queries[name] }
    },
    confirmQueries: (runId, items) => confirmQueriesImpl(cctx, runId, items),
    confirmQuery: (runId, key, revision) => confirmQueriesImpl(cctx, runId, [{ key, revision }]),
    runQuery: (runId, key, opts) => runChainQueryImpl(cctx, runId, key, opts),
    revalidateSource: (runId, sourceId, opts) => revalidateSourceImpl(cctx, runId, sourceId, opts),
    readSourceVersion(runId, sourceId, versionIndex) {
      const source = load(runId).chain.sources.find((it) => it.id === String(sourceId ?? ''))
      if (!source) throw researchError(`来源不存在: ${sourceId}`, 404)
      const wanted = versionIndex == null || versionIndex === '' || !Number.isFinite(Number(versionIndex)) ? source.versions.at(-1).versionIndex : Number(versionIndex)
      const ver = source.versions.find((v) => v.versionIndex === wanted)
      if (!ver) throw researchError(`来源版本不存在: ${wanted}`, 404)
      return { sourceId: source.id, versionIndex: ver.versionIndex, fetchedAt: ver.fetchedAt, coverage: ver.coverage, snapshot: ver.snapshot }
    },
    publishRun: (runId, opts) => publishChainRunImpl(cctx, runId, opts),
    readPublished(runId, publishedVersion) {
      const run = load(runId), wanted = Number(publishedVersion ?? run.publishedVersion ?? run.chain.publishedVersions.length)
      const entry = run.chain.publishedVersions.find((it) => it.publishedVersion === wanted)
      if (!entry) throw researchError(`发布版本不存在: ${wanted}`, 404)
      return JSON.parse(JSON.stringify(entry))
    },
  }
}
