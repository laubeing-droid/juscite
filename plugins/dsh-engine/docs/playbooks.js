// P04-W11：Playbook 编译导入 / 编辑共享 / 审查运行服务。持久行落本插件 docs.db
// 同库（playbooks / playbook_imports / playbook_runs / playbook_rules_version /
// playbook_shares 五表）；模型调用走 runtime /v1/threads 现回合面（DSH-REAL-01：
// businessRequest 纯运输段，不复制 leads 业务）；审查发现的自动修改走现 docx
// expectedRevision CAS 与原生 change 事件。单人本地 owner 模式：默认 principal
// 'local' 即 owner，跨人授权走 playbook_shares 具名 principal（未配远端协作时
// 客户端如实标「仅本机可用」）。来源登记见 plugins/dsh-engine/PROVENANCE.md
// 「docs 包 P04-W11」节。
import { randomUUID } from 'node:crypto'
import {
  playbookContentSchema, editablePlaybookSchema, reviewSchema,
  normalizeCompiledPlaybookOutput, validatePlaybookCompilationWithRetry,
  parseModelJson, stableIds, validateImportedSources, PlaybookRequestError, PlaybookModelOutputError,
} from './upstream/playbooks.schemas.js'
import { extractPlaybookWordStructure } from './upstream/playbooks.word.js'

const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }
const nowIso = () => new Date().toISOString()
const parseJson = value => {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return null }
}

// ---------------------------------------------------------------------------
// businessRequest 纯运输段（DSH-REAL-01：cases/leads.js:17-28 原样取用，不复制
// leads 业务；仅本机 127.0.0.1，带运行时令牌，非 2xx 抛具名错误）。
// ---------------------------------------------------------------------------
export async function businessRequest(path, body, requestHeaders, signal) {
  if (!process.env.JUSCITE_RUNTIME_URL) throw new PlaybookRequestError('本机业务接口未接通', 503)
  const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new PlaybookRequestError('业务请求仅允许本机127.0.0.1', 503)
  const headers = { 'content-type': 'application/json' }, cookie = new Headers(requestHeaders || undefined).get('cookie')
  if (cookie) headers.cookie = cookie
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal, redirect: 'error' })
  const result = await response.json()
  if (!response.ok) throw new PlaybookRequestError(typeof result.error === 'string' ? result.error : result.error?.message || result.message || `业务接口HTTP ${response.status}`, response.status)
  return result
}

// workflow-schema playbooks.operations.ts 作业心跳常量与判定，原值保留。
const PLAYBOOK_HEARTBEAT_MS = 30_000
const PLAYBOOK_SILENT_MS = 2 * 60_000
const PLAYBOOK_MAX_ATTENDED_MS = 60 * 60_000
const PLAYBOOK_JOB_ATTEMPTS = 3
const DEFER_WHILE_ATTENDED_MS = 60_000
const DEFAULT_PLAYBOOK_COMPILATION_TIMEOUT_MS = 300_000

export function playbookWorkAttended(row, now = Date.now()) {
  const lastSeen = Date.parse(String(row.updated_at ?? row.started_at))
  const started = Date.parse(String(row.started_at ?? row.updated_at))
  return (
    Number.isFinite(lastSeen) &&
    now - lastSeen <= PLAYBOOK_SILENT_MS &&
    !(Number.isFinite(started) && now - started > PLAYBOOK_MAX_ATTENDED_MS)
  )
}

export const INTERRUPTED_RUN_ERROR = '审查在完成前停止，请重新发起。'
export const INTERRUPTED_IMPORT_ERROR = '导入在完成前停止，请重新导入。'
export const PLAYBOOK_BEING_REPLACED_ERROR = '该规则库正在被替换导入，请等待导入完成。'
export const PLAYBOOK_EDITED_DURING_REPLACEMENT_ERROR = '替换编译期间规则库被编辑过，请重新替换。'

// workflow-schema runFailureMessage 原语义：只透传本模块写给人看的消息。
export function runFailureMessage(error) {
  if (error instanceof PlaybookRequestError) return error.message
  if (error instanceof Error && error.name === 'TimeoutError')
    return '模型未在时限内回答，审查超时。请重试或改用更短的文书。'
  if (error instanceof Error && error.name === 'ZodError')
    return '模型返回的审查不符合约定格式，请重试。'
  return '审查失败，请重试。'
}

// workflow-schema withCompilationTimeout 原样：到点抛 TimeoutError（不取消已发出请求，
// 由调用方接 Pi interrupt；interrupt 未确认时计费状态标 UNKNOWN）。
async function withCompilationTimeout(promise, timeoutMs) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(`模型未在 ${timeoutMs}ms 内响应。`)
          error.name = 'TimeoutError'
          reject(error)
        }, timeoutMs)
      }),
    ])
  } finally { if (timer) clearTimeout(timer) }
}

function playbookCompilationTimeoutMs(configured = process.env.PLAYBOOK_COMPILATION_TIMEOUT_MS?.trim() || process.env.LLM_REQUEST_TIMEOUT_MS?.trim()) {
  const value = Number(configured)
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : DEFAULT_PLAYBOOK_COMPILATION_TIMEOUT_MS
}

/** Playbooks are prose; anything this large is not one.（workflow-schema 原值） */
export const MAX_PLAYBOOK_IMPORT_BYTES = 25 * 1024 * 1024

export function playbookImportFileType(filename) {
  const extension = filename.toLowerCase().match(/\.(docx|pdf)$/)?.[1]
  return extension === 'docx' || extension === 'pdf' ? extension : null
}

export const PLAYBOOK_IMPORT_GENERIC_FAILURE = '规则库导入失败，请重试。'

export function playbookImportFailureMessage(stage, error, timeoutMs = playbookCompilationTimeoutMs()) {
  const message = error instanceof Error ? error.message : String(error)
  const name = error instanceof Error ? error.name : ''
  if ((stage === 'compiling' || stage === 'repairing_output') && (name === 'TimeoutError' || /timed?\s*out|aborted due to timeout/i.test(message))) {
    const minutes = Math.max(1, Math.round(timeoutMs / 60_000))
    return `所选模型未在 ${minutes} 分钟内完成。请重试或换一个模型。`
  }
  if (error instanceof PlaybookRequestError) return message
  return PLAYBOOK_IMPORT_GENERIC_FAILURE
}

