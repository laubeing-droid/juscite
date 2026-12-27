// Playbook review execution, findings normalization, and DOCX edit application.
import { fail, nowIso, parseJson } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'
import {
  playbookContentSchema, reviewSchema, normalizeCompiledPlaybookOutput,
  parseModelJson, stableIds, PlaybookRequestError,
} from '../upstream/playbooks.schemas.js'
import { piBeginTurn, piTurnStatus, piInterrupt, piWaitTurn } from './pi-client.js'

const ISSUE_STATUSES = new Set(['unacceptable', 'missing_required', 'needs_review'])
const PLAYBOOK_JOB_ATTEMPTS = 3

export const INTERRUPTED_RUN_ERROR = '审查在完成前停止，请重新发起。'
export const SOURCE_TEXT_PAGE_CHARS = 40_000

export function runFailureMessage(error) {
  if (error instanceof PlaybookRequestError) return error.message
  if (error instanceof Error && error.name === 'TimeoutError') return '模型未在时限内回答，审查超时。请重试或改用更短的文书。'
  if (error instanceof Error && error.name === 'ZodError') return '模型返回的审查不符合约定格式，请重试。'
  return '审查失败，请重试。'
}

function supplementaryDocumentList(sources) {
  if (!sources.length) return ''
  return `SUPPLEMENTARY DOCUMENTS
The playbook may refer to these documents. Their text follows in fixed-revision excerpts; a source longer than its excerpt is explicitly marked with the unread range.
${sources
    .map(source => (source.not_read
      ? `- id: ${source.id} | name: ${source.filename} | read 0-${source.text.length} of ${source.total} characters | NOT_READ ${source.not_read}`
      : `- id: ${source.id} | name: ${source.filename} | ${source.total} characters (read in full)`))
    .join('\n')}

`
}

function reviewPrompt(content, documentText, mode, instructions, sources = [], scope = 'full') {
  return `Review the full contract against the playbook. Apply unacceptable positions first. In strict mode, fallback matches still need review. In permissive mode, a fallback may be acceptable but explain which fallback applies. Flag a missing required rule as missing_required. Use not_applicable only when an optional concept is absent. Quote exact contract text so Word can locate it. suggestedText must be a complete replacement for quote, or the complete clause to insert for missing_required. For missing_required, set insertAfter to the exact final words (up to 200 characters) of the existing clause the new clause should follow, or leave it empty if no clause fits. Do not suggest an edit for acceptable or not_applicable findings. Do not invent contract language or findings.

${instructions?.trim() ? `ADDITIONAL REVIEW INSTRUCTIONS:\n${instructions.trim().slice(0, 8_000)}\n` : ''}

Return JSON only:
{"summary":"","findings":[{"topicId":"topic-1|null","ruleId":"topic-1-rule-1|null","ruleName":"","status":"not_applicable|acceptable|needs_review|unacceptable|missing_required|outside_scope","quote":"exact contract text or empty when missing","location":"section or heading","analysis":"","suggestedText":"","insertAfter":"exact contract text, only for missing_required"}]}

REVIEW MODE: ${mode}
${scope === 'issues' ? 'REVIEW SCOPE: issues only. Report only rules whose status is unacceptable, missing_required, or needs_review; leave acceptable, not_applicable, and outside_scope rules out of findings, and summarise the issues.\n' : ''}${supplementaryDocumentList(sources)}PLAYBOOK:
${JSON.stringify(content).slice(0, 100_000)}

CONTRACT:
${documentText.slice(0, 180_000)}`
}

function actualDocumentQuote(documentText, proposed) {
  const quote = (proposed ?? '').trim()
  if (!quote) return ''
  if (documentText.includes(quote)) return quote
  const parts = quote.split(/\s+/).filter(Boolean)
  if (!parts.length) return ''
  const pattern = parts.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')
  try { return documentText.match(new RegExp(pattern, 'i'))?.[0] ?? '' } catch { return '' }
}

