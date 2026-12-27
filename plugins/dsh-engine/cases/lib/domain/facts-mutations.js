/**
 * 事实底稿写入变更：事实规范化、来源锚校验/挂载、成对留痕决定与事务保存。
 */
import { invalid, missing, trimStr } from '../shared.js'
import { computeDigests, factContentHash } from './facts-digests.js'
import {
  CLAIM_DIRECTIONS, CLAIM_STANCES, CONFIDENCE_LEVELS, CONFIDENCE_TIERS,
  FACT_STATUSES, MAX_FACTS, RELATIONS,
  allocateFid, assertExpectedRevision, claimBool, importCasefile,
  loadSheet, now, runImmediate, writeSheet,
} from './facts-store.js'

/** 来源锚核验（A0206）：sourceId 必须存在且同案。 */
export async function assertSourceAnchored(deps, caseId, anchor) {
  if (!anchor || typeof anchor !== 'object') throw invalid('来源锚必须是对象')
  const sourceId = trimStr(anchor.sourceId)
  if (!sourceId) throw invalid('来源锚需要 sourceId')
  const materials = await deps.materials(caseId)
  const material = materials.find((row) => row.id === sourceId)
  if (!material) throw missing(`来源锚 sourceId 不存在或不属于本案：${sourceId}`)
  return material
}

function normalizeAnchor(anchor, material) {
  const out = {
    sourceId: String(anchor.sourceId),
    sourceRevision: String(anchor.sourceRevision ?? material.sha256 ?? material.revision ?? ''),
    page: Number.isInteger(anchor.page) ? anchor.page : null,
    paragraph: Number.isInteger(anchor.paragraph) ? anchor.paragraph : null,
    startOffset: Number.isInteger(anchor.startOffset) ? anchor.startOffset : null,
    endOffset: Number.isInteger(anchor.endOffset) ? anchor.endOffset : null,
    quote: typeof anchor.quote === 'string' ? anchor.quote : '',
    relation: RELATIONS.includes(anchor.relation) ? anchor.relation : 'support',
    factStatus: FACT_STATUSES.includes(anchor.factStatus) ? anchor.factStatus : 'material',
    createdAt: now(),
  }
  if (!out.sourceRevision) throw invalid('来源锚需要 sourceRevision（材料版本号）')
  return out
}

function defaultFactTemplate() {
  return {
    fid: '', text: '', item: '', date: '', dateCertainty: 'exact', parties: [], issue: '',
    displayOrder: 0, deleted: false, factStatus: 'material', sources: [], pairTraces: [],
    factVersion: 1, contentHash: '', updatedAt: now(),
  }
}

function applyClaimFields(input, next) {
  // P09-W51：判断三标与来源引用逐条保存；非法取值具名 400，不静默兜底。
  const enums = [
    ['stance', CLAIM_STANCES],
    ['confidenceTier', CONFIDENCE_TIERS],
    ['direction', CLAIM_DIRECTIONS],
    ['confLaw', CONFIDENCE_LEVELS],
    ['confEvid', CONFIDENCE_LEVELS],
  ]
  for (const [key, allowed] of enums) {
    if (input[key] !== undefined) {
      if (!allowed.includes(input[key])) throw invalid(`${key} 只允许 ${allowed.join('/')}`)
      next[key] = input[key]
    }
  }
  if (input.sourceRef !== undefined) {
    if (typeof input.sourceRef !== 'string' || input.sourceRef.length > 500) throw invalid('sourceRef 必须是 ≤500 字字符串（来源引用）')
    next.sourceRef = input.sourceRef
  }
  for (const key of ['amountClass', 'dateClass', 'group']) {
    if (input[key] !== undefined) {
      if (typeof input[key] !== 'string' || input[key].length > 80) throw invalid(`${key} 必须是 ≤80 字字符串`)
      next[key] = input[key]
    }
  }
  if (input.decisive !== undefined) {
    if (typeof input.decisive !== 'boolean' && !['是', '否'].includes(input.decisive)) throw invalid('decisive 只允许布尔值或 是/否')
    next.decisive = claimBool(input.decisive)
  }
}

