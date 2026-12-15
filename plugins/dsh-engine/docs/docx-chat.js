// P03-W06（A1000/A0963）：文书内 AI 侧栏会话宿主服务——每份文书绑定宿主生成的
// runtime 专属线程（ctx.modelText.document 独占入口，不新增 runtime HTTP 面；通用
// HTTP/Store 入口默认隔离），问答/可见推理摘要持久于 runtime 线程；修订理由与人工
// 决议持久于 docx_changes；原文以当轮快照注入（标注为待分析材料，不进侧栏历史、无
// 工具/搜索/记忆）；2MiB 仅限本回执专用车道（不改普通请求限制）；清空对话只清线程
// 消息/回合，不动文档版本与 sections 投影。
import { randomUUID } from 'node:crypto'

export const MAX_RECEIPT_BYTES = 2 * 1024 * 1024
export const MAX_SNAPSHOT_CHARS = 400_000
const RECEIPT_TTL_MS = 10 * 60 * 1000

const fail = (message, code, status = 400) => {
  const error = Object.assign(new Error(message), { code, docsStatus: status, status })
  throw error
}

export function createDocxChatService({ db, docs, docx, modelText }) {
  // 回执薄绑定：callId ↔ 文书/回合/基线 revision（尚未决 call 才可写；过期/未知/
  // 异主体统一 404；同一 callId 重放返回原结果，不重复写修订）。
  db.exec(`CREATE TABLE IF NOT EXISTS docx_receipt_calls (
    call_id TEXT PRIMARY KEY, document_id TEXT NOT NULL, turn_id TEXT NOT NULL,
    expected_revision INTEGER NOT NULL, edits_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'pending', result_json TEXT NOT NULL DEFAULT '',
    bound_revision INTEGER, created_at TEXT NOT NULL, expires_at TEXT NOT NULL)`)
  const documentOf = id => {
    const value = id ? docs.getDocument(String(id)) : undefined
    if (!value || value.deleted_at) fail('文书不存在或已删除', 'document_not_found', 404)
    return value
  }
  const hostDocument = () => {
    const face = modelText?.document
    if (!face || typeof face.createThread !== 'function' || typeof face.turn !== 'function') {
      fail('文书会话宿主入口不可用（ctx.modelText.document 未接线）', 'document_host_unavailable', 503)
    }
    return face
  }
  const fromHostError = error => ({
    ok: false,
    code: error?.code || 'document_host_error',
    error: String(error?.message ?? error),
    status: Number(error?.docsStatus ?? error?.status) || 502,
  })
  const bindingRow = document => docx.threadOf({ documentId: document.id }).thread
  const threadIdOfBinding = binding => binding ? (binding.thread_id ?? binding.threadId) : undefined
  const revisionOfBinding = binding => binding ? (binding.base_revision ?? binding.baseRevision) : undefined
  const ensureThread = async (document) => {
    const existing = bindingRow(document)
    if (existing) return existing
    const face = hostDocument()
    const created = await face.createThread({ documentId: document.id, title: `${document.title || '文书'} · AI 会话` })
    if (!created || typeof created.threadId !== 'string' || !created.threadId) {
      fail('宿主未返回文书专属线程 ID', 'document_thread_create_failed', 502)
    }
    docx.bindThread({ documentId: document.id, threadId: created.threadId, baseRevision: document.revision })
    return bindingRow(document) ?? { thread_id: created.threadId, base_revision: document.revision }
  }
  const recentChanges = documentId => {
    try {
      return docx.changes({ documentId, after: 0 }).items.slice(-100).map(row => ({
        id: row.id, revision: row.revision, base_revision: row.base_revision,
        before: row.before, after: row.after, author: row.author, status: row.status,
        changeIds: row.changeIds, reason: row.reason, callId: row.callId, turnId: row.turnId,
        paragraphIndex: row.paragraphIndex, created_at: row.created_at,
      }))
    } catch { return [] }
  }
  const service = {
    /** 取得/创建当前文书的持久绑定线程并返回线程问答/推理摘要（重启后可水合）。 */
    async thread(input = {}) {
      const document = documentOf(input.documentId ?? input.document_id)
      try {
        const binding = await ensureThread(document)
        const state = await hostDocument().read({ documentId: document.id, threadId: threadIdOfBinding(binding) })
        return {
          ok: true, documentId: document.id, document_id: document.id, revision: document.revision,
          baseRevision: revisionOfBinding(binding), boundRevision: revisionOfBinding(binding),
          threadId: threadIdOfBinding(binding), status: state.status, turns: state.turns,
          changes: recentChanges(document.id),
        }
      } catch (error) { return fromHostError(error) }
    },

    async state(input = {}) {
      const document = documentOf(input.documentId ?? input.document_id)
      const binding = bindingRow(document)
      if (!binding) {
        return { ok: true, documentId: document.id, document_id: document.id, revision: document.revision,
          bound: false, status: 'idle', turns: [], changes: recentChanges(document.id) }
      }
      try {
        const state = await hostDocument().read({ documentId: document.id, threadId: threadIdOfBinding(binding) })
        return {
          ok: true, documentId: document.id, document_id: document.id, revision: document.revision,
          bound: true, threadId: threadIdOfBinding(binding), boundRevision: revisionOfBinding(binding),
          baseRevision: revisionOfBinding(binding), status: state.status, turns: state.turns,
          changes: recentChanges(document.id),
        }
      } catch (error) { return fromHostError(error) }
    },

    /** 对当前文书提问：当前版本快照作为待分析材料仅本轮注入（无工具/搜索/记忆）；
     * 版本过期要求刷新；A 文书只写 A 的绑定线程，不修改任何文书字节。 */
    async ask(input = {}, options = {}) {
      const document = documentOf(input.documentId ?? input.document_id)
      const question = String(input.question ?? input.prompt ?? '').trim()
      if (!question) return { ok: false, code: 'question_required', error: '请输入问题', status: 400 }
      if (question.length > 20_000) return { ok: false, code: 'question_too_long', error: '问题不能超过 20000 字', status: 400 }
      if (input.revision !== undefined && input.revision !== null && Number(input.revision) !== document.revision) {
        return { ok: false, code: 'revision_conflict', error: '文书已有新版本，请刷新后再提问（不拿旧快照继续）',
          status: 409, currentRevision: document.revision, expectedRevision: Number(input.revision) }
      }
      let binding
      try { binding = await ensureThread(document) } catch (error) { return fromHostError(error) }
      let snapshotText = ''
      if (document.attachment_path) {
        try {
          const read = await docx.read({ document_id: document.id, revision: document.revision }, { signal: options.signal })
          snapshotText = String(read.text ?? '')
        } catch (error) {
          return { ok: false, code: error?.code || 'source_read_failed', error: `读取文书快照失败：${String(error?.message ?? error)}`, status: Number(error?.docsStatus) || 422 }
        }
      } else snapshotText = String(document.content ?? '')
      const contentComplete = snapshotText.length <= MAX_SNAPSHOT_CHARS
      if (!contentComplete) snapshotText = snapshotText.slice(0, MAX_SNAPSHOT_CHARS)
      try {
        const started = await hostDocument().turn({
          documentId: document.id, threadId: threadIdOfBinding(binding), prompt: question, displayText: question,
          documentContext: { documentId: document.id, revision: document.revision, title: document.title || '', text: snapshotText, contentComplete },
        })
        docx.bindThread({ documentId: document.id, threadId: threadIdOfBinding(binding), baseRevision: document.revision })
        return { ok: true, documentId: document.id, document_id: document.id, revision: document.revision,
          threadId: threadIdOfBinding(binding), turnId: started.turnId, contentComplete }
      } catch (error) { return fromHostError(error) }
    },

    async cancel(input = {}) {
      const document = documentOf(input.documentId ?? input.document_id)
      const binding = bindingRow(document)
      if (!binding) return { ok: false, code: 'document_thread_not_found', error: '该文书尚未打开 AI 会话', status: 404 }
      const turnId = typeof input.turnId === 'string' ? input.turnId.trim() : ''
      if (!turnId) return { ok: false, code: 'turn_required', error: '需要取消的回合 ID', status: 400 }
      try {
        await hostDocument().interrupt({ documentId: document.id, threadId: threadIdOfBinding(binding), turnId, reason: 'user-stop' })
        return { ok: true, documentId: document.id, revision: document.revision, threadId: threadIdOfBinding(binding), turnId, cancelled: true }
      } catch (error) { return fromHostError(error) }
    },

    async clear(input = {}) {
      const document = documentOf(input.documentId ?? input.document_id)
      const binding = bindingRow(document)
      if (!binding) return { ok: true, documentId: document.id, revision: document.revision, cleared: 0, note: '尚无绑定对话；文书内容/版本与分段未改动' }
      try {
        const result = await hostDocument().clear({ documentId: document.id, threadId: threadIdOfBinding(binding) })
        return { ok: true, documentId: document.id, revision: document.revision, threadId: threadIdOfBinding(binding),
          cleared: result.cleared ?? 0, sectionsUntouched: true, note: '仅清空该文书对话消息/回合；文书正文、版本与分段投影未改动' }
      } catch (error) { return fromHostError(error) }
    },

    /** 打开一个未决回执 call（绑定文书/回合/基线 revision；过期/未知/异主体回执统一 404）。 */
    async openCall(input = {}) {
      const document = documentOf(input.documentId ?? input.document_id)
      const turnId = typeof input.turnId === 'string' ? input.turnId.trim() : ''
      if (!turnId) return { ok: false, code: 'turn_required', error: '需要绑定回合 ID', status: 400 }
      const binding = bindingRow(document)
      if (!binding) return { ok: false, code: 'document_thread_not_found', error: '该文书尚未打开 AI 会话', status: 404 }
      let state
      try { state = await hostDocument().read({ documentId: document.id, threadId: threadIdOfBinding(binding) }) }
      catch (error) { return fromHostError(error) }
      if (!state.turns.some(turn => turn.id === turnId)) {
        return { ok: false, code: 'turn_not_bound', error: '该回合不属于当前文书的会话', status: 404 }
      }
      const expectedRevision = input.expectedRevision === undefined || input.expectedRevision === null
        ? document.revision : Number(input.expectedRevision)
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
        return { ok: false, code: 'invalid_revision', error: 'expectedRevision 无效', status: 400 }
      }
      const edits = Array.isArray(input.edits) ? input.edits : []
      if (edits.length > 20) return { ok: false, code: 'too_many_edits', error: '一次回执最多 20 条修订', status: 400 }
      const callId = `call_${randomUUID()}`
      const createdAt = new Date()
      const expiresAt = new Date(createdAt.getTime() + RECEIPT_TTL_MS)
      db.prepare(`INSERT INTO docx_receipt_calls
        (call_id, document_id, turn_id, expected_revision, edits_json, status, created_at, expires_at)
        VALUES (?,?,?,?,?,'pending',?,?)`).run(callId, document.id, turnId, expectedRevision, JSON.stringify(edits), createdAt.toISOString(), expiresAt.toISOString())
      return { ok: true, callId, documentId: document.id, turnId, expectedRevision, expiresAt: expiresAt.toISOString() }
    },

    /** 2MiB 专用回执车道写入端：校验未决 call 与文书/回合绑定，应用修订一次；
     * 重放同 call 不重复写；过期/未知/异主体统一 404；revision 过期由 docx_edit 409 拒绝。 */
    async receipt(input = {}, options = {}) {
      const notFound = () => ({ ok: false, code: 'receipt_not_found', error: '回执未知、已过期或与文书/回合/主体不匹配', status: 404 })
      if (!input || typeof input !== 'object' || Array.isArray(input)) return notFound()
      const documentId = typeof input.documentId === 'string' ? input.documentId.trim() : ''
      const turnId = typeof input.turnId === 'string' ? input.turnId.trim() : ''
      const callId = typeof input.callId === 'string' ? input.callId.trim() : ''
      if (!documentId || !turnId || !callId) return notFound()
      const row = db.prepare('SELECT * FROM docx_receipt_calls WHERE call_id=?').get(callId)
      if (!row || row.document_id !== documentId || row.turn_id !== turnId) return notFound()
      let document
      try { document = docs.getDocument(documentId) } catch { document = undefined }
      if (!document || document.deleted_at) return notFound()
      if (row.status === 'completed') {
        return { ok: true, callId, documentId, turnId, duplicate: true, ...JSON.parse(row.result_json || '{}') }
      }
      if (row.status !== 'pending' || Date.parse(row.expires_at) <= Date.now()) {
        db.prepare("UPDATE docx_receipt_calls SET status='expired' WHERE call_id=? AND status='pending'").run(callId)
        return notFound()
      }
      const status = input.status === undefined ? 'ok' : String(input.status)
      if (status !== 'ok') {
        const result = { status, applied: false, revision: document.revision }
        db.prepare("UPDATE docx_receipt_calls SET status='completed', result_json=?, bound_revision=? WHERE call_id=? AND status='pending'")
          .run(JSON.stringify(result), document.revision, callId)
        return { ok: true, callId, documentId, turnId, duplicate: false, ...result }
      }
      const edits = Array.isArray(input.edits) ? input.edits : JSON.parse(row.edits_json || '[]')
      let outcome
      if (edits.length > 0) {
        if (!document.attachment_path) {
          return { ok: false, code: 'no_docx_attachment', error: '该文书没有 DOCX 原件，回执不可写修订', status: 422 }
        }
        try {
          const saved = await docx.edit({
            document_id: documentId, expected_revision: row.expected_revision,
            author: typeof input.author === 'string' && input.author.trim() ? input.author : 'Juscite Agent',
            edits,
          }, { callId, turnId, signal: options.signal })
          const applied = saved.status === 'applied' || saved.status === 'partial'
          outcome = { status: saved.status, applied, revision: saved.revision, expectedRevision: row.expected_revision,
            changeIds: saved.changeIds ?? [], changes: saved.changes ?? [], errors: saved.errors ?? [] }
        } catch (error) {
          const statusCode = Number(error?.docsStatus ?? error?.status) || 400
          return { ok: false, code: error?.code || (statusCode === 409 ? 'revision_conflict' : 'receipt_apply_failed'),
            error: String(error?.message ?? error), status: statusCode }
        }
      } else {
        outcome = { status: 'recorded', applied: false, revision: document.revision, expectedRevision: row.expected_revision }
      }
      const stored = JSON.stringify(outcome)
      const changed = db.prepare("UPDATE docx_receipt_calls SET status='completed', result_json=?, bound_revision=? WHERE call_id=? AND status='pending'")
        .run(stored, outcome.revision ?? document.revision, callId).changes
      if (!changed) {
        const latest = db.prepare('SELECT result_json FROM docx_receipt_calls WHERE call_id=?').get(callId)
        return { ok: true, callId, documentId, turnId, duplicate: true, ...JSON.parse(latest?.result_json || '{}') }
      }
      return { ok: true, callId, documentId, turnId, duplicate: false, ...outcome }
    },
  }
  return service
}

