/**
 * Juscite workspace — 派生工作区文件模型（P11-W06 / A1164 主项 + A0804 并入差异）。
 *
 * 来源（PolyForm-Noncommercial-1.0.0；来源与许可登记见 plugins/dsh-engine/PROVENANCE.md
 * 本包节，随包 LICENSE/NOTICE 见 workspace/LICENSE-workspace-ref.txt 与 NOTICE-workspace-ref.txt）：
 *   TabularRef 20261206_克隆 case-board/src-tauri/src/chat/tools/workspace_files.rs
 *   的 7 个文件操作、编辑目标/新建许可（workspace_edit_policy /
 *   require_new_workspace_file_permission / require_editing_target）、safe_title、
 *   read_bounded 与原子写规则逐 fn 转 JS 适配。按集中令改过的成品文件不加文件头来源声明。
 *
 * 适配三点（施工单 P11-W06 第三节）：
 *   1) scope 只取用户发起时持久的 {caseId, threadId, turnId} 与派生链接：threadId/turnId
 *      只从工具 execute(args, exec) 的现注入读，不信任模型参数里的 caseId/path；模型只见
 *      ID/标题/类型/正文/版本，不暴露磁盘路径。
 *   2) 正文写穿现 docs 服务（documents/doc_versions 写面）：来源原件只读，派生稿
 *      （kind='derived'）按编辑目标与显式新建许可可写，显式复制来源后新成品才可编辑。
 *   3) 不建第二库：派生稿即 documents 行，来源链接写 documents.source_of
 *      （ws:<scope>|src:<sourceId>）并随 update/rename 的 note 落 doc_versions.note；
 *      状态文件只存会话范围/编辑目标/另存许可，不镜像任何正文。
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** 严格材料作业线（A0307/SYS-01 toolPolicy allow）唯一工具 ID 闭集。 */
export const DERIVED_WORKSPACE_TOOL_IDS = Object.freeze([
  'workspace_list',
  'workspace_read',
  'workspace_create',
  'workspace_write',
  'workspace_rename',
  'workspace_archive',
  'workspace_edit_target',
])

const MAX_READ_BYTES = 10 * 1024 * 1024
const MAX_WRITE_BYTES = 20 * 1024 * 1024
const TITLE_MAX = 120
const DERIVED_KIND = 'derived'
const SOURCE_PREFIX = 'ws:'
const THREAD_ID_RE = /^[\w-]{1,160}$/
const DOCUMENT_ID_RE = /^[A-Za-z0-9_.-]{1,200}$/

function nowIso() { return new Date().toISOString() }

function derivedError(message, status = 400, code = '') {
  const error = new Error(message)
  error.workspaceStatus = status
  if (code) error.code = code
  return error
}

function abortError() { return derivedError('已取消', 499, 'aborted') }

function statusOf(error) {
  return Number(error?.workspaceStatus ?? error?.docsStatus ?? error?.status) || 0
}

/** Rust safe_title：仅保留显示名，路径分隔符等替换为 _，最多 120 个字符。 */
export function safeTitle(value) {
  const title = Array.from(String(value ?? '').trim())
    .map((character) => ('/\\:*?"<>|\n\r\t'.includes(character) ? '_' : character))
    .slice(0, TITLE_MAX)
    .join('')
  if (title === '') throw derivedError('title 不能为空', 400, 'invalid_args')
  return title
}

/** 模型只能传 workspace_list 返回的 document_id；绝对/相对路径一律拒绝。 */
function requireDocumentId(value) {
  if (typeof value !== 'string' || value.trim() === '') throw derivedError('缺少 document_id', 400, 'invalid_args')
  const id = value.trim()
  if (/[\\/:\0]/.test(id) || id === '.' || id === '..' || id.includes('..') || /^[A-Za-z]:/.test(id)) {
    throw derivedError('文件路径不对模型开放：只能传 workspace_list 返回的 document_id，不能传入、拼接或猜测路径', 403, 'document_path_denied')
  }
  if (!DOCUMENT_ID_RE.test(id)) throw derivedError('document_id 无效', 400, 'invalid_args')
  return id
}

