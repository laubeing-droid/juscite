// P13-W150（A0154 主项；K0052/M015 文档链接配套）：协议起草 durable queue（start→poll→cancel）。
import { randomUUID } from 'node:crypto'
import { nowIso, str } from './shared/utils.js'

const TURN_TERMINAL = ['completed', 'failed', 'aborted']
const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export class DraftJobsError extends Error {
  constructor(message, code = 'draft_jobs_error', status = 409) {
    super(message)
    this.name = 'DraftJobsError'
    this.code = code
    this.status = status
    this.docsStatus = status
  }
}

function normalizeSections(input) {
  if (!Array.isArray(input) || input.length === 0) throw new DraftJobsError('sections 必须是非空数组（逐节起草至少一节）', 'invalid_sections', 400)
  if (input.length > 24) throw new DraftJobsError('sections 一次最多 24 节', 'invalid_sections', 400)
  return input.map((row, index) => {
    const title = str(row?.title) || `第${index + 1}节`
    const prompt = typeof row?.prompt === 'string' ? row.prompt.trim() : ''
    if (!prompt) throw new DraftJobsError(`第${index + 1}节缺少 prompt`, 'invalid_sections', 400)
    if (prompt.length > 8000) throw new DraftJobsError(`第${index + 1}节 prompt 超过 8000 字`, 'invalid_sections', 400)
    return { index, title: title.slice(0, 120), prompt }
  })
}

export function extractSectionMeta(text) {
  const raw = String(text ?? ''), match = /```juscite-meta\s*([\s\S]*?)```\s*$/.exec(raw)
  if (!match) return { body: raw.trimEnd(), authorities: [], issues: [], quality: null }
  try {
    const parsed = JSON.parse(match[1])
    return {
      body: raw.slice(0, match.index).trimEnd(),
      authorities: Array.isArray(parsed.authorities) ? parsed.authorities : [],
      issues: Array.isArray(parsed.issues) ? parsed.issues : [],
      quality: parsed.quality && typeof parsed.quality === 'object' ? parsed.quality : null,
    }
  } catch { return { body: raw.trimEnd(), authorities: [], issues: [], quality: null, metaInvalid: true } }
}

const turnTextOf = (turn) => (Array.isArray(turn?.items) ? turn.items : [])
  .filter((i) => i?.kind === 'assistant_text' && typeof i.text === 'string').map((i) => i.text).join('')

const toJob = (row) => ({
  draftId: row.id, documentId: row.document_id, caseId: row.case_id, threadId: row.thread_id,
  turnId: row.turn_id, sourceRevision: row.source_revision, title: row.title, phase: row.phase,
  status: row.status, error: row.error, sections: JSON.parse(row.sections_json || '[]'),
  input: JSON.parse(row.input_json || '{}'), createdAt: row.created_at, updatedAt: row.updated_at,
})

function progressOf(job) {
  const doneCount = job.sections.filter((s) => s.status === 'done').length
  const active = job.sections.find((s) => s.status === 'running') ?? job.sections.find((s) => s.status !== 'done' && s.status !== 'cancelled')
  return {
    stepIndex: job.status === 'done' ? job.sections.length : Math.min(doneCount + (active ? 1 : 0), job.sections.length),
    label: job.phase || job.status, status: job.status, totalSteps: job.sections.length,
    sections: job.sections.map((s) => ({ title: s.title, status: s.status })),
    ...(job.status === 'cancelled' ? { errorCode: 'CANCELLED' } : {}),
    ...(job.error ? { error: job.error } : {}),
  }
}

function shapeOf(docs, row) {
  const job = toJob(row)
  let revision
  try { revision = docs.getDocument(job.documentId)?.revision } catch { revision = undefined }
  return { ok: true, ...job, progress: progressOf(job), documentRevision: revision }
}

function sectionPrompt(job, section) {
  return [
    `协议起草任务 ${job.draftId}：第${section.index + 1}节「${section.title}」。`, section.prompt,
    '正文写完后另起一行附一块 ```juscite-meta JSON（字段 authorities=引用的法条/案号数组、issues=待律师确认事项数组、quality={pass,note}）；没有就给空数组，不编造引文。',
  ].join('\n')
}