const statusOf = result => result.ok ? 200 : (Number(result.status) || 400)

export function mountDocxChat({ apiRoute, json, service }) {
  apiRoute('/docx/chat/thread', ['GET', 'POST'], async request => {
    const body = request.method === 'POST' ? ((await request.json()) ?? {}) : Object.fromEntries(new URL(request.url).searchParams)
    const result = await service.thread(body)
    return json(result, statusOf(result))
  })
  apiRoute('/docx/chat/state', ['GET', 'HEAD'], async request => {
    const query = Object.fromEntries(new URL(request.url).searchParams)
    const result = await service.state(query)
    return json(result, statusOf(result))
  })
  apiRoute('/docx/chat/ask', ['POST'], async request => {
    const result = await service.ask((await request.json()) ?? {}, { signal: request.signal })
    return json(result, statusOf(result))
  })
  apiRoute('/docx/chat/cancel', ['POST'], async request => {
    const result = await service.cancel((await request.json()) ?? {})
    return json(result, statusOf(result))
  })
  apiRoute('/docx/chat/clear', ['POST'], async request => {
    const result = await service.clear((await request.json()) ?? {})
    return json(result, statusOf(result))
  })
  apiRoute('/docx/chat/call/open', ['POST'], async request => {
    const result = await service.openCall((await request.json()) ?? {})
    return json(result, statusOf(result))
  })
  apiRoute('/docx/chat/receipt', ['POST'], async request => {
    // 2MiB 只限本回执专用车道（不提高/放宽通用请求限额）；超限具名拒绝且不写入。
    const raw = await request.text()
    if (Buffer.byteLength(raw, 'utf8') > MAX_RECEIPT_BYTES) {
      return json({ ok: false, code: 'receipt_too_large',
        error: '回执超过 2 MiB 专用回执车道上限（未写入，未改变普通请求限制）' }, 413)
    }
    let body
    try { body = raw ? JSON.parse(raw) : {} } catch { return json({ ok: false, code: 'invalid_json', error: '回执不是有效 JSON' }, 400) }
    const result = await service.receipt(body, { signal: request.signal })
    return json(result, statusOf(result))
  })
  return service
}
