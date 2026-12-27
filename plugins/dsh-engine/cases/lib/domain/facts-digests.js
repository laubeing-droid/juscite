/**
 * A0201：upstream-reasoning hashing.py:13-65 原范围转写（纯函数）与三摘要复算。
 */
import { createHash } from 'node:crypto'

export const FACTS_DIGEST_METHOD_VERSION = 'facts-digest/1'

/** canonical_json：排序键 + 紧凑分隔（ensure_ascii=false 同义：JS 字符串直出）。 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return JSON.stringify(value) ?? 'null'
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
}

export function canonicalHash(value) {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex')
}

export function factContentHash(content) {
  return createHash('sha256').update(String(content ?? ''), 'utf8').digest('hex')
}

/** 推理输入哈希：事实按 fid 排序（仅排序变化不改变输入集），语境字段逐项入账。 */
export function calculateInputHash(context) {
  return canonicalHash({
    case_id: context.caseId,
    case_type: context.caseType,
    claims: context.claims,
    defenses: context.defenses,
    procedural_posture: context.proceduralPosture,
    fact_version: context.factVersion,
    facts: [...(context.facts ?? [])]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((fact) => ({ id: fact.id, fact_version: fact.factVersion, content_hash: fact.contentHash })),
    redaction_digest: context.redactionDigest ?? '',
    framework: context.framework ?? '',
    methodology_version: context.methodologyVersion ?? '',
  })
}

export function calculateIntakeDigest(context) {
  return canonicalHash({
    case_type: context.caseType,
    claims: context.claims,
    defenses: context.defenses,
    procedural_posture: context.proceduralPosture,
  })
}

export function calculateOutputDigest(candidate) {
  return canonicalHash({
    classification: candidate.classification ?? null,
    claims: candidate.claims ?? [],
    fact_links: candidate.factLinks ?? [],
    issue_nodes: candidate.issueNodes ?? [],
  })
}

/** 三摘要复算：输入快照（事实 fid/版本/内容哈希 + 语境 + 方法版本）→ 三哈希。 */
export function computeDigests(payload, context) {
  const facts = (payload.facts ?? []).filter((fact) => !fact.deleted)
  const input = {
    caseId: context.caseId,
    caseType: context.caseType ?? '',
    claims: context.claims ?? [],
    defenses: context.defenses ?? [],
    proceduralPosture: context.proceduralPosture ?? '',
    // 事实内容版本=事实各自版本的最大值（显示重排/底稿 revision 不进内容版本，
    // 仅排序变化 input_hash 稳定；文字修改走 factVersion+contentHash 变化）。
    factVersion: facts.reduce((max, fact) => Math.max(max, fact.factVersion ?? 1), 1),
    facts: facts.map((fact) => ({ id: fact.fid, factVersion: fact.factVersion, contentHash: fact.contentHash })),
    redactionDigest: context.redactionDigest ?? '',
    framework: context.framework ?? '',
    methodologyVersion: context.methodologyVersion ?? FACTS_DIGEST_METHOD_VERSION,
  }
  return {
    methodVersion: FACTS_DIGEST_METHOD_VERSION,
    inputHash: calculateInputHash(input),
    intakeDigest: calculateIntakeDigest(input),
    outputDigest: calculateOutputDigest({
      classification: context.classification ?? null,
      claims: context.claims ?? [],
      factLinks: facts.map((fact) => ({ fid: fact.fid, factVersion: fact.factVersion, contentHash: fact.contentHash })),
      issueNodes: [],
    }),
    input,
  }
}

/** stale 原因：已存意见快照与当前输入逐项比对（事实版本/文字/诉求/方法）。
 * 仅排序变化时 facts 排序后逐项相等 → 无 stale（input_hash 稳定的另一面）。 */
export function digestStaleReasons(storedInput, currentInput) {
  const reasons = []
  if (!storedInput) return ['无历史输入快照，无法复算（首次保存后可用）']
  if ((storedInput.methodologyVersion ?? '') !== (currentInput.methodologyVersion ?? ''))
    reasons.push(`方法版本变化：${storedInput.methodologyVersion ?? '(空)'} → ${currentInput.methodologyVersion ?? '(空)'}`)
  const oldFacts = new Map((storedInput.facts ?? []).map((fact) => [fact.id, fact]))
  const newFacts = new Map((currentInput.facts ?? []).map((fact) => [fact.id, fact]))
  for (const [fid, fact] of oldFacts) {
    const current = newFacts.get(fid)
    if (!current) reasons.push(`事实 ${fid} 已删除`)
    else if (current.contentHash !== fact.contentHash) reasons.push(`事实 ${fid} 文字已修改`)
    else if (current.factVersion !== fact.factVersion) reasons.push(`事实 ${fid} 版本已前进（v${fact.factVersion}→v${current.factVersion}）`)
  }
  for (const fid of newFacts.keys()) if (!oldFacts.has(fid)) reasons.push(`新增事实 ${fid}`)
  if (canonicalHash(storedInput.claims ?? []) !== canonicalHash(currentInput.claims ?? []))
    reasons.push('诉求（claims）已变化')
  if (canonicalHash(storedInput.defenses ?? []) !== canonicalHash(currentInput.defenses ?? []))
    reasons.push('抗辩（defenses）已变化')
  if ((storedInput.proceduralPosture ?? '') !== (currentInput.proceduralPosture ?? ''))
    reasons.push('程序阶段已变化')
  return reasons
}
