import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { nowIso, sha256Hex } from '../lib/shared.js'

export function atomicJson(file, value) {
  const temporary = `${file}.${randomUUID()}.tmp`
  writeFileSync(temporary, JSON.stringify(value, null, 2), { encoding: 'utf8', flag: 'wx' })
  renameSync(temporary, file)
}

export function loadRecordFile(file) {
  if (lstatSync(file).isSymbolicLink()) throw new Error('研究记录文件无效')
  return JSON.parse(readFileSync(file, 'utf8'))
}

function deliveryJobId(jobId) {
  if (typeof jobId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(jobId)) throw new Error('交付卡片任务标识无效')
  return jobId
}

function assertPageNo(page) {
  const pageNo = Number(page)
  if (!Number.isSafeInteger(pageNo) || pageNo < 1) throw new Error('交付卡片页码无效')
  return pageNo
}

function validateIdList(value, name) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || item === '')) {
    throw new Error(`交付卡片 ${name} 无效`)
  }
  return [...value]
}

export async function saveDeliveryCardPageImpl(ctx, jobId, opts = {}) {
  const { ids, missing = [], order, page = 1, bodyRefs, versions, topN, pageSize, total, truncated } = opts
  const key = deliveryJobId(jobId)
  const pageNo = assertPageNo(page)
  const storedIds = validateIdList(ids, 'ids')
  const storedMissing = validateIdList(missing, 'missing')
  const storedOrder = order === undefined ? [...storedIds] : validateIdList(order, 'order')
  const refs = bodyRefs !== undefined ? bodyRefs : versions
  const record = {
    jobId: key, page: pageNo, ids: storedIds, missing: storedMissing, order: storedOrder,
    ...(refs !== undefined ? { bodyRefs: refs } : {}),
    ...(topN !== undefined ? { topN: Number(topN) } : {}),
    ...(pageSize !== undefined ? { pageSize: Number(pageSize) } : {}),
    stored: storedIds.length,
    ...(total !== undefined ? { total: Number(total) } : {}),
    ...(truncated !== undefined ? { truncated: truncated === true } : {}),
    savedAt: nowIso(),
  }
  return ctx.enqueueDelivery(key, async () => {
    const directory = join(ctx.root, 'delivery-cards', key)
    mkdirSync(directory, { recursive: true })
    const file = join(directory, `page-${pageNo}.json`)
    if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error('交付卡片文件无效')
    atomicJson(file, record)
    return { jobId: key, page: pageNo, stored: storedIds.length, missing: storedMissing.length, ids: storedIds, order: storedOrder, savedAt: record.savedAt }
  })
}

export function readDeliveryCardPageImpl(root, jobId, page = 1) {
  const file = join(root, 'delivery-cards', deliveryJobId(jobId), `page-${assertPageNo(page)}.json`)
  return existsSync(file) ? loadRecordFile(file) : null
}

export function readDeliveryCardPagesImpl(root, jobId) {
  const key = deliveryJobId(jobId)
  const directory = join(root, 'delivery-cards', key)
  if (!existsSync(directory)) return { jobId: key, pages: [], pageCount: 0, ids: [], missing: [], order: [], bodyRefs: null, stored: 0 }
  const pages = readdirSync(directory).filter((n) => /^page-\d+\.json$/.test(n))
    .map((n) => loadRecordFile(join(directory, n))).sort((a, b) => a.page - b.page)
  const latest = pages.at(-1)
  return {
    jobId: key, pages, pageCount: pages.length,
    ids: latest?.ids ?? [], missing: latest?.missing ?? [], order: latest?.order ?? [],
    bodyRefs: latest?.bodyRefs ?? null, stored: latest?.stored ?? 0,
    ...(latest?.topN !== undefined ? { topN: latest.topN } : {}),
    ...(latest?.pageSize !== undefined ? { pageSize: latest.pageSize } : {}),
    ...(latest?.total !== undefined ? { total: latest.total } : {}),
    ...(latest?.truncated !== undefined ? { truncated: latest.truncated } : {}),
  }
}

function memoryClueDocumentPath(root, caseId) {
  if (typeof caseId !== 'string' || !caseId.trim() || caseId.length > 256) throw new Error('草稿线索案件标识无效')
  return join(root, 'memory-clues', `${sha256Hex(caseId)}.json`)
}

