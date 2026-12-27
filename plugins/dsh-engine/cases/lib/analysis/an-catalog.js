import { randomUUID } from 'node:crypto'
import { reject } from '../../communication.js'
import {
  DEFAULT_GENERATOR_BUDGET, PRIORITIES, combineSignal, createRequestRow, displayTextOf, fileOf,
  findRequestByClientId, fingerprintDiff, handleJobFailure, masterOf, nowMs, objSchema,
  parseJsonObject, patchRequest, readRequestRow, recordOf, requestView, runModelAttempts,
  safeJson, strictSchema, trackJob, workbenchFingerprint,
} from './an-common.js'

/* ── A0241：举证清单 Planner→预算→Generator ── */

function classifyMaterial(file, record, text) {
  const name = String(file.name || '')
  if (record?.party === 'opposing' || /(反证|对方证据|对方提供)/.test(name)) return { role: 'opposing', category: 'counter' }
  if (/(受理|立案|传票|应诉|举证通知|缴费|裁定|决定书|送达回证|程序)/.test(name)) return { role: 'ours', category: 'procedural' }
  return { role: record?.party === 'opposing' ? 'opposing' : 'ours', category: String(text || '').trim() ? 'substantive' : 'unknown' }
}

function priorityOf(material) {
  if (material.category === 'procedural' || material.category === 'unknown') return 'p5'
  if (material.category === 'counter') return 'p4'
  if (/(银行|转账|流水|付款|收据|发票|交付|物流|签收)/.test(material.name)) return 'p2'
  if (/(聊天|微信|邮件|短信|通话|通知|催告|解除)/.test(material.name)) return 'p3'
  return 'p1'
}

const destinationOf = (cat) => (cat === 'unknown' ? { destination: 'gap', gapReason: 'unread' } : cat === 'counter' ? { destination: 'cross_exam_candidate' } : { destination: 'evidence_candidate' })

function indexCaseMaterials(env, caseId, wanted) {
  const files = env.evidenceStore.listByCase(caseId)
    .filter((file) => !wanted || wanted.has(file.id))
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id))
  const byFid = new Map()
  for (const record of env.db.prepare('SELECT * FROM evidence_records WHERE case_id=? AND deleted_at IS NULL ORDER BY created_at,rowid').all(caseId)) {
    if (!byFid.has(record.fid) || safeJson(record.detail, {}).party === 'opposing') byFid.set(record.fid, record)
  }
  return files.map((file) => {
    const record = byFid.get(file.id), detail = record ? safeJson(record.detail, {}) : {}
    const text = displayTextOf(env, file), info = classifyMaterial(file, detail, text)
    return {
      materialId: file.id, name: file.name, revision: file.sha256 ?? null,
      hasText: Boolean(String(text || '').trim()), chars: String(text || '').length,
      role: info.role, category: info.category, priority: priorityOf({ name: file.name, ...info }),
      recordId: record?.id ?? null, ...destinationOf(info.category),
    }
  })
}

export function startEvidenceCatalogPlan(env, caseId, input = {}) {
  const master = masterOf(env, caseId), fp = workbenchFingerprint(env, caseId)
  const wanted = Array.isArray(input.materialIds) && input.materialIds.length ? new Set(input.materialIds) : null
  const index = indexCaseMaterials(env, caseId, wanted)
  const candidateIds = index.filter((r) => r.destination !== 'gap').map((r) => r.materialId)
  const gaps = index.filter((r) => r.destination === 'gap').map((r) => ({ materialId: r.materialId, name: r.name, reason: r.gapReason, priority: r.priority }))
  const counts = {}
  for (const r of index) counts[r.priority] = (counts[r.priority] ?? 0) + 1
  const breakdown = index.filter((r) => r.destination !== 'gap').map((r) => ({ materialId: r.materialId, name: r.name, chars: r.chars, tokens: r.chars + 160 }))
  const estimated = breakdown.reduce((sum, r) => sum + r.tokens, 800)
  const limit = Number.isSafeInteger(input.budgetLimit) && input.budgetLimit > 0 ? input.budgetLimit : DEFAULT_GENERATOR_BUDGET
  const ok = estimated <= limit
  const budget = { limit, estimated, ok, overBy: ok ? 0 : estimated - limit, ...(ok ? {} : { exceeded: breakdown.slice().sort((a, b) => b.tokens - a.tokens).slice(0, 10) }) }
  const taskBrief = {
    caseId, caseTitle: master.title || master.case_no || caseId, cause: master.cause || '', ourRole: master.our_role || '',
    goal: '按优先级为本案待证事实整理可审阅的举证清单候选；只产出候选建议，不判定真伪，不写入已收证据目录。',
    materialCount: index.length, candidateCount: candidateIds.length, gapCount: gaps.length,
    priorities: PRIORITIES.map((item) => ({ ...item, count: counts[item.id] ?? 0, names: index.filter((r) => r.priority === item.id).map((r) => r.name) })),
  }
  const planId = randomUUID(), createdAt = nowMs()
  const plan = { planId, caseId, revision: fp.hash, createdAt, priorities: taskBrief.priorities, taskBrief, index, coverage: { total: index.length, candidateCount: candidateIds.length, gaps, byPriority: counts }, budget, phases: ['plan', 'budget', 'generate', 'verify'] }
  env.db.prepare('INSERT INTO case_ai_plans(id,case_id,kind,revision,plan_json,created_at) VALUES(?,?,?,?,?,?)').run(planId, caseId, 'evidence_catalog', fp.hash, JSON.stringify(plan), createdAt)
  return plan
}

