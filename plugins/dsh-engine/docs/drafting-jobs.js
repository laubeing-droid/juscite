// P13-W150（A0154 主项；K0052/M015 文档链接配套）：协议起草 durable queue（start→poll→cancel）。
// 来源：ms-word-addin src/api/drafting.ts `GenerationProgress`（281–321）与
// `generateDraftQueued` 轮询/取消协议形状（436–452，Apache-2.0；登记见
// PROVENANCE.md「docs 包 P13-W150」节）。运行核不用其 Word addin 通道/Celery：
// 逐节推进挂注入的现 Pi 线程回合（ensureThread/startTurn/readTurns/interruptTurn），
// 任务行与逐节成品落 docs 同库 doc_draft_jobs（DDL 在 index.js openDocsDatabase），
// 绝不从纯文本重建 DOCX（成品=docs 文书正文 markdown，含表格/中文/逐节来源注释）。
// 与 P02-W04 drafting-runs.js 分开：drafting-runs=模板管线断电恢复；drafting-jobs=本文件协议任务队列。
// K0052/M015：startJob 即经 docs.bindDocAiSession 记 文档→thread 链接，重开文档
// 由 /doc-ai-session/get 命中同一会话（表与 get/bind 服务在 index.js/drafting-runs.js）。
import { randomUUID } from 'node:crypto'

const JOB_STATUSES = ['queued', 'running', 'done', 'cancelled', 'failed', 'interrupted']
const TURN_TERMINAL = ['completed', 'failed', 'aborted']

export class DraftJobsError extends Error {
  constructor(message, code = 'draft_jobs_error', status = 409) {
    super(message)
    this.name = 'DraftJobsError'
    this.code = code
    this.status = status
    this.docsStatus = status
  }
}

const str = (value) => (typeof value === 'string' ? value.trim() : '')
const nowIso = () => new Date().toISOString()
const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 归一化节定义：1–24 节，每节 {title, prompt}。 */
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

/** 从回合输出取节成品正文与可复核元数据：尾部 ```juscite-meta JSON 块
 * （authorities/issues/quality）；无块=空记录（不编造、不丢正文）。 */
export function extractSectionMeta(text) {
  const raw = String(text ?? '')
  const match = /```juscite-meta\s*([\s\S]*?)```\s*$/.exec(raw)
  if (!match) return { body: raw.trimEnd(), authorities: [], issues: [], quality: null }
  try {
    const parsed = JSON.parse(match[1])
    return {
      body: raw.slice(0, match.index).trimEnd(),
      authorities: Array.isArray(parsed.authorities) ? parsed.authorities : [],
      issues: Array.isArray(parsed.issues) ? parsed.issues : [],
      quality: parsed.quality && typeof parsed.quality === 'object' ? parsed.quality : null,
    }
  } catch {
    return { body: raw.trimEnd(), authorities: [], issues: [], quality: null, metaInvalid: true }
  }
}

/** 回合文本成品：completed 回合的 assistant_text items 逐字拼接（不重建、不改写）。 */
function turnTextOf(turn) {
  return (Array.isArray(turn?.items) ? turn.items : [])
    .filter((item) => item?.kind === 'assistant_text' && typeof item.text === 'string')
    .map((item) => item.text)
    .join('')
}

/**
 * 协议起草任务队列服务（docs 同库 doc_draft_jobs 表；DDL 在 openDocsDatabase）。
 * @param {{ db: import('node:sqlite').DatabaseSync, docs: object,
 *   ensureThread: (document) => Promise<string>,
 *   startTurn: ({documentId, threadId, prompt, sectionIndex, sectionTitle}) => Promise<string>,
 *   readTurns: ({documentId, threadId}) => Promise<Array<{id,status,items?}>>,
 *   interruptTurn: ({documentId, threadId, turnId, reason}) => Promise<unknown>,
 *   pollMs?: number, sectionTimeoutMs?: number, cancelSettleMs?: number }} deps
 */