function normalizeFactInput(input, existing) {
  const fact = existing ?? defaultFactTemplate()
  const next = { ...fact }
  if (input.text !== undefined) {
    if (typeof input.text !== 'string') throw invalid('事实文字必须是字符串')
    if (input.text !== fact.text) {
      next.text = input.text
      next.contentHash = factContentHash(input.text)
      next.factVersion = fact.factVersion + 1
      // 修正文不悄移旧锚：来源锚原样保留（旧锚指向旧版本核对面，见 A0206）。
    }
  }
  for (const key of ['item', 'date', 'issue']) {
    if (input[key] !== undefined) {
      if (typeof input[key] !== 'string') throw invalid(`${key} 必须是字符串`)
      next[key] = input[key]
    }
  }
  if (input.dateCertainty !== undefined) {
    if (!['exact', 'month', 'year', 'range'].includes(input.dateCertainty)) throw invalid('日期精度只允许 exact/month/year/range')
    next.dateCertainty = input.dateCertainty
  }
  if (input.parties !== undefined) {
    if (!Array.isArray(input.parties) || !input.parties.every((p) => typeof p === 'string')) throw invalid('parties 必须是字符串数组')
    next.parties = input.parties
  }
  if (input.factStatus !== undefined) {
    if (!FACT_STATUSES.includes(input.factStatus)) throw invalid(`factStatus 只允许 ${FACT_STATUSES.join('/')}`)
    next.factStatus = input.factStatus
  }
  if (input.displayOrder !== undefined) {
    if (!Number.isSafeInteger(input.displayOrder) || input.displayOrder < 1) throw invalid('displayOrder 必须是正整数（重排只改显示序号，不改 FID）')
    next.displayOrder = input.displayOrder
  }
  applyClaimFields(input, next)
  next.updatedAt = now()
  return next
}

function applyFactOperation(payload, op, touched) {
  if (!op || typeof op !== 'object') throw invalid('operations 项必须是对象')
  if (op.op === 'add') {
    if (payload.facts.length >= MAX_FACTS) throw invalid('底稿事实数已达上限')
    const fid = allocateFid(payload)
    const fact = normalizeFactInput(op.fact ?? {})
    fact.factVersion = 1
    fact.fid = fid
    fact.displayOrder = fact.displayOrder || payload.facts.length + 1
    payload.facts.push(fact)
    payload.used.push(fid)
    touched.push({ op: 'add', fid })
    return
  }
  if (op.op === 'reorder') {
    if (!Array.isArray(op.order)) throw invalid('reorder 需要 order 数组（fid 顺序）')
    const known = new Set(payload.facts.filter((row) => !row.deleted).map((row) => row.fid))
    if (op.order.length !== known.size || !op.order.every((fid) => known.has(fid)))
      throw invalid('reorder 的 order 必须恰好覆盖全部未删除事实（重排不改 FID/内容）')
    for (const fid of op.order) payload.facts.find((row) => row.fid === fid).displayOrder = op.order.indexOf(fid) + 1
    touched.push({ op: 'reorder' })
    return
  }
  if (!['update', 'delete', 'restore'].includes(op.op)) throw invalid(`未知操作：${op.op}`)
  const fact = payload.facts.find((row) => row.fid === op.fid)
  if (!fact) throw missing(`事实不存在：${op.fid}`)
  if (op.op === 'update') {
    if (fact.deleted) throw invalid(`事实 ${op.fid} 已删除（墓碑），不可修改；如需恢复请显式恢复`)
    Object.assign(fact, normalizeFactInput(op.patch ?? {}, fact))
  } else if (op.op === 'delete') {
    if (!fact.deleted) {
      fact.deleted = true
      fact.deletedAt = now()
      if (!payload.deleted.includes(fact.fid)) payload.deleted.push(fact.fid)
    }
  } else {
    fact.deleted = false
    delete fact.deletedAt
    payload.deleted = payload.deleted.filter((fid) => fid !== fact.fid)
  }
  touched.push({ op: op.op, fid: fact.fid })
}

function addFactSourceInTx(payload, fid, anchor, aiSuggestion, finalText, reason, actor) {
  const fact = payload.facts.find((row) => row.fid === fid)
  if (!fact) throw missing(`事实不存在：${fid}`)
  if (fact.deleted) throw invalid(`事实 ${fid} 已删除（墓碑），不可挂锚`)
  const normalized = normalizeAnchor(anchor, payload.__materialHints?.[anchor.sourceId] ?? {})
  const duplicate = fact.sources.some(
    (row) =>
      row.sourceId === normalized.sourceId && row.sourceRevision === normalized.sourceRevision &&
      row.page === normalized.page && row.paragraph === normalized.paragraph &&
      row.startOffset === normalized.startOffset && row.endOffset === normalized.endOffset &&
      row.quote === normalized.quote && row.relation === normalized.relation,
  )
  if (!duplicate) fact.sources.push(normalized)
  fact.pairTraces.push({
    action: duplicate ? 'source-duplicate' : 'source',
    aiSuggestion: aiSuggestion ?? '', finalText: finalText ?? JSON.stringify(normalized),
    reason: reason ?? '', objectType: 'fact_source', objectId: fid,
    objectRevision: fact.factVersion, author: actor, at: now(),
  })
  return fact
}

