/**
 * P01-W14（A0696）：AI 预览摘要——用户手动准备摘要的面（辅助读面，
 * 不作为事实/法律判断）。
 *
 * 路由沿 docs 现 apiRoute 惯例（动词路由 + query/body 传 id；G2 闭集无
 * DELETE 面，「取消」动词化为 /documents/preview-summary/cancel）：
 *   POST /documents/preview-summary          生成（幂等：生成中回 running）
 *   GET  /documents/preview-summary?id=      状态/结果
 *   POST /documents/preview-summary/cancel   取消（Pi 回合 signal 中止）
 *
 * 缓存 = docs 同库表 doc_preview_summaries(document_id, revision, model_id,
 * status, text, created_at, PRIMARY KEY(document_id, revision))——本包在施工单
 * 六列闭集上加 reason 一列（empty/error/cancelled 的具名原因落行，最小增列）。
 * 换文档版本不复用旧摘要（缓存键含 revision）；无模型（pi 未注入/complete 抛
 * model_unavailable/bridge 未接线）返回 {status:'NOT_RUN',reason}，不落假摘要、
 * 原件不变。摘要素材读当前文书正文/附件（docx 走现 documentSkillExecute 提取链），
 * 不复制文书正文、不建第二文档库。
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { documentSkillExecute } from './tools.js'
import { buildPreviewSummary } from './upstream/doc-context/previewSummary.mjs'
import { docsError, nowIso, str } from './shared/utils.js'

const fail = (code, message, status = 400) => Object.assign(docsError(message, status), { name: code })

/** 摘要响应固定注记（不作为事实/法律判断）。 */
const SUMMARY_NOTE = 'AI 生成·非事实认定：摘要由模型生成，不作为事实认定或法律判断依据。'

/**
 * 提取端口（A0696 适配「解析接现 docs 提取」）：文本主账 content 优先；
 * docx 附件走现 documentSkillExecute word-to-markdown 派生链（本次临时件
 * finally 清理，原件零触碰）；其他附件 utf8 有界读。回 { text, format }。
 */
export async function extractDocumentText({ document, docs, signal }) {
  signal.throwIfAborted()
  const content = String(document.content ?? '')
  if (content.trim() !== '') return { text: content, format: 'text' }
  const attachment = str(document.attachment_path)
  if (attachment !== '' && existsSync(attachment)) {
    if (/\.docx$/i.test(attachment)) {
      const workDir = mkdtempSync(join(tmpdir(), '.juscite-preview-'))
      const mdPath = join(workDir, 'preview-source.md')
      try {
        const outcome = await documentSkillExecute(
          { kind: 'docx', operation: 'word-to-markdown', args: ['--input', attachment, '--output', mdPath] },
          { workspace: docs.exportRoot(), signal })
        const output = outcome?.output ?? {}
        if (output.status === 'ok' && outcome.isError !== true && existsSync(mdPath)) {
          return { text: readFileSync(mdPath, 'utf8'), format: 'docx' }
        }
        return { text: null, format: 'docx', error: str(output.error) || str(output.reason) || 'Word→Markdown 派生未完成' }
      } finally {
        rmSync(workDir, { recursive: true, force: true })
      }
    }
    if (/\.pdf$/i.test(attachment)) return { text: null, format: 'pdf' }
    if (/\.xlsx?$/i.test(attachment)) return { text: null, format: 'spreadsheet' }
    if (/\.(txt|md|csv)$/i.test(attachment)) return { text: readFileSync(attachment, 'utf8').slice(0, 120_000), format: 'text' }
  }
  return { text: null, format: 'text' }
}

/** signal race：complete 端口不响应 signal 时也保证生成任务可中止落 cancelled。 */
function raceWithAbort(promise, signal) {
  return new Promise((resolveResult, rejectResult) => {
    const onAbort = () => rejectResult(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }))
    if (signal.aborted) return onAbort()
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolveResult(value) },
      (error) => { signal.removeEventListener('abort', onAbort); rejectResult(error) },
    )
  })
}

const projectSummaryRow = (row) => ({
  ok: true, status: row.status, document_id: row.document_id, revision: Number(row.revision), model_id: row.model_id ?? '',
  ...(row.status === 'ready' ? { summary: (row.text ?? '').split('\n').filter(Boolean), text: row.text ?? '' } : {}),
  ...(row.reason !== '' ? { reason: row.reason } : {}),
  note: SUMMARY_NOTE,
})

function upsertSummary(db, documentId, revision, modelId, status, text, reason) {
  db.prepare(`
    INSERT INTO doc_preview_summaries (document_id, revision, model_id, status, text, reason, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(document_id, revision) DO UPDATE SET
      model_id = excluded.model_id, status = excluded.status, text = excluded.text, reason = excluded.reason
  `).run(str(documentId), Number(revision), str(modelId), status, text ?? '', reason ?? '', nowIso())
}

