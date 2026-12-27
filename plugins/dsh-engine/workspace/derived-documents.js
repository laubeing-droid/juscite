/**
 * Juscite workspace — 派生工作区文件模型（P11-W06 / A1164 主项 + A0804 并入差异）。
 */
import { nowIso } from './lib/shared.js'
import {
  MAX_READ_BYTES, abortError, createDerivedDoc, defaultStatePath, derivedError,
  derivedOwned, inScopeDoc, loadDerivedState, policyOfThread, publicItem,
  readContentOf, rejectScopeArgs, requireDocumentId, resolveDerivedScope,
  safeTitle, saveDerivedState, scopedDocument, sourceIdOf, updateDerivedDoc,
} from './materials-lib/doc-derived-ops.js'

export { safeTitle }

export const DERIVED_WORKSPACE_TOOL_IDS = Object.freeze([
  'workspace_list', 'workspace_read', 'workspace_create', 'workspace_write',
  'workspace_rename', 'workspace_archive', 'workspace_edit_target',
])

const DERIVED_TOOL_SPECS = [
  ['workspace_list', 'auto', 'list', '列出当前案件/独立会话派生工作区的真实材料与派生成品：返回 document_id、标题、类型(source/derived)、只读/可写徽标与当前版本。开始涉及文件的任务时先调用本工具取得真实清单，不要猜 id 或传路径。', {}],
  ['workspace_read', 'auto', 'read', '按 document_id 读取当前派生工作区一份文件的正文与版本。source 原件只读；derived 派生稿读取当前工作副本。', { document_id: { type: 'string', required: true, description: 'workspace_list 返回的 document_id（不能传路径）.' } }],
  ['workspace_create', 'on-request', 'create', '在当前派生工作区新建一份可编辑 Markdown 派生文稿并返回 document_id 与版本。用户要求保存、形成报告或输出文件时，完成全文后真实调用本工具；原始材料只读。copy_from 仅在用户明确要求另存/复制一份时使用（把工作区内原件内容复制为新派生稿）。', { title: { type: 'string', required: true, description: '派生文稿标题（显示名）.' }, content: { type: 'string', description: '完整 Markdown 正文.' }, copy_from: { type: 'string', description: '可选：要显式复制为新派生稿的工作区 document_id.' } }],
  ['workspace_write', 'on-request', 'write', '原位更新当前工作区的一份派生 Markdown 文稿（调用前先读取完整正文，传回修改后的完整正文并保留其他段落）。原始材料永远只读；只能写当前编辑目标指定的派生稿或获准的派生稿。', { document_id: { type: 'string', required: true, description: 'workspace_list 返回的派生文稿 document_id.' }, content: { type: 'string', required: true, description: '修改后的完整 Markdown 正文.' } }],
  ['workspace_rename', 'on-request', 'rename', '修改派生文稿的显示标题。只调整工作区逻辑名称，不移动或重命名任何原始材料。', { document_id: { type: 'string', required: true, description: '派生文稿 document_id.' }, title: { type: 'string', required: true, description: '新标题.' } }],
  ['workspace_archive', 'on-request', 'archive', '从当前工作区软归档指定派生成品（移入文书回收站，可恢复）。原始材料不可归档、不会被物理删除。', { document_id: { type: 'string', required: true, description: '派生文稿 document_id.' } }],
  ['workspace_edit_target', 'auto', 'editTarget', '报告当前会话由用户动作决定的编辑目标（document_id/标题/只读可写/版本）与另存新建许可。编辑目标由用户动作设置，模型不能自行放宽。', {}],
]

function scopeForCase(caseId) {
  const key = typeof caseId === 'string' ? caseId.trim() : ''
  if (key === '') throw derivedError('缺少案件 id', 400, 'invalid_args')
  return { caseId: key, threadId: '', turnId: '', scopeKey: `case:${key}`, independent: false }
}

async function listForScopeImpl(ctx, scope) {
  const raw = await ctx.docsWrite.list({ caseId: scope.independent ? '' : scope.caseId })
  const docs = (Array.isArray(raw) ? raw : []).filter((d) => inScopeDoc(d, scope) && !d.deleted_at)
  const policy = policyOfThread(ctx.stateFile, scope.threadId)
  const items = docs.map((d) => publicItem(d, scope, policy))
    .sort((l, r) => Number(r.writable) - Number(l.writable) || String(l.title).localeCompare(String(r.title)))
  return {
    ok: true, scope: { case_id: scope.caseId, thread_id: scope.threadId, independent: scope.independent },
    editing_document_id: policy.editingDocumentId, allow_new_workspace_file: policy.allowNewWorkspaceFile, items,
  }
}