function recordPairDecisionInTx(payload, decision, actor) {
  if (!decision || typeof decision !== 'object') throw invalid('decision 必须是对象')
  const action = decision.action
  if (!['accept', 'modify', 'reject', 'reopen'].includes(action)) throw invalid('decision.action 只允许 accept/modify/reject/reopen')
  const objectType = String(decision.objectType ?? 'fact')
  const objectId = String(decision.objectId ?? '')
  if (!objectId) throw invalid('decision 需要 objectId')
  const fact = payload.facts.find((row) => row.fid === objectId)
  if (objectType === 'fact' && !fact) throw missing(`事实不存在：${objectId}`)
  const objectRevision = fact && objectType === 'fact' ? fact.factVersion : Number(decision.objectRevision ?? 0) || null
  const duplicate = (fact?.pairTraces ?? payload.pair_traces).some(
    (row) =>
      row.objectType === objectType && row.objectId === objectId && row.action === action &&
      (row.finalText ?? '') === (decision.finalText ?? '') &&
      (row.aiSuggestion ?? '') === (decision.aiSuggestion ?? '') && (row.reason ?? '') === (decision.reason ?? ''),
  )
  if (duplicate) return { duplicate: true }
  if (action === 'modify' || action === 'accept') {
    if (typeof decision.finalText !== 'string' || !decision.finalText.trim()) throw invalid('accept/modify 必须带人工定稿文字 finalText')
    if (fact) {
      if (decision.finalText !== fact.text) {
        fact.text = decision.finalText
        fact.contentHash = factContentHash(decision.finalText)
        fact.factVersion += 1
      }
      if (decision.aiSuggestion && !fact.aiCandidate) fact.aiCandidate = String(decision.aiSuggestion)
      if (fact.factStatus === 'ai_candidate') fact.factStatus = 'finding'
    }
  }
  const trace = {
    action, aiSuggestion: decision.aiSuggestion ?? '无 AI 原始建议', finalText: decision.finalText ?? '未形成替代文本',
    reason: decision.reason ?? '', objectType, objectId, objectRevision,
    ...(fact && objectType === 'fact' ? { resultRevision: fact.factVersion } : {}),
    author: decision.author ?? actor, at: now(),
  }
  if (fact) fact.pairTraces.push(trace)
  payload.pair_traces.push(trace)
  return trace
}

/** 单事务保存：FID 分配/增删改/重排/导入/成对留痕/三摘要 同一 BEGIN IMMEDIATE 内完成。 */
export function saveFactSheet(db, registry, caseId, input, actor = 'local operator') {
  return runImmediate(db, () => {
    const sheet = loadSheet(db, caseId)
    assertExpectedRevision(sheet, input.expectedRevision)
    const payload = sheet.payload
    const touched = []
    if (input.importCasefile) touched.push({ op: 'import', count: importCasefile(payload, input.importCasefile) })
    if (Array.isArray(input.operations)) for (const op of input.operations) applyFactOperation(payload, op, touched)
    if (Array.isArray(input.sources)) {
      for (const item of input.sources) {
        addFactSourceInTx(payload, item.fid, item.anchor, item.aiSuggestion, item.finalText, item.reason, actor)
        touched.push({ op: 'source', fid: item.fid })
      }
    }
    if (Array.isArray(input.decisions)) {
      for (const decision of input.decisions) {
        recordPairDecisionInTx(payload, decision, actor)
        touched.push({ op: 'decision', objectId: decision.objectId })
      }
    }
    payload.digest_context = input.digestContext ?? payload.digest_context ?? { caseType: '', claims: [], defenses: [], proceduralPosture: '' }
    const ctx = payload.digest_context
    payload.digests = computeDigests(payload, {
      caseId, caseType: ctx.caseType ?? '', claims: ctx.claims ?? [], defenses: ctx.defenses ?? [],
      proceduralPosture: ctx.proceduralPosture ?? '', framework: ctx.framework ?? '',
      methodologyVersion: ctx.methodologyVersion, classification: ctx.classification,
    })
    payload.digest_input = payload.digests.input
    delete payload.digests.input
    const revision = writeSheet(db, caseId, undefined, payload)
    registry.cases.appendAudit('facts.save', caseId, { operations: touched, revision, actor })
    return { ok: true, caseId, revision, touched }
  })
}

export async function addFactSource(db, registry, deps, caseId, fid, anchor, decision, actor, headers, signal) {
  void headers
  void signal
  const sheet = loadSheet(db, caseId)
  if (!sheet.payload.facts.some((row) => row.fid === fid)) throw missing(`事实不存在：${fid}`)
  const material = await assertSourceAnchored(deps, caseId, anchor)
  return runImmediate(db, () => {
    const payload = loadSheet(db, caseId).payload
    payload.__materialHints = { [material.id]: material }
    addFactSourceInTx(payload, fid, anchor, decision?.aiSuggestion, decision?.finalText, decision?.reason, actor)
    delete payload.__materialHints
    const revision = writeSheet(db, caseId, undefined, payload)
    registry.cases.appendAudit('facts.source', fid, { caseId, sourceId: material.id, revision, actor })
    return { ok: true, revision }
  })
}