export function normalizeFindings(content, documentText, findings, options = {}) {
  const rules = new Map(), ruleIdByName = new Map()
  for (const topic of [{ id: null, rules: content.rules }, ...content.topics]) {
    for (const rule of topic.rules) {
      rules.set(rule.id, { topicId: topic.id ?? null, name: rule.name })
      const key = rule.name.trim().toLowerCase()
      ruleIdByName.set(key, ruleIdByName.has(key) ? '' : rule.id)
    }
  }
  const seen = new Set(), normalized = []
  for (const finding of findings) {
    if (finding.status === 'outside_scope') {
      normalized.push({
        ...finding, id: newId(), topicId: null, ruleId: null,
        quote: actualDocumentQuote(documentText, finding.quote),
        insertAfter: actualDocumentQuote(documentText, finding.insertAfter),
      })
      continue
    }
    const ruleId = finding.ruleId && rules.has(finding.ruleId) ? finding.ruleId : ruleIdByName.get(finding.ruleName.trim().toLowerCase()) || null
    const rule = ruleId ? rules.get(ruleId) : null
    if (!rule || !ruleId || seen.has(ruleId)) continue
    seen.add(ruleId)
    normalized.push({
      ...finding, id: newId(), topicId: rule.topicId, ruleId, ruleName: rule.name,
      quote: actualDocumentQuote(documentText, finding.quote),
      insertAfter: actualDocumentQuote(documentText, finding.insertAfter),
    })
  }
  for (const [ruleId, rule] of rules) {
    if (seen.has(ruleId) || options.flagMissingRules === false) continue
    normalized.push({
      id: newId(), topicId: rule.topicId, ruleId, ruleName: rule.name, status: 'needs_review',
      quote: '', location: '', suggestedText: '', insertAfter: '',
      analysis: 'The model did not return a result for this rule. Review it manually before completing the playbook review.',
    })
  }
  return normalized
}

export function playbookFindingEdits(findings) {
  const planned = []
  findings.forEach((finding, index) => {
    const suggestion = finding.suggestedText.trim()
    if (!suggestion) return
    if (finding.status === 'missing_required') {
      if (!finding.insertAfter) return
      planned.push({ index, edit: { find: finding.insertAfter, replace: `${finding.insertAfter}\n\n${suggestion}`, context_before: '', context_after: '', reason: finding.ruleName } })
    } else if (finding.quote && finding.quote !== suggestion && (finding.status === 'unacceptable' || finding.status === 'needs_review')) {
      planned.push({ index, edit: { find: finding.quote, replace: suggestion, context_before: '', context_after: '', reason: finding.ruleName } })
    }
  })
  return planned
}

function loadSupplementarySources(docs, docx, entries) {
  return (Array.isArray(entries) ? entries.slice(0, 10) : []).map(entry => {
    const documentId = String(entry?.documentId ?? entry ?? '')
    const document = docs.getDocument(documentId)
    const revision = entry?.revision === undefined ? document.revision : Number(entry.revision)
    const opened = docx.open({ documentId, revision })
    const text = opened.document?.content || ''
    return {
      id: documentId, filename: opened.filename || document.title || documentId,
      revision, text: text.slice(0, SOURCE_TEXT_PAGE_CHARS), total: text.length,
      ...(text.length > SOURCE_TEXT_PAGE_CHARS ? { not_read: `characters ${SOURCE_TEXT_PAGE_CHARS}-${text.length}` } : {}),
    }
  })
}

async function resolveReviewTurnText(store, runRow, prompt, signal) {
  if (runRow.thread_id && runRow.turn_id) {
    const status = await piTurnStatus(runRow.thread_id, runRow.turn_id, signal)
    if (status.status === 'completed') {
      const raw = status.items?.filter(item => item.kind === 'assistant_text').map(item => item.text || '').filter(Boolean).at(-1) || ''
      if (!raw) throw new PlaybookRequestError('前次回合已完成但没有正文', 502)
      return raw
    }
    if (['failed', 'aborted'].includes(status.status)) throw new PlaybookRequestError(status.error || `前次Pi回合${status.status}`, 502)
    return piWaitTurn(runRow.thread_id, runRow.turn_id, signal)
  }
  const title = `Playbook 审查：${store.getRow(runRow.playbook_id)?.name || ''}`
  const started = await piBeginTurn(prompt, title, signal)
  store.db.prepare('UPDATE playbook_runs SET thread_id=?, turn_id=? WHERE id=?').run(started.threadId, started.turnId, runRow.id)
  return piWaitTurn(started.threadId, started.turnId, signal)
}

