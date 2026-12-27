import { createHash } from 'node:crypto'
import { NamedApiError, parseJsonSafe, trimStr, NO_STORE_HEADERS } from '../shared.js'

// ── P04-W08（A0366）：执行立场编排常量、表结构、校验与报告渲染 ───────────────

export const EXEC_STANCES = Object.freeze(['creditor', 'debtor', 'unknown'])
export const EXEC_PHASES = Object.freeze(['prompt_asset', 'objection', 'compliance', 'settlement'])
export const EXEC_PHASE_LABELS = Object.freeze({ prompt_asset: '提示资产', objection: '异议', compliance: '合规', settlement: '和解' })
export const EXEC_POLL_MS = 500
export const EXEC_TURN_TIMEOUT_MS = 10 * 60 * 1000

/** 转写自 CaseWorkspace orchestrator.rs:128-136 DEBTOR_EXEC_PREAMBLE（末尾补防御立场声明）。 */
export const DEBTOR_EXEC_PREAMBLE = `⚠️【立场：我方代理「被执行人」（债务人）—— 本报告服务防御立场，不是帮债权人执行】
本案我方代理的是被执行人 / 债务人。下文数据里出现的"被执行人" = 我方客户本人。请整体反转视角输出：
1. 不要写成"挖被执行人财产线索供执行"；改为为我方客户做风险敞口自查：哪些财产已被/可能被查封冻结、当前查封冻结状态与期限、价值评估、被执行的紧迫度。
2. 财产豁免：盘点可依法主张不得执行/豁免的部分（生活必需品、必要生活费用、唯一住房居住权、社保/养老金、被扶养人应得份额等），给主张路径。
3. 执行异议/复议线索：超标的查封、案外人财产被牵连、执行程序瑕疵（送达/评估/拍卖）、主体不适格、债务已部分清偿未扣减、保证期间/时效抗辩等，给可提的异议方向与依据。
4. 原"拒执风险线索"反向为合规提醒：明确告知我方客户在执行期间哪些处分财产的动作（转移/低价转让/抽逃/虚假诉讼）可能被认定拒执或被撤销，提示规避守法，绝不教唆隐匿/逃避执行。
5. 和解谈判：基于双方实力与我方可承受能力，给和解空间与策略建议。
风险等级一律按"对我方客户的不利程度/紧迫度"判断，而非"对债权人执行的价值"。
以下为原通用指令（其中"被执行人/对方"按本立场理解为我方客户；凡"为申请执行人/债权人服务"的措辞按防御立场反向执行）：本报告服务防御立场。`

/** creditor 立场对应的可执行线索前言（A0366 差异段）。 */
export const CREDITOR_EXEC_PREAMBLE = `【立场：我方代理「申请执行人」（债权人）—— 本报告按可执行线索组织】
本案我方代理的是申请执行人/债权人。请围绕可执行线索组织输出：
1. 被执行人主体与身份线索（自然人/企业，统一社会信用代码、注册地址、实际经营地等，一律待核）。
2. 可执行财产线索（银行存款、不动产、车辆、股权、应收账款、到期债权、住房公积金等），逐项写明线索来源并标待核。
3. 已采取的查封、冻结、扣押措施与期限，是否存在超期、漏封或可续行情形（待核）。
4. 拒执/规避执行线索与相反材料：只列线索与反证，不自动认定规避执行或拒执。
5. 财产豁免的主张与相反材料：是否成立一律标「待核」，不自动认定合法豁免。
以下为原通用指令（其中"为被执行人/债务人服务"的措辞按可执行线索立场理解）：本报告服务申请执行人立场。`

/** 律师显式选定/未知：未知一律归 'unknown'，绝不自动推断为债权人。 */
export function resolveStance(value) {
  const raw = typeof value === 'string' ? value.trim()
    : (value && typeof value === 'object' ? trimStr(value.stance) : '')
  return raw === 'creditor' || raw === 'debtor' || raw === 'unknown' ? raw : 'unknown'
}

export const parseExecJson = (text, fallback) => parseJsonSafe(text, fallback) ?? fallback
export const normalizeExecUsage = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})