// ---------------------------------------------------------------------------
// workflow-schema playbooks.access.ts resolvePlaybookRole 原顺序编译（组织分支保留结构；
// 本地无组织时走 personal 语义：creator→owner，其余按直接授权）。hasPlaybookRole
// 同原 RANK。
// ---------------------------------------------------------------------------
const RANK = { viewer: 1, editor: 2, owner: 3 }
export function hasPlaybookRole(role, required) { return !!role && RANK[role] >= RANK[required] }

export function resolveRole(input) {
  if (input.orgId) {
    if (!input.orgRole) return null
    if (input.isCreator) return 'owner'
    if (input.isOrgOwner && input.visibility === 'organization') return 'owner'
    if (input.override === 'deny') return null
    if (input.override) return input.override
    return input.visibility === 'organization' ? 'viewer' : null
  }
  if (input.isCreator) return 'owner'
  return input.directShare
}

// ---------------------------------------------------------------------------
// workflow-schema playbooks.word.ts extractPlaybookWordStructure 去类型编译（docx 分支；
// PDF 分支依赖原仓库 pdfText 链，本环境未接入——指南导入按具名边界只收 .docx）。
// 实现已移至 ./upstream/playbooks.word.js，此处仅转发。
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// workflow-schema playbooks.operations.ts 审查侧原函数：reviewPrompt /
// supplementaryDocumentList / ISSUE_STATUSES / normalizeFindings /
// actualDocumentQuote / playbookFindingEdits，逐函数保留（仅去类型）。
// ---------------------------------------------------------------------------
const REVIEW_SYSTEM_PROMPT =
  'You are a cautious contract review system. Apply only the supplied playbook and return auditable JSON.'

/** Statuses a review reports when its scope is issues only. */
const ISSUE_STATUSES = new Set(['unacceptable', 'missing_required', 'needs_review'])

/** Long sources are read into the prompt in pieces of at most this many characters.（workflow-schema sourceStore 原值） */
export const SOURCE_TEXT_PAGE_CHARS = 40_000

function supplementaryDocumentList(sources) {
  if (!sources.length) return ''
  return `SUPPLEMENTARY DOCUMENTS
The playbook may refer to these documents. Their text follows in fixed-revision excerpts; a source longer than its excerpt is explicitly marked with the unread range.
${sources
    .map((source) =>
      source.not_read
        ? `- id: ${source.id} | name: ${source.filename} | read 0-${source.text.length} of ${source.total} characters | NOT_READ ${source.not_read}`
        : `- id: ${source.id} | name: ${source.filename} | ${source.total} characters (read in full)`)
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
  const pattern = parts
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+')
  try {
    return documentText.match(new RegExp(pattern, 'i'))?.[0] ?? ''
  } catch {
    return ''
  }
}

export function normalizeFindings(content, documentText, findings, options = {}) {
  const rules = new Map()
  const ruleIdByName = new Map()
  for (const topic of [{ id: null, rules: content.rules }, ...content.topics]) {
    for (const rule of topic.rules) {
      rules.set(rule.id, { topicId: topic.id ?? null, name: rule.name })
      const key = rule.name.trim().toLowerCase()
      ruleIdByName.set(key, ruleIdByName.has(key) ? '' : rule.id)
    }
  }
  const seen = new Set()
  const normalized = []
  for (const finding of findings) {
    if (finding.status === 'outside_scope') {
      normalized.push({
        ...finding,
        id: randomUUID(),
        topicId: null,
        ruleId: null,
        quote: actualDocumentQuote(documentText, finding.quote),
        insertAfter: actualDocumentQuote(documentText, finding.insertAfter),
      })
      continue
    }
    const ruleId =
      finding.ruleId && rules.has(finding.ruleId)
        ? finding.ruleId
        : ruleIdByName.get(finding.ruleName.trim().toLowerCase()) || null
    const rule = ruleId ? rules.get(ruleId) : null
    if (!rule || !ruleId || seen.has(ruleId)) continue
    seen.add(ruleId)
    normalized.push({
      ...finding,
      id: randomUUID(),
      topicId: rule.topicId,
      ruleId,
      ruleName: rule.name,
      quote: actualDocumentQuote(documentText, finding.quote),
      insertAfter: actualDocumentQuote(documentText, finding.insertAfter),
    })
  }
  for (const [ruleId, rule] of rules) {
    if (seen.has(ruleId) || options.flagMissingRules === false) continue
    normalized.push({
      id: randomUUID(),
      topicId: rule.topicId,
      ruleId,
      ruleName: rule.name,
      status: 'needs_review',
      quote: '',
      location: '',
      suggestedText: '',
      insertAfter: '',
      analysis:
        'The model did not return a result for this rule. Review it manually before completing the playbook review.',
    })
  }
  return normalized
}

/** workflow-schema playbookFindingEdits 原样：每条发现的建议语言，一条一个 finding 下标。 */
export function playbookFindingEdits(findings) {
  const planned = []
  findings.forEach((finding, index) => {
    const suggestion = finding.suggestedText.trim()
    if (!suggestion) return
    if (finding.status === 'missing_required') {
      if (!finding.insertAfter) return
      planned.push({
        index,
        edit: {
          find: finding.insertAfter,
          replace: `${finding.insertAfter}\n\n${suggestion}`,
          context_before: '',
          context_after: '',
          reason: finding.ruleName,
        },
      })
    } else if (
      finding.quote &&
      finding.quote !== suggestion &&
      (finding.status === 'unacceptable' || finding.status === 'needs_review')
    ) {
      planned.push({
        index,
        edit: {
          find: finding.quote,
          replace: suggestion,
          context_before: '',
          context_after: '',
          reason: finding.ruleName,
        },
      })
    }
  })
  return planned
}

// workflow-schema compilationPrompt / compilationRetryPrompt 原样（requestedName 已清洗）。
function compilationPrompt(structure, requestedName) {
  return `Convert the supplied human-authored legal playbook into structured rules. Preserve concepts and sample clauses; do not invent policy. A source marker such as [P4] or [T2R3C1] identifies the exact paragraph or table cell. Every rule and sample clause must cite the relevant sourceRefs.

Rules may contain a standard position, fallback positions, unacceptable positions, guidance, conditions, and escalation actions. A position can be a concept or exact language. Mark sample clause usage as illustrative, preferred, verbatim, accepted, or unacceptable. Use verbatim only when the source clearly requires exact wording. If a clause must be present, set required true. Keep uncertain material in guidance rather than guessing.

The conditions field must always be an array of plain JSON strings, for example ["Applies when annual fees exceed $100,000"]. Never put objects, arrays, numbers, or booleans inside conditions. Express each condition as one readable sentence. Only actions may contain objects, and every action object must contain string fields named scenario and instruction.

Return JSON only with this shape:
{"name":"${requestedName.replace(/["\\]/g, '')}","description":"","representedParty":"","documentTypes":[],"jurisdictions":[],"topics":[{"id":"topic-1","name":"","rules":[{"id":"topic-1-rule-1","name":"","concept":"","scope":"clause|agreement","required":false,"guidance":"","standard":{"name":"Standard","criteria":"","sampleClauses":[{"text":"","usage":"illustrative|preferred|verbatim|accepted|unacceptable","sourceRefs":["P1"]}]}|null,"fallbacks":[],"unacceptable":[],"conditions":[],"actions":[{"scenario":"","instruction":""}],"sourceRefs":["P1"]}]}]}

