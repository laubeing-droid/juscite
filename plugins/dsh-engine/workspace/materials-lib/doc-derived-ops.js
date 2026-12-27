import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { nowIso } from '../lib/shared.js'

export const MAX_READ_BYTES = 10 * 1024 * 1024
export const MAX_WRITE_BYTES = 20 * 1024 * 1024
const TITLE_MAX = 120
export const DERIVED_KIND = 'derived'
const SOURCE_PREFIX = 'ws:'
const THREAD_ID_RE = /^[\w-]{1,160}$/
const DOCUMENT_ID_RE = /^[A-Za-z0-9_.-]{1,200}$/
const FORBIDDEN_SCOPE_KEYS = ['case_id', 'caseId', 'case', 'path', 'file_path', 'filePath', 'root', 'workspace_path']

export function derivedError(message, status = 400, code = '') {
  const error = new Error(message)
  error.workspaceStatus = status
  if (code) error.code = code
  return error
}

export const abortError = () => derivedError('已取消', 499, 'aborted')
export const statusOf = (error) => Number(error?.workspaceStatus ?? error?.docsStatus ?? error?.status) || 0

export function safeTitle(value) {
  const title = Array.from(String(value ?? '').trim())
    .map((ch) => ('/\\:*?"<>|\n\r\t'.includes(ch) ? '_' : ch)).slice(0, TITLE_MAX).join('')
  if (title === '') throw derivedError('title 不能为空', 400, 'invalid_args')
  return title
}

export function requireDocumentId(value) {
  if (typeof value !== 'string' || value.trim() === '') throw derivedError('缺少 document_id', 400, 'invalid_args')
  const id = value.trim()
  if (/[\\/:\0]/.test(id) || id === '.' || id === '..' || id.includes('..') || /^[A-Za-z]:/.test(id)) {
    throw derivedError('文件路径不对模型开放：只能传 workspace_list 返回的 document_id，不能传入、拼接或猜测路径', 403, 'document_path_denied')
  }
  if (!DOCUMENT_ID_RE.test(id)) throw derivedError('document_id 无效', 400, 'invalid_args')
  return id
}

export function rejectScopeArgs(args) {
  if (!args || typeof args !== 'object') return
  for (const key of FORBIDDEN_SCOPE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(args, key) && args[key] !== undefined && args[key] !== '') {
      throw derivedError(`不接受模型参数 ${key}：派生工作区范围只按本会话持久绑定解析`, 403, 'workspace_scope_denied')
    }
  }
}

export const sourceLink = (scope, sourceId = '') => `${SOURCE_PREFIX}${scope.scopeKey}${sourceId ? `|src:${sourceId}` : ''}`
export const sourceIdOf = (doc) => (/\|src:([^|]+)$/.exec(String(doc?.source_of ?? ''))?.[1] ?? '')
export const derivedNote = (doc) => `workspace 派生${sourceIdOf(doc) ? ` source=${sourceIdOf(doc)}` : ' source='}`

export function derivedOwned(doc, scope) {
  if (!doc || doc.kind !== DERIVED_KIND) return false
  const link = String(doc.source_of ?? '')
  if (!link.startsWith(SOURCE_PREFIX)) return false
  if (scope.independent) {
    const base = `${SOURCE_PREFIX}thread:${scope.threadId}`
    return (doc.case_id ?? '') === '' && (link === base || link.startsWith(`${base}|`))
  }
  return (doc.case_id ?? '') === scope.caseId
}

export function inScopeDoc(doc, scope) {
  if (!doc) return false
  return scope.independent ? derivedOwned(doc, scope) : (doc.case_id ?? '') === scope.caseId
}

export function publicItem(doc, scope, policy) {
  const owned = derivedOwned(doc, scope)
  return {
    document_id: doc.id, title: doc.title ?? '', kind: owned ? 'derived' : 'source',
    writable: owned, revision: Number(doc.revision ?? 1),
    ...(owned ? { source_id: sourceIdOf(doc) } : {}),
    ...(policy.editingDocumentId === doc.id ? { editing_target: true } : {}),
  }
}

export function readContentOf(args) {
  if (typeof args?.content === 'string') return args.content
  if (typeof args?.markdown === 'string') return args.markdown
  return undefined
}

export function defaultStatePath(dataDir) {
  const root = dataDir || process.env.JUSCITE_DATA_DIR || ''
  if (root === '') throw derivedError('派生工作区状态目录未接通', 500, 'derived_state_unavailable')
  return join(root, 'workspace-data', 'derived-documents', 'state.json')
}