function landSection(docs, job, section, extracted) {
  const current = docs.getDocument(job.documentId)
  if (current.deleted_at) throw new DraftJobsError('目标文书已进回收站，逐节成品停止落库', 'document_deleted', 409)
  if (/\.docx$/i.test(current.attachment_path)) throw new DraftJobsError('目标文书是 DOCX 原件，逐节成品不能覆盖原件正文', 'document_original_docx', 409)
  const provenance = `<!-- P13-W150 逐节来源：${job.draftId} 第${section.index + 1}节「${section.title}」 · thread ${job.threadId} · turn ${section.turnId} · 基准 r${job.sourceRevision} · authorities=${extracted.authorities.length} · issues=${extracted.issues.length} · quality=${extracted.quality ? (extracted.quality.pass === false ? 'fail' : 'pass') : 'n/a'} -->`
  const block = `## 第${section.index + 1}节 · ${section.title}\n\n${extracted.body}\n\n${provenance}`
  const content = current.content ? `${current.content}\n\n${block}` : block
  return docs.updateDocument(job.documentId, { expected_revision: current.revision, content, note: `draft-jobs ${job.draftId} 第${section.index + 1}节` }).revision
}

async function waitTurnTerminal(c, job, turnId) {
  const deadline = Date.now() + c.sectionTimeoutMs
  while (Date.now() < deadline) {
    if (c.disposed) return null
    const turns = await c.readTurns({ documentId: job.documentId, threadId: job.threadId }).catch(() => null)
    const turn = Array.isArray(turns) ? turns.find((r) => r?.id === turnId) : null
    if (turn && TURN_TERMINAL.includes(turn.status)) return turn
    await tick(c.pollMs)
  }
  return null
}

async function runSection(c, job, section) {
  const failSection = (errMsg) => { section.status = 'failed'; section.error = errMsg; job.status = 'failed'; job.error = errMsg; c.persist(job); return false }
  section.status = 'running'; section.error = ''; section.turnId = ''
  job.status = 'running'; job.turnId = ''; job.phase = `第${section.index + 1}节 · ${section.title}`
  c.persist(job)
  let turnId
  try {
    turnId = await c.startTurn({ documentId: job.documentId, threadId: job.threadId, prompt: sectionPrompt(job, section), sectionIndex: section.index, sectionTitle: section.title })
  } catch (error) { return c.disposed ? false : failSection(`start_turn_failed: ${error?.message ?? error}`) }
  if (c.disposed) return false
  section.turnId = turnId; job.turnId = turnId; c.persist(job)
  const terminal = await waitTurnTerminal(c, job, turnId)
  if (c.disposed) return false
  if (!terminal) return failSection(`section_turn_timeout（${c.sectionTimeoutMs}ms 内回合未到终态）`)
  if (terminal.status === 'aborted') {
    section.status = 'cancelled'; section.error = 'turn_aborted'
    job.status = 'cancelled'; job.error = ''; job.phase = `已取消于第${section.index + 1}节`; c.persist(job)
    return false
  }
  if (terminal.status === 'failed') {
    const reason = terminal.error?.message ?? terminal.error ?? 'turn_failed'
    return failSection(`turn_failed: ${typeof reason === 'string' ? reason : JSON.stringify(reason)}`)
  }
  const extracted = extractSectionMeta(turnTextOf(terminal))
  Object.assign(section, { resultChars: extracted.body.length, authorities: extracted.authorities, issues: extracted.issues, quality: extracted.quality })
  if (extracted.metaInvalid) section.error = 'juscite-meta 块解析失败（正文保留，元数据记空）'
  try { section.documentRevision = landSection(c.docs, job, section, extracted) }
  catch (error) { return failSection(`document_write_failed: ${error?.code ?? ''} ${error?.message ?? error}`.trim()) }
  section.status = 'done'; section.completedAt = nowIso(); job.phase = `已完成第${section.index + 1}节`; c.persist(job)
  return true
}

function launchJob(c, draftId) {
  if (c.disposed || c.walking.has(draftId)) return
  c.walking.add(draftId)
  ;(async () => {
    const row = c.jobRowOf(draftId)
    if (!row) return
    const job = toJob(row)
    if (job.status === 'done') return
    job.status = 'running'; job.error = ''; c.persist(job)
    for (const section of job.sections) {
      if (c.disposed) return
      if (section.status === 'done') continue
      if (!(await runSection(c, job, section))) return
    }
    if (!c.disposed) { job.status = 'done'; job.phase = `已完成 ${job.sections.length} 节`; job.error = ''; c.persist(job) }
  })().catch((error) => {
    try {
      const row = c.jobRowOf(draftId)
      if (row && row.status === 'running') c.db.prepare("UPDATE doc_draft_jobs SET status='failed', error=?, updated_at=? WHERE id=?").run(`walk_crashed: ${String(error?.message ?? error)}`.slice(0, 500), nowIso(), draftId)
    } catch {}
    console.error('drafting-jobs walk crashed', { draftId, message: String(error?.message ?? error) })
  }).finally(() => c.walking.delete(draftId))
}