SOURCE PLAYBOOK:
${structure.text.slice(0, 150_000)}`
}

function compilationRetryPrompt(structure, requestedName, validationError) {
  return `${compilationPrompt(structure, requestedName)}

RETRY REQUIREMENT:
The previous response could not be imported for this reason:
${validationError}

Recompile the source from the beginning. Start the response with { and end it with }. Return one complete JSON object only; do not include analysis, commentary, or Markdown fences.`
}

// Stored content that no longer satisfies the schema must not remove the
// playbook from the list: report it as empty so the row stays visible.
const UNREADABLE_CONTENT = {
  name: '', description: '', representedParty: '',
  documentTypes: [], jurisdictions: [], rules: [], topics: [],
}

// ---------------------------------------------------------------------------
// 现 Pi 回合面（runtime /v1/threads）：建线程→发回合→轮询；重启恢复先 GET 前次
// 回合状态；取消走 interrupt（discard:false），未确认时计费状态标 UNKNOWN。
// ---------------------------------------------------------------------------
async function piBeginTurn(prompt, title, signal) {
  const thread = await businessRequest('/v1/threads', { title, mode: 'agent' }, undefined, signal)
  if (typeof thread.id !== 'string' || !thread.id) throw new PlaybookRequestError('Pi会话接口未返回真实ID', 502)
  const turn = await businessRequest(`/v1/threads/${encodeURIComponent(thread.id)}/turns`, {
    prompt, displayText: title, mode: 'agent', toolPolicy: 'none', clientRequestId: randomUUID(),
  }, undefined, signal)
  if (typeof turn.turnId !== 'string' || !turn.turnId) throw new PlaybookRequestError('Pi回合接口未返回真实ID', 502)
  return { threadId: thread.id, turnId: turn.turnId }
}

async function piTurnStatus(threadId, turnId, signal) {
  return businessRequest(`/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}`, undefined, undefined, signal)
}

async function piInterrupt(threadId, turnId, reason) {
  try {
    await businessRequest(`/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/interrupt`, { discard: false, reason })
    return true
  } catch { return false }
}

async function piWaitTurn(threadId, turnId, signal, deadlineMs = 10 * 60 * 1000) {
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline) {
    const value = await piTurnStatus(threadId, turnId, signal)
    if (signal?.aborted) throw Object.assign(new Error('审查已停止接收结果'), { name: 'AbortError' })
    if (['failed', 'aborted'].includes(value.status)) throw new PlaybookRequestError(value.error || `Pi回合${value.status}，未取得结果`, 502)
    if (value.status === 'completed') {
      const text = value.items?.filter(item => item.kind === 'assistant_text').map(item => item.text || '').filter(Boolean).at(-1)
      if (!text) throw new PlaybookRequestError('模型完成回合但没有正文，未接纳空结果', 502)
      return text
    }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  throw new Error('模型回合超过十分钟，未接纳结果；可核对回合后重试')
}

/** 一次完整 Pi 完成（建回合+等待）；signal 取消时向上冒泡 AbortError。 */
async function piComplete(prompt, title, signal) {
  const { threadId, turnId } = await piBeginTurn(prompt, title, signal)
  const text = await piWaitTurn(threadId, turnId, signal)
  return { text, threadId, turnId }
}
// 规则簿生成（rulebooks.js A0325）复用同一线程/回合完成面。
export { piComplete as completeViaPi }

// ---------------------------------------------------------------------------
// 服务主体
// ---------------------------------------------------------------------------
export function createPlaybooksService({ db, docs, docx, defineTool }) {
  db.exec(`CREATE TABLE IF NOT EXISTS playbooks (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    content_json TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'guide',
    visibility TEXT NOT NULL DEFAULT 'private', revision INTEGER NOT NULL DEFAULT 1,
    columns_json TEXT, source TEXT NOT NULL DEFAULT '',
    source_document_id TEXT, source_revision INTEGER, import_model TEXT,
    created_by TEXT NOT NULL DEFAULT 'local',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS playbook_imports (
    id TEXT PRIMARY KEY, playbook_id TEXT, status TEXT NOT NULL, stage TEXT NOT NULL,
    error TEXT NOT NULL DEFAULT '', billing_status TEXT NOT NULL DEFAULT '',
    filename TEXT NOT NULL, requested_name TEXT, document_id TEXT NOT NULL,
    document_revision INTEGER NOT NULL, target_revision INTEGER,
    model TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 1,
    started_at TEXT NOT NULL, completed_at TEXT, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS playbook_runs (
    id TEXT PRIMARY KEY, playbook_id TEXT NOT NULL, playbook_revision INTEGER NOT NULL,
    content_json TEXT NOT NULL, columns_json TEXT, model TEXT NOT NULL DEFAULT '',
    review_mode TEXT NOT NULL DEFAULT 'strict', review_scope TEXT NOT NULL DEFAULT 'full',
    status TEXT NOT NULL DEFAULT 'running', summary TEXT, findings_json TEXT NOT NULL DEFAULT '[]',
    error TEXT NOT NULL DEFAULT '', document_id TEXT NOT NULL, document_revision INTEGER NOT NULL,
    document_text TEXT NOT NULL DEFAULT '',
    sources_json TEXT NOT NULL DEFAULT '[]', thread_id TEXT NOT NULL DEFAULT '',
    turn_id TEXT NOT NULL DEFAULT '', claim_token TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 1, edited_revision INTEGER,
    started_at TEXT NOT NULL, completed_at TEXT, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_playbook_runs_playbook ON playbook_runs(playbook_id, started_at);
    CREATE TABLE IF NOT EXISTS playbook_rules_version (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, playbook_id TEXT NOT NULL, revision INTEGER NOT NULL,
    content_json TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', source_ref TEXT NOT NULL DEFAULT '',
    published_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_playbook_rules_version ON playbook_rules_version(playbook_id, seq);
    CREATE TABLE IF NOT EXISTS playbook_shares (
    id TEXT PRIMARY KEY, playbook_id TEXT NOT NULL, principal TEXT NOT NULL,
    role TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(playbook_id, principal))`)

  const getRow = id => db.prepare('SELECT * FROM playbooks WHERE id=?').get(String(id || ''))
  const importRowOf = id => db.prepare('SELECT * FROM playbook_imports WHERE id=?').get(String(id || ''))
  const runRowOf = id => db.prepare('SELECT * FROM playbook_runs WHERE id=?').get(String(id || ''))

  /** 本地 principal 的角色：creator→owner，其余按 playbook_shares 授权（原 personal 语义）。 */
  const roleOf = (row, principal) => resolveRole({
    orgId: null,
    isCreator: (row.created_by || 'local') === principal,
    orgRole: null,
    visibility: row.visibility,
    override: null,
    directShare: db.prepare('SELECT role FROM playbook_shares WHERE playbook_id=? AND principal=?')
      .get(row.id, principal)?.role || null,
  })

  const assertRole = (row, principal, required) => {
    const role = roleOf(row, principal)
    if (!hasPlaybookRole(role, required))
      fail(required === 'owner' ? '只有该规则库的 owner 可以执行此操作' : '可以查看该规则库，但无权修改', 403)
    return role
  }

  const toPublicPlaybook = (row, principal) => {
    const parsed = editablePlaybookSchema.safeParse(parseJson(row.content_json))
    const content = parsed.success ? stableIds(parsed.data) : { ...UNREADABLE_CONTENT, name: String(row.name ?? '') }
    const role = roleOf(row, principal)
    const canManageAccess = role === 'owner'
    return {
      id: String(row.id), name: String(row.name), description: String(row.description ?? ''),
      kind: String(row.kind || 'guide'), visibility: String(row.visibility),
      revision: Number(row.revision), role, isCreator: (row.created_by || 'local') === principal,
      canEdit: hasPlaybookRole(role, 'editor'), canManageAccess,
      sharedWith: canManageAccess
        ? db.prepare('SELECT principal, role FROM playbook_shares WHERE playbook_id=?').all(row.id)
        : [],
      content, columns: parseJson(row.columns_json) || null, source: String(row.source || ''),
      sourceDocumentId: row.source_document_id ? String(row.source_document_id) : null,
      sourceRevision: row.source_revision ?? null,
      importModel: row.import_model ? String(row.import_model) : null,
      createdAt: String(row.created_at), updatedAt: String(row.updated_at),
    }
  }

  /** Bump a running row's heartbeat until the returned stop is called.（workflow-schema 原样） */
  const keepWorkAttended = (table, id) => {
    let reported = false
    const heartbeat = setInterval(() => {
      try {
        db.prepare(`UPDATE ${table} SET updated_at=? WHERE id=? AND status='running'`).run(nowIso(), id)
      } catch (error) {
        if (!reported) { reported = true; console.warn('[playbooks] heartbeat failed', table, id, error.message) }
      }
    }, PLAYBOOK_HEARTBEAT_MS)
    heartbeat.unref?.()
    return () => clearInterval(heartbeat)
  }

  /** A silent running row with no live claim is interrupted（workflow-schema 语义，行内判定）。 */
  const interruptedWork = rows => new Set(
    rows.filter(row => row.status === 'running' && !playbookWorkAttended(row)).map(row => String(row.id)))

  const publicImport = (row, interrupted) => {
    const stopped = interrupted.has(String(row.id))
    const status = stopped ? 'failed' : String(row.status)
    return {
      id: String(row.id), status: status === 'completed' || status === 'failed' ? status : 'running',
      stage: String(row.stage), error: stopped ? INTERRUPTED_IMPORT_ERROR : row.error ? String(row.error) : null,
      billingStatus: String(row.billing_status || ''),
      filename: String(row.filename), name: row.requested_name ? String(row.requested_name) : null,
      documentId: String(row.document_id), documentRevision: Number(row.document_revision),
      playbookId: row.playbook_id ? String(row.playbook_id) : null,
      startedAt: String(row.started_at), completedAt: row.completed_at ? String(row.completed_at) : null,
    }
  }

  const updateImportAttempt = (id, values) => {
    const result = db.prepare(`UPDATE playbook_imports SET ${Object.keys(values).map(key => `${key}=?`).join(',')}, updated_at=? WHERE id=? AND status='running'`)
      .run(...Object.values(values), nowIso(), id)
    return result.changes > 0
  }

  /** 仅本 claim 可写终态：租约回收后旧 claim 的写入匹配 0 行（A0081）。 */
  const finishRun = (id, claimToken, values) => {
    const assignments = { ...values, updated_at: nowIso() }
    const result = db.prepare(`UPDATE playbook_runs SET ${Object.keys(assignments).map(key => `${key}=?`).join(',')} WHERE id=? AND status='running' AND claim_token=?`)
      .run(...Object.values(assignments), id, claimToken)
    return result.changes > 0
  }

  const publicRun = row => {
    const interrupted = interruptedWork([row])
    const stopped = interrupted.has(String(row.id))
    const status = stopped ? 'interrupted' : String(row.status)
    return {
      id: String(row.id), playbookId: String(row.playbook_id),
      playbookRevision: Number(row.playbook_revision),
      model: String(row.model || ''),
      reviewMode: row.review_mode === 'permissive' ? 'permissive' : 'strict',
      reviewScope: row.review_scope === 'issues' ? 'issues' : 'full',
      documentId: String(row.document_id), documentRevision: Number(row.document_revision),
      threadId: row.thread_id ? String(row.thread_id) : null, turnId: row.turn_id ? String(row.turn_id) : null,
      attempts: Number(row.attempts), claimToken: String(row.claim_token || ''),
      status, error: stopped ? INTERRUPTED_RUN_ERROR : row.error ? String(row.error) : null,
      summary: row.summary ? String(row.summary) : null,
      findings: JSON.parse(row.findings_json || '[]'),
      editedRevision: row.edited_revision ?? null,
      startedAt: String(row.started_at), completedAt: row.completed_at ? String(row.completed_at) : null,
    }
  }

  // ---- 补充来源固定 revision 分页读取（A0081：截断显式标 not_read 范围）----
  const loadSupplementarySources = entries => {
    const rows = Array.isArray(entries) ? entries.slice(0, 10) : []
    return rows.map(entry => {
      const documentId = String(entry?.documentId ?? entry ?? '')
      const document = docs.getDocument(documentId)
      const revision = entry?.revision === undefined ? document.revision : Number(entry.revision)
      const opened = docx.open({ documentId, revision })
      const text = opened.document?.content || ''
      const page = text.slice(0, SOURCE_TEXT_PAGE_CHARS)
      return {
        id: documentId, filename: opened.filename || document.title || documentId,
        revision, text: page, total: text.length,
        ...(text.length > SOURCE_TEXT_PAGE_CHARS
          ? { not_read: `characters ${SOURCE_TEXT_PAGE_CHARS}-${text.length}` } : {}),
      }
    })
  }

  // ---- 编译导入（A0079：parseModelJson→normalize→retry 一次→stableIds→引用过滤）----
  async function compileImport(input, exec = {}) {
    const documentId = String(input.documentId || '')
    const document = docs.getDocument(documentId)
    if (!document || document.deleted_at) fail('源文书不存在', 404)
    const filename = String(document.title || 'guide.docx')
    if (playbookImportFileType(filename) !== 'docx')
      fail('规则库导入需要 .docx 指南文件（本环境 PDF 文本层提取链未接入）')
    const revision = input.revision === undefined || input.revision === null || input.revision === ''
      ? document.revision : Number(input.revision)
    const principal = String(input.principal || 'local')
    const replacingId = input.playbookId ? String(input.playbookId) : null
    let replacing = null
    if (replacingId) {
      const row = getRow(replacingId)
      if (!row) fail('要替换的规则库不存在', 404)
      assertRole(row, principal, 'editor')
      replacing = toPublicPlaybook(row, principal)
    }
    const importId = randomUUID()
    const startedAt = nowIso()
    db.prepare(`INSERT INTO playbook_imports (id, playbook_id, status, stage, error, filename, requested_name, document_id, document_revision, target_revision, model, started_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(importId, replacingId || null, 'running', 'validating_file', '', filename,
        input.name?.trim() || null, documentId, revision, replacing ? replacing.revision : null,
        String(input.model || ''), startedAt, startedAt)

    let stage = 'validating_file'
    try {
      stage = 'checking_model'
      updateImportAttempt(importId, { stage })
      // 固定 revision 读原字节（P03-W03 同 documentId+revision 冻结语义）。
      const opened = docx.open({ documentId, revision })
      const bytes = Buffer.from(opened.contentBase64, 'base64')
      if (!bytes.length) fail('指南内容为空')
      if (bytes.length > MAX_PLAYBOOK_IMPORT_BYTES) fail('指南文件过大，无法导入')

      stage = 'extracting_text'
      updateImportAttempt(importId, { stage })
      const structure = await extractPlaybookWordStructure(bytes)
      if (!structure.text) fail('指南不含可读文本（可能为扫描件，需先 OCR）')
      if (structure.text.length > 150_000) fail('指南过长，无法一次编译。请拆分为较小的指南后再导入。')
      const fallbackName = filename.replace(/\.docx$/i, '').trim() || 'Imported playbook'
      const name = (input.name?.trim() || replacing?.name || fallbackName)

      stage = 'compiling'
      updateImportAttempt(importId, { stage })
      const timeoutMs = playbookCompilationTimeoutMs()
      // 5min 单 attempt 超时接现 Pi turn interrupt；未确认取消时计费状态标 UNKNOWN。
      const compileAttempt = async prompt => {
        const { threadId, turnId } = await piBeginTurn(prompt, `规则库编译：${name}`, exec.signal)
        try {
          return await withCompilationTimeout(piWaitTurn(threadId, turnId, exec.signal), timeoutMs)
        } catch (error) {
          if (error instanceof Error && error.name === 'TimeoutError') {
            const confirmed = await piInterrupt(threadId, turnId, 'guardrail-timeout')
            if (!confirmed) updateImportAttempt(importId, { billing_status: 'UNKNOWN' })
          }
          throw error
        }
      }
      const raw = await compileAttempt(compilationPrompt(structure, name))
      const content = await validatePlaybookCompilationWithRetry({
        raw, structure,
        retry: async validationError => {
          stage = 'repairing_output'
          updateImportAttempt(importId, { stage })
          const retried = await compileAttempt(compilationRetryPrompt(structure, name, validationError))
          stage = 'validating_output'
          updateImportAttempt(importId, { stage })
          return retried
        },
      })

      stage = 'saving_playbook'
      updateImportAttempt(importId, { stage })
      const publishedAt = nowIso()
      let playbookId, playbookRevision
      db.exec('SAVEPOINT playbook_publish')
      try {
        if (replacing) {
          const updated = db.prepare('UPDATE playbooks SET name=?, description=?, content_json=?, revision=revision+1, source_document_id=?, source_revision=?, import_model=?, updated_at=? WHERE id=? AND revision=?')
            .run(content.name, content.description, JSON.stringify(content), documentId, revision,
              String(input.model || ''), publishedAt, replacing.id, replacing.revision)
          if (!updated.changes) throw new PlaybookRequestError(PLAYBOOK_EDITED_DURING_REPLACEMENT_ERROR, 409)
          playbookId = replacing.id
          playbookRevision = replacing.revision + 1
        } else {
          playbookId = randomUUID()
          playbookRevision = 1
          db.prepare(`INSERT INTO playbooks (id, name, description, content_json, kind, visibility, revision, source_document_id, source_revision, import_model, created_by, created_at, updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(playbookId, content.name, content.description, JSON.stringify(content), 'guide', 'private', 1,
              documentId, revision, String(input.model || ''), principal, startedAt, publishedAt)
        }
        db.prepare('INSERT INTO playbook_rules_version (playbook_id, revision, content_json, source, source_ref, published_at) VALUES (?,?,?,?,?,?)')
          .run(playbookId, playbookRevision, JSON.stringify(content), 'import', importId, publishedAt)
        db.exec('RELEASE playbook_publish')
      } catch (error) { db.exec('ROLLBACK TO playbook_publish'); db.exec('RELEASE playbook_publish'); throw error }
      db.prepare("UPDATE playbook_imports SET status='completed', stage='completed', playbook_id=?, completed_at=?, updated_at=? WHERE id=? AND status='running'")
        .run(playbookId, publishedAt, publishedAt, importId)
      return { ok: true, import: publicImport(importRowOf(importId), new Set()), playbook: toPublicPlaybook(getRow(playbookId), principal) }
    } catch (error) {
      const stopped = exec.signal?.aborted === true
      const message = stopped ? INTERRUPTED_IMPORT_ERROR : playbookImportFailureMessage(stage, error)
      db.prepare("UPDATE playbook_imports SET status='failed', stage=?, error=?, completed_at=?, updated_at=? WHERE id=? AND status='running'")
        .run(stage, message, nowIso(), nowIso(), importId)
      // 失败/取消/超时不发布半份规则：版本行随 SAVEPOINT 回滚，playbook 行不变。
      throw error instanceof PlaybookRequestError && !stopped ? error : Object.assign(new Error(message), { docsStatus: 502, cause: error })
    }
  }

  // ---- 审查运行（A0081）----
  async function beginReview(input, exec = {}) {
    const principal = String(input.principal || 'local')
    const row = getRow(input.playbookId)
    if (!row) fail('规则库不存在', 404)
    assertRole(row, principal, 'viewer')
    const parsedContent = playbookContentSchema.safeParse(parseJson(row.content_json))
    if (!parsedContent.success) fail('请先补全规则库名称、规则与立场后再发起审查')
    const content = stableIds(parsedContent.data)
    const documentId = String(input.documentId || '')
    if (!documentId) fail('审查需要目标文书 documentId')
    const document = docs.getDocument(documentId)
    if (!document || document.deleted_at) fail('目标文书不存在', 404)
    const reviewMode = input.reviewMode === 'permissive' ? 'permissive' : 'strict'
    const reviewScope = input.reviewScope === 'issues' ? 'issues' : 'full'
    const sources = loadSupplementarySources(input.supplementary)
    const documentText = String(document.content || '')
    if (!documentText.trim()) fail('目标文书正文为空，先用 docx_read 读取后再审查', 409)
    if (documentText.length > 180_000) fail('文书过长，无法完整审查。请审较短的文书或节选。')
    if (JSON.stringify(content).length > 100_000) fail('规则库过大，无法一次审查。请拆分为较小的规则库。')
    const runId = randomUUID()
    const startedAt = nowIso()
    const claimToken = randomUUID()
    // 固定快照：运行存规则 revision/内容 JSON、文档 id+revision 与请求时文书正文；
    // 开始后指南/文书升版不影响本 run（A0081）。
    db.prepare(`INSERT INTO playbook_runs (id, playbook_id, playbook_revision, content_json, columns_json, model, review_mode, review_scope, status, findings_json, error, document_id, document_revision, document_text, sources_json, claim_token, attempts, started_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(runId, row.id, Number(row.revision), JSON.stringify(content), row.columns_json || null,
        String(input.model || ''), reviewMode, reviewScope, 'running', '[]', '', documentId,
        Number(document.revision), documentText.slice(0, 180_000),
        JSON.stringify(sources.map(source => ({ documentId: source.id, revision: source.revision }))),
        claimToken, 1, startedAt, startedAt)
    return { runRow: runRowOf(runId), content, documentText, sources }
  }

  async function executeReview(runRow, exec = {}) {
    const { id: runId, claim_token: claimToken } = runRow
    const content = JSON.parse(runRow.content_json)
    const sources = loadSupplementarySources(JSON.parse(runRow.sources_json || '[]'))
    const documentText = String(runRow.document_text || '')
    const stopHeartbeat = keepWorkAttended('playbook_runs', runId)
    let turnThread = runRow.thread_id || null
    try {
      const prompt = reviewPrompt(content, documentText, runRow.review_mode, undefined, sources, runRow.review_scope)
      let raw
      if (turnThread && runRow.turn_id) {
        // 重启恢复：先读前次回合状态，不盲发新回合（不重付费）。
        const status = await piTurnStatus(turnThread, runRow.turn_id, exec.signal)
        if (status.status === 'completed') {
          raw = status.items?.filter(item => item.kind === 'assistant_text').map(item => item.text || '').filter(Boolean).at(-1) || ''
          if (!raw) throw new PlaybookRequestError('前次回合已完成但没有正文', 502)
        } else if (['failed', 'aborted'].includes(status.status)) {
          throw new PlaybookRequestError(status.error || `前次Pi回合${status.status}`, 502)
        } else {
          raw = await piWaitTurn(turnThread, runRow.turn_id, exec.signal)
        }
      } else {
        // 回合 ID 先落行再等待：取消/重启恢复随时能定位现回合（不盲发新回合）。
        const started = await piBeginTurn(prompt, `Playbook 审查：${playbookName(runRow.playbook_id)}`, exec.signal)
        turnThread = started.threadId
        db.prepare('UPDATE playbook_runs SET thread_id=?, turn_id=? WHERE id=?').run(started.threadId, started.turnId, runId)
        raw = await piWaitTurn(started.threadId, started.turnId, exec.signal)
      }
      const parsed = reviewSchema.parse(normalizeCompiledPlaybookOutput(parseModelJson(raw)))
      const normalized = normalizeFindings(content, documentText, parsed.findings, { flagMissingRules: runRow.review_scope === 'full' })
      const reviewed = runRow.review_scope === 'issues'
        ? normalized.filter(finding => ISSUE_STATUSES.has(finding.status))
        : normalized
      // 先落已取得结果（取消后保留），再发布 DOCX 修改。
      db.prepare('UPDATE playbook_runs SET summary=?, findings_json=?, updated_at=? WHERE id=?')
        .run(parsed.summary, JSON.stringify(reviewed), nowIso(), runId)
      if (exec.signal?.aborted) {
        finishRun(runId, claimToken, { status: 'cancelled', error: INTERRUPTED_RUN_ERROR, completed_at: nowIso() })
        return publicRun(runRowOf(runId))
      }
      let editedRevision = null
      const planned = playbookFindingEdits(reviewed)
      if (planned.length) {
        const result = await docx.edit({
          document_id: runRow.document_id, expected_revision: Number(runRow.document_revision),
          author: 'Playbook 审查', reason: `run ${runId}`,
          edits: planned.map(({ edit }) => edit),
        }, exec)
        editedRevision = result.revision
        // docx 引擎 changes[].index 是编辑数组下标；planned[k] 的 findingIndex 才是发现下标。
        const changeAt = new Map(result.changes.map(change => [Number(change.index), change]))
        planned.forEach(({ index }, position) => {
          const change = changeAt.get(position)
          const finding = reviewed[index]
          if (finding && change) finding.edit = { changeIds: change.wIds || [], status: 'applied', revision: result.revision }
        })
        if (result.errors?.length) {
          // 受支持对象走原生变更；不支持对象逐项具名原因（P03-W02 边界），不谎称全量写入。
          const findingOfPosition = position => reviewed[planned[position]?.index]
          const reasonText = result.errors.map(item => {
            const finding = findingOfPosition(item.index)
            return `#${item.index}${finding ? `（${finding.ruleName}）` : ''} ${item.reason}`
          }).join('；')
          db.prepare('UPDATE playbook_runs SET findings_json=?, error=? WHERE id=?')
            .run(JSON.stringify(reviewed), `部分修改未写入：${reasonText}`, runId)
        }
      }
      const recorded = finishRun(runId, claimToken, {
        status: 'completed', summary: parsed.summary, findings_json: JSON.stringify(reviewed),
        edited_revision: editedRevision, completed_at: nowIso(),
      })
      if (!recorded) throw new PlaybookRequestError('该审查已不在运行中', 409)
      return publicRun(runRowOf(runId))
    } catch (error) {
      const stopped = exec.signal?.aborted === true || (error instanceof Error && error.name === 'AbortError')
      const hadFindings = JSON.parse(runRowOf(runId)?.findings_json || '[]').length > 0
      finishRun(runId, claimToken, {
        status: stopped && hadFindings ? 'cancelled' : 'failed',
        error: stopped ? INTERRUPTED_RUN_ERROR : runFailureMessage(error),
        completed_at: nowIso(),
      })
      throw error
    } finally { stopHeartbeat() }
  }

  const playbookName = playbookId => getRow(playbookId)?.name || ''

  async function runPlaybookReview(input, exec = {}) {
    const { runRow } = await beginReview(input, exec)
    return executeReview(runRow, exec)
  }

  /** 重启恢复/手动重入：先读前次回合，再决定续跑或终态；租约回收后旧 claim 不能写终态。 */
  async function resumeRun(input, exec = {}) {
    const row = runRowOf(input.runId)
    if (!row) fail('审查运行不存在', 404)
    if (row.status !== 'running') return publicRun(row)
    if (playbookWorkAttended(row) && Number(row.attempts) > 0 && input.force !== true)
      return publicRun(row)
    const claimToken = randomUUID()
    const attempts = Number(row.attempts) + 1
    if (attempts > PLAYBOOK_JOB_ATTEMPTS) {
      finishRun(row.id, row.claim_token, { status: 'failed', error: INTERRUPTED_RUN_ERROR, completed_at: nowIso() })
      return publicRun(runRowOf(row.id))
    }
    const claimed = db.prepare("UPDATE playbook_runs SET claim_token=?, attempts=?, updated_at=? WHERE id=? AND status='running' AND claim_token=?")
      .run(claimToken, attempts, nowIso(), row.id, row.claim_token)
    if (!claimed.changes) return publicRun(runRowOf(row.id))
    return executeReview(runRowOf(row.id), exec)
  }

  async function cancelRun(input) {
    const row = runRowOf(input.runId)
    if (!row) fail('审查运行不存在', 404)
    if (row.status === 'running' && row.thread_id && row.turn_id) await piInterrupt(row.thread_id, row.turn_id, 'user-stop')
    // 取消后不发布新 DOCX；已取得的 findings 已先行落行，保留。
    db.prepare("UPDATE playbook_runs SET status=CASE WHEN status='running' THEN 'cancelled' ELSE status END, error=CASE WHEN status='running' THEN ? ELSE error END, updated_at=? WHERE id=?")
      .run(INTERRUPTED_RUN_ERROR, nowIso(), row.id)
    return publicRun(runRowOf(row.id))
  }

  // ---- 编辑与共享（A0080）----
  function savePlaybook(input) {
    const principal = String(input.principal || 'local')
    const row = getRow(input.id)
    if (!row) fail('规则库不存在', 404)
    assertRole(row, principal, 'editor')
    if (!Number.isSafeInteger(Number(input.expectedRevision))) fail('保存需要读取时的规则库版本 expectedRevision')
    const parsed = editablePlaybookSchema.safeParse(input.content)
    if (!parsed.success) fail('规则库包含越界字段或超出字段上限')
    const content = stableIds(parsed.data)
    const publishedAt = nowIso()
    // 手动保存/visibility 统一 expectedRevision CAS：落后一端保存 409，不覆盖新编辑。
    const updated = db.prepare('UPDATE playbooks SET name=?, description=?, content_json=?, revision=revision+1, updated_at=? WHERE id=? AND revision=?')
      .run(content.name.trim() || 'Untitled playbook', content.description, JSON.stringify(content), publishedAt, row.id, Number(input.expectedRevision))
    if (!updated.changes) fail('规则库已有新版本；当前编辑已保留，请重新读取后再保存', 409)
    if (input.visibility !== undefined && ['private', 'organization'].includes(input.visibility)) {
      const role = roleOf(row, principal)
      if (role !== 'owner') fail('只有该规则库的 owner 可以修改可见性', 403)
      db.prepare('UPDATE playbooks SET visibility=? WHERE id=?').run(input.visibility, row.id)
    }
    return toPublicPlaybook(getRow(row.id), principal)
  }

  function sharePlaybook(input) {
    const principal = String(input.principal || 'local')
    const row = getRow(input.id)
    if (!row) fail('规则库不存在', 404)
    assertRole(row, principal, 'owner')
    const targets = (Array.isArray(input.principals) ? input.principals : [input.principal]).map(value => String(value || '').trim()).filter(Boolean)
    if (!targets.length || targets.length > 50) fail('请提供 1–50 个被授权人')
    if (targets.includes(principal)) fail('不能把规则库共享给自己')
    const role = input.role
    if (!['owner', 'editor', 'viewer', 'deny'].includes(role)) fail('角色限 owner/editor/viewer/deny')
    const timestamp = nowIso()
    for (const target of targets) {
      db.prepare('INSERT INTO playbook_shares (id, playbook_id, principal, role, created_at) VALUES (?,?,?,?,?) ON CONFLICT(playbook_id, principal) DO UPDATE SET role=excluded.role')
        .run(randomUUID(), row.id, target, role, timestamp)
    }
    return toPublicPlaybook(getRow(row.id), principal)
  }

  function revokeShare(input) {
    const principal = String(input.principal || 'local')
    const row = getRow(input.id)
    if (!row) fail('规则库不存在', 404)
    assertRole(row, principal, 'owner')
    const removed = db.prepare('DELETE FROM playbook_shares WHERE playbook_id=? AND principal=?').run(row.id, String(input.target || ''))
    if (!removed.changes) fail('该授权不存在', 404)
    return toPublicPlaybook(getRow(row.id), principal)
  }

  function getPlaybook(input) {
    const principal = String(input.principal || 'local')
    const row = getRow(input.id)
    if (!row) fail('规则库不存在', 404)
    if (!roleOf(row, principal)) fail('规则库不存在', 404)
    return toPublicPlaybook(row, principal)
  }

  function listPlaybooks() {
    const rows = db.prepare('SELECT * FROM playbooks ORDER BY updated_at DESC').all()
    return rows.map(row => toPublicPlaybook(row, 'local'))
  }

  function listImports() {
    const rows = db.prepare('SELECT * FROM playbook_imports ORDER BY started_at DESC LIMIT 20').all()
    const interrupted = interruptedWork(rows)
    return rows.map(row => publicImport(row, interrupted))
  }

  function getImport(input) {
    const row = importRowOf(input.id)
    if (!row) fail('导入不存在', 404)
    return publicImport(row, interruptedWork([row]))
  }

  function getRun(input) {
    const row = runRowOf(input.id)
    if (!row) fail('审查运行不存在', 404)
    return publicRun(row)
  }

  function listRuns(input) {
    const rows = db.prepare('SELECT * FROM playbook_runs WHERE playbook_id=? ORDER BY started_at DESC LIMIT 50').all(String(input.playbookId || ''))
    return rows.map(row => publicRun(row))
  }

  function listVersions(input) {
    const rows = db.prepare('SELECT * FROM playbook_rules_version WHERE playbook_id=? ORDER BY seq DESC LIMIT 100').all(String(input.playbookId || ''))
    return rows.map(row => ({ seq: row.seq, playbookId: row.playbook_id, revision: row.revision,
      content: parseJson(row.content_json), source: row.source, sourceRef: row.source_ref, publishedAt: row.published_at }))
  }

  /** 确认后的规则库（含规则簿 tabular 模板）供 run_playbook 消费的规则快照读取面。 */
  function loadRuleSnapshot(playbookId) {
    const row = getRow(playbookId)
    if (!row) return null
    const parsed = playbookContentSchema.safeParse(parseJson(row.content_json))
    if (!parsed.success) return null
    return { id: row.id, name: row.name, revision: Number(row.revision), content: stableIds(parsed.data),
      columns: parseJson(row.columns_json) || null, kind: String(row.kind || 'guide') }
  }

  /** 规则簿确认保存（A0325：经本服务存为同一 tabular 模板，source=llm）。 */
  function publishRulebook(input) {
    const principal = String(input.principal || 'local')
    const content = playbookContentSchema.parse(input.content)
    const stable = stableIds(content)
    const id = input.playbookId || randomUUID()
    const now = nowIso()
    const existing = getRow(id)
    if (existing) {
      assertRole(existing, principal, 'editor')
      db.prepare('UPDATE playbooks SET name=?, description=?, content_json=?, columns_json=?, kind=?, revision=revision+1, updated_at=? WHERE id=? AND revision=?')
        .run(stable.name, stable.description, JSON.stringify(stable), input.columns_json ? JSON.stringify(input.columns_json) : existing.columns_json,
          'rulebook', now, id, Number(input.expectedRevision ?? existing.revision))
      const updated = db.prepare('SELECT revision FROM playbooks WHERE id=?').get(id)
      db.prepare('INSERT INTO playbook_rules_version (playbook_id, revision, content_json, source, source_ref, published_at) VALUES (?,?,?,?,?,?)')
        .run(id, updated.revision, JSON.stringify(stable), 'llm', String(input.sourceRef || ''), now)
      return toPublicPlaybook(getRow(id), principal)
    }
    db.prepare(`INSERT INTO playbooks (id, name, description, content_json, kind, visibility, revision, columns_json, source, source_document_id, source_revision, created_by, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, stable.name, stable.description, JSON.stringify(stable), 'rulebook', 'private', 1,
        input.columns_json ? JSON.stringify(input.columns_json) : null, 'llm',
        input.sampleDocumentId || null, input.sampleRevision ?? null, principal, now, now)
    db.prepare('INSERT INTO playbook_rules_version (playbook_id, revision, content_json, source, source_ref, published_at) VALUES (?,?,?,?,?,?)')
      .run(id, 1, JSON.stringify(stable), 'llm', String(input.sourceRef || ''), now)
    return toPublicPlaybook(getRow(id), principal)
  }

  return {
    compileImport,
    run: runPlaybookReview,
    runPlaybookReview,
    resumeRun,
    cancelRun,
    save: savePlaybook,
    share: sharePlaybook,
    revokeShare,
    get: getPlaybook,
    list: listPlaybooks,
    imports: listImports,
    getImport,
    getRun,
    runs: listRuns,
    versions: listVersions,
    publishRulebook,
    loadRuleSnapshot,
    resolveRole,
    hasPlaybookRole,
  }
}
