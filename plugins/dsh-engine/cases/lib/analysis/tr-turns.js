import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { NamedApiError } from '../shared.js'
import { businessRequest } from '../../leads.js'
import {
  MODE_LABELS, POLL_MS, TURN_TIMEOUT_MS, SIM_RULES,
  normalizeUsage, roleLabel, clip, readRunRow, readTurns, publicTurn,
  nextSeq, insertTurn, markTurnError, saveRunPatch, readParties, evidencePageMap, packRunResult,
} from './tr-core.js'

export async function fetchCatalogModelIds(headers, signal) {
  let value
  try {
    value = await businessRequest('/v1/runtime/models', undefined, headers, signal)
  } catch (error) {
    throw new NamedApiError('model_catalog_unavailable', `当前模型目录不可用，无法校验角色模型：${error.message}`, 503)
  }
  const ids = new Set()
  const catalog = value?.catalog
  for (const key of ['primary', 'pro', 'flash']) if (typeof catalog?.[key] === 'string' && catalog[key].trim()) ids.add(catalog[key].trim())
  for (const entry of Array.isArray(catalog?.entries) ? catalog.entries : []) if (typeof entry === 'string' && entry.trim()) ids.add(entry.trim())
  for (const provider of Array.isArray(value?.providers) ? value.providers : []) {
    if (!provider || provider.enabled === false) continue
    for (const item of Array.isArray(provider.models) ? provider.models : []) {
      if (item && typeof item === 'object' && item.enabled === false) continue
      const id = typeof item === 'string' ? item : (item?.modelID ?? item?.id ?? '')
      if (typeof id === 'string' && id.trim()) ids.add(id.trim())
    }
  }
  if (!ids.size) throw new NamedApiError('model_catalog_unavailable', '当前模型目录为空，拒绝盲选模型', 503)
  return ids
}

function caseBrief(row, parties) {
  if (!row) return '（案件主档当前不可读，所有事实待核）'
  return [
    `案件名称：${row.title || '未登记'}`,
    `案号：${row.case_no || '未登记'}　案由/类型：${row.case_type || '未登记'}`,
    `我方委托人：${row.party || '未登记'}　对方：${row.opponent || '未登记'}　我方角色：${row.our_role || '未登记'}`,
    '当事人：',
    ...(parties.length ? parties.map(p => `- ${p.name}（${p.role || '当事人'}，partyId=${p.id}）`) : ['- （无单独登记的当事人）']),
  ].join('\n')
}

function evidenceBlock(evidence) {
  if (!evidence.length) return '（未选择证据材料；不得补造事实）'
  return evidence.map(e => e.formatted
    ? `### 证据 ${e.id} · ${e.name}（${e.pages} 页；原件摘要 ${String(e.sha256 || '').slice(0, 12) || '未记录'}）\n${clip(e.formatted, 12000)}`
    : `### 证据 ${e.id} · ${e.name}（无正文，待核；不得作为已证明事实引用）`).join('\n\n')
}

function selectedFocusOf(turns, focusIds) {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (turns[i].kind === 'human' && turns[i].stage === 'focus_select' && turns[i].text) return turns[i].text
  }
  return focusIds[0] || ''
}

function transcriptBrief(turns) {
  const recent = turns.slice(-8)
  if (!recent.length) return '（尚无发言）'
  return recent.map(t => `【${t.kind === 'human' ? '人类陈述' : t.kind === 'model' ? '演练发言' : t.kind === 'assumption' ? '模型假设' : '引用'}·${roleLabel(t.role)}】${String(t.text || '').slice(0, 300)}`).join('\n')
}