function loadPlan(env, caseId, planId) {
  const row = env.db.prepare('SELECT * FROM case_ai_plans WHERE id=? AND case_id=?').get(planId, caseId)
  if (!row) reject('plan_missing', '未找到本次生成方案，请重新规划', 404)
  return safeJson(row.plan_json, {})
}

const catalogSchema = (ids) => strictSchema('evidence_catalog', ['items'], {
  items: {
    type: 'array', minItems: ids.length, maxItems: ids.length,
    items: objSchema(['materialId', 'name', 'content', 'proofObject', 'purpose'], {
      materialId: { type: 'string', enum: ids }, name: { type: 'string' }, content: { type: 'string' },
      proofObject: { type: 'string' }, purpose: { type: 'string' }, evidenceType: { type: 'string' },
      strength: { type: 'string', enum: ['high', 'medium', 'low'] },
    }),
  },
})

function validateCatalogOutput(text, ids) {
  const { data, error } = parseJsonObject(text)
  if (error) return { error }
  if (!Array.isArray(data.items)) return { error: { path: 'items', message: '缺少 items 数组' } }
  if (data.items.length !== ids.length) return { error: { path: 'items', message: `条目数 ${data.items.length} 与输入材料数 ${ids.length} 不一致` } }
  const seen = new Set(), items = []
  for (const [i, raw] of data.items.entries()) {
    if (!raw || typeof raw !== 'object') return { error: { path: `items[${i}]`, message: '条目不是对象' } }
    const materialId = typeof raw.materialId === 'string' ? raw.materialId : ''
    if (!ids.includes(materialId) || seen.has(materialId)) return { error: { path: `items[${i}].materialId`, message: '材料编号不在输入集合或重复' } }
    seen.add(materialId)
    for (const key of ['name', 'content', 'proofObject', 'purpose']) if (typeof raw[key] !== 'string' || !raw[key].trim()) return { error: { path: `items[${i}].${key}`, message: `缺少 ${key}` } }
    items.push({
      materialId, name: raw.name.trim().slice(0, 200), content: raw.content.trim().slice(0, 4000),
      proofObject: raw.proofObject.trim().slice(0, 1000), purpose: raw.purpose.trim().slice(0, 2000),
      evidenceType: typeof raw.evidenceType === 'string' ? raw.evidenceType.trim().slice(0, 100) : '',
      strength: ['high', 'medium', 'low'].includes(raw.strength) ? raw.strength : 'medium',
      modelClaimedVerified: raw.verified === true || raw.verification === 'verified',
      modelEvidenceId: typeof raw.evidenceId === 'string' ? raw.evidenceId : undefined,
    })
  }
  return seen.size === new Set(ids).size ? { items } : { error: { path: 'items', message: '存在未覆盖的输入材料编号' } }
}

