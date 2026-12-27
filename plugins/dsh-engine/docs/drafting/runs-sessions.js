import { randomUUID } from 'node:crypto'
import { nowIso, str } from '../shared/utils.js'
import { DraftingRunsError } from './runs-materials.js'

function documentOf(docs, documentId, caseId) {
  let document
  try { document = docs.getDocument(str(documentId)) } catch { document = undefined }
  if (!document || document.deleted_at) throw new DraftingRunsError('文书不存在或已删除', 'document_not_found', 404)
  if (caseId && document.case_id && document.case_id !== caseId) throw new DraftingRunsError('案卷与文书归属不匹配，拒绝串案恢复', 'case_mismatch', 403)
  return document
}

async function fetchThread(request, threadId, signal) {
  if (typeof request !== 'function') return undefined
  try {
    const val = await request(`/v1/threads/${encodeURIComponent(threadId)}`, undefined, undefined, signal)
    return val && (val.id === threadId || val.thread?.id === threadId || Array.isArray(val.turns)) ? val : undefined
  } catch { return undefined }
}

const sessionRowOf = (db, documentId) => db.prepare('SELECT document_id AS documentId, case_id AS caseId, thread_id AS threadId, last_turn_id AS lastTurnId, base_revision AS baseRevision, updated_at AS updatedAt FROM doc_ai_sessions WHERE document_id = ?').get(str(documentId))

async function bindSession(db, docs, request, input = {}, options = {}) {
  const document = documentOf(docs, input.documentId, str(input.caseId))
  if (input.caseId !== undefined && str(input.caseId) !== '' && document.case_id !== '' && document.case_id !== str(input.caseId)) {
    throw new DraftingRunsError('案卷与文书归属不匹配', 'case_mismatch', 403)
  }
  const threadId = str(input.threadId)
  if (!threadId || threadId.length > 160) throw new DraftingRunsError('threadId is required', 'invalid_thread_id', 400)
  const baseRevision = input.baseRevision === undefined || input.baseRevision === null ? document.revision : Number(input.baseRevision)
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) throw new DraftingRunsError('baseRevision must be a positive integer', 'invalid_revision', 400)
  if (typeof request === 'function' && !(await fetchThread(request, threadId, options.signal))) {
    throw new DraftingRunsError('Pi thread not found for binding', 'thread_not_found', 404)
  }
  const caseId = str(input.caseId) || document.case_id || ''
  db.prepare(`INSERT INTO doc_ai_sessions (document_id, case_id, thread_id, last_turn_id, base_revision, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(document_id) DO UPDATE SET case_id=excluded.case_id, thread_id=excluded.thread_id,
      last_turn_id=excluded.last_turn_id, base_revision=excluded.base_revision, updated_at=excluded.updated_at`)
    .run(document.id, caseId, threadId, str(input.lastTurnId ?? input.last_turn_id), baseRevision, nowIso())
  return { ok: true, link: sessionRowOf(db, document.id), document: { id: document.id, revision: document.revision, case_id: document.case_id, title: document.title } }
}

async function getSession(db, docs, request, input = {}, options = {}) {
  const document = documentOf(docs, input.documentId, str(input.caseId))
  const link = sessionRowOf(db, document.id)
  const docSummary = { id: document.id, revision: document.revision, case_id: document.case_id, title: document.title }
  if (!link) return { ok: true, linked: false, document: docSummary }
  if (link.caseId && document.case_id && link.caseId !== document.case_id) throw new DraftingRunsError('案卷与文书归属不匹配，拒绝串案恢复', 'case_mismatch', 403)
  const revisionChanged = Number(link.baseRevision) !== Number(document.revision)
  const thread = await fetchThread(request, link.threadId, options.signal)
  const turns = Array.isArray(thread?.turns) ? thread.turns.map((t) => ({ id: t.id, status: t.status, items: Array.isArray(t.items) ? t.items : [], ...(t.error ? { error: t.error } : {}) })) : []
  return {
    ok: true, linked: true, link, resumable: !revisionChanged,
    ...(revisionChanged ? { code: 'document_revision_changed', reason: '文档基准 revision 已变更：不自动恢复覆盖当前原件；请重读当前版本后由用户合并。', currentRevision: document.revision, baseRevision: link.baseRevision } : {}),
    document: docSummary,
    thread: thread ? {
      id: thread.id ?? link.threadId, status: thread.status ?? null, turns,
      latestAssistantText: thread.latestAssistantText ?? '', pendingTurnIds: thread.pendingTurnIds ?? [],
      queued: turns.some((t) => t.status === 'queued') || thread.status === 'queued',
      ...(thread.runningTurnId ? { runningTurnId: thread.runningTurnId } : {}),
    } : null,
  }
}