function stepTaskPrompt(run, step, ctx) {
  const role = roleLabel(step.role)
  const staticTasks = {
    court_opening: '你是本场模拟庭审的审判长。现在宣布开庭：说明审理案由与法庭纪律，本案为模拟演练。',
    rights_notice: '你是本场模拟庭审的审判长。告知当事人诉讼权利义务，并询问是否申请回避。',
    court_investigation: '你是本场模拟庭审的审判长。现在进行法庭调查：归纳争议焦点，组织双方就证据真实性、合法性、关联性及证明力发表意见，并就关键事实向双方提问。只能引用所选证据正文与页码；证明目的不当作已证明事实。',
    mediation: '你是本场模拟庭审的审判长。法庭辩论结束，进入法庭调解：询问双方是否愿意在法庭主持下调解，并记录双方意见。',
    court_summary: '你是本场模拟庭审的审判长。庭审结束，请作模拟评议摘要（仅演练，不是法院认定）：归纳争议焦点与双方强弱、证据评估、风险依据与反例、未核来源与待补材料。任何胜诉概率/百分比均按推演估计（未经校准）表述并写「假设：」行。',
    judge_focus: '你是一位资深民商事法官（演练）。归纳本案争议焦点（区分事实争议与法律适用争议），并说明举证责任分配。',
    judge_evidence: '你是一位资深民商事法官（演练）。对比双方证据强弱：结合所选证据正文与页码分析证明力与证据缺口；证明目的不当作已证明事实。',
    judge_questions: '你是一位资深民商事法官（演练）。列出庭审中法官可能向双方提出的追问问题。',
  }
  if (staticTasks[step.stage]) return staticTasks[step.stage]
  if (step.stage === 'court_debate' && run.mode === 'procedure') return `你是${role}。现在是第 ${step.round} 轮法庭辩论（共 ${ctx.rounds} 轮）。围绕争议焦点发表意见并逐条回应对方上一轮论点；引用证据须带 [引用:<证据ID>#页号]。`
  if (step.task === 'judge_summary') return '你是一位资深民商事法官（演练）。给出综合风险评估、风险依据、反例与相反材料、待补材料与庭审策略建议；涉及法律条号一律标「待核」；概率按「假设：」推演估计（未经校准）表述。'
  if (step.task === 'cross_exam') {
    const ev = ctx.evidence[step.evidenceIndex]
    return `你是对方当事人的代理律师（演练），正在对第 ${step.evidenceIndex + 1} 份证据（${ev?.id || ''} · ${ev?.name || ''}）进行质证：从真实性、合法性、关联性、证明力四方面提出质疑，并结合上文该证据正文与页码说明理由（该证据正文与页码已内联，证明目的不等同于已证明事实）。引用时使用 [引用:${ev?.id || '证据ID'}#页号]。`
  }
  if (step.task === 'debate_rebuttal') return `你是对方律师（演练）。围绕已选焦点「${ctx.selectedFocus}」，针对我方刚才的论点逐条反驳（第 ${step.round} 轮，共 ${ctx.rounds} 轮）。引用证据须带页码标记。`
  return `你是${role}（演练）。请按当前阶段继续发言。`
}

function buildPrompt(run, step, ctx) {
  const { caseRow, parties, evidence, selectedFocus, turns, focusIds } = ctx
  const header = `${caseBrief(caseRow, parties)}\n\n【所选证据正文与页码】\n${evidenceBlock(evidence)}`
  const recent = `【近期庭审记录】\n${transcriptBrief(turns)}`
  const focusLine = run.mode === 'debate' && focusIds.length ? `\n候选焦点：${focusIds.map((f, i) => `${i + 1}. ${f}`).join('；')}；已选焦点：${selectedFocus || '未选'}` : ''
  return `${stepTaskPrompt(run, step, ctx)}\n\n${header}${focusLine}\n\n${recent}\n\n${SIM_RULES}`
}

export function humanHint(step, run) {
  if (step.control === 'decision') return '请回复 下一份 / 跳过 / 结束'
  if (step.control === 'focus') return `请回复焦点编号（1-${Math.max(1, Array.isArray(run.focusIds) ? run.focusIds.length : 1)}）或焦点名称`
  if (step.control === 'argument') return '请发表我方论点；回复 结束辩论 可人工结束且不自动生成总结'
  if (step.stage === 'identity_check') return `请以${roleLabel(step.role)}身份陈述委托人及代理人基本信息`
  if (step.stage === 'court_debate') return `请以${roleLabel(step.role)}身份发表第 ${step.round} 轮辩论意见`
  if (step.stage === 'final_statement') return `请以${roleLabel(step.role)}身份作最后陈述`
  if (step.stage === 'court_investigation') return '请以审判长身份归纳焦点、组织质证并询问'
  return `请以${roleLabel(step.role)}身份发言（等待人工接管）`
}