async function startJob(c, input = {}) {
  const documentId = str(input.documentId ?? input.document_id)
  if (!documentId) throw new DraftJobsError('缺少目标文书 id（documentId）', 'missing_document', 400)
  const resumeId = str(input.draftId)
  if (resumeId) { const existing = c.jobRowOf(resumeId); if (existing) return { ...shapeOf(c.docs, existing), existing: true } }
  const document = c.docs.getDocument(documentId)
  if (document.deleted_at) throw new DraftJobsError('目标文书在回收站，不能发起起草任务', 'document_deleted', 409)
  const caseId = str(input.caseId)
  if (caseId && document.case_id && caseId !== document.case_id) throw new DraftJobsError('案卷与文书归属不匹配，拒绝跨案起草', 'case_mismatch', 403)
  if (/\.docx$/i.test(document.attachment_path)) throw new DraftJobsError('目标文书是 DOCX 原件：逐节起草目标须为文本文书（原件走 docx_edit）', 'document_original_docx', 409)
  const sections = normalizeSections(input.sections)
  let threadId
  try { threadId = await c.ensureThread(document) } catch (error) { throw new DraftJobsError(`文书会话线程创建失败：${error?.message ?? error}`, 'thread_failed', 502) }
  const draftId = `job_${randomUUID()}`, ts = nowIso()
  const job = {
    draftId, documentId: document.id, caseId: caseId || document.case_id || '', threadId, turnId: '',
    sourceRevision: document.revision, title: (str(input.title) || document.title).slice(0, 200), phase: '', status: 'queued', error: '',
    sections: sections.map((s) => ({ ...s, status: 'queued' })), input: { request: str(input.request).slice(0, 2000) }, createdAt: ts, updatedAt: ts,
  }
  c.db.prepare(`INSERT INTO doc_draft_jobs (id, document_id, case_id, thread_id, turn_id, input_json, sections_json, phase, status, error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(job.draftId, job.documentId, job.caseId, job.threadId, job.turnId, JSON.stringify(job.input), JSON.stringify(job.sections), job.phase, job.status, job.error, job.createdAt, job.updatedAt)
  try { c.docs.bindDocAiSession?.({ documentId: document.id, caseId: job.caseId, threadId }) } catch {}
  launchJob(c, draftId)
  return shapeOf(c.docs, c.jobRowOf(draftId))
}

async function cancelJob(c, draftId, input = {}) {
  const row = c.jobRowOf(draftId)
  if (!row) throw new DraftJobsError(`起草任务不存在: ${draftId}`, 'job_not_found', 404)
  const job = toJob(row)
  if (job.status === 'cancelled' || job.status === 'done') return { ok: true, cancelled: true, already: true, ...shapeOf(c.docs, c.jobRowOf(draftId)) }
  if (job.status !== 'running' || !c.walking.has(draftId)) {
    c.db.prepare("UPDATE doc_draft_jobs SET status='cancelled', phase='', error='', updated_at=? WHERE id=?").run(nowIso(), draftId)
    return { ok: true, cancelled: true, ...shapeOf(c.docs, c.jobRowOf(draftId)) }
  }
  const section = job.sections.find((r) => r.status === 'running')
  if (!section?.turnId) return { ok: true, cancelled: false, reason: 'cancel_unconfirmed', job: shapeOf(c.docs, c.jobRowOf(draftId)) }
  try { await c.interruptTurn({ documentId: job.documentId, threadId: job.threadId, turnId: section.turnId, reason: 'user-cancel' }) }
  catch (error) { return { ok: true, cancelled: false, reason: 'cancel_unconfirmed', error: String(error?.message ?? error), job: shapeOf(c.docs, c.jobRowOf(draftId)) } }
  const deadline = Date.now() + Number(input.settleMs ?? c.cancelSettleMs)
  while (Date.now() < deadline) {
    if (c.disposed) return { ok: true, cancelled: false, reason: 'cancel_unconfirmed', job: shapeOf(c.docs, c.jobRowOf(draftId)) }
    const current = c.jobRowOf(draftId)
    if (current && current.status === 'cancelled') return { ok: true, cancelled: true, ...shapeOf(c.docs, current) }
    if (current && current.status !== 'running') return { ok: true, cancelled: false, reason: 'already_advanced', job: shapeOf(c.docs, current) }
    await tick(c.pollMs)
  }
  return { ok: true, cancelled: false, reason: 'cancel_unconfirmed', job: shapeOf(c.docs, c.jobRowOf(draftId)) }
}

function retrySection(c, draftId, sectionIndex) {
  const row = c.jobRowOf(draftId)
  if (!row) throw new DraftJobsError(`起草任务不存在: ${draftId}`, 'job_not_found', 404)
  const job = toJob(row)
  if (job.status === 'running') throw new DraftJobsError('任务仍在后台运行，不能重试', 'job_running', 409)
  if (job.status === 'done') throw new DraftJobsError('任务已全部完成，无节可重试', 'job_done', 409)
  const index = Number(sectionIndex)
  if (!Number.isSafeInteger(index) || index < 0 || index >= job.sections.length) throw new DraftJobsError(`节序号无效: ${sectionIndex}`, 'invalid_section_index', 400)
  const section = job.sections[index]
  if (section.status === 'done') throw new DraftJobsError(`第${index + 1}节已成品，无需重试`, 'section_done', 409)
  if (c.walking.has(draftId)) throw new DraftJobsError('任务正在续走中，请稍候', 'job_walking', 409)
  section.status = 'queued'; section.error = ''; section.turnId = ''
  job.status = 'queued'; job.error = ''; job.phase = ''
  c.persist(job)
  launchJob(c, draftId)
  return shapeOf(c.docs, c.jobRowOf(draftId))
}

export function createDraftingJobsService({
  db, docs, ensureThread, startTurn, readTurns, interruptTurn,
  pollMs = 400, sectionTimeoutMs = 180_000, cancelSettleMs = 8_000,
} = {}) {
  if (typeof startTurn !== 'function' || typeof interruptTurn !== 'function' || typeof readTurns !== 'function') {
    throw new DraftJobsError('drafting-jobs 需要注入真实 Pi 回合面（startTurn/readTurns/interruptTurn）', 'draft_jobs_unwired', 500)
  }
  const c = {
    db, docs, ensureThread, startTurn, readTurns, interruptTurn, pollMs, sectionTimeoutMs, cancelSettleMs,
    walking: new Set(), disposed: false,
    jobRowOf: (id) => db.prepare('SELECT * FROM doc_draft_jobs WHERE id = ?').get(String(id ?? '')),
    persist: (job) => db.prepare('UPDATE doc_draft_jobs SET thread_id=?, turn_id=?, sections_json=?, phase=?, status=?, error=?, updated_at=? WHERE id=? AND document_id=?')
      .run(job.threadId, job.turnId, JSON.stringify(job.sections), job.phase, job.status, job.error, nowIso(), job.draftId, job.documentId),
  }
  return {
    dispose: () => { c.disposed = true; c.walking.clear() },
    isWalking: (draftId) => c.walking.has(String(draftId ?? '')),
    startJob: (input) => startJob(c, input),
    pollJob: (draftId) => {
      const row = c.jobRowOf(draftId)
      if (!row) throw new DraftJobsError(`起草任务不存在: ${draftId}`, 'job_not_found', 404)
      return shapeOf(docs, row)
    },
    listJobs: (input = {}) => {
      const docId = str(input.documentId), caseId = str(input.caseId)
      const rows = db.prepare('SELECT * FROM doc_draft_jobs ORDER BY created_at DESC, rowid DESC LIMIT 100').all()
        .filter((r) => (!docId || r.document_id === docId) && (!caseId || r.case_id === caseId))
      return { ok: true, items: rows.map((r) => shapeOf(docs, r)), count: rows.length }
    },
    cancelJob: (draftId, input) => cancelJob(c, draftId, input),
    retrySection: async (draftId, sectionIndex) => retrySection(c, draftId, sectionIndex),
    resumeInterrupted: () => {
      const rows = db.prepare("SELECT id FROM doc_draft_jobs WHERE status = 'running'").all()
      for (const r of rows) db.prepare("UPDATE doc_draft_jobs SET status='interrupted', phase='上次运行被中断（可逐节续作）', updated_at=? WHERE id=? AND status='running'").run(nowIso(), r.id)
      return { ok: true, interrupted: rows.length }
    },
  }
}
