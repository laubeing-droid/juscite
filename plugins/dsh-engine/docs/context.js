/**
 * P01-W14（A0695）：文档上下文文件挂载——DocContext DocumentContextService 的
 * repo/权限端口实装与路由面。
 *
 * 端口按施工单：node:sqlite docs 同库加表 doc_context_files(document_id,
 * context_document_id, revision, created_at, PRIMARY KEY(document_id,
 * context_document_id))；canRead 用现 docs 授权（源/目标双边——单机语料授权
 * = 文书在库且未进回收站，annotations.js「撤权 403」同款语义）；拒自引用
 * 具名 self_reference_rejected；移除单关系不删源文书。
 * DocContext 错误语义逐个保留：目标 404 "Document not found"；上下文文书不可读
 * 404 "Context document not found"；关系不存在 404 "Context file not found"。
 */
import { DocumentContextService } from './upstream/doc-context/documents.context.service.mjs'

const fail = (code, message, status = 400) => {
  const error = new Error(message)
  error.name = code
  error.docsStatus = status
  return error
}

const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)
const nowIso = () => new Date().toISOString()

/**
 * 挂载上下文文件面（路由沿 docs 现 apiRoute 惯例：动词路由 + query/body 传 id）。
 * @param {unknown} _ctx - DshPluginContext hub（本面无额外柜台）。
 * @param {{ db: import('node:sqlite').DatabaseSync, apiRoute: Function, json: Function,
 *   docs: ReturnType<import('./index.js').createDocsService> }} ports
 */