export function loadDerivedState(stateFile) {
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

export function saveDerivedState(stateFile, state) {
  mkdirSync(dirname(stateFile), { recursive: true })
  const temporary = `${stateFile}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  renameSync(temporary, stateFile)
}

export function policyOfThread(stateFile, threadId) {
  const row = loadDerivedState(stateFile).threads[threadId] ?? {}
  return {
    editingDocumentId: typeof row.editingDocumentId === 'string' ? row.editingDocumentId : '',
    allowNewWorkspaceFile: row.allowNewWorkspaceFile === true,
  }
}

export async function resolveDerivedScope(ctx, threadId, turnId = '', signal) {
  if (typeof threadId !== 'string' || !THREAD_ID_RE.test(threadId)) {
    throw derivedError('当前对话没有派生工作区边界', 403, 'workspace_thread_required')
  }
  if (typeof ctx.loopbackImpl !== 'function') {
    throw derivedError('派生工作区范围解析不可用', 503, 'derived_scope_unavailable')
  }
  let thread
  try {
    thread = await ctx.loopbackImpl('/v1/threads/' + encodeURIComponent(threadId), { signal })
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw abortError()
    throw derivedError('当前对话没有派生工作区边界', 403, 'workspace_scope_denied')
  }
  if (!thread || thread.id !== threadId) throw derivedError('当前对话没有派生工作区边界', 403, 'workspace_scope_denied')
  const caseId = typeof thread.caseId === 'string' ? thread.caseId.trim()
    : typeof thread.case_id === 'string' ? thread.case_id.trim() : ''
  const state = loadDerivedState(ctx.stateFile)
  const existing = state.threads[threadId]
  if (existing && typeof existing.caseId === 'string' && existing.caseId !== caseId) {
    throw derivedError('会话案件归属已变化，请重新发起工作区操作', 403, 'workspace_thread_case_changed')
  }
  const nextTurnId = typeof turnId === 'string' && turnId !== '' ? turnId : (existing?.turnId ?? '')
  if (!existing || existing.turnId !== nextTurnId || existing.caseId !== caseId) {
    state.threads[threadId] = { ...(existing ?? {}), caseId, turnId: nextTurnId, updatedAt: nowIso() }
    saveDerivedState(ctx.stateFile, state)
  }
  return { caseId, threadId, turnId: nextTurnId, scopeKey: caseId ? `case:${caseId}` : `thread:${threadId}`, independent: caseId === '' }
}

export async function scopedDocument(ctx, scope, documentId) {
  let doc = null
  try { doc = await ctx.docsWrite.get(documentId) }
  catch (error) { if (statusOf(error) !== 404) throw error }
  if (!doc || doc.deleted_at || !inScopeDoc(doc, scope)) {
    throw derivedError(scope.independent ? '文档不存在或不属于当前工作区' : '文档不存在或不属于当前案件', 404, 'document_scope_denied')
  }
  return doc
}

export async function createDerivedDoc(ctx, scope, { title, content, copyFrom = '', signal, userInitiated = false }) {
  const policy = policyOfThread(ctx.stateFile, scope.threadId)
  if (!userInitiated && policy.editingDocumentId && !policy.allowNewWorkspaceFile) {
    throw derivedError(`当前编辑目标是 document_id=${policy.editingDocumentId}；用户没有要求另存或新建副本，请读取后用 workspace_write 原位更新该文稿`, 400, 'new_file_not_permitted')
  }
  const safe = safeTitle(title)
  let finalContent = content, sourceId = ''
  if (copyFrom) {
    const src = await scopedDocument(ctx, scope, requireDocumentId(copyFrom))
    finalContent = String(src.content ?? '')
    sourceId = src.id
  }
  if (typeof finalContent !== 'string') throw derivedError('缺少正文（content）', 400, 'invalid_args')
  if (Buffer.byteLength(finalContent, 'utf8') > MAX_WRITE_BYTES) throw derivedError('正文超过 20MB', 400, 'document_too_large')
  if (signal?.aborted) throw abortError()
  const created = await ctx.docsWrite.create({
    title: safe, content: finalContent, caseId: scope.caseId,
    kind: DERIVED_KIND, artifact_role: 'deliverable', source_of: sourceLink(scope, sourceId),
  })
  if (!created?.id) throw derivedError('docs 未返回文书 id', 502, 'derived_create_failed')
  if (signal?.aborted) {
    try { await ctx.docsWrite.remove(created.id) } catch { /* ignore */ }
    throw abortError()
  }
  return {
    ok: true, document_id: created.id, title: created.title ?? safe, kind: 'derived',
    writable: true, revision: Number(created.revision ?? 1), ...(sourceId ? { source_id: sourceId } : {}),
  }
}

export async function updateDerivedDoc(ctx, scope, documentId, { content, title }, signal) {
  const policy = policyOfThread(ctx.stateFile, scope.threadId)
  if (policy.editingDocumentId && !policy.allowNewWorkspaceFile && policy.editingDocumentId !== documentId) {
    throw derivedError(`当前编辑目标是 document_id=${policy.editingDocumentId}，不得把本轮修改写到其它文稿`, 400, 'editing_target_mismatch')
  }
  const doc = await scopedDocument(ctx, scope, documentId)
  if (!derivedOwned(doc, scope)) throw derivedError('只能覆盖当前案件的派生文稿，原始材料始终只读', 400, 'source_readonly')
  if (content !== undefined && Buffer.byteLength(content, 'utf8') > MAX_WRITE_BYTES) throw derivedError('正文超过 20MB', 400, 'document_too_large')
  if (signal?.aborted) throw abortError()
  const patch = {
    expected_revision: Number(doc.revision ?? 1), note: derivedNote(doc),
    ...(content !== undefined ? { content } : {}),
    ...(title !== undefined ? { title: safeTitle(title) } : {}),
  }
  let updated
  try { updated = await ctx.docsWrite.update(doc.id, patch) }
  catch (error) {
    if (statusOf(error) === 409) {
      let latestRev
      try { latestRev = Number((await ctx.docsWrite.get(doc.id))?.revision) } catch { /* ignore */ }
      const err = derivedError('文书已有新版本，请重新读取后再修改', 409, 'document_revision_conflict')
      if (Number.isSafeInteger(latestRev)) err.revision = latestRev
      err.cause = error
      throw err
    }
    throw error
  }
  return {
    ok: true, document_id: updated.id, title: updated.title ?? doc.title, kind: 'derived',
    writable: true, revision: Number(updated.revision ?? doc.revision), source_id: sourceIdOf(doc),
  }
}