async function applyReviewEdits(store, runRow, reviewed, exec) {
  const planned = playbookFindingEdits(reviewed)
  if (!planned.length) return null
  const result = await store.docx.edit({
    document_id: runRow.document_id, expected_revision: Number(runRow.document_revision),
    author: 'Playbook 审查', reason: `run ${runRow.id}`, edits: planned.map(({ edit }) => edit),
  }, exec)
  const changeAt = new Map(result.changes.map(change => [Number(change.index), change]))
  planned.forEach(({ index }, position) => {
    const change = changeAt.get(position), finding = reviewed[index]
    if (finding && change) finding.edit = { changeIds: change.wIds || [], status: 'applied', revision: result.revision }
  })
  if (result.errors?.length) {
    const reasonText = result.errors.map(item => {
      const finding = reviewed[planned[item.index]?.index]
      return `#${item.index}${finding ? `（${finding.ruleName}）` : ''} ${item.reason}`
    }).join('；')
    store.db.prepare('UPDATE playbook_runs SET findings_json=?, error=? WHERE id=?')
      .run(JSON.stringify(reviewed), `部分修改未写入：${reasonText}`, runRow.id)
  }
  return result.revision
}

export async function beginReviewOp(store, input) {
  const { db, docs, docx } = store
  const principal = String(input.principal || 'local')
  const row = store.getRow(input.playbookId)
  if (!row) fail('规则库不存在', 404)
  store.assertRole(row, principal, 'viewer')
  const parsedContent = playbookContentSchema.safeParse(parseJson(row.content_json))
  if (!parsedContent.success) fail('请先补全规则库名称、规则与立场后再发起审查')
  const content = stableIds(parsedContent.data)
  const documentId = String(input.documentId || '')
  if (!documentId) fail('审查需要目标文书 documentId')
  const document = docs.getDocument(documentId)
  if (!document || document.deleted_at) fail('目标文书不存在', 404)
  const reviewMode = input.reviewMode === 'permissive' ? 'permissive' : 'strict'
  const reviewScope = input.reviewScope === 'issues' ? 'issues' : 'full'
  const sources = loadSupplementarySources(docs, docx, input.supplementary)
  const documentText = String(document.content || '')
  if (!documentText.trim()) fail('目标文书正文为空，先用 docx_read 读取后再审查', 409)
  if (documentText.length > 180_000) fail('文书过长，无法完整审查。请审较短的文书或节选。')
  if (JSON.stringify(content).length > 100_000) fail('规则库过大，无法一次审查。请拆分为较小的规则库。')
  const runId = newId(), startedAt = nowIso(), claimToken = newId()
  db.prepare(`INSERT INTO playbook_runs (id, playbook_id, playbook_revision, content_json, columns_json, model, review_mode, review_scope, status, findings_json, error, document_id, document_revision, document_text, sources_json, claim_token, attempts, started_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(runId, row.id, Number(row.revision), JSON.stringify(content), row.columns_json || null,
      String(input.model || ''), reviewMode, reviewScope, 'running', '[]', '', documentId,
      Number(document.revision), documentText.slice(0, 180_000),
      JSON.stringify(sources.map(s => ({ documentId: s.id, revision: s.revision }))), claimToken, 1, startedAt, startedAt)
  return { runRow: store.runRowOf(runId), content, documentText, sources }
}

export async function executeReviewOp(store, runRow, exec = {}) {
  const { id: runId, claim_token: claimToken } = runRow
  const content = JSON.parse(runRow.content_json)
  const sources = loadSupplementarySources(store.docs, store.docx, JSON.parse(runRow.sources_json || '[]'))
  const documentText = String(runRow.document_text || '')
  const stopHeartbeat = store.keepWorkAttended('playbook_runs', runId)
  try {
    const prompt = reviewPrompt(content, documentText, runRow.review_mode, undefined, sources, runRow.review_scope)
    const raw = await resolveReviewTurnText(store, runRow, prompt, exec.signal)
    const parsed = reviewSchema.parse(normalizeCompiledPlaybookOutput(parseModelJson(raw)))
    const normalized = normalizeFindings(content, documentText, parsed.findings, { flagMissingRules: runRow.review_scope === 'full' })
    const reviewed = runRow.review_scope === 'issues' ? normalized.filter(f => ISSUE_STATUSES.has(f.status)) : normalized
    store.db.prepare('UPDATE playbook_runs SET summary=?, findings_json=?, updated_at=? WHERE id=?').run(parsed.summary, JSON.stringify(reviewed), nowIso(), runId)
    if (exec.signal?.aborted) {
      store.finishRun(runId, claimToken, { status: 'cancelled', error: INTERRUPTED_RUN_ERROR, completed_at: nowIso() })
      return store.publicRun(store.runRowOf(runId))
    }
    const editedRevision = await applyReviewEdits(store, runRow, reviewed, exec)
    const recorded = store.finishRun(runId, claimToken, {
      status: 'completed', summary: parsed.summary, findings_json: JSON.stringify(reviewed),
      edited_revision: editedRevision, completed_at: nowIso(),
    })
    if (!recorded) throw new PlaybookRequestError('该审查已不在运行中', 409)
    return store.publicRun(store.runRowOf(runId))
  } catch (error) {
    const stopped = exec.signal?.aborted === true || (error instanceof Error && error.name === 'AbortError')
    const hadFindings = JSON.parse(store.runRowOf(runId)?.findings_json || '[]').length > 0
    store.finishRun(runId, claimToken, {
      status: stopped && hadFindings ? 'cancelled' : 'failed',
      error: stopped ? INTERRUPTED_RUN_ERROR : runFailureMessage(error), completed_at: nowIso(),
    })
    throw error
  } finally { stopHeartbeat() }
}

export async function resumeRunOp(store, input, exec = {}) {
  const row = store.runRowOf(input.runId)
  if (!row) fail('审查运行不存在', 404)
  if (row.status !== 'running') return store.publicRun(row)
  if (store.playbookWorkAttended(row) && Number(row.attempts) > 0 && input.force !== true) return store.publicRun(row)
  const claimToken = newId(), attempts = Number(row.attempts) + 1
  if (attempts > PLAYBOOK_JOB_ATTEMPTS) {
    store.finishRun(row.id, row.claim_token, { status: 'failed', error: INTERRUPTED_RUN_ERROR, completed_at: nowIso() })
    return store.publicRun(store.runRowOf(row.id))
  }
  const claimed = store.db.prepare("UPDATE playbook_runs SET claim_token=?, attempts=?, updated_at=? WHERE id=? AND status='running' AND claim_token=?")
    .run(claimToken, attempts, nowIso(), row.id, row.claim_token)
  if (!claimed.changes) return store.publicRun(store.runRowOf(row.id))
  return executeReviewOp(store, store.runRowOf(row.id), exec)
}

export async function cancelRunOp(store, input) {
  const row = store.runRowOf(input.runId)
  if (!row) fail('审查运行不存在', 404)
  if (row.status === 'running' && row.thread_id && row.turn_id) await piInterrupt(row.thread_id, row.turn_id, 'user-stop')
  store.db.prepare("UPDATE playbook_runs SET status=CASE WHEN status='running' THEN 'cancelled' ELSE status END, error=CASE WHEN status='running' THEN ? ELSE error END, updated_at=? WHERE id=?")
    .run(INTERRUPTED_RUN_ERROR, nowIso(), row.id)
  return store.publicRun(store.runRowOf(row.id))
}