export function createDraftingJobsService({
  db, docs, ensureThread, startTurn, readTurns, interruptTurn,
  pollMs = 400, sectionTimeoutMs = 180_000, cancelSettleMs = 8_000,
} = {}) {
  if (typeof startTurn !== 'function' || typeof interruptTurn !== 'function' || typeof readTurns !== 'function') {
    throw new DraftJobsError('drafting-jobs 需要注入真实 Pi 回合面（startTurn/readTurns/interruptTurn）', 'draft_jobs_unwired', 500)
  }
  const walking = new Set()
  let disposed = false
  const dispose = () => { disposed = true; walking.clear() }

  const jobRowOf = (id) => db.prepare('SELECT * FROM doc_draft_jobs WHERE id = ?').get(String(id ?? ''))
  const toJob = (row) => ({
    draftId: row.id, documentId: row.document_id, caseId: row.case_id, threadId: row.thread_id,
    turnId: row.turn_id, sourceRevision: row.source_revision, title: row.title, phase: row.phase,
    status: row.status, error: row.error, sections: JSON.parse(row.sections_json || '[]'),
    input: JSON.parse(row.input_json || '{}'), createdAt: row.created_at, updatedAt: row.updated_at,
  })
  const persist = (job) => db.prepare(
    `UPDATE doc_draft_jobs SET thread_id=?, turn_id=?, sections_json=?, phase=?, status=?, error=?, updated_at=?
     WHERE id=? AND document_id=?`).run(
    job.threadId, job.turnId, JSON.stringify(job.sections), job.phase, job.status, job.error,
    nowIso(), job.draftId, job.documentId)

  /** ms-word-addin GenerationProgress 同形进度投影（真实阶段/逐节状态/取消码）。 */
  function progressOf(job) {
    const doneCount = job.sections.filter((section) => section.status === 'done').length
    const active = job.sections.find((section) => section.status === 'running')
      ?? job.sections.find((section) => section.status !== 'done' && section.status !== 'cancelled')
    return {
      stepIndex: job.status === 'done' ? job.sections.length : Math.min(doneCount + (active ? 1 : 0), job.sections.length),
      label: job.phase || job.status,
      status: job.status,
      totalSteps: job.sections.length,
      sections: job.sections.map((section) => ({ title: section.title, status: section.status })),
      ...(job.status === 'cancelled' ? { errorCode: 'CANCELLED' } : {}),
      ...(job.error ? { error: job.error } : {}),
    }
  }
  const shapeOf = (row) => {
    const job = toJob(row)
    let revision
    try { revision = docs.getDocument(job.documentId)?.revision } catch { revision = undefined }
    return { ok: true, ...job, progress: progressOf(job), documentRevision: revision }
  }

  function sectionPrompt(job, section) {
    return [
      `协议起草任务 ${job.draftId}：第${section.index + 1}节「${section.title}」。`,
      section.prompt,
      '正文写完后另起一行附一块 ```juscite-meta JSON（字段 authorities=引用的法条/案号数组、issues=待律师确认事项数组、quality={pass,note}）；没有就给空数组，不编造引文。',
    ].join('\n')
  }

  /** 逐节落 docs 同库：当前正文后追加本节成品与逐节来源注释（CAS expected_revision）。 */
  async function landSection(job, section, extracted) {
    const current = docs.getDocument(job.documentId)
    if (current.deleted_at) throw new DraftJobsError('目标文书已进回收站，逐节成品停止落库', 'document_deleted', 409)
    if (/\.docx$/i.test(current.attachment_path)) throw new DraftJobsError('目标文书是 DOCX 原件，逐节成品不能覆盖原件正文', 'document_original_docx', 409)
    const provenance = `<!-- P13-W150 逐节来源：${job.draftId} 第${section.index + 1}节「${section.title}」 · thread ${job.threadId} · turn ${section.turnId} · 基准 r${job.sourceRevision} · authorities=${extracted.authorities.length} · issues=${extracted.issues.length} · quality=${extracted.quality ? (extracted.quality.pass === false ? 'fail' : 'pass') : 'n/a'} -->`
    const block = `## 第${section.index + 1}节 · ${section.title}\n\n${extracted.body}\n\n${provenance}`
    const content = current.content ? `${current.content}\n\n${block}` : block
    const updated = docs.updateDocument(job.documentId, {
      expected_revision: current.revision, content, note: `draft-jobs ${job.draftId} 第${section.index + 1}节`,
    })
    return updated.revision
  }

  /** 单节推进：启动真实回合→等真实终态→成品落库。返回 walk 是否继续。 */
  async function runSection(job, section) {
    section.status = 'running'; section.error = ''; section.turnId = ''
    job.status = 'running'; job.turnId = ''
    job.phase = `第${section.index + 1}节 · ${section.title}`
    persist(job)
    let turnId
    try {
      turnId = await startTurn({
        documentId: job.documentId, threadId: job.threadId, prompt: sectionPrompt(job, section),
        sectionIndex: section.index, sectionTitle: section.title,
      })
    } catch (error) {
      if (disposed) return false
      section.status = 'failed'; section.error = `start_turn_failed: ${error?.message ?? error}`
      job.status = 'failed'; job.error = section.error
      persist(job)
      return false
    }
    if (disposed) return false
    section.turnId = turnId; job.turnId = turnId; persist(job)
    // 等真实终态（超时=failed，与 cancelled 显式区分；已成品节保留）。
    const deadline = Date.now() + sectionTimeoutMs
    let terminal = null
    while (Date.now() < deadline) {
      if (disposed) return false
      const turns = await readTurns({ documentId: job.documentId, threadId: job.threadId }).catch(() => null)
      const turn = Array.isArray(turns) ? turns.find((row) => row?.id === turnId) : null
      if (turn && TURN_TERMINAL.includes(turn.status)) { terminal = turn; break }
      await tick(pollMs)
    }
    if (disposed) return false
    if (!terminal) {
      section.status = 'failed'; section.error = `section_turn_timeout（${sectionTimeoutMs}ms 内回合未到终态）`
      job.status = 'failed'; job.error = section.error
      persist(job)
      return false
    }
    if (terminal.status === 'aborted') {
      section.status = 'cancelled'; section.error = 'turn_aborted'
      job.status = 'cancelled'; job.error = ''; job.phase = `已取消于第${section.index + 1}节`
      persist(job)
      return false
    }
    if (terminal.status === 'failed') {
      const reason = terminal.error?.message ?? terminal.error ?? 'turn_failed'
      section.status = 'failed'; section.error = `turn_failed: ${typeof reason === 'string' ? reason : JSON.stringify(reason)}`
      job.status = 'failed'; job.error = section.error
      persist(job)
      return false
    }
    const extracted = extractSectionMeta(turnTextOf(terminal))
    section.resultChars = extracted.body.length
    section.authorities = extracted.authorities
    section.issues = extracted.issues
    section.quality = extracted.quality
    if (extracted.metaInvalid) section.error = 'juscite-meta 块解析失败（正文保留，元数据记空）'
    try {
      section.documentRevision = await landSection(job, section, extracted)
    } catch (error) {
      section.status = 'failed'
      section.error = `document_write_failed: ${error?.code ?? ''} ${error?.message ?? error}`.trim()
      job.status = 'failed'; job.error = section.error
      persist(job)
      return false
    }
    section.status = 'done'; section.completedAt = nowIso()
    job.phase = `已完成第${section.index + 1}节`
    persist(job)
    return true
  }

  async function walk(draftId) {
    const row = jobRowOf(draftId)
    if (!row) return
    const job = toJob(row)
    if (job.status === 'done') return
    job.status = 'running'; job.error = ''
    persist(job)
    for (const section of job.sections) {
      if (disposed) return
      if (section.status === 'done') continue
      const keepGoing = await runSection(job, section)
      if (!keepGoing) return
    }
    if (disposed) return
    job.status = 'done'; job.phase = `已完成 ${job.sections.length} 节`; job.error = ''
    persist(job)
  }

  function launch(draftId) {
    if (disposed || walking.has(draftId)) return
    walking.add(draftId)
    // 后台链必须自捕获（集成反馈 P13-W45 同类教训：异步作业链未捕获 rejection
    // 会直接崩掉宿主 node 进程）：walk 内任何未预期异常在此收口——任务行仍在
    // running 且库可写时落 failed 具名终态（walk_crashed），库已不可写（宿主
    // dispose 收尾）时只记日志退出；绝不让 rejection 冒出进程。
    walk(draftId).catch((error) => {
      try {
        const row = jobRowOf(draftId)
        if (row && row.status === 'running') {
          db.prepare("UPDATE doc_draft_jobs SET status='failed', error=?, updated_at=? WHERE id=?")
            .run(`walk_crashed: ${String(error?.message ?? error)}`.slice(0, 500), nowIso(), draftId)
        }
      } catch { /* 库已不可写：宿主在收尾，不再抛 */ }
      console.error('drafting-jobs walk crashed', { draftId, message: String(error?.message ?? error) })
    }).finally(() => walking.delete(draftId))
  }

  return {
    dispose,
    /** 后台是否在走（真实判据，不冒充）。 */
    isWalking: (draftId) => walking.has(String(draftId ?? '')),

    /**
     * 启动逐节起草任务：同库写任务行→绑定 AI 会话链接→后台逐节推进；立即返回。
     * 带 draftId 且已存在时只回现有任务（断开轮询/重开页面不重复启动 Pi 任务）。
     */
    async startJob(input = {}) {
      const documentId = str(input.documentId ?? input.document_id)
      if (!documentId) throw new DraftJobsError('缺少目标文书 id（documentId）', 'missing_document', 400)
      const resumeId = str(input.draftId)
      if (resumeId) {
        const existing = jobRowOf(resumeId)
        if (existing) return { ...shapeOf(existing), existing: true }
      }
      const document = docs.getDocument(documentId)
      if (document.deleted_at) throw new DraftJobsError('目标文书在回收站，不能发起起草任务', 'document_deleted', 409)
      const caseId = str(input.caseId)
      if (caseId && document.case_id && caseId !== document.case_id) {
        throw new DraftJobsError('案卷与文书归属不匹配，拒绝跨案起草', 'case_mismatch', 403)
      }
      if (/\.docx$/i.test(document.attachment_path)) {
        throw new DraftJobsError('目标文书是 DOCX 原件：逐节起草目标须为文本文书（原件走 docx_edit）', 'document_original_docx', 409)
      }
      const sections = normalizeSections(input.sections)
      let threadId
      try { threadId = await ensureThread(document) } catch (error) {
        throw new DraftJobsError(`文书会话线程创建失败：${error?.message ?? error}`, 'thread_failed', 502)
      }
      const draftId = `job_${randomUUID()}`
      const job = {
        draftId, documentId: document.id, caseId: caseId || document.case_id || '', threadId, turnId: '',
        sourceRevision: document.revision, title: (str(input.title) || document.title).slice(0, 200),
        phase: '', status: 'queued', error: '',
        sections: sections.map((section) => ({ ...section, status: 'queued' })),
        input: { request: str(input.request).slice(0, 2000) },
        createdAt: nowIso(), updatedAt: nowIso(),
      }
      db.prepare(`INSERT INTO doc_draft_jobs
        (id, document_id, case_id, thread_id, turn_id, input_json, sections_json, phase, status, error, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        job.draftId, job.documentId, job.caseId, job.threadId, job.turnId,
        JSON.stringify(job.input), JSON.stringify(job.sections), job.phase, job.status, job.error,
        job.createdAt, job.updatedAt)
      // K0052/M015：任务线程即文档 AI 会话链接（bind 失败不阻断队列本身）。
      try { docs.bindDocAiSession?.({ documentId: document.id, caseId: job.caseId, threadId }) } catch { /* 链接可选 */ }
      launch(draftId)
      return shapeOf(jobRowOf(draftId))
    },

    /** 轮询：任务行+逐节状态+GenerationProgress 同形进度（只读，不断后台）。 */
    pollJob(draftId) {
      const row = jobRowOf(draftId)
      if (!row) throw new DraftJobsError(`起草任务不存在: ${draftId}`, 'job_not_found', 404)
      return shapeOf(row)
    },

    /** 列任务：按 documentId / caseId 过滤，新任务在前。 */
    listJobs(input = {}) {
      const documentId = str(input.documentId)
      const caseId = str(input.caseId)
      const rows = db.prepare('SELECT * FROM doc_draft_jobs ORDER BY created_at DESC, rowid DESC LIMIT 100').all()
        .filter((row) => (!documentId || row.document_id === documentId) && (!caseId || row.case_id === caseId))
      return { ok: true, items: rows.map(shapeOf), count: rows.length }
    },

    /**
     * 取消：running 任务调真实 interruptTurn 并等真实终态；等不到=cancel_unconfirmed
     * （不以停止本地轮询冒充后台停止）。非 running（无后台进程）直接标 cancelled。
     */
    async cancelJob(draftId, input = {}) {
      const row = jobRowOf(draftId)
      if (!row) throw new DraftJobsError(`起草任务不存在: ${draftId}`, 'job_not_found', 404)
      const job = toJob(row)
      if (job.status === 'cancelled' || job.status === 'done') return { ok: true, cancelled: true, already: true, ...shapeOf(jobRowOf(draftId)) }
      if (job.status !== 'running' || !walking.has(draftId)) {
        db.prepare("UPDATE doc_draft_jobs SET status='cancelled', phase='', error='', updated_at=? WHERE id=?").run(nowIso(), draftId)
        return { ok: true, cancelled: true, ...shapeOf(jobRowOf(draftId)) }
      }
      const section = job.sections.find((row) => row.status === 'running')
      if (!section?.turnId) return { ok: true, cancelled: false, reason: 'cancel_unconfirmed', job: shapeOf(jobRowOf(draftId)) }
      try {
        await interruptTurn({ documentId: job.documentId, threadId: job.threadId, turnId: section.turnId, reason: 'user-cancel' })
      } catch (error) {
        return { ok: true, cancelled: false, reason: 'cancel_unconfirmed', error: String(error?.message ?? error), job: shapeOf(jobRowOf(draftId)) }
      }
      const deadline = Date.now() + Number(input.settleMs ?? cancelSettleMs)
      while (Date.now() < deadline) {
        if (disposed) return { ok: true, cancelled: false, reason: 'cancel_unconfirmed', job: shapeOf(jobRowOf(draftId)) }
        const current = jobRowOf(draftId)
        if (current && current.status === 'cancelled') return { ok: true, cancelled: true, ...shapeOf(current) }
        if (current && !['running'].includes(current.status)) return { ok: true, cancelled: false, reason: 'already_advanced', job: shapeOf(current) }
        await tick(pollMs)
      }
      return { ok: true, cancelled: false, reason: 'cancel_unconfirmed', job: shapeOf(jobRowOf(draftId)) }
    },

    /**
     * 逐节重试/显式续作：只重跑该节（及后续未跑节自然续走）；已成品节保留不动。
     * interrupted 任务取首个未完成节序号调用即显式续作，不自动重跑整件。
     */
    async retrySection(draftId, sectionIndex) {
      const row = jobRowOf(draftId)
      if (!row) throw new DraftJobsError(`起草任务不存在: ${draftId}`, 'job_not_found', 404)
      const job = toJob(row)
      if (job.status === 'running') throw new DraftJobsError('任务仍在后台运行，不能重试', 'job_running', 409)
      if (job.status === 'done') throw new DraftJobsError('任务已全部完成，无节可重试', 'job_done', 409)
      const index = Number(sectionIndex)
      if (!Number.isSafeInteger(index) || index < 0 || index >= job.sections.length) {
        throw new DraftJobsError(`节序号无效: ${sectionIndex}`, 'invalid_section_index', 400)
      }
      const section = job.sections[index]
      if (section.status === 'done') throw new DraftJobsError(`第${index + 1}节已成品，无需重试`, 'section_done', 409)
      if (walking.has(draftId)) throw new DraftJobsError('任务正在续走中，请稍候', 'job_walking', 409)
      section.status = 'queued'; section.error = ''; section.turnId = ''
      job.status = 'queued'; job.error = ''; job.phase = ''
      persist(job)
      launch(draftId)
      return shapeOf(jobRowOf(draftId))
    },

    /** 插件启动时调用：遗留 running 标 interrupted（不自动重跑整件，已成品节保留；
     * queued 待用户继续；cancelled/failed 状态区分保留）。 */
    resumeInterrupted() {
      const rows = db.prepare("SELECT id FROM doc_draft_jobs WHERE status = 'running'").all()
      for (const row of rows) {
        db.prepare("UPDATE doc_draft_jobs SET status='interrupted', phase='上次运行被中断（可逐节续作）', updated_at=? WHERE id=? AND status='running'")
          .run(nowIso(), row.id)
      }
      return { ok: true, interrupted: rows.length }
    },
  }
}