/** 不信任模型声明的 caseId/路径参数（范围只按持久绑定解析）。 */
function rejectScopeArgs(args) {
  if (!args || typeof args !== 'object') return
  for (const key of ['case_id', 'caseId', 'case', 'path', 'file_path', 'filePath', 'root', 'workspace_path']) {
    if (Object.prototype.hasOwnProperty.call(args, key) && args[key] !== undefined && args[key] !== '') {
      throw derivedError(`不接受模型参数 ${key}：派生工作区范围只按本会话持久绑定解析`, 403, 'workspace_scope_denied')
    }
  }
}

function sourceLink(scope, sourceId = '') {
  const base = `${SOURCE_PREFIX}${scope.scopeKey}`
  return sourceId ? `${base}|src:${sourceId}` : base
}

function sourceIdOf(document) {
  const match = /\|src:([^|]+)$/.exec(String(document?.source_of ?? ''))
  return match ? match[1] : ''
}

function derivedNote(document) {
  const sourceId = sourceIdOf(document)
  return `workspace 派生${sourceId ? ` source=${sourceId}` : ' source='}`
}

/** 派生成品必须是本次工作区写入的 kind='derived' 行，且来源链接落在本 scope。 */
function derivedOwned(document, scope) {
  if (!document || document.kind !== DERIVED_KIND) return false
  const link = String(document.source_of ?? '')
  if (!link.startsWith(SOURCE_PREFIX)) return false
  if (scope.independent) {
    const base = `${SOURCE_PREFIX}thread:${scope.threadId}`
    return (document.case_id ?? '') === '' && (link === base || link.startsWith(`${base}|`))
  }
  return (document.case_id ?? '') === scope.caseId
}

function inScopeDoc(document, scope) {
  if (!document) return false
  if (scope.independent) return derivedOwned(document, scope)
  return (document.case_id ?? '') === scope.caseId
}

function publicItem(document, scope, policy) {
  const owned = derivedOwned(document, scope)
  return {
    document_id: document.id,
    title: document.title ?? '',
    kind: owned ? 'derived' : 'source',
    writable: owned,
    revision: Number(document.revision ?? 1),
    ...(owned ? { source_id: sourceIdOf(document) } : {}),
    ...(policy.editingDocumentId === document.id ? { editing_target: true } : {}),
  }
}

function readContentOf(args) {
  if (typeof args?.content === 'string') return args.content
  if (typeof args?.markdown === 'string') return args.markdown
  return undefined
}

function defaultStatePath(dataDir) {
  const root = dataDir || process.env.JUSCITE_DATA_DIR || ''
  if (root === '') throw derivedError('派生工作区状态目录未接通', 500, 'derived_state_unavailable')
  return join(root, 'workspace-data', 'derived-documents', 'state.json')
}

/**
 * 派生工作区服务工厂（依赖注入 docsWrite port；不复制正文、不建第二库）。
 * docsWrite: { get(id)->document|null, list({caseId})->document[], create(input)->document,
 *              update(id, patch)->document, remove(id)->result }
 */