export function ensureExecTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS exec_inv_runs(
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, stance TEXT NOT NULL, party_id TEXT NOT NULL,
    party_revision INTEGER NOT NULL, inputs_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'active',
    phase_json TEXT NOT NULL DEFAULT '{}', report_json TEXT NOT NULL DEFAULT '{}', stale INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`)
}

export function readExecRow(db, id) {
  const row = db.prepare('SELECT * FROM exec_inv_runs WHERE id=?').get(String(id ?? ''))
  if (!row) throw new NamedApiError('run_not_found', '执行立场编排记录不存在', 404)
  return row
}

export function publicExecRun(row) {
  return {
    id: row.id, caseId: row.case_id, stance: row.stance, partyId: row.party_id,
    partyRevision: row.party_revision, status: row.status, stale: row.stale === 1,
    revision: row.revision, inputs: parseExecJson(row.inputs_json, []),
    phase: parseExecJson(row.phase_json, {}), createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

export function execRevision(row, expected) {
  if (!Number.isSafeInteger(expected) || expected < 1) throw new NamedApiError('revision_required', '须携带 expectedRevision 版本号', 400)
  if (Number(row.revision) !== expected) throw new NamedApiError('revision_conflict', '编排记录已被另一窗口修改，请刷新核对', 409)
}

export function saveExecPatch(db, row, patch) {
  const cols = Object.keys(patch)
  const sets = [...cols.map(col => `${col}=?`), 'revision=revision+1', 'updated_at=?']
  const result = db.prepare(`UPDATE exec_inv_runs SET ${sets.join(', ')} WHERE id=? AND revision=?`)
    .run(...cols.map(col => patch[col]), Date.now(), row.id, row.revision)
  if (!Number(result.changes)) throw new NamedApiError('revision_conflict', '编排记录已被另一窗口修改，请刷新核对', 409)
  return readExecRow(db, row.id)
}

export function normalizeMaterialList(input) {
  const raw = Array.isArray(input?.materials) ? input.materials : (Array.isArray(input?.materialIds) ? input.materialIds : [])
  const out = []
  for (const item of raw) {
    const id = typeof item === 'string' ? item.trim() : (item && typeof item.id === 'string' ? item.id.trim() : '')
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}

export function execMaterialSnapshot(deps, ids) {
  const out = []
  for (const id of ids) {
    const e = deps.evidenceStore?.get?.(id)
    if (!e) {
      if (deps.evidenceStore) throw new NamedApiError('material_not_found', `来源材料不存在：${id}`, 404)
      out.push({ id, name: '', revision: null, sha256: '', textDigest: '' })
      continue
    }
    const text = deps.evidenceStore?.getText?.(id)
    out.push({
      id, name: e.name, revision: Number(e.updatedAt), sha256: e.sha256 ?? '',
      textDigest: typeof text === 'string' ? createHash('sha256').update(text).digest('hex') : '',
    })
  }
  return out
}

export function resolveExecParty(db, caseId, input) {
  const parties = db.prepare('SELECT id, name, role, client_id FROM case_parties WHERE case_id=? ORDER BY created_at ASC, id ASC').all(caseId)
  const partyId = typeof input?.partyId === 'string' ? input.partyId.trim() : ''
  const partyName = typeof input?.partyName === 'string' ? input.partyName.trim() : (typeof input?.party === 'string' ? input.party.trim() : '')
  const ambiguous = list => {
    throw new NamedApiError('party_ambiguous', `同名当事人存在 ${list.length} 个 partyId，未确认唯一实体前不发查询：${list.map(p => p.id).join(' / ')}`, 400, {
      candidates: list.map(p => ({ partyId: p.id, name: p.name, role: p.role })),
    })
  }
  if (partyId) {
    const byId = parties.find(p => p.id === partyId)
    if (byId) {
      if (partyName && byId.name !== partyName) throw new NamedApiError('party_mismatch', '当事人 ID 与名称不一致，请核对', 409)
      return byId
    }
    // 允许按姓名解析：同名多 partyId 未确认唯一前拒绝发查询
    const byName = parties.filter(p => p.name === partyId)
    if (byName.length > 1) ambiguous(byName)
    if (byName.length === 1) return byName[0]
    throw new NamedApiError('party_not_found', `当事人不存在或不属于本案：${partyId}`, 404)
  }
  if (!partyName) throw new NamedApiError('party_required', '请显式选择委托当事人 partyId（不从原告/被告自动推断）', 400)
  const matches = parties.filter(p => p.name === partyName)
  if (!matches.length) throw new NamedApiError('party_not_found', `本案未登记该当事人：${partyName}`, 404)
  if (matches.length > 1) ambiguous(matches)
  return matches[0]
}

export function execStaleReasons(deps, row, scopeArg) {
  const { db } = deps
  const inputs = parseExecJson(row.inputs_json, [])
  const scope = scopeArg ?? (Array.isArray(inputs) ? inputs.find(x => x && x.kind === 'scope') : null)
  const reasons = []
  const caseNow = db.prepare('SELECT * FROM cases WHERE id=?').get(row.case_id)
  if (!caseNow || (caseNow.deleted_at !== undefined && caseNow.deleted_at !== null && caseNow.deleted_at !== '')) reasons.push('案件已不存在或已删除')
  else {
    const currentRev = Number(caseNow.revision ?? 1)
    if (currentRev !== Number(row.party_revision)) reasons.push(`party_revision 已变化：冻结 ${row.party_revision} → 当前 ${currentRev}`)
    if (scope && scope.caseRevision !== undefined && Number(scope.caseRevision) !== currentRev) reasons.push(`inputs 案件版本已变化：冻结 ${scope.caseRevision} → 当前 ${currentRev}`)
  }
  const partyNow = db.prepare('SELECT id,name,role,client_id FROM case_parties WHERE case_id=? AND id=?').get(row.case_id, row.party_id)
  if (!partyNow) reasons.push('委托当事人已不存在')
  else if (scope?.party && (partyNow.name !== scope.party.name || partyNow.role !== scope.party.role || (partyNow.client_id ?? '') !== (scope.party.clientId ?? '')))
    reasons.push('委托当事人信息已变化（姓名/角色/关联客户）')
  for (const m of Array.isArray(scope?.materials) ? scope.materials : []) {
    const e = deps.evidenceStore?.get?.(m.id)
    if (!e) { if (deps.evidenceStore) reasons.push(`来源材料 ${m.id} 已不存在`); continue }
    const rev = Number(e.updatedAt)
    const text = deps.evidenceStore?.getText?.(m.id)
    const digest = typeof text === 'string' ? createHash('sha256').update(text).digest('hex') : ''
    if (m.revision !== undefined && m.revision !== null && rev !== m.revision) reasons.push(`来源材料 ${m.id} 版本已变化：冻结 ${m.revision} → 当前 ${rev}`)
    else if (m.textDigest && digest && digest !== m.textDigest) reasons.push(`来源材料 ${m.id} 正文已变化`)
    else if (m.sha256 && e.sha256 && e.sha256 !== m.sha256) reasons.push(`来源材料 ${m.id} 摘要已变化`)
  }
  if (!scope) reasons.push('缺少冻结输入（inputs_json 未冻结）')
  return [...new Set(reasons)]
}

/** 三栏分列：引用材料 / 裁判认定 / 律师判断。 */
export function splitExecColumns(text) {
  const lines = String(text || '').split(/\r?\n/)
  const keys = { 引用材料: 'materials', 裁判认定: 'adjudicated', 律师判断: 'counsel' }
  const out = { materials: [], adjudicated: [], counsel: [] }
  let current = null, found = false
  for (const line of lines) {
    const match = /^\s*(?:#{1,6}\s*)?(引用材料|裁判认定|律师判断)\s*[:：]?\s*$/.exec(line)
    if (match) { current = keys[match[1]]; found = true; continue }
    if (current && line.trim()) out[current].push(line.trim().replace(/^[-*·]\s*/, ''))
  }
  if (!found) out.materials = lines.map(line => line.trim()).filter(Boolean)
  return out
}

/** 未核法条/豁免/规避执行/拒执逐行标「待核」（已标不重复）。 */
export function markExecPending(text) {
  return String(text || '').split(/\r?\n/).map(line => {
    if (!line.trim() || line.includes('待核')) return line
    const risky = /第[0-9一二三四五六七八九十百千零〇]+条/.test(line) || /豁免|规避执行|拒执/.test(line)
    return risky ? `${line}（待核）` : line
  }).join('\n')
}

export function execPrompt(stance, scope, caseRow) {
  const preamble = stance === 'debtor' ? DEBTOR_EXEC_PREAMBLE : CREDITOR_EXEC_PREAMBLE
  const brief = [
    `案件名称：${caseRow?.title || ''}`,
    `案由/类型：${caseRow?.case_type || ''}`,
    `我方委托人：${caseRow?.party || scope.party?.name || ''}　对方：${caseRow?.opponent || ''}`,
    `委托当事人：${scope.party?.name || ''}（partyId=${scope.party?.partyId || ''}，角色=${scope.party?.role || ''}）`,
    `冻结案件版本 revision：${scope.caseRevision}　party_revision：${scope.partyRevision}　立场：${stance}`,
  ].join('\n')
  return { preamble, brief }
}

export function execPhaseInstruction(stance, phase) {
  if (phase === 'prompt_asset') return stance === 'debtor' ? '阶段「提示资产」：面向我方风险敞口，逐项盘点被查封/冻结的财产、期限、价值与紧迫度（全部待核）。' : '阶段「提示资产」：逐项梳理可执行财产线索（主体、存款、不动产、车辆、股权、应收等），注明线索来源并标待核。'
  if (phase === 'objection') return stance === 'debtor' ? '阶段「异议」：梳理执行异议/复议、案外人异议、财产豁免主张与相反材料；豁免与法条结论一律标「待核」。' : '阶段「异议」：梳理可能的执行行为异议/案外人异议抗辩点与相反材料；抗辩是否成立一律标「待核」。'
  if (phase === 'compliance') return stance === 'debtor' ? '阶段「合规」：梳理合规提醒——执行期间哪些处分财产动作可能被认定拒执或被撤销；不教唆隐匿/逃避执行，不自动认定拒执。' : '阶段「合规」：梳理拒执/规避执行线索与合规边界；只列线索与相反材料，不自动认定规避执行或拒执。'
  return stance === 'debtor' ? '阶段「和解」：基于双方实力与我方可承受能力，梳理和解空间与履行安排。' : '阶段「和解」：梳理和解空间、分期/担保履行安排与执行风险。'
}

function renderExecReportMarkdown({ row, caseRow, scope, stance, defenseNotice, phases, columns, pendingReview, disclaimer, estimationNotice }) {
  const headings = stance === 'debtor'
    ? ['## 一、我方风险敞口（提示资产）', '## 二、异议与豁免路径（待核）', '## 三、合规提醒（不教唆隐匿/逃避执行）', '## 四、和解与履行安排']
    : ['## 一、可执行线索（提示资产）', '## 二、异议与相反材料（待核）', '## 三、拒执/规避线索与合规边界（不自动认定）', '## 四、和解与履行安排']
  const md = [`# 执行立场编排报告 · ${stance === 'debtor' ? '被执行人（债务人）· 防御立场' : stance === 'creditor' ? '申请执行人（债权人）· 可执行线索' : '立场待确认'}`]
  if (defenseNotice) md.push('', `> ⚠️ ${defenseNotice}：我方代理被执行人/债务人，报告整体按防御视角组织。`)
  md.push('', `- 编排：${row.id} · 案件：${caseRow?.title || row.case_id} · 案件版本 revision ${scope?.caseRevision ?? row.party_revision} · 冻结 party_revision ${row.party_revision}`)
  md.push(`- 委托当事人：${scope?.party?.name || ''}（partyId=${row.party_id}，${scope?.party?.role || ''}）`)
  md.push(`- 冻结来源材料：${(scope?.materials || []).length ? scope.materials.map(m => `${m.id}(r${m.revision})`).join('、') : '未指定来源材料（全部待核）'}`)
  md.push('', `> ${disclaimer}`)
  phases.forEach((p, i) => md.push('', headings[i], '', p.status === 'completed' ? p.markedText : `（该阶段尚未完成：${p.status}）`))
  md.push('', '## 五、引用材料 / 裁判认定 / 律师判断（三栏分列）')
  for (const [title, list] of [['引用材料', columns.materials], ['裁判认定', columns.adjudicated], ['律师判断', columns.counsel]]) {
    md.push('', `### ${title}`, '', ...(list.length ? list.map(item => `- [${item.label}] ${item.text}`) : ['- （无）']))
  }
  md.push('', '## 六、待核事项与声明', '')
  md.push(...(pendingReview.length ? pendingReview.map(line => `- ${line}`) : ['- （未见需标注的条文/豁免行；仍须逐项复核）']))
  md.push('', `- ${disclaimer}`, `- ${estimationNotice}`)
  return md.join('\n')
}