export function mountContext(_ctx, { db, apiRoute, json, docs }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_context_files (
      document_id TEXT NOT NULL,
      context_document_id TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      PRIMARY KEY (document_id, context_document_id)
    );
    CREATE INDEX IF NOT EXISTS idx_doc_context_files_context ON doc_context_files(context_document_id);
  `)

  /** 权限类错误：name='DocumentPermissionError'（DocContext 类 canRead 判别名捕获为
   * false）；HTTP 具名 code 由 respond 层映射为 context_forbidden。 */
  const permissionError = (message) => {
    const error = new Error(message)
    error.name = 'DocumentPermissionError'
    error.docsStatus = 403
    return error
  }

  const documentRow = (id) => db.prepare('SELECT id, title, kind, revision, deleted_at FROM documents WHERE id = ?').get(str(id))
  const presentable = (row) => row === undefined ? undefined : {
    id: row.id, filename: row.title, fileType: row.kind ?? '',
    revision: Number(row.revision ?? 1), deleted: (row.deleted_at ?? '') !== '',
  }

  // DocContext DocumentsRepository 端口实装（方法名与原件逐一对应）。
  const repository = {
    async findDocumentById(id) {
      return presentable(documentRow(id))
    },
    async assertDocumentActionAllowed(documentId, _actor, action) {
      // 单机授权：文书在库且未进回收站才可读/可编辑（edit 动作同一门槛）。
      const row = documentRow(documentId)
      if (!row || (row.deleted_at ?? '') !== '') {
        throw permissionError('当前用户对该文书无读取授权')
      }
      void action
    },
    async listContextFiles(documentId) {
      return db.prepare(`
        SELECT c.context_document_id AS id, c.context_document_id AS contextDocumentId,
               c.revision, c.created_at AS createdAt, d.title, d.kind, d.deleted_at
          FROM doc_context_files c LEFT JOIN documents d ON d.id = c.context_document_id
         WHERE c.document_id = ?
         ORDER BY c.created_at ASC, c.context_document_id ASC
      `).all(str(documentId)).map((row) => ({
        id: row.id,
        contextDocumentId: row.contextDocumentId,
        filename: row.title ?? '',
        fileType: row.kind ?? '',
        revision: Number(row.revision ?? 1),
        createdAt: row.createdAt,
        deleted: (row.deleted_at ?? '') !== '',
      }))
    },
    async addContextFile(documentId, contextDocumentId) {
      const createdAt = nowIso()
      const target = documentRow(contextDocumentId)
      const info = db.prepare(`
        INSERT OR IGNORE INTO doc_context_files (document_id, context_document_id, revision, created_at)
        VALUES (?, ?, ?, ?)
      `).run(str(documentId), str(contextDocumentId), Number(target?.revision ?? 1), createdAt)
      const created = Number(info.changes) > 0
      const row = db.prepare('SELECT * FROM doc_context_files WHERE document_id = ? AND context_document_id = ?')
        .get(str(documentId), str(contextDocumentId))
      return {
        created,
        row: {
          id: row.context_document_id,
          contextDocumentId: row.context_document_id,
          revision: Number(row.revision ?? 1),
          createdAt: row.created_at,
        },
      }
    },
    async removeContextFile(documentId, contextFileId) {
      const info = db.prepare('DELETE FROM doc_context_files WHERE document_id = ? AND context_document_id = ?')
        .run(str(documentId), str(contextFileId))
      return Number(info.changes) > 0
    },
  }

  // DocContext DocumentServiceError 等价：status 进 docsStatus（错误文案逐字保留）。
  const errorFactory = (status, message) => fail('context_error', message, status)

  // DocContext actor（RequestUserContext）等价：单机面无 per-user 表，恒 local。
  const service = new DocumentContextService({ repository, errorFactory })
  const actor = { userId: 'local' }

  /** 具名分态放 reason（400 经 runtime projectApiError 投影后 code 统一为契约码，
   * 403/404/502 保留 code；annotations 同款）；权限类 name 映射具名 context_forbidden。 */
  const respond = (handler) => async (request) => {
    try {
      return json(await handler(request))
    } catch (error) {
      if (error?.docsStatus) {
        const code = error.name === 'DocumentPermissionError' ? 'context_forbidden' : (error.name || 'context_error')
        return json({ ok: false, code, reason: code, error: error.message },
          Number(error.docsStatus))
      }
      throw error
    }
  }

  const queryOf = (request) => new URL(request.url).searchParams

  // 挂/列上下文（G2 柜台 duplicate 判 path 不分方法，shelf 先例同款：GET+POST
  // 双面合一条注册按 request.method 分派）。
  // POST 挂上下文（DocContext add 原语义 + 本包具名 self_reference_rejected）。
  // GET 上下文列表（DocContext list：只回双边可读行；目标撤权 403 / 不存在 404）。
  apiRoute('/documents/context', ['GET', 'HEAD', 'POST'], respond(async (request) => {
    if (request.method === 'POST') {
      const body = (await request.json()) ?? {}
      const documentId = str(body.id)
      const contextDocumentId = str(body.contextDocumentId ?? body.context_document_id)
      if (documentId === '') throw fail('context_validation', '缺少文书 id')
      if (contextDocumentId === '') throw fail('context_validation', '缺少上下文文书 id（contextDocumentId）')
      if (documentId === contextDocumentId) {
        throw fail('self_reference_rejected', '文书不能把自己挂为上下文文件', 400)
      }
      const result = await service.add(actor, documentId, contextDocumentId)
      return { ok: true, created: result.status === 201, context: result.body }
    }
    const documentId = str(queryOf(request).get('id') ?? '')
    if (documentId === '') throw fail('context_validation', '缺少文书 id')
    const contexts = await service.list(actor, documentId)
    return { ok: true, contexts, count: contexts.length }
  }))

  // 撤单条关系（DocContext remove：只删关系，源文书不受影响）。
  apiRoute('/documents/context/remove', ['POST'], respond(async (request) => {
    const body = (await request.json()) ?? {}
    const documentId = str(body.id)
    const contextFileId = str(body.contextFileId ?? body.context_document_id)
    if (documentId === '') throw fail('context_validation', '缺少文书 id')
    if (contextFileId === '') throw fail('context_validation', '缺少上下文文件 id（contextFileId）')
    await service.remove(actor, documentId, contextFileId)
    return { ok: true, removed: contextFileId, document_id: documentId }
  }))

  // AI 上下文组装面（DocContext readableRows：给模型上下文用的可读行）。
  apiRoute('/documents/context/readable', ['GET', 'HEAD'], respond(async (request) => {
    const documentId = str(queryOf(request).get('id') ?? '')
    if (documentId === '') throw fail('context_validation', '缺少文书 id')
    const rows = await service.readableRows(actor, documentId)
    return { ok: true, contexts: rows, count: rows.length }
  }))

  return { service, repository }
}
