import { reject } from '../../communication.js'
import { sourcePages } from '../../evidence-integrity.js'
import {
  ITEM_KINDS, ITEM_KIND_LABEL, combineSignal, createRequestRow, handleJobFailure,
  masterOf, objSchema, parseJsonObject, patchRequest, readRequestRow, requestView,
  runModelAttempts, safeJson, strictSchema, trackJob, workbenchFingerprint,
} from './an-common.js'

/* ── A0243：深度取证（deep 回读页块；first-pass 只摘要）── */

const deepSchema = () => strictSchema('deep_research', ['items'], {
  summary: { type: 'string' },
  items: {
    type: 'array', minItems: 1,
    items: objSchema(['kind', 'text'], {
      kind: { type: 'string', enum: ITEM_KINDS }, text: { type: 'string' },
      references: { type: 'array', items: objSchema(['materialId', 'page', 'quote'], { materialId: { type: 'string' }, page: { type: 'number' }, quote: { type: 'string' } }) },
    }),
  },
})

function validateDeepOutput(text) {
  const { data, error } = parseJsonObject(text)
  if (error) return { error }
  if (!Array.isArray(data.items) || !data.items.length) return { error: { path: 'items', message: '缺少非空 items 数组' } }
  const items = []
  for (const [i, raw] of data.items.entries()) {
    if (!raw || typeof raw !== 'object') return { error: { path: `items[${i}]`, message: '条目不是对象' } }
    if (!ITEM_KINDS.includes(raw.kind)) return { error: { path: `items[${i}].kind`, message: '事实类别须为 source_fact/statement/court_finding/counsel_judgment' } }
    if (typeof raw.text !== 'string' || !raw.text.trim()) return { error: { path: `items[${i}].text`, message: '缺少分析正文' } }
    items.push({ kind: raw.kind, kindLabel: ITEM_KIND_LABEL[raw.kind], text: raw.text.trim().slice(0, 4000), rawReferences: Array.isArray(raw.references) ? raw.references : [] })
  }
  return { value: { summary: typeof data.summary === 'string' ? data.summary.trim() : '', items } }
}

function deepPrompt({ mode, blocks, summaries, instruction, repair }) {
  const lines = [
    '你是诉讼律师的取证分析助手，只依据给定原文输出严格 JSON。',
    '输出：{"summary":"...","items":[{"kind":"source_fact|statement|court_finding|counsel_judgment","text":"...","references":[{"materialId":"...","page":1,"quote":"逐字原文"}]}]}。',
    '来源事实与当事人陈述、法院认定、律师判断必须分 kind，不得混并；引用必须逐字来自给出的页块，未读到的页不得引用。',
    instruction ? `补充要求：${instruction}` : '', repair ? `上一次输出未通过校验：${repair}。请完整重做。` : '',
  ]
  if (mode === 'deep') {
    lines.push('以下为已回读的页块（未列出的页未读取）：', ...blocks.map((b) => `<block materialId="${b.materialId}" page="${b.page}" revision="${b.revision}">\n${b.text}\n</block>`))
  } else {
    lines.push('以下为材料摘要（first-pass 快速摘要路径，未回读原文页块）：', ...summaries.map((r) => `<summary materialId="${r.materialId}" name="${r.name}">\n${r.summary}\n</summary>`))
  }
  return lines.filter(Boolean).join('\n')
}

function loadDeepResume(env, caseId, resumeFrom) {
  if (!resumeFrom) return null
  const prior = readRequestRow(env, caseId, resumeFrom)
  if (prior.kind !== 'deep_research' || prior.status !== 'completed') reject('resume_unavailable', '续跑来源不存在或尚未完成', 404)
  const priorResult = safeJson(prior.result_json, {})
  if (priorResult.mode !== 'deep') reject('resume_unavailable', '仅 deep 取证任务可续跑', 409)
  const map = new Map()
  for (const item of priorResult.coverage?.materials || []) {
    if (item?.materialId) map.set(item.materialId, { sourceRevision: item.sourceRevision ?? item.revision ?? null, readPageNumbers: Array.isArray(item.readPageNumbers) ? item.readPageNumbers : [] })
  }
  return { id: resumeFrom, map, result: priorResult }
}