function catalogPrompt(env, caseId, plan, repair) {
  const parts = plan.index.filter((r) => r.destination !== 'gap').map((r) => {
    const file = fileOf(env, caseId, r.materialId)
    return `<material id="${r.materialId}" name="${r.name}" priority="${r.priority}">\n${file ? displayTextOf(env, file) : ''}\n</material>`
  })
  return [
    '你是诉讼律师的证据整理助手。依据给定材料逐份给出可审阅的举证清单草稿候选。',
    '输出严格 JSON：{"items":[{"materialId","name","content","proofObject","purpose","evidenceType","strength"}]}。',
    '每个输入材料编号恰好出现一次，不得编造材料编号；内容只依据材料原文，不判真伪，不输出已核验标记。',
    `任务摘要：${JSON.stringify(plan.taskBrief.goal)} 优先级：${JSON.stringify(plan.priorities.map((p) => ({ id: p.id, label: p.label, names: p.names })))}`,
    repair ? `上一次输出未通过校验：${repair}。请完整重做。` : '', parts.join('\n'),
  ].filter(Boolean).join('\n')
}

async function executeCatalogJob(env, caseId, { row, plan, ids, fpBefore, phases, combined }) {
  let threadId = '', turnId = ''
  try {
    const { items } = await runModelAttempts(env, row.id, {
      title: (a) => (a === 1 ? '案件分析 · 举证清单' : '案件分析 · 举证清单结构重试'),
      displayText: '生成举证清单候选', schema: catalogSchema(ids), signal: combined, retryTurnError: true,
      buildPrompt: (err) => catalogPrompt(env, caseId, plan, err ? `${err.path}：${err.message}` : ''),
      validate: (text) => validateCatalogOutput(text, ids),
      onIds: (d) => { if (d.threadId) threadId = d.threadId; if (d.turnId) turnId = d.turnId },
      onValidateError: (err, attempt) => patchRequest(env, row.id, { progress: { phases: { ...phases, generate: 'running', attempt: attempt + 1, lastError: err } } }),
    })
    patchRequest(env, row.id, { progress: { phases: { ...phases, generate: 'done', verify: 'running' } } })
    const fileById = new Map(env.evidenceStore.listByCase(caseId).map((file) => [file.id, file]))
    const candidates = items.map((item) => ({
      id: randomUUID(), materialId: item.materialId, name: item.name, content: item.content,
      proofObject: item.proofObject, purpose: item.purpose, evidenceType: item.evidenceType, strength: item.strength,
      sourceId: item.materialId, sourceRevision: fileById.get(item.materialId)?.sha256 ?? null,
      status: 'candidate', reviewStatus: 'pending', verified: false, modelClaimedVerified: item.modelClaimedVerified === true,
    }))
    const fpAfter = workbenchFingerprint(env, caseId), stale = fpAfter.hash !== fpBefore.hash
    const finalResult = {
      candidates, excluded: plan.coverage.gaps, baseline: { fingerprint: fpBefore.hash },
      baselineStale: stale, staleReasons: stale ? fingerprintDiff(fpBefore, fpAfter) : [],
      keptAsCandidate: true, applied: false, phases: { plan: 'done', budget: 'done', generate: 'done', verify: 'done' },
    }
    patchRequest(env, row.id, { status: 'completed', result: finalResult, progress: { phases: finalResult.phases } })
  } catch (error) {
    await handleJobFailure(env, row.id, { aborted: combined.aborted, threadId, turnId, error, extraPhases: { budget: 'done' } })
  } finally { env.jobs.delete(row.id) }
}

export function runEvidenceCatalogGenerator(env, caseId, input, actor, signal) {
  masterOf(env, caseId)
  const plan = input.planId ? loadPlan(env, caseId, input.planId) : startEvidenceCatalogPlan(env, caseId, input)
  if (plan.caseId !== caseId) reject('plan_missing', '生成方案不属于本案', 404)
  const fpBefore = workbenchFingerprint(env, caseId)
  if (plan.revision && plan.revision !== fpBefore.hash) reject('plan_stale', '案件材料或目录已在规划后变化，请重新规划', 409)
  const existing = findRequestByClientId(env, caseId, 'evidence_catalog', input.clientRequestId)
  if (existing) return { request: requestView(existing), planId: plan.planId }
  const ids = plan.index.filter((r) => r.destination !== 'gap').map((r) => r.materialId)
  if (!ids.length) reject('no_candidate_materials', '所选材料没有可生成候选的对象（全部为未解析缺口）', 422)
  if (!plan.budget.ok) {
    const detail = (plan.budget.exceeded || []).map((r) => `${r.name}:${r.tokens}`).join('、')
    reject('generator_budget_exceeded', `预算超限：预计 ${plan.budget.estimated} tokens，超出 ${plan.budget.overBy}；未截断任何材料。主要占用：${detail}`, 422)
  }
  const phases = { plan: 'done', budget: 'done', generate: 'running', verify: 'pending' }
  const row = createRequestRow(env, {
    caseId, kind: 'evidence_catalog', input: { planId: plan.planId, materialIds: ids },
    base: { fingerprint: fpBefore.hash, planId: plan.planId }, progress: { phases }, clientRequestId: input.clientRequestId || '',
  })
  const { controller, combined } = combineSignal(signal)
  trackJob(env, row.id, controller, executeCatalogJob(env, caseId, { row, plan, ids, fpBefore, phases, combined }))
  return { request: requestView(readRequestRow(env, caseId, row.id)), planId: plan.planId }
}