function readMemoryClueDocument(root, caseId) {
  const file = memoryClueDocumentPath(root, caseId)
  if (!existsSync(file)) return { caseId, switches: {}, clues: [] }
  const doc = loadRecordFile(file)
  if (!doc || typeof doc !== 'object' || doc.caseId !== caseId) return { caseId, switches: {}, clues: [] }
  return {
    caseId,
    switches: doc.switches && typeof doc.switches === 'object' && !Array.isArray(doc.switches) ? doc.switches : {},
    clues: Array.isArray(doc.clues) ? doc.clues : [],
  }
}

function writeMemoryClueDocument(root, caseId, doc) {
  mkdirSync(join(root, 'memory-clues'), { recursive: true })
  atomicJson(memoryClueDocumentPath(root, caseId), { caseId, switches: doc.switches ?? {}, clues: doc.clues ?? [], updatedAt: nowIso() })
}

function normalizeConversationKey(conversationId) {
  if (conversationId === undefined || conversationId === null) return ''
  if (typeof conversationId !== 'string' || conversationId.length > 256) throw new Error('草稿线索会话标识无效')
  return conversationId
}

function normalizeMemoryClue(item, index) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('草稿线索条目无效')
  const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 160) : `clue-${index + 1}`
  const content = typeof item.content === 'string' ? item.content : ''
  if (!content.trim()) throw new Error('草稿线索正文不能为空')
  if ([...content].length > 20000) throw new Error('草稿线索正文过长')
  const clone = (v) => v === undefined ? undefined : JSON.parse(JSON.stringify(v))
  return {
    id, content, trust: typeof item.trust === 'string' ? item.trust : '',
    sourceRun: typeof item.sourceRun === 'string' || typeof item.sourceRun === 'number' ? item.sourceRun : null,
    reportDocId: typeof item.reportDocId === 'string' ? item.reportDocId.slice(0, 200) : '',
    paragraphRef: item.paragraphRef && typeof item.paragraphRef === 'object' ? clone(item.paragraphRef) : (typeof item.paragraphRef === 'string' ? item.paragraphRef.slice(0, 300) : null),
    validation: item.validation && typeof item.validation === 'object' ? clone(item.validation) : null,
    curation: item.curation && typeof item.curation === 'object' ? clone(item.curation) : (typeof item.curation === 'string' ? item.curation.slice(0, 80) : null),
    updatedAt: nowIso(),
  }
}

export function readMemoryCluesImpl(root, caseId) {
  const doc = readMemoryClueDocument(root, caseId)
  return { caseId: doc.caseId, clues: doc.clues, switches: doc.switches }
}

export function saveMemoryCluesImpl(root, caseId, clues) {
  if (!Array.isArray(clues)) throw new Error('草稿线索列表无效')
  if (clues.length > 200) throw new Error('草稿线索列表过长')
  const doc = readMemoryClueDocument(root, caseId)
  doc.clues = clues.map((item, index) => normalizeMemoryClue(item, index))
  writeMemoryClueDocument(root, caseId, doc)
  return { caseId: doc.caseId, clues: doc.clues, stored: doc.clues.length }
}

export function setMemoryClueSwitchImpl(root, caseId, { conversationId = '', enabled } = {}) {
  if (typeof enabled !== 'boolean') throw new Error('草稿线索开关必须为布尔值')
  const key = normalizeConversationKey(conversationId)
  const doc = readMemoryClueDocument(root, caseId)
  const entry = { enabled, updatedAt: nowIso() }
  doc.switches[key] = entry
  writeMemoryClueDocument(root, caseId, doc)
  return { caseId: doc.caseId, conversationId: key, ...entry }
}

export function memoryClueSwitchStateImpl(root, caseId, conversationId = '') {
  const key = normalizeConversationKey(conversationId)
  const doc = readMemoryClueDocument(root, caseId)
  const entry = doc.switches[key] ?? doc.switches[''] ?? null
  return { caseId: doc.caseId, conversationId: key, enabled: entry?.enabled === true, updatedAt: entry?.updatedAt ?? null }
}