function buildPromptContext(db, deps, run) {
  let caseRow = null
  try { caseRow = db.prepare('SELECT * FROM cases WHERE id=?').get(run.caseId) } catch { caseRow = null }
  const parties = caseRow ? readParties(db, run.caseId) : []
  const evidence = run.evidenceIds.map(id => {
    const item = deps.evidenceStore.get(id)
    const map = item ? evidencePageMap(deps.evidenceStore, id) : null
    return { id, name: item?.name || '（证据不可读）', sha256: item?.sha256 || '', updatedAt: item?.updatedAt || null, pages: map?.pages || 0, formatted: map?.formatted || null }
  })
  const turns = readTurns(db, run.id).map(publicTurn)
  return { caseRow, parties, evidence, turns, focusIds: run.focusIds, selectedFocus: selectedFocusOf(turns, run.focusIds), rounds: run.rounds }
}

function recordDerivedTurns(db, run, step, text) {
  const seen = new Set()
  for (const match of text.matchAll(/\[引用[:：]\s*([A-Za-z0-9_.\-:]+?)(?:#(\d+))?\]/g)) {
    const evidenceId = match[1], page = match[2] ? Number(match[2]) : null, key = `${evidenceId}#${page ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    insertTurn(db, run, { role: step.role, kind: 'cited', speaker: evidenceId, text: page ? `证据 ${evidenceId} 第 ${page} 页` : `证据 ${evidenceId}`, stage: step.stage, round: step.round })
  }
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  let assumptions = lines.filter(line => /^(?:模型假设|假设|推断|推演)[:：]/.test(line))
  if (!assumptions.length) assumptions = lines.filter(line => /\d+(?:\.\d+)?\s*%/.test(line))
  for (const line of assumptions) insertTurn(db, run, { role: step.role, kind: 'assumption', speaker: step.role, text: line, stage: step.stage, round: step.round })
}

async function pollModelTurn(target, step, headers, turnSignal) {
  const deadline = Date.now() + TURN_TIMEOUT_MS
  for (;;) {
    if (turnSignal?.aborted) throw new NamedApiError('turn_cancelled', `角色 ${step.role} 的回合已取消`, 409)
    const value = await businessRequest(target, undefined, headers, turnSignal)
    const status = value?.status
    if (status === 'completed') return value
    if (status === 'running' || status === 'queued' || status === 'pending') {
      if (Date.now() > deadline) throw new NamedApiError('turn_timeout', `角色 ${step.role} 的模型回合超过等待时限（10 分钟）`, 504)
      await sleep(POLL_MS, undefined, { signal: turnSignal })
      continue
    }
    const cause = value?.error?.code || (typeof value?.error === 'string' ? value.error : value?.error?.message) || value?.message || ''
    throw new NamedApiError('turn_failed', `角色 ${step.role} 模型回合终止（${status || 'unknown'}）${cause ? '：' + cause : ''}`, 502, { role: step.role, stage: step.stage, round: step.round, cause: status || 'unknown' })
  }
}

async function requestTurnOnce(deps, run, step, ctx, headers, signal, entry) {
  const { db } = deps
  const roleCfg = run.roles?.[step.role]
  if (!roleCfg?.threadId) throw new NamedApiError('role_thread_missing', `角色 ${step.role} 未建立演练线程`, 503)
  const seq = nextSeq(db, run.id), turnRowId = `tt_${randomUUID()}`
  db.prepare(`INSERT INTO trial_turns(id, run_id, seq, role, kind, speaker, text, stage, round, thread_id, turn_id, usage_json, created_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(turnRowId, run.id, seq, step.role, 'model', step.role, '', step.stage, step.round, roleCfg.threadId, '', '{}', Date.now())
  const controller = entry?.controller
  const turnSignal = controller && signal ? AbortSignal.any([signal, controller.signal]) : (signal ?? controller?.signal)
  try {
    const turn = await businessRequest(`/v1/threads/${encodeURIComponent(roleCfg.threadId)}/turns`, {
      prompt: buildPrompt(run, step, ctx), displayText: `模拟庭审 · ${MODE_LABELS[run.mode] || run.mode} · ${step.label || step.stage}`,
      mode: 'agent', toolPolicy: 'none', clientRequestId: `${run.id}:${seq}`,
    }, headers, turnSignal)
    const turnId = typeof turn?.turnId === 'string' ? turn.turnId : ''
    if (!turnId) throw new NamedApiError('turn_missing', `角色 ${step.role} 的模型回合未返回 turnId`, 502)
    db.prepare('UPDATE trial_turns SET turn_id=? WHERE id=?').run(turnId, turnRowId)
    if (entry) { entry.threadId = roleCfg.threadId; entry.turnId = turnId; entry.role = step.role; entry.seq = seq }
    const value = await pollModelTurn(`/v1/threads/${encodeURIComponent(roleCfg.threadId)}/turns/${encodeURIComponent(turnId)}`, step, headers, turnSignal)
    if (readRunRow(db, run.id).status === 'cancelled') throw new NamedApiError('turn_cancelled', '演练已取消，过期回应不生效', 409)
    const text = value?.items?.filter(item => item?.kind === 'assistant_text').map(item => item?.text || '').filter(Boolean).at(-1)
    if (typeof text !== 'string' || !text.trim()) throw new NamedApiError('model_text_empty', `角色 ${step.role} 的模型回合没有可用正文`, 502)
    const usage = normalizeUsage(value?.usage ?? value?.result?.usage)
    db.prepare('UPDATE trial_turns SET text=?, usage_json=? WHERE id=?').run(text, JSON.stringify(usage), turnRowId)
    recordDerivedTurns(db, run, step, text)
    return { text, usage, turnRowId }
  } catch (error) {
    const named = error instanceof NamedApiError ? error : new NamedApiError('turn_failed', error?.message || String(error), 502)
    if (!named.extra || typeof named.extra !== 'object') named.extra = { role: step.role, stage: step.stage, round: step.round }
    markTurnError(db, turnRowId, named)
    throw named
  }
}

export async function executeStepAndCommit(deps, run, step, stepIndex, steps, headers, signal, entry) {
  const { db } = deps
  const ctx = buildPromptContext(db, deps, run)
  let result
  try {
    result = await requestTurnOnce(deps, run, step, ctx, headers, signal, entry)
  } catch (error) {
    const current = readRunRow(db, run.id)
    if (current.status === 'cancelled') throw new NamedApiError('run_cancelled', '演练已取消', 409)
    try { saveRunPatch(db, current, { status: 'partial', waiting: 0 }) } catch { /* keep original error */ }
    throw error
  }
  const next = steps[stepIndex + 1]
  const patch = next
    ? { stage: next.stage, round: next.round, next_role: next.role, waiting: next.waiting ? 1 : 0, status: next.waiting ? 'waiting' : 'active' }
    : { stage: 'finished', round: step.round, next_role: '', waiting: 0, status: 'completed' }
  let updated
  try {
    updated = saveRunPatch(db, run, patch)
  } catch (error) {
    if (readRunRow(db, run.id).status === 'cancelled') throw new NamedApiError('run_cancelled', '演练已取消，晚到结果不生效', 409)
    throw error
  }
  deps.appendAudit('trial.turn', run.id, { caseId: run.caseId, role: step.role, stage: step.stage, round: step.round, mode: run.mode, status: updated.status, usage: result.usage })
  return updated
}

export function completeRun(deps, run, step) {
  const updated = saveRunPatch(deps.db, run, { stage: 'finished', round: step.round, next_role: '', waiting: 0, status: 'completed' })
  deps.appendAudit('trial.complete', run.id, { caseId: run.caseId, stage: step.stage, round: step.round, mode: run.mode })
  return updated
}

export async function advanceAfterHuman(deps, run, step, stepIndex, steps, headers, signal, entry) {
  const next = steps[stepIndex + 1]
  if (!next) return packRunResult(completeRun(deps, run, step))
  if (next.waiting) return packRunResult(saveRunPatch(deps.db, run, { stage: next.stage, round: next.round, next_role: next.role, waiting: 1, status: 'waiting' }))
  return packRunResult(await executeStepAndCommit(deps, run, next, stepIndex + 1, steps, headers, signal, entry))
}