/* ── A0232：8 列证据目录案件侧快照 ── */

const CATALOG_COLUMNS = ['序号', '证据名称', '证据来源', '证明内容', '证据种类', '页码', '原件/复印件', '备注']

function buildCatalogRows(env, caseId, groups, entries, records, startSerial) {
  let serial = startSerial
  const rows = [], groupsOut = []
  const emit = (entry) => {
    const record = records.get(entry.evidenceId), detail = record.detail || {}, file = fileOf(env, caseId, record.fid)
    serial += 1
    const pageStart = Number.isSafeInteger(detail.pageStart) ? detail.pageStart : 1
    const pageEnd = Number.isSafeInteger(detail.pageEnd) ? detail.pageEnd : pageStart
    rows.push({
      serial: String(serial), name: record.name,
      source: String(detail.originalLocation || '').trim() || String(file?.name ?? '').trim(),
      proof: [detail.content, detail.purpose].map((v) => String(v ?? '').trim()).filter(Boolean).join('；'),
      type: String(detail.evidenceType ?? '').trim(), page: pageStart === pageEnd ? String(pageStart) : `${pageStart}-${pageEnd}`,
      original: detail.isOriginal === true ? '原件' : '复印件', remark: String(detail.summary ?? '').trim(),
      evidenceId: record.id, fid: record.fid, sourceId: detail.sourceId ?? record.fid, evidenceRevision: record.revision,
    })
    return rows.length - 1
  }
  for (const g of groups) {
    const members = entries.filter((e) => (e.groupId ?? null) === g.id)
    if (members.length) groupsOut.push({ id: g.id, title: g.title, proofPurpose: g.proofPurpose || '', rowIndexes: members.map(emit) })
  }
  const ungrouped = entries.filter((e) => (e.groupId ?? null) === null)
  if (ungrouped.length) groupsOut.push({ id: null, title: groupsOut.length ? '未分组' : '', proofPurpose: '', rowIndexes: ungrouped.map(emit) })
  return { rows, groupsOut }
}

function validateCatalogAttachments(env, caseId, rawAttachments) {
  return (Array.isArray(rawAttachments) ? rawAttachments : []).map((raw) => {
    const sourceId = typeof raw?.sourceId === 'string' ? raw.sourceId : ''
    let file = fileOf(env, caseId, sourceId)
    if (!file) {
      const rec = env.db.prepare('SELECT fid FROM evidence_records WHERE case_id=? AND (id=? OR fid=?) AND deleted_at IS NULL LIMIT 1').get(caseId, sourceId, sourceId)
      if (rec) file = fileOf(env, caseId, rec.fid)
    }
    if (!file) reject('attachment_source_invalid', '附件来源不属于本案材料：' + sourceId, 422)
    const kind = ['image', 'pdf', 'video_frame'].includes(raw.kind) ? raw.kind : 'image'
    const rawPages = Array.isArray(raw.pages) ? raw.pages : []
    if (!rawPages.length) reject('attachment_pages_incomplete', '附件缺少页数据：' + sourceId, 422)
    const pages = rawPages.map((page) => {
      const pageNo = Number(page?.page)
      if (!Number.isSafeInteger(pageNo) || pageNo < 1) reject('attachment_pages_incomplete', '附件页码无效', 422)
      const dataBase64 = typeof page?.dataBase64 === 'string' ? page.dataBase64 : ''
      if (!dataBase64) reject('attachment_pages_incomplete', `附件第 ${pageNo} 页缺少图像数据`, 422)
      let bytes; try { bytes = Buffer.from(dataBase64, 'base64') } catch { bytes = Buffer.alloc(0) }
      if (!bytes.length) reject('attachment_pages_incomplete', `附件第 ${pageNo} 页图像数据为空`, 422)
      return { page: pageNo, segment: Number.isSafeInteger(page?.segment) ? page.segment : null, frame: Number.isSafeInteger(page?.frame) ? page.frame : null, time: typeof page?.time === 'string' ? page.time : '', dataBase64, mime: typeof page?.mime === 'string' ? page.mime : 'image/png' }
    })
    const seen = new Set(pages.map((p) => p.page)), maxPage = Math.max(...pages.map((p) => p.page)), missing = []
    for (let n = 1; n <= maxPage; n++) if (!seen.has(n)) missing.push(n)
    if (missing.length) reject('attachment_pages_incomplete', `附件 ${sourceId} 缺少第 ${missing.join('、')} 页，未生成目录`, 422)
    if (kind === 'video_frame' && pages.some((p) => p.frame === null)) reject('attachment_pages_incomplete', '视频截图仅可选帧，请提供 frame', 422)
    pages.sort((a, b) => a.page - b.page || (a.segment ?? 0) - (b.segment ?? 0))
    return { sourceId: file.id, evidenceRecordId: null, name: file.name, kind, pages, pageCount: maxPage, segments: pages.length }
  })
}