export function appendSearchRecordImpl(root, record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('搜索记录无效')
  const id = typeof record.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(record.id) ? record.id : randomUUID()
  const safe = {
    id, type: 'search_executed', action: 'search_executed',
    tool: String(record.tool ?? 'workspace_web_search'),
    query: typeof record.query === 'string' ? record.query.slice(0, 2000) : '',
    engine: typeof record.engine === 'string' ? record.engine : '',
    scope: record.scope && typeof record.scope === 'object' ? record.scope : { kind: 'public-web' },
    executed: record.executed === true, ok: record.ok === true, empty: record.empty === true,
    ...(record.error_code ? { error_code: String(record.error_code) } : {}),
    resultCount: Number.isSafeInteger(record.resultCount) ? record.resultCount : 0,
    sources: Array.isArray(record.sources)
      ? record.sources.slice(0, 12).map((s) => ({ url: String(s?.url ?? ''), title: String(s?.title ?? '').slice(0, 300) }))
      : [],
    untrusted: true, notLegalAuthority: true,
    at: typeof record.at === 'string' && record.at ? record.at : nowIso(),
  }
  const directory = join(root, 'search-records')
  mkdirSync(directory, { recursive: true })
  atomicJson(join(directory, `${id}.json`), safe)
  return safe
}

export function listSearchRecordsImpl(root, limit = 50) {
  const directory = join(root, 'search-records')
  if (!existsSync(directory)) return []
  const rows = readdirSync(directory).filter((n) => /^[a-zA-Z0-9_-]{1,80}\.json$/.test(n))
    .map((n) => loadRecordFile(join(directory, n)))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
  const count = Number.isSafeInteger(limit) ? Math.max(1, Math.min(limit, 500)) : 50
  return rows.slice(0, count)
}

function workflowJobDirectory(dataDir, runId) {
  if (typeof dataDir !== 'string' || dataDir === '') throw new Error('缺少 dataDir')
  if (typeof runId !== 'string' || !/^[0-9a-zA-Z_-]{1,80}$/.test(runId)) throw new Error('作业标识无效')
  const directory = join(dataDir, 'workspace-data', 'legal-research', 'workflow-manifests', runId)
  mkdirSync(join(directory, 'steps'), { recursive: true })
  return directory
}

function workflowArgs(first, second, third, fourth) {
  if (first && typeof first === 'object') {
    return { dataDir: first.dataDir, runId: first.runId, manifest: first.manifest, stepKey: first.stepKey, result: first.result }
  }
  return {
    dataDir: first, runId: second, manifest: third,
    stepKey: third && typeof third === 'object' && third.stepKey ? third.stepKey : undefined,
    result: fourth ?? (third && typeof third === 'object' ? third : undefined),
  }
}

export function saveRunManifest(...args) {
  const { dataDir, runId, manifest } = workflowArgs(...args)
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('作业 manifest 无效')
  const file = join(workflowJobDirectory(dataDir, runId), 'manifest.json')
  atomicJson(file, { ...manifest, runId, savedAt: nowIso() })
  return { runId, path: file }
}

export function readRunManifest(...args) {
  const { dataDir, runId } = workflowArgs(...args)
  const file = join(workflowJobDirectory(dataDir, runId), 'manifest.json')
  if (!existsSync(file)) return null
  if (lstatSync(file).isSymbolicLink()) throw new Error('作业 manifest 文件无效')
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function appendStepResult(...args) {
  const raw = workflowArgs(...args)
  const stepKey = raw.stepKey ?? raw.result?.stepKey
  if (typeof stepKey !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(stepKey)) throw new Error('步骤标识无效')
  if (!raw.result || typeof raw.result !== 'object' || Array.isArray(raw.result)) throw new Error('步骤结果无效')
  const file = join(workflowJobDirectory(raw.dataDir, raw.runId), 'steps', `${stepKey}.json`)
  atomicJson(file, { stepKey, ...raw.result, savedAt: nowIso() })
  return { runId: raw.runId, stepKey, resultId: stepKey, path: file }
}

export function readStepResult(...args) {
  const raw = workflowArgs(...args)
  const stepKey = raw.stepKey ?? raw.result?.stepKey
  if (typeof stepKey !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(stepKey)) throw new Error('步骤标识无效')
  const file = join(workflowJobDirectory(raw.dataDir, raw.runId), 'steps', `${stepKey}.json`)
  if (!existsSync(file)) return null
  if (lstatSync(file).isSymbolicLink()) throw new Error('步骤结果文件无效')
  return JSON.parse(readFileSync(file, 'utf8'))
}
