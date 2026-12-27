/**
 * Core playbook parsing, fit validation, proposal scanning, case_playbooks service,
 * and shared DB/Pi helpers for playbooks.js.
 */
import { existsSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { join } from 'node:path'
import { NamedApiError } from '../shared.js'
import { notFound } from './http.js'
import { businessRequest } from '../../leads.js'

export const PROPOSAL_THRESHOLD = 5
export const PROPOSAL_LOOKBACK_MONTHS = 12
export const RUNG_MAX_CHARS = 8000
const FIT_VERDICTS = ['within_standard', 'acceptable', 'fallback_used', 'not_addressed']
const DEFAULT_PLAYBOOK_ID = 'playbook_default_team'

export const BUILTIN_PLAYBOOKS = [
  { dir: 'playbook-dpa', contractType: 'dpa', jurisdiction: 'EU/UK', side: 'controller' },
  { dir: 'playbook-engagement-letter', contractType: 'engagement-letter', jurisdiction: 'England & Wales', side: 'law-firm' },
  { dir: 'playbook-nda', contractType: 'nda', jurisdiction: 'US', side: 'mutual' },
  { dir: 'playbook-saas-msa', contractType: 'saas-msa', jurisdiction: 'US', side: 'mutual' },
  { dir: 'playbook-services-agreement', contractType: 'services-agreement', jurisdiction: 'US', side: 'customer' },
]

export const invalidPlaybook = (message, code = 'invalid_request') => new NamedApiError(code, message, 400)
const docsInvalid = (message, status = 400) => { const e = new Error(message); e.docsStatus = status; throw e }

export function withSavepoint(db, name, write) {
  db.exec(`SAVEPOINT ${name}`)
  try {
    const value = write()
    db.exec(`RELEASE ${name}`)
    return value
  } catch (error) {
    db.exec(`ROLLBACK TO ${name}`)
    db.exec(`RELEASE ${name}`)
    throw error
  }
}

const casePlaybookRow = (db, id) => {
  const row = db.prepare('SELECT * FROM case_playbooks WHERE id=?').get(String(id ?? ''))
  if (!row) docsInvalid('playbook 不存在', 404)
  return row
}
const presentCasePlaybook = (row) => ({ id: row.id, name: row.name, items: JSON.parse(row.items_json || '[]'), updatedAt: row.updated_at })

function ensureCasePlaybook(db, playbookId) {
  const id = String(playbookId ?? '').trim() || DEFAULT_PLAYBOOK_ID
  const row = db.prepare('SELECT * FROM case_playbooks WHERE id=?').get(id)
  if (row) return row
  db.prepare('INSERT INTO case_playbooks(id,name,items_json,updated_at) VALUES(?,?,?,?)').run(id, '团队条款库', '[]', new Date().toISOString())
  return casePlaybookRow(db, id)
}

function appendCasePlaybookItem(db, input) {
  const text = typeof input.edited === 'string' ? input.edited.trim() : ''
  if (!text) docsInvalid('追加内容为空（传编辑后最终文本），未追加')
  const row = ensureCasePlaybook(db, input.playbookId)
  const clauseId = typeof input.clauseId === 'string' ? input.clauseId.trim() : ''
  if (!clauseId) docsInvalid('须给出来源条款 ID（clauseId），未追加')
  let appended = 0, skipped = 0
  withSavepoint(db, 'playbooks_append', () => {
    const fresh = JSON.parse(db.prepare('SELECT items_json FROM case_playbooks WHERE id=?').get(row.id).items_json || '[]')
    const entry = {
      clauseId,
      clauseKey: typeof input.clauseKey === 'string' && input.clauseKey.trim() ? input.clauseKey.trim() : '',
      text,
      priority: ['preferred', 'fallback', 'dealBreaker'].includes(input.priority) ? input.priority : 'fallback',
      source: {
        documentId: typeof input.sourceDocumentId === 'string' ? input.sourceDocumentId : '',
        revision: Number.isSafeInteger(input.sourceRevision) ? input.sourceRevision : null,
      },
      savedAt: new Date().toISOString(),
    }
    if (fresh.some((item) => item.clauseId === entry.clauseId && item.text === entry.text)) skipped++
    else { fresh.push(entry); appended++ }
    db.prepare('UPDATE case_playbooks SET items_json=?,updated_at=? WHERE id=?').run(JSON.stringify(fresh), entry.savedAt, row.id)
  })
  return { ...presentCasePlaybook(casePlaybookRow(db, row.id)), appended, skipped }
}

export function createPlaybooksService({ db }) {
  db.exec(`CREATE TABLE IF NOT EXISTS case_playbooks(id TEXT PRIMARY KEY, name TEXT, items_json TEXT NOT NULL DEFAULT '[]', updated_at TEXT)`)
  return {
    ensure: (playbookId) => ensureCasePlaybook(db, playbookId),
    appendToPlaybook: (input) => appendCasePlaybookItem(db, input),
    get: (id) => presentCasePlaybook(casePlaybookRow(db, id)),
    list: () => db.prepare('SELECT * FROM case_playbooks ORDER BY updated_at DESC, id').all().map(presentCasePlaybook),
  }
}

export function parsePlaybook(body) {
  const text = String(body ?? ''), frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text), meta = {}
  if (frontmatter) for (const line of frontmatter[1].split(/\r?\n/)) {
    const matched = /^([A-Za-z-]+):\s*(.*)\s*$/.exec(line.trim())
    if (matched) meta[matched[1]] = matched[2].replace(/^"(.*)"$/, '$1').trim()
  }
  const main = frontmatter ? text.slice(frontmatter[0].length) : text, clauses = [], usedKeys = new Map()
  for (const part of main.split(/\r?\n## /).slice(1)) {
    const title = (/^([^\n\r]+)/.exec(part) || ['', ''])[1].trim()
    if (!title) continue
    let clauseKey = title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'clause'
    const seen = usedKeys.get(clauseKey) ?? 0
    usedKeys.set(clauseKey, seen + 1)
    if (seen) clauseKey = `${clauseKey}_${seen + 1}`
    const preferredNote = (/\*\*Preferred:\*\*\s*([\s\S]*?)(?=\n```approved|\n\*\*(?:Fallbacks|Unacceptable|Rationale):|\r?\n## |$)/.exec(part)?.[1] ?? '').trim()
    const approved = (/```approved\r?\n([\s\S]*?)```/.exec(part)?.[1] ?? '').trim()
    const fallbackZone = (/\*\*Fallbacks:\*\*([\s\S]*?)(?=\n\*\*(?:Unacceptable|Rationale):|\r?\n## |$)/.exec(part)?.[1] ?? '')
    const whenText = fallbackZone.split(/\r?\n```approved-fallback/)[0].trim()
    const fallbackTexts = [...fallbackZone.matchAll(/```approved-fallback\r?\n([\s\S]*?)```/g)].map((m) => m[1].trim())
    const floor = (/\*\*Unacceptable:\*\*\s*([\s\S]*?)(?=\n\*\*Rationale:|\r?\n## |$)/.exec(part)?.[1] ?? '').trim()
    const rationale = (/\*\*Rationale:\*\*\s*([\s\S]*?)(?=\r?\n## |$)/.exec(part)?.[1] ?? '').trim()
    clauses.push({
      clauseKey, title, preferred: approved || preferredNote, preferredNote,
      fallbacks: fallbackTexts.length === 0 && whenText ? [{ when: '', text: whenText }] : fallbackTexts.map((item) => ({ when: whenText, text: item })),
      floor, rationale, raw: `## ${part.trim()}`,
    })
  }
  return { name: meta.name ?? '', description: meta.description ?? '', version: meta.version ?? '', lastReviewed: meta['last-reviewed'] ?? '', clauses }
}

export function toFitPositions(rungs) {
  const out = {}
  for (const row of Array.isArray(rungs) ? rungs : []) {
    const key = String(row?.clause_key ?? '')
    if (!key) continue
    const slot = out[key] ?? (out[key] = { standardPosition: '', fallbackLadder: [], dealBreaker: null })
    if (Number(row.level) === 0) slot.standardPosition = String(row.text ?? '')
    else if (Number(row.level) < 0) slot.dealBreaker = String(row.text ?? '')
    else slot.fallbackLadder.push(String(row.text ?? ''))
  }
  return out
}

export function validateFit(results, rungs, documentText = '') {
  if (!Array.isArray(results)) throw invalidPlaybook('fit 结果须为数组')
  const rungsByClause = new Map()
  for (const row of Array.isArray(rungs) ? rungs : []) {
    const key = String(row?.clause_key ?? '')
    if (!key) continue
    const list = rungsByClause.get(key) ?? []; list.push(row); rungsByClause.set(key, list)
  }
  const seen = new Map()
  for (const item of results) {
    const key = item && typeof item.clauseKey === 'string' ? item.clauseKey : ''
    if (key && rungsByClause.has(key) && !seen.has(key)) seen.set(key, item)
  }
  const missing = [...rungsByClause.keys()].filter((k) => !seen.has(k))
  if (missing.length) throw new NamedApiError('fit_incomplete', `playbook fit 结果缺条款结果：${missing.join('、')}；整批拒绝，不显示全覆盖`, 400)
  const text = String(documentText ?? ''), out = []
  for (const [clauseKey, item] of seen) {
    const verdict = FIT_VERDICTS.includes(item?.verdict) ? item.verdict : 'not_addressed'
    let rungId = typeof item?.rungId === 'string' ? item.rungId : '', rungIndex = -1
    const ladder = rungsByClause.get(clauseKey) ?? [], matched = ladder.find((r) => r.id === rungId)
    if (matched) {
      rungIndex = Number.isSafeInteger(item?.rungIndex) && item.rungIndex >= 0 && item.rungIndex < ladder.length ? item.rungIndex : ladder.indexOf(matched)
    } else rungId = ''
    let quote = typeof item?.quote === 'string' ? item.quote : '', anchored = null
    if (quote && text) {
      const positions = []
      for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) positions.push(at)
      if (positions.length === 1) anchored = { start: positions[0], end: positions[0] + quote.length }
    }
    if (!anchored) quote = ''
    out.push({ clauseKey, verdict, rungId, rungIndex, quote, note: typeof item?.note === 'string' ? item.note : '', ...(anchored ? { start: anchored.start, end: anchored.end } : { unanchored: true }) })
  }
  return out
}

export function scanPlaybookProposals(deviations, proposals, now = Date.now()) {
  const cutoffFrom = new Date(now - PROPOSAL_LOOKBACK_MONTHS * 365 / 12 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const byClause = new Map()
  const slotOf = (key) => byClause.get(key) ?? byClause.set(key, { samples: [], oneOffCount: 0, lastDecidedAt: 0, pending: false }).get(key)
  for (const row of Array.isArray(deviations) ? deviations : []) {
    const key = String(row?.clause_key ?? '')
    if (!key) continue
    const slot = slotOf(key)
    if (Number(row.one_off)) slot.oneOffCount++
    else slot.samples.push(row)
  }
  for (const proposal of Array.isArray(proposals) ? proposals : []) {
    const key = String(proposal?.clause_key ?? '')
    if (!key) continue
    const slot = slotOf(key)
    if (proposal.status === 'pending') slot.pending = true
    else if (Number(proposal.decided_at) > slot.lastDecidedAt) slot.lastDecidedAt = Number(proposal.decided_at)
  }
  const out = []
  for (const [clauseKey, slot] of byClause) {
    if (slot.pending) continue
    const fresh = slot.lastDecidedAt ? slot.samples.filter((r) => Number(r.created_at) > slot.lastDecidedAt) : slot.samples
    const inWindow = fresh.filter((r) => typeof r.signed_on === 'string' && r.signed_on >= cutoffFrom)
    const favor = inWindow.filter((r) => r.direction === 'in_our_favor'), against = inWindow.filter((r) => r.direction === 'against_us')
    const lead = favor.length >= against.length ? favor : against
    let recommendation = '', supporting = []
    if (lead.length >= PROPOSAL_THRESHOLD) { recommendation = 'revise'; supporting = lead }
    else if (favor.length >= 3 && against.length >= 3) { recommendation = 'clarify'; supporting = inWindow }
    else if (slot.oneOffCount >= 1 && inWindow.length + slot.oneOffCount >= 3) { recommendation = 'flag_for_discussion'; supporting = inWindow }
    if (!recommendation) continue
    const basisCounts = {}
    for (const row of supporting) { const b = String(row.basis ?? 'not_provided') || 'not_provided'; basisCounts[b] = (basisCounts[b] ?? 0) + 1 }
    const topBasis = Object.entries(basisCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'not_provided'
    out.push({
      clauseKey, recommendation, supportingJson: supporting.map((r) => r.id),
      proposalJson: {
        recommendation, change: { clauseKey, level: 'next_fallback', text: '', when: {}, floor: 0, rationale: '' },
        rationale: `同条款 ${lead.length >= PROPOSAL_THRESHOLD ? `${lead.length} 条同向` : `${inWindow.length} 条${recommendation === 'clarify' ? '双向分裂' : '待讨论'}偏差`}（滚动 ${PROPOSAL_LOOKBACK_MONTHS} 个月窗口，排除 one-off ${slot.oneOffCount} 条）；多数 basis=${topBasis}`,
        pattern: { inWindow: inWindow.length, inOurFavor: favor.length, againstUs: against.length, oneOffExcluded: slot.oneOffCount },
      },
    })
  }
  return out
}

export const playbookOf = (db, id) => {
  const row = db.prepare('SELECT * FROM playbooks WHERE id=?').get(String(id ?? ''))
  if (!row) throw notFound('playbook 不存在')
  return row
}
export const rungsOf = (db, id) => db.prepare('SELECT * FROM playbook_rungs WHERE playbook_id=? ORDER BY clause_key, CASE WHEN level=0 THEN 0 WHEN level<0 THEN 2 ELSE 1 END, level').all(id)
export const presentPlaybook = (row) => ({ ...row, builtin: !!Number(row.builtin), rules: JSON.parse(row.rules_json || '[]') })
export const presentRung = (row) => ({ ...row, disabled: !!Number(row.disabled), when: JSON.parse(row.when_json || '{}') })
export const presentRun = (row) => ({ ...row, denominator: JSON.parse(row.denominator_json || '{}') })
export const presentProposal = (row) => ({ ...row, proposal: JSON.parse(row.proposal_json || '{}'), supporting: JSON.parse(row.supporting_json || '[]') })
export const requireWritable = (row) => { if (row.builtin) throw new NamedApiError('built_in_playbook_read_only', '内置规则只读：请「另存为副本」后再改', 400); return row }
export const insertRung = (db, playbookId, clauseKey, level, text, when, floor, rationale, now) => {
  const id = `rung_${randomUUID()}`
  db.prepare('INSERT OR REPLACE INTO playbook_rungs(id,playbook_id,clause_key,level,text,when_json,floor,disabled,rationale,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1,?,?)')
    .run(id, playbookId, clauseKey, level, text, JSON.stringify(when && typeof when === 'object' ? when : {}), floor ? 1 : 0, 0, String(rationale ?? ''), now, now)
  return { id, clauseKey, level }
}

export function seedBuiltinPlaybooks(db, upstreamRoot) {
  const initialRungsOf = (playbookId, clause) => {
    const rungs = []
    if (clause.preferred) rungs.push({ level: 0, text: clause.preferred, when: {}, floor: 0, rationale: clause.rationale })
    let level = 1
    for (const fb of clause.fallbacks) if (fb.text) rungs.push({ level: level++, text: fb.text, when: typeof fb.when === 'string' && fb.when ? { when: fb.when } : {}, floor: 0, rationale: '' })
    if (clause.floor) rungs.push({ level: -1, text: clause.floor, when: {}, floor: 1, rationale: '' })
    return rungs.map((r) => ({ id: `rung_${randomUUID()}`, playbook_id: playbookId, clause_key: clause.clauseKey, ...r }))
  }
  for (const meta of BUILTIN_PLAYBOOKS) {
    const file = join(upstreamRoot, meta.dir, 'SKILL.md'), id = `pb_builtin_${meta.dir}`
    if (!existsSync(file) || db.prepare('SELECT 1 FROM playbooks WHERE id=?').get(id)) continue
    const body = readFileSync(file, 'utf8'), parsed = parsePlaybook(body)
    if (!parsed.name) continue
    const now = Date.now()
    withSavepoint(db, 'pb_import', () => {
      db.prepare("INSERT INTO playbooks(id,name,contract_type,jurisdiction,side,source,body_md,rules_json,builtin,bound_cases,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'1','0','1',?,?)")
        .run(id, parsed.name, meta.contractType, meta.jurisdiction, meta.side, 'upstream-docs', body,
          JSON.stringify([{ provenance: { repo: 'upstream-docs', license: 'GPL-3.0', path: `upstream/chronology-engine/playbooks/${meta.dir}/SKILL.md`, version: parsed.version, lastReviewed: parsed.lastReviewed, description: parsed.description, importedAt: new Date().toISOString() } }, ...parsed.clauses]), now, now)
      for (const clause of parsed.clauses) for (const r of initialRungsOf(id, clause)) {
        db.prepare('INSERT INTO playbook_rungs(id,playbook_id,clause_key,level,text,when_json,floor,disabled,rationale,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1,?,?)')
          .run(r.id, r.playbook_id, r.clause_key, r.level, r.text, JSON.stringify(r.when), r.floor, 0, r.rationale, now, now)
      }
    })
  }
}

export async function readDocument(documentId, headers, signal) {
  const value = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/documents/get?id=' + encodeURIComponent(documentId), undefined, headers, signal)
  if (!value || typeof value.document !== 'object' || value.document === null) throw new NamedApiError('dependency_invalid', '文书读取未返回真实文档', 502)
  return value.document
}

export function parseModelJson(text) {
  const stripped = String(text ?? '').trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')
  const start = stripped.indexOf('{'), end = stripped.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try { return JSON.parse(stripped.slice(start, end + 1)) } catch { return null }
}

export async function runPiTurn({ prompt, displayText, clientRequestId, headers, signal }) {
  const thread = await businessRequest('/v1/threads', { title: displayText, mode: 'agent' }, headers, signal)
  if (typeof thread.id !== 'string' || !thread.id) throw new Error('Pi会话接口未返回真实ID')
  const turn = await businessRequest(`/v1/threads/${encodeURIComponent(thread.id)}/turns`, { prompt, displayText, mode: 'agent', toolPolicy: 'none', clientRequestId }, headers, signal)
  if (typeof turn.turnId !== 'string' || !turn.turnId) throw new Error('Pi回合接口未返回真实ID')
  const deadline = Date.now() + 10 * 60 * 1000
  for (;;) {
    if (signal?.aborted) throw invalidPlaybook('操作已取消，停止接收结果，未落库')
    const value = await businessRequest(`/v1/threads/${encodeURIComponent(thread.id)}/turns/${encodeURIComponent(turn.turnId)}`, undefined, headers, signal)
    if (signal?.aborted) throw invalidPlaybook('操作已取消，停止接收结果，未落库')
    if (['failed', 'aborted'].includes(value.status)) throw new Error(value.error || `Pi回合${value.status}，未取得结果`)
    if (value.status === 'completed') {
      const text = value.items?.filter((i) => i.kind === 'assistant_text').map((i) => i.text || '').filter(Boolean).at(-1)
      if (!text) throw new Error('模型完成回合但没有正文，未接纳为空结果')
      return text
    }
    if (Date.now() >= deadline) throw new Error('模型回合超过十分钟，未接纳结果')
    await delay(500, undefined, { signal })
  }
}