export function buildExecReport(deps, row, phaseJson) {
  const inputs = parseExecJson(row.inputs_json, [])
  const scope = Array.isArray(inputs) ? inputs.find(x => x && x.kind === 'scope') ?? null : null
  const stance = resolveStance(row.stance)
  const caseRow = deps.db.prepare('SELECT title, revision, case_type, party, opponent FROM cases WHERE id=?').get(row.case_id)
  const phases = EXEC_PHASES.map(p => {
    const entry = phaseJson?.[p] ?? { status: 'missing' }
    return {
      phase: p, label: EXEC_PHASE_LABELS[p], status: entry.status || 'missing', text: entry.text || '',
      markedText: entry.markedText ?? markExecPending(entry.text ?? ''),
      columns: entry.columns ?? splitExecColumns(entry.text ?? ''),
      usage: entry.usage ?? {}, threadId: entry.threadId || '', turnId: entry.turnId || '', completedAt: entry.completedAt ?? null,
    }
  })
  const flat = key => phases.flatMap(p => (p.columns?.[key] || []).filter(Boolean).map(text => ({ phase: p.phase, label: p.label, text })))
  const columns = { materials: flat('materials'), adjudicated: flat('adjudicated'), counsel: flat('counsel') }
  const pendingReview = []
  for (const p of phases) for (const line of String(p.markedText || '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed && (/第[0-9一二三四五六七八九十百千零〇]+条/.test(trimmed) || /豁免|规避执行|拒执/.test(trimmed)) && !pendingReview.includes(trimmed))
      pendingReview.push(trimmed)
  }
  const defenseNotice = stance === 'debtor' ? '本报告服务防御立场' : ''
  const preamble = stance === 'debtor' ? DEBTOR_EXEC_PREAMBLE : CREDITOR_EXEC_PREAMBLE
  const estimationNotice = '推演估计声明：本报告中的百分比与推断均为未经校准的推演估计，只作演练参考。'
  const disclaimer = '本报告为执行立场编排演练产物：不自动认定规避执行/拒执或合法豁免；法律条号与豁免结论一律「待核」；引用材料/裁判认定/律师判断三栏分列。'
  const markdown = renderExecReportMarkdown({ row, caseRow, scope, stance, defenseNotice, phases, columns, pendingReview, disclaimer, estimationNotice })
  return {
    runId: row.id, caseId: row.case_id, caseTitle: caseRow?.title || '', stance,
    stanceLabel: stance === 'debtor' ? '被执行人（债务人）· 防御立场' : stance === 'creditor' ? '申请执行人（债权人）· 可执行线索' : '立场待确认',
    defenseNotice, defense: stance === 'debtor', preamble, inputs: scope,
    sourceVersions: { caseId: row.case_id, caseTitle: caseRow?.title || '', caseRevision: scope?.caseRevision ?? row.party_revision, partyRevision: row.party_revision, materials: scope?.materials ?? [] },
    phases, sections: { ...columns, pendingReview, estimationNotice }, pendingReview, disclaimers: [disclaimer, estimationNotice], markdown,
  }
}

export function createExecRouter(ctx, prefix) {
  return (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: prefix + path, methods, requestBody: 'buffered',
    async fetch(request) {
      try {
        if (request.signal.aborted) throw new NamedApiError('request_aborted', '操作已取消，未保存', 400)
        let input
        if (request.method === 'POST') {
          try { input = await request.json() } catch (error) { if (error instanceof SyntaxError) throw new NamedApiError('invalid_request', 'JSON请求格式错误', 400); throw error }
          if (!input || typeof input !== 'object' || Array.isArray(input)) throw new NamedApiError('invalid_request', '请提供资料对象', 400)
        }
        const headers = { ...(ctx.connection.requestHeaders?.() ?? {}) }
        const params = request.method === 'POST' ? undefined : Object.fromEntries(new URL(request.url).searchParams)
        const value = await handler(request, request.method === 'POST' ? input : params, headers, request.signal)
        return Response.json({ ok: true, ...value }, { headers: NO_STORE_HEADERS })
      } catch (error) {
        const code = error?.code || 'internal_error', status = error?.status || 500, raw = error?.message || String(error)
        return Response.json({
          ok: false, code, reason: code,
          message: status === 400 && code !== 'invalid_request' ? `${code}: ${raw}` : raw,
          ...(error?.extra && typeof error.extra === 'object' && !Array.isArray(error.extra) ? error.extra : {}),
        }, { status })
      }
    },
  }))
}