async function readForScopeImpl(ctx, scope, documentId) {
  const doc = await scopedDocument(ctx, scope, documentId)
  const content = String(doc.content ?? '')
  const bytes = Buffer.byteLength(content, 'utf8')
  if (bytes > MAX_READ_BYTES) throw derivedError('工作区文本超过 10MB，请缩小读取范围', 413, 'document_too_large')
  const owned = derivedOwned(doc, scope)
  return {
    ok: true, document_id: doc.id, title: doc.title ?? '', kind: owned ? 'derived' : 'source',
    writable: owned, revision: Number(doc.revision ?? 1), ...(owned ? { source_id: sourceIdOf(doc) } : {}), content, bytes,
  }
}

async function resolveTargetItem(ctx, scope, policy, id) {
  if (!id) return null
  try {
    const doc = await ctx.docsWrite.get(id)
    if (doc && inScopeDoc(doc, scope)) return publicItem(doc, scope, policy)
  } catch { /* 目标已移走时如实返回 null */ }
  return null
}

async function editTargetImpl(ctx, { threadId, turnId = '', args = {}, signal } = {}) {
  rejectScopeArgs(args)
  const scope = await resolveDerivedScope(ctx, threadId, turnId, signal)
  const policy = policyOfThread(ctx.stateFile, scope.threadId)
  return {
    ok: true, editing_document_id: policy.editingDocumentId, allow_new_workspace_file: policy.allowNewWorkspaceFile,
    editing_target: await resolveTargetItem(ctx, scope, policy, policy.editingDocumentId),
    can_create_new: !policy.editingDocumentId || policy.allowNewWorkspaceFile,
    scope: { case_id: scope.caseId, thread_id: scope.threadId },
  }
}

async function setEditTargetImpl(ctx, { threadId, editingDocumentId = '', allowNewWorkspaceFile = false, signal } = {}) {
  const scope = await resolveDerivedScope(ctx, threadId, '', signal)
  const target = typeof editingDocumentId === 'string' ? editingDocumentId.trim() : ''
  if (target !== '') {
    const doc = await scopedDocument(ctx, scope, requireDocumentId(target))
    if (!derivedOwned(doc, scope)) throw derivedError('编辑目标只能是当前工作区的派生文稿；原始材料始终只读', 400, 'editing_target_not_derived')
  }
  const state = loadDerivedState(ctx.stateFile)
  state.threads[scope.threadId] = {
    ...(state.threads[scope.threadId] ?? {}), caseId: scope.caseId,
    editingDocumentId: target, allowNewWorkspaceFile: allowNewWorkspaceFile === true, updatedAt: nowIso(),
  }
  saveDerivedState(ctx.stateFile, state)
  const policy = policyOfThread(ctx.stateFile, scope.threadId)
  return {
    ok: true, editing_document_id: policy.editingDocumentId, allow_new_workspace_file: policy.allowNewWorkspaceFile,
    editing_target: await resolveTargetItem(ctx, scope, policy, target),
  }
}

async function archiveDerivedImpl(ctx, { threadId, turnId = '', args = {}, signal } = {}) {
  rejectScopeArgs(args)
  const documentId = requireDocumentId(args.document_id)
  const scope = await resolveDerivedScope(ctx, threadId, turnId, signal)
  if (signal?.aborted) throw abortError()
  const doc = await scopedDocument(ctx, scope, documentId)
  if (!derivedOwned(doc, scope)) throw derivedError('只能归档当前案件的派生文稿；原始材料不能删除', 400, 'source_readonly')
  await ctx.docsWrite.remove(doc.id)
  return { ok: true, document_id: doc.id, archived: true, revision: Number(doc.revision ?? 1) }
}