async function continueSessionTurn(db, docs, request, input = {}, options = {}) {
  const document = documentOf(docs, input.documentId, str(input.caseId))
  const link = sessionRowOf(db, document.id)
  if (!link) throw new DraftingRunsError('该文书尚未绑定 AI 会话', 'ai_session_not_linked', 404)
  if (link.caseId && document.case_id && link.caseId !== document.case_id) throw new DraftingRunsError('案卷与文书归属不匹配，拒绝串案恢复', 'case_mismatch', 403)
  if (Number(link.baseRevision) !== Number(document.revision)) throw new DraftingRunsError('文档基准 revision 已变更：不自动旧稿覆盖，请重读当前版本后由用户合并。', 'document_revision_changed', 409)
  if (typeof request !== 'function') throw new DraftingRunsError('Pi runtime is not connected', 'runtime_unavailable', 503)
  const note = str(input.note ?? input.text)
  if (note.length > 20_000) throw new DraftingRunsError('note must be at most 20,000 characters', 'invalid_note', 400)
  const prompt = [
    `Continue the interrupted drafting task from turn ${link.lastTurnId || 'previous'} on this same thread.`,
    `The document is at revision ${document.revision}. Already-successful tool writes are not re-executed; reuse their recorded results.`,
    note ? `Lawyer note:\n${note}` : '',
  ].filter(Boolean).join('\n')
  const turn = await request(`/v1/threads/${encodeURIComponent(link.threadId)}/turns`, { prompt, displayText: 'Continue drafting', mode: 'agent', clientRequestId: randomUUID(), queue: true }, undefined, options.signal)
  const turnId = turn?.turnId ?? turn?.id
  if (typeof turnId !== 'string' || !turnId) throw new DraftingRunsError('Pi did not return a real turnId', 'turn_not_created', 502)
  db.prepare('UPDATE doc_ai_sessions SET last_turn_id = ?, base_revision = ?, updated_at = ? WHERE document_id = ?').run(turnId, document.revision, nowIso(), document.id)
  return { ok: true, threadId: link.threadId, turnId, referencedTurnId: link.lastTurnId || null, baseRevision: document.revision, replayedWrites: false }
}

export function createDocumentAiSessionsService({ db, docs, request } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS doc_ai_sessions (document_id TEXT PRIMARY KEY, case_id TEXT NOT NULL DEFAULT '', thread_id TEXT NOT NULL, last_turn_id TEXT NOT NULL DEFAULT '', base_revision INTEGER NOT NULL, updated_at TEXT NOT NULL)`)
  return {
    bind: (input, opts) => bindSession(db, docs, request, input, opts),
    get: (input, opts) => getSession(db, docs, request, input, opts),
    continueTurn: (input, opts) => continueSessionTurn(db, docs, request, input, opts),
  }
}

export function mountDocumentAiSessions(ctx, { apiRoute, json, service }) {
  apiRoute('/drafting/ai-sessions/bind', ['POST'], async (req) => json(await service.bind((await req.json()) ?? {}, { signal: req.signal })))
  apiRoute('/drafting/ai-sessions/get', ['GET', 'HEAD'], async (req) => {
    const q = Object.fromEntries(new URL(req.url).searchParams)
    return json(await service.get({ documentId: q.documentId ?? q.id, caseId: q.caseId }, { signal: req.signal }))
  })
  apiRoute('/drafting/ai-sessions/continue', ['POST'], async (req) => json(await service.continueTurn((await req.json()) ?? {}, { signal: req.signal })))
  return service
}