export function buildEvidenceCatalog(env, caseId, input = {}) {
  const master = masterOf(env, caseId)
  const batchRow = input.batchId
    ? env.db.prepare('SELECT * FROM evidence_batches WHERE case_id=? AND id=?').get(caseId, input.batchId)
    : env.db.prepare('SELECT * FROM evidence_batches WHERE case_id=? ORDER BY sequence,id LIMIT 1').get(caseId)
  if (!batchRow) reject('batch_missing', '本案尚无证据目录批次，请先在证据工作台建立批次', 404)
  const groups = env.db.prepare('SELECT id,title,proof_purpose AS proofPurpose,sort FROM evidence_groups WHERE batch_id=? ORDER BY sort,id').all(batchRow.id)
  const entries = env.db.prepare('SELECT evidence_id AS evidenceId,group_id AS groupId,sort,excluded,reason FROM batch_entries WHERE batch_id=? ORDER BY position,sort').all(batchRow.id).filter((e) => !e.excluded)
  const records = new Map()
  for (const entry of entries) {
    if (records.has(entry.evidenceId)) continue
    const row = recordOf(env, caseId, entry.evidenceId)
    if (!row) reject('evidence_missing', '目录批次引用的证据不存在或已删除：' + entry.evidenceId, 404)
    records.set(entry.evidenceId, row)
  }
  const prior = env.db.prepare('SELECT COUNT(*) AS n FROM batch_entries e JOIN evidence_batches b ON b.id=e.batch_id WHERE b.case_id=? AND b.sequence<? AND e.excluded=0').get(caseId, batchRow.sequence)
  const startBase = Number(prior?.n ?? 0)
  const { rows, groupsOut } = buildCatalogRows(env, caseId, groups, entries, records, startBase)
  const flat = groupsOut.every((g) => g.id === null) && groupsOut.length === 1 && !groupsOut[0].title
  const attachments = validateCatalogAttachments(env, caseId, input.attachments)
  const catalog = {
    schemaVersion: 1, caseId, title: typeof input.title === 'string' && input.title.trim() ? input.title.trim() : '证据目录',
    caseNo: typeof input.caseNo === 'string' ? input.caseNo.trim() : String(master.case_no ?? '').trim(),
    court: typeof input.court === 'string' ? input.court.trim() : String(master.court ?? '').trim(),
    columns: CATALOG_COLUMNS, rows, groups: groupsOut, flat: Boolean(flat),
    batch: { id: batchRow.id, title: batchRow.title, status: batchRow.status, sequence: batchRow.sequence, revision: batchRow.revision },
    startSerial: startBase + 1, attachments,
    totals: { items: rows.length, groups: groupsOut.length, attachments: attachments.length, attachmentPages: attachments.reduce((sum, item) => sum + item.pages.length, 0) },
  }
  env.evidenceStore.appendAudit('evidence_catalog_built', caseId, { batchId: batchRow.id, items: rows.length, attachments: attachments.length })
  return { catalog }
}