export function createDerivedDocumentsService({ dataDir, docsWrite, loopback: loopbackImpl } = {}) {
  if (!docsWrite || typeof docsWrite.get !== 'function' || typeof docsWrite.list !== 'function'
    || typeof docsWrite.create !== 'function' || typeof docsWrite.update !== 'function' || typeof docsWrite.remove !== 'function') {
    throw derivedError('docsWrite port 未完成注入', 500, 'derived_docs_port_missing')
  }
  const stateFile = defaultStatePath(dataDir)

  function loadState() {
    try {
      const parsed = JSON.parse(readFileSync(stateFile, 'utf8'))
      if (parsed && typeof parsed === 'object' && parsed.threads && typeof parsed.threads === 'object') {
        return { version: 1, threads: parsed.threads }
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw derivedError('派生工作区状态文件损坏', 500, 'derived_state_corrupt')
    }
    return { version: 1, threads: {} }
  }

  function saveState(state) {
    mkdirSync(dirname(stateFile), { recursive: true })
    const temporary = `${stateFile}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
    renameSync(temporary, stateFile)
  }

  function policyOf(threadId) {
    const row = loadState().threads[threadId] ?? {}
    return {
      editingDocumentId: typeof row.editingDocumentId === 'string' ? row.editingDocumentId : '',
      allowNewWorkspaceFile: row.allowNewWorkspaceFile === true,
    }
  }

  function requireNewWorkspaceFilePermission(policy) {
    if (policy.editingDocumentId && !policy.allowNewWorkspaceFile) {
      throw derivedError(
        `当前编辑目标是 document_id=${policy.editingDocumentId}；用户没有要求另存或新建副本，请读取后用 workspace_write 原位更新该文稿`,
        400, 'new_file_not_permitted')
    }
  }

  function requireEditingTarget(policy, documentId) {
    if (policy.editingDocumentId && !policy.allowNewWorkspaceFile && policy.editingDocumentId !== documentId) {
      throw derivedError(
        `当前编辑目标是 document_id=${policy.editingDocumentId}，不得把本轮修改写到其它文稿`,
        400, 'editing_target_mismatch')
    }
  }

  /** resolve_scope 适配：threadId/turnId 只取 exec 现注入并持久，caseId 取会话绑定。 */
  async function resolveScope(threadId, turnId = '', signal) {
    if (typeof threadId !== 'string' || !THREAD_ID_RE.test(threadId)) {
      throw derivedError('当前对话没有派生工作区边界', 403, 'workspace_thread_required')
    }
    if (typeof loopbackImpl !== 'function') {
      throw derivedError('派生工作区范围解析不可用', 503, 'derived_scope_unavailable')
    }
    let thread
    try {
      thread = await loopbackImpl('/v1/threads/' + encodeURIComponent(threadId), { signal })
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw abortError()
      throw derivedError('当前对话没有派生工作区边界', 403, 'workspace_scope_denied')
    }
    if (!thread || thread.id !== threadId) throw derivedError('当前对话没有派生工作区边界', 403, 'workspace_scope_denied')
    const caseId = typeof thread.caseId === 'string' ? thread.caseId.trim()
      : typeof thread.case_id === 'string' ? thread.case_id.trim() : ''
    const state = loadState()
    const existing = state.threads[threadId]
    if (existing && typeof existing.caseId === 'string' && existing.caseId !== caseId) {
      throw derivedError('会话案件归属已变化，请重新发起工作区操作', 403, 'workspace_thread_case_changed')
    }
    const nextTurnId = typeof turnId === 'string' && turnId !== '' ? turnId : (existing?.turnId ?? '')
    if (!existing || existing.turnId !== nextTurnId || existing.caseId !== caseId) {
      state.threads[threadId] = { ...(existing ?? {}), caseId, turnId: nextTurnId, updatedAt: nowIso() }
      saveState(state)
    }
    return {
      caseId,
      threadId,
      turnId: nextTurnId,
      scopeKey: caseId ? `case:${caseId}` : `thread:${threadId}`,
      independent: caseId === '',
    }
  }

  function scopeForCase(caseId) {
    const key = typeof caseId === 'string' ? caseId.trim() : ''
    if (key === '') throw derivedError('缺少案件 id', 400, 'invalid_args')
    return { caseId: key, threadId: '', turnId: '', scopeKey: `case:${key}`, independent: false }
  }

  async function resolveScopeForRequest({ threadId = '', caseId = '', signal } = {}) {
    if (typeof threadId === 'string' && threadId.trim() !== '') return resolveScope(threadId.trim(), '', signal)
    if (typeof caseId === 'string' && caseId.trim() !== '') return scopeForCase(caseId)
    throw derivedError('缺少 threadId 或 caseId', 400, 'invalid_args')
  }

  async function docsList(scope) {
    const documents = await docsWrite.list({ caseId: scope.independent ? '' : scope.caseId })
    return (Array.isArray(documents) ? documents : []).filter((document) => inScopeDoc(document, scope) && !document.deleted_at)
  }

  async function scopedDocument(scope, documentId) {
    let document = null
    try {
      document = await docsWrite.get(documentId)
    } catch (error) {
      if (statusOf(error) !== 404) throw error
    }
    if (!document || document.deleted_at || !inScopeDoc(document, scope)) {
      throw derivedError(scope.independent ? '文档不存在或不属于当前工作区' : '文档不存在或不属于当前案件', 404, 'document_scope_denied')
    }
    return document
  }

  function listForScope(scope) {
    return docsList(scope).then((documents) => {
      const policy = policyOf(scope.threadId)
      const items = documents.map((document) => publicItem(document, scope, policy))
      items.sort((left, right) => Number(right.writable) - Number(left.writable)
        || String(left.title).localeCompare(String(right.title)))
      return {
        ok: true,
        scope: { case_id: scope.caseId, thread_id: scope.threadId, independent: scope.independent },
        editing_document_id: policy.editingDocumentId,
        allow_new_workspace_file: policy.allowNewWorkspaceFile,
        items,
      }
    })
  }

  async function readDocument(scope, documentId) {
    const document = await scopedDocument(scope, documentId)
    const content = String(document.content ?? '')
    if (Buffer.byteLength(content, 'utf8') > MAX_READ_BYTES) {
      throw derivedError('工作区文本超过 10MB，请缩小读取范围', 413, 'document_too_large')
    }
    const owned = derivedOwned(document, scope)
    return {
      ok: true,
      document_id: document.id,
      title: document.title ?? '',
      kind: owned ? 'derived' : 'source',
      writable: owned,
      revision: Number(document.revision ?? 1),
      ...(owned ? { source_id: sourceIdOf(document) } : {}),
      content,
      bytes: Buffer.byteLength(content, 'utf8'),
    }
  }

  async function createDerived(scope, { title, content, copyFrom = '', signal, userInitiated = false }) {
    if (!userInitiated) requireNewWorkspaceFilePermission(policyOf(scope.threadId))
    const safe = safeTitle(title)
    let finalContent = content
    let sourceId = ''
    if (copyFrom) {
      const sourceDocumentId = requireDocumentId(copyFrom)
      const source = await scopedDocument(scope, sourceDocumentId)
      finalContent = String(source.content ?? '')
      sourceId = source.id
    }
    if (typeof finalContent !== 'string') throw derivedError('缺少正文（content）', 400, 'invalid_args')
    if (Buffer.byteLength(finalContent, 'utf8') > MAX_WRITE_BYTES) throw derivedError('正文超过 20MB', 400, 'document_too_large')
    if (signal?.aborted) throw abortError()
    const created = await docsWrite.create({
      title: safe,
      content: finalContent,
      caseId: scope.caseId,
      kind: DERIVED_KIND,
      artifact_role: 'deliverable',
      source_of: sourceLink(scope, sourceId),
    })
    if (!created?.id) throw derivedError('docs 未返回文书 id', 502, 'derived_create_failed')
    if (signal?.aborted) {
      try { await docsWrite.remove(created.id) } catch { /* 取消清理失败不掩盖取消 */ }
      throw abortError()
    }
    return {
      ok: true,
      document_id: created.id,
      title: created.title ?? safe,
      kind: 'derived',
      writable: true,
      revision: Number(created.revision ?? 1),
      ...(sourceId ? { source_id: sourceId } : {}),
    }
  }

  function isConflict(error) {
    return statusOf(error) === 409
  }

  async function conflictErrorOf(documentId, original) {
    let latestRevision
    try {
      const latest = await docsWrite.get(documentId)
      latestRevision = Number(latest?.revision)
    } catch { /* latest 读取失败也保 409 */ }
    const error = derivedError('文书已有新版本，请重新读取后再修改', 409, 'document_revision_conflict')
    if (Number.isSafeInteger(latestRevision)) error.revision = latestRevision
    error.cause = original
    return error
  }

  async function updateDerived(scope, documentId, { content, title }, signal) {
    const policy = policyOf(scope.threadId)
    requireEditingTarget(policy, documentId)
    const document = await scopedDocument(scope, documentId)
    if (!derivedOwned(document, scope)) {
      throw derivedError('只能覆盖当前案件的派生文稿，原始材料始终只读', 400, 'source_readonly')
    }
    if (content !== undefined && Buffer.byteLength(content, 'utf8') > MAX_WRITE_BYTES) {
      throw derivedError('正文超过 20MB', 400, 'document_too_large')
    }
    if (signal?.aborted) throw abortError()
    const patch = {
      expected_revision: Number(document.revision ?? 1),
      note: derivedNote(document),
      ...(content !== undefined ? { content } : {}),
      ...(title !== undefined ? { title: safeTitle(title) } : {}),
    }
    let updated
    try {
      updated = await docsWrite.update(document.id, patch)
    } catch (error) {
      if (isConflict(error)) throw await conflictErrorOf(document.id, error)
      throw error
    }
    return {
      ok: true,
      document_id: updated.id,
      title: updated.title ?? document.title,
      kind: 'derived',
      writable: true,
      revision: Number(updated.revision ?? document.revision),
      source_id: sourceIdOf(document),
    }
  }

  return {
    resolveScope,
    scopeForCase,
    resolveScopeForRequest,
    listForScope,
    readForScope: readDocument,

    policyOf,

    async list({ threadId, turnId = '', args = {}, signal } = {}) {
      rejectScopeArgs(args)
      const scope = await resolveScope(threadId, turnId, signal)
      return listForScope(scope)
    },

    async read({ threadId, turnId = '', args = {}, signal } = {}) {
      rejectScopeArgs(args)
      const documentId = requireDocumentId(args.document_id)
      const scope = await resolveScope(threadId, turnId, signal)
      if (signal?.aborted) throw abortError()
      return readDocument(scope, documentId)
    },

    async create({ threadId, turnId = '', args = {}, signal, userInitiated = false } = {}) {
      rejectScopeArgs(args)
      const scope = await resolveScope(threadId, turnId, signal)
      const copyFrom = typeof args.copy_from === 'string' ? args.copy_from
        : typeof args.source_document_id === 'string' ? args.source_document_id
          : typeof args.source_id === 'string' ? args.source_id : ''
      return createDerived(scope, {
        title: args.title,
        content: readContentOf(args),
        copyFrom,
        signal,
        userInitiated,
      })
    },

    async write({ threadId, turnId = '', args = {}, signal } = {}) {
      rejectScopeArgs(args)
      const documentId = requireDocumentId(args.document_id)
      const content = readContentOf(args)
      if (typeof content !== 'string') throw derivedError('缺少正文（content）', 400, 'invalid_args')
      const scope = await resolveScope(threadId, turnId, signal)
      return updateDerived(scope, documentId, { content }, signal)
    },

    async rename({ threadId, turnId = '', args = {}, signal } = {}) {
      rejectScopeArgs(args)
      const documentId = requireDocumentId(args.document_id)
      const title = safeTitle(args.title)
      const scope = await resolveScope(threadId, turnId, signal)
      return updateDerived(scope, documentId, { title }, signal)
    },

    async archive({ threadId, turnId = '', args = {}, signal } = {}) {
      rejectScopeArgs(args)
      const documentId = requireDocumentId(args.document_id)
      const scope = await resolveScope(threadId, turnId, signal)
      if (signal?.aborted) throw abortError()
      const document = await scopedDocument(scope, documentId)
      if (!derivedOwned(document, scope)) {
        throw derivedError('只能归档当前案件的派生文稿；原始材料不能删除', 400, 'source_readonly')
      }
      await docsWrite.remove(document.id)
      return { ok: true, document_id: document.id, archived: true, revision: Number(document.revision ?? 1) }
    },

    async editTarget({ threadId, turnId = '', args = {}, signal } = {}) {
      rejectScopeArgs(args)
      const scope = await resolveScope(threadId, turnId, signal)
      const policy = policyOf(scope.threadId)
      let target = null
      if (policy.editingDocumentId) {
        try {
          const document = await docsWrite.get(policy.editingDocumentId)
          if (document && inScopeDoc(document, scope)) target = publicItem(document, scope, policy)
        } catch { /* 目标已被归档/删除时如实返回 editing_target:null */ }
      }
      return {
        ok: true,
        editing_document_id: policy.editingDocumentId,
        allow_new_workspace_file: policy.allowNewWorkspaceFile,
        editing_target: target,
        can_create_new: !policy.editingDocumentId || policy.allowNewWorkspaceFile,
        scope: { case_id: scope.caseId, thread_id: scope.threadId },
      }
    },

    /** 用户动作：设定本会话的编辑目标与另存许可（工具只读，不自行放宽）。 */
    async setEditTarget({ threadId, editingDocumentId = '', allowNewWorkspaceFile = false, signal } = {}) {
      const scope = await resolveScope(threadId, '', signal)
      const target = typeof editingDocumentId === 'string' ? editingDocumentId.trim() : ''
      if (target !== '') {
        const documentId = requireDocumentId(target)
        const document = await scopedDocument(scope, documentId)
        if (!derivedOwned(document, scope)) {
          throw derivedError('编辑目标只能是当前工作区的派生文稿；原始材料始终只读', 400, 'editing_target_not_derived')
        }
      }
      const state = loadState()
      state.threads[scope.threadId] = {
        ...(state.threads[scope.threadId] ?? {}),
        caseId: scope.caseId,
        editingDocumentId: target,
        allowNewWorkspaceFile: allowNewWorkspaceFile === true,
        updatedAt: nowIso(),
      }
      saveState(state)
      const policy = policyOf(scope.threadId)
      let targetItem = null
      if (target !== '') {
        try {
          const document = await docsWrite.get(target)
          if (document && inScopeDoc(document, scope)) targetItem = publicItem(document, scope, policy)
        } catch { /* 目标刚被移走时如实返回 null */ }
      }
      return {
        ok: true,
        editing_document_id: policy.editingDocumentId,
        allow_new_workspace_file: policy.allowNewWorkspaceFile,
        editing_target: targetItem,
      }
    },

    /** 用户显式点击 source copy（原件→派生稿）；模型工具走 create 且受新建许可约束。 */
    async copyFromSource({ threadId, sourceDocumentId, title, signal } = {}) {
      const scope = await resolveScope(threadId, '', signal)
      const documentId = requireDocumentId(sourceDocumentId)
      const source = await scopedDocument(scope, documentId)
      const finalTitle = typeof title === 'string' && title.trim() !== '' ? title : `${source.title ?? '原件'}（派生副本）`
      return createDerived(scope, { title: finalTitle, content: undefined, copyFrom: documentId, signal, userInitiated: true })
    },
  }
}

/**
 * 注册 7 个真实 ID 工具：workspace_list/read/create/write/rename/archive/edit_target。
 * 模型只见 ID/标题/类型/正文/版本；execute 内只消费现注入 exec.threadId/turnId/signal。
 */
export function registerDerivedTools(ctx, { defineTool, docsWrite, dataDir, loopback, service } = {}) {
  const svc = service ?? createDerivedDocumentsService({ dataDir, docsWrite, loopback })
  const register = (definition) => ctx.tools.register(defineTool(definition))
  const policy = 'auto'
  const mutating = 'on-request'

  register({
    name: 'workspace_list',
    policy,
    description: '列出当前案件/独立会话派生工作区的真实材料与派生成品：返回 document_id、标题、类型(source/derived)、只读/可写徽标与当前版本。开始涉及文件的任务时先调用本工具取得真实清单，不要猜 id 或传路径。',
    parameters: {},
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args, exec = {}) {
      return svc.list({ threadId: exec?.threadId, turnId: exec?.turnId, args: args ?? {}, signal: exec?.signal })
    },
  })

  register({
    name: 'workspace_read',
    policy,
    description: '按 document_id 读取当前派生工作区一份文件的正文与版本。source 原件只读；derived 派生稿读取当前工作副本。',
    parameters: {
      document_id: { type: 'string', required: true, description: 'workspace_list 返回的 document_id（不能传路径）.' },
    },
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args, exec = {}) {
      return svc.read({ threadId: exec?.threadId, turnId: exec?.turnId, args: args ?? {}, signal: exec?.signal })
    },
  })

  register({
    name: 'workspace_create',
    policy: mutating,
    description: '在当前派生工作区新建一份可编辑 Markdown 派生文稿并返回 document_id 与版本。用户要求保存、形成报告或输出文件时，完成全文后真实调用本工具；原始材料只读。copy_from 仅在用户明确要求另存/复制一份时使用（把工作区内原件内容复制为新派生稿）。',
    parameters: {
      title: { type: 'string', required: true, description: '派生文稿标题（显示名）.' },
      content: { type: 'string', description: '完整 Markdown 正文.' },
      copy_from: { type: 'string', description: '可选：要显式复制为新派生稿的工作区 document_id.' },
    },
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args, exec = {}) {
      return svc.create({ threadId: exec?.threadId, turnId: exec?.turnId, args: args ?? {}, signal: exec?.signal })
    },
  })

  register({
    name: 'workspace_write',
    policy: mutating,
    description: '原位更新当前工作区的一份派生 Markdown 文稿（调用前先读取完整正文，传回修改后的完整正文并保留其他段落）。原始材料永远只读；只能写当前编辑目标指定的派生稿或获准的派生稿。',
    parameters: {
      document_id: { type: 'string', required: true, description: 'workspace_list 返回的派生文稿 document_id.' },
      content: { type: 'string', required: true, description: '修改后的完整 Markdown 正文.' },
    },
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args, exec = {}) {
      return svc.write({ threadId: exec?.threadId, turnId: exec?.turnId, args: args ?? {}, signal: exec?.signal })
    },
  })

  register({
    name: 'workspace_rename',
    policy: mutating,
    description: '修改派生文稿的显示标题。只调整工作区逻辑名称，不移动或重命名任何原始材料。',
    parameters: {
      document_id: { type: 'string', required: true, description: '派生文稿 document_id.' },
      title: { type: 'string', required: true, description: '新标题.' },
    },
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args, exec = {}) {
      return svc.rename({ threadId: exec?.threadId, turnId: exec?.turnId, args: args ?? {}, signal: exec?.signal })
    },
  })

  register({
    name: 'workspace_archive',
    policy: mutating,
    description: '从当前工作区软归档指定派生成品（移入文书回收站，可恢复）。原始材料不可归档、不会被物理删除。',
    parameters: {
      document_id: { type: 'string', required: true, description: '派生文稿 document_id.' },
    },
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args, exec = {}) {
      return svc.archive({ threadId: exec?.threadId, turnId: exec?.turnId, args: args ?? {}, signal: exec?.signal })
    },
  })

  register({
    name: 'workspace_edit_target',
    policy,
    description: '报告当前会话由用户动作决定的编辑目标（document_id/标题/只读可写/版本）与另存新建许可。编辑目标由用户动作设置，模型不能自行放宽。',
    parameters: {},
    output: { schema: { type: 'object', additionalProperties: true } },
    async execute(args, exec = {}) {
      return svc.editTarget({ threadId: exec?.threadId, turnId: exec?.turnId, args: args ?? {}, signal: exec?.signal })
    },
  })

  return svc
}