export function createDerivedDocumentsService({ dataDir, docsWrite, loopback: loopbackImpl } = {}) {
  if (!docsWrite || ['get', 'list', 'create', 'update', 'remove'].some((k) => typeof docsWrite[k] !== 'function')) {
    throw derivedError('docsWrite port 未完成注入', 500, 'derived_docs_port_missing')
  }
  const ctx = { docsWrite, loopbackImpl, stateFile: defaultStatePath(dataDir) }
  const resolveScope = (tid, turnId = '', signal) => resolveDerivedScope(ctx, tid, turnId, signal)
  return {
    resolveScope, scopeForCase,
    resolveScopeForRequest({ threadId = '', caseId = '', signal } = {}) {
      if (typeof threadId === 'string' && threadId.trim() !== '') return resolveScope(threadId.trim(), '', signal)
      if (typeof caseId === 'string' && caseId.trim() !== '') return scopeForCase(caseId)
      throw derivedError('缺少 threadId 或 caseId', 400, 'invalid_args')
    },
    listForScope: (scope) => listForScopeImpl(ctx, scope),
    readForScope: (scope, docId) => readForScopeImpl(ctx, scope, docId),
    policyOf: (threadId) => policyOfThread(ctx.stateFile, threadId),
    async list({ threadId, turnId = '', args = {}, signal } = {}) {
      rejectScopeArgs(args)
      return listForScopeImpl(ctx, await resolveScope(threadId, turnId, signal))
    },
    async read({ threadId, turnId = '', args = {}, signal } = {}) {
      rejectScopeArgs(args)
      const docId = requireDocumentId(args.document_id)
      const scope = await resolveScope(threadId, turnId, signal)
      if (signal?.aborted) throw abortError()
      return readForScopeImpl(ctx, scope, docId)
    },
    async create({ threadId, turnId = '', args = {}, signal, userInitiated = false } = {}) {
      rejectScopeArgs(args)
      const scope = await resolveScope(threadId, turnId, signal)
      const copyFrom = typeof args.copy_from === 'string' ? args.copy_from : typeof args.source_document_id === 'string' ? args.source_document_id : typeof args.source_id === 'string' ? args.source_id : ''
      return createDerivedDoc(ctx, scope, { title: args.title, content: readContentOf(args), copyFrom, signal, userInitiated })
    },
    async write({ threadId, turnId = '', args = {}, signal } = {}) {
      rejectScopeArgs(args)
      const docId = requireDocumentId(args.document_id)
      const content = readContentOf(args)
      if (typeof content !== 'string') throw derivedError('缺少正文（content）', 400, 'invalid_args')
      return updateDerivedDoc(ctx, await resolveScope(threadId, turnId, signal), docId, { content }, signal)
    },
    async rename({ threadId, turnId = '', args = {}, signal } = {}) {
      rejectScopeArgs(args)
      const docId = requireDocumentId(args.document_id)
      const title = safeTitle(args.title)
      return updateDerivedDoc(ctx, await resolveScope(threadId, turnId, signal), docId, { title }, signal)
    },
    archive: (opts) => archiveDerivedImpl(ctx, opts),
    editTarget: (opts) => editTargetImpl(ctx, opts),
    setEditTarget: (opts) => setEditTargetImpl(ctx, opts),
    async copyFromSource({ threadId, sourceDocumentId, title, signal } = {}) {
      const scope = await resolveScope(threadId, '', signal)
      const docId = requireDocumentId(sourceDocumentId)
      const source = await scopedDocument(ctx, scope, docId)
      const finalTitle = typeof title === 'string' && title.trim() !== '' ? title : `${source.title ?? '原件'}（派生副本）`
      return createDerivedDoc(ctx, scope, { title: finalTitle, content: undefined, copyFrom: docId, signal, userInitiated: true })
    },
  }
}

export function registerDerivedTools(ctx, { defineTool, docsWrite, dataDir, loopback, service } = {}) {
  const svc = service ?? createDerivedDocumentsService({ dataDir, docsWrite, loopback })
  for (const [name, policy, method, description, parameters] of DERIVED_TOOL_SPECS) {
    ctx.tools.register(defineTool({
      name, policy, description, parameters,
      output: { schema: { type: 'object', additionalProperties: true } },
      execute(args, exec = {}) {
        return svc[method]({ threadId: exec?.threadId, turnId: exec?.turnId, args: args ?? {}, signal: exec?.signal })
      },
    }))
  }
  return svc
}