async function generateSummary({ db, docs, pi }, document, revision, model, signal) {
  try {
    const response = await raceWithAbort(buildPreviewSummary({
      id: document.id, sourceType: 'document', filename: document.title, bytes: null, userId: 'local', signal,
      extractText: async () => extractDocumentText({ document, docs, signal }),
      complete: pi && model
        ? (payload) => pi.complete({
            messages: [{ role: 'system', content: payload.systemPrompt }, { role: 'user', content: payload.user }],
            model, maxTokens: payload.maxTokens, signal,
          }).then((value) => String(value?.text ?? ''))
        : undefined,
    }), signal)
    if (response.status === 'ready') upsertSummary(db, document.id, revision, model, 'ready', response.summary.join('\n'), '')
    else if (response.status === 'empty' || response.status === 'error') upsertSummary(db, document.id, revision, model, response.status, '', str(response.detail))
    else if (response.status === 'NOT_RUN') upsertSummary(db, document.id, revision, model, 'NOT_RUN', '', str(response.reason))
    return response
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError' || error?.code === 'aborted') {
      upsertSummary(db, document.id, revision, model, 'cancelled', '', '用户取消了本次摘要生成')
      return { ok: true, status: 'cancelled', document_id: document.id, revision, reason: '用户取消了本次摘要生成', note: SUMMARY_NOTE }
    }
    const message = error instanceof Error ? error.message : String(error)
    upsertSummary(db, document.id, revision, model, 'error', '', message)
    return { ok: true, status: 'error', document_id: document.id, revision, reason: message, note: SUMMARY_NOTE }
  }
}

/** 预览摘要服务（路由与探针共用同一实例；探针可注入 fake pi）。 */
export function createPreviewService({ db, docs, pi }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_preview_summaries (
      document_id TEXT NOT NULL, revision INTEGER NOT NULL, model_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, PRIMARY KEY (document_id, revision)
    );
  `)
  const running = new Map()
  const cachedRow = (documentId, revision) =>
    db.prepare('SELECT * FROM doc_preview_summaries WHERE document_id = ? AND revision = ?').get(str(documentId), Number(revision))
  const runGen = (document, revision, model, signal) => generateSummary({ db, docs, pi }, document, revision, model, signal)
  return {
    start(input) {
      let document
      try { document = docs.getDocument(str(input?.id)) } catch { throw fail('preview_forbidden', '当前用户对该文书无读取授权', 403) }
      const model = str(input?.model), revision = Number(document.revision), cached = cachedRow(document.id, revision)
      if (cached?.status === 'ready' && cached.model_id === model) return { ...projectSummaryRow(cached), cached: true }
      const active = running.get(document.id)
      if (active && active.revision !== revision) {
        active.controller.abort()
        return { ok: true, status: 'cancelling', document_id: document.id, revision: active.revision, note: SUMMARY_NOTE }
      }
      if (active) return { ok: true, status: 'running', document_id: document.id, revision: active.revision, model_id: active.model, note: SUMMARY_NOTE }
      const controller = new AbortController()
      running.set(document.id, { controller, revision, model })
      void runGen(document, revision, model, controller.signal).finally(() => running.delete(document.id))
      return { ok: true, status: 'running', document_id: document.id, revision, model_id: model, note: SUMMARY_NOTE }
    },
    statusOf(input) {
      const documentId = str(input?.id)
      if (!documentId) throw fail('preview_validation', '缺少文书 id')
      const revision = Number(docs.getDocument(documentId).revision), active = running.get(documentId)
      if (active?.revision === revision) return { ok: true, status: 'running', document_id: documentId, revision: active.revision, model_id: active.model, note: SUMMARY_NOTE }
      const row = cachedRow(documentId, revision)
      return row ? projectSummaryRow(row) : { ok: true, status: 'none', document_id: documentId, note: SUMMARY_NOTE }
    },
    cancel(input) {
      const documentId = str(input?.id)
      if (!documentId) throw fail('preview_validation', '缺少文书 id')
      const revision = Number(docs.getDocument(documentId).revision), active = running.get(documentId)
      if (!active) {
        const row = cachedRow(documentId, revision)
        return row ? projectSummaryRow(row) : { ok: true, status: 'none', document_id: documentId }
      }
      active.controller.abort()
      return { ok: true, status: 'cancelling', document_id: documentId, revision: active.revision }
    },
    runForProbe: (document, revision, model, signal) => runGen(document, revision, model, signal),
  }
}

/** 挂载预览摘要路由面（pi 由 index.js 传入 ctx.modelText；缺模型 fail-closed NOT_RUN）。 */
export function mountPreview(ctx, { db, apiRoute, json, docs, pi }) {
  const service = createPreviewService({ db, docs, pi })
  // G2 柜台 duplicate 判 path 不分方法（shelf 先例同款）：POST 生成 + GET 状态
  // 双面合一条注册按 request.method 分派。
  apiRoute('/documents/preview-summary', ['GET', 'HEAD', 'POST'], async (request) => {
    try {
      if (request.method === 'POST') return json(service.start((await request.json()) ?? {}))
      const id = new URL(request.url).searchParams.get('id') ?? ''
      return json(service.statusOf({ id }))
    } catch (error) {
      if (error?.docsStatus) {
        // 具名分态放 reason（annotations 同款：400 经 runtime 投影后 code 统一）。
        return json({ ok: false, code: error.name, reason: error.name, error: error.message },
          Number(error.docsStatus))
      }
      throw error
    }
  })
  apiRoute('/documents/preview-summary/cancel', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(service.cancel({ id: str(body.id) }))
  })
  return service
}