function collectDeepInputs(env, caseId, wanted, depth, resume, maxPages) {
  const coverageMaterials = [], readMap = new Map(), blocks = [], summaries = []
  let totalBlocks = 0, totalSkipped = 0
  const limit = Number.isSafeInteger(maxPages) && maxPages > 0 ? maxPages : null
  for (const id of wanted) {
    const raw = env.evidenceStore.get(id), file = raw && raw.caseId === caseId ? raw : null
    if (!file) {
      coverageMaterials.push({ materialId: id, name: raw?.name ?? '', status: 'unindexed', reason: raw ? 'cross_case' : 'not_found', readPages: 0, totalPages: 0, omittedPages: [], readPageNumbers: [], skippedPages: [], newPages: 0, sourceRevision: null })
      continue
    }
    if (depth === 'deep') {
      const pages = sourcePages(env.evidenceStore, env.evPaths, file), prior = resume?.map.get(file.id)
      const priorSet = new Set(prior && prior.sourceRevision === file.sha256 && prior.readPageNumbers.length ? prior.readPageNumbers : [])
      const read = [], omitted = [], skipped = []
      for (const p of pages) {
        totalBlocks++
        if (priorSet.has(p.page)) { skipped.push(p.page); totalSkipped++; continue }
        if (String(p.text || '').trim()) read.push({ page: p.page, text: p.text, revision: p.revision })
        else omitted.push(p.page)
      }
      const usable = limit ? read.filter((i) => i.page <= limit) : read
      const allOmitted = [...new Set([...omitted, ...(limit ? read.filter((i) => i.page > limit).map((i) => i.page) : [])])].sort((a, b) => a - b)
      const readPageNumbers = [...skipped, ...usable.map((i) => i.page)].sort((a, b) => a - b)
      const status = !readPageNumbers.length ? 'unparsed' : (allOmitted.length || pages.length - readPageNumbers.length - allOmitted.length > 0) ? 'partial' : 'read'
      coverageMaterials.push({
        materialId: file.id, name: file.name, status, readPages: readPageNumbers.length, newPages: usable.length, skippedPages: skipped,
        totalPages: pages.length, omittedPages: allOmitted, readPageNumbers, revision: file.sha256 ?? null, sourceRevision: file.sha256 ?? null,
        ...(!readPageNumbers.length ? { reason: pages.length ? 'empty_text' : 'no_pages' } : {}),
      })
      readMap.set(file.id, { present: true, sha: file.sha256 ?? null, expectedSha: file.sha256 ?? null, pages: usable })
      for (const item of usable) blocks.push({ materialId: file.id, page: item.page, text: item.text, revision: item.revision, sourceRevision: file.sha256 ?? null })
    } else {
      const text = String(env.evidenceStore.getText(file.id) ?? '').trim()
      summaries.push({ materialId: file.id, name: file.name, summary: text ? text.slice(0, 400) : '（无可用摘要，材料未解析）' })
      coverageMaterials.push({ materialId: file.id, name: file.name, status: text ? 'summary' : 'unparsed', readPages: 0, totalPages: 0, omittedPages: [], readPageNumbers: [], skippedPages: [], newPages: 0, sourceRevision: file.sha256 ?? null, ...(text ? {} : { reason: 'empty_text' }) })
      readMap.set(file.id, { present: true, sha: file.sha256 ?? null, expectedSha: file.sha256 ?? null, pages: [] })
    }
  }
  return { coverageMaterials, readMap, blocks, summaries, totalBlocks, totalSkipped }
}

function verifyDeepItems(env, caseId, wanted, depth, readMap, outcomeItems) {
  const currentSha = new Map(wanted.map((id) => {
    const raw = env.evidenceStore.get(id)
    return [id, raw && raw.caseId === caseId ? raw.sha256 ?? null : undefined]
  }))
  const strippedAll = []
  let validRefCount = 0
  const items = outcomeItems.map((item) => {
    const refs = [], stripped = []
    if (depth === 'deep') {
      for (const raw of item.rawReferences) {
        const materialId = typeof raw?.materialId === 'string' ? raw.materialId : typeof raw?.evidenceId === 'string' ? raw.evidenceId : ''
        const page = Number.isSafeInteger(Number(raw?.page)) ? Number(raw.page) : 0, quote = typeof raw?.quote === 'string' ? raw.quote : ''
        const snap = readMap.get(materialId)
        if (!snap || !snap.present) { stripped.push({ materialId, page, quote, reason: 'wrong_material' }); continue }
        if (!currentSha.has(materialId) || currentSha.get(materialId) !== snap.sha) { stripped.push({ materialId, page, quote, reason: 'source_revision_changed' }); continue }
        const block = snap.pages.find((row) => row.page === page)
        if (!block || !String(block.text || '').trim()) { stripped.push({ materialId, page, quote, reason: 'unread_block' }); continue }
        if (!quote || !String(block.text).includes(quote)) { stripped.push({ materialId, page, quote, reason: 'quote_mismatch' }); continue }
        refs.push({ materialId, page, quote, sourceRevision: snap.sha, blockId: `${materialId}:${page}`, verified: true, verification: 'verified' })
      }
    } else {
      for (const raw of item.rawReferences) stripped.push({ materialId: raw?.materialId ?? raw?.evidenceId ?? '', page: raw?.page ?? null, quote: raw?.quote ?? '', reason: 'first_pass_summary_unverified' })
    }
    validRefCount += refs.length
    strippedAll.push(...stripped)
    return { kind: item.kind, kindLabel: item.kindLabel, text: item.text, references: refs, stripped, unanchored: refs.length === 0 }
  })
  return { items, strippedAll, validRefCount }
}

async function executeDeepJob(env, caseId, { row, depth, wanted, input, resume, combined }) {
  let threadId = '', turnId = ''
  try {
    const { coverageMaterials, readMap, blocks, summaries, totalBlocks, totalSkipped } = collectDeepInputs(env, caseId, wanted, depth, resume, input.maxPagesPerMaterial)
    if (!coverageMaterials.some((item) => item.status !== 'unindexed')) reject('deep_no_materials', '所选材料均不属于本案或不存在，未调用模型', 422)
    if (depth === 'deep' && !blocks.length) {
      if (totalSkipped > 0 && coverageMaterials.every((item) => item.status === 'read')) {
        const result = { ...resume.result, resumedFrom: resume.id, alreadyComplete: true, coverage: { ...resume.result.coverage, materials: coverageMaterials, blocksRead: 0, skippedPages: totalSkipped }, phases: { plan: 'done', generate: 'done', verify: 'done' } }
        patchRequest(env, row.id, { status: 'completed', result, progress: { phases: result.phases } })
        return { request: requestView(readRequestRow(env, caseId, row.id)), result }
      }
      const message = '选定材料没有可回读的有效页块（未解析/空文本），deep 失败，不生成“已核”结果'
      patchRequest(env, row.id, { status: 'failed', errorCode: 'deep_no_valid_blocks', errorMessage: message, progress: { phases: { plan: 'done', generate: 'failed', verify: 'skipped' } } })
      reject('deep_no_valid_blocks', message, 422)
    }
    const { value: outcome } = await runModelAttempts(env, row.id, {
      title: depth === 'deep' ? '案件分析 · 深度取证' : '案件分析 · 快速摘要',
      displayText: depth === 'deep' ? '回读原文页块取证' : '摘要路径快速分析',
      schema: deepSchema(), signal: combined, retryTurnError: true, validate: validateDeepOutput,
      buildPrompt: (err) => deepPrompt({ mode: depth, blocks, summaries, instruction: input.instruction || '', repair: err ? `${err.path}：${err.message}` : '' }),
      onIds: (d) => { if (d.threadId) threadId = d.threadId; if (d.turnId) turnId = d.turnId },
    })
    patchRequest(env, row.id, { progress: { phases: { plan: 'done', generate: 'done', verify: 'running' } } })
    const { items, strippedAll, validRefCount } = verifyDeepItems(env, caseId, wanted, depth, readMap, outcome.items)
    const coverage = {
      depth, source: depth === 'deep' ? 'material_blocks' : 'summary', blocksRead: blocks.length, totalBlocks,
      skippedPages: totalSkipped, resumedFrom: resume?.id ?? null, materials: coverageMaterials,
      validReferences: validRefCount, stripped: strippedAll,
      complete: depth === 'deep' && (blocks.length + totalSkipped) === totalBlocks && coverageMaterials.every((i) => i.status === 'read' && !i.omittedPages.length),
    }
    const result = { mode: depth, depth, source: depth === 'deep' ? 'material_blocks' : 'summary', summary: outcome.summary, items, coverage, verified: depth === 'deep' && validRefCount > 0, firstPass: depth === 'first-pass', phases: { plan: 'done', generate: 'done', verify: 'done' } }
    patchRequest(env, row.id, { status: 'completed', result, progress: { phases: result.phases } })
    return { request: requestView(readRequestRow(env, caseId, row.id)), result }
  } catch (error) {
    if (error.code === 'deep_no_valid_blocks' || error.code === 'deep_no_materials') throw error
    const code = await handleJobFailure(env, row.id, { aborted: combined.aborted, threadId, turnId, error })
    if (code === 'cancelled') reject('cancelled', error.message || '深度取证已取消', 409)
    if (code === 'schema_validation_failed') reject(code, error.message || '模型输出校验失败', 422)
    reject(code, error.message || '深度取证未完成', 502)
  } finally { env.jobs.delete(row.id) }
}

export async function runDeepResearch(env, caseId, input, actor, signal) {
  masterOf(env, caseId)
  const depth = input.depth
  if (!['deep', 'first-pass'].includes(depth)) reject('invalid_depth', '请选择 deep 或 first-pass 取证深度', 422)
  const wanted = Array.isArray(input.materialIds) && input.materialIds.length ? input.materialIds : env.evidenceStore.listByCase(caseId).map((f) => f.id)
  const row = createRequestRow(env, {
    caseId, kind: 'deep_research', input: { depth, materialIds: wanted, instruction: input.instruction || '' },
    base: { revision: workbenchFingerprint(env, caseId).hash }, progress: { phases: { plan: 'done', generate: 'running', verify: 'pending' } },
  })
  const { controller, combined } = combineSignal(signal)
  const resume = loadDeepResume(env, caseId, input.resumeFrom)
  return trackJob(env, row.id, controller, executeDeepJob(env, caseId, { row, depth, wanted, input, resume, combined }))
}
